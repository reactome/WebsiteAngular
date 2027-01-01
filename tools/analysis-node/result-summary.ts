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
 * Jackson's order, nulls left out (answers.ts, nonNullJson).
 */
import { JavaHashMap } from '../java-compat/java-hashmap.ts';
import { javaJson } from '../java-compat/java-json.ts';
import { JAVA_SPACE, javaTrim } from '../java-compat/java-strings.ts';
import { doubleList, jsonList, nonNullJson, RawJson } from './answers.ts';
import {
  C,
  compareDoubles,
  type StoredCounter,
  type StoredPathway,
  type StoredResult,
} from './stored-result.ts';
import type { SpeciesRef } from './species-list.ts';
import type {
  AnalysisEntityStatistics,
  AnalysisPathway,
  AnalysisReactionStatistics,
  AnalysisResourceSummary,
  AnalysisResult,
  AnalysisSummary,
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
const TOTAL = 'TOTAL';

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
const normalised = (name: string) => javaTrim(name.toUpperCase().replace(JAVA_SPACE_UNIT, '_'));

/** `ResourceFactory.getResource`'s name: normalised, then its equivalence. */
export const resourceName = (name: string) => {
  const upper = normalised(name);
  return EQUIVALENCES[upper] ?? upper;
};

/** A pathway's counter in a slot; undefined where it has none (Java's missing Counter). */
const counterOf = (pathway: StoredPathway, slot: number): StoredCounter | undefined =>
  pathway.counters.find((counter) => counter[C.slot] === slot);

/**
 * PathwayNodeData's getters for one counter, as Java reads a missing one:
 * counts 0, a ratio, p-value or FDR null.
 */
type CountAt = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
type DoubleAt = 9 | 10 | 11 | 12 | 13;
const count = (counter: StoredCounter | undefined, at: CountAt): number => counter?.[at] ?? 0;
const nullable = (counter: StoredCounter | undefined, at: DoubleAt): number | null =>
  counter?.[at] ?? null;

/**
 * A resource's name, written as given: the data file's main resources include
 * `NCBI_NUCLEOTIDE`, which the contract's AnalysisResource does not list (as
 * T031 found for the mapping's).
 */
const resourceJson = (name: string) => new RawJson(javaJson(name));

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

/** `AnalysisStoredResult.getComparator`. */
function comparator(result: StoredResult, query: ResultQuery) {
  const upper = query.sortBy?.toUpperCase();
  const type = SORT_TYPES.find((t) => t === upper) ?? 'ENTITIES_PVALUE';
  const name = resourceName(query.resource);
  const r = result.resources.findIndex((resource) => resource.name === name);
  const slot = r < 0 ? 0 : 2 + r;
  const ascending = (a: StoredPathway, b: StoredPathway) =>
    compareNullable(sortValue(type, a, slot), sortValue(type, b, slot)) ||
    genericCompare(a, b, slot);
  return query.order?.toUpperCase() === 'DESC'
    ? (a: StoredPathway, b: StoredPathway) => ascending(b, a)
    : ascending;
}

/** A Long's hashCode: its two halves exclusive-or'd. */
const longHash = (value: number) => {
  const bits = BigInt(value);
  return Number(BigInt.asIntN(32, bits ^ (bits >> 32n)));
};

/** A list sorted as `Collections.reverseOrder()` sorts it by count: descending, equal counts in place. */
const byCountDescending = <T>(entries: [T, number][]) => entries.sort((a, b) => b[1] - a[1]);

/**
 * The main resources a pathway counts (`getResources`, its counters), each
 * once in the data file's order, as `[r, counter]`.
 */
const mainCounters = (pathway: StoredPathway) =>
  pathway.counters.filter((counter) => counter[C.slot] >= 2);

/** `setHitPathways`'s summaries: each main resource's pathways with a p-value there, and each species'. */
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
      ...byCountDescending([...byResource.entries()]),
    ],
    species: byCountDescending([...bySpecies.entries()]),
  };
}

/** `filterPathways`: the pathways kept, in order, and the counts. */
function filtered(result: StoredResult, query: ResultQuery) {
  const { interactors } = result.summary;
  const upper = normalised(query.resource);
  // getMainResource: ResourceFactory.MAIN alone, which the data file's main resources that are not auxiliary are.
  const main = result.resources.findIndex((r) => r.name === upper && !r.aux);
  const slot = main >= 0 ? 2 + main : query.importableOnly ? 1 : 0;
  const kept: StoredPathway[] = [];
  const resourceHits = new Map<string, number>();
  const speciesHits = new Map<number, number>();
  // SpeciesNode.isIn: the result's species rows with the database id or the taxonomy id of one listed.
  const listed = query.species?.length
    ? new Set(
        result.species.flatMap((own, row) =>
          query.species?.some((s) => s.dbId === own.dbId || s.taxId === own.taxId) ? [row] : []
        )
      )
    : null;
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
function statistics(result: StoredResult, pathway: StoredPathway, query: ResultQuery) {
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
    // Expression values per pathway: T037's.
    ['exp', doubleList([])],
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
function pathwayJson(result: StoredResult, pathway: StoredPathway, query: ResultQuery): RawJson {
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
  constructor(from: number) {
    super(`pageSize * (page - 1) is ${from}: a page cannot start before the first pathway`);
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

/** The stored result under `token`, filtered, sorted and paged, as the operations answer it. */
export function resultAnswer(token: string, result: StoredResult, query: ResultQuery): RawJson {
  const { resources, species } = summaries(result);
  const { kept, resourceHits, speciesHits } = filtered(result, query);
  kept.sort(comparator(result, query));
  const { summary, expression } = result;
  return nonNullJson<AnalysisResult>([
    [
      'summary',
      nonNullJson<AnalysisSummary>([
        ['token', token],
        ['projection', summary.projection],
        ['interactors', summary.interactors],
        ['type', summary.type],
        ['sampleName', summary.sampleName],
        ['text', summary.text],
        ['includeDisease', summary.includeDisease],
        ['fileName', summary.fileName],
      ]),
    ],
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
    ['warnings', [...result.warnings]],
  ]);
}
