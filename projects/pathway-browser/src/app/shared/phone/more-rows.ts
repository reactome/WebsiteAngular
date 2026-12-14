/**
 * A long list on a phone (spec 034, contracts/phone-ui.md): its first rows,
 * then a button saying how many more there are, which shows them all.
 */

/** How many rows a long list shows on a phone until its "N more rows" is tapped. */
export const PREVIEW_ROWS = 5;

/** A list's first rows. */
export function firstRows<T>(list: readonly T[], rows = PREVIEW_ROWS): T[] {
  return list.slice(0, rows);
}

/**
 * The button under a long list: how many rows are not shown, or, with all
 * shown, the way back to the first rows.
 */
export function moreRowsLabel(count: number, all: boolean, rows = PREVIEW_ROWS): string {
  if (all) return `Show the first ${rows} rows`;
  const more = Math.max(0, count - rows);
  return `${more} more ${more === 1 ? 'row' : 'rows'}`;
}
