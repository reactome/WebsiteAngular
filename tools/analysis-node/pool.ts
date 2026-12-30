/**
 * The analyses' worker pool (spec 040 T032, research R6): a fixed number of
 * worker threads (worker.ts), 4 by default, the gateway's `ANALYSIS_LIMIT`,
 * each holding views on the one SharedArrayBuffer the data file was read into,
 * and a queue. An analysis never runs on the event loop: it waits in the
 * queue, first in first out, until a worker is free, and its answer comes back
 * with its typed arrays transferred.
 *
 * A worker that fails its task (the analysis threw) answers that task's
 * promise with the error and takes the next. A worker that dies (its thread
 * exits) fails the task it held and is replaced; one that refuses the data
 * file fails `ready`.
 */
import { Worker } from 'node:worker_threads';
import type { AnalysisRequest, AnalysisResult } from './core/analysis.ts';
import type { DataSource } from './core/source.ts';
import type { WorkerMessage, WorkerSetup, WorkerTask } from './worker.ts';

/** The workers a pool runs unless told otherwise: the gateway's limit of analyses at once. */
export const POOL_SIZE = 4;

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

export class AnalysisPool {
  /** Resolved when every worker holds the data file; rejected if one refuses it. */
  readonly ready: Promise<void>;
  private readonly setup: WorkerSetup;
  private readonly slots: Slot[] = [];
  private readonly queue: Task[] = [];
  private nextId = 0;
  private closed = false;

  constructor(source: DataSource, release: number, size = POOL_SIZE) {
    if (!Number.isInteger(size) || size < 1) throw new RangeError(`a pool of ${size} workers`);
    this.setup = { source, release };
    this.ready = Promise.all(Array.from({ length: size }, () => this.start())).then(() => {});
    // A refused file is the caller's to hear through `ready`; never an unhandled rejection.
    this.ready.catch(() => {});
  }

  /** Analyses waiting for a worker. */
  get waiting(): number {
    return this.queue.length;
  }

  /** One analysis, run by the next free worker. */
  analyse(request: AnalysisRequest): Promise<AnalysisResult> {
    if (this.closed) return Promise.reject(new Error('the analysis pool is closed'));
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
      worker.on('message', (message: WorkerMessage) => {
        if (message.kind === 'ready') {
          slot.started = true;
          resolve();
          this.dispatch();
        } else if (message.kind === 'refused') reject(new Error(message.message));
        else this.settle(slot, message);
      });
      worker.on('error', (failure: unknown) => {
        if (!slot.started) reject(failure instanceof Error ? failure : new Error(String(failure)));
      });
      worker.on('exit', () => this.lost(slot));
    });
  }

  /** A worker's answer to the task it holds. */
  private settle(slot: Slot, message: WorkerMessage & { id: number }) {
    const { task } = slot;
    slot.task = undefined;
    if (task?.id === message.id) {
      if (message.kind === 'done') task.resolve(message.result);
      else if (message.kind === 'failed') task.reject(new Error(message.message));
    }
    this.dispatch();
  }

  /** A worker gone: its task failed and, once the pool had started it, a new one in its place. */
  private lost(slot: Slot) {
    const at = this.slots.indexOf(slot);
    if (at >= 0) this.slots.splice(at, 1);
    slot.task?.reject(new Error('the analysis worker stopped'));
    slot.task = undefined;
    if (this.closed || !slot.started) return;
    this.start().catch((failure: unknown) =>
      console.error(`an analysis worker: ${String(failure)}`)
    );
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
