// @vitest-environment node
//
// The PSICQUIC answers' cache (spec 033 T013, research R3). Each case counts
// how often the maker -- the third-party fetches -- is asked, so "served from
// the cache" is measured, not assumed.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cacheKey, cachedAnswer, forgetIndex, type Made } from './psicquic-cache.ts';

let folder = '';
beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'psicquic-cache-'));
  process.env['PSICQUIC_CACHE'] = folder;
  forgetIndex();
});
afterEach(() => {
  for (const name of ['PSICQUIC_CACHE', 'PSICQUIC_CACHE_SECONDS', 'PSICQUIC_CACHE_BYTES'])
    delete process.env[name];
  rmSync(folder, { recursive: true, force: true });
  forgetIndex();
});

/** A maker that counts its calls and answers with the given bytes. */
function maker(body: string, complete = true) {
  let calls = 0;
  return {
    calls: () => calls,
    make: async (): Promise<Made> => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { body, complete };
    },
  };
}

const KEY = cacheKey('details', 'MINT', ['Q14204', 'P04637']);

describe('cachedAnswer', () => {
  it('makes an answer once, and gives the same bytes to the next request', async () => {
    const m = maker('{"resource":"MINT"}');
    expect(await cachedAnswer(KEY, m.make)).toBe('{"resource":"MINT"}');
    expect(await cachedAnswer(KEY, m.make)).toBe('{"resource":"MINT"}');
    expect(m.calls()).toBe(1);
  });

  it('keys on the resource as given and on the accessions’ order, which change Java’s bytes', async () => {
    const m = maker('x');
    await cachedAnswer(cacheKey('details', 'MINT', ['A', 'B']), m.make);
    await cachedAnswer(cacheKey('details', 'mint', ['A', 'B']), m.make);
    await cachedAnswer(cacheKey('details', 'MINT', ['B', 'A']), m.make);
    await cachedAnswer(cacheKey('summary', 'MINT', ['A', 'B']), m.make);
    expect(m.calls()).toBe(4);
  });

  it('does not keep an answer from which an accession was left out', async () => {
    const m = maker('partial', false);
    await cachedAnswer(KEY, m.make);
    await cachedAnswer(KEY, m.make);
    expect(m.calls()).toBe(2);
  });

  it('shares one making among requests in flight, and its failure, which it does not keep', async () => {
    let calls = 0;
    const failing = async (): Promise<Made> => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      throw new Error('PSICQUIC resource is not responding');
    };
    const results = await Promise.allSettled([
      cachedAnswer(KEY, failing),
      cachedAnswer(KEY, failing),
    ]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(calls).toBe(1);
    await cachedAnswer(KEY, failing).catch(() => undefined);
    expect(calls).toBe(2);
  });

  it('shares in flight with no folder set, and keeps nothing', async () => {
    delete process.env['PSICQUIC_CACHE'];
    const m = maker('x');
    await Promise.all([cachedAnswer(KEY, m.make), cachedAnswer(KEY, m.make)]);
    expect(m.calls()).toBe(1);
    await cachedAnswer(KEY, m.make);
    expect(m.calls()).toBe(2);
  });

  it('asks again once the answer is a day old', async () => {
    const m = maker('x');
    const now = Date.now();
    await cachedAnswer(KEY, m.make, now);
    await cachedAnswer(KEY, m.make, now + 86_399_000);
    expect(m.calls()).toBe(1);
    await cachedAnswer(KEY, m.make, now + 86_400_000);
    expect(m.calls()).toBe(2);
  });

  it('finds what is on disk after a restart', async () => {
    const m = maker('kept');
    await cachedAnswer(KEY, m.make);
    forgetIndex();
    expect(await cachedAnswer(KEY, m.make)).toBe('kept');
    expect(m.calls()).toBe(1);
  });

  it('keeps the folder within its cap, the least recently used going first, and keeps none over a tenth', async () => {
    process.env['PSICQUIC_CACHE_BYTES'] = '1000';
    const big = maker(
      'y'.repeat(5000).replace(/y/g, () => String.fromCharCode(65 + Math.floor(Math.random() * 26)))
    );
    await cachedAnswer(cacheKey('details', 'MINT', ['BIG']), big.make);
    expect(readdirSync(folder)).toEqual([]);
    const now = Date.now();
    for (let i = 0; i < 40; i += 1)
      await cachedAnswer(
        cacheKey('details', 'MINT', [`A${String(i)}`]),
        maker(`answer ${String(i)}`).make,
        now + i
      );
    const files = readdirSync(folder);
    expect(files.length).toBeGreaterThan(0);
    expect(files.length).toBeLessThan(40);
    // The newest is kept, the oldest is gone.
    const newest = maker('again');
    await cachedAnswer(cacheKey('details', 'MINT', ['A39']), newest.make, now + 40);
    expect(newest.calls()).toBe(0);
    const oldest = maker('again');
    await cachedAnswer(cacheKey('details', 'MINT', ['A0']), oldest.make, now + 41);
    expect(oldest.calls()).toBe(1);
  });
});
