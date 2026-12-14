import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  readRecent,
  RECENT_ANALYSES_KEY,
  RECENT_ANALYSES_MAX,
  withRecent,
  type RecentAnalysis,
} from './recent-analyses';

// Spec 034, FR-032: the list "Recent analyses on this phone" keeps at most ten
// `{ token, name, date }`, newest first, one entry a token; storage that throws
// or holds anything else is an empty list, never an error.

const entry = (n: number): RecentAnalysis => ({
  token: `TOKEN${n}`,
  name: `Sample ${n}`,
  date: '2026-12-09',
});

function storageHolding(value: string | null): Storage {
  return { getItem: (key: string) => (key === RECENT_ANALYSES_KEY ? value : null) } as Storage;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('withRecent', () => {
  it('puts the newest first and keeps no more than ten', () => {
    let list: RecentAnalysis[] = [];
    for (let n = 1; n <= RECENT_ANALYSES_MAX + 2; n++) list = withRecent(list, entry(n));
    expect(list).toHaveLength(RECENT_ANALYSES_MAX);
    expect(list[0]).toEqual(entry(RECENT_ANALYSES_MAX + 2));
    expect(list.at(-1)).toEqual(entry(3));
  });

  it('keeps one entry a token, its encoded and decoded forms the same, moved to the top', () => {
    const list = withRecent([entry(1), { ...entry(2), token: 'MjAy%3D' }], {
      ...entry(2),
      token: 'MjAy=',
      date: '2026-12-10',
    });
    expect(list).toEqual([{ ...entry(2), token: 'MjAy=', date: '2026-12-10' }, entry(1)]);
  });
});

describe('readRecent', () => {
  it('reads what was kept, and only its three fields', () => {
    vi.stubGlobal('localStorage', storageHolding(JSON.stringify([{ ...entry(1), extra: 'x' }])));
    expect(readRecent()).toEqual([entry(1)]);
  });

  it('reads nothing kept as an empty list', () => {
    vi.stubGlobal('localStorage', storageHolding(null));
    expect(readRecent()).toEqual([]);
  });

  it('reads anything but a list of analyses as an empty list, or leaves out what is not one', () => {
    vi.stubGlobal('localStorage', storageHolding('{not json'));
    expect(readRecent()).toEqual([]);
    vi.stubGlobal('localStorage', storageHolding('{"token":"T"}'));
    expect(readRecent()).toEqual([]);
    vi.stubGlobal('localStorage', storageHolding(JSON.stringify([entry(1), { token: 2 }, null])));
    expect(readRecent()).toEqual([entry(1)]);
  });

  it('reads storage that throws as an empty list', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
    expect(readRecent()).toEqual([]);
  });
});
