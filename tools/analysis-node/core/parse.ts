/**
 * A submission as analysis-core reads it (spec 040 T030): the header, the
 * identifiers with their expression values, and the warnings, or the 400's
 * messages. It is `InputFormat.parseData` and `Response` at analysis-core
 * `74e3ffe` (`parser/InputFormat.java`, `parser/response/Response.java`),
 * step for step, quirks included:
 *
 * - The text is split into lines at LF or CRLF, never at a lone CR, and the
 *   empty lines at its end go (`split("\r?\n")`).
 * - One line that is not blank, among any number of blank ones, is a list:
 *   every run of `\s`, commas and semicolons separates identifiers, no
 *   expression values, header `[""]`. Starting with `#` or `//`, untrimmed,
 *   it is refused.
 * - Otherwise the first line that is not empty (a line of spaces counts) is
 *   the header if it starts with `#` or `//`: one of those taken off, columns
 *   split at tabs, commas and semicolons, each trimmed and escaped as Java
 *   source. If not, it is split as data is; three or more columns that are
 *   not numbers make it a header all the same (a warning, the names trimmed
 *   but not escaped), and fewer a data line under the default header `["",
 *   "col1", …]` (another warning). Its column count is the one every line
 *   must have, counted as Java's split counts: a leading separator gives a
 *   leading empty column, so such a line fixes one column more than any
 *   line's tokens can have.
 * - Each later line is trimmed. Empty, it is a warning; with no token, it is
 *   passed over; with another number of tokens, it is an error. A value that
 *   is not a number in `Double.valueOf`'s grammar is a warning and drops the
 *   line, the rest of its values still read. A line starting `#` after the
 *   header is data like any other.
 * - An identifier already read keeps its first line's values: a later line
 *   with the same identifier (compared exactly) is dropped, silently.
 * - The text has a message for each line, numbered from the text's first
 *   line, numbers grouped as MessageFormat writes them ("Line 1,204").
 *
 * Errors are collected and thrown together (`SubmissionError`), the service's
 * 400 in Java's envelope (`DataFormatException`). What the text is decoded
 * from is the caller's: this reads a string.
 *
 * Browser-safe (FR-029): no Node API.
 */
import {
  escapeJava,
  JAVA_SPACE,
  javaParseDouble,
  javaSplit,
  javaTokens,
  javaTrim,
  messageFormat,
} from '../../java-compat/java-strings.ts';

/** One submitted identifier and its values, as analysis-core's `AnalysisIdentifier`. */
export interface SubmittedIdentifier {
  readonly id: string;
  readonly exp: readonly number[];
}

/** What `InputUtils.getUserData` keeps of a submission that parsed. */
export interface Submission {
  /** The header: the sample's name first, then one name per expression column. */
  readonly columnNames: readonly string[];
  /** De-duplicated by id, the first kept, in the order first read (a `LinkedHashSet`). */
  readonly identifiers: readonly SubmittedIdentifier[];
  /** Response's warnings, in the order Java adds them. */
  readonly warnings: readonly string[];
}

/** `Response`'s messages (`Response.java`, lines 31-40), the ones the parser uses. */
export const MESSAGES = {
  noHeader: 'Missing header. Using a default one.',
  emptyFile: 'There is no file to be analysed.',
  inlineProblem: 'Line {0} has been removed. Invalid value found on Column {1}.',
  emptyLine: 'Line {0} is empty and has been ignored.',
  potentialHeader:
    'The first line seems to be a header. Make sure it is being initialised by # or //.',
  columnMismatch: 'Line {0} does not have {1} column(s). {2} Column(s) found.',
  startWithHash: 'A single line input cannot start with hash or comment.',
} as const;

/** A submission analysis-core refuses: `ParserException`, answered 400 with these messages. */
export class SubmissionError extends Error {
  readonly status = 400;
  readonly messages: readonly string[];
  constructor(messages: readonly string[]) {
    super('Error while parsing your data');
    this.name = 'SubmissionError';
    this.messages = messages;
  }
}

/** `[\s,;]+`: what separates a data line's columns, and a list's identifiers. */
const CONTENT_SEPARATOR = new RegExp(`[${JAVA_SPACE},;]+`, 'g');
/** `[\t,;]+`: what separates a `#` header's columns (a space does not). */
const HEADER_SEPARATOR = /[\t,;]+/;
/** `^(#|//)`: the mark of a header, taken off once. */
const HEADER_MARK = /^(#|\/\/)/;

const isHeaderLine = (line: string) => line.startsWith('#') || line.startsWith('//');

/** A line's tokens: separators made one space, then StringTokenizer's. */
const tokens = (line: string) => javaTokens(line.replace(CONTENT_SEPARATOR, ' '));

/**
 * Reads a submission as analysis-core does, or throws `SubmissionError` with
 * every error found, in Java's words and order.
 */
export function parseSubmission(input: string): Submission {
  if (javaTrim(input) === '') throw new SubmissionError([MESSAGES.emptyFile]);
  const lines = javaSplit(input, /\r?\n/);
  const nonBlank = lines.filter((line) => javaTrim(line) !== '');
  return nonBlank.length === 1 ? oneLine(nonBlank[0] as string) : multiLine(lines);
}

/** `analyseOneLineFile` (InputFormat.java lines 140-168). */
function oneLine(line: string): Submission {
  if (isHeaderLine(line)) throw new SubmissionError([MESSAGES.startWithHash]);
  const ids = tokens(line).map((token) => ({ id: javaTrim(token), exp: [] }));
  return { columnNames: ids.length > 0 ? [''] : [], identifiers: unique(ids), warnings: [] };
}

/** `analyseHeaderColumns` and `analyseContent` (InputFormat.java lines 176-311). */
function multiLine(lines: readonly string[]): Submission {
  const warnings: string[] = [];
  const errors: string[] = [];
  // The first line not empty, spaces and all (StringUtils.isNotEmpty).
  const first = lines.findIndex((line) => line !== '');
  const headerLine = lines[first] as string;

  let columnNames: string[];
  let columns: number;
  let hasHeader: boolean;
  if (isHeaderLine(headerLine)) {
    // getHeaderLabel, lines 322-334.
    const cols = javaSplit(headerLine.replace(HEADER_MARK, ''), HEADER_SEPARATOR);
    columns = cols.length;
    columnNames = cols.map((col) => escapeJava(javaTrim(col)));
    hasHeader = true;
  } else {
    // predictFirstLineAsHeader, lines 211-244: Java's split, so a leading separator is a column.
    // Its replaceAll("^(#|//)", "") never matches here, the line not starting with either.
    const cols = javaSplit(headerLine, CONTENT_SEPARATOR);
    columns = cols.length;
    // InputFormat.parseValue is Double.valueOf, null where it throws.
    const notNumbers = cols.filter((col) => javaParseDouble(javaTrim(col)) === undefined).length;
    hasHeader = notNumbers >= 3;
    if (hasHeader) {
      warnings.push(MESSAGES.potentialHeader);
      columnNames = cols.map(javaTrim);
    } else {
      warnings.push(MESSAGES.noHeader);
      columnNames = ['', ...Array.from({ length: columns - 1 }, (_, i) => `col${i + 1}`)];
    }
  }

  const identifiers: SubmittedIdentifier[] = [];
  for (let i = hasHeader ? first + 1 : first; i < lines.length; i += 1) {
    const line = javaTrim(lines[i] as string);
    const number = i + 1;
    if (line === '') {
      warnings.push(messageFormat(MESSAGES.emptyLine, number));
      continue;
    }
    const [id, ...values] = tokens(line);
    if (id === undefined) continue;
    if (values.length + 1 !== columns) {
      errors.push(messageFormat(MESSAGES.columnMismatch, number, columns, values.length + 1));
      continue;
    }
    const exp: number[] = [];
    values.forEach((value, j) => {
      const parsed = javaParseDouble(javaTrim(value));
      if (parsed === undefined) warnings.push(messageFormat(MESSAGES.inlineProblem, number, j + 2));
      else exp.push(parsed);
    });
    // The identifier, unlike its values, is not trimmed again.
    if (exp.length === values.length) identifiers.push({ id, exp });
  }

  if (errors.length > 0) throw new SubmissionError(errors);
  return { columnNames, identifiers: unique(identifiers), warnings };
}

/** A `LinkedHashSet` of `AnalysisIdentifier`, equal by id alone: the first of each id, in order. */
function unique(identifiers: readonly SubmittedIdentifier[]): SubmittedIdentifier[] {
  const byId = new Map<string, SubmittedIdentifier>();
  for (const identifier of identifiers)
    if (!byId.has(identifier.id)) byId.set(identifier.id, identifier);
  return [...byId.values()];
}

/** `UserData.getSampleName`: the header's first name, or null with no header at all. */
export const sampleName = (submission: Submission): string | null =>
  submission.columnNames[0] ?? null;

/** `UserData.getExpressionColumnNames`: every name after the first. */
export const expressionColumnNames = (submission: Submission): readonly string[] =>
  submission.columnNames.slice(1);
