/**
 * Whether a failure is a time limit running out: what `AbortSignal.timeout`
 * aborts a fetch, or the reading of its body, with (a DOMException named
 * `TimeoutError`). Callers answer it as a third party's timeout -- 504, or
 * their own word for it -- and any other failure as that party's failure.
 *
 * A leaf (spec 014, contracts/boundaries.md), so the families, the shared
 * modules and the other leaves (the ORCID client) can all use it. It reads
 * the name of whatever was thrown, as the copies it replaced did.
 */
export function isTimeoutError(caught: unknown): boolean {
  return (
    typeof caught === 'object' &&
    caught !== null &&
    'name' in caught &&
    caught.name === 'TimeoutError'
  );
}
