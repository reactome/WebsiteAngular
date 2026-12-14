/**
 * How long Reactome keeps an analysis result, as the share sheet says it
 * (spec 034, FR-031): the one place the sentence is written, so tests read it
 * from here. It matches the analysis service: every stored result is cleared
 * when Reactome publishes a new release, and between releases results are
 * removed only once the store passes its limit, those not opened for a week
 * first (spec 010, R4 and FR-010). The project's owner confirmed these words
 * on 7 Dec 2026; change them with the service, and the spec with them.
 */
export const RESULT_KEPT =
  'Reactome keeps this result until its next release, every few months. Before then, if space runs low, results not opened for a week are removed first.';

/** A stable id, the only kind of pathway id a shared address carries (constitution IV). */
const STABLE_ID = /^R-[A-Z]{3}-\d+$/;

/**
 * The token as text, once. The analysis service gives it percent-encoded
 * ("…%3D") and an address opened from a link holds it decoded ("…="); either
 * way the address below encodes it exactly once. A stray `%` that is not an
 * escape stays as it came.
 */
function plainToken(token: string): string {
  try {
    return decodeURIComponent(token);
  } catch {
    return token;
  }
}

/** What the results are shown for, beside the token: the same rows and counts on another screen. */
export interface ResultView {
  /** The resource chosen, when one is (not TOTAL). */
  resource?: string | null | undefined;
  /** The sample shown, for a result with several. */
  sample?: string | null | undefined;
}

/**
 * The address of an analysis result: the Pathway Browser with
 * `?analysis=<token>`, and the pathway open in it, by its stable id, when
 * there is one. A pathway known only by a dbId is left out rather than
 * shared: a dbId is not stable across releases. The resource and sample the
 * results are shown for go with it, as the address bar writes them (a
 * sample's spaces as `__`), so the link opens the rows the sheet's CSV holds.
 *
 * `base` is the site's base address (`document.baseURI`), so a site served
 * under a path keeps it.
 */
export function resultAddress(
  base: string,
  token: string,
  pathway?: string,
  view: ResultView = {}
): string {
  const path = pathway && STABLE_ID.test(pathway) ? `PathwayBrowser/${pathway}` : 'PathwayBrowser/';
  const address = new URL(path, base);
  address.searchParams.set('analysis', plainToken(token));
  if (view.resource) address.searchParams.set('resourceFilter', view.resource);
  if (view.sample) address.searchParams.set('sample', view.sample.replaceAll(' ', '__'));
  return address.href;
}

/**
 * The address of a selection in the Pathway Browser, as the phone's sheet
 * shares it (spec 034, FR-024): the pathway open, with `?select=` the
 * selection, each by its stable id. An id that is not a stable id is left out,
 * as above; with neither, the Pathway Browser itself.
 */
export function selectionAddress(base: string, pathway?: string, selected?: string): string {
  const path = pathway && STABLE_ID.test(pathway) ? `PathwayBrowser/${pathway}` : 'PathwayBrowser/';
  const address = new URL(path, base);
  if (selected && STABLE_ID.test(selected) && selected !== pathway) {
    address.searchParams.set('select', selected);
  }
  return address.href;
}
