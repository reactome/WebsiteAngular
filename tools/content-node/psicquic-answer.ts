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
 *   Double.toString's.
 */
import { jdk11DoubleText } from './java-double.ts';
import { JavaConcurrentHashMap, JavaHashMap } from './java-hashmap.ts';
import { type ClientInteraction, clientFor, clientInteraction } from './psicquic-clients.ts';
import { type Cluster, pairOf } from './psicquic-cluster.ts';
import { jdk11FloatText } from './java-float.ts';
import { miScore, type Ontology } from './psicquic-score.ts';

/** MINIMUM_VALID_SCORE: kept at or above. */
const MINIMUM_SCORE = 0.45;

/** One interaction of an answer: the partner, after any turn and the rounding. */
export interface AnswerInteraction {
  readonly partner: { acc: string; alias: string | null };
  readonly score: number;
  readonly evidences: string[];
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
  const kept: AnswerInteraction[] = [];
  for (const it of interactionsOf(resource, clusters, ontology)) {
    const [, partner] = it.a.acc === acc ? [it.a, it.b] : [it.b, it.a];
    if (it.score >= MINIMUM_SCORE)
      kept.push({ partner, score: round(it.score), evidences: it.evidences });
  }
  // A HashMap of partner to a set ordered by score alone: an equal score is not added.
  const byPartner = new JavaHashMap<string, AnswerInteraction[]>();
  for (const it of kept) {
    const set = byPartner.get(it.partner.acc);
    if (!set) byPartner.set(it.partner.acc, [it]);
    else if (!set.some((other) => other.score === it.score)) {
      set.push(it);
      set.sort((x, y) => x.score - y.score);
    }
  }
  // The highest of each group, groups in HashMap order; then sorted (stably) and reversed.
  const unique = [...byPartner.values()].map((set) => set[set.length - 1] as AnswerInteraction);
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

/** A request body's accessions, as the controller splits and trims them (String.split drops trailing empties). */
export function bodyAccessions(body: string): string[] {
  const parts = body.split(/,|;|\n|\t/);
  while (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  if (parts.length === 1 && parts[0] === '') return [''];
  return parts.map((part) => part.trim());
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

/** Toolbox.getEvidencesURL: the first database's evidences, in HashMap order, as one URL. */
function evidencesUrl(evidences: string[], resource: string): string | null {
  if (evidences.length === 0 || !urlsOf(resource).hasEvidenceUrl) return null;
  // A HashMap of database to a sorted set of ids.
  const byDatabase = new JavaHashMap<string, string[]>();
  let database = resource.toUpperCase().replaceAll('-', '');
  for (let evidence of evidences) {
    if (evidence.includes('#')) {
      const [id = '', db = ''] = evidence.split('#');
      evidence = id;
      database = db.toUpperCase();
    }
    const set = byDatabase.get(database);
    if (!set) byDatabase.set(database, [evidence]);
    else if (!set.includes(evidence)) set.push(evidence);
  }
  const [key] = byDatabase.keys();
  if (key === undefined) return null;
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
  return alias.replaceAll('_HUMAN', '').replaceAll('HUMAN', '').trim().replaceAll('_', ' ');
}

// -- Writing, as content-service's Jackson writes it ------------------------------

const string = (text: string) => JSON.stringify(text);

/** The details answer: entities in the given order, ids counted across them. */
export function detailsJson(resource: string, entities: [string, AnswerInteraction[]][]): string {
  let id = 1;
  const written: string[] = [];
  for (const [acc, interactions] of entities) {
    if (interactions.length === 0) continue;
    const rows = interactions.map((it) => {
      const fields = [`"acc":${string(it.partner.acc)}`];
      const alias = aliasWithoutSpecies(it.partner.alias);
      if (alias) fields.push(`"alias":${string(alias)}`);
      fields.push(`"id":${String(id++)}`);
      if (it.evidences.length > 0) fields.push(`"evidences":${String(it.evidences.length)}`);
      fields.push(`"score":${jdk11DoubleText(it.score)}`);
      const accUrl = accessionUrl(it.partner.acc, resource);
      if (accUrl) fields.push(`"accURL":${string(accUrl)}`);
      const evidenceUrl = evidencesUrl(it.evidences, resource);
      if (evidenceUrl) fields.push(`"evidencesURL":${string(evidenceUrl)}`);
      return `{${fields.join(',')}}`;
    });
    written.push(
      `{"acc":${string(acc.trim())},"count":${String(interactions.length)},"interactors":[${rows.join(',')}]}`
    );
  }
  return written.length === 0
    ? `{"resource":${string(resource)}}`
    : `{"resource":${string(resource)},"entities":[${written.join(',')}]}`;
}

/** The summary answer: an accession with no interactions is left out. */
export function summaryJson(resource: string, counts: [string, number][]): string {
  const written = counts
    .filter(([, count]) => count > 0)
    .map(([acc, count]) => `{"acc":${string(acc.trim())},"count":${String(count)}}`);
  return written.length === 0
    ? `{"resource":${string(resource)}}`
    : `{"resource":${string(resource)},"entities":[${written.join(',')}]}`;
}
