/**
 * Whether a navigation opens a new page, so the window should start at its top
 * (a reader's report, 2 Dec 2026: from the foot of a documentation page, the
 * sidebar's next page opened at the foot too). Only the path counts: a change
 * of query (the search's filters, the Pathway Browser's state) or a fragment
 * (an anchor on the same page, which scrolls to it instead) keeps the reader
 * where they are.
 */
export function opensNewPage(previous: string | null, next: string): boolean {
  if (previous === null) return false;
  const [nextPath, nextFragment] = splitUrl(next);
  if (nextFragment) return false;
  return splitUrl(previous)[0] !== nextPath;
}

function splitUrl(url: string): [string, string] {
  const hash = url.indexOf('#');
  const fragment = hash >= 0 ? url.slice(hash + 1) : '';
  const beforeHash = hash >= 0 ? url.slice(0, hash) : url;
  const query = beforeHash.indexOf('?');
  return [query >= 0 ? beforeHash.slice(0, query) : beforeHash, fragment];
}
