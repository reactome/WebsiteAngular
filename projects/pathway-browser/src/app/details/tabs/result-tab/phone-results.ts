/**
 * The results on a phone (spec 034, FR-030): what the list's summary and rows
 * say, worked out without a page so the counts are checked on their own.
 */

/** The FDR the phone's chip filters to: the desktop's FDR slider at 0.05. */
export const SIGNIFICANT_FDR = 0.05;

/**
 * How many of the submitted identifiers were found, from the analysis
 * service's identifier mapping CSV (`/download/<token>/entities/found/TOTAL/…`,
 * the Download tab's "Identifier Mapping CSV"): a header, then a row for each
 * identifier found and each identifier it maps to, the submitted identifier
 * first. So the count is of the first column's distinct values. Null for an
 * answer that is not that file.
 */
export function identifiersFound(csv: string): number | null {
  const [header, ...rows] = csv.split(/\r?\n/);
  if (!header?.startsWith('Submitted identifier,')) return null;
  const submitted = new Set<string>();
  for (const row of rows) {
    if (row === '') continue;
    const comma = row.indexOf(',');
    submitted.add(comma === -1 ? row : row.slice(0, comma));
  }
  return submitted.size;
}

/** A count and its noun, the noun plural but for one: "1 pathway", "564 pathways". */
export function counted(count: number, noun: string): string {
  return `${count.toLocaleString('en')} ${noun}${count === 1 ? '' : 's'}`;
}

/** A row's rank in the whole list, from its place on the page shown. */
export function rankOf(pageIndex: number, pageSize: number, indexOnPage: number): number {
  return pageIndex * pageSize + indexOnPage + 1;
}
