// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { loadData } from './data-state.ts';
import { AnalysisPool, PoolUnavailable } from './pool.ts';
import { health } from './server.ts';
import { fixtureSource } from './spec-support.ts';

/**
 * What the pool (spec 040 T032) and the service's readiness say when a worker
 * cannot start for a reason of the host, such as its module not found, whose
 * message names a path of the host (T033b-2a, the periodic review of 31 Dec
 * 2026, c): Node's code alone, in `/health` and in the 503 a caller gets; the
 * whole failure in the log. A worker thread cannot be made to fail so, so
 * `Worker` is a stand-in here, told by each case how its workers start.
 */
const PATH = '/no/such/folder/of/the/host/worker.ts';
const notFound = () =>
  Object.assign(new Error(`Cannot find module '${PATH}'`), { code: 'ERR_MODULE_NOT_FOUND' });

const workers = vi.hoisted(() => ({
  /** How each new worker starts: ready, or failing with this error. */
  start: [] as ('ready' | Error)[],
  made: [] as { emit: (event: string, ...args: unknown[]) => boolean }[],
}));

vi.mock('node:worker_threads', async () => {
  const { EventEmitter } = await import('node:events');
  class Worker extends EventEmitter {
    constructor() {
      super();
      workers.made.push(this);
      const how = workers.start.shift() ?? notFound();
      setImmediate(() => {
        if (how === 'ready') this.emit('message', { kind: 'ready' });
        else {
          this.emit('error', how);
          this.emit('exit', 1);
        }
      });
    }
    postMessage() {}
    terminate() {
      setImmediate(() => this.emit('exit', 1));
      return Promise.resolve(0);
    }
  }
  return { Worker, isMainThread: true, parentPort: null, workerData: undefined };
});

const FIXTURE = join(__dirname, '../../deploy/analysis-export/src/test/resources/fixture.flat');
const scratch = mkdtempSync(join(tmpdir(), 'analysis-node-pool-start-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => {
  workers.start.length = 0;
  workers.made.length = 0;
  vi.restoreAllMocks();
});

const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (e: unknown) => e
  );

describe('a worker that cannot start for a reason of the host', () => {
  it('fails `ready`, and the pool says its code alone', async () => {
    const pool = new AnalysisPool(fixtureSource(), 99, { size: 1 });
    expect(await refusal(pool.ready)).toMatchObject({ code: 'ERR_MODULE_NOT_FOUND' });
    expect(pool.health.problem).toBe('the analysis workers could not start (ERR_MODULE_NOT_FOUND)');
    const refused = await refusal(pool.analyse({ identifiers: ['P00001'] }));
    expect(refused).toBeInstanceOf(PoolUnavailable);
    expect(String(refused)).not.toContain(PATH);
    await pool.close();
  });

  it('as a replacement, leaves the pool unavailable, saying its code alone', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    workers.start.push('ready');
    const pool = new AnalysisPool(fixtureSource(), 99, { size: 1, retries: 0 });
    await pool.ready;
    workers.made[0]?.emit('exit', 1);
    await vi.waitFor(() => expect(pool.health.available).toBe(false));
    expect(pool.health.problem).toBe('no analysis worker could be started (ERR_MODULE_NOT_FOUND)');
    const refused = await refusal(pool.analyse({ identifiers: ['P00001'] }));
    expect(refused).toBeInstanceOf(PoolUnavailable);
    expect(String(refused)).not.toContain(PATH);
    // The whole failure, its path with it, goes to the log alone.
    expect(logged.mock.calls.flat().join(' ')).toContain(PATH);
    await pool.close();
  });

  it('leaves the service not ready, naming no path of the host in /health', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const folder = mkdtempSync(join(scratch, 'results-'));
    const state = await loadData(FIXTURE, 99, undefined, {
      folder,
      bound: 1_000_000,
      pool: { size: 1 },
    });
    expect(state).toMatchObject({
      kind: 'not-ready',
      problem: 'pool',
      message: 'the analysis workers could not start (ERR_MODULE_NOT_FOUND)',
    });
    expect(JSON.stringify(health(state))).not.toContain(PATH);
    expect(logged.mock.calls.flat().join(' ')).toContain(PATH);
  });
});
