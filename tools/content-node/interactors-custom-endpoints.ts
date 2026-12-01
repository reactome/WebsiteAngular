/**
 * The custom interactors: the four uploads (spec 033 T023) and the read by
 * token (T022), as the Java ContentService's CustomInteractorsController,
 * CustomPsicquicController and TokenController answer them (content-service
 * 7b9eceb, interactor-core 1.1.5).
 *
 * **The uploads** -- /interactors/upload/tuple/{content,form,url} and
 * /interactors/upload/psicquic/url -- bind as Spring binds them (the body's
 * type, then `name`, then the body), then:
 * - **content**: the body, read in its charset, is the file;
 * - **form**: the multipart form's `file` (the 413 past UPLOAD_MAX_BYTES, as
 *   the multipart resolver words it), its type sniffed as Java sniffs it
 *   with Tika (tika-sniff; an empty file or one not taken as text is the
 *   415 with no message), read as UTF-8, under its file name;
 * - **url**: the file at the address the body gives, at the address Java
 *   makes of it (java-url: its file name, unless URLDecoder finds it
 *   encoded, encoded), fetched once by user-address-fetch (its 422, and its
 *   431 for too large), sniffed as a form's, under that file name;
 * - **psicquic/url**: the address only parsed, as Java parses it (its 422,
 *   and the 500 an ftp or file connection throws for a host it refuses),
 *   and registered with the `/` Java adds (custom-interactors-store).
 * An upload's token is the MD5 of its name and content; a re-upload is the
 * stored copy. The content is parsed and stored on a worker thread
 * (custom-interactors-worker), so a large one never holds the service's
 * thread, and answered as Java's TupleResult; the parser's refusals as
 * Java's GlobalExceptionHandler answers them.
 *
 * **Declared** (for T026), where Java takes any size, as often as it is
 * sent, on its request threads:
 * - every upload is held to UPLOAD_MAX_BYTES, as a form is in Java: the 413
 *   for content or an address's body past it (Java has no limit there);
 *   without a Content-Length, a form's 413 names no size;
 * - UPLOAD_RATE_PER_MINUTE uploads a minute from one client, nginx's
 *   X-Real-IP (never X-Forwarded-For, which a request sets itself), an IPv6
 *   address by its /64 (clientOf), then the 429 with Retry-After, before
 *   the body is read; an upload is counted only once nothing below refuses
 *   it, so a client retrying on their Retry-After spends none of its rate;
 * - UPLOADS_AT_ONCE_PER_CLIENT uploads (registrations among them) under way
 *   at once from one client, then the 429 with Retry-After, before the body
 *   is read: one client cannot hold the workers and the bytes below;
 * - UPLOAD_STORED_BYTES_PER_DAY of new token files a day from one client,
 *   the 429, and UPLOAD_STORED_BYTES_PER_DAY_TOTAL from all clients
 *   together, the 503 (a stored copy counts nothing and is never refused
 *   by them; a file kept counts however the upload ended, its visitor gone
 *   among the ways): each with Retry-After, once no stored copy is found
 *   (before an upload is parsed or a registration written) when nothing
 *   is left, else as the file passes what is left, nothing kept; so with
 *   nothing left, an upload the parser would refuse (Java's 400 or 500) is
 *   that 429 or 503, and any refused upload has had its body read (or its
 *   address fetched) and a worker's place first, to know its token;
 * - Retry-After is the seconds until enough of what is counted stops being
 *   counted, or UNDER_WAY_RETRY_SECONDS (5) when only uploads under way
 *   stand in the way;
 * - uploads under way at once are bounded before their body is read: the
 *   workers and those waiting for one, and four times UPLOAD_MAX_BYTES of
 *   bodies (an upload by address at UPLOAD_MAX_BYTES), past either the 503
 *   with Retry-After;
 * - a parse past the worker's heap or its time (custom-interactors-worker),
 *   or a file past what node reads back (custom-interactors-store's bound),
 *   is the 413, nothing kept; more than two at once wait, and past twenty
 *   waiting it is the 503; a visitor gone stops their worker; a worker
 *   stopped after its file was put in place is answered as kept;
 * - a store at CUSTOM_INTERACTORS_MAX_BYTES makes room by removing the
 *   least recently read of its files, however recent (Java: only those
 *   unread for a week); the 503 only when nothing can be removed;
 * - a multipart body node cannot parse is the 500 without Java's nested
 *   detail (any multipart/* body is read first, as commons-fileupload does,
 *   so a broken one is the 500 before the 415);
 * - an address is fetched once, within user-address-fetch's bounds (T021).
 *
 * **The read by token**, /interactors/token/{token}: the interactors a
 * custom set holds. A token names one of two things in the store (custom-interactors-store):
 *
 * - **An upload's pairs**, answered from `byIdentifier`, each accession in
 *   turn as CustomInteractorManager does it: the identifier's stored set
 *   copied into a HashSet<CustomInteraction> (CustomResource.get), those
 *   whose stored A or B is the accession copied into another, each turned
 *   into interactor-core's Interaction -- its accessions and aliases given
 *   back as Interactor gives them (quotes removed, `-` no accession; an empty
 *   alias none, upper-cased by JDK 11, none when it is the accession) and
 *   the accession on side A when it is A's accession so given -- then sorted
 *   by score (a missing one first), stably, and reversed.
 * - **A custom PSICQUIC service**, asked live: for each accession in turn,
 *   the service's address followed by the accession as URLEncoder encodes it
 *   (no `interactor/`), fetched by user-address-fetch (the bounds node adds
 *   to an address a visitor gave), read, clustered and scored with the
 *   generic client, as a registry resource's details are; the first failure
 *   fails the answer, the 500 "Error querying your PSICQUIC Resource: "
 *   followed by Java's exception. A complete answer is kept by the PSICQUIC
 *   cache, keyed by the service's address.
 *
 * Both are written by psicquic-answer, as InteractionManager writes them:
 * `resource` the token, the URLs `custom`'s, and the entities in the order
 * of Java's HashMap of answers -- which is the accessions' HashSet order: the
 * same keys, put in the order that set gives them. An unknown token is the
 * envelope's 404.
 *
 * **Declared** (for T026), where Java fetches each accession in turn, live,
 * with no limit:
 * - a name resolving only inside is told as one that does not resolve
 *   (Java's UnknownHostException), not as `not a public address`, which
 *   would map internal names;
 * - a failure only node has is the same 500 told by its kind alone, never
 *   its detail (`not a public address`, `timed out`, `too large`,
 *   `certificate refused`, `too many redirects`, `scheme not allowed`,
 *   `unreadable`, `unreachable`, `cancelled`, `too busy`), the detail to the
 *   log: a reason naming what a name resolved to would let anyone probe the
 *   service's own network. Other connection failures than a refusal
 *   (EHOSTUNREACH, ECONNRESET, a connect timeout) are `unreachable`, where
 *   Java names its NoRouteToHostException or SocketException;
 * - an UnknownHostException names the host as the URL parser gives it
 *   (lower case, IDN as punycode), and a redirect's address as normalised;
 * - each fetch takes a place in the service's lane (PSICQUIC_PER_SERVER at
 *   once, PSICQUIC_QUEUE waiting, by origin, shared with the registry's
 *   services; one past the queue is `too busy`) and ends within
 *   PSICQUIC_TIMEOUT_MS;
 * - a read stops fetching at CUSTOM_PSICQUIC_REQUEST_MS (`timed out`), and
 *   as soon as its visitor has gone. Identical reads in flight share one
 *   (the cache's), which stops only when every visitor waiting for it has
 *   gone (sharedAnswer);
 * - a complete answer is kept a day in the PSICQUIC cache, by the service's
 *   address, within the registry answers' cap;
 * - TOKEN_READ_RATE_PER_MINUTE reads a minute from one client (as uploads
 *   are counted), then the 429; a large upload's file (TOKEN_APART; a
 *   registration's never) is read on a worker, one at a time, past its
 *   heap or time the 503.
 */
import { isIPv6 } from 'node:net';
import type { CustomPsicquicResource, TupleResult } from '../../projects/contract/interactors.ts';
import { type JsonMember, RawJson, javaError, nonEmptyJson, unexpectedFailure } from './answers.ts';
import {
  consumesProblem,
  plainIds,
  plainText,
  plainTextProblem,
  unreadableCharset,
} from './body.ts';
import { CUSTOM, pairsAnswer } from './custom-interactors-pairs.ts';
import { UploadRefusal } from './custom-interactors-parse.ts';
import {
  StoreRefusal,
  readToken,
  storePsicquic,
  tokenFileSize,
} from './custom-interactors-store.ts';
import {
  TOKEN_APART,
  type UploadKept,
  VisitorGone,
  readTokenApart,
  storeUploadApart,
  workerLimits,
} from './custom-interactors-worker.ts';
import type { Admitted, Answer, Endpoint, Request } from './endpoint.ts';
import { hashSetOf } from './java-text.ts';
import {
  type AnswerInteraction,
  JavaAnswerFailure,
  detailsJson,
  detailsOf,
} from './psicquic-answer.ts';
import { type Made, cacheKey, cachedAnswer } from './psicquic-cache.ts';
import { JavaNumberFormat, clientFor } from './psicquic-clients.ts';
import { clusterInteractions } from './psicquic-cluster.ts';
import { PsicquicFailure, enterLane, javaUrlEncode } from './psicquic-fetch.ts';
import { MitabError, readMitab } from './psicquic-mitab.ts';
import { ontologyTerms } from './psicquic-score.ts';
import { settings } from './settings.ts';
import { pathId, rawSegment, requiredString, servletParameters } from './spring.ts';
import { acceptedUpload } from './tika-sniff.ts';
import {
  JavaIllegalArgument as AddressIllegalArgument,
  addressToFetch,
  connectionRefusal,
  fileNameOf,
  javaUrl,
  registration,
} from './java-url.ts';
import { AddressRefusal, REFUSAL_REASONS, fetchUserAddress } from './user-address-fetch.ts';

/** InteractorConstant.GENERIC_CLIENT_FACTORY: no client has the name, so the generic one. */
const GENERIC = 'GENERIC';

/** A custom PSICQUIC service's failure, Java's exception as its message (the 500's after the prefix). */
class CustomPsicquicFailure extends Error {}
/** An IllegalArgumentException that escapes the reader (a blank line): its message is the 500's. */
class JavaIllegalArgument extends Error {}

/** A place in the service's lane none could be had for: its queue full. */
const TOO_BUSY = 'too busy';

/**
 * The bounds on one read's fetches: its own end (the visitor gone), and
 * when, CUSTOM_PSICQUIC_REQUEST_MS after it began, it stops fetching.
 */
interface Bounds {
  /** Every visitor waiting for this read has gone. */
  readonly gone: AbortSignal;
  readonly ends: number;
}

/** Whether the visitor has gone: asked afresh after each wait. */
const cancelled = (bounds: Bounds) => bounds.gone.aborted;

/**
 * The MITAB a custom service answers for one accession, read, or the
 * failure Java's would be. The fetch takes a place in the service's lane
 * (psicquic-fetch's, by origin, shared with the registry's services), ends
 * at PSICQUIC_TIMEOUT_MS or the read's own end, whichever is first, and
 * stops when the visitor has gone. A failure only node has is told by its
 * kind alone (AddressRefusal.publicReason); its detail is for the log.
 */
async function customMitab(address: string, bounds: Bounds) {
  const started = Date.now();
  const timeoutMs = Math.min(settings.psicquicTimeoutMs(), bounds.ends - started);
  if (cancelled(bounds)) throw new CustomPsicquicFailure(REFUSAL_REASONS.cancelled);
  if (timeoutMs <= 0) throw new CustomPsicquicFailure(REFUSAL_REASONS['timed out']);
  const waiting = AbortSignal.any([AbortSignal.timeout(timeoutMs), bounds.gone]);
  // One deadline for the wait for a place and the fetch together, as a registry fetch has.
  let leave: () => void = () => undefined;
  if (URL.canParse(address))
    try {
      leave = await enterLane(new URL(address).origin, waiting);
    } catch (caught) {
      if (!(caught instanceof PsicquicFailure)) throw caught;
      if (cancelled(bounds)) throw new CustomPsicquicFailure(REFUSAL_REASONS.cancelled);
      throw new CustomPsicquicFailure(waiting.aborted ? REFUSAL_REASONS['timed out'] : TOO_BUSY);
    }
  let content: Buffer;
  try {
    content = await fetchUserAddress(address, {
      timeoutMs: Math.max(1, timeoutMs - (Date.now() - started)),
      maxBytes: settings.uploadMaxBytes(),
      signal: bounds.gone,
    });
  } catch (caught) {
    if (!(caught instanceof AddressRefusal)) throw caught;
    if (!caught.javaException)
      console.warn(`[content-node] a custom PSICQUIC service's fetch refused: ${caught.message}`);
    throw new CustomPsicquicFailure(caught.javaException ?? caught.publicReason, { cause: caught });
  } finally {
    leave();
  }
  try {
    return readMitab(content.toString('utf8'));
  } catch (caught) {
    if (!(caught instanceof MitabError)) throw caught;
    if (caught.kind === 'blank') throw new JavaIllegalArgument(caught.message);
    throw new CustomPsicquicFailure(`psidev.psi.mi.tab.PsimiTabException: ${caught.javaMessage}`);
  }
}

/**
 * InteractionClusterImpl.getInteractionFromCustomPsicquic: each accession in
 * turn, its details as a registry resource's, with the generic client.
 */
async function customPsicquic(url: string, accessions: string[], bounds: Bounds) {
  const { databases } = clientFor(GENERIC);
  const answered: [string, AnswerInteraction[]][] = [];
  for (const accession of accessions) {
    const lines = await customMitab(`${url}${javaUrlEncode(accession)}`, bounds);
    const clusters = clusterInteractions(lines, databases);
    answered.push([accession, detailsOf(accession, GENERIC, clusters, ontologyTerms())]);
  }
  return answered;
}

/** One answer being made for every visitor waiting for it, and how many still are. */
interface Shared {
  readonly stop: AbortController;
  waiters: number;
}
const sharing = new Map<string, Shared>();

/** How many shared reads are in flight: for the spec, which shows none is left behind. */
export function sharedReads(): number {
  return sharing.size;
}

/** The most times a visitor still waiting asks again for an answer others' going stopped. */
const ASK_AGAIN = 3;

/**
 * The cache's answer for `key`, made by `make` once for every visitor
 * asking for it at once (cachedAnswer shares it). The making stops only
 * when every visitor waiting for it has gone: one going is no longer
 * counted, and the last going stops it. A stopped making is never kept
 * (cachedAnswer keeps only an answer), and a visitor still there whose
 * answer it was meant to be (one arriving as the last one left) asks again.
 */
async function sharedAnswer(
  key: string,
  gone: AbortSignal,
  make: (stop: AbortSignal) => Promise<Made>
): Promise<string> {
  // Asked afresh at each use: the visitor may go during any wait.
  const isGone = () => gone.aborted;
  for (let attempt = 1; ; attempt += 1) {
    // Gone before it could count in (while its token was read): it shares nothing,
    // since a listener added to a signal already aborted is never called.
    if (isGone()) throw new CustomPsicquicFailure(REFUSAL_REASONS.cancelled);
    const found = sharing.get(key);
    const mine: Shared = found ?? { stop: new AbortController(), waiters: 0 };
    if (!found) sharing.set(key, mine);
    mine.waiters += 1;
    const forget = () => {
      if (sharing.get(key) === mine) sharing.delete(key);
    };
    const leave = () => {
      mine.waiters -= 1;
      if (mine.waiters > 0) return;
      mine.stop.abort();
      forget();
    };
    gone.addEventListener('abort', leave, { once: true });
    try {
      return await cachedAnswer(key, () => make(mine.stop.signal));
    } catch (failure) {
      const stoppedForOthers =
        !isGone() &&
        failure instanceof CustomPsicquicFailure &&
        failure.message === REFUSAL_REASONS.cancelled;
      if (stoppedForOthers && attempt < ASK_AGAIN) continue;
      throw failure;
    } finally {
      if (!isGone()) {
        gone.removeEventListener('abort', leave);
        mine.waiters -= 1;
        if (mine.waiters === 0) forget();
      }
    }
  }
}

/** An upload's token, the MD5 of its name and content; a registration's is `PSI-` and a number. */
const UPLOAD_TOKEN = /^[0-9a-f]{32}$/;

/** The start of an answer written for no resource, which a token's own replaces. */
const NO_RESOURCE = '{"resource":""';

/** The answer for a token's accessions, or null for an unknown token. */
async function tokenAnswer(
  token: string,
  accessions: string[],
  gone: AbortSignal
): Promise<string | null> {
  // A large upload's file is read and answered on a worker, never on the service's thread.
  // Only an upload's (its token an MD5): a registration is read here, as any other.
  const size = UPLOAD_TOKEN.test(token) ? await tokenFileSize(token) : null;
  if (size !== null && size >= TOKEN_APART.bytes) return readTokenApart(token, accessions, gone);
  const stored = await readToken(token);
  if (stored === null) return null;
  if (stored.kind === 'pairs') return pairsAnswer(token, stored, accessions);
  // Kept for the address, whichever token names it: written for none, then this one's.
  const body = await sharedAnswer(
    cacheKey('custom', stored.url, accessions),
    gone,
    async (stop) => {
      const bounds = { gone: stop, ends: Date.now() + settings.customPsicquicRequestMs() };
      return {
        body: detailsJson('', await customPsicquic(stored.url, accessions, bounds), CUSTOM),
        complete: true,
      };
    }
  );
  return detailsJson(token, []).slice(0, -1) + body.slice(NO_RESOURCE.length);
}

/**
 * A POST's accessions as the controller reads them: text/plain only, the
 * body split and trimmed into a HashSet, whose order is Java's. The answer,
 * when the request is refused.
 */
function postedAccessions(request: Request) {
  const contentType = request.get?.('content-type');
  const problem = plainTextProblem(contentType);
  if (problem) return { answer: javaError(request, 415, 'UNSUPPORTED_MEDIA_TYPE', problem) };
  if (request.tooLarge)
    return {
      answer: javaError(request, 413, 'PAYLOAD_TOO_LARGE', 'More than 10MB of accessions'),
    };
  if (!Buffer.isBuffer(request.body) || request.body.length === 0)
    return {
      answer: javaError(
        request,
        422,
        'UNPROCESSABLE_ENTITY',
        'Required request body is missing: public org.reactome.server.service.model.interactors.Interactors org.reactome.server.service.controller.interactors.TokenController.getInteractors(java.lang.String,java.lang.String) throws org.reactome.server.interactors.exception.CustomPsicquicInteractionClusterException'
      ),
    };
  const text = plainText(request.body, contentType);
  if (text === undefined)
    return {
      answer: javaError(request, 415, 'UNSUPPORTED_MEDIA_TYPE', unreadableCharset(contentType)),
    };
  return { accessions: [...hashSetOf(plainIds(text)).keys()] };
}

/** A failure as GlobalExceptionHandler answers it, or thrown on as unexpected. */
function failureAnswer(request: Request, failure: unknown) {
  if (failure instanceof CustomPsicquicFailure)
    return javaError(
      request,
      500,
      'INTERNAL_SERVER_ERROR',
      `Error querying your PSICQUIC Resource: ${failure.message}`
    );
  if (failure instanceof JavaAnswerFailure && failure.nullPointer)
    return unexpectedFailure(request);
  if (
    failure instanceof JavaAnswerFailure ||
    failure instanceof JavaIllegalArgument ||
    failure instanceof JavaNumberFormat
  )
    return javaError(request, 500, 'INTERNAL_SERVER_ERROR', failure.message);
  if (failure instanceof StoreRefusal)
    return javaError(request, failure.status, failure.reason, failure.message);
  if (failure instanceof VisitorGone) return goneAnswer(request);
  throw failure;
}

/** The answer to a visitor who has gone, which nobody reads. */
const goneAnswer = (request: Request) =>
  javaError(request, 503, 'SERVICE_UNAVAILABLE', 'The request was given up');

// ------------------------------------------------------------- the uploads

/**
 * The visitor's end: aborted when the connection closes before the answer
 * is written (nginx's own timeout among the ways), or has closed already.
 */
function visitorGone(request: Request): AbortSignal {
  const gone = new AbortController();
  request.res?.on('close', () => {
    if (!request.res?.writableFinished) gone.abort();
  });
  // Gone already, before the listener: its close has been and will not come again.
  if (request.res?.closed === true || request.socket?.destroyed === true) gone.abort();
  return gone.signal;
}

/**
 * The client a request is counted against: nginx's X-Real-IP, which nginx
 * sets from the connection; never X-Forwarded-For, which a request can set
 * itself. An IPv6 address is counted by its /64, the block one subscriber
 * is usually given, so that a client cannot pass the rate by taking
 * another of its own addresses (an IPv4 address mapped into IPv6 as that
 * IPv4 address). A request without it (one that did not come through
 * nginx) is counted with every other such request.
 */
export function clientOf(request: Request): string {
  const real = (request.get?.('x-real-ip') ?? '').trim();
  const address = (real.split('%')[0] ?? '').toLowerCase();
  if (!isIPv6(address)) return real;
  const groups = ipv6Groups(address);
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff)
    return [groups[6] ?? 0, groups[7] ?? 0]
      .flatMap((group) => [group >> 8, group & 0xff])
      .join('.');
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(':')}::/64`;
}

/** An IPv6 address's eight groups (one net.isIPv6 takes): `::` filled in, an IPv4 tail as two. */
function ipv6Groups(address: string): number[] {
  const groups = (part: string) =>
    part === ''
      ? []
      : part.split(':').flatMap((group) => {
          if (!group.includes('.')) return [parseInt(group, 16)];
          const [a = 0, b = 0, c = 0, d = 0] = group.split('.').map(Number);
          return [(a << 8) | b, (c << 8) | d];
        });
  const [head = '', tail = ''] = address.split('::');
  const front = groups(head);
  const back = address.includes('::') ? groups(tail) : [];
  return [...front, ...Array<number>(8 - front.length - back.length).fill(0), ...back];
}

/** Requests counted in the last minute, by client: when each came, each client's list oldest first. */
class Rate {
  // A Map keeps the order keys were set in: a client counted is moved to
  // the end, so those not counted for a minute are at the front, and are
  // forgotten there without walking the rest.
  readonly #times = new Map<string, number[]>();
  readonly #limit: () => number;
  readonly #what: string;
  constructor(limit: () => number, what: string) {
    this.#limit = limit;
    this.#what = what;
  }

  /** How many clients are remembered: for the spec. */
  get clients(): number {
    return this.#times.size;
  }

  forget(): void {
    this.#times.clear();
  }

  /** The 429 for a client past the limit in the last minute, or undefined, the request counted. */
  refusal(request: Request): Answer | undefined {
    const client = clientOf(request);
    const now = Date.now();
    for (const [key, times] of this.#times) {
      if (now - (times.at(-1) ?? 0) < MINUTE_MS) break;
      this.#times.delete(key);
    }
    const limit = this.#limit();
    const times = (this.#times.get(client) ?? []).filter((time) => now - time < MINUTE_MS);
    if (times.length >= limit) {
      // Left where it is: its last count has not changed.
      this.#times.set(client, times);
      const wait = Math.max(1, Math.ceil(((times[0] ?? now) + MINUTE_MS - now) / 1000));
      return {
        ...javaError(
          request,
          429,
          'TOO_MANY_REQUESTS',
          `More than ${String(limit)} ${this.#what} a minute; try again shortly`
        ),
        headers: { 'Retry-After': String(wait) },
      };
    }
    times.push(now);
    this.#times.delete(client);
    this.#times.set(client, times);
    return undefined;
  }
}

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const uploadRate = new Rate(() => settings.uploadRatePerMinute(), 'uploads');
const tokenReadRate = new Rate(() => settings.tokenReadRatePerMinute(), 'token reads');

/**
 * The seconds a refusal asks a client to wait when only uploads under way
 * stand in its way (its own at once, the bytes under way, or what uploads
 * under way are writing against a day's count): they end within their
 * worker's time, most within seconds, so a few seconds, not a day.
 */
const UNDER_WAY_RETRY_SECONDS = 5;

/**
 * The whole seconds from `now` until `at`, which is always after it: a
 * minute counted is dropped once its start is a day old, so the start of
 * one still counted is less than a day ago, and Retry-After is at least 1.
 */
const secondsUntil = (at: number, now: number) => Math.ceil((at - now) / 1000);

/**
 * One day's count of new token files, kept by the minute: each minute's
 * bytes, oldest first, at most a day's 1,440 of them however many files
 * are kept (a file is counted from the start of its minute, so for up to a
 * minute less than a day); their running sum; and the bytes uploads under
 * way are writing.
 */
export class DayCount {
  // Each minute's start (ms) and bytes, oldest first: a day's 1,440 at
  // most, so dropping one from the front is cheap.
  readonly #minutes: [start: number, bytes: number][] = [];
  #sum = 0;
  writing = 0;

  /** The minutes held: for the spec, which shows they stay within a day's. */
  get minutes(): number {
    return this.#minutes.length;
  }

  /** The bytes kept in the last day, the minutes a day old dropped. */
  sum(now: number): number {
    for (let oldest = this.#minutes[0]; oldest !== undefined; oldest = this.#minutes[0]) {
      if (now - oldest[0] < DAY_MS) break;
      this.#sum -= oldest[1];
      this.#minutes.shift();
    }
    return this.#sum;
  }

  /** Whether nothing is counted: nothing kept in the last day, nothing being written. */
  empty(now: number): boolean {
    return this.sum(now) === 0 && this.writing === 0;
  }

  /** Counts `bytes` kept at `at` (now), the minutes a day old dropped first. */
  keep(at: number, bytes: number): void {
    this.sum(at);
    const start = at - (at % MINUTE_MS);
    const last = this.#minutes.at(-1);
    // The clock set back: counted with the latest minute, so they stay in order.
    if (last && start <= last[0]) last[1] += bytes;
    else this.#minutes.push([start, bytes]);
    this.#sum += bytes;
  }

  /**
   * The seconds until `needed` bytes more fit under `cap`: a few
   * (UNDER_WAY_RETRY_SECONDS) when only what uploads under way are writing
   * is in the way, else until enough of what was kept is a day old (the
   * whole day, when no wait would make it fit).
   */
  wait(cap: number, needed: number, now: number): number {
    let sum = this.sum(now);
    if (sum + needed <= cap) return UNDER_WAY_RETRY_SECONDS;
    for (const [start, bytes] of this.#minutes) {
      sum -= bytes;
      if (sum + needed <= cap) return secondsUntil(start + DAY_MS, now);
    }
    return secondsUntil((this.#minutes.at(-1)?.[0] ?? now) + DAY_MS, now);
  }
}

/** A day's count refusing more: its status, message and Retry-After. */
interface DayRefusal {
  status: 429 | 503;
  message: string;
  retryAfter: number;
}

/**
 * What has been stored in the last day, and what uploads under way are
 * writing: by each client (UPLOAD_STORED_BYTES_PER_DAY, the 429), so that
 * no one client can fill the store; and by all clients together
 * (UPLOAD_STORED_BYTES_PER_DAY_TOTAL, the 503), so that many clients
 * cannot have the store remove everyone else's least recently read files
 * (custom-interactors-store's makeRoom) faster than that a day. Clients
 * not counted for a day are forgotten from the front, as the rate forgets
 * them.
 */
class DailyStored {
  readonly #clients = new Map<string, DayCount>();
  #all = new DayCount();
  /** Counted afresh since the last `forget`: an upload begun before it counts nothing after. */
  #generation = 0;

  /** How many clients are remembered: for the spec. */
  get clients(): number {
    return this.#clients.size;
  }

  forget(): void {
    this.#clients.clear();
    this.#all = new DayCount();
    this.#generation += 1;
  }

  /** The client's count (a new one not yet remembered), those at the front counting nothing forgotten. */
  #client(client: string, now: number): DayCount {
    for (const [key, count] of this.#clients) {
      if (!count.empty(now)) break;
      this.#clients.delete(key);
    }
    return this.#clients.get(client) ?? new DayCount();
  }

  /** Remembers the client's count while it counts anything, at the end when `last`. */
  #save(client: string, count: DayCount, now: number, last = false): void {
    if (count.empty(now)) this.#clients.delete(client);
    else if (last || !this.#clients.has(client)) {
      this.#clients.delete(client);
      this.#clients.set(client, count);
    }
  }

  /**
   * The refusal of `needed` bytes more from the client, or undefined: past
   * its own day, the 429; past every client's together, the 503; each with
   * the seconds until it would fit (DayCount.wait).
   */
  limit(client: string, needed: number): DayRefusal | undefined {
    const now = Date.now();
    const mine = this.#client(client, now);
    const perClient = settings.uploadStoredBytesPerDay();
    if (mine.sum(now) + mine.writing + needed > perClient)
      return {
        status: 429,
        message: `More than ${String(perClient)} bytes of uploads stored a day from one client; try again later`,
        retryAfter: mine.wait(perClient, needed, now),
      };
    const total = settings.uploadStoredBytesPerDayTotal();
    if (this.#all.sum(now) + this.#all.writing + needed > total)
      return {
        status: 503,
        message: `More than ${String(total)} bytes of uploads stored a day from all clients together; try again later`,
        retryAfter: this.#all.wait(total, needed, now),
      };
    return undefined;
  }

  /**
   * One upload's or registration's count: `check` throws the store's
   * refusal when nothing is left today, its client's or everyone's (asked
   * once a stored copy has not been found, before the upload is parsed);
   * `allow` throws it before its file passes what is left (the first throw
   * is the last call that counts), the refusal kept in `refused` for its
   * answer; `end` counts the bytes it put in place. Forgotten meanwhile
   * (`forget`, the spec's), it counts nothing more.
   */
  begin(client: string) {
    let mine = 0;
    let ended = false;
    let refused: DayRefusal | undefined;
    const generation = this.#generation;
    const writing = (bytes: number) => {
      if (generation !== this.#generation) return;
      const now = Date.now();
      const count = this.#client(client, now);
      count.writing += bytes - mine;
      this.#all.writing += bytes - mine;
      mine = bytes;
      this.#save(client, count, now);
    };
    const refuse = (needed: number) => {
      refused = this.limit(client, needed);
      if (refused) throw new StoreRefusal(refused.status, refused.message);
    };
    return {
      check: () => {
        // Asked before anything is written: room for one byte more.
        if (!ended) refuse(1);
      },
      allow: (total: number) => {
        if (ended) return;
        refuse(total - mine);
        writing(total);
      },
      end: (written: number) => {
        if (ended) return;
        ended = true;
        writing(0);
        if (written <= 0 || generation !== this.#generation) return;
        const now = Date.now();
        const count = this.#client(client, now);
        count.keep(now, written);
        this.#all.keep(now, written);
        // Moved to the end: counted last.
        this.#save(client, count, now, true);
      },
      refused: () => refused,
    };
  }
}

/** A day's refusal in the envelope, with Retry-After. */
const dayRefusal = (request: Request, refused: DayRefusal): Answer => ({
  ...javaError(request, refused.status, REASONS[refused.status], refused.message),
  headers: { 'Retry-After': String(refused.retryAfter) },
});
const REASONS = { 429: 'TOO_MANY_REQUESTS', 503: 'SERVICE_UNAVAILABLE' } as const;

const dailyStored = new DailyStored();

/** Each client's uploads under way (UPLOADS_AT_ONCE_PER_CLIENT). */
const clientsUnderWay = new Map<string, number>();

/** Forgets every client's uploads, token reads and files stored: for the specs, each of which starts afresh. */
export function forgetUploadRate(): void {
  uploadRate.forget();
  tokenReadRate.forget();
  dailyStored.forget();
}

/** The clients the rates remember: for the spec, which shows they are forgotten. */
export const rememberedClients = () => ({
  uploads: uploadRate.clients,
  tokenReads: tokenReadRate.clients,
  stored: dailyStored.clients,
});

/**
 * The uploads under way, from before their body is read until their answer
 * has gone (or their visitor has): how many, and the bytes each may hold
 * in memory -- its body, or for an upload by address the file it fetches
 * -- counted at UPLOAD_MAX_BYTES unless its Content-Length says less.
 */
const underWay = { uploads: 0, bytes: 0 };

/**
 * The bytes uploads under way may hold at once, as a number of the largest
 * (UPLOAD_MAX_BYTES each): T023's review put an upload waiting for a
 * worker at up to six times its size in the service's memory (its body,
 * the text decoded, the form's copies; the body is now let go once
 * decoded), so four of 50 MB stay within about 1.2 GB, where twenty-two
 * once could wait. Smaller in the spec.
 */
export const uploadsUnderWay = { largest: 4 };

/** The uploads under way: for the spec, which shows each is let go. */
export const uploadsInFlight = () => ({ ...underWay });

/**
 * An upload let in before its body is read, or refused, its body never
 * read, in this order: with UPLOADS_AT_ONCE_PER_CLIENT of its uploads under
 * way already, the 429; past the uploads that may be under way at once (the
 * workers and those waiting for one) or the bytes they may hold, the 503;
 * and last, counted only when nothing else refuses it, past its client's
 * rate, the 429. `fetches`: an upload by address, which holds the file it
 * fetches, not its short body. What may be stored today is not asked here:
 * until the body is read, nobody knows whether it is a stored copy, which
 * no day's count refuses (it is asked once a copy is not found, before
 * the upload is parsed or the registration written).
 */
const admitUpload =
  (fetches = false) =>
  (request: Request): Admitted => {
    const client = clientOf(request);
    const clientNow = clientsUnderWay.get(client) ?? 0;
    if (clientNow >= settings.uploadsAtOncePerClient())
      return {
        ...javaError(
          request,
          429,
          'TOO_MANY_REQUESTS',
          `More than ${String(settings.uploadsAtOncePerClient())} upload at once from one client; try again when it has ended`
        ),
        headers: { 'Retry-After': String(UNDER_WAY_RETRY_SECONDS) },
      };
    const max = settings.uploadMaxBytes();
    const declared = Number(request.get?.('content-length'));
    const bytes =
      !fetches && Number.isSafeInteger(declared) && declared >= 0 ? Math.min(declared, max) : max;
    if (
      underWay.uploads >= workerLimits.workers + workerLimits.waiting ||
      underWay.bytes + bytes > uploadsUnderWay.largest * max
    )
      return {
        ...javaError(
          request,
          503,
          'SERVICE_UNAVAILABLE',
          'Too many uploads are being read; try again shortly'
        ),
        headers: { 'Retry-After': String(UNDER_WAY_RETRY_SECONDS) },
      };
    // Counted against the rate only once nothing else refuses it, so that a
    // client retrying on a Retry-After above spends none of its rate.
    const refused = uploadRate.refusal(request);
    if (refused) return refused;
    underWay.uploads += 1;
    underWay.bytes += bytes;
    clientsUnderWay.set(client, clientNow + 1);
    return () => {
      underWay.uploads -= 1;
      underWay.bytes -= bytes;
      const now = (clientsUnderWay.get(client) ?? 1) - 1;
      if (now > 0) clientsUnderWay.set(client, now);
      else clientsUnderWay.delete(client);
    };
  };

/** A token read let in before its body is read, or its client's 429. */
const admitTokenRead = (request: Request): Admitted =>
  tokenReadRate.refusal(request) ?? (() => undefined);

/**
 * A value as Jackson's UTF-8 generator writes it, which Spring's message
 * converter writes an answer with: JSON.stringify's, an escape's hex in
 * upper case, and every surrogate, paired or not, an escape of its own
 * (`😀`), as psicquic-answer writes its strings.
 */
const jacksonUtf8 = (value: unknown) =>
  JSON.stringify(value)
    .replace(/(\\+)u([0-9a-f]{4})/g, (match, slashes: string, hex: string) =>
      slashes.length % 2 ? `${slashes}u${hex.toUpperCase()}` : match
    )
    .replace(/[\ud800-\udfff]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).toUpperCase()}`);

/** A text member written as the converter writes it, for nonEmptyJson; none for null or empty. */
const text = (value: string | null | undefined) =>
  value ? new RawJson(jacksonUtf8(value)) : undefined;

/** A TupleResult as the service's NON_EMPTY mapper writes it: an empty name, file name or list left out. */
function tupleJson(stored: UploadKept): string {
  const { token, interactors, interactions, fileName, name } = stored.summary;
  type Summary = TupleResult['summary'];
  const summary: JsonMember<Summary>[] = [
    ['token', text(token)],
    ['interactors', interactors],
    ['interactions', interactions],
    ['fileName', text(fileName)],
    ['name', text(name)],
  ];
  return nonEmptyJson<TupleResult>([
    ['summary', new RawJson(nonEmptyJson<Summary>(summary))],
    [
      'warningMessages',
      stored.warnings.length > 0 ? new RawJson(jacksonUtf8(stored.warnings)) : undefined,
    ],
  ]);
}

/** A CustomPsicquicResource as the mapper writes it: its summary alone, the address never. */
function psicquicJson(token: string, name: string): string {
  type Summary = CustomPsicquicResource['summary'];
  return nonEmptyJson<CustomPsicquicResource>([
    [
      'summary',
      new RawJson(
        nonEmptyJson<Summary>([
          ['token', text(token)],
          ['name', text(name)],
        ])
      ),
    ],
  ]);
}

const json = (body: string): Answer => ({
  status: 200,
  serialised: body,
  type: 'application/json',
});

/** The exception classes GlobalExceptionHandler answers with their message, a 500 (IllegalArgumentException's and the catch-all's). */
const TUPLE_PARSER = 'org.reactome.server.interactors.tuple.exception.TupleParserException';
const PARSER = 'org.reactome.server.interactors.tuple.exception.ParserException';
const NULL_POINTER = 'java.lang.NullPointerException';

/**
 * An upload's failure as Java's GlobalExceptionHandler answers it: a
 * TupleParserException its ErrorInfo of every message (written by the
 * converter, so no `targets`), a ParserException the 400 of its message, a
 * NullPointerException "Something unexpected", any other (an
 * IllegalArgumentException, SuperCSV's own, an array index) the 500 of its
 * message; the store's refusals in its envelope.
 */
function uploadFailure(request: Request, failure: unknown): Answer {
  if (failure instanceof UploadRefusal) {
    if (failure.exception === TUPLE_PARSER) {
      const { url } = JSON.parse(String(javaError(request, 400, 'BAD_REQUEST', null).body)) as {
        url: string;
      };
      return {
        status: 400,
        serialised: `{"code":400,"reason":"BAD_REQUEST","url":${jacksonUtf8(url)},"messages":${jacksonUtf8(failure.messages ?? [])}}`,
        type: 'application/json',
      };
    }
    if (failure.exception === PARSER)
      return javaError(request, 400, 'BAD_REQUEST', failure.javaMessage);
    if (failure.exception === NULL_POINTER) return unexpectedFailure(request);
    return javaError(request, 500, 'INTERNAL_SERVER_ERROR', failure.javaMessage);
  }
  if (failure instanceof AddressIllegalArgument)
    return javaError(request, 500, 'INTERNAL_SERVER_ERROR', failure.message);
  if (failure instanceof StoreRefusal)
    return javaError(request, failure.status, failure.reason, failure.message);
  if (failure instanceof VisitorGone) return goneAnswer(request);
  throw failure;
}

/** A day's refusal, answered with its Retry-After, when that is what refused the upload. */
const quotaFailure = (request: Request, failure: unknown, refused: DayRefusal | undefined) =>
  refused && failure instanceof StoreRefusal && failure.status === refused.status
    ? dayRefusal(request, refused)
    : undefined;

/**
 * An upload's content stored (or found stored) and answered as Java's
 * TupleResult: parsed, scored with T009's ontology, and written on a worker
 * (custom-interactors-worker), never on the service's thread.
 */
async function stored(
  request: Request,
  name: string,
  fileName: string | null,
  content: string
): Promise<Answer> {
  const count = dailyStored.begin(clientOf(request));
  let written = 0;
  try {
    const kept = await storeUploadApart(
      name,
      fileName,
      content,
      visitorGone(request),
      { check: count.check, allow: count.allow },
      (bytes) => (written = bytes)
    );
    return json(tupleJson(kept));
  } catch (failure) {
    return quotaFailure(request, failure, count.refused()) ?? uploadFailure(request, failure);
  } finally {
    // Counted however it ended: its visitor gone after its file was put in place too.
    count.end(written);
  }
}

/** The request's parameters as the servlet has them, the query's: each name's values. */
const queryParameters = (request: Request) =>
  servletParameters(
    String(request.originalUrl ?? '')
      .split('?')
      .slice(1)
      .join('?')
  );

/**
 * A String request parameter as Spring binds it: its values joined by
 * commas, or undefined when there is none.
 */
function stringParameter(values: string[] | undefined): string | undefined {
  return values && values.length > 0 ? values.join(',') : undefined;
}

/** Spring's 422 for a missing @RequestBody of this controller method. */
const missingBody = (request: Request, method: string) =>
  javaError(
    request,
    422,
    'UNPROCESSABLE_ENTITY',
    `Required request body is missing: ${method} throws org.reactome.server.interactors.tuple.exception.ParserException`
  );

const CONTENT_METHOD =
  'public org.reactome.server.interactors.tuple.model.TupleResult org.reactome.server.service.controller.interactors.CustomInteractorsController.postFileContent(java.lang.String,java.lang.String)';
const URL_METHOD =
  'public org.reactome.server.interactors.tuple.model.TupleResult org.reactome.server.service.controller.interactors.CustomInteractorsController.postUrl(java.lang.String,java.lang.String)';
const PSICQUIC_METHOD =
  'public org.reactome.server.interactors.model.CustomPsicquicResource org.reactome.server.service.controller.interactors.CustomPsicquicController.registryPsicquicURL(java.lang.String,java.lang.String)';

/** The most an upload may hold: the 413 node gives past UPLOAD_MAX_BYTES (Java has no limit here). */
const tooLargeText = (request: Request) =>
  javaError(
    request,
    413,
    'PAYLOAD_TOO_LARGE',
    `Maximum upload size of ${String(settings.uploadMaxBytes())} bytes exceeded`
  );

/**
 * A text/plain upload's name and body as Spring binds them, in its order --
 * the body's type (415), the `name` parameter (400), the body (422) -- or
 * the answer that refuses it. Past UPLOAD_MAX_BYTES, node's 413.
 */
function textUpload(request: Request, method: string) {
  const contentType = request.get?.('content-type');
  const problem = plainTextProblem(contentType);
  if (problem) return { answer: javaError(request, 415, 'UNSUPPORTED_MEDIA_TYPE', problem) };
  const name = stringParameter(queryParameters(request).get('name'));
  if (name === undefined)
    return { answer: javaError(request, 400, 'BAD_REQUEST', requiredString('name')) };
  if (request.tooLarge) return { answer: tooLargeText(request) };
  if (!Buffer.isBuffer(request.body) || request.body.length === 0)
    return { answer: missingBody(request, method) };
  const body = plainText(request.body, contentType);
  if (body === undefined)
    return {
      answer: javaError(request, 415, 'UNSUPPORTED_MEDIA_TYPE', unreadableCharset(contentType)),
    };
  // Decoded: the bytes are not held while the upload waits for a worker.
  request.body = undefined;
  return { name, body };
}

/** Bytes read as IOUtils.toString(stream, UTF_8) reads them: Java's decoder, malformed input U+FFFD. */
const utf8Text = (bytes: Buffer) => plainText(bytes, 'text/plain;charset=UTF-8') ?? '';

/** isAcceptedContentType's 415: UnsupportedMediaTypeException, which has no message. */
const unsupported = (request: Request) => javaError(request, 415, 'UNSUPPORTED_MEDIA_TYPE', null);

/** /upload/tuple/content: the body is the file. */
async function contentUpload(request: Request): Promise<Answer> {
  const upload = textUpload(request, CONTENT_METHOD);
  if (upload.answer) return upload.answer;
  return stored(request, upload.name, null, upload.body);
}

/**
 * /upload/tuple/url: the file at the address the body gives, fetched once
 * by user-address-fetch (its bounds: public addresses only, certificates
 * checked, the size counted while reading, a timeout), at the address Java
 * makes of it -- its file name, unless already encoded, encoded -- and
 * stored under that file name.
 */
async function urlUpload(request: Request): Promise<Answer> {
  const upload = textUpload(request, URL_METHOD);
  if (upload.answer) return upload.answer;
  const address = upload.body;
  try {
    const fileName = fileNameOf(address);
    const fetched = addressToFetch(address, fileName, javaUrlEncode);
    const url = javaUrl(fetched);
    const httpRefused =
      url !== null && ['http', 'https'].includes(url.protocol) && connectionRefusal(url) !== null;
    if (url === null || httpRefused) return javaError(request, 422, 'UNPROCESSABLE_ENTITY', null);
    let content: Buffer;
    try {
      content = await fetchUserAddress(fetched, {
        timeoutMs: settings.uploadFetchTimeoutMs(),
        maxBytes: settings.uploadMaxBytes(),
        signal: visitorGone(request),
      });
    } catch (caught) {
      if (!(caught instanceof AddressRefusal)) throw caught;
      // The detail (what a name resolved to) is the log's, never the answer's.
      console.warn(`[content-node] an upload's address refused: ${caught.message}`);
      return javaError(request, caught.status, caught.reason, caught.javaMessage);
    }
    if (!acceptedUpload(content)) return unsupported(request);
    return await stored(request, upload.name, fileName, utf8Text(content));
  } catch (failure) {
    return uploadFailure(request, failure);
  }
}

/** The multipart resolver's 413, as Spring words it, for a request of this many bytes. */
function tooLargeForm(request: Request): Answer {
  const max = settings.uploadMaxBytes();
  const length = Number(request.get?.('content-length'));
  const nested = Number.isSafeInteger(length)
    ? `; nested exception is org.apache.commons.fileupload.FileUploadBase$SizeLimitExceededException: the request was rejected because its size (${String(length)}) exceeds the configured maximum (${String(max)})`
    : '';
  return javaError(
    request,
    413,
    'PAYLOAD_TOO_LARGE',
    `Maximum upload size of ${String(max)} bytes exceeded${nested}`
  );
}

/**
 * A multipart type's boundary as commons-fileupload 1.4's ParameterParser
 * reads it: the parameters split on whichever of `;` and `,` comes first,
 * names in lower case, quotes removed; undefined without one.
 */
function boundaryOf(contentType: string): string | undefined {
  const separator = [';', ',']
    .filter((c) => contentType.includes(c))
    .sort((a, b) => contentType.indexOf(a) - contentType.indexOf(b))[0];
  return separator
    ? contentType
        .split(separator)
        .slice(1)
        .map((parameter) => parameter.split('='))
        .find(([name]) => name?.trim().toLowerCase() === 'boundary')?.[1]
        ?.trim()
        .replace(/^"(.*)"$/s, '$1')
    : undefined;
}

/** The most bytes of a part's headers commons-fileupload 1.4 reads (its 10,240). */
const PART_HEADERS_MAX = 10_240;
/** What ends a part's headers: CRLFCRLF. */
const HEADERS_END = [0x0d, 0x0a, 0x0d, 0x0a];

/**
 * Where the headers of the part starting at `part` end (their CRLFCRLF's
 * first byte), as commons-fileupload 1.4's MultipartStream.readHeaders finds
 * it, or -1 when it does not within PART_HEADERS_MAX bytes (the body's end
 * among them). It matches byte by byte, and on any byte that does not
 * continue the match it starts again without trying that byte, so a CR
 * before the end hides it (`\r\r\n\r\n`); it reads on into the content.
 */
function partHeadersEnd(body: Buffer, part: number): number {
  let matched = 0;
  const last = Math.min(body.length, part + PART_HEADERS_MAX);
  for (let at = part; at < last; at += 1) {
    matched = body[at] === HEADERS_END[matched] ? matched + 1 : 0;
    if (matched === HEADERS_END.length) return at - matched + 1;
  }
  return -1;
}

/**
 * Walks a multipart body as commons-fileupload 1.4 walks it, telling
 * `onHeaders` each part's headers (from the byte after its delimiter's line
 * end to their CRLFCRLF, exclusive); true when it reads to the end, false
 * where it fails. It reads each delimiter by skipPreamble, which 1.4 never
 * stops using (FileItemIteratorImpl sets skipPreamble only to true): the
 * next `--boundary` anywhere, then a line end (CRLF, or LF alone) for a
 * part to follow; anything else is taken as the end, with no fault. Only a
 * part fails it: its headers not ended within 10,240 bytes (partHeadersEnd),
 * or its content not ended by a delimiter (CRLF `--boundary`): "Stream
 * ended unexpectedly". A part that is itself multipart (a form field of
 * type multipart/mixed) is not walked into. Each search starts past the
 * last, and a part's headers are looked for only within their 10,240
 * bytes, so the walk is linear in the body; nothing is kept.
 */
function walkMultipart(
  body: Buffer,
  boundary: string,
  onHeaders: (start: number, end: number) => void = () => undefined
): boolean {
  const delimiter = Buffer.from(`\r\n--${boundary}`, 'latin1');
  /** Where a part begins after the next `--boundary` from `from`, or null: no more parts. */
  const partAfter = (from: number): number | null => {
    const found = body.indexOf(delimiter.subarray(2), from);
    if (found < 0) return null;
    const at = found + delimiter.length - 2;
    if (body[at] === 0x0a) return at + 1;
    return body[at] === 0x0d && body[at + 1] === 0x0a ? at + 2 : null;
  };
  for (let part = partAfter(0); part !== null;) {
    const end = partHeadersEnd(body, part);
    if (end < 0) return false;
    onHeaders(part, end);
    const next = body.indexOf(delimiter, end + HEADERS_END.length);
    if (next < 0) return false;
    part = partAfter(next + 2);
  }
  return true;
}

/** A byte undici's form parser takes as a token's (formdata-parser's isToken). */
function isToken(c: number): boolean {
  return c > 0x20 && c < 0x7f && !'()<>@,;:\\"/[]?={}'.includes(String.fromCharCode(c));
}
const isBlank = (c: number) => c === 0x20 || c === 0x09;

/**
 * The attributes undici 7.30.1 (Node 24's) reads as `filename*` in one header
 * line, each [from, to) from its name to its value's end, read as its
 * parseMultipartFormDataHeaders and parseContentDispositionAttribute read
 * them: the header's name trimmed of blanks, in any case; the disposition
 * type a token; then attributes, each after an optional `;` and blanks, a
 * name of token bytes but `=` and `*`, an optional `*` (the extended form),
 * `=`, blanks, and a value: an extended one up to a blank, CR, LF or `;`; a
 * quoted one up to the next quote, with no escapes; else token bytes but
 * `;`. No `;` is needed between attributes, and an attribute it cannot read
 * ends the reading.
 */
function extendedFileNames(line: string): [number, number][] {
  const found: [number, number][] = [];
  const colon = line.indexOf(':');
  if (
    colon < 0 ||
    line
      .slice(0, colon)
      .replace(/^[ \t]+|[ \t]+$/g, '')
      .toLowerCase() !== 'content-disposition'
  )
    return found;
  let at = colon + 1;
  const skip = (taken: (c: number) => boolean) => {
    while (at < line.length && taken(line.charCodeAt(at))) at += 1;
  };
  skip(isBlank);
  skip(isToken);
  while (at < line.length) {
    if (line[at] === ';') at += 1;
    skip(isBlank);
    const name = at;
    skip((c) => isToken(c) && c !== 0x3d && c !== 0x2a);
    if (at === name) break;
    const attribute = line.slice(name, at).toLowerCase();
    const extended = line[at] === '*';
    if (extended) at += 1;
    if (line[at] !== '=') break;
    at += 1;
    skip(isBlank);
    if (extended) skip((c) => !isBlank(c) && c !== 0x0d && c !== 0x0a && c !== 0x3b);
    else if (line[at] === '"') {
      const close = line.indexOf('"', at + 1);
      if (close < 0) break;
      at = close + 1;
    } else skip((c) => isToken(c) && c !== 0x3b);
    if (extended && attribute === 'filename') found.push([name, at]);
  }
  return found;
}

/**
 * What an attribute undici reads as `filename*` becomes: a name nothing
 * reads, and a token value of the same length, so undici reads on from the
 * same place, takes `filename` as the file's name, and refuses no charset.
 */
const ignored = (length: number) => `x-ignored=${'x'.repeat(length - 'x-ignored='.length)}`;

/**
 * The body with each attribute undici would read as `filename*` (RFC 5987)
 * made one nothing reads, as commons-fileupload 1.4 ignores it: its
 * ParameterParser keeps it under its own name and getFileName asks only for
 * `filename`, so Java takes a part with only `filename*` for a field (no
 * file: "Required request part 'file' is not present") and one with both by
 * its `filename`, where undici takes `filename*` first (beta's Java service,
 * T024). Read by undici's own grammar (extendedFileNames), since undici is
 * what reads the body next, in each part's header lines (walkMultipart),
 * never its content; so `filename*` never chooses the file's name. Where
 * Java's ParameterParser splits the attributes otherwise (a quote escaped
 * by a backslash, which undici does not escape), the name is undici's
 * `filename` (declared), as it is for a folded header line, which Java
 * unfolds and undici reads as a header of its own (or refuses). Made in a
 * copy, only when there is one. For the spec.
 */
export function withoutExtendedFileNames(body: Buffer, contentType: string): Buffer {
  const boundary = boundaryOf(contentType);
  if (!boundary) return body;
  // Made at the first rename, in the walk's callback.
  const made: { copy: Buffer | null } = { copy: null };
  walkMultipart(body, boundary, (start, end) => {
    // No `*` in these headers, nothing to read.
    if (!body.subarray(start, end).includes(0x2a)) return;
    let line = start;
    for (const text of body.toString('latin1', start, end).split('\r\n')) {
      for (const [from, to] of extendedFileNames(text)) {
        made.copy ??= Buffer.from(body);
        made.copy.write(ignored(to - from), line + from, 'latin1');
      }
      line += text.length + 2;
    }
  });
  return made.copy ?? body;
}

/**
 * Whether commons-fileupload 1.4 fails to read a multipart body, where
 * Spring answers the 500 before any mapping. Its ParameterParser splits the
 * type's parameters on whichever of `;` and `,` comes first, names in lower
 * case; without a `boundary`, it fails ("no multipart boundary was
 * found"). Then the walk (walkMultipart) decides. Each verdict as
 * fixtures/MultipartProbe.java gives it on the deployed libraries.
 */
function multipartUnreadable(body: Buffer, contentType: string): boolean {
  const boundary = boundaryOf(contentType);
  return !boundary || !walkMultipart(body, boundary);
}

/**
 * /upload/tuple/form: the `file` part of a multipart form, its type sniffed
 * as Java sniffs it (tika-sniff), stored under its file name as
 * CommonsMultipartFile gives it (the part after the last `/` or `\`).
 */
async function formUpload(request: Request): Promise<Answer> {
  const contentType = (request.get?.('content-type') ?? '').trim();
  // The multipart resolver reads any multipart/* request before anything is
  // mapped (commons-fileupload's isMultipartContent): too large, the 413; a
  // body it cannot read, the 500; and only then the mapping's 415 for
  // anything but multipart/form-data.
  let form: FormData | undefined;
  if (/^multipart\//i.test(contentType)) {
    if (request.tooLarge) return tooLargeForm(request);
    const body = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    const unparsable = javaError(
      request,
      500,
      'INTERNAL_SERVER_ERROR',
      'Failed to parse multipart servlet request'
    );
    // Not a form: only whether commons-fileupload could read it matters, the 415 next.
    if (!/^multipart\/form-data(?![^;\s])/i.test(contentType)) {
      if (multipartUnreadable(body, contentType)) return unparsable;
    } else
      try {
        // A view of the body's bytes, not a copy of them (but where a
        // `filename*` is renamed).
        const read = withoutExtendedFileNames(body, contentType);
        const view =
          read.buffer instanceof ArrayBuffer
            ? new Uint8Array(read.buffer, read.byteOffset, read.length)
            : new Uint8Array(read);
        form = await new Response(view, { headers: { 'content-type': contentType } }).formData();
      } catch {
        return unparsable;
      }
    // Read: the bytes are not held while the upload waits for a worker.
    request.body = undefined;
  }
  const problem = consumesProblem(request.get?.('content-type'), [['multipart', 'form-data']]);
  if (problem || !form) return javaError(request, 415, 'UNSUPPORTED_MEDIA_TYPE', problem ?? null);
  // DefaultMultipartHttpServletRequest.getParameterValues: the form's values,
  // then the query's (MultipartProbe, on the deployed libraries).
  const fields = form.getAll('name').filter((value) => typeof value === 'string');
  const name = stringParameter([...fields, ...(queryParameters(request).get('name') ?? [])]);
  if (name === undefined) return javaError(request, 400, 'BAD_REQUEST', requiredString('name'));
  const file = form.getAll('file').find((value) => typeof value !== 'string');
  if (file === undefined)
    return javaError(
      request,
      500,
      'INTERNAL_SERVER_ERROR',
      "Required request part 'file' is not present"
    );
  const bytes = Buffer.from(await file.arrayBuffer());
  // Java's isEmpty() is its 415 too, and Tika takes no empty file as text.
  if (!acceptedUpload(bytes)) return unsupported(request);
  const fileName = file.name.slice(
    Math.max(file.name.lastIndexOf('/'), file.name.lastIndexOf('\\')) + 1
  );
  return stored(request, name, fileName, utf8Text(bytes));
}

/**
 * /upload/psicquic/url: a custom PSICQUIC service registered, its address
 * only parsed, as Java parses it (never fetched here), and stored with the
 * `/` Java adds to one without.
 */
async function psicquicUpload(request: Request): Promise<Answer> {
  const upload = textUpload(request, PSICQUIC_METHOD);
  if (upload.answer) return upload.answer;
  const taken = registration(upload.body);
  if (taken === 'unprocessable') return javaError(request, 422, 'UNPROCESSABLE_ENTITY', null);
  // An IllegalArgumentException or IndexOutOfBoundsException: GlobalExceptionHandler's 500 of its message.
  if (taken !== 'taken') return javaError(request, 500, 'INTERNAL_SERVER_ERROR', taken.illegal);
  const count = dailyStored.begin(clientOf(request));
  let written = 0;
  try {
    const service = await storePsicquic(upload.name, upload.body, {
      allow: count.allow,
      wrote: (bytes) => (written = bytes),
    });
    return json(psicquicJson(service.summary.token, service.summary.name));
  } catch (failure) {
    return quotaFailure(request, failure, count.refused()) ?? uploadFailure(request, failure);
  } finally {
    count.end(written);
  }
}

export const interactorsCustomEndpoints: Endpoint[] = [
  {
    path: '/ContentService/interactors/token/{token}',
    method: 'post',
    consumes: [['text', 'plain']],
    // T002's tuple upload on beta, which T018 converts.
    sample: '24f1b76d30f02fb8a20cfef93cf2cded',
    samplePath: { token: '24f1b76d30f02fb8a20cfef93cf2cded' },
    sampleBody: 'P04637,Q14204,Q13409',
    // Errors' `url` is the request's own, which differs between node and Java's host.
    differs: [/: \.url: /],
    admit: admitTokenRead,
    /**
     * The interactors a custom set holds for each accession: the Pathway
     * Browser's overlay of a visitor's own upload or PSICQUIC service.
     */
    handler: async (request) => {
      const posted = postedAccessions(request);
      if (posted.answer) return posted.answer;
      const token = pathId(rawSegment(request, 4));
      // The visitor gone (nginx's own timeout among the ways): no more fetches for them.
      const gone = visitorGone(request);
      try {
        const answer = await tokenAnswer(token, posted.accessions, gone);
        if (answer === null)
          return javaError(request, 404, 'NOT_FOUND', `Token [${token}] not found`);
        return { status: 200, serialised: answer, type: 'application/json' };
      } catch (failure) {
        return failureAnswer(request, failure);
      }
    },
  },
  {
    path: '/ContentService/interactors/upload/tuple/form',
    method: 'post',
    consumes: [['multipart', 'form-data']],
    // Read when the service is built: UPLOAD_MAX_BYTES as it is then.
    get bodyLimit() {
      return settings.uploadMaxBytes();
    },
    /** A custom interactor file uploaded as a form's `file`, under `name`: its token and summary. */
    admit: admitUpload(),
    handler: formUpload,
  },
  {
    path: '/ContentService/interactors/upload/tuple/content',
    method: 'post',
    consumes: [['text', 'plain']],
    // Read when the service is built: UPLOAD_MAX_BYTES as it is then.
    get bodyLimit() {
      return settings.uploadMaxBytes();
    },
    /** A custom interactor file sent as the body, under `name`: its token and summary. */
    admit: admitUpload(),
    handler: contentUpload,
  },
  {
    path: '/ContentService/interactors/upload/tuple/url',
    method: 'post',
    consumes: [['text', 'plain']],
    // Read when the service is built: UPLOAD_MAX_BYTES as it is then.
    get bodyLimit() {
      return settings.uploadMaxBytes();
    },
    /** A custom interactor file at the address the body gives, under `name`: its token and summary. */
    admit: admitUpload(true),
    handler: urlUpload,
  },
  {
    path: '/ContentService/interactors/upload/psicquic/url',
    method: 'post',
    consumes: [['text', 'plain']],
    // Read when the service is built: UPLOAD_MAX_BYTES as it is then.
    get bodyLimit() {
      return settings.uploadMaxBytes();
    },
    /** A custom PSICQUIC service at the address the body gives, under `name`: its token. */
    admit: admitUpload(),
    handler: psicquicUpload,
  },
];
