// Whether an answer came from the site or from the edge in front of it.
//
// The release checks run against a published site, and the published site sits
// behind Cloudflare. When Cloudflare's bot protection turns the checking machine
// away it answers in the site's place: a 403 with its own "Access denied" page,
// or a challenge page. A check that reads that answer as the site's fails with
// whatever it was asserting -- on 7 Dec a version compare printed 136 lines of
// Cloudflare's HTML as "the release the database serves" -- and the reader is
// left to work out that nothing about the release was wrong.
//
// So an answer is asked first whether it is a block, and the check says so.
// Pure, so it can be tested without a site (edge-block.spec.ts); the release
// suite's fixture (e2e/support/release-guard.ts) applies it to every answer.

/** What is needed of an answer to judge it. Header names are lower case. */
export interface Answer {
  status: number;
  headers: Record<string, string>;
  /** The body, when it was read; a block is only called from the headers otherwise when they say so outright. */
  body?: string;
}

/** Statuses the edge turns a visitor away with: refused, rate-limited, challenged. */
const REFUSALS = new Set([403, 429, 503]);

/**
 * Words only the edge's own pages carry. The origin's own error pages (nginx's
 * 403, the application's) come through the same edge with the same `server`
 * header, so the header alone does not tell them apart: the page does.
 */
//
// Not `challenge-platform`: the edge writes a script of that name into the
// origin's own pages too, its 503 included, where bot detection is on.
const EDGE_PAGE =
  /Cloudflare Ray ID|cf-error-details|used Cloudflare to restrict access|<title>(?:Just a moment|Attention Required)/i;

/**
 * Why `answer` is the edge turning the run away rather than the site
 * answering, or null when it is the site's own answer.
 */
export function edgeBlock(answer: Answer): string | null {
  // Set by Cloudflare on a challenge it issued instead of the site's answer.
  const mitigated = answer.headers['cf-mitigated'];
  if (mitigated) return `the edge answered with a ${mitigated} (${answer.status})`;
  if (!REFUSALS.has(answer.status)) return null;
  if (!/cloudflare/i.test(answer.headers['server'] ?? '')) return null;
  if (answer.body === undefined || !EDGE_PAGE.test(answer.body)) return null;
  const ray = answer.headers['cf-ray'];
  return `the edge refused the request (${answer.status}${ray ? `, Ray ID ${ray}` : ''})`;
}

/** Whether an answer is worth reading the body of to call it a block: cheap, from the headers. */
export function mayBeBlock(status: number, headers: Record<string, string>): boolean {
  return (
    Boolean(headers['cf-mitigated']) ||
    (REFUSALS.has(status) && /cloudflare/i.test(headers['server'] ?? ''))
  );
}

/** The one message a blocked run fails with, wherever it was blocked. */
export function blockedMessage(url: string, reason: string): string {
  return (
    `This run was blocked by the site's edge, not answered by the site: ${reason} for ${url}. ` +
    'Nothing about the release was checked by the step that failed. Run the release checks ' +
    'from a machine the site lets through, or against the origin directly (E2E_SITE_ADDRESS ' +
    'for the release checks, SITE_ADDRESS for the smoke tests: RELEASE-TESTING.md item 1).'
  );
}
