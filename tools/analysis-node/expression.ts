/**
 * A pathway's expression values (spec 040 T037): the column averages
 * `PathwayNodeData.getExpressionValuesAvg` gives (analysis-core `74e3ffe`),
 * with T015a's weighting (research R12, the owner's decision of 30 Dec
 * 2026), over a stored result.
 *
 * - **What is averaged**, per counter slot (TOTAL, the importable TOTAL,
 *   each main resource): the main identifiers found in the slot's resources,
 *   each once by its id alone (`AnalysisIdentifier.equals`), and, with
 *   interactors, each interactor found under them, once by its submitted
 *   identifier and accession (`InteractorIdentifier.equals`). An interactor
 *   has its submitted row.
 * - **One value per main identifier.** A main identifier's value is the
 *   average of the rows of every submitted identifier mapped to it, each
 *   row once, so three probes of one gene do not outweigh one probe of
 *   another (where today's Java keeps one row: research R12).
 * - **The average** (`calculateAverage`), per column: the values not null,
 *   summed in the order given, over their number as a double; null where
 *   there is none. The same at both levels. A submission's rows hold no null;
 *   an imported result's may (T039).
 * - **The order** of the sums, which a double's last bit depends on, is
 *   Java's: the main identifiers and interactors as a fresh `HashSet` of
 *   them iterates (a main identifier by its id's `String.hashCode`, an
 *   interactor by `Objects.hash`), added as `getEntitiesDuplication` and
 *   `getInteractorsDuplication` walk the pathway's maps read back by Kryo
 *   (kryo-order.ts, with its B-L1); a main identifier's rows in that walk's
 *   order.
 *
 * A pathway's values are made once per slot for each stored pathway read.
 */
import {
  entitiesRead,
  hashSet,
  interactorHash,
  interactorsRead,
  stringHash,
} from './kryo-order.ts';
import type { StoredPathway, StoredResult } from './stored-result.ts';

/** One row of values, or one average: a null is Java's null. */
type Values = readonly (number | null)[];

/** `calculateAverage(groupEntitiesExpressionValues(…))` over rows in this order. */
export function averages(rows: Iterable<Values>): (number | null)[] {
  const sums: number[] = [];
  const totals: number[] = [];
  for (const row of rows)
    row.forEach((value, column) => {
      sums[column] ??= 0;
      totals[column] ??= 0;
      if (value === null) return;
      sums[column] += value;
      totals[column] += 1;
    });
  return sums.map((sum, column) =>
    (totals[column] ?? 0) > 0 ? sum / (totals[column] ?? 1) : null
  );
}

/**
 * What one slot averages, as the walk meets it: each main identifier's id
 * with the rows of the submitted identifiers mapped to it (rows of the
 * result's `identifiers`), and each interactor's submitted identifier and
 * accession.
 */
export interface Averaged {
  readonly mainIdentifiers: Iterable<readonly [id: string, identifier: number]>;
  readonly interactors: Iterable<readonly [identifier: number, accession: string]>;
}

/**
 * The averages of what one slot holds: one value per main identifier (its
 * rows averaged first), one per interactor, summed in a fresh `HashSet`'s
 * order, the main identifiers added first.
 */
export function slotAverages(
  averaged: Averaged,
  identifiers: readonly string[],
  values: readonly Values[]
): (number | null)[] {
  const rowsOf = new Map<string, Set<number>>();
  for (const [id, identifier] of averaged.mainIdentifiers) {
    const rows = rowsOf.get(id) ?? new Set<number>();
    rows.add(identifier);
    rowsOf.set(id, rows);
  }
  // The HashSet<AnalysisIdentifier>: a main identifier keyed by its id, an
  // interactor by a key no id has (a NUL first), each with its own hash.
  const hashes = new Map<string, number>();
  const valuesOf = new Map<string, Values>();
  for (const [id, rows] of rowsOf) {
    hashes.set(id, stringHash(id));
    valuesOf.set(id, averages([...rows].map((row) => values[row] ?? [])));
  }
  for (const [identifier, accession] of averaged.interactors) {
    const id = identifiers[identifier] ?? '';
    const key = `\u0000${id}\u0000${accession}`;
    hashes.set(key, interactorHash(id, accession));
    valuesOf.set(key, values[identifier] ?? []);
  }
  const order = hashSet(valuesOf.keys(), (key) => hashes.get(key) ?? 0);
  return averages(order.map((key) => valuesOf.get(key) ?? []));
}

/**
 * `getExpressionValuesAvg` for one counter slot of a stored pathway: 0 the
 * TOTAL, 1 the importable TOTAL (no auxiliary main resource), 2 + r main
 * resource r. Empty for an analysis without values, as Java's empty rows
 * average to nothing.
 */
export function expressionValues(
  result: StoredResult,
  pathway: StoredPathway,
  slot: number
): (number | null)[] {
  if (result.expression.columnNames.length === 0) return [];
  const made = MADE.get(pathway) ?? new Map<number, (number | null)[]>();
  MADE.set(pathway, made);
  const known = made.get(slot);
  if (known) return known;
  const values = slotValues(result, pathway, slot);
  made.set(slot, values);
  return values;
}

/** What expressionValues made, per stored pathway read (gone with it) and slot. */
const MADE = new WeakMap<StoredPathway, Map<number, (number | null)[]>>();

function slotValues(result: StoredResult, pathway: StoredPathway, slot: number) {
  const inSlot = (resource: number) =>
    slot === 0 || (slot === 1 ? !result.resources[resource]?.aux : resource === slot - 2);
  const mainIdentifiers: [string, number][] = [];
  for (const [identifier, samples] of entitiesRead(result, pathway))
    for (const sample of samples) {
      const [resource, id] = result.samples[sample] ?? [0, ''];
      if (inSlot(resource)) mainIdentifiers.push([id, identifier]);
    }
  const interactors: [number, string][] = [];
  for (const [[resource], found] of interactorsRead(result, pathway))
    if (inSlot(resource))
      for (const [identifier, accession] of found)
        interactors.push([identifier, result.names[accession] ?? '']);
  return slotAverages({ mainIdentifiers, interactors }, result.identifiers, result.values);
}
