/**
 * Interactions clustered as micluster 1.7.14 clusters them for the Java
 * ContentService's PSICQUIC queries (spec 033 T008, research-psicquic.md §5):
 * each MITAB line merged into the cluster of the same pair of interactors,
 * with the accessions, publications, experiments and method/type pairs the
 * MI-score and the per-resource clients then read.
 *
 * Written for this repository from micluster's behaviour; no micluster source
 * text is copied. What decides the answer, and is kept deliberately:
 * - **Every map is a Java HashMap**, in Java's iteration order: which
 *   accession is "the first" of a side, which other accession becomes an
 *   accession when there is none, and the order the evidences and the method
 *   pairs come out in all depend on it (java-hashmap.ts).
 * - **A line's A and B with the same key share one list of cluster ids**:
 *   adding the new cluster to "A's list" and to "B's list" adds it twice.
 * - **UniProt's accession is kept unversioned only on its second sighting
 *   under another letter case** of the database name: the first is kept as
 *   given (updateAccMap).
 * - **The publication** is the last pubmed of the line, else its doi, else
 *   its imex, else its last other.
 * - **The experiment** is the line's first interaction id, filed under its
 *   database, or under the source database's text when it has none (a null
 *   text files nothing). Its map starts at a table of 2, not 16, because
 *   micluster only ever adds to it through putAll (measured on JDK 11).
 * - **A method/type pair** is equal to another ignoring case, but hashed with
 *   case: two pairs that differ only in case are one pair only if they fall in
 *   one bucket. Keyed here by the exact text, so they are two; with the
 *   ontology's ids, case variants do not arise.
 *
 * Every "added once" and "found in both" is a lookup, not a scan of what is
 * there (the review of 17 Dec 2026: one line of 6,000 publications took
 * 0.45 s, a scan for each against all before it), in the order Java gives.
 */
import { JavaHashMap } from '../java-compat/java-hashmap.ts';
import type { Confidence, MitabInteraction, Xref } from './psicquic-mitab.ts';

/** A pair's key: the method and the type, either absent. */
const PAIR_SEPARATOR = '\u0000';

/** MethodTypePair.hashCode: 31 × the method's hash + the type's, an absent one 0. */
function pairHash(key: string): number {
  const [method = '', type = ''] = key.split(PAIR_SEPARATOR);
  const h = (text: string) => (text === '\u0001' ? 0 : JavaHashMap.stringHash(text));
  return (Math.imul(31, h(method)) + h(type)) | 0;
}

/** The pair's key; an absent method or type is \u0001, which no MI id is. */
function pairKey(method: string | null, type: string | null): string {
  return `${method ?? '\u0001'}${PAIR_SEPARATOR}${type ?? '\u0001'}`;
}

/** A pair key's method and type, an absent one null. */
export function pairOf(key: string): { method: string | null; type: string | null } {
  const [method = '', type = ''] = key.split(PAIR_SEPARATOR);
  return { method: method === '\u0001' ? null : method, type: type === '\u0001' ? null : type };
}

/** One cluster: micluster's EncoreInteraction, as much of it as the answer reads. */
export interface Cluster {
  id: number;
  accsA: JavaHashMap<string, string>;
  accsB: JavaHashMap<string, string>;
  otherA: JavaHashMap<string, string[]>;
  otherB: JavaHashMap<string, string[]>;
  publications: Xref[];
  experimentToPubmed: JavaHashMap<string, string>;
  experimentToDatabase: JavaHashMap<string, string[]>;
  /** Method/type pair (pairKey) to the publications that show it; a "" publication included. */
  pairs: JavaHashMap<string, string[]>;
  confidences: Confidence[];
  distinctPublications: JavaHashMap<string, true>;
}

/** micluster's UniProt accession pattern, whole and in any case. */
const UNIPROT_ACC = /^(?:[A-Z][0-9][A-Z0-9]{3}[0-9]|[A-Z][0-9][A-Z0-9]{3}[0-9]-[0-9]+)$/i;

/** Binary2Encore.updateAccMap: one identifier offered to the side's accessions. */
function updateAccs(
  accs: JavaHashMap<string, string>,
  acc: string,
  databases: string[],
  source: string
) {
  for (const database of databases) {
    if (source.toLowerCase() !== database.toLowerCase()) continue;
    if (database.toLowerCase() === 'uniprotkb') {
      if (accs.has('uniprotkb')) continue;
      if (!accs.has(source)) accs.set(source, acc);
      else if (UNIPROT_ACC.test(acc)) {
        const dot = acc.indexOf('.');
        accs.set(source, dot === -1 ? acc : acc.slice(0, dot));
      }
    } else if (!accs.has(source)) {
      accs.set(source, acc);
    }
  }
}

/**
 * Each list's keys, made at the first `pushOnce` to it: every later addition
 * to a list goes through pushOnce, so its keys stay its items'.
 */
const listKeys = new WeakMap<unknown[], Set<string>>();

/** `item` pushed onto `list` unless an item of the same key is there: Java's contains, then add. */
function pushOnce<T>(list: T[], item: T, key: (item: T) => string) {
  let keys = listKeys.get(list);
  if (!keys) {
    keys = new Set(list.map(key));
    listKeys.set(list, keys);
  }
  const itemKey = key(item);
  if (keys.has(itemKey)) return;
  keys.add(itemKey);
  list.push(item);
}

const itself = (text: string) => text;
const xrefKey = (x: Xref) => JSON.stringify([x.database, x.identifier]);
const confidenceKey = (c: Confidence) => JSON.stringify([c.type, c.value]);

/** Binary2Encore.updateOtherAccMap: kept once per database, in arrival order. */
function updateOther(other: JavaHashMap<string, string[]>, source: string, acc: string) {
  const list = other.get(source);
  if (!list) other.set(source, [acc]);
  else pushOnce(list, acc, itself);
}

/** Binary2Encore.getInteractorAccs: a side's accessions and its other identifiers. */
function sideAccessions(side: MitabInteraction['interactorA'], databases: string[]) {
  const accs = new JavaHashMap<string, string>();
  const other = new JavaHashMap<string, string[]>();
  if (side) {
    const offered: [string, string][] = [
      ...side.identifiers.map((x): [string, string] => [x.identifier, x.database]),
      ...side.alternativeIdentifiers.map((x): [string, string] => [x.identifier, x.database]),
      ...side.aliases.map((x): [string, string] => [x.name, x.dbSource]),
    ];
    for (const [acc, source] of offered) {
      const before = accs.size;
      updateAccs(accs, acc, databases, source);
      if (accs.size === before) updateOther(other, source, acc);
    }
  }
  // None from the list: the first other one, in Java's order, becomes the accession.
  if (accs.size === 0) {
    const [first] = other.keys();
    if (first !== undefined) {
      accs.set(first, other.get(first)?.[0] ?? '');
      other.delete(first);
    }
  }
  return { accs, other };
}

/** The line's publication: the last pubmed, else doi, else imex, else the last other. */
function publicationOf(line: MitabInteraction): string {
  let pubmed = '';
  let doi = '';
  let imex = '';
  let other = '';
  for (const { database, identifier } of line.publications) {
    const db = database.toLowerCase();
    if (db === 'pubmed') pubmed = identifier;
    else if (db === 'doi') doi = identifier;
    else if (db === 'imex') imex = identifier;
    else other = identifier;
  }
  return pubmed || doi || imex || other;
}

/** AbstractEncoreInteraction.setMapping: a value added to a key's list once. */
function addToList(map: JavaHashMap<string, string[]>, key: string | null, value: string | null) {
  if (key === null || value === null) return;
  const list = map.get(key);
  if (!list) map.set(key, [value]);
  else pushOnce(list, value, itself);
}

function addPublications(target: Xref[], publications: Xref[]) {
  for (const p of publications) pushOnce(target, p, xrefKey);
}

function addConfidences(target: Confidence[], confidences: Confidence[]) {
  for (const c of confidences) pushOnce(target, c, confidenceKey);
}

/** Whether ascending `ids` holds `id`: by halves. */
function holds(ids: number[], id: number): boolean {
  let low = 0;
  let high = ids.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const at = ids[middle] ?? 0;
    if (at === id) return true;
    if (at < id) low = middle + 1;
    else high = middle - 1;
  }
  return false;
}

/**
 * The first of `a`'s cluster ids also in `b`, or 0. A key's ids are added
 * in the order the clusters are made, so both lists ascend, and the first
 * of `a`'s in `b` is the least in both: found from the shorter list, each
 * looked for in the longer by halves.
 */
export function firstShared(a: number[], b: number[]): number {
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  for (const id of shorter) if (holds(longer, id)) return id;
  return 0;
}

/** Binary2Encore.getEncoreInteractionForScoring: one line as a cluster of its own. */
function fromLine(line: MitabInteraction, databases: string[]): Cluster {
  const publication = publicationOf(line);
  const a = sideAccessions(line.interactorA, databases);
  const b = sideAccessions(line.interactorB, databases);
  const cluster: Cluster = {
    id: 0,
    accsA: a.accs,
    accsB: b.accs,
    otherA: a.other,
    otherB: b.other,
    publications: [],
    experimentToPubmed: new JavaHashMap(),
    // micluster fills this map only through putAll, and a HashMap given its
    // first entry by putAll, before it has a table, sizes the table for that
    // one entry: 2 slots, then 4, 8 and on, not 16. Its order follows.
    experimentToDatabase: new JavaHashMap({ capacity: 2 }),
    pairs: new JavaHashMap({ hash: pairHash }),
    confidences: [],
    distinctPublications: new JavaHashMap(),
  };
  addPublications(cluster.publications, line.publications);
  const [first] = line.interactionIds;
  const experiment = first?.identifier ?? '';
  const database = first?.database ?? '';
  if (!cluster.experimentToPubmed.has(experiment))
    cluster.experimentToPubmed.set(experiment, publication);
  addToList(
    cluster.experimentToDatabase,
    experiment,
    database.length > 0
      ? database
      : (line.sourceDatabases[0]?.text ?? (line.sourceDatabases.length > 0 ? null : ''))
  );
  addConfidences(cluster.confidences, line.confidences);
  if (publication.length > 0) cluster.distinctPublications.set(publication, true);

  const types = line.interactionTypes.map((x) => x.identifier);
  const methods = line.detectionMethods.map((x) => x.identifier);
  const add = (method: string | null, type: string | null) => {
    const key = pairKey(method, type);
    const list = cluster.pairs.get(key);
    if (list) list.push(publication);
    else cluster.pairs.set(key, [publication]);
  };
  if (types.length === 1 && methods.length > 1) for (const m of methods) add(m, types[0] ?? null);
  else if (types.length > 1 && methods.length === 1)
    for (const t of types) add(methods[0] ?? null, t);
  else if (methods.length === types.length) methods.forEach((m, i) => add(m, types[i] ?? null));
  else if (methods.length === 0 && types.length > 0) for (const t of types) add(null, t);
  else if (types.length === 0 && methods.length > 0) for (const m of methods) add(m, null);
  else {
    for (const t of types) add(null, t);
    for (const m of methods) add(m, null);
  }
  return cluster;
}

/** AbstractInteractionCluster.getInteractorFromAccs: the first of the list present, else Java's first. */
function keyOf(accs: JavaHashMap<string, string>, databases: string[]): string {
  for (const database of databases) {
    const acc = accs.get(database);
    if (acc !== undefined) return acc;
  }
  const [first] = accs.values();
  return first ?? '';
}

/** InteractionCluster.mergeWithExistingEncoreInteraction: a line's cluster folded into one already made. */
function merge(into: Cluster, line: Cluster) {
  const values = [...into.accsA.values()];
  const lineA = [...line.accsA.values()];
  const swap = !values.some((acc) => lineA.includes(acc));
  const [a, b, otherA, otherB] = swap
    ? [line.accsB, line.accsA, line.otherB, line.otherA]
    : [line.accsA, line.accsB, line.otherA, line.otherB];
  for (const [db, acc] of a.entries()) if (!into.accsA.has(db)) into.accsA.set(db, acc);
  for (const [db, acc] of b.entries()) if (!into.accsB.has(db)) into.accsB.set(db, acc);
  for (const [db, accs] of otherA.entries())
    for (const acc of accs) addToList(into.otherA, db, acc);
  for (const [db, accs] of otherB.entries())
    for (const acc of accs) addToList(into.otherB, db, acc);
  addPublications(into.publications, line.publications);
  for (const [experiment, pubmed] of line.experimentToPubmed.entries())
    if (!into.experimentToPubmed.has(experiment)) into.experimentToPubmed.set(experiment, pubmed);
  for (const [experiment, databases] of line.experimentToDatabase.entries())
    for (const database of databases) addToList(into.experimentToDatabase, experiment, database);
  for (const [key, pubmeds] of line.pairs.entries()) {
    const existing = into.pairs.get(key);
    if (!existing) into.pairs.set(key, pubmeds);
    else for (const p of pubmeds) pushOnce(existing, p, itself);
  }
  addConfidences(into.confidences, line.confidences);
  for (const p of line.distinctPublications.keys()) into.distinctPublications.set(p, true);
}

/**
 * The clusters of a MITAB answer's interactions, in id order (which is Java's
 * order for its HashMap of them: small ints in a table larger than their
 * count). `databases` is the client's list for details, or undefined for a
 * summary, which clusters on micluster's default, uniprotkb and chebi.
 */
export function clusterInteractions(lines: MitabInteraction[], databases?: string): Cluster[] {
  const list = (databases ?? 'uniprotkb,chebi').split(',');
  const clusters: Cluster[] = [];
  const interactorMapping = new Map<string, number[]>();
  const synonymMapping = new Map<string, string>();
  const selves = selfClusters();
  for (const line of lines) {
    const cluster = fromLine(line, list);
    if (cluster.accsA.size === 0 && cluster.accsB.size === 0) continue;
    let keyA: string;
    let keyB: string;
    if (cluster.accsA.size > 0 && cluster.accsB.size > 0) {
      keyA = keyOf(cluster.accsA, list);
      keyB = keyOf(cluster.accsB, list);
    } else if (cluster.accsA.size > 0) {
      keyA = keyOf(cluster.accsA, list);
      keyB = '-';
    } else {
      keyB = keyOf(cluster.accsB, list);
      keyA = '-';
    }
    // Each side's cluster ids, through a synonym when the key is not one; the
    // same list object for both sides when they resolve to one key.
    const idsOf = (key: string): [string, number[]] => {
      const direct = interactorMapping.get(key);
      if (direct) return [key, direct];
      const synonym = synonymMapping.get(key);
      if (synonym !== undefined) return [synonym, interactorMapping.get(synonym) ?? []];
      return [key, []];
    };
    const [resolvedA, idsA] = idsOf(keyA);
    const [resolvedB, idsB] = idsOf(keyB);
    keyA = resolvedA;
    keyB = resolvedB;

    let found = 0;
    if (keyA.toLowerCase() === keyB.toLowerCase()) {
      // The first of the key's clusters whose sides share an accession.
      if (interactorMapping.has(keyA)) found = selves.first(idsA);
    } else {
      found = firstShared(idsA, idsB);
    }
    for (const acc of cluster.accsA.values())
      if (!synonymMapping.has(acc) && acc.toLowerCase() !== keyA.toLowerCase())
        synonymMapping.set(acc, keyA);
    for (const acc of cluster.accsB.values())
      if (!synonymMapping.has(acc) && acc.toLowerCase() !== keyB.toLowerCase())
        synonymMapping.set(acc, keyB);

    const existing = found > 0 ? clusters[found - 1] : undefined;
    if (existing) {
      merge(existing, cluster);
      selves.check(existing);
      continue;
    }
    cluster.id = clusters.length + 1;
    clusters.push(cluster);
    const id = cluster.id;
    /** The key's list, new, with this cluster. */
    const listOf = (key: string) => {
      const list = [id];
      selves.joined(list, id);
      interactorMapping.set(key, list);
    };
    /** This cluster added to the key's list. */
    const addTo = (key: string, list: number[]) => {
      list.push(id);
      selves.joined(list, id);
      interactorMapping.set(key, list);
    };
    if (idsA.length === 0 && idsB.length === 0) {
      listOf(keyA);
      if (keyA.toLowerCase() !== keyB.toLowerCase()) listOf(keyB);
    }
    if (idsA.length === 0 && idsB.length > 0) {
      listOf(keyA);
      addTo(keyB, idsB);
    }
    if (idsA.length > 0 && idsB.length === 0) {
      listOf(keyB);
      addTo(keyA, idsA);
    }
    if (idsA.length > 0 && idsB.length > 0) {
      addTo(keyB, idsB);
      // When both sides share one list, Java adds the id to it a second time.
      addTo(keyA, idsA);
    }
    selves.check(cluster);
  }
  return clusters;
}

/**
 * The clusters whose two sides share an accession, and for each key's list
 * of cluster ids the first of them in it: what the same-key search of
 * clusterInteractions asks, answered without a scan of the list (a crafted
 * answer of such lines took 101 s, the review of 17 Dec 2026). A cluster's
 * sides only grow, so once it shares an accession it always does: each is
 * checked when it is made and after each merge into it.
 */
function selfClusters() {
  const selves = new Set<number>();
  const listsOf = new Map<number, number[][]>();
  const firsts = new WeakMap<number[], number>();
  const note = (list: number[], id: number) => {
    const first = firsts.get(list);
    // A list ascends, so the least is the first.
    if (first === undefined || id < first) firsts.set(list, id);
  };
  return {
    /** The first cluster of the list whose sides share an accession, or 0. */
    first: (list: number[]) => firsts.get(list) ?? 0,
    /** The cluster added to the list. */
    joined(list: number[], id: number) {
      const lists = listsOf.get(id);
      if (lists) lists.push(list);
      else listsOf.set(id, [list]);
      if (selves.has(id)) note(list, id);
    },
    /** The cluster, made or merged into, checked: noted in its lists once its sides share one. */
    check(cluster: Cluster) {
      if (selves.has(cluster.id)) return;
      const b = new Set(cluster.accsB.values());
      if (![...cluster.accsA.values()].some((acc) => b.has(acc))) return;
      selves.add(cluster.id);
      for (const list of listsOf.get(cluster.id) ?? []) note(list, cluster.id);
    },
  };
}
