/**
 * The replay's one TSV reader, for golden.ts's input rows and compare.ts's
 * golden file alike (data-model.md, "Golden row"). Columns are found by name in
 * the header. A carriage return before each line end is stripped, and blank
 * lines at the end are allowed. Everything else that would read a row as
 * something it is not is refused:
 *
 * - a blank line between rows (it would be a row with an empty key);
 * - a row with more or fewer cells than the header;
 * - a row with a key cell empty;
 * - a key given twice: refused, or, with `duplicates: 'once-if-equal'`, read
 *   once when the named columns agree and refused when not;
 * - a file with no row;
 * - a header naming a column twice.
 *
 * Nothing else is read into a cell: no quoting (a `"` is part of the cell),
 * no trimming (spaces are kept, so ` TOTAL` is not `TOTAL`), and no byte-order
 * mark (one before the header makes its first name unknown, refused as a
 * missing column). A trailing tab is one more cell, empty: golden's last
 * column, `note`, is often empty, so its rows end in one.
 */

/** One row: its line in the file (from 1, the header's) and its cells by column name. */
export interface TsvRow {
  line: number;
  cells: Record<string, string>;
}

/** What a table must hold. */
export interface TsvShape {
  /** What the file is, for messages: `rows`, `golden`. */
  what: string;
  /** The columns read, each needed in the header. */
  columns: readonly string[];
  /** The columns that make a row's key: none may be empty, and a key is one row. */
  key: readonly string[];
  /** `refuse` (the default) any key given twice, or read it once if `columns` agree. */
  duplicates?: 'refuse' | 'once-if-equal';
}

/** The rows of a TSV file, in their order, each key once (see the module's rules). */
export function readTsv(text: string, shape: TsvShape): TsvRow[] {
  const { what, columns, key, duplicates = 'refuse' } = shape;
  const lines = text.split('\n').map((line) => line.replace(/\r$/, ''));
  while (lines.length > 1 && lines.at(-1) === '') lines.pop();
  const [head = '', ...body] = lines;
  const names = head.split('\t');
  const doubled = names.find((name, i) => names.indexOf(name) !== i);
  if (doubled !== undefined) throw new Error(`${what} names column ${doubled} twice`);
  const at = columns.map((name) => {
    const index = names.indexOf(name);
    if (index === -1) throw new Error(`${what} has no column ${name}`);
    return index;
  });
  const seen = new Map<string, TsvRow>();
  body.forEach((text, i) => {
    const line = i + 2;
    const where = `${what} line ${line}`;
    if (text === '') throw new Error(`${where} is blank`);
    const values = text.split('\t');
    if (values.length !== names.length)
      throw new Error(`${where} has ${values.length} cells where the header has ${names.length}`);
    const cells = Object.fromEntries(columns.map((name, c) => [name, values[at[c] ?? -1] ?? '']));
    const id = key.map((name) => cells[name] ?? '');
    if (id.some((cell) => cell === '')) throw new Error(`${where}: ${key.join(', ')} are needed`);
    const joined = id.join('\t');
    const before = seen.get(joined);
    if (!before) {
      seen.set(joined, { line, cells });
      return;
    }
    const twice = `${where}: ${id.join(' ')} given twice (line ${before.line})`;
    if (duplicates === 'refuse') throw new Error(twice);
    if (columns.some((name) => before.cells[name] !== cells[name]))
      throw new Error(`${twice} with different cells`);
  });
  if (seen.size === 0) throw new Error(`no row in ${what}`);
  return [...seen.values()];
}

/**
 * Text in UTF-16 code-unit order, as `<` orders it: golden's file and the
 * dump's rows are sorted by it (golden.ts goldenTsv, replay.ts readDump), so
 * the two orders are one.
 */
export const byText = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);
