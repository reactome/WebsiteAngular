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
 *   Java answers each 422 (a body cut short it reads as far as it came);
 * - `ANALYSIS_FETCH_RATE_PER_MINUTE` fetches a minute from one client (10),
 *   as content-node's uploads are counted (java-compat's ClientRate), then
 *   the 429 with Retry-After.
 *
 * As Java: an address java.net.URL does not take, or one that does not
 * resolve, is its 422 (UnprocessableEntityException, no message); one
 * declaring more than 50 MB its 431; the body is the bytes sent, whatever
 * their type, charset or Content-Encoding (HttpURLConnection asks for none).
 */
import { analysisError, UPLOAD_LIMIT } from './answers.ts';
import type { Answer, Request } from './endpoint.ts';
import { settings } from './settings.ts';
import { callerGone } from '../java-compat/caller-gone.ts';
import { ClientRate, clientKey } from '../java-compat/client-rate.ts';
import { javaUrl } from '../java-compat/java-url.ts';
import { AddressRefusal, fetchUserAddress } from '../java-compat/user-address-fetch.ts';

/** Fetches by address counted by client; exported for the specs, which forget it between cases. */
export const fetchRate = new ClientRate(() => settings.fetchRatePerMinute());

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
  // The URL parser drops what java.net.URL trims (U+0000 to U+0020) at either end.
  if (javaUrl(address) === null || !URL.canParse(address)) return analysisError(422, []);
  const wait = fetchRate.refusal(clientKey(request.get?.('x-real-ip') ?? ''));
  if (wait !== undefined)
    return {
      ...analysisError(429, [
        `More than ${String(fetchRate.limit)} fetches by address a minute; try again shortly`,
      ]),
      headers: { 'Retry-After': String(wait) },
    };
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
  }
}
