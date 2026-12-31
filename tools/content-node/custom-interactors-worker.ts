/**
 * The custom interactors' heavy work, on a worker thread of its own (spec
 * 033 T023), never on the service's one thread:
 *
 * - **An upload parsed and stored.** T023 measured the largest upload Java
 *   takes (50 MB of the shortest pairs, 7.6 million of them) at 98 seconds
 *   of parsing and 3.7 GB of heap, which on the service's thread would stop
 *   every other request for that long and could end the process.
 * - **A large upload's token read** (TOKEN_APART and more): a file of
 *   hundreds of megabytes takes seconds to read and parse (4.5 s for
 *   339 MB), which on the service's thread would hold every other request.
 * - **A multipart body read** (T024): a form upload's, or another
 *   multipart type's, read as the Java service's multipart resolver reads
 *   it (java-compat's multipart.ts), which for 50 MB of crafted parts takes seconds; the
 *   service's thread only hands the body over.
 * - **A custom PSICQUIC service's answers** read, clustered, scored and
 *   written as the answer's entities, one accession at a time, each on a
 *   worker of a pool kept for them (ServiceReader), holding a place only
 *   while it reads that answer: anyone can register a service, and 50 MB of its MITAB took 10 s
 *   and 0.6 GB of heap, one crafted 64 KiB line 0.45 s, and writing 25
 *   large accessions' answer 6.4 s (the review of 17 Dec 2026). The
 *   service's thread only hands each answer over and joins the entities.
 *
 * On a worker it stops nothing else, and it is bounded:
 * - its heap (workerLimits.heapMb, readHeapMb, serviceHeapMb): past it the
 *   worker alone ends, and an upload is the 413 (nothing is kept; Java
 *   keeps it, slowly -- declared), a token read the 503, a service's
 *   answer the 413 (the endpoint's `too large`);
 * - its time (workerLimits.ms): past it the worker is stopped, and an upload
 *   is the 413 too -- the time is the upload's own, set by what it holds,
 *   so sending it again would take as long, which a 503's "try again" would
 *   invite (Java reads on, for as long as it takes -- declared). The time
 *   holds until the worker has answered, and the worker is stopped once it
 *   has, whether or not it would end by itself;
 * - its visitor: one gone, waiting or under way, frees its place and stops
 *   its worker, as nobody is waiting for its answer;
 * - an upload's room in the store: the worker asks this thread for room as
 *   its file grows (reserveRoom's grow, after the client's quota), so the
 *   store's count stays on one thread.
 * At most `workers` uploads, `readers` token reads and `services` reads of
 * a custom service run at once; the next waits for one, and past `waiting`
 * waiting it is the 503. A worker leaves
 * its file aside (`.tmp`) until this thread, the worker ended or answered,
 * removes it: a worker stopped after its file was linked into place (the
 * file aside and the token's file one file) has kept the upload, and is
 * answered so, not as the 413.
 *
 * The worker runs storeUpload (custom-interactors-store), which finds a
 * stored copy or parses (custom-interactors-parse) and writes one, and
 * sends back only what the answer writes: the summary and the warnings; or
 * readToken and pairsAnswer (custom-interactors-pairs), and sends back the
 * answer; or, for each answer it is sent, serviceEntity, and sends back
 * the entity's JSON. The store's, the
 * parser's and the MITAB reader's refusals, and Java's exceptions on a
 * service's data, come back as themselves.
 */
import { randomUUID } from 'node:crypto';
import { lstat, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  type MessagePort,
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from 'node:worker_threads';
import type { TupleResult } from '../../projects/contract/interactors.ts';
import { CUSTOM, pairsAnswer } from './custom-interactors-pairs.ts';
import { UploadRefusal, parseUpload } from './custom-interactors-parse.ts';
import { javaUtf8 } from '../java-compat/java-decoding.ts';
import { StoreRefusal, readToken, reserveRoom, storeUpload } from './custom-interactors-store.ts';
import { multipartFailureMessage, originalFilename, readForm } from '../java-compat/multipart.ts';
import {
  type AnswerInteraction,
  JavaAnswerFailure,
  detailsOf,
  entityJson,
} from './psicquic-answer.ts';
import { JavaNumberFormat, clientFor } from './psicquic-clients.ts';
import { clusterInteractions } from './psicquic-cluster.ts';
import { MitabError, readMitab } from './psicquic-mitab.ts';
import { ontologyTerms } from './psicquic-score.ts';
import { settings } from './settings.ts';
import { acceptedUpload } from '../java-compat/tika-sniff.ts';

/**
 * Each kind's bounds: the most heap a worker may take, in MB; the most
 * time, in milliseconds; the workers at once; and those that may wait for
 * one. The heaps are what T023's second review measured each needs, with
 * room to spare: an upload whose file is 256 MiB (what one client could
 * keep in a day before the fourth review lowered UPLOAD_STORED_BYTES_PER_DAY
 * to 32 MiB, kept so a deployment may raise it: 2.85 million of the
 * shortest pairs, a 254 MiB file) parsed and stored in 1,153 to 1,280 MB;
 * a token's file near the store's bound (492 MB) read in 1,537 to 1,792 MB
 * (a seventh more); a custom PSICQUIC service's answer at
 * CUSTOM_PSICQUIC_MAX_BYTES (16 MiB of BioGRID's P04637 lines, each with a
 * publication of its own) read, clustered and scored in 5 s at 192 MB,
 * 384 MB leaving room (128 MB is too little).
 * What each holds besides its heap, and so the service's mem_limit,
 * deploy/content-node/compose.spec.ts checks.
 * `serviceIdleMs` is how long a custom PSICQUIC service's worker is kept
 * idle for the next answer. Smaller in the spec.
 */
export const workerLimits = {
  heapMb: 1664,
  readHeapMb: 2048,
  ms: 120_000,
  serviceHeapMb: 384,
  workers: 2,
  readers: 1,
  services: 2,
  waiting: 20,
  serviceIdleMs: 60_000,
};

/**
 * Where the spec may hold an upload's or a token read's worker, so that it
 * can see what a worker under way holds, and stop it there, without
 * counting on how long a worker takes to start or to get there:
 * - `started`: begun, nothing read (a custom PSICQUIC service's worker:
 *   asked for an answer, before it reads it);
 * - `writing`: an upload's file opened aside, before its first bytes;
 * - `stored`: an upload's file put in place (or another's found there),
 *   before it answers;
 * - `answered`: answered, and never ending by itself, until it is stopped.
 */
export type HoldPoint = 'started' | 'writing' | 'stored' | 'answered';

/**
 * A worker held: let go on, or stopped as its time limit stops it.
 * A custom PSICQUIC service's worker is pooled, so its `timeUp` stops that
 * worker whenever it is called: after the ask it was held for has ended,
 * it stops the worker idle, or reading another ask's answer.
 */
export interface HeldWorker {
  point: HoldPoint;
  release: () => void;
  timeUp: () => void;
}

/**
 * The spec's alone, holding nothing by default: the points at which the
 * workers started from now on hold (each once, `answered` until stopped),
 * and each answer a service's worker is asked for from now on (`started`
 * alone); and what is told of each one held, but `answered`, which nothing
 * awaits. Each job, and each answer asked for, takes both as they are when
 * it starts, so a hold reaches the `held` of the case that started it,
 * however late it comes. A worker asked to hold at no point is held
 * nowhere, without a word: HoldPoint's type is what keeps a spec from naming
 * one that is not. Only specs name it (boundaries.spec.ts).
 */
export const workerHolds: { at: HoldPoint[]; held: (worker: HeldWorker) => void } = {
  at: [],
  held: () => undefined,
};

/** A token's file this large or larger is read on a worker. Smaller in the spec. */
export const TOKEN_APART = { bytes: 16 * 1024 * 1024 };

/** InteractorConstant.GENERIC_CLIENT_FACTORY: no client has the name, so the generic one. */
const GENERIC = 'GENERIC';

/** What an upload's answer writes: its summary and warnings. */
export interface UploadKept {
  summary: TupleResult['summary'];
  warnings: string[];
}

/**
 * A form upload's request as the worker reads it: the body (handed over,
 * not copied, where it is the request's own), its Content-Type, whether
 * the mapping takes that type (multipart/form-data; else, once the body is
 * read, the 415), and the query's `name` values, which Spring gives after
 * the form's.
 */
export interface FormUpload {
  body: Uint8Array;
  contentType: string;
  consumes: boolean;
  queryNames: string[];
}

/** An upload's text, its name and its file's name, as storeUpload takes them. */
export interface TextUpload {
  name: string;
  fileName: string | null;
  content: string;
}

/**
 * Why a form is refused once read, for the endpoint to answer as Spring
 * does: its type not the mapping's (the 415), no `name` (the 400), no
 * `file` (the 500), a file Tika does not take (the 415); or a `name` or a
 * header's encoded word in a charset node cannot read as Java does (node's
 * own 415).
 */
export type FormRefused = 'consumes' | 'name' | 'file' | 'unsupported' | { unreadable: string };
export class FormRefusal extends Error {
  readonly refused: FormRefused;
  constructor(refused: FormRefused) {
    super(typeof refused === 'string' ? refused : `unreadable in ${refused.unreadable}`);
    this.refused = refused;
  }
}

/** An upload as the worker is given it: `aside` its file's name until whole. */
interface UploadJob {
  kind: 'custom-interactors-upload';
  upload: TextUpload | { form: FormUpload };
  aside: string;
  hold: HoldPoint[];
}

/** A read of an upload's token, for these accessions. */
interface ReadJob {
  kind: 'custom-interactors-read';
  token: string;
  accessions: string[];
  hold: HoldPoint[];
}

/** A custom PSICQUIC service's answers, sent one by one (ServiceAsk), from any read. */
interface ServiceJob {
  kind: 'custom-psicquic-answers';
}

/**
 * One accession's answer, as fetched, to be read, clustered, scored and
 * written, its interactors' ids from `id`: the read counts them, so the
 * worker keeps nothing of any read between answers.
 */
interface ServiceAsk {
  accession: string;
  content: Uint8Array;
  id: number;
  hold: HoldPoint[];
}

const isServiceAsk = (data: unknown): data is ServiceAsk =>
  isRecord(data) &&
  typeof data['accession'] === 'string' &&
  data['content'] instanceof Uint8Array &&
  typeof data['id'] === 'number' &&
  Array.isArray(data['hold']);

type Job = UploadJob | ReadJob | ServiceJob;

/** What the worker sends back at the end: the upload kept, the answer read, or why not. */
type Outcome =
  | { kept: UploadKept; written: number }
  | { answer: string | null }
  | { entity: string; bytes: number; next: number }
  | { unwritten: { message: string; nullPointer: boolean } }
  | { mitab: { kind: 'blank' | 'line'; message: string; javaMessage: string } }
  | { numberFormat: string }
  | { upload: { exception: string; javaMessage: string | null; messages: string[] | null } }
  | { store: { status: 409 | 413 | 429 | 503; message: string } }
  | { javaAnswer: { message: string; nullPointer: boolean } }
  | { formRefused: FormRefused }
  | { failed: string };

/**
 * What the worker sends before the end: an upload as it will be kept, before
 * its file is written; a request for room for `total` bytes of its file; or,
 * no stored copy found, whether anything may be stored at all (`check`,
 * before the upload is parsed). The parent answers a request with the room
 * the upload now holds (none for `check`), or with why it may hold no more
 * (`refused`, the store's refusal).
 */
type Progress =
  | { ready: UploadKept }
  | { grow: { id: number; total: number } }
  | { check: { id: number } }
  | { held: HoldPoint };
interface Grown {
  grown:
    { id: number; room: number } | { id: number; refused: { status: 429 | 503; message: string } };
}

const isRecord = (data: unknown): data is Record<string, unknown> =>
  typeof data === 'object' && data !== null;

/** What a worker sends back at the end of a job, or for each answer. */
const OUTCOMES = [
  'kept',
  'answer',
  'entity',
  'unwritten',
  'mitab',
  'numberFormat',
  'upload',
  'store',
  'javaAnswer',
  'formRefused',
  'failed',
];
const isOutcome = (data: unknown): data is Outcome =>
  isRecord(data) && OUTCOMES.some((key) => key in data);

const HOLD_POINTS: readonly unknown[] = ['started', 'writing', 'stored', 'answered'];
const isHeld = (data: unknown): data is { held: HoldPoint } =>
  isRecord(data) && HOLD_POINTS.includes(data['held']);

const isJob = (data: unknown): data is Job =>
  isRecord(data) &&
  (data['kind'] === 'custom-interactors-upload' ||
    data['kind'] === 'custom-interactors-read' ||
    data['kind'] === 'custom-psicquic-answers');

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
  if (failure instanceof FormRefusal) return { formRefused: failure.refused };
  if (failure instanceof MitabError)
    return {
      mitab: { kind: failure.kind, message: failure.message, javaMessage: failure.javaMessage },
    };
  if (failure instanceof JavaNumberFormat) return { numberFormat: failure.message };
  return { failed: failure instanceof Error ? failure.message : String(failure) };
}

/**
 * On the worker: held at `point` until the parent lets it go on, when the
 * spec asked for it (workerHolds), and only the first time it is there.
 */
function holder(hold: HoldPoint[], port: MessagePort) {
  const holding = new Set(hold);
  return async (point: Exclude<HoldPoint, 'answered'>) => {
    if (!holding.delete(point)) return;
    await new Promise<void>((resolve) => {
      const released = (message: unknown) => {
        if (!isRecord(message) || message['release'] !== point) return;
        port.off('message', released);
        resolve();
      };
      port.on('message', released);
      port.postMessage({ held: point } satisfies Progress);
    });
  };
}

/**
 * A form's upload as the Java service takes it, in Spring's order: the body
 * read by the multipart resolver (its MultipartException, or another
 * exception thrown through, as UploadRefusal), then the mapping's type (the
 * 415), the `name` (the form's values, then the query's), the `file`
 * part (getFile: the first), its type as Tika sniffs it, its original file
 * name (CommonsMultipartFile: after the last `/` or `\\`, an
 * InvalidFileNameException for a NUL, after Tika), and its bytes read as
 * IOUtils.toString(stream, UTF_8) reads them: the JDK's decoder (javaUtf8),
 * each malformed sequence one U+FFFD by its rules. A name in a charset node
 * cannot read as Java does is node's own 415, after the mapping's.
 */
function formText(form: FormUpload): TextUpload {
  const body = Buffer.from(form.body.buffer, form.body.byteOffset, form.body.length);
  const read = readForm(body, form.contentType, ['name']);
  if ('failure' in read)
    throw new UploadRefusal(
      'org.springframework.web.multipart.MultipartException',
      multipartFailureMessage(read.failure)
    );
  if ('thrown' in read) throw new UploadRefusal(read.thrown.exception, read.thrown.message);
  if (!form.consumes) throw new FormRefusal('consumes');
  if ('unreadable' in read) throw new FormRefusal({ unreadable: read.unreadable });
  const names = [...(read.form.fields.get('name') ?? []), ...form.queryNames];
  if (names.length === 0) throw new FormRefusal('name');
  const { file } = read.form;
  if (file === null) throw new FormRefusal('file');
  const bytes = body.subarray(file.start, file.end);
  // Java's isEmpty() is its 415 too, and Tika takes no empty file as text.
  if (!acceptedUpload(bytes)) throw new FormRefusal('unsupported');
  const fileName = originalFilename(file.fileName);
  if (typeof fileName !== 'string') throw new UploadRefusal(fileName.exception, fileName.message);
  return {
    name: names.join(','),
    fileName,
    content: javaUtf8(bytes),
  };
}

/** On the worker: the job, then its outcome. `port` its parent, asked for room as the file grows. */
async function work(job: UploadJob | ReadJob, port: MessagePort): Promise<Outcome> {
  const holdAt = holder(job.hold, port);
  await holdAt('started');
  if (job.kind === 'custom-interactors-read') {
    const stored = await readToken(job.token);
    if (stored === null) return { answer: null };
    if (stored.kind !== 'pairs') throw new Error(`${job.token} is not an upload`);
    return { answer: pairsAnswer(job.token, stored, job.accessions) };
  }
  const asked = new Map<number, (grown: Grown['grown']) => void>();
  port.on('message', (message: unknown) => {
    if (!isRecord(message) || !isRecord(message['grown'])) return;
    const grown = message['grown'] as Grown['grown'];
    asked.get(grown.id)?.(grown);
    asked.delete(grown.id);
  });
  let next = 0;
  /** The parent asked for room for `total` bytes, or (null) whether anything may be stored. */
  const ask = async (total: number | null) => {
    const id = (next += 1);
    const grown = await new Promise<Grown['grown']>((resolve) => {
      asked.set(id, resolve);
      port.postMessage(
        (total === null ? { check: { id } } : { grow: { id, total } }) satisfies Progress
      );
    });
    if ('refused' in grown) throw new StoreRefusal(grown.refused.status, grown.refused.message);
    return grown.room;
  };
  const { aside } = job;
  const { name, fileName, content } = 'form' in job.upload ? formText(job.upload.form) : job.upload;
  let written = 0;
  const stored = await storeUpload(
    name,
    fileName,
    content,
    (text) => parseUpload(text, ontologyTerms()),
    {
      aside,
      room: 0,
      more: async (total) => {
        await holdAt('writing');
        return ask(total);
      },
      check: async () => {
        await ask(null);
      },
      keepAside: true,
      ready: (kept) =>
        port.postMessage({
          ready: { summary: kept.summary, warnings: kept.warnings },
        } satisfies Progress),
      wrote: (bytes) => (written = bytes),
    }
  );
  await holdAt('stored');
  return { kept: { summary: stored.summary, warnings: stored.warnings }, written };
}

if (!isMainThread && parentPort && isJob(workerData)) {
  const port = parentPort;
  const job = workerData;
  if (job.kind === 'custom-psicquic-answers')
    // Each answer as it comes, whichever read's, until the parent stops the worker.
    port.on('message', (ask: unknown) => {
      if (!isServiceAsk(ask)) return;
      // The spec's hold, before the answer is read.
      if (ask.hold.includes('started'))
        void holder(ask.hold, port)('started').then(() => port.postMessage(serviceEntity(ask)));
      else port.postMessage(serviceEntity(ask));
    });
  else {
    const answer = (outcome: Outcome) => {
      port.postMessage(outcome);
      // The spec's worker that answers and does not end: listening, until stopped.
      if (job.hold.includes('answered')) port.on('message', () => undefined);
    };
    work(job, port).then(answer, (failure: unknown) => answer(outcomeOf(failure)));
  }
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
  readonly #places: () => number;
  constructor(busy: string, places: () => number) {
    this.#busy = busy;
    this.#places = places;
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
    if (this.#running >= this.#places()) {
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

const services = new Lane(
  "Too many custom PSICQUIC services' answers are being read; try again shortly",
  () => workerLimits.services
);
const uploads = new Lane(
  'Too many uploads are being read; try again shortly',
  () => workerLimits.workers
);
const reads = new Lane(
  'Too many large tokens are being read; try again shortly',
  () => workerLimits.readers
);

/** Workers started and not yet ended, whether or not they have answered. */
let alive = 0;

/** Uploads and large token reads waiting for a place, and running, and the workers alive: for the spec. */
export const workersNow = () => ({
  uploadsWaiting: uploads.waiting,
  uploadsRunning: uploads.running,
  readsWaiting: reads.waiting,
  readsRunning: reads.running,
  servicesWaiting: services.waiting,
  servicesRunning: services.running,
  alive,
});

/** Why a worker is stopped before it answered: its heap or its time, as a job of its kind is answered. */
interface Stops {
  heap: Outcome;
  time: Outcome;
}

/**
 * A worker's end: its answer; or, stopped before it answered, why (its heap
 * or its time, as `stops` answers them; VisitorGone; the worker's own
 * failure); and the upload as it would be kept, if the worker said so first.
 */
type Ended = { ready: UploadKept | undefined } & (
  { stopped: false; outcome: Outcome } | { stopped: true; outcome: Outcome | Error }
);

/**
 * A worker's run, settled by its answer (the worker then stopped, whether or
 * not it would have ended) or, once it has ended, by why it was stopped
 * first: its heap or its time (`stops`), its visitor gone, or its failure.
 * `grow` answers the worker's requests for room, and `check` whether
 * anything may be stored (each throwing the store's refusal). The time
 * limit holds until the answer has come, however the worker spends it.
 */
function run(
  job: Job,
  told: (worker: HeldWorker) => void,
  gone: AbortSignal,
  stops: Stops,
  heapMb: number,
  grow: (total: number) => Promise<number> = () => Promise.resolve(0),
  check: () => void = () => undefined
): Promise<Ended> {
  return new Promise<Ended>((resolve) => {
    const form =
      job.kind === 'custom-interactors-upload' && 'form' in job.upload ? job.upload.form : null;
    const worker = new Worker(new URL(import.meta.url), {
      workerData: job,
      resourceLimits: { maxOldGenerationSizeMb: heapMb },
      // A form's body is handed over, not copied (handedOver).
      ...(form && form.body.buffer instanceof ArrayBuffer
        ? { transferList: [form.body.buffer] }
        : {}),
    });
    alive += 1;
    worker.once('exit', () => (alive -= 1));
    let settled = false;
    let ready: UploadKept | undefined;
    let stopped: Outcome | Error | undefined;
    const finish = () => {
      settled = true;
      clearTimeout(timer);
      gone.removeEventListener('abort', left);
    };
    const stop = (why: Outcome | Error) => {
      if (settled || stopped) return;
      stopped = why;
      void worker.terminate();
    };
    const timer = setTimeout(() => stop(stops.time), workerLimits.ms);
    const left = () => stop(new VisitorGone());
    gone.addEventListener('abort', left, { once: true });
    worker.on('message', (message: Outcome | Progress) => {
      if (settled || stopped) return;
      if ('held' in message) {
        const point = message.held;
        told({
          point,
          release: () => worker.postMessage({ release: point }),
          timeUp: () => stop(stops.time),
        });
        return;
      }
      if ('ready' in message) {
        ready = message.ready;
        return;
      }
      if ('grow' in message || 'check' in message) {
        const { id } = 'grow' in message ? message.grow : message.check;
        const asked =
          'grow' in message
            ? grow(message.grow.total)
            : Promise.resolve().then(() => {
                check();
                return 0;
              });
        asked.then(
          (room) => worker.postMessage({ grown: { id, room } } satisfies Grown),
          (failure: unknown) => {
            if (
              !(failure instanceof StoreRefusal) ||
              (failure.status !== 429 && failure.status !== 503)
            )
              return stop(failure instanceof Error ? failure : new Error(String(failure)));
            const refused = { status: failure.status, message: failure.message };
            worker.postMessage({ grown: { id, refused } } satisfies Grown);
          }
        );
        return;
      }
      // Answered: settled now, whether or not the worker goes on to end.
      finish();
      void worker.terminate();
      resolve({ outcome: message, ready, stopped: false });
    });
    worker.once('error', (failure: Error & { code?: string }) => {
      if (settled) return;
      stopped ??= failure.code === 'ERR_WORKER_OUT_OF_MEMORY' ? stops.heap : failure;
    });
    worker.once('exit', () => {
      if (settled) return;
      finish();
      const outcome = stopped ?? new Error('a custom interactors worker ended with no answer');
      resolve({ outcome, ready, stopped: true });
    });
  });
}

/** An outcome that is not the one asked for, thrown as what it is. */
function thrown(outcome: Outcome | Error): Error {
  if (outcome instanceof Error) return outcome;
  if ('upload' in outcome) {
    const { exception, javaMessage, messages } = outcome.upload;
    return new UploadRefusal(exception, javaMessage, messages);
  }
  if ('store' in outcome) return new StoreRefusal(outcome.store.status, outcome.store.message);
  if ('javaAnswer' in outcome)
    return new JavaAnswerFailure(outcome.javaAnswer.message, outcome.javaAnswer.nullPointer);
  if ('formRefused' in outcome) return new FormRefusal(outcome.formRefused);
  if ('mitab' in outcome) {
    const { kind, message, javaMessage } = outcome.mitab;
    return new MitabError(kind, message, javaMessage);
  }
  if ('numberFormat' in outcome) return new JavaNumberFormat(outcome.numberFormat);
  if ('failed' in outcome)
    return new Error(`a custom interactors worker failed: ${outcome.failed}`);
  return new Error('a custom interactors worker answered another job');
}

const seconds = () => `${String(workerLimits.ms / 1000)} s`;

/**
 * The bytes of a token's file a stopped worker put in place, or null: the
 * worker leaves its file aside once linked (keepAside), so the file aside
 * and the token's file being one file is the worker's own, put in place
 * whole; anything else at the token's name another's.
 */
async function inPlace(dir: string, aside: string, token: string): Promise<number | null> {
  // As BigInts: an inode past 2^53 is not one Number can tell from its neighbour.
  const [mine, there] = await Promise.all(
    [aside, `${token}.json`].map((name) =>
      lstat(path.join(dir, name), { bigint: true }).catch(() => null)
    )
  );
  if (!mine || mine.ino !== there?.ino || mine.dev !== there.dev) return null;
  return Number(there.size);
}

/**
 * A form's body as a worker may be handed it: the request's own bytes when
 * they are a whole buffer of their own (a large body, which Buffer.concat
 * allocates apart), else a copy (a small one, which may share Node's pool,
 * whose buffer must never be handed over).
 */
export function handedOver(body: Buffer): Uint8Array {
  return body.byteOffset === 0 &&
    body.buffer instanceof ArrayBuffer &&
    body.buffer.byteLength === body.length
    ? new Uint8Array(body.buffer)
    : new Uint8Array(body);
}

/**
 * The upload kept, as storeUpload keeps it (a stored copy, or the content
 * parsed and stored), on a worker: its text, or a form's body, which the
 * worker reads first (formText); its refusals thrown as the parser's
 * UploadRefusal (Java's exceptions reading a form among them), a form's
 * FormRefusal and the store's StoreRefusal; VisitorGone when `gone`
 * aborts first, its place freed and its worker stopped. Its file takes room
 * in the store as it grows (reserveRoom), `allow` asked first each time and
 * throwing its refusal (the endpoint's quota for the client); `check` is
 * asked, no stored copy found, before the upload is parsed. A worker
 * stopped once its file was put in place is answered as what it kept.
 * `kept` is told the bytes of the file this upload put in place, however
 * it ends -- its visitor gone after the file was put in place among the
 * ways -- and is not told of a stored copy, which puts nothing in place.
 */
export async function storeUploadApart(
  upload: TextUpload | { form: FormUpload },
  gone: AbortSignal = new AbortController().signal,
  {
    check = () => undefined,
    allow = () => undefined,
  }: { check?: () => void; allow?: (total: number) => void } = {},
  kept: (bytes: number) => void = () => undefined
): Promise<UploadKept> {
  // The spec's holds as the upload starts, before it waits for anything.
  const { at, held } = workerHolds;
  const leave = await uploads.enter(gone);
  const aside = `upload-${randomUUID()}.tmp`;
  const dir = settings.customInteractors();
  let written = 0;
  let release: ((written: number) => Promise<void>) | undefined;
  try {
    const reservation = await reserveRoom(aside);
    release = reservation.release;
    const job: UploadJob = {
      kind: 'custom-interactors-upload',
      upload,
      aside,
      hold: [...at],
    };
    const tooLarge = (what: string): Outcome => ({
      store: { status: 413, message: `The upload is too large to read: it took more than ${what}` },
    });
    const ended = await run(
      job,
      held,
      gone,
      { heap: tooLarge(`${String(workerLimits.heapMb)} MB`), time: tooLarge(seconds()) },
      workerLimits.heapMb,
      async (total) => {
        allow(total);
        return reservation.grow(total);
      },
      check
    );
    if (!ended.stopped) {
      if (!('kept' in ended.outcome)) throw thrown(ended.outcome);
      written = ended.outcome.written;
      return ended.outcome.kept;
    }
    // Stopped after its file was put in place: the upload is kept, and
    // answered so, or, its visitor gone, counted as kept all the same.
    const bytes = ended.ready && dir ? await inPlace(dir, aside, ended.ready.summary.token) : null;
    if (bytes !== null && ended.ready) {
      written = bytes;
      if (!(ended.outcome instanceof VisitorGone)) return ended.ready;
    }
    throw thrown(ended.outcome);
  } finally {
    // The worker has ended, or has answered and has nothing more to write:
    // its file aside, linked into place or left by a stop, is removed as its
    // room is given back (release), or alone when no room was reserved.
    // Whatever that does, the file kept is counted and the place given up,
    // and a failure to give the room back is logged, never the answer.
    try {
      if (release)
        await release(written).catch((failure: unknown) => {
          console.error(
            `[content-node] an upload's room was not given back: ${failure instanceof Error ? failure.message : String(failure)}`
          );
        });
      else if (dir) await rm(path.join(dir, aside), { force: true }).catch(() => undefined);
    } finally {
      if (written > 0) kept(written);
      leave();
    }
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
  // The spec's holds as the read starts, before it waits for anything.
  const { at, held } = workerHolds;
  const leave = await reads.enter(gone);
  try {
    const tooLarge = (what: string): Outcome => ({
      store: { status: 503, message: `The token is too large to read: it took more than ${what}` },
    });
    const ended = await run(
      {
        kind: 'custom-interactors-read',
        token,
        accessions,
        hold: [...at],
      },
      held,
      gone,
      { heap: tooLarge(`${String(workerLimits.readHeapMb)} MB`), time: tooLarge(seconds()) },
      workerLimits.readHeapMb
    );
    if (ended.stopped || !('answer' in ended.outcome)) throw thrown(ended.outcome);
    return ended.outcome.answer;
  } finally {
    leave();
  }
}

/**
 * A custom PSICQUIC service's answer for one accession, as
 * InteractionClusterImpl.getInteractionFromCustomPsicquic makes it: read as
 * psimitab reads it, clustered and scored with the generic client, as a
 * registry resource's details are; then written as the answer's entity, its
 * ids from the ask's, with its size in UTF-8 and the next id. Java's
 * exceptions on reading and scoring the data come back as themselves
 * (MitabError, JavaNumberFormat); its writer's (JavaAnswerFailure) as
 * `unwritten`, which Java meets only once every accession has been read.
 */
function serviceEntity({ accession, content, id }: ServiceAsk): Outcome {
  let details: AnswerInteraction[];
  try {
    const text = Buffer.from(content.buffer, content.byteOffset, content.length).toString('utf8');
    const { databases } = clientFor(GENERIC);
    details = detailsOf(
      accession,
      GENERIC,
      clusterInteractions(readMitab(text), databases),
      ontologyTerms()
    );
  } catch (failure) {
    return outcomeOf(failure);
  }
  try {
    const { json, next } = entityJson(accession, details, CUSTOM, id);
    const entity = json ?? '';
    return { entity, bytes: Buffer.byteLength(entity), next };
  } catch (failure) {
    if (!(failure instanceof JavaAnswerFailure)) return outcomeOf(failure);
    return { unwritten: { message: failure.message, nullPointer: failure.nullPointer } };
  }
}

/** A read's deadline passed while it waited for a worker, or while a worker read for it. */
export class ServiceTimedOut extends Error {
  constructor() {
    super('the read timed out');
  }
}

/** A long-lived worker for custom PSICQUIC services' answers, and its answer awaited. */
interface PooledWorker {
  readonly worker: Worker;
  /** Why it answers no more, once it does not. */
  ended: Error | undefined;
  /** The answer awaited, and who is told of its hold (workerHolds.held, taken with the ask). */
  waiting:
    | {
        answered: (outcome: Outcome) => void;
        failed: (why: Error) => void;
        told: (worker: HeldWorker) => void;
      }
    | undefined;
  idle: NodeJS.Timeout | undefined;
}

/** Workers free for the next answer, most recently used last. */
const idleServices: PooledWorker[] = [];
/** Service workers started and not yet stopped. */
let servicesAlive = 0;

const answerTooLarge = (what: string) =>
  new StoreRefusal(413, `The answer is too large to read: it took more than ${what}`);

/** Stops a worker for good, failing the answer it reads, if any, with `why`. */
function stopService(pooled: PooledWorker, why: Error) {
  if (pooled.ended) return;
  pooled.ended = why;
  clearTimeout(pooled.idle);
  const at = idleServices.indexOf(pooled);
  if (at >= 0) idleServices.splice(at, 1);
  servicesAlive -= 1;
  void pooled.worker.terminate();
  pooled.waiting?.failed(why);
  pooled.waiting = undefined;
}

/** A new worker for services' answers, its heap bounded (serviceHeapMb, the 413 past it). */
function startService(): PooledWorker {
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { kind: 'custom-psicquic-answers' } satisfies ServiceJob,
    resourceLimits: { maxOldGenerationSizeMb: workerLimits.serviceHeapMb },
  });
  alive += 1;
  servicesAlive += 1;
  const pooled: PooledWorker = { worker, ended: undefined, waiting: undefined, idle: undefined };
  worker.on('message', (message: unknown) => {
    if (isHeld(message)) {
      if (pooled.ended) return;
      const point = message.held;
      pooled.waiting?.told({
        point,
        release: () => worker.postMessage({ release: point }),
        timeUp: () => stopService(pooled, answerTooLarge(seconds())),
      });
      return;
    }
    if (!isOutcome(message)) return;
    pooled.waiting?.answered(message);
    pooled.waiting = undefined;
  });
  worker.once('error', (failure: Error & { code?: string }) =>
    stopService(
      pooled,
      failure.code === 'ERR_WORKER_OUT_OF_MEMORY'
        ? answerTooLarge(`${String(workerLimits.serviceHeapMb)} MB`)
        : failure
    )
  );
  worker.once('exit', () => {
    alive -= 1;
    stopService(pooled, new Error('a custom PSICQUIC worker ended with no answer'));
  });
  return pooled;
}

/** A worker given back, kept for the next answer until idle for serviceIdleMs. */
function giveBack(pooled: PooledWorker) {
  if (pooled.ended) return;
  // An idle worker keeps no process alive (a script's, a spec's).
  pooled.worker.unref();
  idleServices.push(pooled);
  pooled.idle = setTimeout(
    () => stopService(pooled, new VisitorGone()),
    workerLimits.serviceIdleMs
  );
  pooled.idle.unref();
}

/**
 * A worker started ahead, as a read begins, while its first answer is
 * fetched: only when none is idle and fewer than `services` are alive, so
 * the workers never outnumber the places among them.
 */
function warmService() {
  if (idleServices.length > 0 || servicesAlive >= workerLimits.services) return;
  try {
    giveBack(startService());
  } catch {
    // Started again when an answer needs it, and its failure is that answer's.
  }
}

/**
 * One answer read on a worker, while it holds one of `services` places
 * (taken for the answer alone, not its read; past those waiting the 503):
 * an idle worker, or a new one. Its time is workerLimits.ms (past it the
 * 413); `stop` aborting stops it, `why` telling the reason; `told` is told
 * of its hold, if it holds. The worker is given back for the next answer
 * unless it was stopped.
 */
async function askService(
  ask: ServiceAsk,
  told: (worker: HeldWorker) => void,
  stop: AbortSignal,
  why: () => Error
): Promise<Outcome> {
  let leave: () => void;
  try {
    leave = await services.enter(stop);
  } catch (failure) {
    throw failure instanceof VisitorGone ? why() : failure;
  }
  let pooled: PooledWorker | undefined;
  try {
    pooled = idleServices.pop();
    if (pooled) {
      clearTimeout(pooled.idle);
      pooled.worker.ref();
    } else pooled = startService();
    const using = pooled;
    return await new Promise<Outcome>((resolve, reject) => {
      const stopped = () => stopService(using, why());
      const timer = setTimeout(
        () => stopService(using, answerTooLarge(seconds())),
        workerLimits.ms
      );
      const settle = () => {
        clearTimeout(timer);
        stop.removeEventListener('abort', stopped);
      };
      using.waiting = {
        told,
        answered: (outcome) => {
          settle();
          resolve(outcome);
        },
        failed: (failure) => {
          settle();
          reject(failure);
        },
      };
      stop.addEventListener('abort', stopped, { once: true });
      if (stop.aborted) {
        stopped();
        return;
      }
      using.worker.postMessage(
        ask,
        ask.content.buffer instanceof ArrayBuffer ? [ask.content.buffer] : []
      );
    });
  } finally {
    if (pooled) giveBack(pooled);
    leave();
  }
}

/**
 * One read of a custom PSICQUIC service. Each answer is handed over (not
 * copied, and not to be used here again) and read, clustered, scored and
 * written on a worker of the pool, which holds a place among `services`
 * for that answer alone, never for the read's fetches; a worker is started
 * ahead as the read begins. `entity` gives the accession's entity JSON
 * ('' for none) and its size in UTF-8, the ids counted across the read
 * here; or throws its failure as the worker gives it back (thrown), or
 * VisitorGone, ServiceTimedOut past `ends` (Date.now()'s clock), the 413
 * past the worker's heap or time, the 503 past those waiting. Java's
 * writer fails only once every accession is read: its failure is kept for
 * `written`, which throws the first. `close`, once the read has ended,
 * stops what it still waits for.
 */
export class ServiceReader {
  readonly #stop: AbortSignal;
  readonly #gone: AbortSignal;
  readonly #closed = new AbortController();
  #id = 1;
  #unwritten: JavaAnswerFailure | undefined;
  constructor(gone: AbortSignal, ends: number) {
    this.#gone = gone;
    this.#stop = AbortSignal.any([
      gone,
      AbortSignal.timeout(Math.max(1, ends - Date.now())),
      this.#closed.signal,
    ]);
    warmService();
  }

  async entity(accession: string, content: Buffer): Promise<{ json: string; bytes: number }> {
    const outcome = await askService(
      { accession, content: handedOver(content), id: this.#id, hold: [...workerHolds.at] },
      workerHolds.held,
      this.#stop,
      () =>
        this.#gone.aborted || this.#closed.signal.aborted
          ? new VisitorGone()
          : new ServiceTimedOut()
    );
    if ('entity' in outcome) {
      this.#id = outcome.next;
      return { json: outcome.entity, bytes: outcome.bytes };
    }
    if ('unwritten' in outcome) {
      this.#unwritten ??= new JavaAnswerFailure(
        outcome.unwritten.message,
        outcome.unwritten.nullPointer
      );
      return { json: '', bytes: 0 };
    }
    throw thrown(outcome);
  }

  written(): void {
    if (this.#unwritten) throw this.#unwritten;
  }

  close(): void {
    this.#closed.abort();
  }
}
