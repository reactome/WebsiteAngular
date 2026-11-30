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
 *   X-Real-IP (never X-Forwarded-For, which a request sets itself), then
 *   the 429 with Retry-After;
 * - a parse past the worker's heap, or a file past what node reads back
 *   (custom-interactors-store's bound), is the 413, nothing kept; more than
 *   two at once wait, and past twenty waiting it is the 503;
 * - a multipart body node cannot parse is the 500 without Java's nested
 *   detail;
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
 *   address, within the registry answers' cap.
 */
import type { CustomPsicquicResource, TupleResult } from '../../projects/contract/interactors.ts';
import { type JsonMember, RawJson, javaError, nonEmptyJson, unexpectedFailure } from './answers.ts';
import {
  consumesProblem,
  plainIds,
  plainText,
  plainTextProblem,
  unreadableCharset,
} from './body.ts';
import { UploadRefusal } from './custom-interactors-parse.ts';
import {
  type StoredPairs,
  StoreRefusal,
  readToken,
  storePsicquic,
} from './custom-interactors-store.ts';
import { type UploadKept, storeUploadApart } from './custom-interactors-worker.ts';
import type { Answer, Endpoint, Request } from './endpoint.ts';
import { JavaHashMap } from './java-hashmap.ts';
import { hashSetOf } from './java-text.ts';
import { javaUpperCase } from './java-upper-case.ts';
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

/** TokenController's CUSTOM_RESOURCE_NAME: the resource a token's URLs are made for. */
const CUSTOM = 'custom';
/** InteractorConstant.GENERIC_CLIENT_FACTORY: no client has the name, so the generic one. */
const GENERIC = 'GENERIC';

type Pair = StoredPairs['pairs'][number];

/**
 * A HashSet<CustomInteraction> of these pairs, added in this order, in its
 * iteration order: equal whichever way round A and B are, its hash
 * hA × hB, the one already there kept.
 */
function customInteractions(pairs: Iterable<Pair>): Pair[] {
  const hashes = new Map<string, number>();
  const set = new JavaHashMap<string, Pair>({ hash: (key) => hashes.get(key) ?? 0 });
  for (const pair of pairs) {
    const key = JSON.stringify(pair.idA < pair.idB ? [pair.idA, pair.idB] : [pair.idB, pair.idA]);
    hashes.set(key, Math.imul(JavaHashMap.stringHash(pair.idA), JavaHashMap.stringHash(pair.idB)));
    if (!set.has(key)) set.set(key, pair);
  }
  return [...set.values()];
}

/** Interactor.setAcc then getAcc: quotes removed; `-` is the IntAct id, which a custom pair has none of. */
const accessionOf = (stored: string): string | null =>
  stored === '-' ? null : stored.replaceAll('"', '');

/**
 * The alias Interactor keeps (setAlias): none for an empty one, else
 * upper-cased by JDK 11 and quotes removed; and none when it is then the
 * accession, as getAliasWithoutSpecies reads it.
 */
function aliasOf(stored: string | null, accession: string | null): string | null {
  const alias = stored ? javaUpperCase(stored).replaceAll('"', '') : null;
  return alias === accession ? null : alias;
}

/** Interaction.compareTo: a missing score first, then Double.compareTo (-0.0 below 0.0, NaN above all). */
function compareScores(a: number | null, b: number | null): number {
  if (a === null) return b === null ? 0 : -1;
  if (b === null) return 1;
  if (a < b) return -1;
  if (a > b) return 1;
  if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1;
  if (Number.isNaN(b)) return -1;
  if (Object.is(a, b)) return 0;
  return Object.is(a, -0) ? -1 : 1;
}

/** One accession's interactions from an upload's pairs (getInteractorFromCustomResource, convertCustomInteraction). */
function pairInteractions(stored: StoredPairs, accession: string): AnswerInteraction[] {
  const copied = customInteractions(
    (stored.byIdentifier.get(accession) ?? []).flatMap((index) => stored.pairs[index] ?? [])
  );
  const named = customInteractions(
    copied.filter((pair) => accession === pair.idA || accession === pair.idB)
  );
  const interactions = named.map((pair) => {
    const [a, b] = [accessionOf(pair.idA), accessionOf(pair.idB)];
    return {
      partner:
        accession === a
          ? { acc: b, alias: aliasOf(pair.aliasB, b) }
          : { acc: a, alias: aliasOf(pair.aliasA, a) },
      score: pair.confidence,
      evidences: pair.evidence,
    };
  });
  // Array.prototype.sort is stable, as Collections.sort is.
  return interactions.sort((x, y) => compareScores(x.score, y.score)).reverse();
}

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

/** The start of an answer written for no resource, which a token's own replaces. */
const NO_RESOURCE = '{"resource":""';

/** The answer for a token's accessions, or null for an unknown token. */
async function tokenAnswer(
  token: string,
  accessions: string[],
  gone: AbortSignal
): Promise<string | null> {
  const stored = await readToken(token);
  if (stored === null) return null;
  if (stored.kind === 'pairs')
    return detailsJson(
      token,
      accessions.map((acc) => [acc, pairInteractions(stored, acc)]),
      CUSTOM
    );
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
  throw failure;
}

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

/** The uploads each client made in the last minute, by nginx's X-Real-IP: when each came. */
const uploadTimes = new Map<string, number[]>();
const MINUTE_MS = 60_000;

/** Forgets every client's uploads: for the specs, each of which starts afresh. */
export function forgetUploadRate(): void {
  uploadTimes.clear();
}

/**
 * The 429 for a client past UPLOAD_RATE_PER_MINUTE uploads in the last
 * minute, or undefined, the upload counted. A client is nginx's X-Real-IP,
 * which nginx sets from the connection; never X-Forwarded-For, which a
 * request can set itself. A request without it (one that did not come
 * through nginx) is counted with every other such request.
 */
function rateRefusal(request: Request): Answer | undefined {
  const client = request.get?.('x-real-ip') ?? '';
  const now = Date.now();
  const limit = settings.uploadRatePerMinute();
  const times = (uploadTimes.get(client) ?? []).filter((time) => now - time < MINUTE_MS);
  if (times.length >= limit) {
    uploadTimes.set(client, times);
    const wait = Math.max(1, Math.ceil(((times[0] ?? now) + MINUTE_MS - now) / 1000));
    return {
      ...javaError(
        request,
        429,
        'TOO_MANY_REQUESTS',
        `More than ${String(limit)} uploads a minute; try again shortly`
      ),
      headers: { 'Retry-After': String(wait) },
    };
  }
  times.push(now);
  uploadTimes.set(client, times);
  // Clients not seen for a minute are forgotten, so the map stays small.
  if (uploadTimes.size > 10_000)
    for (const [key, seen] of uploadTimes)
      if (now - (seen.at(-1) ?? 0) >= MINUTE_MS) uploadTimes.delete(key);
  return undefined;
}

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
  throw failure;
}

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
  try {
    return json(tupleJson(await storeUploadApart(name, fileName, content)));
  } catch (failure) {
    return uploadFailure(request, failure);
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
 * /upload/tuple/form: the `file` part of a multipart form, its type sniffed
 * as Java sniffs it (tika-sniff), stored under its file name as
 * CommonsMultipartFile gives it (the part after the last `/` or `\`).
 */
async function formUpload(request: Request): Promise<Answer> {
  const contentType = request.get?.('content-type') ?? '';
  const multipart = /^multipart\//i.test(contentType.trim());
  // The multipart resolver reads the request before anything is mapped.
  if (multipart && request.tooLarge) return tooLargeForm(request);
  const problem = consumesProblem(request.get?.('content-type'), [['multipart', 'form-data']]);
  if (problem) return javaError(request, 415, 'UNSUPPORTED_MEDIA_TYPE', problem);
  let form: FormData;
  try {
    const body = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    form = await new Response(new Uint8Array(body), {
      headers: { 'content-type': contentType },
    }).formData();
  } catch {
    return javaError(
      request,
      500,
      'INTERNAL_SERVER_ERROR',
      'Failed to parse multipart servlet request'
    );
  }
  const fields = form.getAll('name').filter((value) => typeof value === 'string');
  const name = stringParameter([...(queryParameters(request).get('name') ?? []), ...fields]);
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
  if (taken !== 'taken') return javaError(request, 500, 'INTERNAL_SERVER_ERROR', taken.illegal);
  try {
    const service = await storePsicquic(upload.name, upload.body);
    return json(psicquicJson(service.summary.token, service.summary.name));
  } catch (failure) {
    return uploadFailure(request, failure);
  }
}

/** Each upload, counted against its client's rate first. */
const limited =
  (handler: (request: Request) => Promise<Answer>) =>
  (request: Request): Promise<Answer> | Answer =>
    rateRefusal(request) ?? handler(request);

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
    handler: limited(formUpload),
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
    handler: limited(contentUpload),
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
    handler: limited(urlUpload),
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
    handler: limited(psicquicUpload),
  },
];
