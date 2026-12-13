import { HttpErrorResponse } from '@angular/common/http';
import {
  classifyFailure,
  type FailureClass,
} from '../../../../../website-angular/src/utils/failure';

/** Why an analysis could not be run: the situation, and for data refused, why. */
export interface AnalysisFailure {
  situation: FailureClass;
  /** For `not-accepted`: the specific reason, when there is one to give. */
  reason?: string;
}

/**
 * What the analysis forms tell the reader when a submission fails, in the
 * site's shared words (specs/038-site-quality/contracts/messages.md).
 *
 * A service that cannot be reached, is busy, or is slow is a wait the reader
 * can sit out, and is said the same way everywhere on the site; only data the
 * service refused keeps a reason of its own, since that is something the
 * reader can act on. 502 and 504 used to fall to "failed (HTTP 502)".
 */
export function analysisFailure(error: unknown): AnalysisFailure {
  const situation = classifyFailure(error);
  if (situation !== 'not-accepted') return { situation };
  const reason = describeAnalysisFailure(error);
  return reason === undefined ? { situation } : { situation, reason };
}

/**
 * Why the analysis service refused the data, as a sentence worth showing. It
 * answers a bad submission with a Spring error body ({timestamp, status, error,
 * path}) rather than anything user-facing. An empty dataset is the common case
 * and has a cause the user can act on. Undefined when there is nothing more
 * specific to say than the shared words do.
 */
function describeAnalysisFailure(error: unknown): string | undefined {
  if (!(error instanceof HttpErrorResponse)) return undefined;
  if (error.status === 400) {
    return 'The analysis service could not read the submitted data. Check that the table has at least one column of identifiers.';
  }
  if (error.status === 413) {
    return 'The data is larger than the analysis service accepts. Submit fewer identifiers or samples.';
  }
  const body: unknown = error.error;
  if (typeof body === 'object' && body !== null && 'reason' in body) {
    const reason = body.reason;
    // The fixed answers carry an empty reason: nothing to add to the words.
    if (typeof reason === 'string' && reason.trim() !== '') return reason;
  }
  return undefined;
}
