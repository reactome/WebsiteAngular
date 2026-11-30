/**
 * The custom interactors' heavy work, on a worker thread of its own (spec
 * 033 T023), never on the service's one thread:
 *
 * - **An upload parsed and stored.** T023 measured the largest upload Java
 *   takes (50 MB of the shortest pairs, 7.6 million of them) at 98 seconds
 *   of parsing and 3.7 GB of heap, which on the service's thread would stop
 *   every other request for that long and could end the process.
 * - **A large token's file read** (TOKEN_APART_BYTES and more): a file of
 *   hundreds of megabytes takes seconds to read and parse (4.5 s for
 *   339 MB), which on the service's thread would hold every other request.
 *
 * On a worker it stops nothing else, and it is bounded:
 * - its heap (workerLimits.heapMb): past it the worker alone ends, and an
 *   upload is the 413 (nothing is kept; Java keeps it, slowly -- declared);
 * - its time (workerLimits.ms): past it the worker is stopped, and an upload
 *   is the 413 too -- the time is the upload's own, set by what it holds,
 *   so sending it again would take as long, which a 503's "try again" would
 *   invite (Java reads on, for as long as it takes -- declared);
 * - its visitor: one gone, waiting or under way, frees its place and stops
 *   its worker, as nobody is waiting for its answer.
 * At most `workers` of each kind run at once; the next waits for one, and
 * past `waiting` waiting it is the 503. A worker stopped while it wrote
 * leaves its file aside (`.tmp`), which is removed here when it has ended.
 *
 * The worker runs storeUpload (custom-interactors-store), which finds a
 * stored copy or parses (custom-interactors-parse) and writes one, and
 * sends back only what the answer writes: the summary and the warnings; or
 * readToken and pairsAnswer (custom-interactors-pairs), and sends back the
 * answer. The store's and the parser's refusals come back as themselves.
 */
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import type { TupleResult } from '../../projects/contract/interactors.ts';
import { pairsAnswer } from './custom-interactors-pairs.ts';
import { UploadRefusal, parseUpload } from './custom-interactors-parse.ts';
import { StoreRefusal, readToken, reserveRoom, storeUpload } from './custom-interactors-store.ts';
import { JavaAnswerFailure } from './psicquic-answer.ts';
import { ontologyTerms } from './psicquic-score.ts';
import { settings } from './settings.ts';

/**
 * The most heap a worker may take, in MB; the most time, in milliseconds;
 * the workers of each kind at once; and those that may wait for one.
 * Smaller in the spec.
 */
export const workerLimits = { heapMb: 2048, ms: 120_000, workers: 2, waiting: 20 };

/** A token's file this large or larger is read on a worker. Smaller in the spec. */
export const TOKEN_APART = { bytes: 16 * 1024 * 1024 };

/** What an upload's answer writes: its summary and warnings. */
export interface UploadKept {
  summary: TupleResult['summary'];
  warnings: string[];
}

/** An upload as the worker is given it: `aside` its file's name until whole, `room` the most it may write. */
interface UploadJob {
  kind: 'custom-interactors-upload';
  name: string;
  fileName: string | null;
  content: string;
  aside: string;
  room: number;
}

/** A read of an upload's token, for these accessions. */
interface ReadJob {
  kind: 'custom-interactors-read';
  token: string;
  accessions: string[];
}

type Job = UploadJob | ReadJob;

/** What the worker sends back: the upload kept, the answer read, or why not. */
type Outcome =
  | { kept: UploadKept; written: number }
  | { answer: string | null }
  | { upload: { exception: string; javaMessage: string | null; messages: string[] | null } }
  | { store: { status: 409 | 413 | 503; message: string } }
  | { javaAnswer: { message: string; nullPointer: boolean } }
  | { failed: string };

const isJob = (data: unknown): data is Job =>
  typeof data === 'object' &&
  data !== null &&
  'kind' in data &&
  (data.kind === 'custom-interactors-upload' || data.kind === 'custom-interactors-read');

/** A failure as the worker sends it back. */
function outcomeOf(failure: unknown): Outcome {
  if (failure instanceof UploadRefusal)
    return {
      upload: {
        exception: failure.exception,
        javaMessage: failure.javaMessage,
        messages: failure.messages,
      },
    };
  if (failure instanceof StoreRefusal)
    return { store: { status: failure.status, message: failure.message } };
  if (failure instanceof JavaAnswerFailure)
    return { javaAnswer: { message: failure.message, nullPointer: failure.nullPointer } };
  return { failed: failure instanceof Error ? failure.message : String(failure) };
}

/** On the worker: the job, then its outcome, and the thread ends. */
async function work(job: Job): Promise<Outcome> {
  if (job.kind === 'custom-interactors-read') {
    const stored = await readToken(job.token);
    if (stored === null) return { answer: null };
    if (stored.kind !== 'pairs') throw new Error(`${job.token} is not an upload`);
    return { answer: pairsAnswer(job.token, stored, job.accessions) };
  }
  const { name, fileName, content, aside, room } = job;
  let written = 0;
  const stored = await storeUpload(
    name,
    fileName,
    content,
    (text) => parseUpload(text, ontologyTerms()),
    {
      aside,
      room,
      wrote: (bytes) => (written = bytes),
    }
  );
  return { kept: { summary: stored.summary, warnings: stored.warnings }, written };
}

if (!isMainThread && parentPort && isJob(workerData)) {
  const port = parentPort;
  work(workerData).then(
    (outcome) => port.postMessage(outcome),
    (failure: unknown) => port.postMessage(outcomeOf(failure))
  );
}

/** The visitor has gone: nobody is waiting for the answer. */
export class VisitorGone extends Error {
  constructor() {
    super('the visitor has gone');
  }
}

/** Places among one kind's workers: at once, after a wait, or the 503 when too many wait. */
class Lane {
  #running = 0;
  readonly #queue: (() => void)[] = [];
  readonly #busy: string;
  constructor(busy: string) {
    this.#busy = busy;
  }

  /** How many wait, and how many run: for the spec. */
  get waiting(): number {
    return this.#queue.length;
  }
  get running(): number {
    return this.#running;
  }

  /** A place, and what gives it up; a visitor gone while waiting gives up theirs. */
  async enter(gone: AbortSignal): Promise<() => void> {
    if (gone.aborted) throw new VisitorGone();
    if (this.#running >= workerLimits.workers) {
      if (this.#queue.length >= workerLimits.waiting) throw new StoreRefusal(503, this.#busy);
      await new Promise<void>((resolve, reject) => {
        const start = () => {
          gone.removeEventListener('abort', leave);
          resolve();
        };
        const leave = () => {
          const at = this.#queue.indexOf(start);
          if (at >= 0) this.#queue.splice(at, 1);
          reject(new VisitorGone());
        };
        this.#queue.push(start);
        gone.addEventListener('abort', leave, { once: true });
      });
    } else this.#running += 1;
    let left = false;
    return () => {
      if (left) return;
      left = true;
      const next = this.#queue.shift();
      if (next) next();
      else this.#running -= 1;
    };
  }
}

const uploads = new Lane('Too many uploads are being read; try again shortly');
const reads = new Lane('Too many large tokens are being read; try again shortly');

/** Uploads and large token reads waiting for a place, and running: for the spec. */
export const workersNow = () => ({
  uploadsWaiting: uploads.waiting,
  uploadsRunning: uploads.running,
  readsWaiting: reads.waiting,
  readsRunning: reads.running,
});

/** Why a worker is stopped before it answered: its heap or its time, as a job of its kind is answered. */
interface Stops {
  heap: Outcome;
  time: Outcome;
}

/**
 * A worker's run: its outcome; `stops` when it ran out of heap or time; or
 * VisitorGone when the visitor went first, the worker stopped.
 */
function run(job: Job, gone: AbortSignal, stops: Stops): Promise<Outcome> {
  return new Promise<Outcome>((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: job,
      resourceLimits: { maxOldGenerationSizeMb: workerLimits.heapMb },
    });
    let outcome: Outcome | undefined;
    let stopped: Outcome | Error | undefined;
    const stop = (why: Outcome | Error) => {
      if (outcome || stopped) return;
      stopped = why;
      void worker.terminate();
    };
    const timer = setTimeout(() => stop(stops.time), workerLimits.ms);
    const left = () => stop(new VisitorGone());
    gone.addEventListener('abort', left, { once: true });
    worker.once('message', (message: Outcome) => {
      outcome = message;
    });
    worker.once('error', (failure: Error & { code?: string }) => {
      stopped ??= failure.code === 'ERR_WORKER_OUT_OF_MEMORY' ? stops.heap : failure;
    });
    worker.once('exit', () => {
      clearTimeout(timer);
      gone.removeEventListener('abort', left);
      const ended =
        outcome ?? stopped ?? new Error('a custom interactors worker ended with no answer');
      if (ended instanceof Error) reject(ended);
      else resolve(ended);
    });
  });
}

/** An outcome that is not the one asked for, thrown as what it is. */
function thrown(outcome: Outcome): Error {
  if ('upload' in outcome) {
    const { exception, javaMessage, messages } = outcome.upload;
    return new UploadRefusal(exception, javaMessage, messages);
  }
  if ('store' in outcome) return new StoreRefusal(outcome.store.status, outcome.store.message);
  if ('javaAnswer' in outcome)
    return new JavaAnswerFailure(outcome.javaAnswer.message, outcome.javaAnswer.nullPointer);
  if ('failed' in outcome)
    return new Error(`a custom interactors worker failed: ${outcome.failed}`);
  return new Error('a custom interactors worker answered another job');
}

const seconds = () => `${String(workerLimits.ms / 1000)} s`;

/**
 * The upload kept, as storeUpload keeps it (a stored copy, or the content
 * parsed and stored), on a worker; its refusals thrown as the parser's
 * UploadRefusal and the store's StoreRefusal; VisitorGone when `gone`
 * aborts first, its place freed and its worker stopped.
 */
export async function storeUploadApart(
  name: string,
  fileName: string | null,
  content: string,
  gone: AbortSignal = new AbortController().signal
): Promise<UploadKept> {
  const leave = await uploads.enter(gone);
  const aside = `upload-${randomUUID()}.tmp`;
  let written = 0;
  let release: ((written: number) => void) | undefined;
  try {
    const reserved = await reserveRoom();
    release = reserved.release;
    const job: UploadJob = {
      kind: 'custom-interactors-upload',
      name,
      fileName,
      content,
      aside,
      room: reserved.room,
    };
    const outcome = await run(job, gone, {
      heap: {
        store: {
          status: 413,
          message: `The upload is too large to read: it took more than ${String(workerLimits.heapMb)} MB`,
        },
      },
      time: {
        store: {
          status: 413,
          message: `The upload is too large to read: it took more than ${seconds()}`,
        },
      },
    });
    if (!('kept' in outcome)) throw thrown(outcome);
    written = outcome.written;
    return outcome.kept;
  } finally {
    release?.(written);
    leave();
    // A worker stopped while it wrote leaves its file aside; one that ended
    // as it should has removed it already. The worker has ended by now.
    const dir = settings.customInteractors();
    if (dir) await rm(path.join(dir, aside), { force: true }).catch(() => undefined);
  }
}

/**
 * An upload's token read on a worker, as the service's thread reads it
 * (readToken, then pairsAnswer): the answer, or null for an unknown token;
 * its failures thrown as themselves; VisitorGone when `gone` aborts first.
 * Past the worker's heap or time, the 503.
 */
export async function readTokenApart(
  token: string,
  accessions: string[],
  gone: AbortSignal
): Promise<string | null> {
  const leave = await reads.enter(gone);
  try {
    const outcome = await run({ kind: 'custom-interactors-read', token, accessions }, gone, {
      heap: {
        store: {
          status: 503,
          message: `The token is too large to read: it took more than ${String(workerLimits.heapMb)} MB`,
        },
      },
      time: {
        store: {
          status: 503,
          message: `The token is too large to read: it took more than ${seconds()}`,
        },
      },
    });
    if (!('answer' in outcome)) throw thrown(outcome);
    return outcome.answer;
  } finally {
    leave();
  }
}
