/**
 * The content at an address a caller posts (spec 040 T040, contracts/
 * operations.md 9, 10, 15, 16 and 19): AnalysisHelper's `getUrlInputStream`
 * (analysis-service `9b147e1`), fetched by java-compat's user-address-fetch,
 * as content-node fetches an upload's address, within its bounds. Each is
 * a declared difference from Java (documentation/declared-differences.md),
 * measured on JDK 11 with the service's own class (java-probes/UrlProbe.java,
 * fixtures/url-jdk11.json):
 *
 * - only http and https, and only public addresses, at every redirect and
 *   on the address connected to (`ANALYSIS_FETCH_ALLOWLIST` excepted, a
 *   test run's fixture server, empty by default): the caller's 400 before
 *   any connection (a name that resolves to one is told as a name that
 *   does not resolve, Java's 422, so that the service's own network cannot
 *   be mapped through it). Java opens whatever java.net.URL opens, reads a
 *   `file:` address before its cast fails (its 500), and fetches any
 *   address;
 * - certificates checked (Java trusts any, process-wide);
 * - one deadline over the whole fetch, `ANALYSIS_FETCH_TIMEOUT_MS` (30 s),
 *   then the 504 (Java waits without limit);
 * - the size counted while reading: past 50 MB, Java's 431, with or without
 *   a Content-Length (Java checks only a declared one, and reads any size
 *   without one);
 * - redirects followed at most five times, 308 and from one scheme to the
 *   other included (Java: twenty, not 308, never across schemes, where it
 *   reads the redirect's own body);
 * - the address's own failure is not the service's (FR-025): its answer of
 *   400 to 499 the caller's 400 (their address is wrong), of 500 or more a
 *   502, and no connection, a connection reset or closed early, an answer
 *   that is not HTTP, a certificate refused or too many redirects a 502.
 *   Java answers each 422 before the headers; after a 200, a body that
 *   breaks (reset, a bad chunk, a chunked body closed early) is its
 *   IOException while reading, a 415, and a Content-Length body ended by a
 *   close is read as far as it came;
 * - `ANALYSIS_FETCH_RATE_PER_MINUTE` fetches a minute from one client (10),
 *   as content-node's uploads are counted (java-compat's ClientRate), then
 *   the 429 with Retry-After;
 * - one fetch at a time from one client (`ANALYSIS_FETCHES_AT_ONCE_PER_CLIENT`),
 *   then the 429, and three from all clients together
 *   (`ANALYSIS_FETCHES_AT_ONCE`, below the gateway's four analyses at once),
 *   then the 503, each with Retry-After 5 and before the rate is counted
 *   (java-compat's AtOnce, as content-node's uploads by address): a caller's
 *   slow server cannot hold every analysis's place, and at most three
 *   bodies of 50 MB are held at once.
 *
 * As Java: an address java.net.URL does not take (at `new URL` or, JDK 11's
 * check of the authority, at openConnection), or one that does not
 * resolve, is its 422 (UnprocessableEntityException, no message); one
 * declaring more than 50 MB its 431; the body is the bytes sent, whatever
 * their type, charset or Content-Encoding (HttpURLConnection asks for none).
 */
import { analysisError, UPLOAD_LIMIT } from './answers.ts';
import type { Answer, Request } from './endpoint.ts';
import { settings } from './settings.ts';
import { callerGone } from '../java-compat/caller-gone.ts';
import { AtOnce, ClientRate, clientKey } from '../java-compat/client-rate.ts';
import { connectionRefusal, javaUrl } from '../java-compat/java-url.ts';
import { AddressRefusal, fetchUserAddress } from '../java-compat/user-address-fetch.ts';

/** Fetches by address counted by client; exported for the specs, which forget it between cases. */
export const fetchRate = new ClientRate(() => settings.fetchRatePerMinute());
/** Fetches by address under way now, by client (java-compat's AtOnce, as content-node's uploads). */
export const fetchesUnderWay = new AtOnce();
/** The seconds a caller refused for fetches under way is asked to wait: content-node's. */
const UNDER_WAY_RETRY_SECONDS = 5;

/** The answer for a refusal: Java's where the failure is Java's too, else FR-025's. */
export function refusalAnswer(refusal: AddressRefusal): Answer {
  switch (refusal.kind) {
    case 'too large':
      return analysisError(431, []);
    case 'unresolved':
      return analysisError(422, []);
    case 'not public':
      // A name (Java's UnknownHostException) is told as one that does not resolve.
      return refusal.javaException === null
        ? analysisError(400, ['The address is not a public address'])
        : analysisError(422, []);
    case 'scheme':
      return analysisError(400, ['The address is neither http nor https']);
    case 'answered': {
      const status = refusal.answered ?? 500;
      return analysisError(status < 500 ? 400 : 502, [`The address answered ${String(status)}`]);
    }
    case 'timed out':
      return analysisError(504, ['The address did not answer in time']);
    case 'cancelled':
      // The caller has gone: nobody reads this.
      return analysisError(400, ['cancelled']);
    default:
      return analysisError(502, [`The address failed: ${refusal.publicReason}`]);
  }
}

/**
 * The bytes at `address`, fetched once within the bounds above, or the
 * answer where there are none. A fault of node's own is thrown on, the
 * service's 500.
 */
export async function addressBody(request: Request, address: string): Promise<Buffer | Answer> {
  // java.net.URL's MalformedURLException, at `new URL` or at openConnection (JDK 11's
  // check of the authority: a `\` in the user-info, a control character). The URL
  // parser drops what java.net.URL trims (U+0000 to U+0020) at either end.
  const java = javaUrl(address);
  if (java === null || connectionRefusal(java) !== null || !URL.canParse(address))
    return analysisError(422, []);
  const client = clientKey(request.get?.('x-real-ip') ?? '');
  const retry = { 'Retry-After': String(UNDER_WAY_RETRY_SECONDS) };
  // Before the rate, so that a caller retrying on this Retry-After spends none of it.
  if (fetchesUnderWay.of(client) >= settings.fetchesAtOncePerClient())
    return {
      ...analysisError(429, [
        `More than ${String(settings.fetchesAtOncePerClient())} fetch by address at once from one client; try again when it has ended`,
      ]),
      headers: retry,
    };
  if (fetchesUnderWay.total >= settings.fetchesAtOnce())
    return {
      ...analysisError(503, ['Too many fetches by address are under way; try again shortly']),
      headers: retry,
    };
  const wait = fetchRate.refusal(client);
  if (wait !== undefined)
    return {
      ...analysisError(429, [
        `More than ${String(fetchRate.limit)} fetches by address a minute; try again shortly`,
      ]),
      headers: { 'Retry-After': String(wait) },
    };
  const leave = fetchesUnderWay.enter(client);
  try {
    return await fetchUserAddress(address, {
      timeoutMs: settings.fetchTimeoutMs(),
      maxBytes: UPLOAD_LIMIT,
      allowlist: settings.fetchAllowlist(),
      signal: callerGone(request),
    });
  } catch (caught) {
    if (!(caught instanceof AddressRefusal)) throw caught;
    // The detail (what a name resolved to) is the log's, never the answer's.
    console.warn(`[analysis-node] an address refused: ${caught.message}`);
    return refusalAnswer(caught);
  } finally {
    leave();
  }
}
