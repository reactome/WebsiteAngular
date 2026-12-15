import { HttpErrorResponse } from '@angular/common/http';
import { TimeoutError, firstValueFrom, NEVER, timeout } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  classifyFailure,
  classifySiteFailure,
  classifyThirdPartyFailure,
  meansNone,
  reportUnlessNone,
} from './failure';

const http = (status: number) => new HttpErrorResponse({ status });

// A detail page whose content service answered 503 said "Entity not found":
// the reader was told a pathway did not exist while the service was down
// (research R6). Only a 404 means "not here".
describe('classifyFailure', () => {
  it('never calls a service that is down, busy or slow "not found"', () => {
    for (const status of [0, 502, 503, 504]) {
      expect(classifyFailure(http(status)), `HTTP ${status}`).not.toBe('not-found');
    }
  });

  it('calls a service that is down, or no answer at all, unavailable', () => {
    expect(classifyFailure(http(502))).toBe('unavailable');
    expect(classifyFailure(http(503))).toBe('unavailable');
    expect(classifyFailure(http(0))).toBe('unavailable');
    // fetch's own way of saying nothing answered.
    expect(classifyFailure(new TypeError('Failed to fetch'))).toBe('unavailable');
  });

  it('calls a gateway time-out, or the site giving up waiting, slow', async () => {
    expect(classifyFailure(http(504))).toBe('slow');
    expect(classifyFailure(http(408))).toBe('slow');
    const waited = await firstValueFrom(NEVER.pipe(timeout(1))).catch((error: unknown) => error);
    expect(waited).toBeInstanceOf(TimeoutError);
    expect(classifyFailure(waited)).toBe('slow');
    expect(classifyFailure(new DOMException('signal timed out', 'TimeoutError'))).toBe('slow');
  });

  it('calls a 404 not found, and a result the analysis service no longer holds (410)', () => {
    expect(classifyFailure(http(404))).toBe('not-found');
    expect(classifyFailure(http(410))).toBe('not-found');
  });

  it('calls what the reader submitted and the service refused not accepted', () => {
    for (const status of [400, 413, 415]) {
      expect(classifyFailure(http(status)), `HTTP ${status}`).toBe('not-accepted');
    }
  });

  it("keeps failed for the service's own faults, and for anything it cannot read", () => {
    expect(classifyFailure(http(500))).toBe('failed');
    expect(classifyFailure(http(501))).toBe('failed');
    expect(classifyFailure(new Error('something else'))).toBe('failed');
    expect(classifyFailure(undefined)).toBe('failed');
    expect(classifyFailure({ status: '503' })).toBe('failed');
  });

  it('reads a fetch Response as it reads an HttpErrorResponse', () => {
    expect(classifyFailure(new Response(null, { status: 503 }))).toBe('unavailable');
    expect(classifyFailure(new Response(null, { status: 404 }))).toBe('not-found');
  });
});

// The calendars, resources and collaboration pages read published Google
// Sheets live: when one fails, nobody at Reactome is at fault.
describe('classifyThirdPartyFailure', () => {
  it('calls any failure of a third party unavailable, except a time-out', () => {
    for (const status of [0, 403, 404, 500, 502, 503]) {
      expect(classifyThirdPartyFailure(http(status)), `HTTP ${status}`).toBe('unavailable');
    }
    expect(classifyThirdPartyFailure(new Error('something else'))).toBe('unavailable');
    expect(classifyThirdPartyFailure(http(504))).toBe('slow');
  });
});

// The news, the FAQ and an article are files that ship with the site.
describe('classifySiteFailure', () => {
  it("never says not found or not accepted for the site's own files", () => {
    expect(classifySiteFailure(http(404))).toBe('failed');
    expect(classifySiteFailure(http(400))).toBe('failed');
    expect(classifySiteFailure(http(500))).toBe('failed');
  });

  it('keeps the waits a reader can sit out', () => {
    expect(classifySiteFailure(http(503))).toBe('unavailable');
    expect(classifySiteFailure(http(0))).toBe('unavailable');
    expect(classifySiteFailure(http(504))).toBe('slow');
  });
});

describe('reportUnlessNone', () => {
  afterEach(() => vi.restoreAllMocks());

  it('logs a server error or no answer at all, and says it was a failure', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(reportUnlessNone('the thing', new HttpErrorResponse({ status: 503 }))).toBe(true);
    expect(reportUnlessNone('the thing', new HttpErrorResponse({ status: 0 }))).toBe(true);
    expect(reportUnlessNone('the thing', new HttpErrorResponse({ status: 500 }))).toBe(true);
    expect(logged).toHaveBeenCalledTimes(3);
    expect(logged.mock.calls[0]?.[0]).toBe('Could not load the thing');
  });

  it('says nothing of a 404, which means there is none', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(reportUnlessNone('the thing', new HttpErrorResponse({ status: 404 }))).toBe(false);
    expect(meansNone(new HttpErrorResponse({ status: 404 }))).toBe(true);
    expect(meansNone(new HttpErrorResponse({ status: 500 }))).toBe(false);
    expect(logged).not.toHaveBeenCalled();
  });
});
