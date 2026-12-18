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

/** A pathway's own lineages, as fetched for it: which pathway they are of. */
export interface OwnLineages {
  readonly stId: string;
  readonly lineages: readonly (readonly string[])[];
}

/**
 * The lineages to judge a pathway's model by: the diagram's for the diagram's
 * own pathway, else the pathway's own, once they have loaded for it.
 *
 * Never the diagram's for another pathway: a diagram draws pathways of other
 * branches too (an interacting pathway's box; a pathway named by `?select=`),
 * and judged by the diagram's ancestry an approved diagram offered their
 * unapproved models (review of 17 Dec 2026). Undefined while unknown, which
 * offers nothing.
 */
export function lineagesToJudge(
  stId: string,
  diagram: { readonly stId: string; readonly lineages: readonly (readonly string[])[] | undefined },
  own: OwnLineages | undefined
): readonly (readonly string[])[] | undefined {
  if (stId === diagram.stId) return diagram.lineages;
  return own?.stId === stId ? own.lineages : undefined;
}

/**
 * Which pathway's own ancestry to fetch, if any: the offered pathway's, when
 * it is not the diagram's own and could ever be approved (a human pathway, as
 * the approved list's are). None while no diagram is open or loaded: the
 * answer could not be used then (review of 17 Dec 2026).
 */
export function ancestryToFetch(
  offered: string | undefined,
  diagram: string | undefined
): string | undefined {
  if (!offered || !diagram || offered === diagram || !offered.startsWith('R-HSA-'))
    return undefined;
  return offered;
}

/**
 * The address of the offered pathway's model, if its own branch is approved;
 * none while that is unknown.
 */
export function gocamCandidate(
  downloadBase: string,
  offered: string | undefined,
  diagram:
    | { readonly stId: string; readonly lineages: readonly (readonly string[])[] | undefined }
    | undefined,
  own: OwnLineages | undefined
): string | undefined {
  if (!offered || !diagram) return undefined;
  const lineages = lineagesToJudge(offered, diagram, own);
  return lineages && isApproved(lineages) ? gocamModelUrl(downloadBase, offered) : undefined;
}
