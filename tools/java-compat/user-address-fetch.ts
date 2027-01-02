/**
 * Fetching an address a visitor gave (spec 033 T021, research R6): an upload
 * by address (T023) and every read of a custom PSICQUIC token (T022). The
 * Java ContentService (content-service 7b9eceb,
 * CustomInteractorManager.getUserDataContainerFromURL) fetches any address
 * java.net.URL opens, with certificate checking turned off for the whole
 * process (doTrustToCertificates), no timeout, the size taken from the
 * declared Content-Length, and the address fetched twice (once to read, once
 * for Tika's type check). Each bound below is a declared difference, a
 * security fix:
 *
 * - **Only `http` and `https`**, at the start and at every redirect. Java
 *   opens whatever java.net.URL opens: a `file:` address is read before the
 *   cast to HttpURLConnection fails (a 500); here it is refused (422).
 * - **Certificates checked**, against the name in the address, whatever
 *   NODE_TLS_REJECT_UNAUTHORIZED says.
 * - **No address that is not public**: the name is resolved here, refused
 *   if any address it resolves to is loopback, private, link-local, shared
 *   (CGNAT), multicast, reserved or documentation, an IPv4 address mapped or
 *   translated into IPv6 included (`publicAddress`). The name is resolved by
 *   c-ares (its A and AAAA records), which holds none of libuv's threads and
 *   is cancelled at the deadline. The connection is then made to those
 *   checked addresses only: the request's own lookup answers them and nothing
 *   else, so a name cannot resolve to a public address for the check and a
 *   private one for the connection. That lookup checks each address again as
 *   it hands it over, before any connection, so no byte reaches an address
 *   that was not checked. The host name stays the request's, so the
 *   Host header, TLS's server name (SNI) and the certificate's check are all
 *   the name's, not the address's. A literal address, in any notation the
 *   URL parser normalises (`http://2130706433/` is 127.0.0.1), is checked
 *   after normalisation. A caller may name addresses, each with its port,
 *   allowed all the same (`allowlist`): the analysis service's test-only
 *   setting, empty by default, for the replay's fixture server.
 * - **Redirects followed here**, at most five, each checked as the first
 *   address is. Java follows up to twenty, of 300, 301, 302, 303 and 307,
 *   never from one scheme to the other; node follows those and 308, between
 *   `http` and `https` either way.
 * - **One deadline** over the whole fetch (each lookup, connection, header
 *   and body), which settles it whatever state the request is in; Java waits
 *   without limit. An answer that switches protocols (101), or a connection
 *   closed before an answer, is unreadable.
 * - **The size counted while reading**: past the limit the fetch stops (431,
 *   Java's RequestEntityTooLargeException), whatever Content-Length says or
 *   whether it says anything. A declared length past the limit is refused
 *   before reading, as Java refuses it.
 * - **Fetched once.**
 *
 * As Java: an answer of 400 or more is unreadable (HttpURLConnection's
 * stream throws, a 422), and a user name and password in the address are not
 * sent. This module answers no request: it throws an AddressRefusal for the
 * endpoints to answer in Java's envelope.
 */
import type { ResolverOptions } from 'node:dns';
import { Resolver as CaresResolver } from 'node:dns/promises';
import { type ClientRequest, type IncomingMessage, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { type LookupFunction, isIP, isIPv4, isIPv6 } from 'node:net';
import type { Duplex } from 'node:stream';

/** What kind of failure a refusal is, each with a reason fit to show a visitor (REFUSAL_REASONS). */
export type RefusalKind =
  | 'not public'
  | 'unresolved'
  | 'unreachable'
  | 'certificate'
  | 'answered'
  | 'unreadable'
  | 'scheme'
  | 'redirects'
  | 'too large'
  | 'timed out'
  | 'cancelled';

/**
 * Each kind's reason, which names no address, host or certificate detail: a
 * visitor gives the address, so a reason that said what a name resolved to,
 * or why a connection failed, would let anyone probe the service's own
 * network through it.
 */
export const REFUSAL_REASONS: Record<RefusalKind, string> = {
  'not public': 'not a public address',
  unresolved: 'the name does not resolve',
  unreachable: 'unreachable',
  certificate: 'certificate refused',
  answered: 'answered with an error',
  unreadable: 'unreadable',
  scheme: 'scheme not allowed',
  redirects: 'too many redirects',
  'too large': 'too large',
  'timed out': 'timed out',
  cancelled: 'cancelled',
};

/**
 * Why an address gave no content, for the endpoints to answer in Java's
 * envelope: its status, Spring's reason, Java's message (null for the 422,
 * whose UnprocessableEntityException has none), and, as this error's own
 * message, what went wrong, for the log only -- it may name what a name
 * resolved to. `kind` says which failure it is, and `publicReason` says so
 * without any detail.
 *
 * `javaException` is the exception HttpURLConnection would have thrown for
 * the same failure, as its toString, where Java fails the same way: an
 * answer of 400 or more, a name that does not resolve, a connection refused.
 * A custom PSICQUIC token's read writes it into its 500 (T022), and a
 * failure only node has its `publicReason`. `answered` is the status of an
 * answer of 400 or more (`kind` `answered`), which the analysis service
 * tells apart (spec 040 T040: the address's 4xx the caller's 400, its 5xx a
 * 502); null for any other failure.
 */
export class AddressRefusal extends Error {
  readonly status: 422 | 431;
  readonly reason: 'UNPROCESSABLE_ENTITY' | 'REQUEST_HEADER_FIELDS_TOO_LARGE';
  readonly kind: RefusalKind;
  readonly javaMessage: string | null;
  readonly javaException: string | null;
  readonly answered: number | null;
  constructor(
    status: 422 | 431,
    kind: RefusalKind,
    detail: string,
    cause?: unknown,
    javaException?: string,
    answered?: number
  ) {
    super(detail, cause === undefined ? undefined : { cause });
    this.status = status;
    this.kind = kind;
    this.reason = status === 422 ? 'UNPROCESSABLE_ENTITY' : 'REQUEST_HEADER_FIELDS_TOO_LARGE';
    this.javaMessage = status === 422 ? null : 'Requested entity is too large';
    this.javaException = javaException ?? null;
    this.answered = answered ?? null;
  }

  /** The failure as a visitor may be told it: its kind, no detail. */
  get publicReason(): string {
    return REFUSAL_REASONS[this.kind];
  }
}

const unreadable = (
  kind: Exclude<RefusalKind, 'too large'>,
  detail: string,
  cause?: unknown,
  javaException?: string
) => new AddressRefusal(422, kind, detail, cause, javaException);

/** HttpURLConnection's exception for a connection refused, on JDK 11 and Linux. */
export const CONNECTION_REFUSED =
  'java.net.ConnectException: Connection refused (Connection refused)';

/**
 * HttpURLConnection's exception for an answer of 400 or more, `address`
 * being the one it was asked at: 404 and 410 a FileNotFoundException, any
 * other an IOException.
 */
export function answeredException(status: number, address: string): string {
  return status === 404 || status === 410
    ? `java.io.FileNotFoundException: ${address}`
    : `java.io.IOException: Server returned HTTP response code: ${String(status)} for URL: ${address}`;
}
const tooLarge = (detail: string) => new AddressRefusal(431, 'too large', detail);

/** One address a name resolves to, as dns.lookup gives it. */
export interface Resolved {
  address: string;
  family: number;
}

/**
 * Every address a name resolves to, given the deadline's signal and the
 * milliseconds left before it.
 */
type Resolver = (name: string, signal: AbortSignal, remainingMs: number) => Promise<Resolved[]>;

/** What a lookup needs of c-ares's resolver; dns.promises.Resolver has each. */
export interface QueryResolver {
  resolve4(name: string): Promise<string[]>;
  resolve6(name: string): Promise<string[]>;
  cancel(): void;
}

/** The tries c-ares makes of each name server. */
const TRIES = 2;

/**
 * c-ares's settings for a lookup with `remainingMs` left: its tries, each
 * waiting a share of the time left and never backing off past it, end
 * within the deadline, as the deadline's cancel also ends them.
 */
export function resolverSettings(remainingMs: number): ResolverOptions {
  const timeout = Math.max(1, Math.ceil(remainingMs / TRIES));
  return { timeout, tries: TRIES, maxTimeout: timeout };
}

/**
 * How long a lookup waits for the other family once one has answered with
 * addresses. A name server that drops AAAA queries (or A) would otherwise
 * hold every fetch of the name until the deadline, where getaddrinfo would
 * have connected. The deadline cancels the wait too, if it comes first.
 */
export const FAMILY_GRACE_MS = 300;

/**
 * The resolver used unless a spec gives its own: c-ares's A and AAAA
 * queries, asked together, the IPv4 addresses first. c-ares runs on the
 * event loop, not on libuv's four threads as getaddrinfo (dns.lookup) does,
 * so a slow name server holds no thread, and the deadline cancels the
 * queries. Once one family has answered with addresses, the other has
 * `graceMs` more, and is then cancelled: what answered is used, every
 * address of it checked, and a family that answers later is never used.
 * /etc/hosts is not read: `localhost` is whatever the name server says,
 * refused either way. A family whose query fails gives nothing; both
 * failing, or both empty, is a name that does not resolve, and the error
 * (an AggregateError) keeps each family's reason (ENOTFOUND, ESERVFAIL,
 * ETIMEOUT, ECONNREFUSED and the like) for the log.
 */
export function caresResolver(
  make: (settings: ResolverOptions) => QueryResolver = (settings) => new CaresResolver(settings),
  graceMs = FAMILY_GRACE_MS
): Resolver {
  return async (name, signal, remainingMs) => {
    // A lookup begun after the deadline (at a later hop) asks nothing.
    if (signal.aborted) throw new Error(`${name} not looked up: the deadline has passed`);
    const resolver = make(resolverSettings(remainingMs));
    const cancel = () => resolver.cancel();
    signal.addEventListener('abort', cancel, { once: true });
    let grace: ReturnType<typeof setTimeout> | undefined;
    const family = async (query: Promise<string[]>, family: 4 | 6): Promise<Resolved[]> => {
      const addresses = await query;
      if (addresses.length > 0) grace ??= setTimeout(cancel, graceMs);
      return addresses.map((address) => ({ address, family }));
    };
    try {
      const settled = await Promise.allSettled([
        family(resolver.resolve4(name), 4),
        family(resolver.resolve6(name), 6),
      ]);
      const found: Resolved[] = [];
      const reasons: unknown[] = [];
      for (const one of settled) {
        if (one.status === 'fulfilled') found.push(...one.value);
        else reasons.push(one.reason);
      }
      if (found.length === 0) throw new AggregateError(reasons, `${name} has no address`);
      return found;
    } finally {
      clearTimeout(grace);
      signal.removeEventListener('abort', cancel);
    }
  };
}

const systemResolver = caresResolver();

export interface FetchOptions {
  /** The longest the whole fetch may take, redirects included. */
  timeoutMs: number;
  /** The most bytes the content may have. */
  maxBytes: number;
  /** How a name is resolved; c-ares, but in the specs. */
  resolve?: Resolver;
  /**
   * For this module's own spec only, which serves its pages on loopback:
   * 127.0.0.1 itself allowed (no other refused address), a CA trusted in
   * place of the system's, and `repin`, the addresses the connection is
   * pinned to in place of the checked ones, to show that the pinned lookup
   * checks again. Nothing else may name it, and the spec checks that
   * nothing does; no setting or request reaches it.
   */
  testOnly?: { loopback?: boolean; ca?: string; repin?: (checked: Resolved[]) => Resolved[] };
  /**
   * Addresses that are not public the fetch may connect to all the same,
   * each with its port as a URL's host writes it (`127.0.0.1:8080`,
   * `[::1]:8080`): the analysis service's test-only allowlist (spec 040
   * T040, `ANALYSIS_FETCH_ALLOWLIST`), empty unless a test run names the
   * replay's fixture server. Matched on the address connected to, at every
   * hop, so a name is allowed only where every address it resolves to is.
   */
  allowlist?: readonly string[];
  /** The caller's own end: a visitor gone. The fetch stops at once, `cancelled`. */
  signal?: AbortSignal;
}

/** The fetch's one deadline: its signal, and when it ends (Date.now()'s clock). */
interface Deadline {
  signal: AbortSignal;
  ends: number;
}

/**
 * The work's own result, or a refusal when the deadline passes first,
 * whatever state the work is then in.
 */
function beforeDeadline<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let late: () => void = () => undefined;
  const deadline = new Promise<never>((_resolved, failed) => {
    late = () => failed(unreadable('timed out', 'timed out'));
    if (signal.aborted) late();
    else signal.addEventListener('abort', late, { once: true });
  });
  return Promise.race([work, deadline]).finally(() => signal.removeEventListener('abort', late));
}

/** The most redirects followed. */
const MAX_REDIRECTS = 5;
/** HttpURLConnection follows 300, 301, 302, 303 and 307; node 308 as well. */
const REDIRECTS = new Set([300, 301, 302, 303, 307, 308]);

/** An IPv4 address's four bytes, or null when the text is not one. */
function ipv4Bytes(text: string): number[] | null {
  if (!isIPv4(text)) return null;
  return text.split('.').map(Number);
}

/** An IPv6 address's sixteen bytes, or null when the text is not one. */
function ipv6Bytes(text: string): number[] | null {
  if (!isIPv6(text)) return null;
  // A zone (fe80::1%eth0) says which link: the address is the part before it.
  // A last 32 bits written as an IPv4 address become two groups.
  const rest = text
    .replace(/%.*$/, '')
    .replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_all, a: string, b: string, c: string, d: string) =>
      [
        [a, b],
        [c, d],
      ]
        .map(([high, low]) => ((Number(high) << 8) | Number(low)).toString(16))
        .join(':')
    );
  const split = (part: string) => (part === '' ? [] : part.split(':'));
  const [head = '', tail] = rest.split('::');
  let groups = split(head);
  if (tail !== undefined) {
    const back = split(tail);
    groups = [...groups, ...Array<string>(8 - groups.length - back.length).fill('0'), ...back];
  }
  if (groups.length !== 8) return null;
  return groups.flatMap((group) => {
    const value = parseInt(group, 16);
    return [value >> 8, value & 0xff];
  });
}

/** Whether the bytes begin with the prefix's first `bits` bits. */
function within(bytes: number[], prefix: number[], bits: number): boolean {
  for (let bit = 0; bit < bits; bit += 1) {
    const byte = bit >> 3;
    const mask = 0x80 >> (bit & 7);
    if (((bytes[byte] ?? 0) & mask) !== ((prefix[byte] ?? 0) & mask)) return false;
  }
  return true;
}

/**
 * The IPv4 ranges never fetched (IANA's special-purpose registry): this
 * network (0/8, 0.0.0.0 included), private (10/8, 172.16/12, 192.168/16),
 * shared (100.64/10), loopback (127/8), link-local (169.254/16, the cloud
 * metadata address 169.254.169.254 among them), IETF protocol assignments
 * (192.0.0/24), documentation (192.0.2/24, 198.51.100/24, 203.0.113/24), the
 * 6to4 relay (192.88.99/24), benchmarking (198.18/15), multicast (224/4)
 * and reserved (240/4, the broadcast address included).
 */
const IPV4_REFUSED: [number[], number][] = [
  [[0, 0, 0, 0], 8],
  [[10, 0, 0, 0], 8],
  [[100, 64, 0, 0], 10],
  [[127, 0, 0, 0], 8],
  [[169, 254, 0, 0], 16],
  [[172, 16, 0, 0], 12],
  [[192, 0, 0, 0], 24],
  [[192, 0, 2, 0], 24],
  [[192, 88, 99, 0], 24],
  [[192, 168, 0, 0], 16],
  [[198, 18, 0, 0], 15],
  [[198, 51, 100, 0], 24],
  [[203, 0, 113, 0], 24],
  [[224, 0, 0, 0], 4],
  [[240, 0, 0, 0], 4],
];

/** The cloud metadata address, named on its own as well as within link-local. */
const METADATA = '169.254.169.254';

function publicIpv4(bytes: number[]): boolean {
  if (bytes.join('.') === METADATA) return false;
  return !IPV4_REFUSED.some(([prefix, bits]) => within(bytes, prefix, bits));
}

/**
 * IPv6 ranges inside global unicast (2000::/3) never fetched: IETF protocol
 * assignments (2001::/23, Teredo's 2001::/32 among them), documentation
 * (2001:db8::/32, 3fff::/20) and 6to4 (2002::/16, which carries an IPv4
 * address and is refused whole).
 */
const IPV6_REFUSED: [number[], number][] = [
  [[0x20, 0x01], 23],
  [[0x20, 0x01, 0x0d, 0xb8], 32],
  [[0x20, 0x02], 16],
  [[0x3f, 0xff], 20],
];

function publicIpv6(bytes: number[]): boolean {
  // An IPv4 address mapped (::ffff:0:0/96) or translated (64:ff9b::/96)
  // into IPv6 is the IPv4 address's to judge.
  const mapped = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff];
  const translated = [0, 0x64, 0xff, 0x9b];
  if (within(bytes, mapped, 96) || within(bytes, translated, 96))
    return publicIpv4(bytes.slice(12));
  // Only global unicast: loopback, unspecified, IPv4-compatible, unique
  // local (fc00::/7), link-local (fe80::/10), site-local, multicast (ff00::/8)
  // and the rest lie outside 2000::/3.
  if (!within(bytes, [0x20], 3)) return false;
  return !IPV6_REFUSED.some(([prefix, bits]) => within(bytes, prefix, bits));
}

/** Whether an address, in the text dns.lookup or a socket gives, may be fetched. */
export function publicAddress(address: string): boolean {
  const four = ipv4Bytes(address);
  if (four) return publicIpv4(four);
  const six = ipv6Bytes(address);
  return six !== null && publicIpv6(six);
}

/**
 * Whether this fetch may connect to an address at a port: a public one, the
 * spec's loopback, or one the allowlist names with that port.
 */
function allowed(address: string, port: number, options: FetchOptions): boolean {
  const host = isIPv6(address) ? `[${address}]` : address;
  return (
    publicAddress(address) ||
    (options.testOnly?.loopback === true && address === '127.0.0.1') ||
    (options.allowlist?.includes(`${host}:${String(port)}`) ?? false)
  );
}

/**
 * c-ares's answers that a name has no address: it does not exist
 * (NXDOMAIN), has no record of the family (NODATA), is no name at all, or
 * its own servers fail (SERVFAIL, which is how a broken domain is usually
 * answered). Any other failure (the name server refusing, unreachable,
 * timing out, answering what cannot be read) is the service's own name
 * server's.
 */
const NO_SUCH_NAME = new Set(['ENOTFOUND', 'ENODATA', 'ESERVFAIL', 'EBADNAME']);

/** Whether a lookup's failure says the name has no address: every family's reason one of NO_SUCH_NAME. */
function noSuchName(caught: unknown): boolean {
  const reasons: unknown[] = caught instanceof AggregateError ? caught.errors : [caught];
  return reasons.every(
    (reason) => reason instanceof Error && 'code' in reason && NO_SUCH_NAME.has(String(reason.code))
  );
}

/**
 * A failure of the service's own (its name server failing) met while
 * fetching: thrown on as it is, never told as the address's failure.
 */
class OwnFailure extends Error {}

/**
 * The addresses a URL's host may be connected to, each checked: the literal
 * address itself, or every address its name resolves to, refused if any one
 * is not allowed.
 */
async function checkedAddresses(
  host: string,
  port: number,
  options: FetchOptions,
  deadline: Deadline
): Promise<Resolved[]> {
  const literal = isIP(host);
  if (literal) {
    if (!allowed(host, port, options))
      throw unreadable('not public', `${host} is not a public address`);
    return [{ address: host, family: literal }];
  }
  // The fetch's deadline ends a lookup that does not end itself.
  const found = await (options.resolve ?? systemResolver)(
    host,
    deadline.signal,
    deadline.ends - Date.now()
  ).catch((caught: unknown) => {
    // A lookup the deadline ended has lost the race to it already (beforeDeadline).
    // The service's own name server failing is node's fault, not the address's.
    if (!noSuchName(caught))
      throw new OwnFailure(`${host} not looked up: the name server failed`, { cause: caught });
    throw unreadable(
      'unresolved',
      `${host} does not resolve`,
      caught,
      `java.net.UnknownHostException: ${host}`
    );
  });
  const refused = found.find((one) => !allowed(one.address, port, options));
  // A name that resolves inside is told as one that does not resolve: telling them
  // apart would map the service's own network (its private zones, its neighbours' names).
  if (refused)
    throw unreadable(
      'not public',
      `${host} resolves to ${refused.address}, not a public address`,
      undefined,
      `java.net.UnknownHostException: ${host}`
    );
  return found;
}

/**
 * A lookup that answers only the checked addresses, whatever it is asked:
 * the connection can reach no other. Each is checked again here, as it is
 * handed to the socket and before it connects, so that nothing, not even a
 * TLS greeting, is sent to an address that was not checked.
 */
function pinned(addresses: Resolved[], port: number, options: FetchOptions): LookupFunction {
  return (name, lookupOptions, callback) => {
    const [first] = addresses;
    const refused = addresses.find((one) => !allowed(one.address, port, options));
    if (refused)
      callback(
        unreadable(
          'not public',
          `pinned to ${refused.address}, not a public address`,
          undefined,
          `java.net.UnknownHostException: ${name}`
        ),
        '',
        0
      );
    else if (!first) callback(unreadable('unresolved', 'no address'), '', 0);
    else if (lookupOptions.all) callback(null, addresses);
    else callback(null, first.address, first.family);
  };
}

/** The answer to one request, its body not yet read. */
async function ask(url: URL, options: FetchOptions, deadline: Deadline): Promise<IncomingMessage> {
  const { signal } = deadline;
  // A literal IPv6 host is written in brackets in a URL, and bare elsewhere.
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
  const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
  const addresses = await checkedAddresses(host, port, options, deadline);
  // The lookup may have ended after the deadline (a family answered, the
  // other cancelled by it): the fetch is refused already, so no connection.
  if (signal.aborted) throw unreadable('timed out', 'timed out');
  const pinnedTo = options.testOnly?.repin?.(addresses) ?? addresses;
  return new Promise<IncomingMessage>((answered, failed) => {
    const common = {
      method: 'GET',
      hostname: host,
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      // Only the Host header: no user name or password, as Java sends none,
      // and no Accept-Encoding, so the body comes as it is.
      headers: { host: url.host },
      lookup: pinned(pinnedTo, port, options),
      agent: false as const,
      signal,
    };
    const request: ClientRequest =
      url.protocol === 'https:'
        ? httpsRequest({
            ...common,
            servername: isIP(host) ? undefined : host,
            rejectUnauthorized: true,
            ...(options.testOnly?.ca ? { ca: options.testOnly.ca } : {}),
          })
        : httpRequest(common);
    // A promise settles once: whichever of these comes first decides. An
    // informational answer (1xx but 101) is skipped by node, and extends
    // nothing: the deadline is the fetch's, not the request's.
    request.once('response', answered);
    request.once('error', failed);
    // With a listener, node hands over the socket of a 101 rather than
    // destroying it unreported; it is closed here.
    request.once('upgrade', (_response: IncomingMessage, socket: Duplex) => {
      socket.destroy();
      failed(unreadable('unreadable', 'switched protocols'));
    });
    // Closed with no answer, and no error said why.
    request.once('close', () => failed(unreadable('unreadable', 'closed before answering')));
    request.end();
  });
}

/**
 * The body, read until the limit and no further. The deadline ends it as it
 * ends the request: the request's signal destroys the answer too.
 */
function readBody(response: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise<Buffer>((done, failed) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const stop = (error: Error) => {
      response.destroy();
      failed(error);
    };
    response.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) stop(tooLarge(`more than ${maxBytes} bytes`));
      else chunks.push(chunk);
    });
    response.on('end', () => done(Buffer.concat(chunks)));
    response.on('error', stop);
  });
}

/** The fetch itself, every hop of it, which fetchUserAddress bounds. */
async function fetchWithin(
  address: string,
  options: FetchOptions,
  deadline: Deadline
): Promise<Buffer> {
  let url = URL.canParse(address) ? new URL(address) : null;
  for (let hop = 0; ; hop += 1) {
    if (!url) throw unreadable('unreadable', 'not an address');
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      throw unreadable('scheme', `${url.protocol} is neither http nor https`);
    const response = await ask(url, options, deadline);
    const status = response.statusCode ?? 0;
    const location = response.headers.location;
    if (REDIRECTS.has(status) && location !== undefined) {
      response.destroy();
      if (hop === MAX_REDIRECTS)
        throw unreadable('redirects', `more than ${MAX_REDIRECTS} redirects`);
      url = URL.canParse(location, url) ? new URL(location, url) : null;
      continue;
    }
    if (status >= 400) {
      response.destroy();
      // Java names the address as it was given, or as a redirect gave it.
      throw new AddressRefusal(
        422,
        'answered',
        `answered ${status}`,
        undefined,
        answeredException(status, hop === 0 ? address : url.href),
        status
      );
    }
    const declared = Number(response.headers['content-length']);
    if (Number.isFinite(declared) && declared > options.maxBytes) {
      response.destroy();
      throw tooLarge(`declares ${declared} bytes`);
    }
    return await readBody(response, options.maxBytes);
  }
}

/**
 * The connection's failures that are the address's: reset, aborted,
 * unreachable, timed out connecting, closed while written to, or a protocol
 * error (a refusal, ECONNREFUSED, is named apart); and an HTTP parser's
 * (`HPE_`) or OpenSSL's (`ERR_SSL_`), for an answer that is not HTTP or a
 * greeting that is not TLS. `UND_ERR_SOCKET` is undici's (the global
 * fetch's) for a connection the server closed before or while answering,
 * `UND_ERR_RES_CONTENT_LENGTH_MISMATCH` its body shorter or longer than
 * declared, and `UND_ERR_HEADERS_OVERFLOW` its headers past undici's limit.
 */
const REMOTE_FAILURES = new Set([
  'ECONNRESET',
  'ECONNABORTED',
  'EHOSTUNREACH',
  'EHOSTDOWN',
  'ENETUNREACH',
  'ENETDOWN',
  'ETIMEDOUT',
  'EPIPE',
  'EPROTO',
  'UND_ERR_SOCKET',
  'UND_ERR_RES_CONTENT_LENGTH_MISMATCH',
  'UND_ERR_HEADERS_OVERFLOW',
]);

/**
 * undici's own timeouts: connecting (10 s, inside the callers' deadlines),
 * waiting for the headers, and between the body's chunks. The server's
 * slowness, as a deadline passing is.
 */
const UNDICI_TIMEOUTS = new Set([
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

/**
 * Whose fault a failure met while fetching from a third-party server is: the
 * server's -- its connection refused, a certificate not trusted, unreachable
 * or not answering HTTP, or timed out -- or, null, node's own (a bug, too
 * many open files), which is never told as the server's. The one reading of
 * a fetch's failure, for an address a visitor gave (fetchUserAddress) and
 * for the global fetch's to a PSICQUIC service or Europe PMC (fetchFailure).
 */
export type ServerFailure = 'refused' | 'certificate' | 'unreachable' | 'timed out';

export function serverFailure(caught: unknown): ServerFailure | null {
  if (!(caught instanceof Error)) return null;
  // undici's parser names its failure, a code or none (an answer not HTTP at all).
  if (caught.name === 'HTTPParserError') return 'unreachable';
  const code = 'code' in caught ? String(caught.code) : '';
  if (code === 'ECONNREFUSED') return 'refused';
  // Node's own TLS codes, and OpenSSL's for a certificate it will not trust.
  if (/^ERR_TLS_|CERT|SELF_SIGNED|UNABLE_TO_/.test(code)) return 'certificate';
  // zlib's (`Z_`) and brotli's (`ERR__ERROR_FORMAT_`) for a body that says it is
  // compressed and is not: undici decompresses what the server sends.
  if (REMOTE_FAILURES.has(code) || /^(HPE_|ERR_SSL_|Z_|ERR__ERROR_FORMAT_)/.test(code))
    return 'unreachable';
  if (UNDICI_TIMEOUTS.has(code)) return 'timed out';
  return null;
}

/**
 * Whose fault the global fetch's failure is, as serverFailure tells it, and
 * a name that does not exist (noSuchName: NXDOMAIN, no record) the server's
 * too, `unresolved`. undici wraps the failure in a TypeError (`fetch
 * failed`, or `terminated` while the body was read) whose cause is the
 * socket's, the parser's or the lookup's. The caller tells its own
 * deadline's passing apart first: that is the server's timing out.
 *
 * Under `fetch failed`, which undici gives only once it has a request to
 * send, what it fails on is what the server sent: a redirect loop or one to
 * another scheme (no code), a `Location` that is no URL (`ERR_INVALID_URL`),
 * a status line below 100 (`ERR_ASSERTION`). Our own URL that does not parse
 * fails before, as `Failed to parse URL from …`, and stays ours.
 *
 * A lookup's `EAI_AGAIN` is null, node's: getaddrinfo answers it both for our
 * own resolver failing and for a name server answering SERVFAIL, and cannot
 * tell them apart. The custom PSICQUIC path's c-ares can, and counts
 * ESERVFAIL as the address's.
 */
export function fetchFailure(caught: unknown): ServerFailure | 'unresolved' | null {
  const wrapped = caught instanceof TypeError && caught.cause !== undefined ? caught : null;
  const cause = wrapped ? wrapped.cause : caught;
  if (cause instanceof Error && !(cause instanceof AggregateError) && noSuchName(cause))
    return 'unresolved';
  const failure = serverFailure(cause);
  if (failure !== null || wrapped?.message !== 'fetch failed') return failure;
  if (!(cause instanceof Error)) return null;
  const code = 'code' in cause && cause.code !== undefined ? String(cause.code) : '';
  return code === '' || ANSWER_REFUSED.has(code) ? 'unreachable' : null;
}

/** undici's codes under `fetch failed` for what a server sent (fetchFailure). */
const ANSWER_REFUSED = new Set(['ERR_INVALID_URL', 'ERR_ASSERTION']);

/**
 * The content at an address a visitor gave, fetched once within the bounds
 * above. Throws an AddressRefusal, a 431 when the content is too large and
 * a 422 for every other failure of the address; a fault of node's own is
 * thrown on as it is.
 */
export async function fetchUserAddress(address: string, options: FetchOptions): Promise<Buffer> {
  const timeout = AbortSignal.timeout(options.timeoutMs);
  const deadline: Deadline = {
    // The caller's end ends it as the deadline does.
    signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
    ends: Date.now() + options.timeoutMs,
  };
  const { signal } = deadline;
  try {
    return await beforeDeadline(fetchWithin(address, options, deadline), signal);
  } catch (caught) {
    if (options.signal?.aborted) throw unreadable('cancelled', 'cancelled', caught);
    if (caught instanceof AddressRefusal) throw caught;
    if (signal.aborted) throw unreadable('timed out', 'timed out', caught);
    const detail = caught instanceof Error ? caught.message : 'failed';
    const failure = serverFailure(caught);
    if (failure === 'refused') throw unreadable('unreachable', detail, caught, CONNECTION_REFUSED);
    if (failure === 'certificate') throw unreadable('certificate', detail, caught);
    if (failure === 'unreachable') throw unreadable('unreachable', detail, caught);
    // undici's timeouts, which node:http's fetch here never gives.
    if (failure === 'timed out') throw unreadable('timed out', detail, caught);
    // Anything else is node's own fault (a bug, too many open files, its
    // name server): thrown on as it is, never told as the address's failure.
    throw caught;
  }
}
