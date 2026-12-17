// @vitest-environment node
//
// The PSICQUIC answers' cache (spec 033 T013, research R3). Each case counts
// how often the maker -- the third-party fetches -- is asked, so "served from
// the cache" is measured, not assumed.
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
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

  it('keys on every accession, each apart: a set that differs at all is an answer of its own', async () => {
    const m = maker('x');
    await cachedAnswer(cacheKey('custom', 'https://example.org/', ['A', 'B']), m.make);
    // Another second accession, the first alone, one more: three answers more.
    await cachedAnswer(cacheKey('custom', 'https://example.org/', ['A', 'C']), m.make);
    await cachedAnswer(cacheKey('custom', 'https://example.org/', ['A']), m.make);
    await cachedAnswer(cacheKey('custom', 'https://example.org/', ['A', 'B', 'C']), m.make);
    // Two accessions are not one written as both together.
    await cachedAnswer(cacheKey('custom', 'https://example.org/', ['AB']), m.make);
    expect(m.calls()).toBe(5);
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

  it('keeps none over a tenth of the cap', async () => {
    process.env['PSICQUIC_CACHE_BYTES'] = '1000';
    // Random letters, which gzip cannot shrink below a tenth.
    const big = maker(
      'y'.repeat(5000).replace(/y/g, () => String.fromCharCode(65 + Math.floor(Math.random() * 26)))
    );
    await cachedAnswer(cacheKey('details', 'MINT', ['BIG']), big.make);
    expect(readdirSync(folder)).toEqual([]);
  });

  it('keeps the folder within its cap, the least recently used going first', async () => {
    const body = (i: number) => `answer ${String(i).padStart(2, '0')}`;
    // Room for ten answers, all the same size.
    process.env['PSICQUIC_CACHE_BYTES'] = String(gzipSync(body(0)).length * 10);
    const key = (i: number) => cacheKey('details', 'MINT', [`A${String(i)}`]);
    const now = Date.now();
    for (let i = 0; i < 10; i += 1) await cachedAnswer(key(i), maker(body(i)).make, now + i);
    // A0, the oldest made, is used again: A1 is now the least recently used.
    const again = maker('again');
    await cachedAnswer(key(0), again.make, now + 10);
    await cachedAnswer(key(10), maker(body(10)).make, now + 11);
    expect(readdirSync(folder)).toHaveLength(10);
    const asked = await Promise.all(
      [0, 1, 10].map(async (i) => {
        const m = maker('again');
        await cachedAnswer(key(i), m.make, now + 20);
        return m.calls();
      })
    );
    expect([again.calls(), ...asked]).toEqual([0, 0, 1, 0]);
  });
});

describe('the folder never fails a request', () => {
  it('makes the answer when the folder cannot be made', async () => {
    const file = path.join(folder, 'not-a-folder');
    writeFileSync(file, 'x');
    process.env['PSICQUIC_CACHE'] = path.join(file, 'cache');
    forgetIndex();
    const m = maker('made');
    expect(await cachedAnswer(KEY, m.make)).toBe('made');
    expect(await cachedAnswer(KEY, m.make)).toBe('made');
    expect(m.calls()).toBe(2);
  });

  it('removes a file cut short from the folder, which the cap would no longer count, and asks again', async () => {
    await cachedAnswer(KEY, maker('first').make);
    const name = `${createHash('sha256').update(KEY).digest('hex')}.gz`;
    writeFileSync(path.join(folder, name), 'not gzip');
    // An answer that is not kept, so nothing writes over the bad file.
    const partial = maker('partial', false);
    expect(await cachedAnswer(KEY, partial.make)).toBe('partial');
    expect(readdirSync(folder)).toEqual([]);
    const whole = maker('second');
    await cachedAnswer(KEY, whole.make);
    expect(await cachedAnswer(KEY, whole.make)).toBe('second');
    expect([partial.calls(), whole.calls()]).toEqual([1, 1]);
  });

  it('clears a writer’s file left over an hour, and leaves a newer one', async () => {
    const old = path.join(folder, 'a.1.tmp');
    const recent = path.join(folder, 'b.2.tmp');
    writeFileSync(old, 'x');
    writeFileSync(recent, 'x');
    const hourAgo = (Date.now() - 61 * 60 * 1000) / 1000;
    utimesSync(old, hourAgo, hourAgo);
    forgetIndex();
    await cachedAnswer(KEY, maker('x').make);
    expect(readdirSync(folder).filter((name) => name.endsWith('.tmp'))).toEqual(['b.2.tmp']);
  });
});
