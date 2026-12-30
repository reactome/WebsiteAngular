// @vitest-environment node
import { MessageChannel } from 'node:worker_threads';
import { afterEach, describe, expect, it } from 'vitest';
import { analyse, type AnalysisResult } from './core/analysis.ts';
import { readData } from './core/data.ts';
import type { DataSource } from './core/source.ts';
import {
  AnalysisPool,
  POOL_SIZE,
  PoolUnavailable,
  QUEUE_LIMIT,
  poolWorkers,
  type PoolOptions,
} from './pool.ts';
import { fixtureSource } from './spec-support.ts';
import { answer } from './worker.ts';

/**
 * The worker pool (spec 040 T032): analyses run in worker threads, never on
 * the event loop, first come first served, with the answers the core gives; a
 * worker that dies is replaced, and a pool that cannot run analyses says so
 * and refuses them as a 503. No spec here runs more than 2 workers at once.
 */
const pools: AnalysisPool[] = [];
const pool = (options: PoolOptions, source: DataSource = fixtureSource()) => {
  const made = new AnalysisPool(source, 99, options);
  pools.push(made);
  return made;
};
afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.close()));
});

/** An analysis long enough to act on while it runs: 300,000 identifiers, none found. */
const LONG = { identifiers: Array.from({ length: 300_000 }, (_, i) => `X${i}`) };

/** Waits for `condition`, up to `ms`. */
async function until(condition: () => boolean, ms = 20_000) {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('waited too long');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** `promise`, or a failure after `ms`: a pool that hangs fails the spec rather than stalling it. */
const within = <T>(promise: Promise<T>, ms = 20_000) =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('it hung')), ms)),
  ]);

describe('the analysis pool', () => {
  it('runs 4 workers and queues 64 analyses unless told otherwise', () => {
    expect(POOL_SIZE).toBe(4);
    expect(QUEUE_LIMIT).toBe(64);
    expect(() => new AnalysisPool(fixtureSource(), 99, { size: 0 })).toThrow(RangeError);
  });

  it('answers each analysis as the core does, queued while its workers are busy', async () => {
    const source = fixtureSource();
    const workers = pool({ size: 2 }, source);
    await workers.ready;
    expect(workers.health).toEqual({ available: true, workers: 2, waiting: 0 });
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
  // AnalysisPool.analyse), where the timer never runs until it is over.
  it('keeps the event loop free during a long analysis', async () => {
    const workers = pool({ size: 1 });
    await workers.ready;
    let ticks = 0;
    const timer = setInterval(() => (ticks += 1), 5);
    const started = performance.now();
    const result = await workers.analyse(LONG);
    const took = performance.now() - started;
    clearInterval(timer);
    expect(result.notFound.length).toBe(LONG.identifiers.length);
    // The timer ran all along: at least a quarter of the ticks it could have had, and some.
    expect(ticks).toBeGreaterThanOrEqual(3);
    expect(ticks).toBeGreaterThanOrEqual(took / 5 / 4);
  });

  // Seen failing: the result posted without its transfer list (worker.ts).
  it('transfers a result’s arrays, leaving the worker’s detached', async () => {
    const result: AnalysisResult = analyse(readData(fixtureSource(), 99), {
      identifiers: ['P00001', '15377'],
    });
    const copy = structuredClone(result);
    const { port1, port2 } = new MessageChannel();
    const received = new Promise<unknown>((resolve) => port2.once('message', resolve));
    answer(port1, 7, result);
    for (const [name, array] of Object.entries(result))
      expect((array as ArrayBufferView).buffer.byteLength, name).toBe(0);
    expect(await received).toEqual({ kind: 'done', id: 7, result: copy });
    port1.close();
  });

  it('rejects an analysis that fails, and goes on to the next', async () => {
    const workers = pool({ size: 1 });
    await workers.ready;
    const failing = workers.analyse({ identifiers: ['P00001'], species: 7 });
    const next = workers.analyse({ identifiers: ['P00001'] });
    await expect(failing).rejects.toThrow('no species row 7');
    expect((await next).pathways.length).toBe(3);
  });

  // Seen failing: a dead worker not replaced (lost() starting none), where the next hangs.
  it('fails the task of a worker that dies, and runs the next on its replacement', async () => {
    const workers = pool({ size: 1 });
    await workers.ready;
    const [first] = poolWorkers(workers);
    const running = workers.analyse(LONG);
    await new Promise((resolve) => setTimeout(resolve, 30));
    await first?.terminate();
    await expect(running).rejects.toThrow('the analysis worker stopped');
    expect((await within(workers.analyse({ identifiers: ['P00001'] }))).pathways.length).toBe(3);
    expect(poolWorkers(workers)).toHaveLength(1);
    expect(poolWorkers(workers)[0]).not.toBe(first);
    expect(workers.health.available).toBe(true);
  });

  // Seen failing: the held task cleared and left unsettled (it hung).
  it('fails the task of a worker that answers another, and replaces the worker', async () => {
    const workers = pool({ size: 1 });
    await workers.ready;
    const [first] = poolWorkers(workers);
    const running = workers.analyse(LONG);
    first?.emit('message', { kind: 'failed', id: 999, message: 'not this one' });
    await expect(within(running)).rejects.toThrow('answered analysis 999');
    expect((await within(workers.analyse({ identifiers: ['P00001'] }))).pathways.length).toBe(3);
    expect(poolWorkers(workers)[0]).not.toBe(first);
  });

  // Seen failing: a replacement's failure only logged, where what waits hangs
  // and what comes after is queued for ever; and no retry, where one try is made.
  it('tries a replacement again, then refuses what waits and what comes as a 503', async () => {
    const source = fixtureSource();
    const workers = pool({ size: 1, retries: 2, retryDelay: 20 }, source);
    await workers.ready;
    // The worker it has holds its views; a new one finds the file refused.
    source.bytes[0] = 0;
    const [first] = poolWorkers(workers);
    await first?.terminate();
    const waiting = workers
      .analyse({ identifiers: ['P00001'] })
      .catch((failure: unknown) => failure);
    // Each try starts a worker: the first and two more.
    const tried = new Set<unknown>();
    await until(() => {
      for (const worker of poolWorkers(workers)) tried.add(worker);
      return !workers.health.available;
    });
    expect(tried.size).toBe(3);
    const refused = await within(waiting);
    expect(refused).toBeInstanceOf(PoolUnavailable);
    expect(refused).toMatchObject({ status: 503 });
    expect(workers.health).toMatchObject({ available: false, workers: 0, waiting: 0 });
    expect(workers.health.problem).toContain('(magic)');
    await expect(workers.analyse({ identifiers: [] })).rejects.toBeInstanceOf(PoolUnavailable);
  });

  // Seen failing: no bound, where the third waits.
  it('refuses an analysis past its queue’s bound as a 503', async () => {
    const workers = pool({ size: 1, queueLimit: 1 });
    await workers.ready;
    const running = workers.analyse(LONG);
    const waiting = workers.analyse({ identifiers: ['P00001'] });
    await expect(workers.analyse({ identifiers: [] })).rejects.toMatchObject({
      name: 'PoolUnavailable',
      status: 503,
    });
    expect((await running).notFound.length).toBe(LONG.identifiers.length);
    expect((await waiting).pathways.length).toBe(3);
  });

  it('is never ready on a data file the core refuses, and says so', async () => {
    const { bytes } = fixtureSource();
    const workers = pool({ size: 1 }, { bytes, sha256: '0'.repeat(64) });
    await expect(workers.ready).rejects.toThrow('(checksum)');
    expect(workers.health.available).toBe(false);
    expect(workers.health.problem).toContain('(checksum)');
    await expect(workers.analyse({ identifiers: [] })).rejects.toBeInstanceOf(PoolUnavailable);
  });

  it('fails what waits when it is closed, and takes nothing after', async () => {
    const workers = pool({ size: 1 });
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
