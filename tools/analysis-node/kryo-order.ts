/**
 * A stored pathway's maps as Java reads them back (spec 040 T035, T036 and
 * T037): what the found identifiers, the interactors, the reactions and the
 * expression averages are answered from, in the orders Java's hash sets and
 * maps give them, simulated with java-compat's JavaHashMap.
 *
 * What Java reads of a pathway's `PathwayNodeData` -- `entities`, a
 * `MapSet<Identifier, MainIdentifier>`, `interactors`, a
 * `MapSet<MainIdentifier, InteractorIdentifier>`, and `reactions`, a
 * `MapSet<MainResource, AnalysisReaction>` -- it reads back from the result's
 * file, and Kryo 5.3.0 rebuilds each map and set pre-sized for its number
 * and filled in the saved one's order: `MapSerializer.create` makes
 * `new HashMap(n < 3 ? n + 1 : (int) (n / 0.75f + 1f))`, and
 * `CollectionSerializer.create` `new HashSet(Math.max((int) (n / 0.75f) + 1,
 * 16))`. So each is built twice here: as the analysis filled it (`MapSet`'s
 * `computeIfAbsent`, which puts a new key at the head of its bucket, then
 * each set's `add`), and as Kryo read it back. The analysis filled its maps
 * in the order it met each identifier, which the stored form does not keep:
 * here they are filled in the stored order, so two keys that share a bucket
 * in both tables may come in another order than Java's (as T031's B-L1).
 *
 * Hashes, as Java's: an `Identifier`'s `31 * resource + id` (the resource's
 * and the identifier's `String.hashCode`), a `MainResource`'s its name's, an
 * `AnalysisReaction`'s its database id's `Long.hashCode`, an
 * `InteractorIdentifier`'s `Objects.hash(id's, accession's)`.
 */
import { JavaHashMap } from '../java-compat/java-hashmap.ts';
import { longHash } from './core/mapping.ts';
import type { StoredPathway, StoredResult } from './stored-result.ts';

export const stringHash = JavaHashMap.stringHash;
/** `31 * a + b`, in int arithmetic: an `Identifier`'s and an `IdentifierMap`'s hashCode. */
export const hash31 = (a: number, b: number) => (Math.imul(31, a) + b) | 0;

/** A `java.util.HashSet` of these keys, added in this order: its keys as Java iterates them. */
export function hashSet<K>(keys: Iterable<K>, hash: (key: K) => number, capacity?: number): K[] {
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
  // Each hash taken once; each set kept as the values it was given, each once, in order:
  // a set of one is its value whatever the table, so only a larger one is simulated.
  const hashes = new Map<K, number>();
  const hashOf = (key: K) => {
    let hash = hashes.get(key);
    if (hash === undefined) hashes.set(key, (hash = keyHash(key)));
    return hash;
  };
  const filled = new JavaHashMap<K, V[]>({ hash: hashOf });
  for (const [key, value] of pairs) {
    const values = filled.computeIfAbsent(key, () => []);
    if (!values.includes(value)) values.push(value);
  }
  const sets = new Map(filled.entries());
  return kryoMap([...filled.keys()], hashOf).map((key) => {
    const added = sets.get(key) ?? [];
    return [key, added.length < 2 ? added : kryoSet(hashSet(added, valueHash), valueHash)];
  });
}

/**
 * A pathway's `entities` as Kryo reads them back: each `Identifier` (a
 * submitted identifier, a row of the result's `identifiers`, under the key's
 * resource, a row of `keyResources`) with its main identifiers (rows of
 * `samples`).
 */
export function entitiesRead(
  result: StoredResult,
  pathway: StoredPathway
): [identifier: number, samples: number[], keyResource: number][] {
  const resourceOf = (r: number) => result.resources[r]?.name ?? '';
  // Triples: a submitted identifier, the key's resource, a sample row; an Identifier is the first two.
  const keys = result.keyResources.length;
  const pairs: [key: number, sample: number][] = [];
  for (let i = 0; i + 2 < pathway.found.length; i += 3)
    pairs.push([
      (pathway.found[i] ?? 0) * keys + (pathway.found[i + 1] ?? 0),
      pathway.found[i + 2] ?? 0,
    ]);
  const identifierOf = (key: number) => Math.trunc(key / keys);
  return kryoMapSet(
    pairs,
    (key) =>
      hash31(
        stringHash(result.keyResources[key % keys] ?? ''),
        stringHash(result.identifiers[identifierOf(key)] ?? '')
      ),
    (sample) => {
      const [r, id] = result.samples[sample] ?? [0, ''];
      return hash31(stringHash(resourceOf(r)), stringHash(id));
    }
  ).map(([key, samples]) => [identifierOf(key), samples, key % keys]);
}

/** `InteractorIdentifier.hashCode`: `Objects.hash(id.hashCode(), mapsTo)`, 31 * (31 + id) + accession. */
export const interactorHash = (id: string, accession: string) =>
  hash31(hash31(1, stringHash(id)), stringHash(accession));

/** A `MainIdentifier` of the interactors: a main resource (a row of the result's), and an id (a row of `names`). */
export type InteractedWith = readonly [resource: number, id: number];
/** An `InteractorIdentifier`: the submitted identifier (a row of `identifiers`), and the accession (a row of `names`). */
export type InteractorFound = readonly [identifier: number, accession: number];

/** A pathway's `interactors` as Kryo reads them back: each main identifier with its interactors. */
export function interactorsRead(
  result: StoredResult,
  pathway: StoredPathway
): [InteractedWith, InteractorFound[]][] {
  const names = result.names.length;
  const name = (row: number) => result.names[row] ?? '';
  // Quadruples: an accession, the main identifier (a resource and an id), a submitted identifier.
  // A MainIdentifier is `resource * names + id`; an InteractorIdentifier `identifier * names + accession`.
  const pairs: [main: number, interactor: number][] = [];
  const quads = pathway.interactors;
  for (let i = 0; i + 3 < quads.length; i += 4)
    pairs.push([
      (quads[i + 1] ?? 0) * names + (quads[i + 2] ?? 0),
      (quads[i + 3] ?? 0) * names + (quads[i] ?? 0),
    ]);
  const split = (value: number) => [Math.trunc(value / names), value % names] as const;
  return kryoMapSet(
    pairs,
    (main) => {
      const [r, id] = split(main);
      return hash31(stringHash(result.resources[r]?.name ?? ''), stringHash(name(id)));
    },
    (interactor) => {
      const [identifier, accession] = split(interactor);
      return interactorHash(result.identifiers[identifier] ?? '', name(accession));
    }
  ).map(([main, interactors]) => [split(main), interactors.map(split)]);
}

/**
 * A pathway's `reactions` as Kryo reads them back: each main resource (a row
 * of the result's) with its reactions (rows of the result's `reactions`), in
 * the rebuilt orders; an `AnalysisReaction` hashed by its database id.
 */
export function reactionsRead(result: StoredResult, pathway: StoredPathway): [number, number[]][] {
  const pairs: [number, number][] = [];
  for (let i = 0; i + 1 < pathway.reactions.length; i += 2)
    pairs.push([pathway.reactions[i] ?? 0, pathway.reactions[i + 1] ?? 0]);
  return kryoMapSet(
    pairs,
    (r) => stringHash(result.resources[r]?.name ?? ''),
    (reaction) => longHash(result.reactions[reaction]?.[0] ?? 0)
  );
}

/**
 * A pathway's `entitiesResult` as Kryo reads it back: the counter slots of its
 * main resources (2 + r), a `HashMap<MainResource, Counter>` hashed by the
 * resource's name, filled in the stored counters' order (an import's, the
 * file's; an analysis's, the data file's, where Java's is its build's: B-L1).
 */
export function countersRead(result: StoredResult, pathway: StoredPathway): number[] {
  const hash = (slot: number) => stringHash(result.resources[slot - 2]?.name ?? '');
  const slots = pathway.counters.map((counter) => counter[0]).filter((slot) => slot >= 2);
  return kryoMap(hashSet(slots, hash), hash);
}
