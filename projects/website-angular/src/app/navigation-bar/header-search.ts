/**
 * Whether the header shows its search bar on a phone (spec 034, FR-010): on
 * every page but Home, whose hero has the search bar, and the search page,
 * which has its own. Decided by the address, the query and fragment aside, so a
 * search page with any query or filters counts as the search page.
 */
export function showsHeaderSearch(url: string): boolean {
  const path = (url.split(/[?#]/)[0] ?? '').replace(/\/+$/, '');
  return path !== '' && path !== '/content/query';
}
