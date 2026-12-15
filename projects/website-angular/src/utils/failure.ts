/**
 * What kind of failure a request met, as a reader needs to hear it
 * (specs/038-site-quality/contracts/messages.md).
 *
 * A detail page said "Entity not found" whatever went wrong, so a content
 * service answering 503 read as a pathway that does not exist (research R6).
 * The services answer a third party's failure with 502, 503 or 504, never 500:
 * those are waits a reader can sit out, and only a 404 means "not here".
 */
export type FailureClass = 'not-found' | 'unavailable' | 'slow' | 'not-accepted' | 'failed';

function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('status' in error)) return undefined;
  const status = error.status;
  return typeof status === 'number' ? status : undefined;
}

function nameOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('name' in error)) return undefined;
  const name = error.name;
  return typeof name === 'string' ? name : undefined;
}

/**
 * Classifies a failed request: Angular's `HttpErrorResponse`, a `fetch`
 * `Response` that was not ok, anything else carrying an HTTP `status`, rxjs's
 * `timeout()` error, or `fetch`'s own failure to get an answer at all.
 */
export function classifyFailure(error: unknown): FailureClass {
  const status = statusOf(error);
  if (status !== undefined) return classifyStatus(status);
  // rxjs's timeout() and AbortSignal.timeout() both name their error so: the
  // site's own time limit passed.
  if (nameOf(error) === 'TimeoutError') return 'slow';
  // fetch rejects with a TypeError when no answer came back (offline, refused,
  // blocked): the same as HttpClient's status 0.
  if (error instanceof TypeError) return 'unavailable';
  return 'failed';
}

/**
 * Classifies a failed request to a third party the site reads directly, such
 * as a published Google Sheet. Whatever it answered, the fault is not
 * Reactome's and the reader can only wait it out: a time-out is `slow`, and
 * everything else is `unavailable`, never `failed` (kept for the services' own
 * faults) or `not-found` (the page asked for no id of the reader's).
 */
export function classifyThirdPartyFailure(error: unknown): FailureClass {
  return classifyFailure(error) === 'slow' ? 'slow' : 'unavailable';
}

/**
 * Classifies a failed request for one of the site's own files: a list of news,
 * the FAQ's index, an article. The reader asked for no id of theirs and
 * submitted nothing, so it is never `not-found` (the file ships with the site:
 * missing, the site's content did not) or `not-accepted`; those are `failed`.
 */
export function classifySiteFailure(error: unknown): FailureClass {
  const failure = classifyFailure(error);
  return failure === 'not-found' || failure === 'not-accepted' ? 'failed' : failure;
}

function classifyStatus(status: number): FailureClass {
  switch (status) {
    // 410: the analysis service's answer for a result it no longer holds,
    // which reads the same as a 404 (isNotFound in the analysis service).
    case 404:
    case 410:
      return 'not-found';
    // 0 is no answer at all: the request never reached a server that replied.
    case 0:
    case 502:
    case 503:
      return 'unavailable';
    case 408:
    case 504:
      return 'slow';
    case 400:
    case 413:
    case 415:
      return 'not-accepted';
    default:
      return 'failed';
  }
}

/**
 * Whether a failed request for something optional means "there is none": a
 * 404 (or 410), and nothing else.
 *
 * Several parts of a page ask for an extra they can do without: a molecule's
 * 2D structure, a ranking of its 3D ones, a protein's synonyms (#321). Those
 * parts showed every failure as "none", so a server that was down read as a
 * molecule that has no structure, and nothing anywhere said otherwise.
 */
export function meansNone(error: unknown): boolean {
  return classifyFailure(error) === 'not-found';
}

/**
 * Logs a failed request for an optional extra unless it meant "none"
 * (`meansNone`), so that a real failure can be told from an absence even where
 * the page carries on without the extra. Returns whether it was a real failure.
 */
export function reportUnlessNone(what: string, error: unknown): boolean {
  if (meansNone(error)) return false;
  console.error(`Could not load ${what}`, error);
  return true;
}
