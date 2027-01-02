/**
 * The CSV downloads (spec 040 T041a, contracts/operations.md 34-36): what
 * analysis-service `9b147e1`'s DownloadHelper writes of a stored result --
 * the pathways found (`getHitPathwaysCVS`), the identifiers found
 * (`getIdentifiersFoundMappingCVS`) and those not found
 * (`getNotFoundIdentifiers`) -- line by line, as its FileWriter writes them
 * in the service's default charset, UTF-8 (a lone surrogate `?`).
 *
 * - **No quoting rule.** A pathway's name, the submitted identifiers found,
 *   the entities mapped and the reactions are put between `"` as they are;
 *   nothing else is quoted, and nothing is escaped: a `,`, `"` or newline in
 *   a name is written as it is (measured, fixtures/download-jdk11.json).
 * - **Numbers** as `StringBuilder.append` writes an Integer and a Double
 *   (JDK 11's `Double.toString`), a null `null`.
 * - **The pathways**: every stored pathway, whatever `includeDisease` says;
 *   for a resource, those with a reaction found in it (`getReactionsFound`),
 *   for one that is no main or auxiliary resource none; sorted as
 *   `getComparator("ENTITIES_PVALUE", "ASC", resource)`, ties in the stored
 *   order. The counts found are counted from what the pathway found, as
 *   `PathwayNodeData`'s getters count them; totals, ratios, p-value and FDR
 *   are the counter's (none: `0` and `null`).
 * - **Java's slips, kept**: TOTAL's mapped entities are written only where
 *   the pathway found an interactor (`getInteractorsFound() > 0`, so `""`
 *   without interactors; recorded on beta as well); a resource's row lists
 *   every identifier submitted that the pathway found, and, with
 *   interactors, every interactor of every resource, unquoted.
 * - **The orders** are Java's hash sets' and maps' (kryo-order.ts): the
 *   pathway's maps as Kryo reads them back, and what DownloadHelper and
 *   `PathwayNodeData` make fresh (the submitted ids, `getFoundEntities`,
 *   `MapSet.values`, `getFoundEntitiesMap`) a plain HashSet or HashMap.
 */
import { JavaHashMap } from '../java-compat/java-hashmap.ts';
import { jdk11DoubleText } from '../java-compat/java-double.ts';
import { javaEncoded } from './answers.ts';
import { longHash } from './core/mapping.ts';
import { expressionValues } from './expression.ts';
import {
  entitiesRead,
  hash31,
  hashSet,
  interactorHash,
  interactorsRead,
  reactionsRead,
  stringHash,
} from './kryo-order.ts';
import { comparator, isTotal, notFoundRead, resourceSlot } from './result-summary.ts';
import { C, type StoredPathway, type StoredResult } from './stored-result.ts';

const DELIMITER = ',';
/** A Double as `StringBuilder.append(Object)` writes it (`Double.toString`: `NaN`, `Infinity` unquoted). */
const double = (value: number | null) => (value === null ? 'null' : jdk11DoubleText(value));
/** Each part written after a `,`. */
const cells = (values: readonly string[]) => values.map((value) => DELIMITER + value).join('');
/** A line as the FileWriter writes it. */
const line = (text: string) => javaEncoded(`${text}\n`);
const quoted = (ids: readonly string[]) => `"${ids.join(';')}"`;

/** `getAnalysisResultHeader`. */
function header(result: StoredResult) {
  const { interactors } = result.summary;
  return line(
    [
      'Pathway identifier',
      'Pathway name',
      '#Entities found',
      '#Entities total',
      ...(interactors ? ['#Interactors found', '#Interactors total'] : []),
      'Entities ratio',
      'Entities pValue',
      'Entities FDR',
      '#Reactions found',
      '#Reactions total',
      'Reactions ratio',
      ...result.expression.columnNames,
      'Species identifier',
      'Species name',
      'Submitted entities found',
      'Mapped entities',
      ...(interactors ? ['Submitted entities hit interactor', 'Interacts with'] : []),
      'Found reaction identifiers',
    ].join(DELIMITER)
  );
}

/**
 * One row (`getPathwayNodeSummaryTotalRow`, or `…ResourceRow` for main
 * resource r, counter slot 2 + r; TOTAL's slot is 0, and r -1).
 */
function row(result: StoredResult, pathway: StoredPathway, slot: number) {
  const r = slot - 2;
  const all = slot === 0;
  const counter = pathway.counters.find((c) => c[C.slot] === slot);
  const count = (at: number) => String(counter?.[at] ?? 0);
  const ratio = (at: (typeof C)['entitiesRatio' | 'pValue' | 'fdr' | 'reactionsRatio']) =>
    double(counter?.[at] ?? null);
  const sample = (row: number) => result.samples[row] ?? [0, ''];

  // What the pathway found, as Kryo reads it back.
  const entities = entitiesRead(result, pathway);
  const interactors = interactorsRead(result, pathway);
  const reactions = reactionsRead(result, pathway);

  // getFoundEntities(): a fresh HashSet of AnalysisIdentifier, equal and hashed by the id.
  const mains = entities.flatMap(([, samples]) =>
    samples.map(sample).flatMap(([resource, id]) => (all || resource === r ? [id] : []))
  );
  const foundEntities = hashSet(mains, stringHash);
  // getInteractorsFound: the accessions of the slot's interactors, each once.
  const accessions = new Set<string>();
  for (const [[resource], found] of interactors)
    if (all || resource === r)
      for (const [, accession] of found) accessions.add(result.names[accession] ?? '');
  // getReactions(): a fresh HashSet of every resource's, equal by dbId, the first met kept
  // (an import may give one dbId another stId under another resource); a resource's, its set.
  const dbIdOf = (reaction: number) => result.reactions[reaction]?.[0] ?? 0;
  let reactionRows = reactions.find(([resource]) => resource === r)?.[1] ?? [];
  if (all) {
    const first = new Map<number, number>();
    for (const [, rows] of reactions)
      for (const row of rows) if (!first.has(dbIdOf(row))) first.set(dbIdOf(row), row);
    reactionRows = hashSet(first.keys(), longHash).map((dbId) => first.get(dbId) ?? 0);
  }

  const { interactors: withInteractors } = result.summary;
  const species = result.species[pathway.species];
  const parts = [
    pathway.stId === '' ? String(pathway.dbId) : pathway.stId,
    `"${pathway.name}"`,
    String(foundEntities.length),
    count(C.entitiesTotal),
  ];
  if (withInteractors) parts.push(String(accessions.size), count(C.interactorsTotal));
  parts.push(
    ratio(C.entitiesRatio),
    ratio(C.pValue),
    ratio(C.fdr),
    String(reactionRows.length),
    count(C.reactionsTotal),
    ratio(C.reactionsRatio),
    ...expressionValues(result, pathway, slot).map(double),
    species?.taxId ?? '',
    species?.name ?? ''
  );
  // Every identifier submitted that the pathway found, a fresh HashSet<String>.
  const submitted = entities.map(([identifier]) => result.identifiers[identifier] ?? '');
  parts.push(quoted(hashSet(submitted, stringHash)));
  // TOTAL's mapped entities only where an interactor was found (Java's condition).
  parts.push(quoted(all && accessions.size === 0 ? [] : foundEntities));
  if (withInteractors) {
    let hit: string[] = [];
    let interactsWith: string[] = [];
    if (accessions.size > 0) {
      // MapSet.values(): a fresh HashSet of every interactor, equal by id and accession.
      const keys = interactors.flatMap(([, found]) =>
        found.map(([identifier, row]) => {
          const [id, accession] = [result.identifiers[identifier] ?? '', result.names[row] ?? ''];
          return { id, accession, key: `${id}\u0000${accession}` };
        })
      );
      const byKey = new Map(keys.map((key) => [key.key, key]));
      hit = hashSet(
        keys.map(({ key }) => key),
        (key) => {
          const { id, accession } = byKey.get(key) ?? { id: '', accession: '' };
          return interactorHash(id, accession);
        }
      ).map((key) => byKey.get(key)?.id ?? '');
      interactsWith = interactors.map(([[, id]]) => result.names[id] ?? '');
    }
    parts.push(hit.join(';'), interactsWith.join(';'));
  }
  parts.push(
    quoted(
      reactionRows.map((reaction) => {
        const [dbId, stId] = result.reactions[reaction] ?? [0, ''];
        return stId === '' ? String(dbId) : stId;
      })
    )
  );
  return line(parts.join(DELIMITER));
}

/**
 * Operation 34 (`getHitPathwaysCVS`), as lines: the header, then each
 * pathway's row for TOTAL or the resource (`ResourceFactory.getResource`'s,
 * a main or auxiliary one; another, the header alone).
 */
export function pathwaysCsv(result: StoredResult, resource: string): string[] {
  const lines = [header(result)];
  const slot = isTotal(resource) ? 0 : resourceSlot(result, resource);
  if (slot < 0) return lines;
  // For a resource, the pathways with a reaction found in it (the pairs' first is the resource).
  const kept = result.pathways.filter(
    (pathway) =>
      slot === 0 || pathway.reactions.some((value, at) => at % 2 === 0 && value === slot - 2)
  );
  kept.sort(comparator(result, { sortBy: 'ENTITIES_PVALUE', order: 'ASC', resource }));
  for (const pathway of kept) lines.push(row(result, pathway, slot));
  return lines;
}

/** A `MapSet` of strings: each key's set a fresh HashSet, in Java's orders. */
class StringMapSet {
  readonly map: JavaHashMap<string, JavaHashMap<string, true>>;
  constructor(hash: (key: string) => number) {
    this.map = new JavaHashMap({ hash });
  }
  add(key: string, values: Iterable<string>, hash: (value: string) => number) {
    const set = this.map.computeIfAbsent(key, () => new JavaHashMap<string, true>({ hash }));
    for (const value of values) set.set(value, true);
  }
}

/**
 * Operation 35 (`getIdentifiersFoundMappingCVS`), as lines. Every pathway's
 * `entities` merged into one fresh `MapSet<Identifier, MainIdentifier>`
 * (`getFoundEntitiesMap`; for a resource, a second of its main identifiers
 * alone), then each identifier's main identifiers gathered under its id (a
 * `MapSet<String, MainIdentifier>`): a line each, with its resource for
 * TOTAL. A resource that is no main or auxiliary one: the header alone.
 */
export function foundCsv(result: StoredResult, resource: string): string[] {
  const total = isTotal(resource);
  const lines = [
    line(['Submitted identifier', 'Found identifier', ...(total ? ['Resource'] : [])].join(',')),
  ];
  const slot = total ? 0 : resourceSlot(result, resource);
  if (slot < 0) return lines;

  // An Identifier and a MainIdentifier as keys: a resource's name and an id, hashed `31 * resource + id`.
  const split = (key: string) => key.split('\u0000') as [string, string];
  const identifierHash = (key: string) => {
    const [name, id] = split(key);
    return hash31(stringHash(name), stringHash(id));
  };
  const resourceOf = (r: number) => result.resources[r]?.name ?? '';
  let found = new StringMapSet(identifierHash);
  for (const pathway of result.pathways)
    for (const [identifier, samples, key] of entitiesRead(result, pathway))
      found.add(
        `${result.keyResources[key] ?? ''}\u0000${result.identifiers[identifier] ?? ''}`,
        samples.map((row) => {
          const [r, id] = result.samples[row] ?? [0, ''];
          return `${resourceOf(r)}\u0000${id}`;
        }),
        identifierHash
      );
  if (!total) {
    const name = resourceOf(slot - 2);
    const mains = new StringMapSet(identifierHash);
    for (const [identifier, set] of found.map.entries())
      for (const main of set.keys())
        if (split(main)[0] === name) mains.add(identifier, [main], identifierHash);
    found = mains;
  }
  const projection = new StringMapSet(stringHash);
  for (const [identifier, set] of found.map.entries())
    projection.add(split(identifier)[1], set.keys(), identifierHash);
  for (const [id, set] of projection.map.entries())
    for (const main of set.keys()) {
      const [name, mainId] = split(main);
      lines.push(line([id, mainId, ...(total ? [name] : [])].join(DELIMITER)));
    }
  return lines;
}

/** Operation 36 (`getNotFoundIdentifiers`), as lines: each identifier not found, with its values. */
export function notFoundCsv(result: StoredResult): string[] {
  return [
    line(`Not found${cells(result.expression.columnNames)}`),
    ...notFoundRead(result).map(([id, row]) =>
      line(id + cells((result.values[row] ?? []).map(double)))
    ),
  ];
}
