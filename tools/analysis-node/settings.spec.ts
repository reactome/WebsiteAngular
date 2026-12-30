// @vitest-environment node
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
