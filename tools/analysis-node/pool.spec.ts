// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { analyse } from './core/analysis.ts';
import { readData } from './core/data.ts';
import { AnalysisPool, POOL_SIZE } from './pool.ts';
import { fixtureSource } from './spec-support.ts';

/**
 * The worker pool (spec 040 T032): analyses run in worker threads, never on
 * the event loop, first come first served, with the answers the core gives.
 * No spec here starts more than 4 workers.
 */
const pools: AnalysisPool[] = [];
const pool = (size: number, source = fixtureSource()) => {
  const made = new AnalysisPool(source, 99, size);
  pools.push(made);
  return made;
};
afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.close()));
});

describe('the analysis pool', () => {
  it('runs 4 workers unless told otherwise', () => {
    expect(POOL_SIZE).toBe(4);
    expect(() => new AnalysisPool(fixtureSource(), 99, 0)).toThrow(RangeError);
  });

  it('answers each analysis as the core does, queued while its workers are busy', async () => {
    const source = fixtureSource();
    const workers = pool(2, source);
    await workers.ready;
    const requests = [
      { identifiers: ['P00001', '15377', 'NOPE', 'gene1'] },
      { identifiers: ['Q00005'], species: 0 },
      { identifiers: ['15377'] },
      { identifiers: [] },
      { identifiers: ['P00002', 'P00004'] },
      { identifiers: ['GENE1'], species: 1 },
    ];
    const answers = requests.map((request) => workers.analyse(request));
    expect(workers.waiting).toBe(requests.length - 2);
    const data = readData(source, 99);
    expect(await Promise.all(answers)).toEqual(requests.map((request) => analyse(data, request)));
    expect(workers.waiting).toBe(0);
  });

  // Seen failing: the analysis run on the main thread (analyse called in
  // AnalysisPool.analyse), where the timer waits the whole analysis.
  it('keeps the event loop free during a long analysis', async () => {
    const workers = pool(1);
    await workers.ready;
    const identifiers = Array.from({ length: 300_000 }, (_, i) => `X${i}`);
    let last = performance.now();
    let longest = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
    }, 5);
    const started = performance.now();
    const result = await workers.analyse({ identifiers });
    const finished = performance.now();
    clearInterval(timer);
    // The wait since the timer last ran counts too: held from the start, it never ran at all.
    longest = Math.max(longest, finished - last);
    const took = finished - started;
    expect(result.notFound.length).toBe(identifiers.length);
    // Long enough to tell: the timer ran all along, never held for a third of it.
    expect(took).toBeGreaterThan(150);
    expect(longest).toBeLessThan(took / 3);
  });

  it('rejects an analysis that fails, and goes on to the next', async () => {
    const workers = pool(1);
    await workers.ready;
    const failing = workers.analyse({ identifiers: ['P00001'], species: 7 });
    const next = workers.analyse({ identifiers: ['P00001'] });
    await expect(failing).rejects.toThrow('no species row 7');
    expect((await next).pathways.length).toBe(3);
  });

  it('is never ready on a data file the core refuses', async () => {
    const { bytes } = fixtureSource();
    const workers = pool(1, { bytes, sha256: '0'.repeat(64) });
    await expect(workers.ready).rejects.toThrow('(checksum)');
  });

  it('fails what waits when it is closed, and takes nothing after', async () => {
    const workers = pool(1);
    await workers.ready;
    const failed = [
      expect(workers.analyse({ identifiers: ['P00001'] })).rejects.toThrow('closed'),
      expect(workers.analyse({ identifiers: ['15377'] })).rejects.toThrow('closed'),
    ];
    expect(workers.waiting).toBe(1);
    await workers.close();
    await Promise.all(failed);
    await expect(workers.analyse({ identifiers: [] })).rejects.toThrow('closed');
  });
});
