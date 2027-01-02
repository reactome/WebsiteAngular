// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadData } from './data-state.ts';
import { settings } from './settings.ts';

/**
 * The analysis service's settings (spec 040 T029, the review of #1547): a
 * number is decimal digits alone, and one set to anything else is a problem
 * the service reports as not ready, never a default taken quietly.
 */
afterEach(() => vi.unstubAllEnvs());

describe('ANALYSIS_RELEASE', () => {
  it.each(['99', '100'])('takes %j', (given) => {
    vi.stubEnv('ANALYSIS_RELEASE', given);
    expect(settings.release()).toBe(Number(given));
    expect(settings.problem()).toBeUndefined();
  });

  it('is none when unset or empty, which is no problem of the setting', () => {
    vi.stubEnv('ANALYSIS_RELEASE', '');
    expect(settings.release()).toBeUndefined();
    expect(settings.problem()).toBeUndefined();
  });

  it.each(['0x63', '99.0', ' 99 ', '99 ', '+99', '1e2', '0', '-99', 'Release99', '٩٩'])(
    'refuses %j',
    (given) => {
      vi.stubEnv('ANALYSIS_RELEASE', given);
      expect(settings.release()).toBeUndefined();
      expect(settings.problem()).toBe('ANALYSIS_RELEASE is not a release number');
    }
  );
});

describe('ANALYSIS_NODE_PORT', () => {
  it('is 4385 unset, or the port given', () => {
    vi.stubEnv('ANALYSIS_NODE_PORT', '');
    expect(settings.port()).toBe(4385);
    vi.stubEnv('ANALYSIS_NODE_PORT', '4386');
    expect(settings.port()).toBe(4386);
    expect(settings.problem()).toBeUndefined();
  });

  it.each(['0x1121', '4386.0', ' 4386', '0', '65536', 'port'])(
    'reports %j as a problem, not a quiet 4385',
    (given) => {
      vi.stubEnv('ANALYSIS_NODE_PORT', given);
      expect(settings.problem()).toBe('ANALYSIS_NODE_PORT is not a port number');
    }
  );
});

describe('the fetches by address (spec 040 T040)', () => {
  it('take 30 s, 10 a minute and no allowlist unless set', () => {
    for (const name of [
      'ANALYSIS_FETCH_TIMEOUT_MS',
      'ANALYSIS_FETCH_RATE_PER_MINUTE',
      'ANALYSIS_FETCH_ALLOWLIST',
    ])
      vi.stubEnv(name, '');
    expect(settings.fetchTimeoutMs()).toBe(30_000);
    expect(settings.fetchRatePerMinute()).toBe(10);
    expect(settings.fetchAllowlist()).toEqual([]);
    expect(settings.problem()).toBeUndefined();
  });

  it('take what is set, the allowlist as the URL parser writes each address and port', () => {
    vi.stubEnv('ANALYSIS_FETCH_TIMEOUT_MS', '500');
    vi.stubEnv('ANALYSIS_FETCH_RATE_PER_MINUTE', '3');
    vi.stubEnv('ANALYSIS_FETCH_ALLOWLIST', ' 127.0.0.1:4391, [::1]:80,[FE80::1]:8080 ');
    expect(settings.fetchTimeoutMs()).toBe(500);
    expect(settings.fetchRatePerMinute()).toBe(3);
    expect(settings.fetchAllowlist()).toEqual(['127.0.0.1:4391', '[::1]:80', '[fe80::1]:8080']);
    expect(settings.problem()).toBeUndefined();
  });

  it.each([
    '127.0.0.1',
    'localhost:80',
    '127.1:80',
    '[0::1]:80',
    '127.0.0.1:80/x',
    '127.0.0.1:x',
    '10.0.0.1:1,',
  ])('refuse the allowlist %j, a problem, and allow nothing', (given) => {
    vi.stubEnv('ANALYSIS_FETCH_ALLOWLIST', given);
    expect(settings.fetchAllowlist()).toEqual([]);
    expect(settings.problem()).toBe(
      'ANALYSIS_FETCH_ALLOWLIST is not a list of addresses with their ports'
    );
  });

  it('take a timeout up to a timer’s bound, and report one past it (#1594’s review)', () => {
    vi.stubEnv('ANALYSIS_FETCH_TIMEOUT_MS', '2147483647');
    expect(settings.fetchTimeoutMs()).toBe(2_147_483_647);
    expect(settings.problem()).toBeUndefined();
    for (const given of ['2147483648', '3000000000', '5000000000']) {
      vi.stubEnv('ANALYSIS_FETCH_TIMEOUT_MS', given);
      expect(settings.fetchTimeoutMs()).toBe(30_000);
      expect(settings.problem()).toBe(
        'ANALYSIS_FETCH_TIMEOUT_MS is not a number of milliseconds up to 2147483647'
      );
    }
  });

  it('take one fetch at a time from a client and three in all unless set', () => {
    vi.stubEnv('ANALYSIS_FETCHES_AT_ONCE_PER_CLIENT', '');
    vi.stubEnv('ANALYSIS_FETCHES_AT_ONCE', '');
    expect([settings.fetchesAtOncePerClient(), settings.fetchesAtOnce()]).toEqual([1, 3]);
    vi.stubEnv('ANALYSIS_FETCHES_AT_ONCE_PER_CLIENT', '4');
    vi.stubEnv('ANALYSIS_FETCHES_AT_ONCE', '8');
    expect([settings.fetchesAtOncePerClient(), settings.fetchesAtOnce()]).toEqual([4, 8]);
    expect(settings.problem()).toBeUndefined();
  });

  it.each([
    [
      'ANALYSIS_FETCH_TIMEOUT_MS',
      'ANALYSIS_FETCH_TIMEOUT_MS is not a number of milliseconds up to 2147483647',
    ],
    ['ANALYSIS_FETCHES_AT_ONCE_PER_CLIENT', 'ANALYSIS_FETCHES_AT_ONCE_PER_CLIENT is not a number'],
    ['ANALYSIS_FETCHES_AT_ONCE', 'ANALYSIS_FETCHES_AT_ONCE is not a number'],
    ['ANALYSIS_FETCH_RATE_PER_MINUTE', 'ANALYSIS_FETCH_RATE_PER_MINUTE is not a number'],
  ])('refuse %s other than digits', (name, problem) => {
    vi.stubEnv(name, '1.5');
    expect(settings.problem()).toBe(problem);
  });
});

describe('a setting’s problem', () => {
  it('makes the service not ready, before any file is read', async () => {
    vi.stubEnv('ANALYSIS_NODE_PORT', 'port');
    expect(await loadData('/nonexistent.flat', 99, settings.problem())).toMatchObject({
      kind: 'not-ready',
      problem: 'settings',
      message: 'ANALYSIS_NODE_PORT is not a port number',
    });
  });
});

describe('ANALYSIS_RESULTS_BOUND and ANALYSIS_RESULTS_FOLDER', () => {
  it('bounds the folder at Java’s 2.5 GB unless set', () => {
    vi.stubEnv('ANALYSIS_RESULTS_BOUND', '');
    expect(settings.resultsBound()).toBe(2_684_354_560);
    vi.stubEnv('ANALYSIS_RESULTS_BOUND', '1000');
    expect(settings.resultsBound()).toBe(1000);
    expect(settings.problem()).toBeUndefined();
  });

  it.each(['2.5e9', '-1', '0', '1GB'])('reports a bound of %j as a problem', (given) => {
    vi.stubEnv('ANALYSIS_RESULTS_BOUND', given);
    expect(settings.problem()).toBe('ANALYSIS_RESULTS_BOUND is not a number of bytes');
  });

  it('has no folder unless one is set', () => {
    vi.stubEnv('ANALYSIS_RESULTS_FOLDER', '');
    expect(settings.resultsFolder()).toBeUndefined();
    vi.stubEnv('ANALYSIS_RESULTS_FOLDER', '/tokens');
    expect(settings.resultsFolder()).toBe('/tokens');
  });
});

describe('the analyses’ readiness', () => {
  const FIXTURE = join(__dirname, '../../deploy/analysis-export/src/test/resources/fixture.flat');

  it('is not ready with no results folder set', async () => {
    expect(await loadData(FIXTURE, 99, undefined, { folder: undefined, bound: 1 })).toMatchObject({
      kind: 'not-ready',
      problem: 'settings',
      message: 'ANALYSIS_RESULTS_FOLDER is not set',
    });
  });

  it('is not ready when the folder cannot be opened, naming no path', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const absent = join(tmpdir(), 'analysis-node-no-such-folder');
    const state = await loadData(FIXTURE, 99, undefined, { folder: absent, bound: 1 });
    error.mockRestore();
    expect(state).toMatchObject({ kind: 'not-ready', problem: 'results' });
    expect(JSON.stringify(state)).not.toContain(absent);
  });

  it('is ready once the folder is open and the workers hold the file', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'analysis-node-ready-'));
    try {
      const state = await loadData(FIXTURE, 99, undefined, {
        folder,
        bound: 1000,
        pool: { size: 1 },
      });
      expect(state.kind === 'ready' && state.analyses?.pool.health.workers).toBe(1);
      if (state.kind === 'ready') await state.analyses?.pool.close();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
