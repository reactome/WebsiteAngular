/**
 * A stored result answered as `AnalysisResult` (spec 040 T033b): analysis-core
 * `74e3ffe`'s `AnalysisStoredResult.filterPathways`, then `getResultSummary`,
 * which every `identifier`/`identifiers` operation and the token's own (T034)
 * answer through, written as the service's Jackson writes it.
 *
 * - **The summaries** (`setHitPathways`): per main resource, the pathways with
 *   a p-value in it, and per species the pathways hit, each out of a Java
 *   HashMap (simulated with java-compat's JavaHashMap, a resource by its
 *   name's hashCode, a species by its database id's `Long.hashCode`), sorted
 *   by count, descending, a sort that keeps the map's order among equal counts;
 *   `TOTAL` then put first, with every pathway. Two resources in one bucket
 *   come in the order they were first counted, here the data file's order
 *   within a pathway, where Java's is its build's (as T031's B-L1).
 * - **The filters** (`filterPathways`): a pathway in disease left out unless
 *   `includeDisease`; the p-value of the main resource asked for (or the TOTAL's,
 *   importable only or not) present and at most `pValue`; something found;
 *   the size (entities, and interactors when the analysis ran with them)
 *   within `min` and `max` when both are given, else above 0; its species one
 *   of the `species` list's, when it has any. Each summary's `filtered` counts
 *   what is kept.
 * - **The order** (`getComparator`): `sortBy` (ENTITIES_PVALUE unless it names
 *   another, in any case), on the resource asked for when it is a main or
 *   auxiliary resource, otherwise on TOTAL; a null last; ties by
 *   `genericCompare`; `DESC` (any case) reverses the comparator, which leaves
 *   ties in order.
 * - **A page** when `page` is above 0: `pageSize` (20 by default) from
 *   `pageSize * (page - 1)`, in Java's int arithmetic. One that would start
 *   at a negative index, which Java's `List.get` refuses with its 500, is
 *   refused with a `PageOutOfRange`, the caller's 400 (FR-024; declared).
 * - **The resource** names three things, as Java reads it three ways:
 *   `getMainResource` for the filter (upper-cased, white space made `_`,
 *   trimmed, one of `ResourceFactory.MAIN`), `getResource` for the order (the
 *   same, then its equivalences, a main or auxiliary resource), and the
 *   upper-cased text for each pathway's statistics (`PathwaySummary`).
 *
 * Every Double is written as JDK 11's `Double.toString` writes it, members in
 * Jackson's order, nulls left out (answers.ts, nonNullJson): a species
 * comparison's summary with its `species` after `sampleName` (none), and
 * its `warnings` (none) left out, as Jackson 2.13.4 writes analysis-core's
 * `AnalysisSummary` and `AnalysisResult` (measured, T038).
 */
import { JavaHashMap } from '../java-compat/java-hashmap.ts';
import { jacksonUtf8 } from '../java-compat/java-json.ts';
import { JavaNumberFormat, javaParseInt } from '../java-compat/java-numbers.ts';
import { JAVA_SPACE, javaTrim } from '../java-compat/java-strings.ts';
import { doubleList, jsonList, nonNullJson, RawJson } from './answers.ts';
import type { AnalysisData } from './core/data.ts';
import { longHash } from './core/mapping.ts';
import { expressionValues } from './expression.ts';
import {
  C,
  compareDoubles,
  type StoredCounter,
  type StoredPathway,
  type StoredResult,
} from './stored-result.ts';
import type { SpeciesRef } from './species-list.ts';
import type {
  AnalysisBin,
  AnalysisEntityStatistics,
  AnalysisPathway,
  AnalysisPathwayBase,
  AnalysisReactionStatistics,
  AnalysisResourceSummary,
  AnalysisResult,
  AnalysisSpeciesFilteredResult,
  AnalysisSummary,
  NotFoundIdentifier,
} from '../../projects/contract/analysis.ts';

/** What the filters and the page are asked for, as Spring bound them. */
export interface ResultQuery {
  readonly resource: string;
  readonly pValue: number | null;
  readonly includeDisease: boolean;
  readonly min: number | null;
  readonly max: number | null;
  readonly importableOnly: boolean;
  readonly sortBy: string | null;
  readonly order: string | null;
  readonly page: number | null;
  readonly pageSize: number | null;
  /** `getSpeciesList`'s species (species-list.ts): null or empty, no species filter. */
  readonly species: readonly SpeciesRef[] | null;
}

/** `AnalysisStoredResult.PAGE_SIZE`. */
const PAGE_SIZE = 20;
export const TOTAL = 'TOTAL';
/** `resource.toUpperCase().equals("TOTAL")`, as DownloadHelper and `getFoundReactions` ask it. */
export const isTotal = (resource: string) => resource.toUpperCase() === TOTAL;

/** `AnalysisSortType`. */
const SORT_TYPES = [
  'NAME',
  'TOTAL_ENTITIES',
  'TOTAL_INTERACTORS',
  'TOTAL_REACTIONS',
  'FOUND_ENTITIES',
  'FOUND_INTERACTORS',
  'FOUND_REACTIONS',
  'ENTITIES_RATIO',
  'ENTITIES_PVALUE',
  'ENTITIES_FDR',
  'REACTIONS_RATIO',
] as const;
type SortType = (typeof SORT_TYPES)[number];

/** `ResourceFactory`'s equivalences, which `getResource` alone applies. */
const EQUIVALENCES: Readonly<Record<string, string>> = {
  UNIPROTKB: 'UNIPROT',
  GENECARDS: 'UNIPROT',
  UCSC_HUMAN: 'UNIPROT',
  PRO: 'UNIPROT',
  BIOGPS_GENE: 'NCBI_GENE',
  CTD_GENE: 'NCBI_GENE',
  DBSNP_GENE: 'NCBI_GENE',
  DOCK_BLASTER: 'PROTEIN_DATA_BANK',
};

/** `name.toUpperCase().replaceAll("\\s", "_").trim()`, as both ResourceFactory lookups begin. */
const JAVA_SPACE_UNIT = new RegExp(`[${JAVA_SPACE}]`, 'g');
export const normalised = (name: string) =>
  javaTrim(name.toUpperCase().replace(JAVA_SPACE_UNIT, '_'));

/** `ResourceFactory.getResource`'s name: normalised, then its equivalence. */
export const resourceName = (name: string) => {
  const upper = normalised(name);
  return EQUIVALENCES[upper] ?? upper;
};

/** Whether a resource names one: TOTAL, or one of the data file's, by `getResource`'s name (FR-024). */
export function namesResource(data: AnalysisData, resource: string): boolean {
  const name = resourceName(resource);
  if (name === TOTAL) return true;
  const names = data.sections['resources.name'];
  for (let r = 0; r < names.length; r += 1) if (data.string(names[r] ?? 0) === name) return true;
  return false;
}

/**
 * `getMainResource`'s counter slot (2 + r): one of ResourceFactory.MAIN,
 * which the data file's main resources that are not auxiliary are; -1 for
 * none, where Java reads the TOTAL.
 */
function mainSlot(result: StoredResult, resource: string): number {
  const upper = normalised(resource);
  const main = result.resources.findIndex((r) => r.name === upper && !r.aux);
  return main < 0 ? -1 : 2 + main;
}

/** `getResource`'s counter slot (2 + r): a main or auxiliary resource; -1 for none. */
export function resourceSlot(result: StoredResult, resource: string): number {
  const name = resourceName(resource);
  const r = result.resources.findIndex((x) => x.name === name);
  return r < 0 ? -1 : 2 + r;
}

/**
 * `SpeciesNode.isIn`: the result's species rows with the database id or the
 * taxonomy id of one listed; null for no list, or an empty one (no filter).
 */
function speciesRows(result: StoredResult, species: readonly SpeciesRef[] | null) {
  if (!species?.length) return null;
  return new Set(
    result.species.flatMap((own, row) =>
      species.some((s) => s.dbId === own.dbId || s.taxId === own.taxId) ? [row] : []
    )
  );
}

/** A pathway's counter in a slot; undefined where it has none (Java's missing Counter). */
export const counterOf = (pathway: StoredPathway, slot: number): StoredCounter | undefined =>
  pathway.counters.find((counter) => counter[C.slot] === slot);

/**
 * PathwayNodeData's getters for one counter, as Java reads a missing one:
 * counts 0, a ratio, p-value or FDR null.
 */
type CountAt = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
type DoubleAt = 9 | 10 | 11 | 12 | 13;
export const count = (counter: StoredCounter | undefined, at: CountAt): number =>
  counter?.[at] ?? 0;
export const nullable = (counter: StoredCounter | undefined, at: DoubleAt): number | null =>
  counter?.[at] ?? null;

/**
 * A resource's name, written as given: the data file's main resources include
 * `NCBI_NUCLEOTIDE`, which the contract's AnalysisResource does not list (as
 * T031 found for the mapping's).
 */
export const resourceJson = (name: string) => new RawJson(jacksonUtf8(name));

/** `ComparatorFactory.compareTo`: a null last. */
function compareNullable(a: number | string | null, b: number | string | null): number {
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  if (typeof a === 'string' || typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  return compareDoubles(a, b);
}

/** A pathway's value for a sort type, in one slot: TOTAL's (0), or a main resource's (2 + r). */
function sortValue(type: SortType, pathway: StoredPathway, slot: number): number | string | null {
  const counter = counterOf(pathway, slot);
  switch (type) {
    case 'NAME':
      return pathway.name;
    case 'TOTAL_ENTITIES':
      return count(counter, C.entitiesTotal);
    case 'TOTAL_INTERACTORS':
      return count(counter, C.interactorsTotal);
    case 'TOTAL_REACTIONS':
      return count(counter, C.reactionsTotal);
    case 'FOUND_ENTITIES':
      return count(counter, C.entitiesFound);
    case 'FOUND_INTERACTORS':
      return count(counter, C.interactorsFound);
    case 'FOUND_REACTIONS':
      return count(counter, C.reactionsFound);
    case 'ENTITIES_RATIO':
      return nullable(counter, C.entitiesRatio);
    case 'ENTITIES_FDR':
      return nullable(counter, C.fdr);
    case 'REACTIONS_RATIO':
      return nullable(counter, C.reactionsRatio);
    case 'ENTITIES_PVALUE':
      return nullable(counter, C.pValue);
  }
}

/** `genericCompare`: reactions, entities and interactors found as a share, then entities and reactions, all descending. */
function genericCompare(a: StoredPathway, b: StoredPathway, slot: number): number {
  const [x, y] = [counterOf(a, slot), counterOf(b, slot)];
  const share = (c: StoredCounter | undefined, found: CountAt, total: CountAt) =>
    count(c, found) / count(c, total);
  const interactors = (c: StoredCounter | undefined) =>
    count(c, C.interactorsTotal) === 0 ? 0 : share(c, C.interactorsFound, C.interactorsTotal);
  return (
    compareDoubles(
      share(y, C.reactionsFound, C.reactionsTotal),
      share(x, C.reactionsFound, C.reactionsTotal)
    ) ||
    compareDoubles(
      share(y, C.entitiesFound, C.entitiesTotal),
      share(x, C.entitiesFound, C.entitiesTotal)
    ) ||
    compareDoubles(interactors(y), interactors(x)) ||
    count(y, C.entitiesTotal) - count(x, C.entitiesTotal) ||
    count(y, C.reactionsTotal) - count(x, C.reactionsTotal)
  );
}

/** What the order is asked for by. */
type SortQuery = Pick<ResultQuery, 'sortBy' | 'order' | 'resource'>;

/** `AnalysisStoredResult.getComparator` (and the downloads' own, DownloadHelper's, alike). */
export function comparator(result: StoredResult, query: SortQuery) {
  const upper = query.sortBy?.toUpperCase();
  const type = SORT_TYPES.find((t) => t === upper) ?? 'ENTITIES_PVALUE';
  const slot = Math.max(resourceSlot(result, query.resource), 0);
  const ascending = (a: StoredPathway, b: StoredPathway) =>
    compareNullable(sortValue(type, a, slot), sortValue(type, b, slot)) ||
    genericCompare(a, b, slot);
  return query.order?.toUpperCase() === 'DESC'
    ? (a: StoredPathway, b: StoredPathway) => ascending(b, a)
    : ascending;
}

/** A list sorted as `Collections.reverseOrder()` sorts it by count: descending, equal counts in place. */
export const byCountDescending = <T>(entries: [T, number][]) => entries.sort((a, b) => b[1] - a[1]);

/**
 * The main resources a pathway counts (`getResources`, its counters), each
 * once in the stored counters' order (an import's, its file's), as `[r, counter]`.
 */
const mainCounters = (pathway: StoredPathway) =>
  pathway.counters.filter((counter) => counter[C.slot] >= 2);

/**
 * `setHitPathways`'s summaries: each main resource's pathways with a p-value there, and each
 * species'. An imported result's resources are the file's, as it was stored (T039).
 */
function summaries(result: StoredResult) {
  const byResource = new JavaHashMap<string, number>();
  const bySpecies = new JavaHashMap<number, number>({
    hash: (row) => longHash(result.species[row]?.dbId ?? 0),
  });
  for (const pathway of result.pathways) {
    for (const counter of mainCounters(pathway)) {
      if (counter[C.pValue] === null) continue;
      const name = result.resources[counter[C.slot] - 2]?.name ?? '';
      byResource.set(name, (byResource.get(name) ?? 0) + 1);
    }
    bySpecies.set(pathway.species, (bySpecies.get(pathway.species) ?? 0) + 1);
  }
  return {
    resources: [
      [TOTAL, result.pathways.length] as [string, number],
      ...(result.resourceSummary ?? byCountDescending([...byResource.entries()])),
    ],
    species: byCountDescending([...bySpecies.entries()]),
  };
}

/** `filterPathways`'s pathways, in the stored order (operations 32 and 33 read them). */
export const keptPathways = (result: StoredResult, query: ResultQuery) =>
  filtered(result, query).kept;

/** `filterPathways`: the pathways kept, in order, and the counts. */
function filtered(result: StoredResult, query: ResultQuery) {
  const { interactors } = result.summary;
  const main = mainSlot(result, query.resource);
  const slot = main >= 0 ? main : query.importableOnly ? 1 : 0;
  const kept: StoredPathway[] = [];
  const resourceHits = new Map<string, number>();
  const speciesHits = new Map<number, number>();
  const listed = speciesRows(result, query.species);
  for (const pathway of result.pathways) {
    if (!query.includeDisease && pathway.inDisease) continue;
    const counter = counterOf(pathway, slot);
    const pValue = nullable(counter, C.pValue);
    if (pValue === null) continue;
    const found = count(counter, C.entitiesFound) + count(counter, C.interactorsFound);
    const size =
      count(counter, C.entitiesTotal) + (interactors ? count(counter, C.interactorsTotal) : 0);
    const within =
      query.min === null || query.max === null ? size > 0 : query.min <= size && query.max >= size;
    if (!((query.pValue === null || pValue <= query.pValue) && found > 0 && within)) continue;
    if (listed && !listed.has(pathway.species)) continue;
    kept.push(pathway);
    for (const c of mainCounters(pathway)) {
      const resource = result.resources[c[C.slot] - 2];
      if (!resource || (query.importableOnly && resource.aux) || c[C.pValue] === null) continue;
      resourceHits.set(resource.name, (resourceHits.get(resource.name) ?? 0) + 1);
    }
    speciesHits.set(pathway.species, (speciesHits.get(pathway.species) ?? 0) + 1);
  }
  return { kept, resourceHits, speciesHits };
}

/** `EntityStatistics` and `ReactionStatistics` for a pathway, under the resource asked for (`PathwaySummary`). */
function statistics(
  result: StoredResult,
  pathway: StoredPathway,
  query: Pick<ResultQuery, 'resource' | 'importableOnly'>
) {
  const upper = query.resource.toUpperCase();
  let slot: number;
  let curated: StoredCounter | undefined;
  if (upper === TOTAL) {
    slot = query.importableOnly ? 1 : 0;
    curated = counterOf(pathway, 0);
  } else {
    const found = mainCounters(pathway).find(
      (c) => result.resources[c[C.slot] - 2]?.name === upper
    );
    if (!found) return { entities: undefined, reactions: undefined };
    slot = found[C.slot];
    curated = found;
  }
  const counter = counterOf(pathway, slot);
  const { interactors } = result.summary;
  const resource = resourceJson(slot < 2 ? TOTAL : upper);
  const entities = nonNullJson<AnalysisEntityStatistics>([
    ['resource', resource],
    ['total', count(counter, interactors ? C.combinedTotal : C.entitiesTotal)],
    ['found', count(counter, interactors ? C.combinedFound : C.entitiesFound)],
    ['ratio', nullable(counter, interactors ? C.interactorsRatio : C.entitiesRatio), true],
    ['curatedTotal', interactors ? count(curated, C.entitiesTotal) : null],
    ['curatedFound', interactors ? count(curated, C.entitiesFound) : null],
    ['interactorsTotal', interactors ? count(curated, C.interactorsTotal) : null],
    ['interactorsFound', interactors ? count(curated, C.interactorsFound) : null],
    ['pValue', nullable(counter, C.pValue), true],
    ['fdr', nullable(counter, C.fdr), true],
    ['exp', doubleList(expressionValues(result, pathway, slot))],
  ]);
  const reactions = nonNullJson<AnalysisReactionStatistics>([
    ['resource', resource],
    ['total', count(counter, C.reactionsTotal)],
    ['found', count(counter, C.reactionsFound)],
    ['ratio', nullable(counter, C.reactionsRatio), true],
  ]);
  return { entities, reactions };
}

/** A pathway as `PathwaySummary` writes it. */
function pathwayJson(
  result: StoredResult,
  pathway: StoredPathway,
  query: Pick<ResultQuery, 'resource' | 'importableOnly'>
): RawJson {
  const species = result.species[pathway.species];
  const { entities, reactions } = statistics(result, pathway, query);
  return nonNullJson<AnalysisPathway>([
    ['stId', pathway.stId],
    ['dbId', pathway.dbId],
    ['name', pathway.name],
    [
      'species',
      species &&
        nonNullJson<AnalysisPathway['species']>([
          ['dbId', species.dbId],
          ['taxId', species.taxId],
          ['name', species.name],
        ]),
    ],
    ['llp', pathway.llp],
    ['entities', entities],
    ['reactions', reactions],
    ['inDisease', pathway.inDisease],
  ]);
}

/**
 * A page whose start, `pageSize * (page - 1)` in Java's int arithmetic, is
 * negative and before its end, `min(pageSize * page, size)`: where Java's
 * loop would `List.get` a negative index (`pageSize=-2147483648&page=2`, or
 * `pageSize=2&page=1073741825`, wrapping). A page that ends before it starts
 * (`pageSize=-5&page=2`) is no pathway, as Java's. The caller's 400.
 */
export class PageOutOfRange extends Error {
  constructor(from: number, why = 'a page cannot start before the first pathway') {
    super(`pageSize * (page - 1) is ${from}: ${why}`);
    this.name = 'PageOutOfRange';
  }
}

/** `getResultSummary`'s page: all of them, or `pageSize` from `pageSize * (page - 1)` when `page` is above 0. */
function page<T>(items: T[], query: ResultQuery): T[] {
  if (query.page === null || query.page <= 0) return items;
  const size = query.pageSize ?? PAGE_SIZE;
  const end = Math.min(Math.imul(size, query.page), items.length);
  const from = Math.imul(size, query.page - 1);
  // Java's list.get(i) of a negative index: an IndexOutOfBoundsException, its 500.
  if (from < 0 && from < end) throw new PageOutOfRange(from);
  return items.slice(Math.max(from, 0), Math.max(end, 0));
}

/**
 * `AnalysisSummary` as Jackson writes it: every analysis's head, and an
 * import's whole answer (operations 17 and 18, T039).
 */
export const summaryJson = (token: string, summary: StoredResult['summary']) =>
  nonNullJson<AnalysisSummary>([
    ['token', token],
    ['projection', summary.projection],
    ['interactors', summary.interactors],
    ['type', summary.type],
    ['sampleName', summary.sampleName],
    ['species', summary.species],
    ['text', summary.text],
    ['includeDisease', summary.includeDisease],
    ['fileName', summary.fileName],
    ['gsaToken', summary.gsaToken],
    ['gsaMethod', summary.gsaMethod],
  ]);

/** The stored result under `token`, filtered, sorted and paged, as the operations answer it. */
export function resultAnswer(token: string, result: StoredResult, query: ResultQuery): RawJson {
  const { resources, species } = summaries(result);
  const { kept, resourceHits, speciesHits } = filtered(result, query);
  kept.sort(comparator(result, query));
  const { summary, expression } = result;
  return nonNullJson<AnalysisResult>([
    ['summary', summaryJson(token, summary)],
    [
      'expression',
      nonNullJson<AnalysisResult['expression']>([
        ['columnNames', [...expression.columnNames]],
        ['min', expression.min, true],
        ['max', expression.max, true],
      ]),
    ],
    ['identifiersNotFound', result.notFound.length],
    ['pathwaysFound', kept.length],
    ['pathways', jsonList(page(kept, query).map((p) => pathwayJson(result, p, query)))],
    [
      'resourceSummary',
      jsonList(
        resources.map(([name, pathways], i) =>
          nonNullJson<AnalysisResourceSummary>([
            ['resource', resourceJson(name)],
            ['pathways', pathways],
            // setResourceSummaryFiltered: TOTAL's is every pathway kept.
            ['filtered', i === 0 ? kept.length : (resourceHits.get(name) ?? 0)],
          ])
        )
      ),
    ],
    [
      'speciesSummary',
      jsonList(
        species.map(([row, pathways]) => {
          const { dbId, taxId, name } = result.species[row] ?? { dbId: 0, taxId: '', name: '' };
          return nonNullJson<AnalysisResult['speciesSummary'][number]>([
            ['dbId', dbId],
            ['taxId', taxId],
            ['name', name],
            ['pathways', pathways],
            ['filtered', speciesHits.get(row) ?? 0],
          ]);
        })
      ),
    ],
    ['warnings', result.warnings && [...result.warnings]],
  ]);
}

/** What filterPathways reads when a read asks it for `resource` and `importableOnly` alone. */
const UNFILTERED = {
  pValue: null,
  includeDisease: true,
  min: null,
  max: null,
  species: null,
} as const;

/**
 * `PathwayNodeSummary.is`: an identifier (trimmed) starting `R-` is the
 * stable id; any other, read by `Long.valueOf`, the database id, and one it
 * cannot read is no pathway.
 */
export function pathwayIs(pathway: StoredPathway, identifier: string): boolean {
  const id = javaTrim(identifier);
  if (id.startsWith('R-')) return pathway.stId === id;
  try {
    return javaParseInt(id, 10, 64) === BigInt(pathway.dbId);
  } catch (failure) {
    if (failure instanceof JavaNumberFormat) return false;
    throw failure;
  }
}

/**
 * `filterPathways`, then `filterByPathways` (operation 23): what the first
 * keeps, filtered again as `filterPathways(resource, importableOnly)` filters
 * it (which a size of 0 between `min` and `max` does not pass), those the
 * list names, in the stored order.
 */
export function pathwaysAnswer(result: StoredResult, query: ResultQuery, ids: readonly string[]) {
  const { kept } = filtered(result, query);
  const again = filtered({ ...result, pathways: kept }, { ...query, ...UNFILTERED });
  // The ids as getInputIdentifiers gives them, `R-` ones as sent and the rest as
  // Long.toString, so `is` matches the stable id or the database id's text.
  const wanted = new Set(ids);
  return jsonList(
    again.kept
      .filter((pathway) => wanted.has(pathway.stId) || wanted.has(String(pathway.dbId)))
      .map((pathway) => pathwayJson(result, pathway, query))
  );
}

/**
 * `filterBySpecies` (operation 22): `filterPathways(resource,
 * importableOnly)`, sorted, those of the species with this database id, each
 * as `PathwayBase`. The expression summary's bounds are found over those
 * pathways' values (expression.ts), in their order, as Java's loop finds
 * them: the resource's (`getResource`, a main or auxiliary one) or, for
 * `TOTAL` exactly as written, the TOTAL's, never the importable one; for any
 * other resource none. Java's loop sets `max` only for a value not below
 * `min` (`if (min == null || exp < min) … else if (max == null || exp > max)`),
 * so a descending run leaves it null, and Jackson leaves a null out.
 */
export function speciesFilteredAnswer(
  result: StoredResult,
  query: Pick<ResultQuery, 'resource' | 'importableOnly' | 'sortBy' | 'order'>,
  dbId: number
) {
  const { kept } = filtered(result, { ...query, ...UNFILTERED, page: null, pageSize: null });
  kept.sort(comparator(result, query));
  const own = resourceSlot(result, query.resource);
  const slot = own >= 0 ? own : query.resource === TOTAL ? 0 : -1;
  let min: number | null = null;
  let max: number | null = null;
  const ofSpecies = kept.filter((pathway) => result.species[pathway.species]?.dbId === dbId);
  for (const pathway of ofSpecies)
    for (const value of slot < 0 ? [] : expressionValues(result, pathway, slot)) {
      // A null average (an imported result's, T039) is Java's NullPointerException here.
      if (value === null) continue;
      if (min === null || value < min) min = value;
      else if (max === null || value > max) max = value;
    }
  const pathways = ofSpecies.map((pathway) =>
    nonNullJson<AnalysisPathwayBase>([
      ['stId', pathway.stId],
      ['dbId', pathway.dbId],
      ['entities', statistics(result, pathway, query).entities],
      ['disease', pathway.inDisease],
    ])
  );
  return nonNullJson<AnalysisSpeciesFilteredResult>([
    ['type', result.summary.type],
    [
      'expressionSummary',
      nonNullJson<AnalysisResult['expression']>([
        ['columnNames', [...result.expression.columnNames]],
        ['min', min, true],
        ['max', max, true],
      ]),
    ],
    ['pathways', jsonList(pathways)],
  ]);
}

/**
 * A page size of 0 where the pathway is found, which Java's `i / pageSize`
 * refuses with an ArithmeticException, its 500. The caller's 400.
 */
export class PageSizeZero extends Error {
  constructor() {
    super('pageSize must not be 0');
    this.name = 'PageSizeZero';
  }
}

/**
 * `getPage` (operation 26): the pathways `filterPathways` keeps (no species
 * list), sorted; the page, of `pageSize` (20 by default), the pathway is on,
 * counted from 1 (`i / pageSize + 1` in Java's int arithmetic); -1 where it
 * is not among them.
 */
export function pageOf(
  result: StoredResult,
  query: Omit<ResultQuery, 'species' | 'page'>,
  pathwayId: string
): number {
  const { kept } = filtered(result, { ...query, species: null, page: null });
  kept.sort(comparator(result, query));
  const size = query.pageSize ?? PAGE_SIZE;
  const at = kept.findIndex((pathway) => pathwayIs(pathway, pathwayId));
  if (at < 0) return -1;
  if (size === 0) throw new PageSizeZero();
  return Math.trunc(at / size) + 1;
}

/** `getResourceSummary` (operation 24): the summary as stored, each `filtered` its `pathways`. */
export function resourcesAnswer(result: StoredResult) {
  return jsonList(
    summaries(result).resources.map(([name, pathways]) =>
      nonNullJson<AnalysisResourceSummary>([
        ['resource', resourceJson(name)],
        ['pathways', pathways],
        ['filtered', pathways],
      ])
    )
  );
}

/**
 * The identifiers not found, as Java reads them back (operations 25 and 36):
 * each once, with its row of the result's (for its values), out of the
 * HashSet Kryo rebuilds (below).
 */
export function notFoundRead(result: StoredResult): [id: string, row: number][] {
  const saved = new JavaHashMap<string, number>();
  for (const row of result.notFound) saved.set(result.identifiers[row] ?? '', row);
  const read = new JavaHashMap<string, number>({ capacity: JavaHashMap.capacityFor(saved.size) });
  for (const [id, row] of saved.entries()) read.set(id, row);
  return [...read.entries()];
}

/**
 * `getNotFoundIdentifiers` (operation 25), out of the HashSet of
 * AnalysisIdentifier (hashed by its id's String.hashCode; two in one bucket
 * in the parser's order, where Java's are in the analysis's) as Java has it:
 * read back from the result's file by Kryo 5.3.0, whose
 * `CollectionSerializer.create` makes `new HashSet(Math.max((int) (size /
 * 0.75f) + 1, 16))` and adds the elements in the saved set's order, so a
 * set of 12, 24, 48 … (3·2^k) is in a table twice the saved one's. Then
 * `AnalysisHelper.filter`: when both are given, a negative `pageSize` or
 * `page` read as 0, and `pageSize` from `pageSize * (page - 1)`, nothing
 * where that is not within the list. Each identifier with its submitted
 * values (`exp`).
 */
export function notFoundAnswer(result: StoredResult, pageSize: number | null, page: number | null) {
  const read = new Map(notFoundRead(result));
  let ids = [...read.keys()];
  if (pageSize !== null && page !== null) {
    const [size, number] = [Math.max(pageSize, 0), Math.max(page, 0)];
    const from = Math.imul(size, number - 1);
    const to = Math.min((from + size) | 0, ids.length);
    // An end past the largest int wraps before the start (pageSize=2147483646&page=2147483647
    // with five or more): subList(from, to), Java's IllegalArgumentException, its 500.
    if (from >= 0 && from < ids.length && to < from)
      throw new PageOutOfRange(from, 'the page would end past the largest int');
    ids = from >= 0 && from < ids.length ? ids.slice(from, to) : [];
  }
  return jsonList(
    ids.map((id) =>
      nonNullJson<NotFoundIdentifier>([
        ['id', id],
        ['exp', doubleList(result.values[read.get(id) ?? 0] ?? [])],
      ])
    )
  );
}

/** What `getBinnedPathwaySize` is asked for, as the controller passes it. */
export interface BinQuery {
  /** At least 100 (the controller's `Math.max`). */
  readonly binSize: number;
  readonly resource: string;
  readonly species: readonly SpeciesRef[] | null;
  readonly pValue: number;
  readonly includeDisease: boolean;
}

/**
 * `getBinnedPathwaySize` (operation 27), over every stored pathway: in
 * disease left out unless `includeDisease`; of a species listed, when any is
 * found; its p-value, the main resource's or the TOTAL's (never the
 * importable one), present and at most `pValue`; binned by its size
 * (entities, and interactors when the analysis ran with them) over
 * `binSize`, in Java's int division. The bins out of a HashMap of Integer
 * keys (an Integer's hash is itself), each with its distinct pathways.
 */
export function binnedAnswer(result: StoredResult, query: BinQuery) {
  const { interactors } = result.summary;
  const main = mainSlot(result, query.resource);
  const slot = main >= 0 ? main : 0;
  const listed = speciesRows(result, query.species);
  const bins = new JavaHashMap<number, Set<number>>({ hash: (key) => key });
  for (const pathway of result.pathways) {
    if (!query.includeDisease && pathway.inDisease) continue;
    if (listed && !listed.has(pathway.species)) continue;
    const counter = counterOf(pathway, slot);
    const pValue = nullable(counter, C.pValue);
    if (pValue === null || !(pValue <= query.pValue)) continue;
    const size =
      count(counter, C.entitiesTotal) + (interactors ? count(counter, C.interactorsTotal) : 0);
    const key = Math.trunc(size / query.binSize);
    const ids = bins.get(key) ?? new Set<number>();
    ids.add(pathway.dbId);
    bins.set(key, ids);
  }
  return jsonList(
    [...bins.entries()].map(([key, ids]) =>
      nonNullJson<AnalysisBin>([
        ['key', key],
        ['value', ids.size],
      ])
    )
  );
}
