// @vitest-environment node
//
// Fetching an address a visitor gave (spec 033 T021, research R6): only http
// and https, certificates checked against the name, no address that is not
// public (at every redirect, and on the address connected to), one deadline,
// the size counted while reading, and one fetch. Against servers on loopback
// only: the names are the spec's own resolver's or the spec's own name
// server's, never the system's DNS.
import { execFileSync } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { Resolver as CaresResolver } from 'node:dns/promises';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { type IncomingMessage, type ServerResponse, createServer as createHttp } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { type Server, type Socket, createServer as createTcp, isIPv4 } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TLSSocket } from 'node:tls';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ResolverOptions } from 'node:dns';
import {
  AddressRefusal,
  CONNECTION_REFUSED,
  FAMILY_GRACE_MS,
  REFUSAL_REASONS,
  type FetchOptions,
  type QueryResolver,
  type Resolved,
  caresResolver,
  fetchUserAddress,
  publicAddress,
  resolverSettings,
  fetchFailure,
  serverFailure,
} from './user-address-fetch.ts';

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

/** The port a listening server was given. */
function portOf(server: Server): number {
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('not listening on a port');
  return address.port;
}

const open: { close: () => void }[] = [];
afterEach(() => {
  for (const server of open.splice(0)) server.close();
});

/**
 * A server on a loopback address (127.0.0.1 unless another is named), its
 * port, every request it was asked, and every connection made to it.
 */
async function serve(handler: Handler, host = '127.0.0.1') {
  const seen: IncomingMessage[] = [];
  const sockets = new Set<Socket>();
  const server = createHttp((request, response) => {
    seen.push(request);
    handler(request, response);
  });
  server.on('connection', (socket) => sockets.add(socket));
  await new Promise<void>((ready) => server.listen(0, host, ready));
  open.push({
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  });
  return { port: portOf(server), seen, connections: () => sockets.size };
}

/**
 * A server on 127.0.0.2: loopback, so refused even with the spec's
 * allowance, but listening, so a fetch that got past a check would be
 * answered and seen. Linux answers the whole of 127/8.
 */
const forbidden = () =>
  serve((_request, response) => response.end('should never be read'), '127.0.0.2');

/**
 * A bare TCP server on a loopback address, writing what it is told to when
 * a request arrives, and counting connections and the bytes it received.
 */
async function raw(onRequest: (socket: Socket) => void, host = '127.0.0.1') {
  const sockets = new Set<Socket>();
  let bytes = 0;
  let closed = 0;
  const server = createTcp((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => (closed += 1));
    socket.on('data', (chunk: Buffer) => (bytes += chunk.length));
    socket.once('data', () => onRequest(socket));
  });
  await new Promise<void>((ready) => server.listen(0, host, ready));
  open.push({
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  });
  return {
    port: portOf(server),
    connections: () => sockets.size,
    closed: () => closed,
    bytes: () => bytes,
  };
}

/** Whether a condition holds within some milliseconds, looked at every 10. */
async function within(holds: () => boolean, ms: number): Promise<boolean> {
  const ends = Date.now() + ms;
  while (!holds() && Date.now() < ends) await new Promise((later) => setTimeout(later, 10));
  return holds();
}

/** An address's bytes, as a name server writes it in an A or AAAA record. */
function addressBytes(address: string): Buffer {
  if (isIPv4(address)) return Buffer.from(address.split('.').map(Number));
  const [head = '', tail = ''] = address.split('::');
  const front = head ? head.split(':') : [];
  const back = tail ? tail.split(':') : [];
  const groups = [...front, ...Array<string>(8 - front.length - back.length).fill('0'), ...back];
  const bytes = Buffer.alloc(16);
  groups.forEach((group, at) => bytes.writeUInt16BE(parseInt(group, 16), at * 2));
  return bytes;
}

/** What the spec's name server answers a query with: addresses, or nothing at all. */
type Answer = string[] | 'drop';

/**
 * A name server on 127.0.0.1 (UDP), answering A and AAAA queries from a
 * table: a name it lacks is NXDOMAIN, a family it lacks has no data, and
 * 'drop' is never answered. It records each query, a retry included.
 */
async function nameServer(records: Record<string, { a?: Answer; aaaa?: Answer }>) {
  const asked: string[] = [];
  const socket = createSocket('udp4');
  socket.on('message', (query, from) => {
    // The question: its labels from byte 12 to a zero length, then its type and class.
    let at = 12;
    const labels: string[] = [];
    while (at < query.length && query[at] !== 0) {
      const length = query[at] ?? 0;
      labels.push(query.subarray(at + 1, at + 1 + length).toString('latin1'));
      at += 1 + length;
    }
    const type = query.readUInt16BE(at + 1);
    const name = labels.join('.').toLowerCase();
    asked.push(`${type === 1 ? 'A' : type === 28 ? 'AAAA' : type} ${name}`);
    const entry = records[name];
    const answer = entry === undefined ? null : ((type === 1 ? entry.a : entry.aaaa) ?? []);
    if (answer === 'drop') return;
    const header = Buffer.alloc(12);
    query.copy(header, 0, 0, 2);
    // A response, recursion asked and available; NOERROR or NXDOMAIN.
    header.writeUInt16BE(answer === null ? 0x8183 : 0x8180, 2);
    header.writeUInt16BE(1, 4);
    header.writeUInt16BE(answer?.length ?? 0, 6);
    const answers = (answer ?? []).map((address) => {
      const data = addressBytes(address);
      const fixed = Buffer.alloc(12);
      fixed.writeUInt16BE(0xc00c, 0); // the name: a pointer to the question's
      fixed.writeUInt16BE(type, 2);
      fixed.writeUInt16BE(1, 4); // IN
      fixed.writeUInt32BE(60, 6); // TTL
      fixed.writeUInt16BE(data.length, 10);
      return Buffer.concat([fixed, data]);
    });
    socket.send(
      Buffer.concat([header, query.subarray(12, at + 5), ...answers]),
      from.port,
      from.address
    );
  });
  await new Promise<void>((ready) => socket.bind(0, '127.0.0.1', ready));
  open.push({ close: () => socket.close() });
  const { port } = socket.address();
  return {
    asked,
    /** c-ares's resolver, as the fetch uses it, asking this server only. */
    resolver: (graceMs?: number) =>
      caresResolver((settings) => {
        const resolver = new CaresResolver(settings);
        resolver.setServers([`127.0.0.1:${port}`]);
        return resolver;
      }, graceMs),
  };
}

/** The code of the error a refusal was caused by, if it has one. */
function causeCode(refused: AddressRefusal): unknown {
  const cause = refused.cause;
  return cause instanceof Error && 'code' in cause ? cause.code : undefined;
}

/** A resolver answering from a table, and counting what it is asked. */
function table(names: Record<string, string[]>) {
  const asked: string[] = [];
  const resolve = (name: string): Promise<Resolved[]> => {
    asked.push(name);
    const found = names[name];
    if (!found)
      return Promise.reject(Object.assign(new Error(`ENOTFOUND ${name}`), { code: 'ENOTFOUND' }));
    return Promise.resolve(
      found.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))
    );
  };
  return { resolve, asked };
}

const LOCAL = table({ 'files.test': ['127.0.0.1'] });
/** Loopback allowed, as the spec's own servers need it, and nothing else. */
const BASE: FetchOptions = {
  timeoutMs: 2_000,
  maxBytes: 1_000,
  resolve: LOCAL.resolve,
  testOnly: { loopback: true },
};

/** The refusal a fetch throws, or a failure of the spec when it throws none. */
async function refusal(address: string, options: FetchOptions = BASE): Promise<AddressRefusal> {
  const caught: unknown = await fetchUserAddress(address, options).then(
    () => null,
    (error: unknown) => error
  );
  if (!(caught instanceof AddressRefusal))
    throw new Error(`expected a refusal, got ${String(caught)}`);
  return caught;
}

/**
 * Every refused range with its first and last address, both refused, and
 * the public address just below and just above it, both allowed (null where
 * the neighbour is not public for another reason, or there is none).
 */
const RANGES: [string, string, string, string | null, string | null][] = [
  ['0.0.0.0/8', '0.0.0.0', '0.255.255.255', null, '1.0.0.0'],
  ['10.0.0.0/8', '10.0.0.0', '10.255.255.255', '9.255.255.255', '11.0.0.0'],
  ['100.64.0.0/10', '100.64.0.0', '100.127.255.255', '100.63.255.255', '100.128.0.0'],
  ['127.0.0.0/8', '127.0.0.0', '127.255.255.255', '126.255.255.255', '128.0.0.0'],
  ['169.254.0.0/16', '169.254.0.0', '169.254.255.255', '169.253.255.255', '169.255.0.0'],
  ['172.16.0.0/12', '172.16.0.0', '172.31.255.255', '172.15.255.255', '172.32.0.0'],
  ['192.0.0.0/24', '192.0.0.0', '192.0.0.255', '191.255.255.255', '192.0.1.0'],
  ['192.0.2.0/24', '192.0.2.0', '192.0.2.255', '192.0.1.255', '192.0.3.0'],
  ['192.88.99.0/24', '192.88.99.0', '192.88.99.255', '192.88.98.255', '192.88.100.0'],
  ['192.168.0.0/16', '192.168.0.0', '192.168.255.255', '192.167.255.255', '192.169.0.0'],
  ['198.18.0.0/15', '198.18.0.0', '198.19.255.255', '198.17.255.255', '198.20.0.0'],
  ['198.51.100.0/24', '198.51.100.0', '198.51.100.255', '198.51.99.255', '198.51.101.0'],
  ['203.0.113.0/24', '203.0.113.0', '203.0.113.255', '203.0.112.255', '203.0.114.0'],
  ['224.0.0.0/4', '224.0.0.0', '239.255.255.255', '223.255.255.255', null],
  ['240.0.0.0/4', '240.0.0.0', '255.255.255.255', null, null],
  // IPv6: everything outside 2000::/3, and the special blocks inside it.
  ['below 2000::/3', '::', '1fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', null, '2000::'],
  ['above 2000::/3', '4000::', 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', '3fff:1000::', null],
  [
    '2001::/23',
    '2001::',
    '2001:1ff:ffff:ffff:ffff:ffff:ffff:ffff',
    '2000:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
    '2001:200::',
  ],
  [
    '2001:db8::/32',
    '2001:db8::',
    '2001:db8:ffff:ffff:ffff:ffff:ffff:ffff',
    '2001:db7:ffff:ffff:ffff:ffff:ffff:ffff',
    '2001:db9::',
  ],
  [
    '2002::/16',
    '2002::',
    '2002:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
    '2001:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
    '2003::',
  ],
  [
    '3fff::/20',
    '3fff::',
    '3fff:fff:ffff:ffff:ffff:ffff:ffff:ffff',
    '3ffe:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
    '3fff:1000::',
  ],
  // IPv4 mapped and translated, judged as the IPv4 address they carry.
  [
    '::ffff:10.0.0.0/104',
    '::ffff:10.0.0.0',
    '::ffff:aff:ffff',
    '::ffff:9.255.255.255',
    '::ffff:b00:0',
  ],
  [
    '::ffff:224.0.0.0/99',
    '::ffff:224.0.0.0',
    '::ffff:255.255.255.255',
    '::ffff:223.255.255.255',
    null,
  ],
  [
    '64:ff9b::10.0.0.0/104',
    '64:ff9b::10.0.0.0',
    '64:ff9b::aff:ffff',
    '64:ff9b::9.255.255.255',
    '64:ff9b::11.0.0.0',
  ],
];

describe('which addresses are public', () => {
  describe.each(RANGES)('%s', (_range, first, last, below, above) => {
    it(`refuses ${first} and ${last}`, () => {
      expect([publicAddress(first), publicAddress(last)]).toEqual([false, false]);
    });
    if (below)
      it(`allows ${below}, just below`, () => {
        expect(publicAddress(below)).toBe(true);
      });
    if (above)
      it(`allows ${above}, just above`, () => {
        expect(publicAddress(above)).toBe(true);
      });
  });

  it.each([
    ['127.0.0.1'],
    ['127.255.0.9'],
    ['::1'],
    ['0.0.0.0'],
    ['0.1.2.3'],
    ['::'],
    ['10.0.0.1'],
    ['172.16.0.1'],
    ['172.31.255.255'],
    ['192.168.1.1'],
    ['fc00::1'],
    ['fd12:3456::1'],
    ['169.254.0.1'],
    ['169.254.169.254'],
    ['fe80::1'],
    ['fe80::1%eth0'],
    ['100.64.0.1'],
    ['100.127.255.255'],
    ['224.0.0.1'],
    ['239.255.255.250'],
    ['240.0.0.1'],
    ['255.255.255.255'],
    ['ff02::1'],
    ['fec0::1'],
    ['192.0.0.8'],
    ['192.0.2.1'],
    ['198.18.0.1'],
    ['198.51.100.1'],
    ['203.0.113.1'],
    ['2001:db8::1'],
    ['2001::1'],
    ['2002:7f00:1::1'],
    ['::ffff:127.0.0.1'],
    ['::ffff:7f00:1'],
    ['::ffff:10.0.0.1'],
    ['::ffff:a9fe:a9fe'],
    ['::ffff:0:0'],
    ['::127.0.0.1'],
    ['64:ff9b::7f00:1'],
    ['64:ff9b::10.1.2.3'],
    ['not an address'],
  ])('refuses %s', (address) => {
    expect(publicAddress(address)).toBe(false);
  });

  it.each([
    ['8.8.8.8'],
    ['1.1.1.1'],
    ['100.63.255.255'],
    ['100.128.0.0'],
    ['172.15.255.255'],
    ['172.32.0.0'],
    ['169.253.255.255'],
    ['223.255.255.255'],
    ['2606:4700:4700::1111'],
    ['2a00:1450:4009:81f::200e'],
    ['::ffff:8.8.8.8'],
    ['64:ff9b::808:808'],
  ])('allows %s', (address) => {
    expect(publicAddress(address)).toBe(true);
  });
});

describe('fetching an address a visitor gave', () => {
  it('fetches the content once, connected to the checked address under the name', async () => {
    const resolver = table({ 'files.test': ['127.0.0.1'] });
    const server = await serve((_request, response) => response.end('P04637\tQ14204\n'));
    const body = await fetchUserAddress(`http://files.test:${server.port}/pairs.txt?x=1`, {
      ...BASE,
      resolve: resolver.resolve,
    });
    expect(body.toString()).toBe('P04637\tQ14204\n');
    // Once: Java asks twice, once to read and once for the type.
    expect(server.seen).toHaveLength(1);
    expect(server.seen[0]?.url).toBe('/pairs.txt?x=1');
    expect(server.seen[0]?.headers.host).toBe(`files.test:${server.port}`);
    // The name was resolved once, here: the system's DNS knows no such name,
    // so the connection went to the address the check passed.
    expect(resolver.asked).toEqual(['files.test']);
  });

  it('sends no user name or password, as Java sends none', async () => {
    const server = await serve((_request, response) => response.end('ok'));
    await fetchUserAddress(`http://someone:secret@files.test:${server.port}/`, BASE);
    expect(server.seen[0]?.headers.authorization).toBeUndefined();
  });

  it('refuses an address that is not http or https, or not an address', async () => {
    for (const address of [
      'ftp://files.test/pairs.txt',
      'file:///etc/hostname',
      'data:,P04637',
      'pairs.txt',
      '',
    ])
      expect((await refusal(address)).status).toBe(422);
  });

  it('refuses a literal address that is not public, in any notation, without connecting', async () => {
    const server = await serve((_request, response) => response.end('ok'));
    const other = await forbidden();
    const strict: FetchOptions = { timeoutMs: BASE.timeoutMs, maxBytes: BASE.maxBytes };
    for (const host of [
      '127.0.0.1',
      '2130706433',
      '0x7f000001',
      '0177.0.0.1',
      '127.1',
      '[::1]',
      '[::ffff:127.0.0.1]',
      '[::ffff:7f00:1]',
      '0',
    ]) {
      const refused = await refusal(`http://${host}:${server.port}/`, strict);
      expect(refused.status).toBe(422);
      expect(refused.javaMessage).toBeNull();
    }
    for (const host of ['127.0.0.2', '2130706434', '0x7f000002', '[::ffff:127.0.0.2]'])
      expect((await refusal(`http://${host}:${other.port}/`)).status).toBe(422);
    // The cloud metadata address, at a port nothing answers on.
    expect((await refusal(`http://169.254.169.254:${server.port}/latest/`, strict)).status).toBe(
      422
    );
    expect((await refusal(`http://[fd00:ec2::254]:${server.port}/`, strict)).status).toBe(422);
    expect(server.connections()).toBe(0);
    expect(other.connections()).toBe(0);
  });

  it('refuses localhost as c-ares resolves it, to loopback', async () => {
    const server = await serve((_request, response) => response.end('ok'));
    const dns = await nameServer({ localhost: { a: ['127.0.0.1'], aaaa: ['::1'] } });
    const strict: FetchOptions = { timeoutMs: 2_000, maxBytes: 1_000, resolve: dns.resolver() };
    const refused = await refusal(`http://localhost:${server.port}/`, strict);
    expect(refused.status).toBe(422);
    expect(refused.message).toBe('localhost resolves to 127.0.0.1, not a public address');
    expect(new Set(dns.asked)).toEqual(new Set(['A localhost', 'AAAA localhost']));
    expect(server.connections()).toBe(0);
  });

  it('allows the spec only 127.0.0.1 itself, no other loopback address', async () => {
    const other = await forbidden();
    expect((await refusal(`http://127.0.0.2:${other.port}/`)).status).toBe(422);
    expect((await refusal(`http://[::1]:${other.port}/`)).status).toBe(422);
    expect(other.connections()).toBe(0);
  });

  it('refuses a name that resolves to an address that is not public', async () => {
    const other = await forbidden();
    const resolver = table({
      'private.test': ['10.0.0.5'],
      'metadata.test': ['169.254.169.254'],
      'mapped.test': ['::ffff:127.0.0.1'],
      'loop.test': ['127.0.0.2'],
      'none.test': [],
    });
    for (const name of [
      'private.test',
      'metadata.test',
      'mapped.test',
      'loop.test',
      'none.test',
      'unknown.test',
    ])
      expect(
        (await refusal(`http://${name}:${other.port}/`, { ...BASE, resolve: resolver.resolve }))
          .status
      ).toBe(422);
    expect(other.connections()).toBe(0);
  });

  it('refuses a name that resolves to one allowed address and one that is not', async () => {
    // The spec's 127.0.0.1 stands for a public address, with the same port
    // open on both, so either connection would be answered.
    const server = await serve((_request, response) => response.end('ok'));
    const twin = createHttp((_request, response) => response.end('ok'));
    let twinConnections = 0;
    twin.on('connection', () => (twinConnections += 1));
    await new Promise<void>((ready) => twin.listen(server.port, '127.0.0.2', ready));
    open.push({
      close: () => {
        twin.closeAllConnections();
        twin.close();
      },
    });
    for (const both of [
      ['127.0.0.1', '127.0.0.2'],
      ['127.0.0.2', '127.0.0.1'],
      ['127.0.0.1', '10.0.0.1'],
    ]) {
      const resolver = table({ 'both.test': both });
      expect(
        (await refusal(`http://both.test:${server.port}/`, { ...BASE, resolve: resolver.resolve }))
          .status
      ).toBe(422);
    }
    expect(server.connections() + twinConnections).toBe(0);
  });

  it('checks every redirect as the first address, the relative ones resolved where they were given', async () => {
    const other = await forbidden();
    const server = await serve((request, response) => {
      const to: Record<string, string> = {
        '/private': `http://127.0.0.2:${other.port}/pairs.txt`,
        '/private-name': `http://loop.test:${other.port}/pairs.txt`,
        '/decimal': `http://2130706434:${other.port}/pairs.txt`,
        '/far': 'http://10.0.0.1/pairs.txt',
        '/scheme': 'file:///etc/hostname',
        '/ftp': `ftp://files.test:${server.port}/pairs.txt`,
        '/relative': '/a/b/hop',
        '/a/b/hop': 'next/pairs.txt',
      };
      const location = to[request.url ?? ''];
      if (location) {
        response.writeHead(302, { location });
        response.end();
      } else response.end(`at ${request.url}`);
    });
    const resolver = table({ 'files.test': ['127.0.0.1'], 'loop.test': ['127.0.0.2'] });
    const options = { ...BASE, resolve: resolver.resolve };
    const at = `http://files.test:${server.port}`;
    for (const path of ['/private', '/private-name', '/decimal', '/far', '/scheme', '/ftp'])
      expect((await refusal(`${at}${path}`, options)).status).toBe(422);
    expect(other.connections()).toBe(0);
    // Each redirect of the six once, and nothing after the refused ones.
    expect(server.seen.map((request) => request.url)).toEqual([
      '/private',
      '/private-name',
      '/decimal',
      '/far',
      '/scheme',
      '/ftp',
    ]);
    const body = await fetchUserAddress(`${at}/relative`, options);
    expect(body.toString()).toBe('at /a/b/next/pairs.txt');
  });

  it('follows five redirects and refuses a sixth', async () => {
    const server = await serve((request, response) => {
      const step = Number(/^\/(\d+)$/.exec(request.url ?? '')?.[1] ?? 0);
      if (step > 0) {
        response.writeHead(307, { location: `/${step - 1}` });
        response.end();
      } else response.end('arrived');
    });
    const at = `http://files.test:${server.port}`;
    expect((await fetchUserAddress(`${at}/5`, BASE)).toString()).toBe('arrived');
    expect((await refusal(`${at}/6`)).status).toBe(422);
  });

  it('refuses an answer of 400 or more, as HttpURLConnection does', async () => {
    const server = await serve((request, response) => {
      response.statusCode = Number(request.url?.slice(1));
      response.end('not here');
    });
    for (const status of [400, 404, 500])
      expect((await refusal(`http://files.test:${server.port}/${status}`)).status).toBe(422);
  });

  // A custom PSICQUIC token's read answers with these (T022); TokenAnswerProbe saw each from Java.
  it("gives HttpURLConnection's exception for an answer of 400 or more, at the address answering", async () => {
    const server = await serve((request, response) => {
      if (request.url === '/moved') response.writeHead(302, { location: '/404' });
      else response.statusCode = Number(request.url?.slice(1));
      response.end('not here');
    });
    const at = `http://files.test:${server.port}`;
    const exceptions: (string | null)[] = [];
    for (const path of ['/404', '/410', '/400', '/500', '/moved'])
      exceptions.push((await refusal(`${at}${path}`)).javaException);
    expect(exceptions).toEqual([
      `java.io.FileNotFoundException: ${at}/404`,
      `java.io.FileNotFoundException: ${at}/410`,
      `java.io.IOException: Server returned HTTP response code: 400 for URL: ${at}/400`,
      `java.io.IOException: Server returned HTTP response code: 500 for URL: ${at}/500`,
      `java.io.FileNotFoundException: ${at}/404`,
    ]);
  });

  it("gives Java's exception for a name that does not resolve and a connection refused, and none for node's own refusals", async () => {
    expect((await refusal('http://nowhere.test/')).javaException).toBe(
      'java.net.UnknownHostException: nowhere.test'
    );
    const closed = createHttp();
    await new Promise<void>((ready) => closed.listen(0, '127.0.0.1', ready));
    const port = portOf(closed);
    await new Promise<void>((done) => closed.close(() => done()));
    expect((await refusal(`http://files.test:${port}/`)).javaException).toBe(CONNECTION_REFUSED);
    expect((await refusal('http://127.0.0.2/')).javaException).toBeNull();
    const slow = {
      ...BASE,
      timeoutMs: 300,
      resolve: () => new Promise<Resolved[]>(() => undefined),
    };
    expect((await refusal('http://slow.test/', slow)).javaException).toBeNull();
  });

  it('ends a fetch whose server never answers within the deadline', async () => {
    const server = await serve(() => undefined);
    const started = Date.now();
    expect(
      (await refusal(`http://files.test:${server.port}/`, { ...BASE, timeoutMs: 300 })).status
    ).toBe(422);
    expect(Date.now() - started).toBeLessThan(1_500);
  });

  it('ends a fetch whose body trickles past the deadline', async () => {
    const server = await serve((_request, response) => {
      response.write('P');
      const drip = setInterval(() => response.write('0'), 20);
      response.on('close', () => clearInterval(drip));
    });
    const started = Date.now();
    expect(
      (
        await refusal(`http://files.test:${server.port}/`, {
          ...BASE,
          timeoutMs: 300,
          maxBytes: 1e6,
        })
      ).status
    ).toBe(422);
    expect(Date.now() - started).toBeLessThan(1_500);
  });

  it('ends a fetch whose name never resolves within the deadline', async () => {
    const options: FetchOptions = {
      ...BASE,
      timeoutMs: 300,
      resolve: () => new Promise<Resolved[]>(() => undefined),
    };
    const started = Date.now();
    expect((await refusal('http://slow.test/', options)).status).toBe(422);
    expect(Date.now() - started).toBeLessThan(1_500);
  });

  it.each([
    ['switches protocols and keeps the connection open', 'upgrade-open', /^switched protocols$/],
    ['switches protocols and closes the connection', 'upgrade-close', /^switched protocols$/],
    ['closes the connection before answering', 'close', /^socket hang up$/],
    ['sends informational answers and nothing else', 'informational', /^timed out/],
  ])(
    'ends a fetch whose server %s, within the deadline, and closes the connection',
    async (_case, behaviour, why) => {
      const server = await raw((socket) => {
        const upgrade =
          'HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n';
        if (behaviour === 'upgrade-open') socket.write(upgrade);
        else if (behaviour === 'upgrade-close') socket.end(upgrade);
        else if (behaviour === 'close') socket.destroy();
        else {
          // Each is skipped, and none extends the deadline.
          const drip = setInterval(() => socket.write('HTTP/1.1 102 Processing\r\n\r\n'), 20);
          socket.on('close', () => clearInterval(drip));
        }
      });
      // Only the informational case waits for the deadline: in the others the
      // deadline is far off, so it cannot be what closes the connection.
      const timeoutMs = behaviour === 'informational' ? 500 : 5_000;
      const started = Date.now();
      const refused = await refusal(`http://files.test:${server.port}/`, { ...BASE, timeoutMs });
      expect(refused.status).toBe(422);
      expect(refused.message).toMatch(why);
      expect(Date.now() - started).toBeLessThan(1_500);
      // The server sees the connection closed: a socket handed over with a 101
      // is not left open.
      expect(server.connections()).toBe(1);
      expect(await within(() => server.closed() === 1, 500)).toBe(true);
    }
  );

  it('opens no connection when the name resolves only after the deadline', async () => {
    // A answers at once; AAAA is dropped, and its grace outlasts the deadline,
    // which cancels it: the lookup then ends, with A's address, after the
    // fetch was refused.
    const server = await raw((socket) =>
      socket.end('HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok')
    );
    const dns = await nameServer({ 'files.test': { a: ['127.0.0.1'], aaaa: 'drop' } });
    const refused = await refusal(`http://files.test:${server.port}/`, {
      ...BASE,
      timeoutMs: 300,
      resolve: dns.resolver(10_000),
    });
    expect(refused.message).toBe('timed out');
    expect(new Set(dns.asked)).toEqual(new Set(['A files.test', 'AAAA files.test']));
    await new Promise((later) => setTimeout(later, 200));
    expect(server.connections()).toBe(0);
  });

  it('checks the pinned addresses again before connecting, so no byte reaches one not checked', async () => {
    // The spec's seam pins the connection to 127.0.0.2 in place of the
    // checked 127.0.0.1: the pinned lookup itself must refuse it, before a
    // request or a TLS greeting is written.
    const other = await raw(
      (socket) => socket.end('HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok'),
      '127.0.0.2'
    );
    const options: FetchOptions = {
      ...BASE,
      testOnly: {
        loopback: true,
        repin: (checked) => checked.map((one) => ({ ...one, address: '127.0.0.2' })),
      },
    };
    for (const scheme of ['http', 'https']) {
      const refused = await refusal(`${scheme}://files.test:${other.port}/`, options);
      expect(refused.status).toBe(422);
      expect(refused.message).toBe('pinned to 127.0.0.2, not a public address');
    }
    expect(other.connections()).toBe(0);
    expect(other.bytes()).toBe(0);
  });

  it("throws node's own fault on as it is, not as the address's failure", async () => {
    // A fault of node's own in the request path (here the spec's seam
    // throwing): the fetch must not dress it as the address being unreachable.
    const server = await serve((_request, response) => response.end('ok'));
    const own = new TypeError('a fault of our own');
    const tooManyFiles = Object.assign(new Error('open files'), { code: 'EMFILE' });
    for (const fault of [own, tooManyFiles]) {
      const caught: unknown = await fetchUserAddress(`http://files.test:${server.port}/`, {
        ...BASE,
        testOnly: {
          loopback: true,
          repin: () => {
            throw fault;
          },
        },
      }).then(
        () => null,
        (error: unknown) => error
      );
      expect(caught).toBe(fault);
    }
    expect(server.connections()).toBe(0);
  });

  it('follows 300, 301, 302, 303 and 307 as HttpURLConnection does, and 308', async () => {
    const server = await serve((request, response) => {
      const status = Number(request.url?.slice(1));
      if (status) {
        response.writeHead(status, { location: '/arrived' });
        response.end('not followed');
      } else response.end('arrived');
    });
    for (const status of [300, 301, 302, 303, 307, 308])
      expect(
        (await fetchUserAddress(`http://files.test:${server.port}/${status}`, BASE)).toString()
      ).toBe('arrived');
    // Not a redirect: the answer is the content, as in Java.
    expect((await fetchUserAddress(`http://files.test:${server.port}/306`, BASE)).toString()).toBe(
      'not followed'
    );
  });

  it('takes content up to the limit, counted with no Content-Length', async () => {
    const server = await serve((request, response) => {
      // Written in pieces, so the answer is chunked, with no length.
      const size = Number(request.url?.slice(1));
      for (let at = 0; at < size; at += 100) response.write('x'.repeat(Math.min(100, size - at)));
      response.end();
    });
    const at = `http://files.test:${server.port}`;
    expect((await fetchUserAddress(`${at}/1000`, BASE)).length).toBe(1_000);
    const refused = await refusal(`${at}/1001`);
    expect(refused.status).toBe(431);
    expect(refused.javaMessage).toBe('Requested entity is too large');
  });

  it('refuses a declared length past the limit before reading', async () => {
    const server = await serve((_request, response) => {
      response.writeHead(200, { 'content-length': '5000' });
      response.write('x');
    });
    expect((await refusal(`http://files.test:${server.port}/`)).status).toBe(431);
  });

  it('stops reading an endless body that declares no length, at the limit', async () => {
    // HTTP/1.0 framing: the body ends when the connection closes, which this one never does.
    const sockets: Socket[] = [];
    const server = createTcp((socket) => {
      sockets.push(socket);
      socket.once('data', () => {
        socket.write('HTTP/1.0 200 OK\r\ncontent-type: text/plain\r\n\r\n');
        const flood = setInterval(() => socket.write('x'.repeat(4_096)), 1);
        socket.on('close', () => clearInterval(flood));
        socket.on('error', () => clearInterval(flood));
      });
    });
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    open.push({
      close: () => {
        for (const socket of sockets) socket.destroy();
        server.close();
      },
    });
    const port = portOf(server);
    const refused = await refusal(`http://files.test:${port}/`, {
      ...BASE,
      timeoutMs: 10_000,
      maxBytes: 100_000,
    });
    expect(refused.status).toBe(431);
  });

  it('reads only the declared bytes of a body longer than its Content-Length', async () => {
    const server = await serve((_request, response) => {
      response.socket?.write(
        'HTTP/1.1 200 OK\r\ncontent-length: 4\r\nconnection: close\r\n\r\n' + 'x'.repeat(5_000)
      );
      response.socket?.end();
    });
    const body = await fetchUserAddress(`http://files.test:${server.port}/`, BASE);
    expect(body.toString()).toBe('xxxx');
  });
});

describe('resolving a name by c-ares', () => {
  /** A stand-in for c-ares's resolver, answering as told and recording its settings. */
  function fake(four: string[] | Error | 'never', six: string[] | Error | 'never') {
    const made: ResolverOptions[] = [];
    let cancelled = 0;
    const cancellers: (() => void)[] = [];
    const answer = (given: string[] | Error | 'never') =>
      given === 'never'
        ? new Promise<string[]>((_resolved, failed) =>
            cancellers.push(() =>
              failed(Object.assign(new Error('cancelled'), { code: 'ECANCELLED' }))
            )
          )
        : given instanceof Error
          ? Promise.reject(given)
          : Promise.resolve(given);
    const make = (settings: ResolverOptions): QueryResolver => {
      made.push(settings);
      return {
        resolve4: () => answer(four),
        resolve6: () => answer(six),
        cancel: () => {
          cancelled += 1;
          for (const cancel of cancellers.splice(0)) cancel();
        },
      };
    };
    return { resolve: caresResolver(make), made, cancelled: () => cancelled };
  }
  const noData = () => Object.assign(new Error('queryAaaa ENODATA'), { code: 'ENODATA' });
  const live = () => new AbortController().signal;

  it('gives c-ares tries that end within the time left', () => {
    for (const remaining of [1, 7, 300, 15_000]) {
      const settings = resolverSettings(remaining);
      expect(settings.tries).toBe(2);
      expect(settings.timeout).toBeGreaterThanOrEqual(1);
      expect(settings.maxTimeout).toBe(settings.timeout);
      expect((settings.timeout ?? 0) * (settings.tries ?? 0)).toBeLessThanOrEqual(
        Math.max(remaining + 1, 2)
      );
    }
    expect(resolverSettings(15_000)).toEqual({ timeout: 7_500, tries: 2, maxTimeout: 7_500 });
  });

  it('asks for A and AAAA, the IPv4 addresses first, with the settings for the time left', async () => {
    const resolver = fake(['8.8.8.8', '1.1.1.1'], ['2606:4700:4700::1111']);
    expect(await resolver.resolve('files.test', live(), 1_000)).toEqual([
      { address: '8.8.8.8', family: 4 },
      { address: '1.1.1.1', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ]);
    expect(resolver.made).toEqual([resolverSettings(1_000)]);
  });

  it('takes one family when the other has none, and refuses a name with no address', async () => {
    expect(await fake(['8.8.8.8'], noData()).resolve('files.test', live(), 1_000)).toEqual([
      { address: '8.8.8.8', family: 4 },
    ]);
    expect(
      await fake(noData(), ['2606:4700:4700::1111']).resolve('files.test', live(), 1_000)
    ).toEqual([{ address: '2606:4700:4700::1111', family: 6 }]);
    await expect(fake(noData(), noData()).resolve('files.test', live(), 1_000)).rejects.toThrow();
    await expect(fake([], []).resolve('files.test', live(), 1_000)).rejects.toThrow();
  });

  it('asks nothing when the lookup begins after the deadline', async () => {
    const resolver = fake(['8.8.8.8'], ['2606:4700:4700::1111']);
    await expect(resolver.resolve('files.test', AbortSignal.abort(), 1_000)).rejects.toThrow(
      'files.test not looked up: the deadline has passed'
    );
    expect(resolver.made).toEqual([]);
  });

  it("keeps each family's reason when neither gives an address", async () => {
    const failed = (code: string) => Object.assign(new Error(`query ${code}`), { code });
    const caught: unknown = await fake(failed('ENOTFOUND'), failed('ESERVFAIL'))
      .resolve('files.test', live(), 1_000)
      .catch((error: unknown) => error);
    expect(caught).toBeInstanceOf(AggregateError);
    const errors: unknown[] = caught instanceof AggregateError ? caught.errors : [];
    expect(errors.map((one) => (one instanceof Error && 'code' in one ? one.code : one))).toEqual([
      'ENOTFOUND',
      'ESERVFAIL',
    ]);
  });

  it('tells a name that does not exist, or has no address, as one that does not resolve', async () => {
    const failed = (code: string) => Object.assign(new Error(`query ${code}`), { code });
    for (const [four, six] of [
      [failed('ENOTFOUND'), failed('ENOTFOUND')],
      [failed('ENODATA'), failed('ESERVFAIL')],
      [[], []],
    ] as const) {
      const { resolve } = fake(
        four instanceof Error ? four : [...four],
        six instanceof Error ? six : [...six]
      );
      const refused = await refusal('http://nowhere.test/', { ...BASE, resolve });
      expect([refused.kind, refused.javaException]).toEqual([
        'unresolved',
        'java.net.UnknownHostException: nowhere.test',
      ]);
    }
  });

  it("throws its own name server's failure on as node's fault, not the address's", async () => {
    const failed = (code: string) => Object.assign(new Error(`query ${code}`), { code });
    for (const code of ['ECONNREFUSED', 'EREFUSED', 'ETIMEOUT', 'EBADRESP']) {
      const { resolve } = fake(failed(code), failed(code));
      const caught: unknown = await fetchUserAddress('http://somewhere.test/', {
        ...BASE,
        resolve,
      }).then(
        () => null,
        (error: unknown) => error
      );
      expect(caught, code).not.toBeInstanceOf(AddressRefusal);
      expect(caught, code).toBeInstanceOf(Error);
      // The name server's own reasons kept, for the log.
      const cause = caught instanceof Error ? caught.cause : undefined;
      const errors: unknown[] = cause instanceof AggregateError ? cause.errors : [];
      expect(errors.map((one) => (one instanceof Error && 'code' in one ? one.code : one))).toEqual(
        [code, code]
      );
    }
  });

  it('refuses a name when any address of either family is not public', async () => {
    const server = await serve((_request, response) => response.end('ok'));
    for (const [four, six] of [
      [['127.0.0.1'], ['::1']],
      [['127.0.0.1'], ['fd00::1']],
      [['127.0.0.1', '10.0.0.1'], []],
    ] as const) {
      const { resolve } = fake([...four], [...six]);
      expect(
        (await refusal(`http://files.test:${server.port}/`, { ...BASE, resolve })).status
      ).toBe(422);
    }
    expect(server.connections()).toBe(0);
  });

  it('cancels the queries at the deadline, and the fetch settles then', async () => {
    const resolver = fake('never', 'never');
    const started = Date.now();
    const refused = await refusal('http://slow.test/', {
      ...BASE,
      timeoutMs: 300,
      resolve: resolver.resolve,
    });
    expect(refused.status).toBe(422);
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(resolver.cancelled()).toBe(1);
    // Given the time left of the fetch's own deadline.
    const [settings] = resolver.made;
    expect(settings?.timeout).toBeGreaterThan(100);
    expect(settings?.timeout).toBeLessThanOrEqual(150);
  });
});

describe("resolving a name by c-ares, against the spec's own name server", () => {
  it('fetches at once when the name server drops AAAA, rather than at the deadline', async () => {
    const server = await serve((_request, response) => response.end('ok'));
    const dns = await nameServer({ 'files.test': { a: ['127.0.0.1'], aaaa: 'drop' } });
    const started = Date.now();
    const body = await fetchUserAddress(`http://files.test:${server.port}/`, {
      ...BASE,
      timeoutMs: 5_000,
      resolve: dns.resolver(),
    });
    expect(body.toString()).toBe('ok');
    expect(Date.now() - started).toBeLessThan(FAMILY_GRACE_MS + 1_000);
    expect(new Set(dns.asked)).toEqual(new Set(['A files.test', 'AAAA files.test']));
  });

  it('takes AAAA at once when the name server drops A, and checks it', async () => {
    const dns = await nameServer({
      'six.test': { a: 'drop', aaaa: ['2606:4700:4700::1111'] },
      'loop6.test': { a: 'drop', aaaa: ['::1'] },
    });
    let started = Date.now();
    // Resolved only: nothing connects to a public address from a spec.
    expect(await dns.resolver()('six.test', new AbortController().signal, 5_000)).toEqual([
      { address: '2606:4700:4700::1111', family: 6 },
    ]);
    expect(Date.now() - started).toBeLessThan(FAMILY_GRACE_MS + 1_000);
    const server = await serve((_request, response) => response.end('ok'));
    started = Date.now();
    const refused = await refusal(`http://loop6.test:${server.port}/`, {
      ...BASE,
      timeoutMs: 5_000,
      resolve: dns.resolver(),
    });
    expect(refused.message).toBe('loop6.test resolves to ::1, not a public address');
    expect(Date.now() - started).toBeLessThan(FAMILY_GRACE_MS + 1_000);
    expect(server.connections()).toBe(0);
  });

  it("keeps the name server's reason when the name does not exist", async () => {
    const dns = await nameServer({});
    const refused = await refusal('http://unknown.test/', { ...BASE, resolve: dns.resolver() });
    expect(refused.message).toBe('unknown.test does not resolve');
    const cause = refused.cause;
    expect(cause).toBeInstanceOf(AggregateError);
    const errors: unknown[] = cause instanceof AggregateError ? cause.errors : [];
    expect(errors.map((one) => (one instanceof Error && 'code' in one ? one.code : one))).toEqual([
      'ENOTFOUND',
      'ENOTFOUND',
    ]);
  });
});

describe('fetching an https address', () => {
  let folder = '';
  let ca = '';
  let key = '';
  let cert = '';
  beforeAll(() => {
    folder = mkdtempSync(path.join(tmpdir(), 'user-address-fetch-'));
    const at = (name: string) => path.join(folder, name);
    const openssl = (...args: string[]) => execFileSync('openssl', args, { stdio: 'ignore' });
    openssl(
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=spec authority',
      '-keyout',
      at('ca.key'),
      '-out',
      at('ca.crt')
    );
    openssl(
      'req',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-subj',
      '/CN=upload.test',
      '-keyout',
      at('leaf.key'),
      '-out',
      at('leaf.csr')
    );
    writeFileSync(at('leaf.ext'), 'subjectAltName=DNS:upload.test\n');
    openssl(
      'x509',
      '-req',
      '-in',
      at('leaf.csr'),
      '-CA',
      at('ca.crt'),
      '-CAkey',
      at('ca.key'),
      '-CAcreateserial',
      '-days',
      '1',
      '-extfile',
      at('leaf.ext'),
      '-out',
      at('leaf.crt')
    );
    ca = readFileSync(at('ca.crt'), 'utf8');
    key = readFileSync(at('leaf.key'), 'utf8');
    cert = readFileSync(at('leaf.crt'), 'utf8');
  });
  afterAll(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  /** An https server on 127.0.0.1 with the certificate for upload.test, and the server names it was asked by. */
  async function secure() {
    const names: (string | false | null)[] = [];
    const server = createHttps({ key, cert }, (_request, response) => response.end('secure pairs'));
    server.on('secureConnection', (socket: TLSSocket) => names.push(socket.servername));
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    open.push({
      close: () => {
        server.closeAllConnections();
        server.close();
      },
    });
    return { port: portOf(server), names };
  }

  const resolver = table({ 'upload.test': ['127.0.0.1'], 'other.test': ['127.0.0.1'] });

  it('refuses a certificate no trusted authority signed', async () => {
    const server = await secure();
    const refused = await refusal(`https://upload.test:${server.port}/`, {
      ...BASE,
      resolve: resolver.resolve,
    });
    expect(refused.status).toBe(422);
    expect(causeCode(refused)).toBe('UNABLE_TO_VERIFY_LEAF_SIGNATURE');
    expect([refused.kind, refused.publicReason]).toEqual(['certificate', 'certificate refused']);
  });

  it('refuses it even when NODE_TLS_REJECT_UNAUTHORIZED says not to check', async () => {
    const server = await secure();
    const before = process.env['NODE_TLS_REJECT_UNAUTHORIZED'];
    process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0';
    try {
      const refused = await refusal(`https://upload.test:${server.port}/`, {
        ...BASE,
        resolve: resolver.resolve,
      });
      expect(refused.status).toBe(422);
      expect(causeCode(refused)).toBe('UNABLE_TO_VERIFY_LEAF_SIGNATURE');
    } finally {
      if (before === undefined) delete process.env['NODE_TLS_REJECT_UNAUTHORIZED'];
      else process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = before;
    }
  });

  it('connects to the checked address, but asks for and checks the certificate by the name', async () => {
    const server = await secure();
    const options: FetchOptions = {
      ...BASE,
      resolve: resolver.resolve,
      testOnly: { loopback: true, ca },
    };
    const body = await fetchUserAddress(`https://upload.test:${server.port}/`, options);
    expect(body.toString()).toBe('secure pairs');
    expect(server.names).toEqual(['upload.test']);
    // The same address under a name the certificate does not carry.
    const otherName = await refusal(`https://other.test:${server.port}/`, options);
    expect(otherName.status).toBe(422);
    expect(causeCode(otherName)).toBe('ERR_TLS_CERT_ALTNAME_INVALID');
    // And the address itself, which no certificate here names.
    const bare = await refusal(`https://127.0.0.1:${server.port}/`, options);
    expect(bare.status).toBe(422);
    expect(causeCode(bare)).toBe('ERR_TLS_CERT_ALTNAME_INVALID');
  });
});

describe('what a refusal may tell a visitor', () => {
  it('names its kind of failure, and no address, name or detail', async () => {
    const steps = await serve((request, response) => {
      const step = Number(/^\/(\d+)$/.exec(request.url ?? '')?.[1] ?? 0);
      if (request.url === '/big') response.end('x'.repeat(2_000));
      else if (request.url === '/never') return;
      else if (step > 0) {
        response.writeHead(307, { location: `/${step - 1}` });
        response.end();
      } else response.end('arrived');
    });
    const at = `http://files.test:${steps.port}`;
    const inside = table({ 'inside.test': ['10.1.2.3'], 'files.test': ['127.0.0.1'] });
    const options = { ...BASE, resolve: inside.resolve };
    const gone = new AbortController();
    setTimeout(() => gone.abort(), 100);
    const cases: [string, FetchOptions][] = [
      ['http://inside.test/', options],
      ['http://127.0.0.2/', options],
      ['ftp://files.test/', options],
      ['not an address', options],
      [`${at}/6`, options],
      [`${at}/big`, options],
      [`${at}/never`, { ...options, timeoutMs: 300 }],
      [`${at}/never`, { ...options, signal: gone.signal }],
      ['http://nowhere.test/', options],
    ];
    const told: [string, string][] = [];
    for (const [address, given] of cases) {
      const refused = await refusal(address, given);
      expect(refused.publicReason).toBe(REFUSAL_REASONS[refused.kind]);
      told.push([refused.kind, refused.publicReason]);
    }
    expect(told).toEqual([
      ['not public', 'not a public address'],
      ['not public', 'not a public address'],
      ['scheme', 'scheme not allowed'],
      ['unreadable', 'unreadable'],
      ['redirects', 'too many redirects'],
      ['too large', 'too large'],
      ['timed out', 'timed out'],
      ['cancelled', 'cancelled'],
      ['unresolved', 'the name does not resolve'],
    ]);
    // A name resolving inside is told as Java tells a name that does not resolve.
    expect((await refusal('http://inside.test/', options)).javaException).toBe(
      'java.net.UnknownHostException: inside.test'
    );
    expect((await refusal('http://127.0.0.2/', options)).javaException).toBeNull();
    // The detail, for the log, may name what a name resolved to; the reason never does.
    expect((await refusal('http://inside.test/', options)).message).toContain('10.1.2.3');
    for (const reason of Object.values(REFUSAL_REASONS))
      expect(reason).not.toMatch(/\d|inside|files|nowhere|test/);
  });
});

describe("the caller's own end", () => {
  it('stops the fetch at once when the caller aborts, whatever the deadline', async () => {
    const server = await serve(() => undefined);
    const gone = new AbortController();
    setTimeout(() => gone.abort(), 100);
    const started = Date.now();
    const refused = await refusal(`http://files.test:${server.port}/`, {
      ...BASE,
      timeoutMs: 10_000,
      signal: gone.signal,
    });
    expect(refused.kind).toBe('cancelled');
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});

describe('the allowlist (spec 040 T040)', () => {
  it('reaches an address it names at that port, by the address or by a name, and no other', async () => {
    const allowed = await serve((_request, response) => response.end('allowed'));
    const other = await serve((_request, response) => response.end('should never be read'));
    const options: FetchOptions = {
      timeoutMs: 2_000,
      maxBytes: 1_000,
      resolve: LOCAL.resolve,
      allowlist: [`127.0.0.1:${String(allowed.port)}`],
    };
    const port = String(allowed.port);
    expect(String(await fetchUserAddress(`http://127.0.0.1:${port}/`, options))).toBe('allowed');
    // A name: checked when resolved, and again as the connection's lookup hands it over.
    expect(String(await fetchUserAddress(`http://files.test:${port}/`, options))).toBe('allowed');
    // The same address at another port, and another loopback address: refused, unconnected.
    const elsewhere = await forbidden();
    for (const address of [
      `http://127.0.0.1:${String(other.port)}/`,
      `http://127.0.0.2:${String(elsewhere.port)}/`,
    ])
      expect((await refusal(address, options)).kind).toBe('not public');
    expect([other.connections(), elsewhere.connections()]).toEqual([0, 0]);
  });

  it('matches an https address with no port at 443', async () => {
    // Nothing listens on [::1]:443 here: allowed, the connection is refused; at 80, not allowed.
    const options: FetchOptions = { timeoutMs: 2_000, maxBytes: 1_000, allowlist: ['[::1]:443'] };
    expect((await refusal('https://[::1]/', options)).kind).not.toBe('not public');
    expect((await refusal('http://[::1]/', options)).kind).toBe('not public');
  });
});

describe('the spec-only allowances', () => {
  it('are named by no module but this one and its spec', () => {
    const tools = path.join(import.meta.dirname, '..');
    const naming: string[] = [];
    const walk = (folder: string) => {
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        const full = path.join(folder, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== 'node_modules' && entry.name !== 'fixtures') walk(full);
        } else if (
          /\.[cm]?[jt]s$/.test(entry.name) &&
          readFileSync(full, 'utf8').includes('testOnly')
        )
          naming.push(path.relative(tools, full));
      }
    };
    walk(tools);
    expect(naming.sort()).toEqual([
      'java-compat/user-address-fetch.spec.ts',
      'java-compat/user-address-fetch.ts',
    ]);
  });
});

describe("fetchFailure: whose fault the global fetch's failure is", () => {
  const coded = (code: string, name = 'Error') =>
    Object.assign(new Error(code), { code, ...(name === 'Error' ? {} : { name }) });
  /** undici's wrapping: a TypeError whose cause is the failure. */
  const wrapped = (cause: unknown) => new TypeError('fetch failed', { cause });

  it.each([
    ['ECONNREFUSED', 'refused'],
    ['ECONNRESET', 'unreachable'],
    ['UND_ERR_SOCKET', 'unreachable'],
    ['UND_ERR_RES_CONTENT_LENGTH_MISMATCH', 'unreachable'],
    ['ERR_SSL_WRONG_VERSION_NUMBER', 'unreachable'],
    ['DEPTH_ZERO_SELF_SIGNED_CERT', 'certificate'],
    ['UND_ERR_CONNECT_TIMEOUT', 'timed out'],
    ['UND_ERR_HEADERS_TIMEOUT', 'timed out'],
    ['UND_ERR_BODY_TIMEOUT', 'timed out'],
    ['UND_ERR_HEADERS_OVERFLOW', 'unreachable'],
    ['Z_DATA_ERROR', 'unreachable'],
    ['Z_BUF_ERROR', 'unreachable'],
    ['ERR__ERROR_FORMAT_PADDING_2', 'unreachable'],
    ['ERR_ASSERTION', 'unreachable'],
    ['ENOTFOUND', 'unresolved'],
    ['ENODATA', 'unresolved'],
    ['EAI_AGAIN', null],
    ['EMFILE', null],
  ])('reads a cause of %s as %j', (code, kind) => {
    expect(fetchFailure(wrapped(coded(code)))).toBe(kind);
  });

  it("reads undici's parser failure, which may have no code, as the server's", () => {
    const parser = Object.assign(new Error('Response does not match the HTTP/1.1 protocol'), {
      name: 'HTTPParserError',
      code: undefined,
    });
    expect(fetchFailure(wrapped(parser))).toBe('unreachable');
  });

  it("reads a bug, or no Error at all, as node's own", () => {
    expect(fetchFailure(new TypeError('x is not a function'))).toBe(null);
    expect(fetchFailure(wrapped('not an error'))).toBe(null);
    // Code-less, but not under undici's "fetch failed": not known to be the server's.
    expect(fetchFailure(new TypeError('terminated', { cause: new Error('x') }))).toBe(null);
  });

  it("reads a code-less failure under undici's fetch failed as the server's", () => {
    expect(fetchFailure(wrapped(new Error('redirect count exceeded')))).toBe('unreachable');
  });

  it('reads our own URL that does not parse as our own, though its cause is ERR_INVALID_URL', async () => {
    const own = await fetch('not a url').then(
      () => null,
      (error: unknown) => error
    );
    expect(own).toBeInstanceOf(TypeError);
    expect(fetchFailure(own)).toBe(null);
    // The same code under "fetch failed" is a redirect's Location: the server's.
    expect(fetchFailure(wrapped(coded('ERR_INVALID_URL')))).toBe('unreachable');
  });

  it('is serverFailure for what node:http gives, unwrapped', () => {
    expect(serverFailure(coded('ECONNREFUSED'))).toBe('refused');
    expect(serverFailure(coded('ENOTFOUND'))).toBe(null);
  });
});
