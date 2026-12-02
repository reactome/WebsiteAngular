/**
 * A custom interactor upload, parsed as the Java ContentService parses it
 * (spec 033 T019, research R6): interactor-core 1.1.5's `tuple` package --
 * ParserFactory, its three parsers, Response's messages and the
 * CustomResource they fill -- for the uploads of T023, whose stored pairs the
 * token store keeps (T020) and token reads answer from (T022).
 *
 * Written for this repository from interactor-core's behaviour, and from
 * SuperCSV 2.4.0's and psimitab 1.8.6's where they read the file; no source
 * text is copied. What decides the answer, kept deliberately:
 *
 * - **The format** is the first of PSI-MITAB, extended and two-column tuple
 *   (the order the deployed jar's reflection scan gives, measured) that
 *   claims the lines. PSI-MITAB claims a file when psimitab reads every line,
 *   so an empty file is PSI-MITAB, and a blank line before any line it cannot
 *   read escapes as psimitab's IllegalArgumentException. The extended format
 *   claims a file when most of its first 49 lines (header included) have
 *   three or more commas-or-tabs-separated values with no `:` or `|`; the
 *   tuple when most of its first 50 non-empty lines have exactly two values
 *   between white space, commas and semicolons. None: "Could not Parse your
 *   file".
 * - **The two-column tuple**: a header starts with `#` or `//`; its columns,
 *   between tabs, commas and semicolons, are the count each line must have
 *   (with no header, the first line's, split on white space too, with
 *   "Missing header. Using a default one."). The first two values are the
 *   pair, confidence 1.0. An empty line is a warning, a line of only
 *   separators nothing at all.
 * - **The extended format** is read as SuperCSV reads the comma-separated
 *   file interactor-core writes from it: every run of tabs a comma, each line
 *   but the header trimmed, empty lines dropped (so line numbers count the
 *   cleaned file), quotes honoured, an empty value none. A line with the
 *   wrong number of columns is an error, and restarts the count of pairs
 *   below 0.45, which are left out with one warning.
 * - **PSI-MITAB** is read by psicquic-mitab (whose 2.5 columns are what the
 *   clustering reads; a 2.6 to 2.8 line's further columns are checked as
 *   psimitab checks them, so a malformed one makes the file not PSI-MITAB),
 *   clustered on the generic client's databases, scored, and made pairs by
 *   the generic client (T007-T011). A pair below 0.45 is left out with one
 *   warning.
 * - **Duplicates** are found as CustomResource.checkForDuplicates finds them:
 *   among the pairs stored under A (as an identifier or an alias), the first
 *   naming B in the set's order, its score raised to the higher, its evidence
 *   added when new -- a pair with nothing new is a warning.
 * - **The stored pairs** go under A, A's alias, B and B's alias, each a Java
 *   HashSet of TreeInteraction (hash 31 × hA × hB, equal either way round):
 *   `byIdentifier` is each set's iteration order, which decides what a token
 *   read answers (research R5).
 * - **Every message** is Response.java's, formatted as java.text.MessageFormat
 *   formats it: numbers grouped ("Line 1,234 …"), a list as Java writes one.
 *
 * Java's failures that are not its parsers' own -- a NullPointerException,
 * SuperCSV's reflection failure, psimitab's IllegalArgumentException -- are
 * thrown as UploadRefusal with Java's class and message, for T023 to answer
 * as Java's handlers do.
 *
 * Not matched, and declared: TupleParser's column count is a static field in
 * Java, shared by concurrent uploads; a hexadecimal score is refused
 * (psicquic-clients' reading of a double; java-text's, which reads one, is a
 * shared module this leaf may not import); a set's bucket that Java would
 * make a tree (eight pairs of one identifier with one hash in a table of 64)
 * orders equal hashes by their text, where Java's order is its objects'
 * identity; and an extended file's rows of the wrong length are refused
 * however many there are, where Java recurses once per such row and
 * overflows its stack between 2,500 and 3,000 of them (measured on JDK 11's
 * default thread stack), answering the container's 500. A tab-separated
 * file whose last column is empty is such a file: the line's trim takes the
 * last tab, so every row is one column short. Likewise a MITAB 2.6–2.8
 * parameter (column 30) whose number is more than about a thousand pieces,
 * each begun by a sign or following a dot (`+1+1…`, `1.1.…`): Java's regex
 * recurses once per piece and overflows its stack, from 1,100 to 1,500
 * pieces in runs on JDK 11's default thread stack, and psimitab refuses the
 * line; node reads it as it reads a shorter one (psicquic-mitab's
 * parameterGroups, which does not recurse). A run of plain digits is one
 * piece, read by both at any length.
 */
import { JavaHashMap } from './java-hashmap.ts';
import { JavaNumberFormat, clientFor, clientInteraction, parseDouble } from './psicquic-clients.ts';
import { clusterInteractions, pairOf } from './psicquic-cluster.ts';
import { jdk11FloatText } from './java-float.ts';
import { MitabError, readMitab } from './psicquic-mitab.ts';
import { miScore, type Ontology } from './psicquic-score.ts';

/** Response.java's messages, by its codes. */
const MESSAGES = {
  UNEXPECTED_ERROR: 'Unexpected Error',
  NO_HEADER_WARNING: 'Missing header. Using a default one.',
  EMPTY_FILE: 'There is no interactor file to be parsed.',
  NO_HEADER_ERROR: 'Missing header. Cannot parse your file properly',
  INLINE_PROBLEM: 'Line {0} has been removed. Invalid value found on Column {1}.',
  EMPTY_LINE: 'Line {0} is empty and has been ignored.',
  POTENTIAL_HEADER:
    'The first line seems to be a header. Make sure it is being initialised by # or //.',
  COLUMN_MISMATCH: 'Line {0} does not have {1} column(s). {2} Column(s) found.',
  DUPLICATE_AB: 'Line {0} has duplicated interaction. Accession A: {1} and Accession B: {2}',
  DUPLICATE_BA:
    'Line {0} has duplicated interaction. Accession A: {1} and B: {2}, match existing A: {3} and B: {4}',
  MISSING_MANDATORY_FIELDS: 'Line {0} does not have mandatory field(s): {1}',
  AVOIDED_SCORE: '{0} entries have been omitted. Their score is less than {1}',
} as const;
// UNEXPECTED_ERROR, EMPTY_FILE, INLINE_PROBLEM, POTENTIAL_HEADER and
// DUPLICATE_BA are kept as Response.java has them, but no parser writes them:
// EMPTY_FILE only for a tuple file of no lines, which PSI-MITAB claims first.

type MessageArgument = number | string | string[] | null;

/** A number as NumberFormat.getInstance writes it in English: grouped, at most three decimals. */
function javaNumber(value: number): string {
  const [whole = '', fraction = ''] = Math.abs(value).toFixed(3).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ',');
  const decimals = fraction.replace(/0+$/, '');
  return `${value < 0 ? '-' : ''}${grouped}${decimals ? `.${decimals}` : ''}`;
}

/**
 * java.text.MessageFormat.format for Response's patterns, which have no
 * quotes and no format types: a number through NumberFormat, a list as
 * List.toString, null as "null", text as it is.
 */
export function messageFormat(pattern: string, ...args: MessageArgument[]): string {
  return pattern.replace(/\{(\d+)\}/g, (placeholder, index: string) => {
    const i = Number(index);
    if (i >= args.length) return placeholder;
    const arg = args[i];
    if (arg === null || arg === undefined) return 'null';
    if (typeof arg === 'number') return javaNumber(arg);
    if (Array.isArray(arg)) return `[${arg.join(', ')}]`;
    return arg;
  });
}

/**
 * Why Java gave no result: its exception's class and message, and for a
 * TupleParserException the parser's messages, which Java's handler answers
 * (a 400 with each; ParserException a 400 with its message;
 * IllegalArgumentException and its subclasses a 500 with its message).
 */
export class UploadRefusal extends Error {
  readonly exception: string;
  /** The exception's message as Java has it: null for a NullPointerException. */
  readonly javaMessage: string | null;
  readonly messages: string[] | null;
  constructor(exception: string, javaMessage: string | null, messages: string[] | null = null) {
    super(javaMessage ?? exception);
    this.exception = exception;
    this.javaMessage = javaMessage;
    this.messages = messages;
  }
}

const TUPLE_PARSER_EXCEPTION =
  'org.reactome.server.interactors.tuple.exception.TupleParserException';
const npe = () => new UploadRefusal('java.lang.NullPointerException', null);
const refused = (errors: string[]) =>
  new UploadRefusal(TUPLE_PARSER_EXCEPTION, 'Error parsing your interactors overlay', errors);

/** One stored pair: a TreeInteraction, as the token store keeps it (contracts/token-store.md). */
interface StoredPair {
  readonly idA: string;
  readonly aliasA: string | null;
  readonly idB: string;
  readonly aliasB: string | null;
  confidence: number;
  evidence: string[];
}

/** A parsed upload: what Java's TupleResult holds, its summary and warnings, and its pairs. */
export interface ParsedUpload {
  readonly interactors: number;
  readonly interactions: number;
  readonly warnings: string[];
  readonly pairs: StoredPair[];
  /** Each identifier's pairs, as indices into `pairs`, in its set's order; identifiers in the order first stored. */
  readonly byIdentifier: Map<string, number[]>;
}

/** CustomInteraction, as the parsers fill it. */
interface Candidate {
  idA: string | null;
  idB: string | null;
  aliasA: string | null;
  aliasB: string | null;
  confidence: number | null;
  csvEvidence: string | null;
  evidence: string[] | null;
}

const candidate = (fields: Partial<Candidate> = {}): Candidate => ({
  idA: null,
  idB: null,
  aliasA: null,
  aliasB: null,
  confidence: null,
  csvEvidence: null,
  evidence: null,
  ...fields,
});

/** Character.isWhitespace: Unicode's spaces but the no-break ones, and the separators below U+0020 Java counts. */
function javaWhitespace(c: string): boolean {
  const code = c.charCodeAt(0);
  // Tab to carriage return, and the four separators U+001C to U+001F.
  if ((code >= 0x09 && code <= 0x0d) || (code >= 0x1c && code <= 0x1f)) return true;
  // The no-break spaces are not white space to Java.
  if (code === 0xa0 || code === 0x2007 || code === 0x202f) return false;
  return /[\p{Zs}\p{Zl}\p{Zp}]/u.test(c);
}

/** commons-lang StringUtils.isBlank. */
const isBlank = (text: string | null) => text === null || [...text].every(javaWhitespace);

/** String.trim: up to U+0020 off both ends. */
function javaTrim(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) <= 0x20) start += 1;
  while (end > start && text.charCodeAt(end - 1) <= 0x20) end -= 1;
  return text.slice(start, end);
}

/** String.split on a pattern: trailing empty strings removed, so one of only separators is nothing. */
function javaSplit(text: string, separator: RegExp): string[] {
  const parts = text.split(separator);
  if (parts.length === 1) return parts;
  while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop();
  return parts;
}

/** Double.compare: NaN above everything and equal to itself, -0.0 below 0.0. */
function javaDoubleCompare(a: number, b: number): number {
  if (a < b) return -1;
  if (a > b) return 1;
  if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1;
  if (Number.isNaN(b)) return -1;
  if (Object.is(a, b)) return 0;
  return Object.is(a, -0) ? -1 : 1;
}

/** MINIMUM_VALID_SCORE. */
const MINIMUM_SCORE = 0.45;

/**
 * How checkForDuplicates finds a pair: `walkSets` walks each set as Java
 * does, for the spec, which holds that the lookup below gives the same
 * pair on every file.
 */
export const duplicateChecks = { walkSets: false };

/**
 * The pairs of one identifier's set that name another identifier as A or B,
 * by key, in the order they joined the set; and the first of them in the
 * set's order, as last found: at the set's `version`, among its first `seen`.
 */
interface Naming {
  readonly keys: string[];
  first: string | undefined;
  version: number;
  seen: number;
}

/**
 * CustomResource: a radix tree from identifier to a HashSet of the pairs
 * stored under it. Only exact keys are ever looked up, so a map stands in for
 * the tree; each set is a Java HashSet, by TreeInteraction's hash and equality.
 */
class Resource {
  readonly pairs: StoredPair[] = [];
  readonly sets = new Map<string, JavaHashMap<string, number>>();
  /** A pair's key in a set: equal for A-B and B-A, as TreeInteraction.equals has it. */
  static #key(a: string, b: string) {
    return JSON.stringify(a < b ? [a, b] : [b, a]);
  }
  /** Each pair key's TreeInteraction.hashCode, 31 × hA × hB, kept as the key is made. */
  readonly #hashes = new Map<string, number>();
  /** The identifiers whose sets hold a pair under an alias: a pair naming neither side by it. */
  readonly #aliasHeld = new Set<string>();
  /** For an alias-held identifier once looked in: each identifier its set's pairs name, and those pairs. */
  readonly #named = new Map<string, Map<string, Naming>>();

  /** `named`'s entry for `id`, made empty if there is none. */
  static #naming(named: Map<string, Naming>, id: string): Naming {
    let naming = named.get(id);
    if (!naming) {
      naming = { keys: [], first: undefined, version: -1, seen: 0 };
      named.set(id, naming);
    }
    return naming;
  }

  /** A pair newly in `identifier`'s set, among what it names, if that is kept. */
  #noteNamed(identifier: string, key: string, pair: StoredPair) {
    const named = this.#named.get(identifier);
    if (!named) return;
    for (const id of new Set([pair.idA, pair.idB])) Resource.#naming(named, id).keys.push(key);
  }

  #set(identifier: string): JavaHashMap<string, number> {
    let set = this.sets.get(identifier);
    if (!set) {
      // The tree's own refusal of an empty key.
      if (identifier === '')
        throw new UploadRefusal(
          'java.lang.IllegalArgumentException',
          'The key argument was zero-length'
        );
      set = new JavaHashMap<string, number>({ hash: (key) => this.#hashes.get(key) ?? 0 });
      this.sets.set(identifier, set);
    }
    return set;
  }

  /** CustomResource.add. */
  add(c: Candidate) {
    if (c.idA === null || c.idB === null || c.confidence === null) throw npe();
    const evidence: string[] = [];
    if (!isBlank(c.csvEvidence) && c.csvEvidence !== null) evidence.push(c.csvEvidence);
    const pair: StoredPair = {
      idA: c.idA,
      aliasA: c.aliasA,
      idB: c.idB,
      aliasB: c.aliasB,
      confidence: c.confidence,
      evidence: c.evidence && c.evidence.length > 0 ? c.evidence : evidence,
    };
    const index = this.pairs.push(pair) - 1;
    const key = Resource.#key(pair.idA, pair.idB);
    this.#hashes.set(
      key,
      Math.imul(Math.imul(31, JavaHashMap.stringHash(pair.idA)), JavaHashMap.stringHash(pair.idB))
    );
    for (const identifier of [c.idA, c.aliasA, c.idB, c.aliasB]) {
      if (identifier === null) continue;
      const set = this.#set(identifier);
      // HashSet.add keeps the pair already there.
      if (set.has(key)) continue;
      set.set(key, index);
      if (identifier !== pair.idA && identifier !== pair.idB) this.#aliasHeld.add(identifier);
      this.#noteNamed(identifier, key, pair);
    }
  }

  /**
   * CustomResource.checkForDuplicates: true when the pair adds nothing. A
   * pair already stored keeps the higher score and gains new evidence.
   * Evidences are held as TreeInteraction holds them: none is Java's null,
   * here an empty list, which Java's `contains` would fail on.
   */
  checkForDuplicates(c: Candidate): boolean {
    if (c.idA === null || c.idB === null) throw npe();
    /** The first pair under `identifier` naming `other`, updated: 'duplicate', 'evidence' added, or 'none' found. */
    const visit = (identifier: string, other: string): 'duplicate' | 'evidence' | 'none' => {
      const stored = this.pairs[this.#first(identifier, other) ?? -1];
      if (!stored) return 'none';
      if (c.confidence === null) throw npe();
      if (javaDoubleCompare(stored.confidence, c.confidence) < 0) stored.confidence = c.confidence;
      if (isBlank(c.csvEvidence) || c.csvEvidence === null) return 'duplicate';
      if (stored.evidence.length === 0) throw npe();
      if (stored.evidence.includes(c.csvEvidence)) return 'duplicate';
      stored.evidence.push(c.csvEvidence);
      return 'evidence';
    };
    const onA = visit(c.idA, c.idB);
    if (onA !== 'none') return onA === 'duplicate';
    // Evidence added on B's side is not counted as Java counts A's: the pair is then added again.
    return visit(c.idB, c.idA) === 'duplicate';
  }

  /**
   * The first pair in `identifier`'s set, in the set's order, naming `other`
   * as its A or B: the one Java's walk of the set stops at. Found without
   * walking the set, so a file of many pairs on one identifier is not read
   * in time proportional to their square:
   * - where no alias holds a pair in the set, every pair there names the
   *   identifier itself, so the pair of the two is the one, by its key (or,
   *   for the identifier itself, the set's first);
   * - otherwise, among the pairs of the set that name `other` (kept for the
   *   set once it is first looked in), the first in the set's order
   *   (JavaHashMap.firstOf), remembered until the set's order changes, and
   *   compared only with those that have joined since.
   */
  #first(identifier: string, other: string): number | undefined {
    const set = this.sets.get(identifier);
    if (!set) return undefined;
    if (duplicateChecks.walkSets) {
      for (const index of set.values()) {
        const pair = this.pairs[index];
        if (pair && (other === pair.idA || other === pair.idB)) return index;
      }
      return undefined;
    }
    if (!this.#aliasHeld.has(identifier)) {
      if (other !== identifier) return set.get(Resource.#key(identifier, other));
      for (const index of set.values()) return index;
      return undefined;
    }
    let named = this.#named.get(identifier);
    if (!named) {
      named = new Map<string, Naming>();
      for (const [key, index] of set.entries()) {
        const pair = this.pairs[index];
        if (!pair) continue;
        for (const id of new Set([pair.idA, pair.idB])) Resource.#naming(named, id).keys.push(key);
      }
      this.#named.set(identifier, named);
    }
    const naming = named.get(other);
    if (!naming) return undefined;
    if (naming.version !== set.orderVersion || naming.first === undefined)
      naming.first = set.firstOf(naming.keys);
    else if (naming.seen < naming.keys.length)
      naming.first = set.firstOf([naming.first, ...naming.keys.slice(naming.seen)]);
    naming.version = set.orderVersion;
    naming.seen = naming.keys.length;
    return naming.first === undefined ? undefined : set.get(naming.first);
  }

  /** The summary's counts: distinct pairs (either way round), and distinct identifiers among their A and B. */
  result(warnings: string[]): ParsedUpload {
    const interactions = new Set<string>();
    const interactors = new Set<string>();
    const byIdentifier = new Map<string, number[]>();
    for (const [identifier, set] of this.sets) {
      const indices = [...set.values()];
      byIdentifier.set(identifier, indices);
      for (const index of indices) {
        const pair = this.pairs[index];
        if (!pair) continue;
        interactions.add(Resource.#key(pair.idA, pair.idB));
        interactors.add(pair.idA).add(pair.idB);
      }
    }
    return {
      interactors: interactors.size,
      interactions: interactions.size,
      warnings,
      pairs: this.pairs,
      byIdentifier,
    };
  }
}

/** CommonParser.checkMandatoryAttributes: the names of ID_A and ID_B when blank. */
function missingMandatory(c: Candidate): string[] {
  const missing: string[] = [];
  if (isBlank(c.idA)) missing.push('ID_A');
  if (isBlank(c.idB)) missing.push('ID_B');
  return missing;
}

const hasHeaderLine = (line: string) => line.startsWith('#') || line.startsWith('//');
const HEADER_MARK = /^(?:#|\/\/)/;

/** Java's `\s`: ASCII white space only. */
const SPACE = '[ \\t\\n\\u000B\\f\\r]';
const TUPLE_SEPARATORS = new RegExp(`[ \\t\\n\\u000B\\f\\r,;]+`, 'g');

// ---------------------------------------------------------------- PSI-MITAB

/**
 * PsimiTabParser.getParserDefinition: every line read by psimitab's
 * readLine. A line it cannot read is not PSI-MITAB; an empty line fails the
 * whole upload, uncaught (psimitab's IllegalArgumentException).
 */
function isPsimitab(lines: string[]): boolean {
  for (const line of lines) {
    if (line === '')
      throw new UploadRefusal(
        'java.lang.IllegalArgumentException',
        'Empty String passed to create Field'
      );
    try {
      readMitab(line, { longerLines: true });
    } catch (error) {
      if (error instanceof MitabError) return false;
      throw error;
    }
  }
  return true;
}

/** The generic client's databases, which PsimiTabParser clusters on. */
const GENERIC = 'uniprotkb,chebi,intact,irefindex,ddbj/embl/genbank,refseq,unknown';

function parsePsimitab(lines: string[], ontology: Ontology): ParsedUpload {
  const read = readMitab(lines.map((line) => `${line}\n`).join(''), { longerLines: true });
  const client = clientFor('GENERIC');
  const resource = new Resource();
  const errors: string[] = [];
  let avoided = 0;
  for (const cluster of clusterInteractions(read, GENERIC)) {
    const pairs = [...cluster.pairs.entries()].map(([key, publications]) => ({
      ...pairOf(key),
      publications: publications.length,
    }));
    const score = jdk11FloatText(miScore(pairs, cluster.distinctPublications.size, ontology));
    let made;
    try {
      made = clientInteraction(client, cluster, score);
    } catch (error) {
      if (error instanceof JavaNumberFormat)
        throw new UploadRefusal('java.lang.NumberFormatException', error.message);
      throw error;
    }
    // The client's null: an interaction with a side it found no accession for.
    if (!made) throw npe();
    const c = candidate({
      idA: made.a.acc,
      aliasA: made.a.alias,
      idB: made.b.acc,
      aliasB: made.b.alias,
      confidence: made.score,
      evidence: made.evidences.length > 0 ? [...made.evidences] : null,
    });
    const missing = missingMandatory(c);
    if (missing.length > 0) {
      // The line cannot be told once clustered: always 0.
      errors.push(messageFormat(MESSAGES.MISSING_MANDATORY_FIELDS, 0, missing));
      continue;
    }
    if (made.score >= MINIMUM_SCORE) resource.add(c);
    else avoided += 1;
  }
  if (errors.length > 0) throw refused(errors);
  const warnings: string[] = [];
  if (avoided > 0) warnings.push(messageFormat(MESSAGES.AVOIDED_SCORE, avoided, MINIMUM_SCORE));
  return resource.result(warnings);
}

// ----------------------------------------------------------------- extended

/** ExtendedParser.cleanAndConvertToCSV: the comma-separated lines, and the first non-empty line, as read. */
function cleanToCsv(lines: string[]): { csv: string[]; headerLine: string | null } {
  let header = '';
  let headerLine: string | null = null;
  let next = 0;
  for (const line of lines) {
    next += 1;
    if (line !== '') {
      header = line.replace(/\t+/g, ',');
      headerLine = header;
      break;
    }
  }
  const csv = [header.replace(HEADER_MARK, '')];
  for (const line of lines.slice(next))
    if (line !== '') csv.push(javaTrim(line).replace(/\t+/g, ','));
  return { csv, headerLine };
}

/** ExtendedParser.getParserDefinition. */
function isExtended(lines: string[]): boolean {
  let right = 0;
  let wrong = 0;
  let attempts = 0;
  for (const line of cleanToCsv(lines).csv) {
    attempts += 1;
    if (attempts === 50) break;
    const values = javaSplit(line, /,/);
    if (values.length <= 2) wrong += 1;
    else if (values.some((value) => value.includes(':') || value.includes('|'))) wrong += 1;
    else right += 1;
  }
  return right > wrong;
}

/**
 * SuperCSV 2.4.0's Tokenizer over the cleaned file, with the standard
 * preference (quote `"`, delimiter `,`), empty lines ignored and spaces kept:
 * each row's columns, an empty one null, and the line number reached.
 */
class CsvRows {
  #lines: string[];
  lineNumber = 0;
  constructor(lines: string[]) {
    this.#lines = lines;
  }
  #readLine(): string | null {
    const line = this.#lines[this.lineNumber];
    if (line === undefined) return null;
    this.lineNumber += 1;
    return line;
  }
  readColumns(): (string | null)[] | null {
    let line: string | null;
    do {
      line = this.#readLine();
      if (line === null) return null;
    } while (line.length === 0);
    const columns: (string | null)[] = [];
    let column = '';
    let quoted = false;
    let quoteStart = -1;
    let spaces = 0;
    let at = 0;
    const end = () => {
      column += ' '.repeat(spaces);
      columns.push(column.length > 0 ? column : null);
      spaces = 0;
      column = '';
    };
    for (;;) {
      if (at === line.length) {
        if (!quoted) {
          end();
          return columns;
        }
        column += '\n';
        at = 0;
        line = this.#readLine();
        if (line === null)
          throw new UploadRefusal(
            'org.supercsv.exception.SuperCsvException',
            `unexpected end of file while reading quoted column beginning on line ${String(quoteStart)} and ending on line ${String(this.lineNumber)}`
          );
        if (line.length === 0) continue;
      }
      const c = line.charAt(at);
      if (!quoted) {
        if (c === ',') end();
        else if (c === ' ') spaces += 1;
        else if (c === '"') {
          quoted = true;
          quoteStart = this.lineNumber;
          column += ' '.repeat(spaces);
          spaces = 0;
        } else {
          column += ' '.repeat(spaces) + c;
          spaces = 0;
        }
      } else if (c === '"') {
        if (line.charAt(at + 1) === '"' && at + 1 < line.length) {
          column += c;
          at += 1;
        } else {
          quoted = false;
          quoteStart = -1;
        }
      } else column += c;
      at += 1;
    }
  }
}

/** ExtendedParser's header names, and the CustomInteraction field each sets. */
const COLUMNS: Record<string, keyof Candidate> = {
  'ID A': 'idA',
  'ID B': 'idB',
  'ALIAS A': 'aliasA',
  'ALIAS B': 'aliasB',
  EVIDENCE: 'csvEvidence',
  SCORE: 'confidence',
};

function parseExtended(lines: string[]): ParsedUpload {
  const { csv, headerLine } = cleanToCsv(lines);
  if (headerLine === null) throw npe();
  if (!hasHeaderLine(headerLine)) throw refused([MESSAGES.NO_HEADER_ERROR]);
  const rows = new CsvRows(csv);
  const header = rows.readColumns();
  if (header === null) throw npe();
  const fields = header.map((name) => {
    if (name === null) throw npe();
    return COLUMNS[javaTrim(name.toUpperCase())] ?? null;
  });

  const resource = new Resource();
  const errors: string[] = [];
  const warnings: string[] = [];
  // Java counts the pairs left out afresh after each line of the wrong length
  // (it starts over, recursively: see the declared differences above).
  let avoided = 0;
  for (let row = rows.readColumns(); row !== null; row = rows.readColumns()) {
    if (row.length !== fields.length) {
      errors.push(
        messageFormat(MESSAGES.COLUMN_MISMATCH, rows.lineNumber, fields.length, row.length)
      );
      avoided = 0;
      continue;
    }
    const c = candidate();
    fields.forEach((field, i) => {
      const value = row[i];
      if (field === null || value === null || value === undefined) return;
      if (field === 'confidence') {
        try {
          c.confidence = parseDouble(value);
        } catch {
          throw new UploadRefusal(
            'org.supercsv.exception.SuperCsvReflectionException',
            'error invoking method setConfidenceValue()'
          );
        }
      } else if (field !== 'evidence') c[field] = value;
    });
    const missing = missingMandatory(c);
    if (missing.length > 0) {
      errors.push(messageFormat(MESSAGES.MISSING_MANDATORY_FIELDS, rows.lineNumber, missing));
      continue;
    }
    if (c.confidence === null) throw npe();
    if (c.confidence < MINIMUM_SCORE) {
      avoided += 1;
      continue;
    }
    if (resource.checkForDuplicates(c))
      warnings.push(messageFormat(MESSAGES.DUPLICATE_AB, rows.lineNumber, c.idA, c.idB));
    else resource.add(c);
  }
  if (avoided > 0) warnings.push(messageFormat(MESSAGES.AVOIDED_SCORE, avoided, MINIMUM_SCORE));
  if (errors.length > 0) throw refused(errors);
  return resource.result(warnings);
}

// -------------------------------------------------------------------- tuple

/** TupleParser.getParserDefinition: most of the first 50 non-empty lines hold two values. */
function isTuple(lines: string[]): boolean {
  let right = 0;
  let wrong = 0;
  let attempts = 0;
  for (const line of lines) {
    if (line === '') continue;
    // StringTokenizer's default delimiters, after the separators became spaces.
    const tokens = line
      .replace(TUPLE_SEPARATORS, ' ')
      .split(/[ \t\n\r\f]+/)
      .filter((token) => token !== '').length;
    if (tokens === 2) right += 1;
    else wrong += 1;
    attempts += 1;
    if (attempts === 50) break;
  }
  return right > wrong;
}

function parseTuple(lines: string[]): ParsedUpload {
  const warnings: string[] = [];
  const errors: string[] = [];
  // analyseHeaderColumns: the first non-empty line, a header or not.
  let start = lines.findIndex((line) => line !== '');
  const first = start === -1 ? '' : (lines[start] ?? '');
  if (start === -1) start = 0;
  let columns = 0;
  if (hasHeaderLine(first)) {
    columns = javaSplit(first.replace(HEADER_MARK, ''), /[\t,;]+/).length;
    start += 1;
  } else {
    warnings.push(MESSAGES.NO_HEADER_WARNING);
    // With no non-empty line, the count stays 0 (never reached: PSI-MITAB claims such a file).
    if (first !== '') columns = javaSplit(first, new RegExp(`(?:${SPACE}|[,;])+`)).length;
  }

  const resource = new Resource();
  for (let i = start; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line === '') {
      warnings.push(messageFormat(MESSAGES.EMPTY_LINE, i + 1));
      continue;
    }
    const values = javaSplit(line.replace(TUPLE_SEPARATORS, ' '), new RegExp(`${SPACE}+`));
    if (values.length === 0) continue;
    if (values.length !== columns) {
      errors.push(messageFormat(MESSAGES.COLUMN_MISMATCH, i + 1, columns, values.length));
      continue;
    }
    const [idA, idB] = values;
    if (idA === undefined || idB === undefined)
      throw new UploadRefusal(
        'java.lang.ArrayIndexOutOfBoundsException',
        `Index 1 out of bounds for length ${String(values.length)}`
      );
    const c = candidate({ idA, idB, confidence: 1.0 });
    if (resource.checkForDuplicates(c))
      warnings.push(messageFormat(MESSAGES.DUPLICATE_AB, i + 1, idA, idB));
    else resource.add(c);
  }
  if (errors.length > 0) throw refused(errors);
  return resource.result(warnings);
}

// ------------------------------------------------------------------ factory

/** IOUtils.readLines: lines ended by \n, \r or \r\n, none after a final break. */
function readLines(content: string): string[] {
  if (content === '') return [];
  const lines = content.split(/\r\n|\r|\n/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/**
 * An upload's content parsed as ParserUtils.getUserDataContainer parses it,
 * the format chosen as ParserFactory chooses it. `ontology` is the MI-score's
 * (T009's snapshot), read only for PSI-MITAB. Throws UploadRefusal as Java
 * fails.
 */
export function parseUpload(content: string, ontology: Ontology): ParsedUpload {
  const lines = readLines(content);
  if (isPsimitab(lines)) return parsePsimitab(lines, ontology);
  if (isExtended(lines)) return parseExtended(lines);
  if (isTuple(lines)) return parseTuple(lines);
  throw new UploadRefusal(
    'org.reactome.server.interactors.tuple.exception.ParserException',
    'Could not Parse your file'
  );
}
