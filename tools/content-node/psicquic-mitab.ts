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
 * upload (custom-interactors-parse) may be 2.6, 2.7 or 2.8, which psimitab
 * also reads (`longerLines`): there the columns past the fifteenth, up to
 * the forty-sixth, are checked as psimitab checks them -- a malformed one
 * fails the line -- and count towards whether a side is empty, but nothing
 * is kept of them, as nothing past the fifteenth decides an upload's pairs.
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
 * wraps as a PsimiTabException (`line`). That exception's own message is
 * `javaMessage`: the line's number and its columns (Arrays.toString), not the
 * cause, which is this error's message.
 */
export class MitabError extends Error {
  readonly kind: 'blank' | 'line';
  readonly javaMessage: string;
  constructor(kind: 'blank' | 'line', message: string, javaMessage = message) {
    super(message);
    this.kind = kind;
    this.javaMessage = javaMessage;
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

/**
 * `later`: the side holds something in a column past the fifteenth that
 * psimitab's Interactor.isEmpty counts (all but its annotations).
 */
function interactor(
  ids: string | undefined,
  alt: string | undefined,
  alias: string | undefined,
  taxid: string | undefined,
  later: boolean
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
    (read.organism === null || read.organism.length === 0) &&
    !later;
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
  const later = longerLines ? laterColumns(columns) : { a: false, b: false };
  const interactorA = interactor(c(0), c(2), c(4), c(9), later.a);
  const interactorB = interactor(c(1), c(3), c(5), c(10), later.b);
  if (!interactorA && !interactorB)
    throw new MitabError(
      'line',
      "Both interactors are null or empty. We can't have an interaction without interactors"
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

// ------------------------------------------- MITAB 2.6 to 2.8, for uploads

/** Character.digit(c, 10) for one UTF-16 unit: every decimal digit of the BMP is in a run of ten. */
function javaDigit(c: string): number {
  if (!/\p{Nd}/u.test(c)) return -1;
  let zero = c.charCodeAt(0);
  while (zero > 0 && /\p{Nd}/u.test(String.fromCharCode(zero - 1))) zero -= 1;
  return c.charCodeAt(0) - zero;
}

/** Integer.parseInt(text): a sign, then decimal digits of any script, within 32 bits. */
function javaInt(text: string): number | null {
  const negative = text.startsWith('-');
  const digits = negative || text.startsWith('+') ? text.slice(1) : text;
  if (digits === '') return null;
  let value = 0;
  for (const unit of digits.split('')) {
    const digit = javaDigit(unit);
    if (digit < 0) return null;
    value = value * 10 + digit;
    if (value > 2 ** 31 + (negative ? 0 : -1)) return null;
  }
  return negative ? -value : value;
}

/**
 * DecimalFormat.parse at `at`, as SimpleDateFormat reads a number field:
 * NaN, or an optional `-` then ∞ or digits of any script with an optional
 * exponent; integer only, no grouping. Where it stopped, or -1.
 */
function dateNumber(text: string, at: number): number {
  if (text.startsWith('NaN', at)) return at + 3;
  let i = text.startsWith('-', at) ? at + 1 : at;
  if (text.startsWith('\u221e', i)) return i + 1;
  const start = i;
  while (i < text.length && javaDigit(text.charAt(i)) >= 0) i += 1;
  if (i === start) return -1;
  if (text.charAt(i) === 'E') {
    // The exponent is taken whole or not at all.
    let e = text.startsWith('-', i + 1) ? i + 2 : i + 1;
    const digits = e;
    while (e < text.length && javaDigit(text.charAt(e)) >= 0) e += 1;
    if (e > digits) i = e;
  }
  return i;
}

/**
 * new SimpleDateFormat("yyyy/MM/dd", Locale.ENGLISH).parse(text), lenient:
 * three numbers, each after any spaces or tabs, between two slashes; any
 * value, and anything after the third, accepted.
 */
function javaDate(text: string): boolean {
  let at = 0;
  for (let field = 0; field < 3; field += 1) {
    if (field > 0) {
      if (text.charAt(at) !== '/') return false;
      at += 1;
    }
    while (text.charAt(at) === ' ' || text.charAt(at) === '\t') at += 1;
    at = dateNumber(text, at);
    if (at < 0) return false;
  }
  return true;
}

/** Java's String.trim is empty: only characters up to U+0020. */
const trimsEmpty = (text: string) => [...text].every((c) => c.charCodeAt(0) <= 0x20);

/** PARAMETER_PROGRAM's instructions, and its classes of one character. */
const CHAR = 0;
const SPLIT = 1;
const SAVE = 2;
const END = 3;
const SIGN = -1;
const DIGIT = -2;

/**
 * psimitab's pattern for a parameter's value,
 * `([-+]?[0-9]+\.?[0-9]*)+x?([-+]?[0-9]*\.?[0-9]*)?\^?([-+]?[0-9]*\.?[0-9]*)?~?([-+]?[0-9]*\.?[0-9]*)?`,
 * compiled by hand to a regex engine's instructions, three numbers each:
 * CHAR (a class, SIGN, DIGIT or a character's code; the next instruction),
 * SPLIT (the branch tried first; the other), SAVE (a group boundary's slot;
 * the next instruction) or END. Each greedy quantifier is a
 * split whose first branch takes more; an optional group is a split whose
 * first branch enters it (Java's Branch, so a group that matches nothing is
 * "", never null). Slots 0 to 5 are groups 2, 3 and 4; group 1 (the factor)
 * is not kept, as nothing reads it here.
 */
const PARAMETER_PROGRAM: Int32Array = (() => {
  const steps: number[][] = [];
  const at = () => steps.length;
  /** `class?`: take it if it is there. */
  const optional = (test: number) => {
    const split = at();
    steps.push([SPLIT, split + 1, split + 2], [CHAR, test, split + 2]);
  };
  /** `class*`: take as many as there are, then give them back one by one. */
  const star = (test: number) => {
    const split = at();
    steps.push([SPLIT, split + 1, split + 2], [CHAR, test, split]);
  };
  // Group 1, `([-+]?[0-9]+\.?[0-9]*)+`.
  const loop = at();
  optional(SIGN);
  const digits = at();
  steps.push([CHAR, DIGIT, digits + 1], [SPLIT, digits, digits + 2]);
  optional('.'.charCodeAt(0));
  star(DIGIT);
  steps.push([SPLIT, loop, at() + 1]);
  // Groups 2, 3 and 4, each `([-+]?[0-9]*\.?[0-9]*)?` after its mark.
  for (const [slot, mark] of [
    [0, 'x'],
    [2, '^'],
    [4, '~'],
  ] as const) {
    optional(mark.charCodeAt(0));
    const split = at();
    steps.push([SPLIT, split + 1, -1], [SAVE, slot, split + 2]);
    optional(SIGN);
    star(DIGIT);
    optional('.'.charCodeAt(0));
    star(DIGIT);
    steps.push([SAVE, slot + 1, at() + 1]);
    steps[split] = [SPLIT, split + 1, at()];
  }
  steps.push([END, 0, 0]);
  return Int32Array.from(steps.flat());
})();

/** Whether the character `code` is of `test`, a class or a character's code. */
function inClass(test: number, code: number): boolean {
  if (test === SIGN) return code === 0x2b || code === 0x2d;
  if (test === DIGIT) return code >= 0x30 && code <= 0x39;
  return code === test;
}

/**
 * For each instruction, where following its splits and saves leads, in the
 * order a backtracking engine tries them: pairs of a CHAR or END instruction
 * and the slots set on the way there (a bit for each), each instruction
 * passed once, by its first way, as the backtracking engine's search would
 * end on the first.
 */
const PARAMETER_CLOSURES: readonly (readonly number[])[] = Array.from(
  { length: PARAMETER_PROGRAM.length / 3 },
  (_, start) => {
    const out: number[] = [];
    const passed = new Set<number>();
    const follow = (pc: number, saved: number): void => {
      if (passed.has(pc)) return;
      passed.add(pc);
      const op = PARAMETER_PROGRAM[pc * 3];
      const a = PARAMETER_PROGRAM[pc * 3 + 1] ?? 0;
      const b = PARAMETER_PROGRAM[pc * 3 + 2] ?? 0;
      if (op === SPLIT) {
        follow(a, saved);
        follow(b, saved);
      } else if (op === SAVE) follow(b, saved | (1 << a));
      else out.push(pc, saved);
    };
    follow(start, 0);
    return out;
  }
);

/**
 * The characters PARAMETER_PROGRAM tells apart, each a class of its own but
 * the signs, which no instruction tells apart: `+-`, a digit, `.`, `x`, `^`
 * and `~`, as 0 to 5; -1 for any other, which no instruction takes.
 */
function parameterClass(code: number): number {
  switch (code) {
    case 0x2b:
    case 0x2d:
      return 0;
    case 0x2e:
      return 2;
    case 0x78:
      return 3;
    case 0x5e:
      return 4;
    case 0x7e:
      return 5;
    default:
      return code >= 0x30 && code <= 0x39 ? 1 : -1;
  }
}
/** A character of each class, in parameterClass's order. */
const PARAMETER_CLASS_CHARS = '+0.x^~';

/**
 * One step of the Pike VM below: the list of threads it leads to, and where
 * each of their slots comes from, six to a thread: a slot of a thread before
 * (its index among the lists' slots), or -1 for one set to where the step
 * ends.
 */
interface ParameterStep {
  readonly to: number;
  readonly slots: Int32Array;
}

/**
 * The Pike VM's lists of threads met so far, each its threads' instructions
 * in order, and its steps by class once taken; the lists, by their
 * instructions. Each step depends only on the list and the class, so it is
 * worked out once; there are few lists, as there are few instructions.
 */
const parameterLists: {
  readonly pcs: Int32Array;
  readonly steps: (ParameterStep | undefined)[];
}[] = [];
const parameterListIds = new Map<string, number>();

/** The id of the list of threads at `pcs`, made if new. */
function parameterList(pcs: readonly number[]): number {
  const key = pcs.join(',');
  const known = parameterListIds.get(key);
  if (known !== undefined) return known;
  parameterLists.push({ pcs: Int32Array.from(pcs), steps: [] });
  parameterListIds.set(key, parameterLists.length - 1);
  return parameterLists.length - 1;
}

/**
 * The threads that the list `list` leads to on a character of class `cls`:
 * each of its threads at a CHAR instruction that takes the character, in
 * order, followed through its next instruction's closure, and of two threads
 * at one instruction only the first.
 */
function parameterStep(list: number, cls: number): ParameterStep {
  const { pcs, steps } = parameterLists[list] ?? { pcs: new Int32Array(0), steps: [] };
  const known = steps[cls];
  if (known !== undefined) return known;
  const code = PARAMETER_CLASS_CHARS.charCodeAt(cls);
  const to: number[] = [];
  const slots: number[] = [];
  pcs.forEach((pc, t) => {
    if (PARAMETER_PROGRAM[pc * 3] !== CHAR || !inClass(PARAMETER_PROGRAM[pc * 3 + 1] ?? 0, code))
      return;
    const closure = PARAMETER_CLOSURES[PARAMETER_PROGRAM[pc * 3 + 2] ?? 0] ?? [];
    for (let k = 0; k < closure.length; k += 2) {
      const target = closure[k] ?? 0;
      if (to.includes(target)) continue;
      to.push(target);
      const saved = closure[k + 1] ?? 0;
      for (let s = 0; s < 6; s += 1) slots.push((saved >> s) & 1 ? -1 : t * 6 + s);
    }
  });
  const step = { to: parameterList(to), slots: Int32Array.from(slots) };
  steps[cls] = step;
  return step;
}

/** The list of threads the Pike VM starts from, and their slots. */
const PARAMETER_START = (() => {
  const start = PARAMETER_CLOSURES[0] ?? [];
  const slots: number[] = [];
  for (let k = 1; k < start.length; k += 2)
    for (let s = 0; s < 6; s += 1) slots.push(((start[k] ?? 0) >> s) & 1 ? 0 : -1);
  return {
    list: parameterList(start.filter((_, k) => k % 2 === 0)),
    slots: Int32Array.from(slots),
  };
})();

/** The Pike VM's two arrays of slots, six for each of a list's threads. */
const PARAMETER_SLOTS = [
  new Int32Array(PARAMETER_CLOSURES.length * 6),
  new Int32Array(PARAMETER_CLOSURES.length * 6),
] as const;

/**
 * `Pattern.matches` of psimitab's parameter pattern (PARAMETER_PROGRAM) on
 * `text`: groups 2, 3 and 4 (base, exponent, uncertainty) of the match Java
 * finds, or null for none.
 *
 * The pattern's nested `(…+…*)+` makes a backtracking regex engine, Java's
 * or JavaScript's, take time exponential in the text's length on a value
 * that does not match (twenty digits and a `!`: over a minute), which would
 * freeze the service on one upload. This runs the program as a Pike VM
 * (Thompson's simulation, each thread carrying its groups): every thread
 * that could still match, one character of the text at a time, kept in the
 * order a backtracking engine would try them; of two threads at one
 * instruction only the first is kept, as both match the same rest and the
 * backtracking engine would finish the first's. The match is the first
 * thread at END once the text is read: the one Java's search finds, with the
 * same groups. Time is the text's length times the program's (each step
 * from a list of threads on a class is worked out once, parameterStep, and
 * then only the groups are carried: there are 34 lists in all, of at most
 * 20 threads); memory, the program's. Java's own engine recurses once per
 * piece of the number (`+1+1…`) and overflows its stack past about a
 * thousand, refusing the line; this reads it (declared, in
 * custom-interactors-parse).
 */
export function parameterGroups(text: string): [string, string, string] | null {
  let list = PARAMETER_START.list;
  /** Each thread's six slots, now and at the next step (the call is synchronous, so they are shared). */
  let [slots, next] = PARAMETER_SLOTS;
  slots.set(PARAMETER_START.slots);
  for (let at = 0; at < text.length; at += 1) {
    const cls = parameterClass(text.charCodeAt(at));
    if (cls < 0) return null;
    const step = parameterStep(list, cls);
    if (step.slots.length === 0) return null;
    for (let j = 0; j < step.slots.length; j += 1) {
      const source = step.slots[j] ?? -1;
      next[j] = source < 0 ? at + 1 : (slots[source] ?? -1);
    }
    [slots, next] = [next, slots];
    list = step.to;
  }
  const pcs = parameterLists[list]?.pcs ?? new Int32Array(0);
  const t = pcs.findIndex((pc) => PARAMETER_PROGRAM[pc * 3] === END);
  if (t < 0) return null;
  const group = (n: number) => text.slice(slots[t * 6 + n] ?? 0, slots[t * 6 + n + 1] ?? 0);
  return [group(0), group(2), group(4)];
}

/**
 * ParameterImpl.setValue: a value of the form factor x base ^ exponent ~
 * uncertainty (spaces removed) must have numbers Java can read there, and a
 * base other than 0; a value not of that form is taken as text.
 */
function parameterValue(text: string): boolean {
  const match = parameterGroups(text.replaceAll(' ', ''));
  if (!match) return true;
  const [base, exponent, uncertainty] = match;
  const double = (g: string) => g === '' || /^[-+]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/.test(g);
  const int = (g: string) => g === '' || javaInt(g) !== null;
  return double(uncertainty) && int(exponent) && int(base) && javaInt(base) !== 0;
}

/**
 * One of psimitab's split methods for a column past the fifteenth: each
 * value between `|` split on `:()` into one to three parts, and `read`
 * deciding a value -- true for something kept, false for a `-`, or a
 * refusal. Whether the column keeps anything (a kept value is repeated by
 * a later `-`, as Java's loop does, so once kept, kept).
 */
function laterColumn(
  column: string | undefined,
  what: string,
  read: (p: string[]) => boolean | 'refused'
): boolean {
  let kept = false;
  for (const { parts: p } of parts(column)) {
    const result = p.length === 0 || p.length > 3 ? 'refused' : read(p);
    if (result === 'refused') throw lineError(what, p);
    kept ||= result;
  }
  return kept;
}

const isDash = (p: string[]) => (p[0] ?? '').toLowerCase() === '-';
/** A value of one part, `-` or `single`; of two or three, `many`. */
const byLength =
  (single: (v: string) => boolean | 'refused', many: (p: string[]) => boolean | 'refused') =>
  (p: string[]) => (p.length === 1 ? (isDash(p) ? false : single(p[0] ?? '')) : many(p));
const refuse = () => 'refused' as const;

const annotation = byLength(
  () => true,
  (p) => (p.length === 2 ? true : 'refused')
);
const parameter = byLength(refuse, (p) => (parameterValue(p[1] ?? '') ? true : 'refused'));
const checksum = byLength(refuse, (p) => (p.length === 2 ? true : 'refused'));
const stoichiometry = byLength((v) => (javaInt(v) === null ? 'refused' : true), refuse);
const feature = byLength(
  (v) => (trimsEmpty(v) ? 'refused' : true),
  (p) => (trimsEmpty(p[0] ?? '') ? 'refused' : true)
);
const date = byLength((v) => (javaDate(v) ? true : 'refused'), refuse);

/**
 * Columns 16 to 46 (MITAB 2.6 to 2.8), checked as buildBinaryInteraction
 * reads them; whether each side holds something there that its
 * Interactor.isEmpty counts. A refusal is a MitabError, as any bad line.
 */
function laterColumns(columns: string[]): { a: boolean; b: boolean } {
  const c = (i: number) => columns[i];
  const xrefs = (i: number) => crossReferences(c(i)).length > 0;
  const side = (offset: 0 | 1) =>
    [
      xrefs(16 + offset), // biological role
      xrefs(18 + offset), // experimental role
      xrefs(20 + offset), // interactor type
      xrefs(22 + offset), // xrefs
      laterColumn(c(32 + offset), 'a checksum', checksum),
      laterColumn(c(36 + offset), 'a feature', feature),
      laterColumn(c(38 + offset), 'a stoichiometry', stoichiometry),
      xrefs(40 + offset), // participant identification method
      xrefs(42 + offset), // biological effect
    ].some(Boolean);
  const a = side(0);
  const b = side(1);
  for (const i of [15, 24, 44, 45]) crossReferences(c(i));
  for (const i of [25, 26, 27]) laterColumn(c(i), 'an annotation', annotation);
  organism(c(28));
  laterColumn(c(29), 'a parameter', parameter);
  for (const i of [30, 31]) laterColumn(c(i), 'a date', date);
  laterColumn(c(34), 'a checksum', checksum);
  // The negative flag: the whole column split on `:()`, one part, any text.
  const negative = c(35);
  if (negative !== undefined && negative !== '') {
    const p = quoteAwareSplit(negative, ':()', true);
    if (p.length !== 1) throw lineError('a negative field', p);
  }
  return { a, b };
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
 * With `longerLines`, a line past fifteen columns is read for its fifteen,
 * its further columns checked as psimitab checks them.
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
      throw new MitabError(
        'line',
        `Exception parsing line ${String(index)}: ${cause}`,
        `Exception parsing line ${String(index)}: [${columns.join(', ')}]`
      );
    }
    index += 1;
  }
  return out;
}
