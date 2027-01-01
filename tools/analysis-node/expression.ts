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
 * Each counter's averages are made once, when the result is stored
 * (stored-result.ts), from the stored form itself, so a result read back
 * answers as the one computed did.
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
    for (let column = 0; column < row.length; column += 1) {
      if (column >= sums.length) {
        sums.push(0);
        totals.push(0);
      }
      const value = row[column];
      if (value === null || value === undefined) continue;
      sums[column] = (sums[column] ?? 0) + value;
      totals[column] = (totals[column] ?? 0) + 1;
    }
  return sums.map((sum, column) => {
    const total = totals[column] ?? 0;
    return total > 0 ? sum / total : null;
  });
}

/** A main identifier or an interactor in the aggregation: its key, its hash, its rows. */
interface Member {
  readonly key: string;
  readonly hash: number;
  readonly rows: number[];
}

/**
 * What one slot averages, as the walk meets it: each main identifier's id
 * with a submitted identifier mapped to it (a row of the result's
 * `identifiers`), and each interactor's submitted identifier and accession.
 */
export interface Averaged {
  readonly mainIdentifiers: Iterable<readonly [id: string, identifier: number, ...unknown[]]>;
  readonly interactors: Iterable<readonly [identifier: number, accession: string, ...unknown[]]>;
}

/**
 * The averages of what one slot holds: one value per main identifier (its
 * rows, each once, averaged first), one per interactor, summed in a fresh
 * `HashSet`'s order, the main identifiers added first. A main identifier is
 * keyed by its id (a tree bin orders ids as `compareTo` does), an interactor
 * by a key no id has (a NUL first).
 */
export function slotAverages(
  averaged: Averaged,
  identifiers: readonly string[],
  values: readonly Values[]
): (number | null)[] {
  const members = new Map<string, Member>();
  for (const [id, identifier] of averaged.mainIdentifiers) {
    let member = members.get(id);
    if (!member) members.set(id, (member = { key: id, hash: stringHash(id), rows: [] }));
    if (!member.rows.includes(identifier)) member.rows.push(identifier);
  }
  for (const [identifier, accession] of averaged.interactors) {
    const id = identifiers[identifier] ?? '';
    const key = `\u0000${id}\u0000${accession}`;
    if (!members.has(key))
      members.set(key, { key, hash: interactorHash(id, accession), rows: [identifier] });
  }
  const order = hashSet(members.keys(), (key) => members.get(key)?.hash ?? 0);
  return averages(
    order.map((key) => {
      const rows = members.get(key)?.rows ?? [];
      // One row averages to itself: x / 1, and 0.0 + -0.0 is 0.0 at the next level either way.
      return rows.length === 1
        ? (values[rows[0] ?? 0] ?? [])
        : averages(rows.map((row) => values[row] ?? []));
    })
  );
}

/** A pathway's maps walked once: what each slot's averages filter. */
interface Walk {
  /** Main identifiers: the id, the submitted identifier's row, the main resource. */
  readonly mainIdentifiers: (readonly [id: string, identifier: number, resource: number])[];
  /** Interactors: the submitted identifier's row, the accession, the main resource. */
  readonly interactors: (readonly [identifier: number, accession: string, resource: number])[];
}

/** `getEntitiesDuplication` and `getInteractorsDuplication`'s walk, over the maps as Kryo reads them back. */
function walk(result: StoredResult, pathway: StoredPathway): Walk {
  const mainIdentifiers: [string, number, number][] = [];
  for (const [identifier, samples] of entitiesRead(result, pathway))
    for (const sample of samples) {
      const [resource, id] = result.samples[sample] ?? [0, ''];
      mainIdentifiers.push([id, identifier, resource]);
    }
  const interactors: [number, string, number][] = [];
  for (const [[resource], found] of interactorsRead(result, pathway))
    for (const [identifier, accession] of found)
      interactors.push([identifier, result.names[accession] ?? '', resource]);
  return { mainIdentifiers, interactors };
}

/** Whether main resource `resource` is in counter slot `slot`: 0 TOTAL, 1 the importable TOTAL, 2 + r. */
const inSlot = (result: StoredResult, slot: number, resource: number) =>
  slot === 0 || (slot === 1 ? !result.resources[resource]?.aux : resource === slot - 2);

/** `getExpressionValuesAvg` in each of these slots of a pathway, its maps walked once. */
export function pathwayAverages(
  result: StoredResult,
  pathway: StoredPathway,
  slots: readonly number[]
): (number | null)[][] {
  if (result.expression.columnNames.length === 0) return slots.map(() => []);
  const { mainIdentifiers, interactors } = walk(result, pathway);
  let total: { size: number; values: (number | null)[] } | undefined;
  return slots.map((slot) => {
    const averaged = {
      mainIdentifiers: mainIdentifiers.filter(([, , r]) => inSlot(result, slot, r)),
      interactors: interactors.filter(([, , r]) => inSlot(result, slot, r)),
    };
    // A slot whose walk keeps all of the TOTAL's, in the same order, has the TOTAL's averages.
    const size = averaged.mainIdentifiers.length + averaged.interactors.length;
    if (size === total?.size) return [...total.values];
    const values = slotAverages(averaged, result.identifiers, result.values);
    if (slot === 0) total = { size, values };
    return values;
  });
}

/**
 * `getExpressionValuesAvg` for one counter slot of a stored pathway: 0 the
 * TOTAL, 1 the importable TOTAL (no auxiliary main resource), 2 + r main
 * resource r. A counter's were made when the result was stored
 * (stored-result.ts); a slot without a counter (a resource operation 22 names
 * that the pathway has none in) is made here. Empty for an analysis without
 * values, as Java's empty rows average to nothing.
 */
export function expressionValues(
  result: StoredResult,
  pathway: StoredPathway,
  slot: number
): (number | null)[] {
  const at = pathway.counters.findIndex((counter) => counter[0] === slot);
  const stored = at < 0 ? undefined : pathway.exp[at];
  return stored ? [...stored] : (pathwayAverages(result, pathway, [slot])[0] ?? []);
}
