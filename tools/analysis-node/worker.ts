/**
 * One of the pool's workers (spec 040 T032, research R6): a thread that holds
 * the data file's views on the SharedArrayBuffer the pool shares, and runs one
 * analysis at a time (core/analysis.ts) as the pool posts them, so that no
 * analysis runs on the service's event loop.
 *
 * It reads the file with the core's checks (`readData`) and says it is ready,
 * or refused and why, with the core's refusal (`magic`, `checksum`) apart as
 * its code. Each answer is posted with its typed arrays transferred, not
 * copied. Loaded outside a worker thread (tools/load.spec.ts), it does
 * nothing.
 */
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { analyse, type AnalysisRequest, type AnalysisResult } from './core/analysis.ts';
import { DataFileError, readData } from './core/data.ts';
import type { DataSource } from './core/source.ts';

/** What the pool gives a worker when it starts it. */
export interface WorkerSetup {
  readonly source: DataSource;
  readonly release: number;
}

/** What the pool posts: an analysis to run, under the pool's number for it. */
export interface WorkerTask {
  readonly id: number;
  readonly request: AnalysisRequest;
}

/** What a worker posts back. */
export type WorkerMessage =
  | { readonly kind: 'ready' }
  | { readonly kind: 'refused'; readonly message: string; readonly refusal?: string }
  | { readonly kind: 'done'; readonly id: number; readonly result: AnalysisResult }
  | { readonly kind: 'failed'; readonly id: number; readonly message: string };

/** Where a worker posts: its parent port, or in a spec a MessageChannel's. */
interface Port {
  postMessage(message: WorkerMessage, transfer: ArrayBuffer[]): void;
}

/**
 * A finished analysis posted to the pool, every buffer its typed arrays lie on
 * transferred, not copied: the worker's own arrays are left detached.
 */
export function answer(port: Port, id: number, result: AnalysisResult): void {
  const buffers = Object.values(result).map(
    (array: ArrayBufferView) => array.buffer as ArrayBuffer
  );
  port.postMessage({ kind: 'done', id, result }, buffers);
}

const port = parentPort;
if (!isMainThread && port) {
  const { source, release } = workerData as WorkerSetup;
  const post = (message: WorkerMessage) => port.postMessage(message);
  try {
    const data = readData(source, release);
    port.on('message', ({ id, request }: WorkerTask) => {
      let result: AnalysisResult;
      try {
        result = analyse(data, request);
      } catch (failure) {
        post({ kind: 'failed', id, message: String(failure) });
        return;
      }
      answer(port, id, result);
    });
    post({ kind: 'ready' });
  } catch (failure) {
    const refusal = failure instanceof DataFileError ? failure.refusal : undefined;
    post({ kind: 'refused', message: String(failure), ...(refusal && { refusal }) });
  }
}
