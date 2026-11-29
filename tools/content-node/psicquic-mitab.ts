/**
 * MITAB 2.5, read as psimitab 1.8.6 reads what a PSICQUIC service sends the
 * Java ContentService (spec 033, research-psicquic.md §4): the interactions
 * the clustering and the MI-score are built from.
 *
 * Written for this repository from psimitab's behaviour; no psimitab source
 * text is copied. What a reader of MITAB would not expect, and Java does:
 * - **Empty fields are dropped**, so two tabs in a row shift every later
 *   column left by one. MITAB writes `-` for an empty field; a service that
 *   writes nothing instead gets its columns read as Java reads them, shifted.
 * - **A blank line fails the whole answer** with "Empty String passed to
 *   create Field", outside the reader's own handling of a bad line, where any
 *   other bad line is "Exception parsing line …" (`MitabError.kind`).
 * - **Splitting a field honours quotes and one level of brackets**: `"a|b"`
 *   is one value; within `(…)` or `[…]` the delimiters do not split, and only
 *   the bracket that opened is counted.
 * - **A `-` after a real value repeats that value** in cross references,
 *   aliases and confidences: Java's loop keeps the last value it made and
 *   adds it again.
 * - Cross references trim their database, identifier and text (an empty text
 *   is none, an empty database or identifier fails the line); aliases and
 *   confidences do not trim.
 *
 * Lines of more than MITAB 2.5's fifteen columns are refused rather than read
 * in part: the Java service asks for the default format, which is 2.5. An
 * upload (custom-interactors-parse) may be 2.6 or 2.7, which psimitab also
 * reads: there the fifteen are read and the rest left, unchecked.
 */

/** A cross reference: `database:identifier(text)`. */
export interface Xref {
  readonly database: string;
  readonly identifier: string;
  readonly text: string | null;
}

/** An alias: `dbSource:name(aliasType)`. */
interface Alias {
  readonly dbSource: string;
  readonly name: string;
  readonly aliasType: string | null;
}

/** A confidence: `type:value(text)`; a bare value is `not-defined`. */
export interface Confidence {
  readonly type: string;
  readonly value: string;
  readonly text: string | null;
}

/** One side of an interaction, or null when every field of it is empty. */
interface MitabInteractor {
  readonly identifiers: Xref[];
  readonly alternativeIdentifiers: Xref[];
  readonly aliases: Alias[];
  /** The organism column's identifiers; null when the column is absent. */
  readonly organism: Xref[] | null;
}

export interface MitabInteraction {
  readonly interactorA: MitabInteractor | null;
  readonly interactorB: MitabInteractor | null;
  readonly detectionMethods: Xref[];
  readonly authors: string[];
  readonly publications: Xref[];
  readonly interactionTypes: Xref[];
  readonly sourceDatabases: Xref[];
  readonly interactionIds: Xref[];
  readonly confidences: Confidence[];
}

/**
 * Why an answer could not be read, in the two ways Java fails: a blank line,
 * which escapes the reader (`blank`), and any other bad line, which the reader
 * wraps as a PsimiTabException (`line`).
 */
export class MitabError extends Error {
  readonly kind: 'blank' | 'line';
  constructor(kind: 'blank' | 'line', message: string) {
    super(message);
    this.kind = kind;
  }
}

/** MITAB 2.5's columns. */
const COLUMNS = 15;

/** The brackets within which a field's delimiters do not split, and their closers. */
const BRACKETS = new Map([
  ['(', ')'],
  ['[', ']'],
]);

/**
 * psimitab's quote-aware split. Quotes group; within quotes a backslash
 * escapes a quote. A quote that would close a group while the group is still
 * empty does not close it. Empty groups are dropped. With
 * `removeUnescapedQuotes`, the quotes themselves are not kept.
 */
export function quoteAwareSplit(
  text: string,
  delimiters: string,
  removeUnescapedQuotes: boolean
): string[] {
  if (text === '') throw new MitabError('blank', 'Empty String passed to create Field');
  const groups: string[] = [];
  let group = '';
  let withinQuotes = false;
  let previousWasEscape = false;
  let opened: string | null = null;
  let depth = 0;
  // By UTF-16 unit, as Java walks a String.
  for (let at = 0; at < text.length; at += 1) {
    const c = text.charAt(at);
    let markedAsEscape = false;
    if (c === '"') {
      if (withinQuotes) {
        if (previousWasEscape) {
          if (!removeUnescapedQuotes) group += '\\';
          group += c;
        } else if (group.length > 0) {
          withinQuotes = false;
        }
      } else {
        withinQuotes = true;
      }
      if (!removeUnescapedQuotes && !previousWasEscape) group += c;
    } else if (
      delimiters.includes(c) &&
      (depth === 0 || (depth === 1 && opened !== null && c === BRACKETS.get(opened)))
    ) {
      if (depth === 0) {
        if (BRACKETS.has(c)) {
          opened = c;
          depth += 1;
        }
      } else {
        opened = null;
        depth = 0;
      }
      if (group.length > 0) {
        if (!withinQuotes) {
          groups.push(group);
          group = '';
        } else {
          group += c;
        }
      } else if (withinQuotes) {
        group += c;
      }
    } else if (c === '\\') {
      if (withinQuotes) {
        previousWasEscape = true;
        markedAsEscape = true;
      } else {
        group += c;
      }
    } else {
      if (opened !== null && c === BRACKETS.get(opened)) depth -= 1;
      else if (opened !== null && c === opened) depth += 1;
      group += c;
    }
    if (!markedAsEscape) previousWasEscape = false;
  }
  if (group.length > 0) groups.push(group);
  return groups;
}

/** A field's values, each split into its `a:b(c)` parts. */
function parts(column: string | undefined): { value: string; parts: string[] }[] {
  if (column === undefined || column === '') return [];
  return quoteAwareSplit(column, '|', false).map((value) => ({
    value,
    parts: quoteAwareSplit(value, ':()', true),
  }));
}

function lineError(what: string, values: string[]): MitabError {
  return new MitabError(
    'line',
    `String cannot be parsed to create ${what} (check the syntax): [${values.join(', ')}]`
  );
}

function xref(database: string, identifier: string, text?: string): Xref {
  // The identifier is set, and refused, before the database, as Java's constructor does.
  const id = identifier.trim();
  if (id === '') throw new MitabError('line', 'You must give a non empty identifier.');
  const db = database.trim();
  if (db === '') throw new MitabError('line', 'You must give a non empty database.');
  const t = text?.trim();
  return { database: db, identifier: id, text: t ? t : null };
}

/** The expansions a bare word stands for in a cross-reference column. */
const EXPANSIONS: Record<string, Xref> = {
  spoke: { database: 'psi-mi', identifier: 'MI:1060', text: 'spoke expansion' },
  matrix: { database: 'psi-mi', identifier: 'MI:1061', text: 'matrix expansion' },
  bipartite: { database: 'psi-mi', identifier: 'MI:1062', text: 'bipartite expansion' },
};

export function crossReferences(column: string | undefined): Xref[] {
  const out: Xref[] = [];
  let last: Xref | null = null;
  for (const { value, parts: p } of parts(column)) {
    if (p.length === 0 || p.length > 3) throw lineError('a cross reference', p);
    if (p.length === 1) {
      const expansion = EXPANSIONS[value.toLowerCase()];
      if (expansion) last = expansion;
      // This one refusal lists the parts as commons-lang's ArrayUtils.toString does.
      else if ((p[0] ?? '').toLowerCase() !== '-')
        throw new MitabError(
          'line',
          `String cannot be parsed to create a cross reference (check the syntax): {${p.join(',')}}`
        );
    } else {
      last = xref(p[0] ?? '', p[1] ?? '', p[2]);
    }
    // Java adds the last value it made, so a `-` after a value repeats it.
    if (last) out.push(last);
  }
  return out;
}

function aliases(column: string | undefined): Alias[] {
  const out: Alias[] = [];
  let last: Alias | null = null;
  for (const { parts: p } of parts(column)) {
    if (p.length === 0 || p.length > 3) throw lineError('an alias', p);
    if (p.length === 1) {
      if ((p[0] ?? '').toLowerCase() !== '-') throw lineError('an alias', p);
    } else {
      last = { dbSource: p[0] ?? '', name: p[1] ?? '', aliasType: p[2] ?? null };
    }
    if (last) out.push(last);
  }
  return out;
}

export function confidences(column: string | undefined): Confidence[] {
  const out: Confidence[] = [];
  let last: Confidence | null = null;
  for (const { parts: p } of parts(column)) {
    if (p.length === 0 || p.length > 3) throw lineError('the confidence', p);
    if (p.length === 1) {
      if ((p[0] ?? '').toLowerCase() !== '-')
        last = { type: 'not-defined', value: p[0] ?? '', text: 'free-text' };
    } else {
      // The three-part constructor keeps the text as given: no trim.
      last = { type: p[0] ?? '', value: p[1] ?? '', text: p[2] ?? null };
    }
    if (last) out.push(last);
  }
  return out;
}

/** The organism column: its identifiers, or null when the column is absent. */
function organism(column: string | undefined): Xref[] | null {
  if (column === undefined || column === '') return null;
  const values = quoteAwareSplit(column, '|', false);
  const ids: Xref[] = [];
  for (const value of values) {
    const p = quoteAwareSplit(value, ':()', true);
    if (p.length === 0 || p.length > 3) throw lineError('a organism', values);
    // Java tests the column's first value here, not this one.
    if (p.length === 1) {
      if ((values[0] ?? '').toLowerCase() !== '-') throw lineError('a organism', values);
    } else {
      ids.push(xref(p[0] ?? '', p[1] ?? '', p[2]));
    }
  }
  return ids;
}

function authors(column: string | undefined): string[] {
  const out: string[] = [];
  let last: string | null = null;
  for (const { value, parts: p } of parts(column)) {
    if (p.length === 0 || p.length > 3) throw lineError('an author', p);
    if (value.toLowerCase() !== '-') last = value;
    if (last !== null) out.push(last);
  }
  return out;
}

function interactor(
  ids: string | undefined,
  alt: string | undefined,
  alias: string | undefined,
  taxid: string | undefined
): MitabInteractor | null {
  const read: MitabInteractor = {
    identifiers: crossReferences(ids),
    alternativeIdentifiers: crossReferences(alt),
    aliases: aliases(alias),
    organism: organism(taxid),
  };
  const empty =
    read.identifiers.length === 0 &&
    read.alternativeIdentifiers.length === 0 &&
    read.aliases.length === 0 &&
    (read.organism === null || read.organism.length === 0);
  if (empty) return null;
  if (read.identifiers.length === 0)
    throw new MitabError(
      'line',
      'The interactor has not an identifier but contains information in other attributes.'
    );
  return read;
}

/** One line, as psimitab builds a BinaryInteraction from it. */
function interaction(columns: string[], longerLines: boolean): MitabInteraction {
  if (columns.length > COLUMNS && !longerLines)
    throw new MitabError(
      'line',
      `more than MITAB 2.5's ${String(COLUMNS)} columns: ${String(columns.length)}`
    );
  const c = (i: number) => columns[i];
  const interactorA = interactor(c(0), c(2), c(4), c(9));
  const interactorB = interactor(c(1), c(3), c(5), c(10));
  if (!interactorA && !interactorB)
    throw new MitabError(
      'line',
      'Both interactors are null or empety. We can have a interaction without interactors'
    );
  return {
    interactorA,
    interactorB,
    detectionMethods: crossReferences(c(6)),
    authors: authors(c(7)),
    publications: crossReferences(c(8)),
    interactionTypes: crossReferences(c(11)),
    sourceDatabases: crossReferences(c(12)),
    interactionIds: crossReferences(c(13)),
    confidences: confidences(c(14)),
  };
}

/** Lines as Java's BufferedReader reads them: ended by \n, \r or \r\n; no line after a final break. */
function lines(text: string): string[] {
  const found = text.split(/\r\n|\r|\n/);
  if (found.at(-1) === '') found.pop();
  return found;
}

/**
 * Every interaction of a MITAB answer, in its order. Throws a MitabError as
 * Java fails: `blank` for a blank line, `line` for any other it cannot read.
 * With `longerLines`, a line past fifteen columns is read for its fifteen.
 */
export function readMitab(
  text: string,
  { longerLines = false }: { longerLines?: boolean } = {}
): MitabInteraction[] {
  const out: MitabInteraction[] = [];
  let index = 0;
  for (const line of lines(text)) {
    const columns = quoteAwareSplit(line, '\t', false);
    if (columns[0]?.startsWith('#')) {
      index += 1;
      continue;
    }
    try {
      out.push(interaction(columns, longerLines));
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      throw new MitabError('line', `Exception parsing line ${String(index)}: ${cause}`);
    }
    index += 1;
  }
  return out;
}
