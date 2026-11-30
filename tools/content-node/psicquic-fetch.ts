/**
 * Fetching a registry resource's MITAB for one accession, as the Java
 * ContentService asks for it (spec 033 T012, research-psicquic.md §2-3, §11),
 * with the bounds Java does not have (research R3):
 * - **The address** is the registry's REST address, `interactor/`, and the
 *   accession encoded as java.net.URLEncoder encodes it (a space is `+`, and
 *   only letters, digits and `.-*_` are kept), not as encodeURIComponent does.
 * - **A fetch ends within `PSICQUIC_TIMEOUT_MS`**, where Java waits without
 *   limit, its wait for a place in the server's line included. A fetch that times out, cannot connect, or is answered 400 or more
 *   fails as Java's does: "PSICQUIC resource is not responding". Whether that
 *   leaves one accession out (a POST for details) or fails the request (the
 *   rest) is the caller's, as it is Java's.
 * - **At most `PSICQUIC_PER_SERVER` fetches at once to one server**, the rest
 *   waiting in arrival order, at most `PSICQUIC_QUEUE` of them; one past that
 *   fails at once, as a timed-out one does. Java's thread pool is per request,
 *   so a burst of visitors multiplies it; this is per server, for all of them.
 */
import { MitabError, type MitabInteraction, readMitab } from './psicquic-mitab.ts';
import { registryService } from './psicquic.ts';
import { settings } from './settings.ts';

/** Why a PSICQUIC query failed, with the message Java's 500 gives. */
export class PsicquicFailure extends Error {}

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
  if (lane.waiting.length >= settings.psicquicQueue()) throw new PsicquicFailure(NOT_RESPONDING);
  await new Promise<void>((go, fail) => {
    const turn = () => {
      deadline.removeEventListener('abort', late);
      go();
    };
    const late = () => {
      const at = lane.waiting.indexOf(turn);
      if (at !== -1) lane.waiting.splice(at, 1);
      fail(new PsicquicFailure(NOT_RESPONDING));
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
 * The MITAB a resource serves for one accession, read as psimitab reads it.
 * Throws a PsicquicFailure with Java's message for any failure.
 */
export async function fetchInteractions(restUrl: string, acc: string): Promise<MitabInteraction[]> {
  const url = `${restUrl}interactor/${javaUrlEncode(acc)}`;
  // One deadline for the wait for a place and the fetch together.
  const deadline = AbortSignal.timeout(settings.psicquicTimeoutMs());
  // An address java.net.URL refuses is its MalformedURLException, an IOException.
  const origin = URL.canParse(url) ? new URL(url).origin : null;
  if (origin === null) throw new PsicquicFailure(NOT_RESPONDING);
  const leave = await enterLane(origin, deadline);
  let text: string;
  try {
    const response = await fetch(url, { signal: deadline });
    // HttpURLConnection's stream refuses 400 and above.
    if (response.status >= 400) {
      await response.body?.cancel();
      throw new PsicquicFailure(NOT_RESPONDING);
    }
    text = await response.text();
  } catch (caught) {
    if (caught instanceof PsicquicFailure) throw caught;
    throw new PsicquicFailure(NOT_RESPONDING);
  } finally {
    leave();
  }
  try {
    return readMitab(text);
  } catch (caught) {
    if (caught instanceof MitabError)
      throw new PsicquicFailure(caught.kind === 'blank' ? caught.message : UNPARSEABLE);
    throw caught;
  }
}
