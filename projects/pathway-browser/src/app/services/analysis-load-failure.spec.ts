import { HttpErrorResponse } from '@angular/common/http';
import { describe, expect, it } from 'vitest';
import { RESULT_GONE, resultLoadFailure } from './analysis.service';

// A result that could not be loaded used to be dropped without a word: the
// token was removed from the address and the reader was left looking at a
// pathway with no results and no reason. Quantitative analyses sent to
// ReactomeGSA landed there on beta, which reads a different Analysis Service
// from the one GSA writes to -- the reader saw nothing happen at all. Then it
// said "could not be loaded" whatever the cause (spec 038): now the shared
// words, and the token kept so the reader can ask again.
const status = (code: number) =>
  new HttpErrorResponse({ status: code, url: '/AnalysisService/token/x' });

describe('what the reader is told when a result cannot be loaded', () => {
  it('says a result that is gone is not available here, and what to do', () => {
    for (const code of [404, 410]) {
      expect(resultLoadFailure(status(code), 'x')).toEqual({ situation: 'not-found', token: 'x' });
    }
    expect(RESULT_GONE).toMatch(/not available/i);
    expect(RESULT_GONE).toMatch(/run the analysis again/i);
  });

  it('tells a wait from a fault, keeping the token to ask again', () => {
    expect(resultLoadFailure(status(503), 'x')).toEqual({ situation: 'unavailable', token: 'x' });
    expect(resultLoadFailure(status(0), 'x')).toEqual({ situation: 'unavailable', token: 'x' });
    expect(resultLoadFailure(status(504), 'x')).toEqual({ situation: 'slow', token: 'x' });
    expect(resultLoadFailure(status(500), 'x')).toEqual({ situation: 'failed', token: 'x' });
    expect(resultLoadFailure(new Error('boom'), null)).toEqual({
      situation: 'failed',
      token: null,
    });
  });
});
