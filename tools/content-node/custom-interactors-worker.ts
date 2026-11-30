/**
 * An upload parsed and stored on a worker thread of its own (spec 033 T023),
 * not on the service's one thread: T023 measured the largest upload Java
 * takes (50 MB of the shortest pairs, 7.6 million of them) at 98 seconds of
 * parsing and 3.7 GB of heap, which on the service's thread would stop
 * every other request for that long and could end the process. On a worker
 * it stops nothing else, and its heap is bounded: a parse past 2 GB
 * (workerLimits) ends the worker alone, and the upload is the 413 (nothing
 * is kept; Java keeps it, slowly -- declared). At most two run at once; the
 * next waits for one, and past twenty waiting it is the 503.
 *
 * The worker runs storeUpload (custom-interactors-store), which finds a
 * stored copy or parses (custom-interactors-parse) and writes one, and
 * sends back only what the answer writes: the summary and the warnings.
 * The store's and the parser's refusals come back as themselves.
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import type { TupleResult } from '../../projects/contract/interactors.ts';
import { UploadRefusal, parseUpload } from './custom-interactors-parse.ts';
import { StoreRefusal, storeUpload } from './custom-interactors-store.ts';
import { ontologyTerms } from './psicquic-score.ts';

/**
 * The most heap a worker's parse may take, in MB (past it, the 413); the
 * workers at once; and the uploads that may wait for one. Smaller in the
 * spec.
 */
export const workerLimits = { heapMb: 2048, workers: 2, waiting: 20 };

/** What an upload's answer writes: its summary and warnings. */
export interface UploadKept {
  summary: TupleResult['summary'];
  warnings: string[];
}

/** An upload as the worker is given it. */
interface Job {
  kind: 'custom-interactors-upload';
  name: string;
  fileName: string | null;
  content: string;
}

/** What the worker sends back: the upload kept, or why not. */
type Outcome =
  | { kept: UploadKept }
  | { upload: { exception: string; javaMessage: string | null; messages: string[] | null } }
  | { store: { status: 409 | 413 | 503; message: string } }
  | { failed: string };

const isJob = (data: unknown): data is Job =>
  typeof data === 'object' &&
  data !== null &&
  'kind' in data &&
  data.kind === 'custom-interactors-upload';

// On the worker: the job, then its outcome, and the thread ends.
if (!isMainThread && parentPort && isJob(workerData)) {
  const port = parentPort;
  const { name, fileName, content } = workerData;
  storeUpload(name, fileName, content, (text) => parseUpload(text, ontologyTerms())).then(
    (stored) => port.postMessage({ kept: { summary: stored.summary, warnings: stored.warnings } }),
    (failure: unknown) => {
      let outcome: Outcome;
      if (failure instanceof UploadRefusal)
        outcome = {
          upload: {
            exception: failure.exception,
            javaMessage: failure.javaMessage,
            messages: failure.messages,
          },
        };
      else if (failure instanceof StoreRefusal)
        outcome = { store: { status: failure.status, message: failure.message } };
      else outcome = { failed: failure instanceof Error ? failure.message : String(failure) };
      port.postMessage(outcome);
    }
  );
}

let running = 0;
const queue: (() => void)[] = [];

/** A place among the workers: at once, after a wait, or the 503 when too many wait. */
async function place(): Promise<() => void> {
  if (running >= workerLimits.workers) {
    if (queue.length >= workerLimits.waiting)
      throw new StoreRefusal(503, 'Too many uploads are being read; try again shortly');
    await new Promise<void>((resolve) => queue.push(resolve));
  } else running += 1;
  return () => {
    const next = queue.shift();
    if (next) next();
    else running -= 1;
  };
}

/** A worker's run: its outcome, or the 413 when it ran out of heap. */
function run(job: Job): Promise<Outcome> {
  return new Promise<Outcome>((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: job,
      resourceLimits: { maxOldGenerationSizeMb: workerLimits.heapMb },
    });
    let outcome: Outcome | undefined;
    worker.once('message', (message: Outcome) => {
      outcome = message;
    });
    worker.once('error', (failure: Error & { code?: string }) => {
      if (failure.code === 'ERR_WORKER_OUT_OF_MEMORY')
        resolve({
          store: {
            status: 413,
            message: `The upload is too large to read: it took more than ${String(workerLimits.heapMb)} MB`,
          },
        });
      else reject(failure);
    });
    worker.once('exit', () => {
      if (outcome) resolve(outcome);
      else reject(new Error('an upload worker ended with no answer'));
    });
  });
}

/**
 * The upload kept, as storeUpload keeps it (a stored copy, or the content
 * parsed and stored), on a worker; its refusals thrown as the parser's
 * UploadRefusal and the store's StoreRefusal.
 */
export async function storeUploadApart(
  name: string,
  fileName: string | null,
  content: string
): Promise<UploadKept> {
  const leave = await place();
  try {
    const outcome = await run({ kind: 'custom-interactors-upload', name, fileName, content });
    if ('kept' in outcome) return outcome.kept;
    if ('upload' in outcome) {
      const { exception, javaMessage, messages } = outcome.upload;
      throw new UploadRefusal(exception, javaMessage, messages);
    }
    if ('store' in outcome) throw new StoreRefusal(outcome.store.status, outcome.store.message);
    throw new Error(`an upload failed: ${outcome.failed}`);
  } finally {
    leave();
  }
}
