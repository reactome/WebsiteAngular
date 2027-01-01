/**
 * Identifier mapping (spec 040 T031): what a submitted identifier is in the
 * data file, as analysis-core at `74e3ffe` finds it, projects it and reports
 * it. Ported from:
 *
 * - `model/IdentifiersMap.java`: a key is the identifier upper-cased
 *   (`get(String)`, `toUpperCase`), looked up exactly. `get(AnalysisIdentifier)`,
 *   which the analysis uses (T033), adds UniProt's isoforms: an identifier
 *   that is a UniProt accession with no `-` (its upper-case form matching
 *   `UNIPROT` in full) also takes every key that starts with it and `-`
 *   (`expandIdentifierWithPolimorfism`). The mapping operations use
 *   `get(String)`, so `P04637` maps only to what its own key holds, and
 *   `P04637-2` to nothing unless it is a key itself.
 * - `model/EntityNode.java`, `getProjection`: an entity with no species (a
 *   small molecule's) is itself in every species; one of the species asked
 *   for is itself; otherwise its orthologue there, which the data file holds
 *   as `(species, entity)` pairs (contracts/data-file.md), or nothing.
 * - `methods/IdentifiersMapping.java`, `getMapping`: for each identifier, each
 *   resource of its key and each entity there, the entity's main identifier,
 *   projected when a species is asked for, skipped when `importableOnly` and
 *   the entity's resource is not one of `ResourceFactory.MAIN`
 *   (`ExternalAnalysisResultCheck.isValidResource`); then, with
 *   interactors, each interactor of the identifier's interactor key, with
 *   the key's resource and everything it interacts with in any pathway
 *   (`InteractorNode.getInteractsWith()`).
 *
 * **The order** is Java's: the answer comes out of hash sets and maps
 * (`AnalysisHelper.getMapping`'s `HashSet<String>`, `MapSet`'s `HashMap` and
 * `HashSet`s), so each is simulated with java-compat's `JavaHashMap`, every
 * element with the hashCode Java gives it: `String`'s; a `MappedIdentifier`'s
 * `Objects.hash(resource, identifier, interactsWith)`; a `MainIdentifier`'s
 * `31 * resource + id`; a `Long`'s; an `InteractorNode`'s, its accession's;
 * an `EntityNode`'s `31 * identifier + modifications`, the modifications
 * taken as none (the data file does not hold them, contracts/data-file.md).
 * Where two elements share a bucket, Java keeps the order they were added in,
 * which comes from the order analysis.bin was built in and is not in the data
 * file: here they keep the file's order. That is the open question B-L1 of
 * tasks.md's T031 record, measured there.
 *
 * Browser-safe (FR-029): no Node API.
 */
import { JavaHashMap } from '../../java-compat/java-hashmap.ts';
import type { AnalysisData } from './data.ts';
import type {
  AnalysisMappedEntity,
  AnalysisMappedIdentifier,
} from '../../../projects/contract/analysis.ts';

/**
 * One identifier an answer reports: its resource, and, for an interactor
 * alone, what it interacts with (Jackson leaves out an entity's null).
 */
type MappedIdentifier = AnalysisMappedIdentifier;

/** How the identifiers are mapped. */
export interface MappingOptions {
  /** The species (a row of `species`) to project to, or none: no projection. */
  readonly species?: number | undefined;
  /** Whether interactors are reported too. */
  readonly interactors: boolean;
  /** Whether only entities of `ResourceFactory.MAIN`'s resources are reported. */
  readonly importableOnly: boolean;
}

/** `resources.kind` of a resource in `ResourceFactory.MAIN`, the one `importableOnly` keeps. */
const MAIN_KIND = 1;

/** The `UNIPROT` expression of `expandIdentifierWithPolimorfism`, matched in full as `String.matches` does. */
const UNIPROT = /^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/;

const stringHash = JavaHashMap.stringHash;

/** `Objects.hash` of values whose hashCodes are given. */
const objectsHash = (...hashes: number[]) =>
  hashes.reduce((h, value) => (Math.imul(31, h) + value) | 0, 1);

/**
 * `Long.hashCode`: its two halves exclusive-or'd. analysis-node's one copy,
 * which result-summary.ts and found-summary.ts take from here, until T033i
 * moves Java's hashCodes to java-compat.
 */
export function longHash(value: number): number {
  const big = BigInt.asUintN(64, BigInt(value));
  return Number(BigInt.asIntN(32, big ^ (big >> 32n)));
}

/** `Identifier.hashCode` (a MainIdentifier's): `31 * resource.hashCode() + id.hashCode()`. */
const mainIdentifierHash = (resource: string, id: string) =>
  (Math.imul(31, stringHash(resource)) + stringHash(id)) | 0;

/**
 * A `java.util.HashSet` filled by `add`, each element with its hashCode and a
 * key that is equal where Java's elements are equal: its elements in Java's
 * iteration order, the first of equal ones kept.
 */
function javaSet<T>(elements: Iterable<readonly [key: string, hash: number, value: T]>): T[] {
  const hashes = new Map<string, number>();
  const set = new JavaHashMap<string, T>({ hash: (key) => hashes.get(key) ?? 0 });
  for (const [key, hash, value] of elements) {
    if (hashes.has(key)) continue;
    hashes.set(key, hash);
    set.set(key, value);
  }
  return [...set.values()];
}

/**
 * A `MapSet`'s keys as `getOrCreate` builds its `HashMap` (`computeIfAbsent`),
 * each with its hashCode, given in the order they were first added: its keys
 * in Java's iteration order.
 */
function javaMapSetKeys<T>(keys: Iterable<readonly [key: string, hash: number, value: T]>): T[] {
  const hashes = new Map<string, number>();
  const map = new JavaHashMap<string, T>({ hash: (key) => hashes.get(key) ?? 0 });
  for (const [key, hash, value] of keys) {
    if (!hashes.has(key)) hashes.set(key, hash);
    map.computeIfAbsent(key, () => value);
  }
  return [...map.values()];
}

/** A list section's row: the values between its offsets. */
function row(offsets: Uint32Array, values: Uint32Array, index: number): Uint32Array {
  return values.subarray(offsets[index] ?? 0, offsets[index + 1] ?? 0);
}

/** The pairs of a list of pairs' row. */
function* pairs(offsets: Uint32Array, values: Uint32Array, index: number) {
  const r = row(offsets, values, index);
  for (let i = 0; i + 1 < r.length; i += 2) yield [r[i] ?? 0, r[i + 1] ?? 0] as const;
}

const encoder = new TextEncoder();

/** -1, 0 or 1 as `a` sorts before, with or after `b`, byte by byte (the keys' order). */
function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

type Keys = 'identifiers' | 'interactors';

/** Key `index`'s bytes. */
const keyBytes = (data: AnalysisData, keys: Keys, index: number) =>
  data.sections[`${keys}.keys`].subarray(
    data.sections[`${keys}.keyOffsets`][index] ?? 0,
    data.sections[`${keys}.keyOffsets`][index + 1] ?? 0
  );

/** The first key not before `bytes` (binary search on the sorted keys). */
function lowerBound(data: AnalysisData, keys: Keys, bytes: Uint8Array): number {
  let low = 0;
  let high = data.sections[`${keys}.keyOffsets`].length - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (compareBytes(keyBytes(data, keys, middle), bytes) < 0) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The key Java looks an identifier up by (`toUpperCase`), as a row of the keys, or undefined. */
export function findKey(data: AnalysisData, keys: Keys, identifier: string): number | undefined {
  const bytes = encoder.encode(identifier.toUpperCase());
  const at = lowerBound(data, keys, bytes);
  const count = data.sections[`${keys}.keyOffsets`].length - 1;
  return at < count && compareBytes(keyBytes(data, keys, at), bytes) === 0 ? at : undefined;
}

/**
 * The keys `IdentifiersMap.get(AnalysisIdentifier)` reads for an identifier,
 * among the entities' keys or the interactors' (the analysis asks both maps
 * alike): its own, if any, and, for a UniProt accession without isoform,
 * every key that is the accession and `-` and more, in the keys' order.
 */
export function isoformKeys(
  data: AnalysisData,
  identifier: string,
  keys: Keys = 'identifiers'
): number[] {
  const id = identifier.toUpperCase();
  const own = findKey(data, keys, identifier);
  const found = own === undefined ? [] : [own];
  if (!UNIPROT.test(id)) return found;
  const prefix = encoder.encode(`${id}-`);
  const count = data.sections[`${keys}.keyOffsets`].length - 1;
  for (let at = lowerBound(data, keys, prefix); at < count; at += 1) {
    const key = keyBytes(data, keys, at);
    if (key.length < prefix.length || compareBytes(key.subarray(0, prefix.length), prefix) !== 0)
      break;
    found.push(at);
  }
  return found;
}

/** `SpeciesNodeFactory.HUMAN_DB_ID`: human's database id, the projections' target. */
export const HUMAN = 48887;

/** The species' row whose database id is `dbId` (48887 for human), or undefined. */
export function speciesRow(data: AnalysisData, dbId: number): number | undefined {
  const at = data.sections['species.dbId'].indexOf(dbId);
  return at < 0 ? undefined : at;
}

/**
 * The species a comparison may be with (spec 040 T038): the row of the
 * species whose database id is `dbId` when it has a hierarchy (a pathway of
 * its own), as `SpeciesComparison.getSyntheticUserData` requires; undefined
 * otherwise, Java's SpeciesNotFoundException.
 */
export function comparedSpecies(data: AnalysisData, dbId: number): number | undefined {
  const row = speciesRow(data, dbId);
  return row !== undefined && data.sections['pathways.species'].includes(row) ? row : undefined;
}

/**
 * `SpeciesComparison.getSyntheticUserData` (spec 040 T038): the main
 * identifiers of the entities of species `row`, each once, in the order
 * `EnrichmentAnalysis.analyse` walks them: a `HashSet<AnalysisIdentifier>`
 * (equal and hashed by the id's String.hashCode, default capacity) filled
 * in the entities' order, here the data file's, where Java's is
 * `getAllNodes()`'s (B-L1: only two ids in one bucket show it). So the
 * identifiers not found, and every tie the analysis breaks by what it met
 * first, come as Java's (#1589's review). A small molecule's entity, of no
 * species, is none of its.
 */
export function comparedIdentifiers(data: AnalysisData, row: number): string[] {
  const s = data.sections;
  const seen = new Set<number>();
  const ids = new JavaHashMap<string, true>();
  s['entities.species'].forEach((own, entity) => {
    const id = s['entities.mainId'][entity] ?? 0;
    if (own !== row || seen.has(id)) return;
    seen.add(id);
    ids.set(data.string(id), true);
  });
  return [...ids.keys()];
}

/** `EntityNode.getProjection`: the entity in `species`, or undefined where it has none there. */
export function project(data: AnalysisData, entity: number, species: number): number | undefined {
  const own = data.sections['entities.species'][entity] ?? -1;
  if (own === -1 || own === species) return entity;
  const { 'entities.projection.offsets': offsets, 'entities.projection.values': values } =
    data.sections;
  for (const [to, orthologue] of pairs(offsets, values, entity))
    if (to === species) return orthologue;
  return undefined;
}

/** A resource's name, and an entity's main identifier, from the string table. */
const resourceName = (data: AnalysisData, resource: number) =>
  data.string(data.sections['resources.name'][resource] ?? 0);

/** One key's `MapSet<Resource, T>`: its resources in Java's order, each with its rows, in the file's order. */
function byResource(data: AnalysisData, keys: Keys, key: number): [number, number[]][] {
  const grouped = new Map<number, number[]>();
  const s = data.sections;
  const list =
    keys === 'identifiers'
      ? pairs(s['identifiers.entities.offsets'], s['identifiers.entities.values'], key)
      : pairs(s['interactors.entities.offsets'], s['interactors.entities.values'], key);
  for (const [resource, node] of list) {
    const nodes = grouped.get(resource) ?? [];
    nodes.push(node);
    grouped.set(resource, nodes);
  }
  return javaMapSetKeys(
    [...grouped].map(
      ([resource, nodes]) =>
        [String(resource), stringHash(resourceName(data, resource)), [resource, nodes]] as const
    )
  );
}

/** An entity's main identifier, as `MappedIdentifier(MainIdentifier)` reports it. */
function mainIdentifier(data: AnalysisData, entity: number): MappedIdentifier {
  return {
    resource: resourceName(data, data.sections['entities.resource'][entity] ?? 0),
    identifier: data.string(data.sections['entities.mainId'][entity] ?? 0),
  };
}

/** The entities of one resource of a key, in `HashSet<EntityNode>`'s order (modifications taken as none). */
function entityOrder(data: AnalysisData, entities: number[]): number[] {
  return javaSet(
    entities.map((entity) => {
      const { resource, identifier } = mainIdentifier(data, entity);
      // EntityNode.hashCode: 31 * identifier + modifications, an empty list's hashCode 1.
      const hash = (Math.imul(31, mainIdentifierHash(resource, identifier)) + 1) | 0;
      return [String(entity), hash, entity] as const;
    })
  );
}

/**
 * `InteractorNode.getInteractsWith()`: `MapSet.values()` over its pathways,
 * each pathway's `HashSet<MainIdentifier>` added to a new `HashSet` in the
 * order its `HashMap<Long, …>` gives the pathways.
 */
function interactsWith(data: AnalysisData, interactor: number): MappedIdentifier[] {
  const s = data.sections;
  const perPathway = javaMapSetKeys(
    [...row(s['interactors.pathways.offsets'], s['interactors.pathways.values'], interactor)].map(
      (pathway, i) => {
        const at = (s['interactors.pathways.offsets'][interactor] ?? 0) + i;
        const members = javaSet(
          [...pairs(s['interactors.with.offsets'], s['interactors.with.values'], at)].map(
            ([resource, id]) =>
              asMainIdentifier({
                resource: resourceName(data, resource),
                identifier: data.string(id),
              })
          )
        );
        return [String(pathway), longHash(s['pathways.dbId'][pathway] ?? 0), members] as const;
      }
    )
  );
  return javaSet(perPathway.flat().map(asMainIdentifier));
}

/** A MainIdentifier as a `javaSet` element: equal by resource and id, its hashCode `Identifier`'s. */
const asMainIdentifier = (main: MappedIdentifier) =>
  [
    `${main.resource}\u0000${main.identifier}`,
    mainIdentifierHash(main.resource, main.identifier),
    main,
  ] as const;

/** `MappedIdentifier.hashCode`: `Objects.hash(resource, identifier, interactsWith)`, a List's hashCode for the last. */
function mappedHash({ resource, identifier, interactsWith }: MappedIdentifier): number {
  const list =
    interactsWith === undefined
      ? 0
      : interactsWith.reduce((h, element) => (Math.imul(31, h) + mappedHash(element)) | 0, 1);
  return objectsHash(stringHash(resource), stringHash(identifier), list);
}

/** A key equal where `MappedIdentifier.equals` is. */
const mappedKey = ({ resource, identifier, interactsWith }: MappedIdentifier): string =>
  [resource, identifier, ...(interactsWith ?? []).map(mappedKey), interactsWith ? '' : '-'].join(
    '\u0000'
  );

/**
 * What one identifier maps to, in the order Java's `HashSet<MappedIdentifier>`
 * gives, and whether `getMapping` added anything for it (`rtn.add`).
 */
function mapOne(
  data: AnalysisData,
  identifier: string,
  options: MappingOptions
): { mapsTo: MappedIdentifier[]; added: boolean } {
  const found: MappedIdentifier[] = [];
  const key = findKey(data, 'identifiers', identifier);
  if (key !== undefined)
    for (const [, entities] of byResource(data, 'identifiers', key))
      for (const entity of entityOrder(data, entities)) {
        const resource = data.sections['entities.resource'][entity] ?? 0;
        if (options.importableOnly && data.sections['resources.kind'][resource] !== MAIN_KIND)
          continue;
        const node =
          options.species === undefined ? entity : project(data, entity, options.species);
        if (node !== undefined) found.push(mainIdentifier(data, node));
      }
  const interactorKey = options.interactors ? findKey(data, 'interactors', identifier) : undefined;
  if (interactorKey !== undefined)
    for (const [resource, interactors] of byResource(data, 'interactors', interactorKey)) {
      const ordered = javaSet(
        interactors.map((interactor) => {
          const accession = data.string(data.sections['interactors.accession'][interactor] ?? 0);
          return [String(interactor), stringHash(accession), [interactor, accession]] as const;
        })
      );
      for (const [interactor, accession] of ordered)
        found.push({
          resource: resourceName(data, resource),
          identifier: accession,
          interactsWith: interactsWith(data, interactor),
        });
    }
  return {
    mapsTo: javaSet(found.map((m) => [mappedKey(m), mappedHash(m), m] as const)),
    added: found.length > 0,
  };
}

/**
 * `AnalysisHelper.getMapping` and `IdentifiersMapping.run`: each submitted
 * identifier (already de-duplicated, as the parser gives them) and what it
 * maps to, in the order Java answers: the identifiers through a `HashSet`,
 * then the `HashMap` `MapSet` builds as `getMapping` calls it. Every
 * `rtn.add` is a `computeIfAbsent`, which grows a table already past three
 * quarters full before it looks the key up: so an identifier that maps to
 * something calls it again after its own insertion, and when that insertion
 * passed the threshold (the 13th, 25th, 49th… identifier, the last), the
 * table doubles there, as Java's does.
 */
export function mapIdentifiers(
  data: AnalysisData,
  identifiers: readonly string[],
  options: MappingOptions
): AnalysisMappedEntity[] {
  const submitted = javaSet(identifiers.map((id) => [id, stringHash(id), id] as const));
  const rtn = new JavaHashMap<string, AnalysisMappedIdentifier[]>();
  for (const identifier of submitted) {
    const { mapsTo, added } = mapOne(data, identifier, options);
    rtn.computeIfAbsent(identifier, () => mapsTo);
    if (added) rtn.computeIfAbsent(identifier, () => mapsTo);
  }
  return [...rtn.entries()].map(([identifier, mapsTo]) => ({ identifier, mapsTo }));
}
