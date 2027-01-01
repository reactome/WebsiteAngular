/**
 * What an analysis found in its pathways (spec 040 T035 and T036,
 * contracts/operations.md 28-33): analysis-core `74e3ffe`'s `FoundEntities`,
 * `FoundInteractors`, `FoundElements` and
 * `AnalysisStoredResult.getFoundReactions`, over a stored result, written as
 * the service's Jackson writes them.
 *
 * **The order** is Java's hash sets' and maps', simulated with java-compat's
 * JavaHashMap. What Java reads of a pathway's `PathwayNodeData` --
 * `entities`, a `MapSet<Identifier, MainIdentifier>`, `interactors`, a
 * `MapSet<MainIdentifier, InteractorIdentifier>`, and `reactions`, a
 * `MapSet<MainResource, AnalysisReaction>` -- it reads back from the result's
 * file, and Kryo 5.3.0 rebuilds each map and set pre-sized for its number
 * and filled in the saved one's order: `MapSerializer.create` makes
 * `new HashMap(n < 3 ? n + 1 : (int) (n / 0.75f + 1f))`, and
 * `CollectionSerializer.create` `new HashSet(Math.max((int) (n / 0.75f) + 1,
 * 16))`. So each is built twice here: as the analysis filled it (`MapSet`'s
 * `computeIfAbsent`, which puts a new key at the head of its bucket, then
 * each set's `add`), and as Kryo read it back. What Java makes fresh on each
 * request (`FoundEntities`' sets and maps, `getFoundReactions`' `HashSet`) is
 * a plain HashSet or HashMap. The analysis filled its maps in the order it
 * met each identifier, which the stored form does not keep: here they are
 * filled in the stored order, so two keys that share a bucket in both tables
 * may come in another order than Java's (as T031's B-L1).
 *
 * Hashes, as Java's: an `Identifier`'s `31 * resource + id` (the resource's
 * and the identifier's `String.hashCode`), an `IdentifierMap`'s `31 * resource
 * + ids` (a set's hash the sum of its elements'), a `MainResource`'s its
 * name's, an `AnalysisReaction`'s its database id's `Long.hashCode`, an
 * `InteractorIdentifier`'s `Objects.hash(id's, accession's)`, an
 * `IdentifierSummary`'s its id's.
 *
 * Each identifier's expression values are T037's (`exp` is empty).
 */
import { JavaHashMap } from '../java-compat/java-hashmap.ts';
import { javaJson } from '../java-compat/java-json.ts';
import { doubleList, jsonList, nonNullJson, RawJson } from './answers.ts';
import {
  keptPathways,
  longHash,
  PageOutOfRange,
  pathwayIs,
  resourceJson,
  resourceName,
  type ResultQuery,
  TOTAL,
} from './result-summary.ts';
import type { StoredPathway, StoredResult } from './stored-result.ts';
import type {
  AnalysisFoundIdentifiers,
  AnalysisFoundInteractors,
  FoundEntities,
  FoundEntity,
  FoundInteractor,
  MappedIdentifiers,
} from '../../projects/contract/analysis.ts';

const stringHash = JavaHashMap.stringHash;
/** `MapSet.add` on a `MapSet<String, String>`: the key's set made by `computeIfAbsent`, then the value added. */
const addTo = (map: JavaHashMap<string, JavaHashMap<string, true>>, key: string, value: string) =>
  map.computeIfAbsent(key, () => new JavaHashMap<string, true>()).set(value, true);
/** `31 * a + b`, in int arithmetic: an `Identifier`'s and an `IdentifierMap`'s hashCode. */
const hash31 = (a: number, b: number) => (Math.imul(31, a) + b) | 0;

/** A `java.util.HashSet` of these keys, added in this order: its keys as Java iterates them. */
function hashSet<K>(keys: Iterable<K>, hash: (key: K) => number, capacity?: number): K[] {
  const set = new JavaHashMap<K, true>({ hash, ...(capacity === undefined ? {} : { capacity }) });
  for (const key of keys) set.set(key, true);
  return [...set.keys()];
}

/** Kryo 5.3.0's read of a saved HashSet: pre-sized for its number, filled in the saved order. */
const kryoSet = <K>(saved: K[], hash: (key: K) => number) =>
  hashSet(saved, hash, JavaHashMap.capacityFor(saved.length));

/** Kryo 5.3.0's read of a saved HashMap's keys: `n < 3 ? n + 1 : (int) (n / 0.75f + 1f)`. */
const kryoMap = <K>(saved: K[], hash: (key: K) => number) =>
  hashSet(
    saved,
    hash,
    saved.length < 3
      ? saved.length + 1
      : Math.trunc(Math.fround(Math.fround(saved.length / 0.75) + 1))
  );

/**
 * A `MapSet<K, V>` as the analysis filled it (`getOrCreate`'s
 * `computeIfAbsent`, then the set's `add`), read back as Kryo reads it: each
 * key, in the rebuilt map's order, with its elements in the rebuilt set's.
 */
function kryoMapSet<K, V>(
  pairs: Iterable<readonly [K, V]>,
  keyHash: (key: K) => number,
  valueHash: (value: V) => number
): [K, V[]][] {
  const filled = new JavaHashMap<K, JavaHashMap<V, true>>({ hash: keyHash });
  for (const [key, value] of pairs)
    filled
      .computeIfAbsent(key, () => new JavaHashMap<V, true>({ hash: valueHash }))
      .set(value, true);
  const sets = new Map(filled.entries());
  return kryoMap([...filled.keys()], keyHash).map((key) => [
    key,
    kryoSet([...(sets.get(key)?.keys() ?? [])], valueHash),
  ]);
}

/**
 * An `IdentifierMap`: a resource's name and its ids, a `HashSet<String>`; and
 * its hashCode when made, the bucket it keeps in a set though ids are merged
 * into it later.
 */
interface IdentifierMap {
  readonly resource: string;
  readonly ids: JavaHashMap<string, true>;
  readonly hash: number;
}

/** A `FoundEntity`: the submitted identifier and its `HashSet<IdentifierMap>` (one map per resource). */
interface Entity {
  readonly id: string;
  readonly mapsTo: JavaHashMap<IdentifierMap, true>;
}

/**
 * `new FoundEntities(nodeSummary, expNames)`: for each identifier of the
 * pathway's `entities`, its main identifiers grouped by resource (a fresh
 * `MapSet<String, String>`), each group an `IdentifierMap` in a fresh
 * `HashSet`; an identifier met again by another resource merged into the
 * first (`FoundEntity.merge`: a resource it has, its ids added, the map
 * keeping its bucket; another, its map added); and every resource in a
 * `HashSet`.
 */
function foundEntities(result: StoredResult, pathway: StoredPathway) {
  const sampleOf = (row: number) => result.samples[row] ?? [0, ''];
  const resourceOf = (r: number) => result.resources[r]?.name ?? '';
  const pairs: [key: number, sample: number][] = [];
  // Triples: a submitted identifier, the key's resource, a sample row; an Identifier is the first two.
  const keys = result.keyResources.length;
  for (let i = 0; i + 2 < pathway.found.length; i += 3)
    pairs.push([
      (pathway.found[i] ?? 0) * keys + (pathway.found[i + 1] ?? 0),
      pathway.found[i + 2] ?? 0,
    ]);
  const identifierOf = (key: number) => result.identifiers[Math.trunc(key / keys)] ?? '';
  const read = kryoMapSet(
    pairs,
    (key) =>
      hash31(stringHash(result.keyResources[key % keys] ?? ''), stringHash(identifierOf(key))),
    (sample) => {
      const [r, id] = sampleOf(sample);
      return hash31(stringHash(resourceOf(r)), stringHash(id));
    }
  );

  const resources = new JavaHashMap<string, true>();
  const identifiers: Entity[] = [];
  const byId = new Map<string, Entity>();
  for (const [key, samples] of read) {
    const mapsTo = new JavaHashMap<string, JavaHashMap<string, true>>();
    for (const sample of samples) {
      const [r, id] = sampleOf(sample);
      resources.set(resourceOf(r), true);
      addTo(mapsTo, resourceOf(r), id);
    }
    const maps = new JavaHashMap<IdentifierMap, true>({ hash: (map) => map.hash });
    for (const [resource, ids] of mapsTo.entries()) {
      let sum = 0;
      for (const id of ids.keys()) sum = (sum + stringHash(id)) | 0;
      maps.set({ resource, ids, hash: hash31(stringHash(resource), sum) }, true);
    }
    const id = identifierOf(key);
    const earlier = byId.get(id);
    if (!earlier) {
      const entity = { id, mapsTo: maps };
      identifiers.push(entity);
      byId.set(id, entity);
      continue;
    }
    for (const map of maps.keys()) {
      let same: IdentifierMap | undefined;
      for (const mt of earlier.mapsTo.keys()) if (mt.resource === map.resource) same = mt;
      if (same) for (const other of map.ids.keys()) same.ids.set(other, true);
      else earlier.mapsTo.set(map, true);
    }
  }
  const found = identifiers.map(({ id, mapsTo }): Found => [id, [...mapsTo.keys()]]);
  return { found, resources: [...resources.keys()] };
}

/** A `FoundEntity`: the submitted identifier, and its maps. */
type Found = readonly [id: string, maps: readonly IdentifierMap[]];

/**
 * `FoundEntities.filter(resource)` over found identifiers: all for `TOTAL` as
 * written; otherwise, for each map of the upper-cased resource, the
 * identifier with that map alone (`new FoundEntity(identifier, resource)`).
 */
function byResource(found: readonly Found[], resource: string): Found[] {
  if (resource === TOTAL) return [...found];
  const upper = resource.toUpperCase();
  return found.flatMap(([id, maps]) =>
    maps.filter((map) => map.resource === upper).map((map): Found => [id, [map]])
  );
}

/** A `FoundEntity` as Jackson writes it: `IdentifierSummary`'s id and values, then what it maps to. */
const entityJson = ([id, maps]: Found) =>
  nonNullJson<FoundEntity>([
    ['id', id],
    ['exp', doubleList([])],
    [
      'mapsTo',
      jsonList(
        maps.map((map) =>
          nonNullJson<MappedIdentifiers>([
            ['resource', resourceJson(map.resource)],
            ['ids', [...map.ids.keys()]],
          ])
        )
      ),
    ],
  ]);

/**
 * A `FoundInteractor`: the submitted identifier, the accessions it was found
 * as, and, under one resource, the ids it interacts with.
 */
interface Interactor {
  readonly id: string;
  readonly mapsTo: readonly string[];
  readonly resource: string;
  readonly interactsWith: readonly string[];
}

/**
 * `new FoundInteractors(nodeSummary, expNames)`: for each main identifier of
 * the pathway's `interactors` (as Kryo reads them back) and each interactor
 * it has, the submitted identifier under the main identifier's resource, and
 * what it interacts with and its accessions, each in a fresh `MapSet` keyed
 * by the identifier alone (`IdentifierSummary`), so an identifier found under
 * two resources is listed under each with everything of both; then each
 * resource's identifiers, in the fresh maps' orders.
 */
function foundInteractors(result: StoredResult, pathway: StoredPathway): Interactor[] {
  const names = result.names.length;
  const name = (row: number) => result.names[row] ?? '';
  const resourceOf = (r: number) => result.resources[r]?.name ?? '';
  const identifierOf = (row: number) => result.identifiers[row] ?? '';
  // Quadruples: an accession, the main identifier (a resource and an id), a submitted identifier.
  // A MainIdentifier is `resource * names + id`; an InteractorIdentifier `identifier * names + accession`.
  const pairs: [main: number, interactor: number][] = [];
  const quads = pathway.interactors;
  for (let i = 0; i + 3 < quads.length; i += 4)
    pairs.push([
      (quads[i + 1] ?? 0) * names + (quads[i + 2] ?? 0),
      (quads[i + 3] ?? 0) * names + (quads[i] ?? 0),
    ]);
  const read = kryoMapSet(
    pairs,
    (main) =>
      hash31(stringHash(resourceOf(Math.trunc(main / names))), stringHash(name(main % names))),
    // Objects.hash(AnalysisIdentifier.hashCode(), mapsTo): 31 * (31 + id) + accession.
    (interactor) =>
      hash31(
        hash31(1, stringHash(identifierOf(Math.trunc(interactor / names)))),
        stringHash(name(interactor % names))
      )
  );
  const summaries = new JavaHashMap<string, JavaHashMap<string, true>>();
  const interactsWith = new JavaHashMap<string, JavaHashMap<string, true>>();
  const mapsTo = new JavaHashMap<string, JavaHashMap<string, true>>();
  for (const [main, interactors] of read)
    for (const interactor of interactors) {
      const submitted = identifierOf(Math.trunc(interactor / names));
      addTo(summaries, resourceOf(Math.trunc(main / names)), submitted);
      addTo(interactsWith, submitted, name(main % names));
      addTo(mapsTo, submitted, name(interactor % names));
    }
  return [...summaries.entries()].flatMap(([resource, ids]) =>
    [...ids.keys()].map((id) => ({
      id,
      mapsTo: [...(mapsTo.get(id)?.keys() ?? [])],
      resource,
      interactsWith: [...(interactsWith.get(id)?.keys() ?? [])],
    }))
  );
}

/** `FoundInteractors.filter`'s: all for `TOTAL`, else those that interact under the resource. */
const interactorsOf = (found: readonly Interactor[], resource: string): readonly Interactor[] =>
  resource === TOTAL ? found : found.filter((i) => i.resource === resource.toUpperCase());

/** A `FoundInteractor` as Jackson writes it: `IdentifierSummary`'s id and values, then its own. */
const interactorJson = (interactor: Interactor) =>
  nonNullJson<FoundInteractor>([
    ['id', interactor.id],
    ['exp', doubleList([])],
    ['mapsTo', [...interactor.mapsTo]],
    [
      'interactsWith',
      nonNullJson<MappedIdentifiers>([
        ['resource', resourceJson(interactor.resource)],
        ['ids', [...interactor.interactsWith]],
      ]),
    ],
  ]);

/** `getPathway`: the first stored pathway the identifier is (`PathwayNodeSummary.is`). */
const pathwayOf = (result: StoredResult, identifier: string) =>
  result.pathways.find((pathway) => pathwayIs(pathway, identifier));

/**
 * `FoundElements` (operations 28 and 29) for the pathway an identifier names,
 * with `FoundEntities.filter(resource)` and `FoundInteractors.filter(resource)`;
 * undefined where it names none. The resources are all the pathway's
 * entities', whatever the filter, as Java copies them; `FoundInteractors`
 * adds none (its set is never filled).
 */
function foundElements(result: StoredResult, identifier: string, resource: string) {
  const pathway = pathwayOf(result, identifier);
  if (!pathway) return undefined;
  const { found, resources } = foundEntities(result, pathway);
  const entities = byResource(found, resource);
  const interactors = interactorsOf(foundInteractors(result, pathway), resource);
  return nonNullJson<FoundEntities>([
    ['pathway', identifier],
    ['entities', jsonList(entities.map(entityJson))],
    ['interactors', jsonList(interactors.map(interactorJson))],
    ['resources', jsonList(resources.map(resourceJson))],
    ['expNames', [...result.expression.columnNames]],
    ['foundEntities', entities.length],
    ['foundInteractors', interactors.length],
  ]);
}

/** Operation 29: the pathway's `FoundElements`; undefined (404) where it names none. */
export const foundAllAnswer = foundElements;

/** Operation 28: each listed pathway's `FoundElements`, in the list's order; empty (404) where none is. */
export function foundAllListAnswer(result: StoredResult, ids: readonly string[], resource: string) {
  const found = ids.flatMap((id) => foundElements(result, id, resource) ?? []);
  return found.length === 0 ? undefined : jsonList(found);
}

/** What paging asks for: the Integers as Spring binds them, null where absent. */
interface PageQuery {
  readonly pageSize: number | null;
  readonly page: number | null;
}

/**
 * `FoundEntities` and `FoundInteractors`' `filter(resource, pageSize, page)`
 * paging: `pageSize` all of them unless given, `page` 1, negatives 0; from
 * `pageSize * (page - 1)` in Java's int arithmetic. Null (Java's) where that
 * is not within the list; an end wrapped past the largest int, Java's
 * `subList` IllegalArgumentException, is PageOutOfRange.
 */
function pageOf<T>(list: readonly T[], query: PageQuery): T[] | null {
  const size = Math.max(query.pageSize ?? list.length, 0);
  const number = Math.max(query.page ?? 1, 0);
  const from = Math.imul(size, number - 1);
  if (!(from < list.length && from > -1)) return null;
  const to = (from + size) | 0;
  if (to < from) throw new PageOutOfRange(from, 'the page would end past the largest int');
  return list.slice(from, Math.min(to, list.length));
}

/**
 * Operation 30: `getFoundEntities` (`filter(resource)`), then
 * `filter(resource, pageSize, page)` with the resource upper-cased. The
 * counts are over every identifier found, whatever the resource; the
 * resources all the pathway's for TOTAL, else the one asked for. Undefined
 * where the pathway is none (404); null where the page is not within the
 * identifiers (`from` not in `[0, size)`), which Java answers with no body.
 */
export function foundEntitiesAnswer(
  result: StoredResult,
  identifier: string,
  query: PageQuery & { resource: string }
): RawJson | null | undefined {
  const pathway = pathwayOf(result, identifier);
  if (!pathway) return undefined;
  const { found, resources } = foundEntities(result, pathway);
  const upper = query.resource.toUpperCase();
  // filter(resource); the controller's filter(upper) of what it kept keeps all of it.
  const entities = byResource(found, query.resource);
  const page = pageOf(entities, query);
  if (page === null) return null;

  // The counts over every identifier found: the ids each maps to, and each resource's distinct ids.
  let total = 0;
  const byName = new JavaHashMap<string, JavaHashMap<string, true>>();
  for (const [, maps] of found)
    for (const map of maps) {
      total += map.ids.size;
      const ids = byName.computeIfAbsent(map.resource, () => new JavaHashMap<string, true>());
      for (const id of map.ids.keys()) ids.set(id, true);
    }
  // Collectors.toMap: a fresh HashMap, filled in the first one's order.
  const counts = new JavaHashMap<string, number>();
  for (const [name, ids] of byName.entries()) counts.set(name, ids.size);
  const countsJson = [...counts.entries()].map(([name, n]) => `${javaJson(name)}:${n}`);
  return nonNullJson<AnalysisFoundIdentifiers>([
    ['identifiers', jsonList(page.map(entityJson))],
    ['resources', jsonList((upper === TOTAL ? resources : [upper]).map(resourceJson))],
    ['expNames', [...result.expression.columnNames]],
    ['found', entities.length],
    ['totalEntitiesCount', total],
    ['resourceToMappedEntitiesCount', new RawJson(`{${countsJson.join(',')}}`)],
  ]);
}

/**
 * Operation 31 (`getTokenInteractorsPathway`): the pathway's
 * `FoundInteractors`, undefined (404) where the pathway is none or found no
 * interactor (`getFound() == 0`); then `filter(resource, pageSize, page)`,
 * the resource upper-cased (so `total` is TOTAL here): every interactor for
 * TOTAL, else those that interact under it, paged as operation 30 (null where
 * the page is not within them). `found` is the page's size; the resources
 * none for TOTAL (the constructor's set is never filled), else the one asked
 * for.
 */
export function foundInteractorsAnswer(
  result: StoredResult,
  identifier: string,
  query: PageQuery & { resource: string }
): RawJson | null | undefined {
  const pathway = pathwayOf(result, identifier);
  const all = pathway ? foundInteractors(result, pathway) : [];
  if (all.length === 0) return undefined;
  const upper = query.resource.toUpperCase();
  const page = pageOf(interactorsOf(all, upper), query);
  if (page === null) return null;
  return nonNullJson<AnalysisFoundInteractors>([
    ['identifiers', jsonList(page.map(interactorJson))],
    ['resources', jsonList(upper === TOTAL ? [] : [resourceJson(upper)])],
    ['expNames', [...result.expression.columnNames]],
    ['found', page.length],
  ]);
}

/**
 * A pathway's `reactions` as Kryo reads them back: each main resource (a row
 * of the result's) with its reactions' database ids, in the rebuilt orders.
 */
function reactionsRead(result: StoredResult, pathway: StoredPathway) {
  const pairs: [number, number][] = [];
  for (let i = 0; i + 1 < pathway.reactions.length; i += 2)
    pairs.push([
      pathway.reactions[i] ?? 0,
      result.reactions[pathway.reactions[i + 1] ?? 0]?.[0] ?? 0,
    ]);
  return kryoMapSet(pairs, (r) => stringHash(result.resources[r]?.name ?? ''), longHash);
}

/**
 * `filterPathways`, then `getFoundReactions` (operations 32 and 33): of the pathways kept,
 * those the list names, with `TOTAL` (upper-cased) each one's `getReactions(
 * importableOnly)` (every resource's, or the importable ones', into a fresh
 * HashSet); with a main or auxiliary resource (`ResourceFactory.getResource`)
 * its reactions there; with any other resource none. Each database id once,
 * out of a fresh `HashSet<Long>`.
 */
export function foundReactionsAnswer(
  result: StoredResult,
  query: ResultQuery,
  ids: readonly string[]
): RawJson {
  const total = query.resource.toUpperCase() === TOTAL;
  const name = resourceName(query.resource);
  const r = total ? -1 : result.resources.findIndex((resource) => resource.name === name);
  const found = new JavaHashMap<number, true>({ hash: longHash });
  for (const pathway of keptPathways(result, query)) {
    if (!ids.some((id) => pathwayIs(pathway, id))) continue;
    const read = reactionsRead(result, pathway);
    let reactions: number[];
    if (total)
      reactions = hashSet(
        read.flatMap(([resource, dbIds]) =>
          query.importableOnly && result.resources[resource]?.aux ? [] : dbIds
        ),
        longHash
      );
    else reactions = read.find(([resource]) => resource === r)?.[1] ?? [];
    for (const dbId of reactions) found.set(dbId, true);
  }
  return new RawJson(`[${[...found.keys()].join(',')}]`);
}
