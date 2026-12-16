/** The editorial calendar's published sheet, and how its tabs are read. */
export interface EditorialEntry {
  pathway: string;
  curator: string;
  author: string;
  reviewer: string;
}

const SPREADSHEET_BASE =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vTebSE76KQx1_I36_lwNnklYyDniGdWV0WqXOHjGDiJbeqwGv2W5F91EM0APfZjLXr_TVTHaAiLp8dt/pub';
// The sheet's tabs, by the names curators give them in the sheet: "Current
// release" is gid 6 and "Next release" gid 5. They were the other way round
// here, so each section showed the other's list (#1420).
export const CURRENT_CSV = `${SPREADSHEET_BASE}?gid=6&single=true&output=csv`;
export const PIPELINE_CSV = `${SPREADSHEET_BASE}?gid=5&single=true&output=csv`;

export function parseEditorialCsv(csv: string): EditorialEntry[] {
  const lines = csv.trim().split('\n');
  const entries: EditorialEntry[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i] ?? '');
    if (cols.length < 3) continue;

    const pathway = cols[0]?.trim();
    if (!pathway) continue;

    entries.push({
      pathway,
      curator: cols[1]?.trim() || '',
      author: cols[2]?.trim() || '',
      reviewer: cols[3]?.trim() || '',
    });
  }

  // In the sheet's own order, as the sheet the old site embedded showed it:
  // curators order it, and an alphabetical sort made the two differ.
  return entries;
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && i + 1 < line.length && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current);
  return result;
}
