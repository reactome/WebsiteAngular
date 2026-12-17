/**
 * GO-CAM models on the Download tab (spec 039).
 *
 * Each release makes a GO-CAM model (Turtle) for most human pathways, but
 * curators have approved only some branches' models for publication. The
 * release publishes every model, approved or not, as its own file, so whether
 * the file exists does not say whether to offer it: this list does.
 *
 * Approval is per top-level pathway. Approving another branch is one line here
 * and the same line in the release step's settings (reactome/release_gocam),
 * which builds the approved archive the Download Data page links from the same
 * list; the two must agree.
 */
export const APPROVED_TOP_LEVEL_PATHWAYS: readonly string[] = [
  'R-HSA-1430728', // Metabolism
];

/**
 * Whether a pathway's model is approved, from its ancestry: one path per way
 * the pathway is reached, each from its top-level pathway down. A pathway with
 * several parents is approved when any path starts at an approved pathway.
 *
 * Human only, as the models are: the approved list holds human ids, so an
 * inferred pathway's ancestry (R-MMU-…) never matches.
 */
export function isApproved(lineages: readonly (readonly string[])[]): boolean {
  return lineages.some(([top]) => top !== undefined && APPROVED_TOP_LEVEL_PATHWAYS.includes(top));
}

/** Where the release keeps a pathway's model, under the site's download address. */
export function gocamModelUrl(downloadBase: string, stId: string): string {
  return `${downloadBase}/gocam/${stId}.ttl`;
}
