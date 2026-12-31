/**
 * The analyses' worker pool (spec 040 T032, research R6): a fixed number of
 * worker threads (worker.ts), 4 by default, the gateway's `ANALYSIS_LIMIT`,
 * each holding views on the one SharedArrayBuffer the data file was read into,
 * and a bounded queue. An analysis never runs on the event loop: it waits in
 * the queue, first in first out, until a worker is free, and its answer comes
 * back with its typed arrays transferred.
 *
 * - A worker that fails its task (the analysis threw) answers that task's
 *   promise with the error and takes the next.
 * - A worker that dies (its thread exits) fails the task it held and is
 *   replaced. A replacement that fails to start is tried again after a
 *   backoff, a bounded number of times; when none can start and no worker is
 *   left, the pool is unavailable: what waits, and what comes after, is
 *   refused with a `PoolUnavailable` (a 503 to the caller), and `health` says
 *   why.
 * - Past its queue's bound, an analysis is refused with a `PoolUnavailable`.
 * - A worker that answers a task it was not given fails the task it holds and
 *   is replaced, as its state is not known.
 * - At the start, a worker that refuses the data file fails `ready`.
 *
 * What `health` and a `PoolUnavailable` say of a worker's failure is its code
 * alone (`codeOf`), as data-state.ts says of the data file: a failure's message
 * can name a path of the host (a module not found), so it goes to the log.
 */
import { Worker } from 'node:worker_threads';
import type { AnalysisRequest, AnalysisResult } from './core/analysis.ts';
import type { DataSource } from './core/source.ts';
import type { WorkerMessage, WorkerSetup, WorkerTask } from './worker.ts';

/** The workers a pool runs unless told otherwise: the gateway's limit of analyses at once. */
export const POOL_SIZE = 4;
/**
 * The analyses that may wait for a worker unless told otherwise: the gateway
 * holds its own queue in front (ANALYSIS_LIMIT at once), so this bound is only
 * reached when the gateway is not in front, or misconfigured.
 */
export const QUEUE_LIMIT = 64;

/** How a pool is run; every field has a default. */
export interface PoolOptions {
  /** Worker threads. */
  readonly size?: number;
  /** Analyses that may wait for a worker; past it, refused. */
  readonly queueLimit?: number;
  /** Tries after a replacement fails to start, each after twice the delay before. */
  readonly retries?: number;
  /** The first delay before a replacement is tried again, in milliseconds. */
  readonly retryDelay?: number;
}

/**
 * Node's code for a failure (`ENOENT`, `ERR_MODULE_NOT_FOUND`), or the core's
 * refusal a worker gave (`magic`), in brackets; never its message, which can
 * name a path. Empty when it has neither.
 */
export const codeOf = (failure: unknown) =>
  failure instanceof Error && 'code' in failure && typeof failure.code === 'string'
    ? ` (${failure.code})`
    : '';

/** An analysis refused because the pool cannot take it now: the service's 503. */
export class PoolUnavailable extends Error {
  readonly status = 503;
  constructor(message: string) {
    super(message);
    this.name = 'PoolUnavailable';
  }
}

/** What the pool can say of itself, for `/health`. */
export interface PoolHealth {
  readonly available: boolean;
  /** Workers that hold the data file. */
  readonly workers: number;
  readonly waiting: number;
  /** Why it is unavailable, when it is. */
  readonly problem?: string;
}

/** An analysis waiting for, or held by, a worker. */
interface Task {
  readonly id: number;
  readonly request: AnalysisRequest;
  readonly resolve: (result: AnalysisResult) => void;
  readonly reject: (failure: Error) => void;
}

/** A worker, whether it holds the data file yet, and the task it holds, if any. */
interface Slot {
  readonly worker: Worker;
  started: boolean;
  task: Task | undefined;
}

/** Each pool's workers, for the specs alone (pool.spec.ts), which stop one to see it replaced. */
const threads = new WeakMap<AnalysisPool, Slot[]>();

/** A pool's worker threads, as they are now. Named only in specs (boundaries.spec.ts). */
export const poolWorkers = (pool: AnalysisPool): Worker[] =>
  (threads.get(pool) ?? []).map((slot) => slot.worker);

export class AnalysisPool {
  /** Resolved when every worker holds the data file; rejected if one refuses it. */
  readonly ready: Promise<void>;
  private readonly setup: WorkerSetup;
  private readonly slots: Slot[] = [];
  private readonly queue: Task[] = [];
  private readonly queueLimit: number;
  private readonly retries: number;
  private readonly retryDelay: number;
  /** Replacements being started or waiting to be tried again. */
  private restarting = 0;
  private problem: string | undefined;
  private nextId = 0;
  private closed = false;

  constructor(source: DataSource, release: number, options: PoolOptions = {}) {
    const { size = POOL_SIZE, queueLimit = QUEUE_LIMIT, retries = 5, retryDelay = 200 } = options;
    if (!Number.isInteger(size) || size < 1) throw new RangeError(`a pool of ${size} workers`);
    if (!Number.isInteger(queueLimit) || queueLimit < 0)
      throw new RangeError(`a queue of ${queueLimit}`);
    this.setup = { source, release };
    this.queueLimit = queueLimit;
    this.retries = retries;
    this.retryDelay = retryDelay;
    threads.set(this, this.slots);
    this.ready = Promise.all(Array.from({ length: size }, () => this.start())).then(() => {});
    // A refused file is the caller's to hear through `ready`; never an unhandled rejection.
    // Its whole failure is the caller's to log (data-state.ts).
    this.ready.catch((failure: unknown) =>
      this.unavailable(`the analysis workers could not start${codeOf(failure)}`)
    );
  }

  /** Analyses waiting for a worker. */
  get waiting(): number {
    return this.queue.length;
  }

  /** Whether the pool can take analyses, and why not. */
  get health(): PoolHealth {
    const workers = this.slots.filter((slot) => slot.started).length;
    return this.problem === undefined
      ? { available: true, workers, waiting: this.queue.length }
      : { available: false, workers, waiting: this.queue.length, problem: this.problem };
  }

  /** One analysis, run by the next free worker. */
  analyse(request: AnalysisRequest): Promise<AnalysisResult> {
    if (this.closed) return Promise.reject(new Error('the analysis pool is closed'));
    if (this.problem !== undefined) return Promise.reject(new PoolUnavailable(this.problem));
    if (this.queue.length >= this.queueLimit)
      return Promise.reject(
        new PoolUnavailable(`${this.queue.length} analyses are waiting already, the queue's bound`)
      );
    return new Promise((resolve, reject) => {
      this.queue.push({ id: this.nextId++, request, resolve, reject });
      this.dispatch();
    });
  }

  /** Stops every worker; what waits or runs is failed. */
  async close(): Promise<void> {
    this.closed = true;
    const failure = new Error('the analysis pool is closed');
    for (const task of this.queue.splice(0)) task.reject(failure);
    await Promise.all(
      this.slots.map(async (slot) => {
        slot.task?.reject(failure);
        slot.task = undefined;
        await slot.worker.terminate();
      })
    );
  }

  /** A worker, started and added; resolved when it holds the data file. */
  private start(): Promise<void> {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { workerData: this.setup });
    const slot: Slot = { worker, started: false, task: undefined };
    this.slots.push(slot);
    return new Promise((resolve, reject) => {
      // A worker that fails to start leaves the pool at once, not when its thread ends.
      const failed = (failure: Error) => {
        this.drop(slot);
        reject(failure);
      };
      worker.on('message', (message: WorkerMessage) => {
        if (message.kind === 'ready') {
          slot.started = true;
          resolve();
          this.dispatch();
        } else if (message.kind === 'refused')
          failed(Object.assign(new Error(message.message), { code: message.refusal }));
        else this.settle(slot, message);
      });
      worker.on('error', (failure: unknown) => {
        if (!slot.started) failed(failure instanceof Error ? failure : new Error(String(failure)));
      });
      worker.on('exit', () => {
        // One that exits before it is ready has failed to start, whatever it said.
        if (!slot.started) failed(new Error('the analysis worker stopped before it was ready'));
        this.lost(slot);
      });
    });
  }

  /** A worker's answer to the task it holds; an answer to another fails the task and the worker. */
  private settle(slot: Slot, message: WorkerMessage & { id: number }) {
    const { task } = slot;
    if (task === undefined) return;
    slot.task = undefined;
    if (task.id !== message.id) {
      task.reject(new Error(`the analysis worker answered analysis ${message.id}, not ${task.id}`));
      // Given nothing more; replaced when its thread ends (lost).
      this.drop(slot);
      void slot.worker.terminate();
      return;
    }
    if (message.kind === 'done') task.resolve(message.result);
    else if (message.kind === 'failed') task.reject(new Error(message.message));
    this.dispatch();
  }

  /** A worker gone: its task failed and, once the pool had started it, a new one in its place. */
  private lost(slot: Slot) {
    this.drop(slot);
    slot.task?.reject(new Error('the analysis worker stopped'));
    slot.task = undefined;
    if (this.closed || !slot.started) return;
    this.replace(0);
  }

  /** A worker out of the pool's list: given no more tasks. */
  private drop(slot: Slot) {
    const at = this.slots.indexOf(slot);
    if (at >= 0) this.slots.splice(at, 1);
  }

  /** A replacement worker, tried again after a doubling delay until the tries run out. */
  private replace(attempt: number) {
    this.restarting += 1;
    this.start().then(
      () => {
        this.restarting -= 1;
      },
      (failure: unknown) => {
        this.restarting -= 1;
        if (this.closed) return;
        if (attempt < this.retries) {
          this.restarting += 1;
          setTimeout(
            () => {
              this.restarting -= 1;
              if (!this.closed) this.replace(attempt + 1);
            },
            this.retryDelay * 2 ** attempt
          ).unref();
          return;
        }
        console.error(`an analysis worker could not be started: ${String(failure)}`);
        if (this.slots.length === 0 && this.restarting === 0)
          this.unavailable(`no analysis worker could be started${codeOf(failure)}`);
      }
    );
  }

  /** No worker left and none to come: what waits is refused, and so is what comes after. */
  private unavailable(problem: string) {
    if (this.closed) return;
    this.problem = problem;
    for (const task of this.queue.splice(0)) task.reject(new PoolUnavailable(problem));
  }

  /** Hands waiting tasks to free workers that hold the data. */
  private dispatch() {
    for (const slot of this.slots) {
      if (!slot.started || slot.task !== undefined) continue;
      const task = this.queue.shift();
      if (task === undefined) return;
      slot.task = task;
      slot.worker.postMessage({ id: task.id, request: task.request } satisfies WorkerTask);
    }
  }
}
