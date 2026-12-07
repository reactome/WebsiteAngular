import { Cell, cell } from '../state/table.store';

export enum TableOrder {
  COLUMN_BY_COLUMN,
  ROW_BY_ROW,
}

/** The first row of a table; one with no rows throws, as reading its width did. */
const firstRow = <T>(table: T[][]): T[] => {
  const [first] = table;
  if (!first) throw new RangeError('The table has no rows.');
  return first;
};

export const width = <T>(table: T[][]) => firstRow(table).length - 1;
export const height = <T>(table: T[][]) => table.length - 1;

export const cp = <T>(obj: T) => JSON.parse(JSON.stringify(obj)) as T;

export const transpose = <T>(table: T[][]): T[][] =>
  // Rows as wide as the first, so each has a value at every index of it.
  firstRow(table).map((_, colIndex) => table.map((row) => row[colIndex] as T));
export const findColumnValuesByName = <T>(table: T[][], columnHeader: T): T[] | undefined =>
  transpose(table)
    .find((col) => col[0] === columnHeader)
    ?.slice(1);

export const pushAll = <T>(table: T[][], value: T): number =>
  table.reduce((_, col) => col.push(cp(value)), 0);

export const numberToLetter = (nb: number) => {
  const baseChar = 'A'.charCodeAt(0);
  let letters = '';

  do {
    nb -= 1;
    letters = String.fromCharCode(baseChar + (nb % 26)) + letters;
    nb = (nb / 26) >> 0; // quick `floor`
  } while (nb > 0);

  return letters;
};

export function generateTable(numberOfColumns: number, numberOfRows: number): string[][] {
  return new Array(numberOfRows).fill(0).map((_, y) =>
    new Array(numberOfColumns).fill(0).map((_, x) => {
      if (x === 0 && y === 0) return '';
      if (x === 0) return y + '';
      if (y === 0) return numberToLetter(x);
      return '';
    })
  );
}

export function generateTableCell(numberOfColumns: number, numberOfRows: number): Cell[][] {
  return new Array(numberOfRows).fill(0).map((_, y) =>
    new Array(numberOfColumns).fill(0).map((_, x) => {
      if (x === 0 && y === 0) return cell();
      if (x === 0) return cell(y + '');
      if (y === 0) return cell(numberToLetter(x));
      return cell();
    })
  );
}

/**
 * Text from the clipboard as the table's rows: a line a row, a tab between
 * cells. The line break that ends text copied from a spreadsheet or an editor
 * starts no row of its own: pasted as one, it would blank the cell under the
 * pasted block.
 */
export function parseClipboardText(text: string): string[][] {
  const lines = text.split(/\r?\n/);
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  return lines.map((line) => line.split('\t'));
}
