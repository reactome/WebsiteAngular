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
 *   translated into IPv6 included (`publicAddress`). The connection is then
 *   made to those checked addresses only: the request's own lookup answers
 *   them and nothing else, so a name cannot resolve to a public address for
 *   the check and a private one for the connection. The address actually
 *   connected to is checked again. The host name stays the request's, so the
 *   Host header, TLS's server name (SNI) and the certificate's check are all
 *   the name's, not the address's. A literal address, in any notation the
 *   URL parser normalises (`http://2130706433/` is 127.0.0.1), is checked
 *   after normalisation.
 * - **Redirects followed here**, at most five, each checked as the first
 *   address is. Java follows up to twenty, never from one scheme to the
 *   other, and not 308; node follows 301, 302, 303, 307 and 308 between
 *   `http` and `https` either way.
 * - **One deadline** over the whole fetch (each lookup, connection, header
 *   and body); Java waits without limit.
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
import { lookup as dnsLookup } from 'node:dns/promises';
import { type ClientRequest, type IncomingMessage, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { type LookupFunction, isIP, isIPv4, isIPv6 } from 'node:net';

/**
 * Why an address gave no content, for the endpoints to answer in Java's
 * envelope: its status, Spring's reason, Java's message (null for the 422,
 * whose UnprocessableEntityException has none), and, as this error's own
 * message, what went wrong, for the log only.
 */
export class AddressRefusal extends Error {
  readonly status: 422 | 431;
  readonly reason: 'UNPROCESSABLE_ENTITY' | 'REQUEST_HEADER_FIELDS_TOO_LARGE';
  readonly javaMessage: string | null;
  constructor(status: 422 | 431, detail: string) {
    super(detail);
    this.status = status;
    this.reason = status === 422 ? 'UNPROCESSABLE_ENTITY' : 'REQUEST_HEADER_FIELDS_TOO_LARGE';
    this.javaMessage = status === 422 ? null : 'Requested entity is too large';
  }
}

const unreadable = (detail: string) => new AddressRefusal(422, detail);
const tooLarge = (detail: string) => new AddressRefusal(431, detail);

/** One address a name resolves to, as dns.lookup gives it. */
export interface Resolved {
  address: string;
  family: number;
}

/** Every address a name resolves to. */
type Resolver = (name: string) => Promise<Resolved[]>;

const systemResolver: Resolver = (name) => dnsLookup(name, { all: true, order: 'verbatim' });

export interface FetchOptions {
  /** The longest the whole fetch may take, redirects included. */
  timeoutMs: number;
  /** The most bytes the content may have. */
  maxBytes: number;
  /** How a name is resolved; the system's, but in the specs. */
  resolve?: Resolver;
  /**
   * For this module's own spec only, which serves its pages on loopback:
   * 127.0.0.1 itself allowed (no other refused address), and a CA trusted
   * in place of the system's. Nothing else may name it, and the spec checks
   * that nothing does; no setting or request reaches it.
   */
  testOnly?: { loopback?: boolean; ca?: string };
}

/** The most redirects followed. */
const MAX_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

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

/** Whether this fetch may connect to an address: a public one, or the spec's loopback. */
function allowed(address: string, options: FetchOptions): boolean {
  return publicAddress(address) || (options.testOnly?.loopback === true && address === '127.0.0.1');
}

/**
 * The addresses a URL's host may be connected to, each checked: the literal
 * address itself, or every address its name resolves to, refused if any one
 * is not allowed.
 */
async function checkedAddresses(
  host: string,
  options: FetchOptions,
  signal: AbortSignal
): Promise<Resolved[]> {
  const literal = isIP(host);
  if (literal) {
    if (!allowed(host, options)) throw unreadable(`${host} is not a public address`);
    return [{ address: host, family: literal }];
  }
  // The deadline covers the lookup too, though a lookup cannot be stopped.
  let late: () => void = () => undefined;
  const deadline = new Promise<never>((_resolved, failed) => {
    late = () => failed(unreadable('timed out resolving'));
    if (signal.aborted) late();
    else signal.addEventListener('abort', late, { once: true });
  });
  const lookup = (options.resolve ?? systemResolver)(host).catch(() => {
    throw unreadable(`${host} does not resolve`);
  });
  const found = await Promise.race([lookup, deadline]).finally(() =>
    signal.removeEventListener('abort', late)
  );
  const refused = found.find((one) => !allowed(one.address, options));
  if (refused) throw unreadable(`${host} resolves to ${refused.address}, not a public address`);
  return found;
}

/**
 * A lookup that answers only the checked addresses, whatever it is asked:
 * the connection can reach no other.
 */
function pinned(addresses: Resolved[]): LookupFunction {
  return (_name, lookupOptions, callback) => {
    const [first] = addresses;
    if (!first) callback(new Error('no address'), '', 0);
    else if (lookupOptions.all) callback(null, addresses);
    else callback(null, first.address, first.family);
  };
}

/** The answer to one request, its body not yet read. */
async function ask(url: URL, options: FetchOptions, signal: AbortSignal): Promise<IncomingMessage> {
  // A literal IPv6 host is written in brackets in a URL, and bare elsewhere.
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
  const addresses = await checkedAddresses(host, options, signal);
  return new Promise<IncomingMessage>((answered, failed) => {
    const common = {
      method: 'GET',
      hostname: host,
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      // Only the Host header: no user name or password, as Java sends none,
      // and no Accept-Encoding, so the body comes as it is.
      headers: { host: url.host },
      lookup: pinned(addresses),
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
    request.on('socket', (socket) => {
      socket.once('connect', () => {
        // The address actually connected to, checked again.
        const remote = socket.remoteAddress;
        if (!remote || !allowed(remote, options))
          request.destroy(unreadable(`connected to ${remote ?? 'nothing'}, not a public address`));
      });
    });
    request.on('response', answered);
    request.on('error', failed);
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

/**
 * The content at an address a visitor gave, fetched once within the bounds
 * above. Throws an AddressRefusal, a 431 when the content is too large and
 * a 422 for every other failure.
 */
export async function fetchUserAddress(address: string, options: FetchOptions): Promise<Buffer> {
  const signal = AbortSignal.timeout(options.timeoutMs);
  try {
    let url = URL.canParse(address) ? new URL(address) : null;
    for (let hop = 0; ; hop += 1) {
      if (!url) throw unreadable('not an address');
      if (url.protocol !== 'http:' && url.protocol !== 'https:')
        throw unreadable(`${url.protocol} is neither http nor https`);
      const response = await ask(url, options, signal);
      const status = response.statusCode ?? 0;
      const location = response.headers.location;
      if (REDIRECTS.has(status) && location !== undefined) {
        response.destroy();
        if (hop === MAX_REDIRECTS) throw unreadable(`more than ${MAX_REDIRECTS} redirects`);
        url = URL.canParse(location, url) ? new URL(location, url) : null;
        continue;
      }
      if (status >= 400) {
        response.destroy();
        throw unreadable(`answered ${status}`);
      }
      const declared = Number(response.headers['content-length']);
      if (Number.isFinite(declared) && declared > options.maxBytes) {
        response.destroy();
        throw tooLarge(`declares ${declared} bytes`);
      }
      return await readBody(response, options.maxBytes);
    }
  } catch (caught) {
    if (caught instanceof AddressRefusal) throw caught;
    if (signal.aborted) throw unreadable('timed out');
    throw unreadable(caught instanceof Error ? caught.message : 'failed');
  }
}
