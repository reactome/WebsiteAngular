/**
 * interactor-core 1.1.5's per-resource clients, as the Java ContentService
 * applies them to each scored cluster (spec 033 T010, research-psicquic.md
 * §7): which database list the resource clusters on, and how a cluster
 * becomes an interaction (each side's accession and alias, the score, the
 * evidences).
 *
 * Written for this repository from interactor-core's behaviour; no source
 * text is copied. Each client's rules are kept as they are, including the
 * ones that look like slips, because they decide what readers see:
 * - **The alias** is chosen walking the side's other identifiers in Java's
 *   HashMap order, through an if/else chain in which a second key a rule
 *   already used falls through to "other". Most clients drop one over 15
 *   characters; BIND prefers UniProt over psi-mi; ChEMBL takes the first
 *   usable "unknown" alias. The Interactor model then upper-cases it,
 *   removes quotes, and gives none for one equal to the accession. Every
 *   upper-casing is JDK 11's (javaUpperCase), not node's (T022).
 * - **The psi-mi alias test** is `[a-zA-Z0-9\s:-_]{2,15}`, where `:-_` is
 *   the range from ':' to '_', not three characters.
 * - **The score** is the first intact-miscore, else the first miscore
 *   (Reactome FIs: NBC, else miscore, else 0; ZINC: intact-miscore only,
 *   else 0, its zinc-score branch reading intact-miscore again).
 * - **The evidences** are the experiments' ids in Java's order, empty ones
 *   left out; Mentha's and InnateDB's are `id#db`, in their database list's
 *   order, empty ones kept.
 */
import type { JavaHashMap } from '../java-compat/java-hashmap.ts';
import { javaUpperCase } from './java-upper-case.ts';
import type { Cluster } from './psicquic-cluster.ts';
import type { Confidence } from './psicquic-mitab.ts';

/** One side of a client's interaction. */
interface ClientInteractor {
  readonly acc: string;
  readonly alias: string | null;
}

/** What a client makes of a cluster. */
export interface ClientInteraction {
  readonly a: ClientInteractor;
  readonly b: ClientInteractor;
  /** As Java's Double.parseDouble reads the confidence's text. */
  readonly score: number;
  readonly evidences: string[];
}

type Others = JavaHashMap<string, string[]>;
type Accs = JavaHashMap<string, string>;

interface Client {
  readonly databases: string;
  alias(others: Others): string | null;
  acc(accs: Accs): string;
  score(confidences: Confidence[]): number;
  evidences(experiments: JavaHashMap<string, string[]>): string[];
}

/** Over 15 characters, an alias is dropped (chemical names). */
const ALIAS_LIMIT = 15;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const first = (others: Others, db: string) => others.get(db)?.[0] ?? '';

/** AbstractClient.isPotencialAlias: 2 to 15 of the class, the whole alias. */
const POTENTIAL_ALIAS = /^[a-zA-Z0-9\s:-_]{2,15}$/;

/**
 * Java's NumberFormatException, an IllegalArgumentException, which the
 * content service answers as a 500 with its message (§11).
 */
export class JavaNumberFormat extends Error {}

/**
 * Java's Double.parseDouble (FloatingDecimal.readJavaFormatString, JDK 11):
 * the text trimmed as String.trim trims (up to U+0020, no further), a float
 * or double suffix allowed, NaN and Infinity taken; refused with Java's
 * message, checked on JDK 11: "empty String", "multiple points" for a
 * second point among the leading digits, otherwise `For input string:` and
 * the trimmed text. (A hexadecimal float, which Java takes, is refused here:
 * no score column holds one.)
 */
export function parseDouble(text: string): number {
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) <= 0x20) start += 1;
  while (end > start && text.charCodeAt(end - 1) <= 0x20) end -= 1;
  const trimmed = text.slice(start, end);
  if (trimmed === '') throw new JavaNumberFormat('empty String');
  const bare = trimmed.replace(/^([+-]?(?:\d|\.\d).*?)[fFdD]$/, '$1');
  if (/^[+-]?NaN$/.test(bare)) return Number.NaN;
  if (/^[+-]?\d*\.\d*\./.test(bare)) throw new JavaNumberFormat('multiple points');
  // Number takes what Java does not: other white space, and 0x, 0b and 0o.
  const value = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$|^[+-]?Infinity$/.test(bare)
    ? Number(bare)
    : Number.NaN;
  if (Number.isNaN(value)) throw new JavaNumberFormat(`For input string: "${trimmed}"`);
  return value;
}

function baseAlias(others: Others): string | null {
  let psimi = '';
  let uniprot = '';
  let other = '';
  for (const db of others.keys()) {
    if (same(db, 'psi-mi') && psimi === '') {
      for (const alias of others.get(db) ?? [])
        if (POTENTIAL_ALIAS.test(alias) && psimi === '') psimi = alias;
    } else if (same(db, 'uniprotkb') && uniprot === '') {
      uniprot = first(others, db);
    } else if (other === '') {
      other = first(others, db);
    }
  }
  const chosen = psimi || uniprot || other;
  return chosen.length > ALIAS_LIMIT ? null : javaUpperCase(chosen);
}

function baseAcc(databases: string): (accs: Accs) => string {
  return (accs) => {
    for (const db of databases.split(',')) {
      const acc = accs.get(db);
      if (acc !== undefined) return acc;
    }
    const [acc] = accs.values();
    return acc ?? '';
  };
}

/** The first confidence of each wanted type, in order, as given. */
function firstOf(confidences: Confidence[], types: string[]): Record<string, string> {
  const found: Record<string, string> = {};
  for (const { type, value } of confidences)
    for (const wanted of types) if (same(type, wanted) && !(wanted in found)) found[wanted] = value;
  return found;
}

function baseScore(confidences: Confidence[]): number {
  // Java's else-if: a confidence is taken as intact-miscore or as miscore, never both.
  let intact = '';
  let mi = '';
  for (const { type, value } of confidences) {
    if (same(type, 'intact-miscore') && intact === '') intact = value;
    else if (same(type, 'miscore') && mi === '') mi = value;
  }
  return parseDouble(intact || mi);
}

function baseEvidences(experiments: JavaHashMap<string, string[]>): string[] {
  return [...experiments.keys()].filter((id) => id !== '');
}

/** Mentha's and InnateDB's: id#db, in the list's order, else every one. */
function idAndDatabase(
  databases: string
): (experiments: JavaHashMap<string, string[]>) => string[] {
  return (experiments) => {
    const listed: string[] = [];
    for (const db of databases.split(','))
      for (const [id, dbs] of experiments.entries()) if (db === dbs[0]) listed.push(`${id}#${db}`);
    if (listed.length > 0) return listed;
    return [...experiments.entries()].map(([id, dbs]) => `${id}#${dbs[0] ?? ''}`);
  };
}

function client(databases: string, overrides: Partial<Client> = {}): Client {
  return {
    databases,
    alias: baseAlias,
    acc: baseAcc(databases),
    score: baseScore,
    evidences: baseEvidences,
    ...overrides,
  };
}

const GENERIC = 'uniprotkb,chebi,intact,irefindex,ddbj/embl/genbank,refseq,unknown';

/** ClientFactory.getClient: by the resource's name, upper-cased; Generic for any other. */
export function clientFor(resource: string): Client {
  switch (resource.toUpperCase()) {
    case 'MINT':
      return client('uniprotkb,chebi,intact,mint');
    case 'MATRIXDB':
      return client('uniprotkb,chebi,ebi,matrixdb');
    case 'GENEMANIA':
      return client('uniprotkb,chebi,ensembl,irefindex,ddbj/embl/genbank,refseq,unknown');
    case 'BIOGRID':
      return client(
        'uniprotkb,chebi,intact,irefindex,ddbj/embl/genbank,refseq,entrez gene/locuslink,unknown',
        {
          alias(others) {
            let entrez = '';
            let biogrid = '';
            let other = '';
            for (const db of others.keys()) {
              if (same(db, 'entrez gene/locuslink') && entrez === '') entrez = first(others, db);
              else if (same(db, 'biogrid') && biogrid === '') biogrid = first(others, db);
              else if (other === '') other = first(others, db);
            }
            const chosen = entrez || biogrid || other;
            return chosen === '' ? null : javaUpperCase(chosen);
          },
        }
      );
    case 'HPIDB':
      return client(GENERIC, {
        alias(others) {
          let psimi = '';
          let uniprot = '';
          let other = '';
          for (const db of others.keys()) {
            if (same(db, 'psi-mi') && psimi === '') psimi = first(others, db);
            else if (same(db, 'uniprotkb') && uniprot === '') uniprot = first(others, db);
            else if (other === '') other = first(others, db);
          }
          const chosen = psimi || uniprot || other;
          return chosen === '' ? null : javaUpperCase(chosen);
        },
      });
    case 'BIND':
      return client('uniprotkb,chebi,irefindex,ddbj/embl/genbank,refseq,unknown', {
        alias(others) {
          let psimi = '';
          let uniprot = '';
          let bind = '';
          for (const db of others.keys()) {
            if (same(db, 'psi-mi') && psimi === '') psimi = first(others, db);
            else if (same(db, 'uniprotkb') && uniprot === '') uniprot = first(others, db);
            else if ((same(db, 'ecocyc') || same(db, 'unknown')) && bind === '')
              bind = first(others, db);
          }
          // UniProt before psi-mi here, unlike the other clients.
          const chosen = uniprot || bind || psimi;
          return chosen === '' ? null : javaUpperCase(chosen);
        },
      });
    case 'CHEMBL':
      return client('uniprotkb,chembl,chebi,unknown', {
        alias(others) {
          let psimi = '';
          let uniprot = '';
          for (const db of others.keys()) {
            if (same(db, 'psi-mi') && psimi === '') psimi = first(others, db);
            else if (same(db, 'uniprotkb') && uniprot === '') uniprot = first(others, db);
            else if (same(db, 'unknown'))
              for (const alias of others.get(db) ?? []) {
                const lower = alias.toLowerCase();
                if (
                  lower.startsWith('inchi=') ||
                  lower.startsWith('chembl') ||
                  alias.length > ALIAS_LIMIT
                )
                  continue;
                // Returned as given: not upper-cased.
                return alias;
              }
          }
          const chosen = uniprot || psimi;
          return chosen === '' ? null : javaUpperCase(chosen);
        },
      });
    case 'MENTHA': {
      const databases = 'uniprotkb,chebi,intact,mint,dip,matrixdb';
      return client(databases, { evidences: idAndDatabase(databases) });
    }
    case 'INNATEDB':
    case 'INNATEDB-ALL':
      return client('innatedb', {
        acc(accs) {
          let innate = '';
          let uniprot = '';
          for (const [db, acc] of accs.entries()) {
            if (same(db, 'innatedb') && innate === '') innate = acc;
            else if (same(db, 'uniprotkb') && uniprot === '') uniprot = acc;
          }
          return innate || uniprot;
        },
        evidences: idAndDatabase('innatedb'),
      });
    case 'REACTOME-FIS':
      return client(GENERIC, {
        score(confidences) {
          const found = firstOf(confidences, ['NBC', 'miscore']);
          const text = found['NBC'] ?? found['miscore'] ?? '';
          return text === '' ? 0 : parseDouble(text);
        },
      });
    case 'ZINC':
      return client('uniprotkb,zinc,chebi,unknown', {
        score(confidences) {
          // Its zinc-score branch reads intact-miscore again: intact-miscore or 0.
          const text = firstOf(confidences, ['intact-miscore'])['intact-miscore'] ?? '';
          return text === '' ? 0 : parseDouble(text);
        },
      });
    default:
      return client(GENERIC);
  }
}

/**
 * The alias as interactor-core's Interactor model gives it: set, an empty
 * one is none and any other is upper-cased with its quotes removed; read,
 * one equal to the accession is none. (So ChEMBL's alias, returned as given
 * by its client, is upper-cased here.)
 */
function modelAlias(acc: string, alias: string | null): string | null {
  if (alias === null || alias === '') return null;
  const stored = javaUpperCase(alias).replaceAll('"', '');
  return stored === acc ? null : stored;
}

/** AbstractClient.getInteraction, on a cluster and its score's text: null when either side has no accession. */
export function clientInteraction(
  resource: Client,
  cluster: Cluster,
  scoreText: string
): ClientInteraction | null {
  const side = (acc: string, alias: string | null) => ({ acc, alias: modelAlias(acc, alias) });
  const a = side(resource.acc(cluster.accsA), resource.alias(cluster.otherA));
  const b = side(resource.acc(cluster.accsB), resource.alias(cluster.otherB));
  if (a.acc === '' || b.acc === '') return null;
  return {
    a,
    b,
    score: resource.score(withScore(cluster.confidences, scoreText)),
    evidences: resource.evidences(cluster.experimentToDatabase),
  };
}

/**
 * InteractionClusterScore.processScore's last step: the cluster's score,
 * as Float.toString wrote it, put in the first miscore confidence (any
 * case), or added as one unless the same type and value are already there.
 * The clients read the confidences after it.
 */
export function withScore(confidences: Confidence[], scoreText: string): Confidence[] {
  const at = confidences.findIndex((c) => same(c.type, 'miscore'));
  if (at !== -1) return confidences.map((c, i) => (i === at ? { ...c, value: scoreText } : c));
  if (confidences.some((c) => c.type === 'miscore' && c.value === scoreText)) return confidences;
  return [...confidences, { type: 'miscore', value: scoreText, text: null }];
}
