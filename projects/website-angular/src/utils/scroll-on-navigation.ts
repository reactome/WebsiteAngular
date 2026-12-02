/**
 * Whether a navigation opens a new page, so the window should start at its top
 * (a reader's report, 2 Dec 2026: from the foot of a documentation page, the
 * sidebar's next page opened at the foot too). Only the path counts: a change
 * of query (the search's filters, the Pathway Browser's state) keeps the reader
 * where they are. A link to another page's anchor starts at the top too: the
 * page then scrolls to its anchor once its content is there, and if the anchor
 * is missing the reader is not left at the old page's offset.
 */
export function opensNewPage(previous: string | null, next: string): boolean {
  if (previous === null) return false;
  return splitUrl(previous)[0] !== splitUrl(next)[0];
}

/**
 * The window's scroll as the router navigates: told of each navigation's start
 * and end, it says whether that end should bring the window to its top. Back
 * and Forward (a navigation the browser's history started) never do: the
 * browser restores its own position, which is better than the top for a reader
 * returning to a long list, though it is restored before the page's content
 * has loaded, so a page that loads late may not land exactly where it was.
 */
export class ScrollOnNavigation {
  private previous: string | null = null;
  private fromHistory = false;

  /** A navigation started, by the browser's history (`popstate`) or not. */
  started(trigger: 'imperative' | 'popstate' | 'hashchange'): void {
    this.fromHistory = trigger === 'popstate';
  }

  /** A navigation ended at `url`: whether the window goes to its top. */
  ended(url: string): boolean {
    const top = !this.fromHistory && opensNewPage(this.previous, url);
    this.previous = url;
    return top;
  }
}

function splitUrl(url: string): [string] {
  const hash = url.indexOf('#');
  const beforeHash = hash >= 0 ? url.slice(0, hash) : url;
  const query = beforeHash.indexOf('?');
  return [query >= 0 ? beforeHash.slice(0, query) : beforeHash];
}
