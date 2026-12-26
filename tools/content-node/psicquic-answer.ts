/**
 * From clusters to the Java ContentService's PSICQUIC answers (spec 033 T011,
 * research-psicquic.md §8-10): each accession's interactions filtered,
 * rounded, de-duplicated and ordered as interactor-core 1.1.5 does it, and
 * written as content-service's Jackson writes them.
 *
 * Written for this repository from their behaviour; no source text is
 * copied. What decides the bytes, kept deliberately:
 * - **A cluster is turned so the asked accession is A** (compared with case),
 *   kept if its score is at least 0.45, then rounded to 0.001 (Math.round).
 * - **De-duplication** groups by partner in a HashMap of TreeSets that order
 *   by score alone: of two with one partner and one rounded score the first
 *   is kept, and of the rest the highest. The groups come out in HashMap
 *   order, then a stable sort by score and a reverse put ties in reverse.
 * - **The entities' order and ids** follow Java's HashMap of accessions,
 *   filled in the order its ConcurrentHashMap gave them for a POST (one
 *   thread below ten accessions, as here; Java's own order is not stable
 *   with two, research §12). An accession with no interactions is skipped
 *   and uses no id.
 * - **The summary counts** every interaction a client makes of a cluster
 *   with a score of at least 0.45, before any turning, rounding or
 *   de-duplication, on clusters made with micluster's default list (§10).
 * - **The JSON** leaves out empty fields (non_empty): no `entities` when none,
 *   no `evidences` when 0, no alias or URL when null or empty. Scores are
 *   Double.toString's; NaN and the infinities are strings, as Jackson writes
 *   them, and a custom pair's missing score is left out. A character beyond
 *   the BMP is two escapes, as Jackson's UTF-8 generator writes it.
 * - **A custom token's answer** (T022) is written by the same code, with the
 *   token as its resource and `custom`'s URLs. Its evidence is a visitor's
 *   text, so Toolbox's failures on it are Java's too: `id#` has no
 *   database (an ArrayIndexOutOfBoundsException), `id##db` an empty one
 *   (ResourceURL.getByName's null, a NullPointerException).
 */
import { jdk11DoubleText } from '../java-compat/java-double.ts';
import { JavaConcurrentHashMap, JavaHashMap } from '../java-compat/java-hashmap.ts';
import { type ClientInteraction, clientFor, clientInteraction } from './psicquic-clients.ts';
import { type Cluster, pairOf } from './psicquic-cluster.ts';
import { jdk11FloatText } from './java-float.ts';
import { javaUpperCase } from './java-upper-case.ts';
import { miScore, type Ontology } from './psicquic-score.ts';

/** MINIMUM_VALID_SCORE: kept at or above. */
const MINIMUM_SCORE = 0.45;

/** One interaction of an answer: the partner, after any turn and the rounding. */
export interface AnswerInteraction {
  /** A custom pair's partner stored as `-` has no accession, which Java's writing dereferences. */
  readonly partner: { acc: string | null; alias: string | null };
  /** A custom pair's may be missing. */
  readonly score: number | null;
  readonly evidences: string[];
}

/** A PSICQUIC answer's interaction, which always has a score. */
type Scored = AnswerInteraction & {
  readonly partner: { acc: string; alias: string | null };
  readonly score: number;
};

/**
 * A RuntimeException writing an answer throws in Java, which the content
 * service answers as a 500 (GlobalExceptionHandler): a NullPointerException
 * with its "Something unexpected happened" message, any other with its own.
 */
export class JavaAnswerFailure extends Error {
  readonly nullPointer: boolean;
  constructor(message: string, nullPointer = false) {
    super(message);
    this.nullPointer = nullPointer;
  }
}

/**
 * String.trim: up to U+0020 off both ends, and nothing above it. java-text's
 * own, which this leaf may not import (boundaries.spec: a leaf imports only
 * leaves), as custom-interactors-parse and jsoup-text keep theirs.
 */
function javaTrim(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) <= 0x20) start += 1;
  while (end > start && text.charCodeAt(end - 1) <= 0x20) end -= 1;
  return text.slice(start, end);
}

/** Each cluster's client interaction, with the score Java writes into it. */
function interactionsOf(
  resource: string,
  clusters: Cluster[],
  ontology: Ontology
): ClientInteraction[] {
  const client = clientFor(resource);
  return clusters.flatMap((cluster) => {
    const pairs = [...cluster.pairs.entries()].map(([key, pubs]) => ({
      ...pairOf(key),
      publications: pubs.length,
    }));
    const score = jdk11FloatText(miScore(pairs, cluster.distinctPublications.size, ontology));
    const interaction = clientInteraction(client, cluster, score);
    return interaction ? [interaction] : [];
  });
}

/** Math.round(score × 1000) / 1000, as Java rounds: half up. */
const round = (score: number) => Math.floor(score * 1000 + 0.5) / 1000;

/**
 * An accession's interactions as getClusteredInteraction, then
 * removeDuplicatedInteractor, then the sort and reverse, give them.
 */
export function detailsOf(
  acc: string,
  resource: string,
  clusters: Cluster[],
  ontology: Ontology
): AnswerInteraction[] {
  const kept: Scored[] = [];
  for (const it of interactionsOf(resource, clusters, ontology)) {
    const [, partner] = it.a.acc === acc ? [it.a, it.b] : [it.b, it.a];
    if (it.score >= MINIMUM_SCORE)
      kept.push({ partner, score: round(it.score), evidences: it.evidences });
  }
  // A HashMap of partner to a set ordered by score alone: an equal score is not added.
  const byPartner = new JavaHashMap<string, Scored[]>();
  for (const it of kept) {
    const set = byPartner.get(it.partner.acc);
    if (!set) byPartner.set(it.partner.acc, [it]);
    else if (!set.some((other) => other.score === it.score)) {
      set.push(it);
      set.sort((x, y) => x.score - y.score);
    }
  }
  // The highest of each group, groups in HashMap order; then sorted (stably) and reversed.
  const unique = [...byPartner.values()].map((set) => set[set.length - 1] as Scored);
  return unique.sort((x, y) => x.score - y.score).reverse();
}

/** How many interactions countInteraction counts for an accession (§10). */
export function countOf(resource: string, clusters: Cluster[], ontology: Ontology): number {
  return interactionsOf(resource, clusters, ontology).filter((it) => it.score >= MINIMUM_SCORE)
    .length;
}

/**
 * The accessions of a POST in the order Java's answer lists them: the body's
 * HashSet, its fetches put in a ConcurrentHashMap as one thread finishes
 * them, then copied into a HashMap. Fetches that failed are not there.
 */
export function postOrder(body: string[], fetched: (acc: string) => boolean): string[] {
  const set = new JavaHashMap<string, true>();
  for (const acc of body) set.set(acc, true);
  const done = new JavaConcurrentHashMap<true>();
  for (const acc of set.keys()) if (fetched(acc)) done.set(acc, true);
  const ret = new JavaHashMap<string, true>();
  for (const acc of done.keys()) ret.set(acc, true);
  return [...ret.keys()];
}

// -- ResourceURL and Toolbox, for the URLs --------------------------------------

const PROTEIN = 'http://www.uniprot.org/uniprot/##ID##';
const CHEMICAL = 'https://www.ebi.ac.uk/chebi/searchId.do?chebiId=##ID##';
const INTERACTION =
  'http://www.ebi.ac.uk/intact/pages/interactions/interactions.xhtml?query=##ID##';

interface ResourceUrl {
  protein: string | null;
  chemical: string | null;
  hasEvidenceUrl: boolean;
  multivalued: boolean;
}
const R = (
  protein: string | null,
  chemical: string | null,
  hasEvidenceUrl: boolean,
  multivalued: boolean
): ResourceUrl => ({
  protein,
  chemical,
  hasEvidenceUrl,
  multivalued,
});
const RESOURCE_URLS: Record<string, ResourceUrl> = {
  APID: R(PROTEIN, null, false, false),
  BIOGRID: R('http://www.ncbi.nlm.nih.gov/gene/##ID##', null, true, false),
  BIND: R(null, CHEMICAL, true, false),
  BINDINGDB: R(
    'http://www.bindingdb.org/bind/chemsearch/marvin/MolStructure.jsp?monomerid=##ID##',
    CHEMICAL,
    false,
    false
  ),
  CHEMBL: R(PROTEIN, null, false, false),
  DIP: R(PROTEIN, null, true, false),
  DRUGBANK: R(null, null, false, false),
  INNATEDB: R('http://innatedb.com/getGeneCard.do?id=##ID##', null, true, false),
  INNATEDBALL: R('http://innatedb.com/getGeneCard.do?id=##ID##', null, true, false),
  IREFINDEX: R(null, null, false, false),
  INTEROPORC: R(PROTEIN, null, false, false),
  MATRIXDB: R(PROTEIN, CHEMICAL, false, false),
  MENTHA: R(PROTEIN, null, true, false),
  REACTOME: R(PROTEIN, null, false, false),
  REACTOMEFIS: R(PROTEIN, null, false, false),
  SPIKE: R(PROTEIN, null, false, false),
  GENEMANIA: R(null, null, false, false),
  BAR: R(null, null, false, false),
  EBIGOANONINTACT: R(PROTEIN, CHEMICAL, false, false),
  VIRHOSTNET: R(PROTEIN, null, false, false),
  STATIC: R(PROTEIN, CHEMICAL, true, true),
  ZINC: R('http://zinc15.docking.org/substances/##ID##', CHEMICAL, true, false),
  CUSTOM: R(null, null, true, true),
};
/** The evidence URLs an entry with them has, by database. */
const EVIDENCE_URLS: Record<string, string> = {
  BIOGRID: 'http://thebiogrid.org/##ID##',
  INNATEDB: 'http://innatedb.com/getInteractionCard.do?idinteraction=##ID##',
  INNATEDBALL: 'http://innatedb.com/getInteractionCard.do?idinteraction=##ID##',
  DIP: 'http://dip.doe-mbi.ucla.edu/dip/DIPview.cgi?ID=##ID##',
  BIND: 'http://bond.unleashedinformatics.com/Action?identifier=bindid&idsearch=##ID##',
  BINDINGDB: 'http://www.bindingdb.org/bind/chemsearch/marvin/MolStructure.jsp?monomerid=##ID##',
  INTACT: INTERACTION,
  STATIC: INTERACTION,
  MINT: INTERACTION,
  CHEMBL: 'https://www.ebi.ac.uk/chembldb/index.php/assay/inspect/##ID##',
  ZINC: 'http://zinc15.docking.org/genes/NR4A1/observations/?zinc_id=##ID##',
};

/** ResourceURL.getByName: upper case, dashes removed; STATIC for an unlisted name. */
function urlsOf(name: string): ResourceUrl & { name: string } {
  const term = name.toUpperCase().replaceAll('-', '');
  const found = RESOURCE_URLS[term];
  return found
    ? { ...found, name: term }
    : { ...(RESOURCE_URLS['STATIC'] as ResourceUrl), name: 'STATIC' };
}

const UNIPROT = /[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9]([A-Z][A-Z0-9]{2}[0-9]){1,2}/;

/** Toolbox.getAccessionURL. */
function accessionUrl(acc: string, resource: string): string | null {
  if (acc.startsWith('EBI-')) return null;
  const urls = urlsOf(resource);
  const url =
    acc.startsWith('CHEBI:') || acc.startsWith('CHEMBL')
      ? urls.chemical
      : UNIPROT.test(acc)
        ? PROTEIN
        : urls.protein;
  return url === null ? null : url.replaceAll('##ID##', acc);
}

/**
 * String.split on "#", as Java's: trailing empty strings removed, so "id#"
 * is one piece and "#" none.
 */
function splitHash(text: string): string[] {
  const parts = text.split('#');
  while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop();
  return parts;
}

/** Toolbox.getEvidencesURL: the first database's evidences, in HashMap order, as one URL. */
function evidencesUrl(evidences: string[], resource: string): string | null {
  if (evidences.length === 0 || !urlsOf(resource).hasEvidenceUrl) return null;
  // A HashMap of database to a sorted set of ids.
  const byDatabase = new JavaHashMap<string, string[]>();
  let database = resource.toUpperCase().replaceAll('-', '');
  for (let evidence of evidences) {
    if (evidence.includes('#')) {
      const parts = splitHash(evidence);
      // eviArray[0], then eviArray[1]: past the end, Java's exception.
      const [id, db] = parts;
      if (id === undefined || db === undefined)
        throw new JavaAnswerFailure(
          `Index ${String(parts.length)} out of bounds for length ${String(parts.length)}`
        );
      evidence = id;
      database = javaUpperCase(db);
    }
    const set = byDatabase.get(database);
    if (!set) byDatabase.set(database, [evidence]);
    else if (!set.includes(evidence)) set.push(evidence);
  }
  const [key] = byDatabase.keys();
  if (key === undefined) return null;
  // ResourceURL.getByName("") is null, which the next line dereferences.
  if (key === '') throw new JavaAnswerFailure('getByName("") is null', true);
  const ids = [...(byDatabase.get(key) ?? [])].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  const keyUrls = urlsOf(key);
  const term = keyUrls.multivalued ? ids.join('%20OR%20') : (ids[0] ?? '');
  if (term === '') return null;
  const url = keyUrls.hasEvidenceUrl ? (EVIDENCE_URLS[key] ?? INTERACTION) : INTERACTION;
  return url.replaceAll('##ID##', term);
}

/** Interactor.getAliasWithoutSpecies(true): "_HUMAN" and "HUMAN" removed, trimmed, "_" a space. */
function aliasWithoutSpecies(alias: string | null): string | null {
  if (alias === null) return null;
  // Java's String.replace replaces every occurrence.
  return javaTrim(alias.replaceAll('_HUMAN', '').replaceAll('HUMAN', '')).replaceAll('_', ' ');
}

// -- Writing, as content-service's Jackson writes it ------------------------------

/**
 * A string as Jackson's UTF-8 generator writes it, which Spring writes the
 * answer with: JSON.stringify's, but every surrogate, paired or not, an
 * escape of its own (`\uD83D\uDE00`, as jackson-core 2.13 writes a
 * character beyond the BMP), and an escape's hex in upper case
 * (`\u001F`). Only an escape is changed, an odd run of backslashes before
 * the `u`.
 */
const string = (text: string) =>
  JSON.stringify(text)
    .replace(/(\\+)u([0-9a-f]{4})/g, (match, slashes: string, hex: string) =>
      slashes.length % 2 ? `${slashes}u${hex.toUpperCase()}` : match
    )
    .replace(/[\ud800-\udfff]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).toUpperCase()}`);

/** A Double as Jackson writes it: NaN and the infinities as strings. */
const double = (value: number) =>
  Number.isFinite(value) ? jdk11DoubleText(value) : `"${jdk11DoubleText(value)}"`;

/**
 * One entity of a details answer, its interactors' ids counted from `id`:
 * its JSON and the next id, or no JSON for an accession with no
 * interactions. `urls` is the resource the URLs are made for.
 */
export function entityJson(
  acc: string,
  interactions: AnswerInteraction[],
  urls: string,
  id: number
): { json: string | null; next: number } {
  if (interactions.length === 0) return { json: null, next: id };
  let next = id;
  const rows = interactions.map((it) => {
    const { acc } = it.partner;
    // Toolbox.getAccessionURL(null), after the fields before it are set.
    if (acc === null) throw new JavaAnswerFailure('an interactor with no accession', true);
    const fields = [`"acc":${string(acc)}`];
    const alias = aliasWithoutSpecies(it.partner.alias);
    if (alias) fields.push(`"alias":${string(alias)}`);
    fields.push(`"id":${String(next++)}`);
    if (it.evidences.length > 0) fields.push(`"evidences":${String(it.evidences.length)}`);
    if (it.score !== null) fields.push(`"score":${double(it.score)}`);
    const accUrl = accessionUrl(acc, urls);
    if (accUrl) fields.push(`"accURL":${string(accUrl)}`);
    const evidenceUrl = evidencesUrl(it.evidences, urls);
    if (evidenceUrl) fields.push(`"evidencesURL":${string(evidenceUrl)}`);
    return `{${fields.join(',')}}`;
  });
  return {
    json: `{"acc":${string(javaTrim(acc))},"count":${String(interactions.length)},"interactors":[${rows.join(',')}]}`,
    next,
  };
}

/** A details answer of entities already written (entityJson), in order. */
export function entitiesJson(resource: string, written: string[]): string {
  return written.length === 0
    ? `{"resource":${string(resource)}}`
    : `{"resource":${string(resource)},"entities":[${written.join(',')}]}`;
}

/**
 * The details answer: entities in the given order, ids counted across them.
 * `urls` is the resource the URLs are made for: `resource` itself, but
 * `custom` for a token's answer, whose `resource` is the token.
 */
export function detailsJson(
  resource: string,
  entities: [string, AnswerInteraction[]][],
  urls = resource
): string {
  let id = 1;
  const written: string[] = [];
  for (const [acc, interactions] of entities) {
    const entity = entityJson(acc, interactions, urls, id);
    id = entity.next;
    if (entity.json !== null) written.push(entity.json);
  }
  return entitiesJson(resource, written);
}

/** The summary answer: an accession with no interactions is left out. */
export function summaryJson(resource: string, counts: [string, number][]): string {
  const written = counts
    .filter(([, count]) => count > 0)
    .map(([acc, count]) => `{"acc":${string(javaTrim(acc))},"count":${String(count)}}`);
  return written.length === 0
    ? `{"resource":${string(resource)}}`
    : `{"resource":${string(resource)},"entities":[${written.join(',')}]}`;
}
