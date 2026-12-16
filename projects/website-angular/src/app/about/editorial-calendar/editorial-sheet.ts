/**
 * The editorial calendar's published sheet, and how its tabs are read.
 *
 * The page shows each tab exactly as curators wrote it (#1420): its own column
 * titles from its first row, every cell as written, blank cells blank, rows in
 * the sheet's order. Nothing is filled in, renamed or sorted here.
 */

/** One tab: its column titles and its rows, each a cell per column. */
export interface SheetTable {
  headers: string[];
  rows: string[][];
}

const SPREADSHEET_BASE =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vTebSE76KQx1_I36_lwNnklYyDniGdWV0WqXOHjGDiJbeqwGv2W5F91EM0APfZjLXr_TVTHaAiLp8dt/pub';
// The sheet's tabs, by the names curators give them in the sheet: "Current
// release" is gid 6 and "Next release" gid 5. They were the other way round
// here, so each section showed the other's list (#1420).
export const CURRENT_CSV = `${SPREADSHEET_BASE}?gid=6&single=true&output=csv`;
export const PIPELINE_CSV = `${SPREADSHEET_BASE}?gid=5&single=true&output=csv`;

/**
 * A tab's CSV as a table. Rows with no text in any cell are left out (the
 * sheet's spacer rows); every other row is kept, padded to the header's width.
 */
export function parseSheetCsv(csv: string): SheetTable {
  const [headers = [], ...body] = csvRows(csv).map((row) => row.map((cell) => cell.trim()));
  const width = headers.length;
  const rows = body
    .filter((row) => row.some((cell) => cell !== ''))
    .map((row) => Array.from({ length: Math.max(width, row.length) }, (_, i) => row[i] ?? ''));
  return { headers, rows };
}

/** RFC 4180 rows: quoted cells may hold commas, doubled quotes and line breaks. */
function csvRows(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const char = csv[i];
    if (quoted) {
      if (char === '"' && csv[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && csv[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
