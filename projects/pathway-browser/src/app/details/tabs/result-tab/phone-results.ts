/**
 * The results on a phone (spec 034, FR-030): what the list's summary and rows
 * say, worked out without a page so the counts are checked on their own.
 */

import type * as Analysis from '../../../model/analysis.model';

/** The FDR the phone's chip filters to: the desktop's FDR slider at 0.05. */
export const SIGNIFICANT_FDR = 0.05;

/**
 * What the summary says of the identifiers: "184 of 230 identifiers found",
 * from the analysis gateway's counts at TOTAL, where every distinct
 * identifier submitted is either found or not. With none found, it says what
 * to check first. Null with nothing counted at all, which says nothing.
 */
export function foundOfSubmitted({ found, notFound }: Analysis.IdentifierCounts): string | null {
  if (found + notFound === 0) return null;
  const line = `${found.toLocaleString('en')} of ${counted(found + notFound, 'identifier')} found`;
  return found === 0 ? `${line}. Check the identifier type` : line;
}

/** A count and its noun, the noun plural but for one: "1 pathway", "564 pathways". */
export function counted(count: number, noun: string): string {
  return `${count.toLocaleString('en')} ${noun}${count === 1 ? '' : 's'}`;
}

/** A row's rank in the whole list, from its place on the page shown. */
export function rankOf(pageIndex: number, pageSize: number, indexOnPage: number): number {
  return pageIndex * pageSize + indexOnPage + 1;
}
