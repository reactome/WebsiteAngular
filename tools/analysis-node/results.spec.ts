// @vitest-environment node
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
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

/** The folder's results, its own files (the counter's) apart. */
const results = (dir: string) => readdirSync(dir).filter((file) => file.endsWith('.res'));

/** The bytes the folder's results take on disk. */
const onDisk = (dir: string) =>
  results(dir).reduce((sum, file) => sum + statSync(join(dir, file)).size, 0);

/** A result kept, its token alone. */
const put = async (store: ResultStore, key: string, data: Uint8Array) =>
  (await store.put(key, data)).token;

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
    // A token Java minted, recorded from today's Java (tools/analysis-types/recorded/expression.json):
    // a counter above 9, so one padding character.
    expect(tokenFor(tokenNameAt(new Date(2026, 9, 19, 19, 52, 57), 33))).toBe(
      'MjAyNjEwMTkxOTUyNTdfMzM%3D'
    );
    expect(tokenName('MjAyNjEwMTkxOTUyNTdfMzM%3D')).toBe('20261019195257_33');
    // The corpus's token-old-not-held, made by hand in Java's format for 1 Jan 2020, counter 1.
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
    const token = await put(store, KEY, bytes(10));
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
      // The zone took: in UTC both rules agree, and the case would prove nothing.
      expect(after.getTimezoneOffset()).toBe(-60);
      expect(new Date(2026, 2, 21, 12, 0, 0).getTimezoneOffset()).toBe(0);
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
    const token = await put(store, KEY, bytes(10));
    rmSync(join(dir, readdirSync(dir)[0] as string));
    expect(await refusal(store.read(token))).toBe(410);
    time.advance(8 * 86_400_000);
    expect(await refusal(store.read(token))).toBe(404);
  });
});

describe('the same input again', () => {
  it('gets the earlier token back while its result is held', async () => {
    const store = await ResultStore.open(folder(), 1_000_000);
    const first = await store.put(KEY, bytes(10));
    expect(first.wrote).toBe(true);
    expect(await store.find(resultKey('P04637\n', 48887, false))).toBe(first.token);
    expect(await store.put(KEY, bytes(10, 2))).toEqual({ token: first.token, wrote: false });
    expect(await store.read(first.token)).toEqual(bytes(10));
  });

  it('is the same text, projection target and interactors setting', async () => {
    const store = await ResultStore.open(folder(), 1_000_000);
    await put(store, KEY, bytes(10));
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
    expect(b).toEqual({ token: a.token, wrote: false });
    expect(a.wrote).toBe(true);
    expect(results(dir)).toHaveLength(1);
  });

  it('is found again, and read, after a restart', async () => {
    const dir = folder();
    const at = () => new Date(2026, 11, 31, 12, 0, 0);
    const first = await ResultStore.open(dir, 1_000_000, at);
    const token = await put(first, KEY, bytes(10));
    const again = await ResultStore.open(dir, 1_000_000, at);
    expect(await again.find(KEY)).toBe(token);
    expect(await again.read(token)).toEqual(bytes(10));
    // Within the same second, a restarted store writes over nothing.
    const other = await put(again, resultKey('Q9Y6K9\n', null, false), bytes(5));
    expect(other).not.toBe(token);
    expect(await again.read(token)).toEqual(bytes(10));
  });

  it('is not found once its result is removed, and is then given a new token', async () => {
    const store = await ResultStore.open(folder(), 25);
    const token = await put(store, KEY, bytes(10));
    await put(store, resultKey('a', null, false), bytes(10));
    await put(store, resultKey('b', null, false), bytes(10));
    expect(await store.find(KEY)).toBeUndefined();
    const again = await put(store, KEY, bytes(10));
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
      tokens.push(await put(store, resultKey(String(i), null, false), bytes(30, i)));
      time.advance(1000);
      expect(onDisk(dir)).toBeLessThanOrEqual(100);
      expect(store.size).toBe(onDisk(dir));
    }
    // 0 and 1 removed, the oldest; 2, 3 and 4 held.
    expect(await refusal(store.read(tokens[0] as string))).toBe(410);
    expect(await refusal(store.read(tokens[1] as string))).toBe(410);
    expect(await store.read(tokens[2] as string)).toEqual(bytes(30, 2));
    // 2 read just now, so 3 goes next.
    await put(store, resultKey('5', null, false), bytes(30, 5));
    expect(await store.read(tokens[2] as string)).toEqual(bytes(30, 2));
    expect(await refusal(store.read(tokens[3] as string))).toBe(410);
    expect(onDisk(dir)).toBeLessThanOrEqual(100);
  });

  it('keeps the result just written, even one larger than the bound', async () => {
    const dir = folder();
    const store = await ResultStore.open(dir, 20);
    const small = await put(store, resultKey('small', null, false), bytes(10));
    const large = await put(store, resultKey('large', null, false), bytes(30));
    // Past the put, too: the clean-up put off until puts have answered (the
    // periodic review of 31 Dec 2026, c: it removed this one, a race the
    // pre-push run lost under load).
    await store.settled();
    expect(await store.read(large)).toEqual(bytes(30));
    expect(await refusal(store.read(small))).toBe(410);
    expect(onDisk(dir)).toBe(30);
  });

  it('keeps its use order across a restart, by the files’ times', async () => {
    const dir = folder();
    const time = clock(new Date(2026, 11, 31, 12, 0, 0));
    const first = await ResultStore.open(dir, 100, time.now);
    const a = await put(first, resultKey('a', null, false), bytes(30));
    time.advance(1000);
    const b = await put(first, resultKey('b', null, false), bytes(30));
    time.advance(1000);
    await first.read(a);
    const again = await ResultStore.open(dir, 100, time.now);
    time.advance(1000);
    await put(again, resultKey('c', null, false), bytes(30));
    await put(again, resultKey('d', null, false), bytes(30));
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

  it('holds each result when its put answers, however many are written at once', async () => {
    const store = await ResultStore.open(folder(), 100);
    await put(store, resultKey('held', null, false), bytes(60));
    const keys = [1, 2, 3, 4].map((i) => resultKey(String(i), null, false));
    // Each put's result looked up as soon as it answers, before anything else runs.
    const found = await Promise.all(
      keys.map(async (key, i) => {
        const token = await put(store, key, bytes(60, i + 1));
        return [token, await store.find(key)];
      })
    );
    for (const [token, again] of found) expect(again).toBe(token);
  });

  it('holds a folder exactly at its bound', async () => {
    const store = await ResultStore.open(folder(), 60);
    const a = await put(store, resultKey('a', null, false), bytes(30));
    await put(store, resultKey('b', null, false), bytes(30));
    expect(await store.read(a)).toEqual(bytes(30));
  });

  it('counts a result found again as used', async () => {
    const time = clock(new Date(2026, 11, 31, 12, 0, 0));
    const store = await ResultStore.open(folder(), 60, time.now);
    const a = await put(store, resultKey('a', null, false), bytes(30));
    time.advance(1000);
    const b = await put(store, resultKey('b', null, false), bytes(30));
    time.advance(1000);
    expect(await store.find(resultKey('a', null, false))).toBe(a);
    await put(store, resultKey('c', null, false), bytes(30));
    expect(await refusal(store.read(b))).toBe(410);
    expect(await store.read(a)).toEqual(bytes(30));
  });

  it('forgets a result whose file was removed by hand, and frees its room', async () => {
    const dir = folder();
    const store = await ResultStore.open(dir, 100);
    const token = await put(store, KEY, bytes(30));
    rmSync(join(dir, results(dir)[0] as string));
    expect(await refusal(store.read(token))).toBe(410);
    expect(store.size).toBe(0);
    expect(await store.find(KEY)).toBeUndefined();
  });

  it('opens past what is not a result: a folder or a link under a result’s name, a stray .tmp folder', async () => {
    const dir = folder();
    const key = '1'.repeat(32);
    mkdirSync(join(dir, `20261231120000_1.${key}.res`));
    mkdirSync(join(dir, `20261231120000_2.${key}.tmp`));
    const outside = join(folder(), 'outside');
    writeFileSync(outside, 'not the store’s');
    symlinkSync(outside, join(dir, `20261231120000_3.${'2'.repeat(32)}.res`));
    const store = await ResultStore.open(dir, 100);
    expect(store.size).toBe(0);
    expect(await store.find('2'.repeat(32))).toBeUndefined();
    expect(await refusal(store.read(tokenFor('20261231120000_3')))).not.toBe('read');
  });

  it('takes the later of two files for one key, and counts it alone', async () => {
    const dir = folder();
    const key = '3'.repeat(32);
    writeFileSync(join(dir, `20261231120000_1.${key}.res`), bytes(10));
    utimesSync(join(dir, `20261231120000_1.${key}.res`), 1000, 1000);
    writeFileSync(join(dir, `20261231120000_2.${key}.res`), bytes(20));
    utimesSync(join(dir, `20261231120000_2.${key}.res`), 2000, 2000);
    const store = await ResultStore.open(dir, 100);
    expect(await store.find(key)).toBe(tokenFor('20261231120000_2'));
    expect(store.size).toBe(20);
    // The earlier file removed, not left on disk uncounted.
    expect(results(dir)).toEqual([`20261231120000_2.${key}.res`]);
  });

  it('applies its bound when opened', async () => {
    const dir = folder();
    const time = clock(new Date(2026, 11, 31, 12, 0, 0));
    const before = await ResultStore.open(dir, 100, time.now);
    const a = await put(before, resultKey('a', null, false), bytes(40));
    time.advance(1000);
    const b = await put(before, resultKey('b', null, false), bytes(40));
    const lowered = await ResultStore.open(dir, 50, time.now);
    expect(lowered.size).toBe(40);
    expect(onDisk(dir)).toBe(40);
    expect(await refusal(lowered.read(a))).toBe(410);
    expect(await lowered.read(b)).toEqual(bytes(40));
  });

  it('never mints a name again, after a restart in the same second or the clock set back', async () => {
    const dir = folder();
    let at = new Date(2026, 11, 31, 12, 0, 0);
    const first = await ResultStore.open(dir, 10, () => at);
    const minted = [await put(first, resultKey('a', null, false), bytes(10))];
    minted.push(await put(first, resultKey('b', null, false), bytes(10)));
    // a removed to make room for b, and b then by hand: no result left to count from.
    for (const file of results(dir)) rmSync(join(dir, file));
    const again = await ResultStore.open(dir, 10, () => at);
    minted.push(await put(again, resultKey('c', null, false), bytes(10)));
    at = new Date(2026, 11, 31, 11, 59, 59);
    const back = await ResultStore.open(dir, 10, () => at);
    minted.push(await put(back, resultKey('d', null, false), bytes(10)));
    at = new Date(2026, 11, 31, 12, 0, 0);
    minted.push(await put(back, resultKey('e', null, false), bytes(10)));
    expect(new Set(minted).size).toBe(minted.length);
  });

  it('falls back to its bound once writes at once have answered', async () => {
    const dir = folder();
    const store = await ResultStore.open(dir, 100);
    await Promise.all(
      Array.from({ length: 50 }, (_, i) => put(store, resultKey(String(i), null, false), bytes(30)))
    );
    await store.settled();
    expect(onDisk(dir)).toBeLessThanOrEqual(100);
    expect(store.size).toBe(onDisk(dir));
  });
});

describe('a result discarded (T033b)', () => {
  it('is no longer held: its file removed, its room freed, its key free for a new token', async () => {
    const dir = folder();
    const store = await ResultStore.open(dir, 1_000_000);
    const token = await put(store, KEY, bytes(10));
    await store.discard(token);
    expect(results(dir)).toEqual([]);
    expect(store.size).toBe(0);
    expect(await store.find(KEY)).toBeUndefined();
    expect(await put(store, KEY, bytes(10))).not.toBe(token);
    // A token not held is left as it is.
    await store.discard(token);
    expect(results(dir)).toHaveLength(1);
  });
});

describe('the counter', () => {
  /** The counter a token's name carries. */
  const counterIn = (token: string) => Number(tokenName(token).split('_')[1]);
  /** The first counter not yet reserved, as the folder's counter file holds it. */
  const reserved = (dir: string) => Number(readFileSync(join(dir, 'counter'), 'utf8'));
  const at = () => new Date(2026, 11, 31, 12, 0, 0);

  it('is reserved on disk before a counter is minted, across blocks, puts at once among them', async () => {
    const dir = folder();
    const store = await ResultStore.open(dir, 1_000_000, at, { block: 2 });
    const first = await put(store, resultKey('first', null, false), bytes(1));
    expect(reserved(dir)).toBeGreaterThan(counterIn(first));
    const tokens = await Promise.all(
      Array.from({ length: 7 }, (_, i) => put(store, resultKey(String(i), null, false), bytes(1)))
    );
    const counters = [first, ...tokens].map(counterIn);
    expect(new Set(counters).size).toBe(8);
    expect(Math.max(...counters)).toBeLessThan(reserved(dir));
  });

  it('starts past the highest on disk when the counter file is gone', async () => {
    const dir = folder();
    const before = await ResultStore.open(dir, 1_000_000, at);
    const a = await put(before, resultKey('a', null, false), bytes(1));
    rmSync(join(dir, 'counter'));
    const after = await ResultStore.open(dir, 1_000_000, at);
    const b = await put(after, resultKey('b', null, false), bytes(1));
    expect(b).not.toBe(a);
    expect(await after.read(a)).toEqual(bytes(1));
  });

  it('hands out nothing from a block whose reservation was not written', async () => {
    const dir = folder();
    const store = await ResultStore.open(dir, 1_000_000, at);
    // The reservation's file aside cannot be written: a folder is in its way.
    mkdirSync(join(dir, 'counter.tmp'));
    await expect(put(store, resultKey('a', null, false), bytes(1))).rejects.toThrow();
    rmSync(join(dir, 'counter.tmp'), { recursive: true });
    const b = await put(store, resultKey('b', null, false), bytes(1));
    expect(reserved(dir)).toBeGreaterThan(counterIn(b));
  });

  it('passes over a file whose counter is not a safe integer', async () => {
    for (const counter of ['9007199254740993', '99999999999999999999']) {
      const dir = folder();
      writeFileSync(join(dir, `20261231120000_${counter}.${'4'.repeat(32)}.res`), bytes(1));
      const store = await ResultStore.open(dir, 1_000_000, at);
      expect(store.size).toBe(0);
      const tokens = await Promise.all(
        ['a', 'b', 'c'].map((key) => put(store, resultKey(key, null, false), bytes(1)))
      );
      expect(new Set(tokens).size).toBe(3);
    }
  });

  it('refuses to mint past the largest safe integer', async () => {
    const dir = folder();
    writeFileSync(join(dir, 'counter'), String(Number.MAX_SAFE_INTEGER - 1));
    const store = await ResultStore.open(dir, 1_000_000, at);
    await expect(put(store, resultKey('a', null, false), bytes(1))).rejects.toThrow(/counter/);
  });

  it('refuses to open on a counter file it cannot read, or one that is not a counter', async () => {
    for (const content of ['abc', '12abc', '1e30', '9007199254740993']) {
      const dir = folder();
      writeFileSync(join(dir, 'counter'), content);
      await expect(ResultStore.open(dir, 100, at)).rejects.toThrow(/counter/);
    }
    const dir = folder();
    mkdirSync(join(dir, 'counter'));
    await expect(ResultStore.open(dir, 100, at)).rejects.toThrow(/counter/);
    // One it may not read (root reads it whatever its mode).
    if (process.getuid?.() !== 0) {
      const closed = folder();
      writeFileSync(join(closed, 'counter'), '5000');
      chmodSync(join(closed, 'counter'), 0);
      await expect(ResultStore.open(closed, 100, at)).rejects.toThrow(/EACCES|permission/);
    }
    // A link is read through.
    const linked = folder();
    writeFileSync(join(linked, 'elsewhere'), '5000');
    symlinkSync(join(linked, 'elsewhere'), join(linked, 'counter'));
    const store = await ResultStore.open(linked, 100, at);
    expect(counterIn(await put(store, resultKey('a', null, false), bytes(1)))).toBe(5000);
  });
});
