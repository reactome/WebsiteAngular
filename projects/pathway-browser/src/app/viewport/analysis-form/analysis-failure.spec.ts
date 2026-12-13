import { HttpErrorResponse } from '@angular/common/http';
import { describe, expect, it } from 'vitest';
import { analysisFailure } from './analysis-failure';

// What each analysis form tells the reader when an analysis fails (spec 038,
// contracts/messages.md). A busy service (spec 010 Story 6) is asked once more
// first; if it is still busy, the reader is told it is unavailable, in the
// site's shared words, never "Service Unavailable" or a status number.
const status = (code: number, error?: unknown) =>
  new HttpErrorResponse({ status: code, error, url: '/AnalysisService/identifiers/' });

describe('analysisFailure', () => {
  it('says a service that is busy, down or unreachable is unavailable', () => {
    for (const code of [503, 502, 0]) {
      expect(analysisFailure(status(code))).toEqual({ situation: 'unavailable' });
    }
  });

  it('says a gateway timeout is slow', () => {
    expect(analysisFailure(status(504))).toEqual({ situation: 'slow' });
  });

  it('keeps the specific reason for data the service refused', () => {
    const refused = analysisFailure(status(400));
    expect(refused.situation).toBe('not-accepted');
    expect(refused.reason).toMatch(/could not read the submitted data/);
    const tooLarge = analysisFailure(status(413));
    expect(tooLarge.situation).toBe('not-accepted');
    expect(tooLarge.reason).toMatch(/larger than the analysis service accepts/);
    expect(analysisFailure(status(415, { reason: 'Unsupported format' }))).toEqual({
      situation: 'not-accepted',
      reason: 'Unsupported format',
    });
    expect(analysisFailure(status(415, { reason: '' }))).toEqual({ situation: 'not-accepted' });
  });

  it('says anything else failed, with no reason a reader cannot use', () => {
    expect(analysisFailure(status(500, { reason: 'NullPointerException' }))).toEqual({
      situation: 'failed',
    });
    expect(analysisFailure(new Error('x'))).toEqual({ situation: 'failed' });
  });
});
