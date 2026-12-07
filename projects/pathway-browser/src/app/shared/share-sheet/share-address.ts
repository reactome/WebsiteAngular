/**
 * How long Reactome keeps an analysis result, as the share sheet says it
 * (spec 034, FR-031). It matches the analysis service's setting (spec 010,
 * R4 and FR-010): results are removed only once the store passes its limit,
 * and then those not opened for a week, least recently read first. The
 * project's owner confirmed these words on 7 Dec 2026; change them only with
 * the service's setting, and the spec with them.
 */
export const RESULT_KEPT =
  'Reactome keeps this result while there is room. When space runs low, results not opened for a week are removed first.';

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

/**
 * The address of an analysis result: the Pathway Browser with
 * `?analysis=<token>`, and the pathway open in it, by its stable id, when
 * there is one. A pathway known only by a dbId is left out rather than
 * shared: a dbId is not stable across releases.
 *
 * `base` is the site's base address (`document.baseURI`), so a site served
 * under a path keeps it.
 */
export function resultAddress(base: string, token: string, pathway?: string): string {
  const path = pathway && STABLE_ID.test(pathway) ? `PathwayBrowser/${pathway}` : 'PathwayBrowser/';
  const address = new URL(path, base);
  address.searchParams.set('analysis', plainToken(token));
  return address.href;
}
