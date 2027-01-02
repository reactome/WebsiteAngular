/**
 * Fetching a registry resource's MITAB for one accession, as the Java
 * ContentService asks for it (spec 033 T012, research-psicquic.md §2-3, §11),
 * with the bounds Java does not have (research R3):
 * - **The address** is the registry's REST address, `interactor/`, and the
 *   accession encoded as java.net.URLEncoder encodes it (a space is `+`, and
 *   only letters, digits and `.-*_` are kept), not as encodeURIComponent does.
 * - **A fetch ends within `PSICQUIC_TIMEOUT_MS`**, where Java waits without
 *   limit, its wait for a place in the server's line included. A fetch that times out, cannot connect, or is answered 400 or more
 *   fails with Java's message: "PSICQUIC resource is not responding". Whether that
 *   leaves one accession out (a POST for details) or fails the request (the
 *   rest) is the caller's, as it is Java's.
 * - **An answer is read no further than `PSICQUIC_MAX_BYTES`**, where Java
 *   reads any size: a declared length past it is refused before reading,
 *   and the bytes are counted while reading. Past it, the server's failure,
 *   as an answer cut short is.
 * - **At most `PSICQUIC_PER_SERVER` fetches at once to one server**, the rest
 *   waiting in arrival order, at most `PSICQUIC_QUEUE` of them; one past that
 *   fails at once, as a timed-out one does. Java's thread pool is per request,
 *   so a burst of visitors multiplies it; this is per server, for all of them.
 * - **The status of a failure** (decided 1 Dec 2026: the service's 500s are
 *   watched as its own faults, and a third-party server's failure is not
 *   one): Java answers each 500; node answers a server that timed out (the
 *   deadline, waiting for a place or fetching) 504, any other failure of the
 *   server (refused, unreachable, a name that does not exist, a certificate,
 *   an answer of 400 or more, one cut short or not HTTP, MITAB psimitab
 *   cannot read) 502, and its own lane to the server full 503, each with
 *   Java's message. The registry's failures (never read, a resource it does
 *   not have) and node's own faults (fetchFailure's null: a bug, too many
 *   open files, its own resolver failing) stay Java's 500.
 */
import { MitabError, type MitabInteraction, readMitab } from './psicquic-mitab.ts';
import { registryService } from './psicquic.ts';
import { settings } from './settings.ts';
import { fetchFailure } from '../java-compat/user-address-fetch.ts';

/** The statuses a PSICQUIC failure is answered with: Java's 500, or the server's 502, 503 or 504. */
export type FailureStatus = 500 | 502 | 503 | 504;

/**
 * Why a PSICQUIC query failed, with the message Java's 500 gives, and the
 * status node answers it with (the module's comment): 500 for the
 * registry's failures and node's own.
 */
export class PsicquicFailure extends Error {
  readonly status: FailureStatus;
  constructor(message: string, status: FailureStatus = 500, options?: ErrorOptions) {
    super(message, options);
    this.status = status;
  }
}

/** The messages Java's GlobalExceptionHandler writes for each failure (§11). */
export const NOT_RESPONDING = 'PSICQUIC resource is not responding';
const NO_REGISTRY = "Couldn't query PSICQUIC Resources";
const UNPARSEABLE = "Couldn't parse PSICQUIC result";

/**
 * java.net.URLEncoder.encode(text, "UTF-8"): letters, digits and `.-*_`
 * kept, a space `+`, every other byte of its UTF-8 `%XX` in upper case. A
 * lone surrogate is `?` (`%3F`), as String.getBytes makes it, where
 * TextEncoder would make it U+FFFD (checked on JDK 11).
 */
export function javaUrlEncode(text: string): string {
  const java = text.replace(
    /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
    '?'
  );
  let out = '';
  for (const byte of new TextEncoder().encode(java)) {
    const c = String.fromCharCode(byte);
    if (/[A-Za-z0-9.\-*_]/.test(c)) out += c;
    else if (c === ' ') out += '+';
    else out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/** One server's fetches: how many are running, and who waits, in arrival order. */
interface Lane {
  running: number;
  waiting: (() => void)[];
}
const lanes = new Map<string, Lane>();

/** How many servers have a lane: for the specs, which show an idle one is not kept. */
export function laneCount(): number {
  return lanes.size;
}

/**
 * A place in the server's lane, or a failure when its queue is full or the
 * deadline passes while waiting. A custom PSICQUIC service's fetches (T022)
 * take their places in the same lanes, keyed by the address's origin. A place given up passes straight to the
 * next in line, never counted free between, so one arriving meanwhile
 * cannot take it out of turn.
 */
export async function enterLane(server: string, deadline: AbortSignal): Promise<() => void> {
  const lane = lanes.get(server) ?? { running: 0, waiting: [] };
  lanes.set(server, lane);
  const leave = () => {
    const next = lane.waiting.shift();
    if (next) next();
    else lane.running -= 1;
    // An idle lane is forgotten, so a lane per origin ever asked does not stay.
    if (lane.running === 0 && lane.waiting.length === 0 && lanes.get(server) === lane)
      lanes.delete(server);
  };
  if (lane.running < settings.psicquicPerServer()) {
    lane.running += 1;
    return leave;
  }
  // Node's own lane full: the 503.
  if (lane.waiting.length >= settings.psicquicQueue())
    throw new PsicquicFailure(NOT_RESPONDING, 503);
  await new Promise<void>((go, fail) => {
    const turn = () => {
      deadline.removeEventListener('abort', late);
      go();
    };
    const late = () => {
      const at = lane.waiting.indexOf(turn);
      if (at !== -1) lane.waiting.splice(at, 1);
      // The server too slow to give a place back before the deadline: the 504.
      fail(new PsicquicFailure(NOT_RESPONDING, 504));
    };
    if (deadline.aborted) {
      late();
      return;
    }
    deadline.addEventListener('abort', late, { once: true });
    lane.waiting.push(turn);
  });
  return leave;
}

/** The resource's address, from the registry's last reading, as Java's lookup by name finds it. */
export function serviceAddress(resource: string): string | null {
  const found = registryService(resource);
  if (found === 'no reading') throw new PsicquicFailure(NO_REGISTRY);
  if (!found) throw new PsicquicFailure(`${resource} not found`);
  // A service listed with no REST address: Java's getRestUrl().concat()
  // fails then, which is the caller's to answer as Java does.
  return found.restUrl;
}

/**
 * An answer's text as Response.text() decodes it, read no further than
 * PSICQUIC_MAX_BYTES: past it (declared, or counted while reading), the
 * server's failure, the 502.
 */
async function boundedText(response: Response): Promise<string> {
  const max = settings.psicquicMaxBytes();
  const tooLarge = () => new PsicquicFailure(NOT_RESPONDING, 502);
  if (Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel();
    throw tooLarge();
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  for (;;) {
    const read = await reader?.read();
    if (!read || read.done) break;
    size += read.value.length;
    if (size > max) {
      // Nothing more is read.
      await reader?.cancel();
      throw tooLarge();
    }
    chunks.push(read.value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/**
 * The MITAB a resource serves for one accession, read as psimitab reads it.
 * Throws a PsicquicFailure with Java's message for any failure, and its
 * status (the module's comment).
 */
export async function fetchInteractions(restUrl: string, acc: string): Promise<MitabInteraction[]> {
  const url = `${restUrl}interactor/${javaUrlEncode(acc)}`;
  // One deadline for the wait for a place and the fetch together.
  const deadline = AbortSignal.timeout(settings.psicquicTimeoutMs());
  // An address java.net.URL refuses is its MalformedURLException, an
  // IOException: the registry listed an address that is none, the 502.
  const origin = URL.canParse(url) ? new URL(url).origin : null;
  if (origin === null) throw new PsicquicFailure(NOT_RESPONDING, 502);
  const leave = await enterLane(origin, deadline);
  let text: string;
  try {
    // The global fetch, following redirects without user-address-fetch's
    // checks: the address is the registry's, which is trusted, not a
    // visitor's. Left so on purpose (the review of 17 Dec 2026).
    const response = await fetch(url, { signal: deadline });
    // HttpURLConnection's stream refuses 400 and above.
    if (response.status >= 400) {
      await response.body?.cancel();
      throw new PsicquicFailure(NOT_RESPONDING, 502);
    }
    text = await boundedText(response);
  } catch (caught) {
    if (caught instanceof PsicquicFailure) throw caught;
    if (deadline.aborted) throw new PsicquicFailure(NOT_RESPONDING, 504, { cause: caught });
    const failure = fetchFailure(caught);
    if (failure === null) {
      // Node's own fault: Java's 500, its cause logged, never told as the server's.
      console.warn("[content-node] a PSICQUIC fetch failed by node's own fault:", caught);
      throw new PsicquicFailure(NOT_RESPONDING, 500, { cause: caught });
    }
    throw new PsicquicFailure(NOT_RESPONDING, failure === 'timed out' ? 504 : 502, {
      cause: caught,
    });
  } finally {
    leave();
  }
  try {
    return readMitab(text);
  } catch (caught) {
    // MITAB the server wrote that psimitab cannot read: the server's, the 502.
    if (caught instanceof MitabError)
      throw new PsicquicFailure(caught.kind === 'blank' ? caught.message : UNPARSEABLE, 502);
    throw caught;
  }
}
