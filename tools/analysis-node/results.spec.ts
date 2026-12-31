// @vitest-environment node
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { noTokenPath, tokenName as contentNodeTokenName } from '../content-node/analysis-token.ts';
import { recentToken } from '../analysis-gateway/replay/replay.ts';
import {
  ResultStore,
  TokenRefused,
  resultKey,
  shouldBeAlive,
  tokenFor,
  tokenName,
  tokenNameAt,
} from './results.ts';

/**
 * Stored results and their tokens (spec 040 T033): analysis-core's Tokenizer
 * format, the same input's token back, the folder's bound and the 7-day rule.
 */
const root = mkdtempSync(join(tmpdir(), 'analysis-results-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let folders = 0;
const folder = () => {
  const dir = join(root, String(folders++));
  mkdirSync(dir);
  return dir;
};

/** A clock the cases move by hand. */
function clock(start: Date) {
  let at = start.getTime();
  return { now: () => new Date(at), advance: (ms: number) => (at += ms) };
}

/** The bytes the folder's files take on disk. */
const onDisk = (dir: string) =>
  readdirSync(dir).reduce((sum, file) => sum + statSync(join(dir, file)).size, 0);

const refusal = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (caught) {
    if (caught instanceof TokenRefused) return caught.status;
    throw caught;
  }
  return 'read';
};

const KEY = resultKey('P04637\n', 48887, false);
const bytes = (n: number, fill = 1) => new Uint8Array(n).fill(fill);

describe('a token', () => {
  it("is Tokenizer.getToken's: yyyyMMddHHmmss_N in local time, Base64, URL-encoded", () => {
    // The corpus's token-old-not-held, a token Java's format makes for 1 Jan 2020, counter 1.
    expect(tokenFor(tokenNameAt(new Date(2020, 0, 1, 0, 0, 0), 1))).toBe(
      'MjAyMDAxMDEwMDAwMDBfMQ%3D%3D'
    );
    // The replay's own token for a day ago, made by the same rule.
    const now = new Date();
    const dayAgo = new Date(now.getTime() - 86_400_000);
    expect(tokenFor(tokenNameAt(dayAgo, 1))).toBe(recentToken(now.getTime()));
  });

  it("is read by content-node's analysis-token.ts as the name the store holds it under", async () => {
    const store = await ResultStore.open(
      folder(),
      1_000_000,
      () => new Date(2026, 11, 31, 9, 5, 7)
    );
    const token = await store.put(KEY, bytes(10));
    expect(token).toBe(tokenFor('20261231090507_1'));
    const read = contentNodeTokenName(token);
    expect(read.name).toBe('20261231090507_1');
    // One the AnalysisService is asked about, not answered without asking.
    expect(noTokenPath(read)).toBeNull();
    // As the site sends it, encoded again in a path.
    expect(contentNodeTokenName(encodeURIComponent(token)).name).toBe('20261231090507_1');
    expect(await store.read(encodeURIComponent(token))).toEqual(bytes(10));
  });

  it('is decoded as Tokenizer.getName decodes it, and one that cannot be is the 400', () => {
    expect(tokenName('MjAyMDAxMDEwMDAwMDBfMQ%3D%3D')).toBe('20200101000000_1');
    expect(tokenName('MjAyMDAxMDEwMDAwMDBfMQ%253D%253D')).toBe('20200101000000_1');
    expect(tokenName('MjAyMDAxMDEwMDAwMDBfMQ')).toBe('20200101000000_1');
    // The corpus's token-undecodable, `!!!!`; a broken escape.
    for (const bad of ['!!!!', 'MjAy%', 'MjAy%zz']) {
      expect(() => tokenName(bad)).toThrow(TokenRefused);
      try {
        tokenName(bad);
      } catch (caught) {
        expect(caught instanceof TokenRefused && caught.status).toBe(400);
      }
    }
  });
});

describe('the 7-day rule', () => {
  const now = new Date(2026, 11, 31, 12, 0, 0);

  it('holds a name dated at most 7 whole days ago alive, as Days.daysBetween counts', () => {
    expect(shouldBeAlive('20261224120000_1', now)).toBe(true);
    expect(shouldBeAlive('20261224120001_1', now)).toBe(true);
    expect(shouldBeAlive('20261223120001_1', now)).toBe(true);
    expect(shouldBeAlive('20261223120000_1', now)).toBe(false);
    // Tomorrow's: a negative count, within 7.
    expect(shouldBeAlive('20270101120000_1', now)).toBe(true);
    // Not a date before an underscore.
    expect(shouldBeAlive('20261230120000', now)).toBe(false);
    expect(shouldBeAlive('2026-12-30_1', now)).toBe(false);
  });

  it('counts days in local time, across a change of the clocks', () => {
    const zone = process.env['TZ'];
    process.env['TZ'] = 'Europe/London';
    try {
      // The clocks go forward on 29 Mar 2026: 8 local days back is 8 days less an hour.
      const after = new Date(2026, 2, 29, 12, 0, 0);
      expect(shouldBeAlive('20260321120000_1', after)).toBe(false);
      expect(shouldBeAlive('20260321120001_1', after)).toBe(true);
    } finally {
      if (zone === undefined) delete process.env['TZ'];
      else process.env['TZ'] = zone;
    }
  });

  it('answers a token not held 410 within 7 days, 404 after or never dated, 400 undecodable', async () => {
    const time = clock(now);
    const dir = folder();
    const store = await ResultStore.open(dir, 1_000_000, time.now);
    expect(await refusal(store.read(tokenFor('20261230000000_1')))).toBe(410);
    // The corpus's token-old-not-held and token-undecodable.
    expect(await refusal(store.read('MjAyMDAxMDEwMDAwMDBfMQ%3D%3D'))).toBe(404);
    expect(await refusal(store.read('%21%21%21%21'))).toBe(400);
    expect(await refusal(store.read(tokenFor('not a date')))).toBe(404);
    // One minted here and gone: 410 for its 7 days, then 404.
    const token = await store.put(KEY, bytes(10));
    rmSync(join(dir, readdirSync(dir)[0] as string));
    expect(await refusal(store.read(token))).toBe(410);
    time.advance(8 * 86_400_000);
    expect(await refusal(store.read(token))).toBe(404);
  });
});

describe('the same input again', () => {
  it('gets the earlier token back while its result is held', async () => {
    const store = await ResultStore.open(folder(), 1_000_000);
    const token = await store.put(KEY, bytes(10));
    expect(await store.find(resultKey('P04637\n', 48887, false))).toBe(token);
    expect(await store.put(KEY, bytes(10, 2))).toBe(token);
    expect(await store.read(token)).toEqual(bytes(10));
  });

  it('is the same text, projection target and interactors setting', async () => {
    const store = await ResultStore.open(folder(), 1_000_000);
    await store.put(KEY, bytes(10));
    expect(await store.find(resultKey('P04637\n', null, false))).toBeUndefined();
    // Projected to another species than human: another key (T051a).
    expect(await store.find(resultKey('P04637\n', 68323, false))).toBeUndefined();
    expect(await store.find(resultKey('P04637\n', 48887, true))).toBeUndefined();
    expect(await store.find(resultKey('P04637', 48887, false))).toBeUndefined();
    expect(
      new Set([KEY, resultKey('P04637\n', null, false), resultKey('P04637\n', 68323, false)]).size
    ).toBe(3);
  });

  it('written twice at once is written once', async () => {
    const dir = folder();
    const store = await ResultStore.open(dir, 1_000_000);
    const [a, b] = await Promise.all([store.put(KEY, bytes(10)), store.put(KEY, bytes(10))]);
    expect(a).toBe(b);
    expect(readdirSync(dir)).toHaveLength(1);
  });

  it('is found again, and read, after a restart', async () => {
    const dir = folder();
    const at = () => new Date(2026, 11, 31, 12, 0, 0);
    const first = await ResultStore.open(dir, 1_000_000, at);
    const token = await first.put(KEY, bytes(10));
    const again = await ResultStore.open(dir, 1_000_000, at);
    expect(await again.find(KEY)).toBe(token);
    expect(await again.read(token)).toEqual(bytes(10));
    // Within the same second, the counter starting again at 1 writes over nothing.
    const other = await again.put(resultKey('Q9Y6K9\n', null, false), bytes(5));
    expect(other).not.toBe(token);
    expect(await again.read(token)).toEqual(bytes(10));
  });

  it('is not found once its result is removed, and is then given a new token', async () => {
    const store = await ResultStore.open(folder(), 25);
    const token = await store.put(KEY, bytes(10));
    await store.put(resultKey('a', null, false), bytes(10));
    await store.put(resultKey('b', null, false), bytes(10));
    expect(await store.find(KEY)).toBeUndefined();
    const again = await store.put(KEY, bytes(10));
    expect(again).not.toBe(token);
  });
});

describe('the results folder', () => {
  it('stays within its bound, the least recently used removed first', async () => {
    const dir = folder();
    const time = clock(new Date(2026, 11, 31, 12, 0, 0));
    const store = await ResultStore.open(dir, 100, time.now);
    const tokens: string[] = [];
    for (let i = 0; i < 5; i++) {
      tokens.push(await store.put(resultKey(String(i), null, false), bytes(30, i)));
      time.advance(1000);
      expect(onDisk(dir)).toBeLessThanOrEqual(100);
      expect(store.size).toBe(onDisk(dir));
    }
    // 0 and 1 removed, the oldest; 2, 3 and 4 held.
    expect(await refusal(store.read(tokens[0] as string))).toBe(410);
    expect(await refusal(store.read(tokens[1] as string))).toBe(410);
    expect(await store.read(tokens[2] as string)).toEqual(bytes(30, 2));
    // 2 read just now, so 3 goes next.
    await store.put(resultKey('5', null, false), bytes(30, 5));
    expect(await store.read(tokens[2] as string)).toEqual(bytes(30, 2));
    expect(await refusal(store.read(tokens[3] as string))).toBe(410);
    expect(onDisk(dir)).toBeLessThanOrEqual(100);
  });

  it('keeps the result just written, even one larger than the bound', async () => {
    const dir = folder();
    const store = await ResultStore.open(dir, 20);
    const small = await store.put(resultKey('small', null, false), bytes(10));
    const large = await store.put(resultKey('large', null, false), bytes(30));
    expect(await store.read(large)).toEqual(bytes(30));
    expect(await refusal(store.read(small))).toBe(410);
  });

  it('keeps its use order across a restart, by the files’ times', async () => {
    const dir = folder();
    const time = clock(new Date(2026, 11, 31, 12, 0, 0));
    const first = await ResultStore.open(dir, 100, time.now);
    const a = await first.put(resultKey('a', null, false), bytes(30));
    time.advance(1000);
    const b = await first.put(resultKey('b', null, false), bytes(30));
    time.advance(1000);
    await first.read(a);
    const again = await ResultStore.open(dir, 100, time.now);
    time.advance(1000);
    await again.put(resultKey('c', null, false), bytes(30));
    await again.put(resultKey('d', null, false), bytes(30));
    expect(await refusal(again.read(b))).toBe(410);
    expect(await again.read(a)).toEqual(bytes(30));
  });

  it('removes what a write left aside, and leaves files it does not name alone', async () => {
    const dir = folder();
    writeFileSync(join(dir, `20261231120000_1.${'0'.repeat(32)}.tmp`), 'partial');
    writeFileSync(join(dir, 'README'), 'not a result');
    const store = await ResultStore.open(dir, 100);
    expect(readdirSync(dir)).toEqual(['README']);
    expect(store.size).toBe(0);
  });
});
