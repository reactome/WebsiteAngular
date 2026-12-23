// @vitest-environment node
//
// Fetching a resource's MITAB (spec 033 T012): the address Java builds, the
// failures Java gives, and the bounds Java lacks, against stub servers on
// loopback.
import dns from 'node:dns';
import { createServer, type Server } from 'node:http';
import { type AddressInfo, type Socket, createServer as createTcpServer } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NOT_RESPONDING,
  PsicquicFailure,
  fetchInteractions,
  laneCount,
  enterLane,
  javaUrlEncode,
  serviceAddress,
} from './psicquic-fetch.ts';
import { setRegistryReading } from './psicquic.ts';

const LINE = [
  'uniprotkb:P04637',
  'uniprotkb:Q14204',
  '-',
  '-',
  '-',
  '-',
  'psi-mi:"MI:0018"(two hybrid)',
  '-',
  'pubmed:10000001',
  'taxid:9606',
  'taxid:9606',
  'psi-mi:"MI:0915"(physical association)',
  'psi-mi:"MI:0469"(IntAct)',
  'intact:EBI-1',
  '-',
].join('\t');

/** A stub PSICQUIC server: answers by the path, and counts what it is asked. */
function stub(
  answer: (path: string) => { status?: number; body?: string; never?: boolean; delay?: number }
) {
  const seen: string[] = [];
  let running = 0;
  let most = 0;
  const server: Server = createServer((request, response) => {
    seen.push(request.url ?? '');
    running += 1;
    most = Math.max(most, running);
    const done = () => {
      running -= 1;
    };
    const { status = 200, body = '', never = false, delay = 0 } = answer(request.url ?? '');
    if (never) {
      request.on('close', done);
      return;
    }
    setTimeout(() => {
      response.statusCode = status;
      response.end(body);
      done();
    }, delay);
  });
  return new Promise<{ base: string; seen: string[]; most: () => number; close: () => void }>(
    (resolve) =>
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address() as AddressInfo;
        resolve({
          base: `http://127.0.0.1:${String(port)}/psicquic/`,
          seen,
          most: () => most,
          close: () => {
            server.closeAllConnections();
            server.close();
          },
        });
      })
  );
}

const failure = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return null;
};

/**
 * A loopback server that answers every request with `reply`'s bytes as they
 * are, and its address; undici's failures on what a server sends (spec 033
 * T026b's review).
 */
async function rawServer(reply: string) {
  const server = createTcpServer((socket) => {
    socket.on('error', () => undefined);
    socket.on('data', () => socket.end(reply));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    base: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    close: () => server.close(),
  };
}

/** What a server sends that undici fails on, each the server's failure. */
const UNDICI_REFUSES: [string, string][] = [
  [
    "headers past undici's limit",
    `HTTP/1.1 200 OK\r\nX: ${'a'.repeat(70_000)}\r\nContent-Length: 0\r\n\r\n`,
  ],
  [
    'gzip that is not',
    'HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: 10\r\n\r\nnotgzip!!!',
  ],
  [
    'brotli that is not',
    'HTTP/1.1 200 OK\r\nContent-Encoding: br\r\nContent-Length: 10\r\n\r\nnotbrotli!',
  ],
  [
    "a redirect to itself, past undici's count",
    'HTTP/1.1 302 Found\r\nLocation: /again\r\nContent-Length: 0\r\n\r\n',
  ],
  [
    'a redirect to another scheme',
    'HTTP/1.1 302 Found\r\nLocation: ftp://example.invalid/x\r\nContent-Length: 0\r\n\r\n',
  ],
  [
    'a redirect to no URL',
    'HTTP/1.1 302 Found\r\nLocation: http://[::1\r\nContent-Length: 0\r\n\r\n',
  ],
  ['a status line of 000', 'HTTP/1.1 000 Bad\r\nContent-Length: 0\r\n\r\n'],
];

/** A failure's message and the status it is answered with. */
const told = (error: unknown) =>
  error instanceof PsicquicFailure ? [error.message, error.status] : [String(error)];

const SETTINGS = [
  'PSICQUIC_TIMEOUT_MS',
  'PSICQUIC_PER_SERVER',
  'PSICQUIC_QUEUE',
  'PSICQUIC_MAX_BYTES',
];
beforeEach(() => {
  for (const name of SETTINGS) delete process.env[name];
});
afterEach(() => {
  for (const name of SETTINGS) delete process.env[name];
});

describe('javaUrlEncode, as java.net.URLEncoder encodes (checked on JDK 11)', () => {
  it.each([
    ['P04637-2', 'P04637-2'],
    ['CHEBI:15422', 'CHEBI%3A15422'],
    ['Q14204 ', 'Q14204+'],
    ["x!y'z(1)~*._-", 'x%21y%27z%281%29%7E*._-'],
    ['é/ü?&=#%+', '%C3%A9%2F%C3%BC%3F%26%3D%23%25%2B'],
    ['a\ud800b', 'a%3Fb'],
    ['\udc00', '%3F'],
    ['x\ud83d\ude00', 'x%F0%9F%98%80'],
  ])('encodes %j as Java does', (text, java) => expect(javaUrlEncode(text)).toBe(java));
});

describe('fetchInteractions', () => {
  it('asks for interactor/ and the accession as Java encodes it, and reads the MITAB', async () => {
    const server = await stub(() => ({ body: `${LINE}\n` }));
    const read = await fetchInteractions(server.base, 'CHEBI:15422');
    server.close();
    expect(server.seen).toEqual(['/psicquic/interactor/CHEBI%3A15422']);
    expect(read).toHaveLength(1);
  });

  it.each([400, 404, 500])(
    "fails a %i with Java's message: the resource is not responding, the server's 502",
    async (status) => {
      const server = await stub(() => ({ status }));
      const error = await failure(fetchInteractions(server.base, 'P04637'));
      server.close();
      expect(error).toBeInstanceOf(PsicquicFailure);
      expect(told(error)).toEqual([NOT_RESPONDING, 502]);
    }
  );

  it('fails a server that does not answer within the timeout, where Java would wait: the 504', async () => {
    process.env['PSICQUIC_TIMEOUT_MS'] = '200';
    const server = await stub(() => ({ never: true }));
    const started = Date.now();
    const error = await failure(fetchInteractions(server.base, 'P04637'));
    server.close();
    expect(told(error)).toEqual([NOT_RESPONDING, 504]);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('fails a server nothing listens on: the 502', async () => {
    const server = await stub(() => ({}));
    server.close();
    expect(told(await failure(fetchInteractions(server.base, 'P04637')))).toEqual([
      NOT_RESPONDING,
      502,
    ]);
  });

  it('gives psimitab’s failures, the server’s 502: a blank line, and a line it cannot read', async () => {
    const blank = await stub(() => ({ body: `${LINE}\n\n${LINE}\n` }));
    expect(told(await failure(fetchInteractions(blank.base, 'P04637')))).toEqual([
      'Empty String passed to create Field',
      502,
    ]);
    blank.close();
    const bad = await stub(() => ({ body: 'uniprotkb:P04637\tnot:a:valid:xref\n' }));
    expect(told(await failure(fetchInteractions(bad.base, 'P04637')))).toEqual([
      "Couldn't parse PSICQUIC result",
      502,
    ]);
    bad.close();
  });

  it('fails a server that answers what is not HTTP, or closes before answering: the 502', async () => {
    for (const reply of [
      (socket: Socket) => socket.end('garbage\r\n\r\n'),
      (socket: Socket) => socket.destroy(),
      // An answer cut short: fewer bytes than it declares.
      (socket: Socket) => socket.end('HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nuniprotkb'),
    ]) {
      const server = createTcpServer((socket) => socket.once('data', () => reply(socket)));
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      const error = await failure(fetchInteractions(`http://127.0.0.1:${String(port)}/`, 'A1'));
      server.close();
      expect(told(error)).toEqual([NOT_RESPONDING, 502]);
    }
  });

  it('reads an answer up to PSICQUIC_MAX_BYTES, and fails one past it as the server’s 502', async () => {
    const body = `${LINE}\n`.repeat(20);
    // Written in pieces, so the answer is chunked, with no length: counted while reading.
    const server = createServer((_request, response) => {
      for (let at = 0; at < body.length; at += 100) response.write(body.slice(at, at + 100));
      response.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;
    try {
      process.env['PSICQUIC_MAX_BYTES'] = String(body.length);
      expect(await fetchInteractions(base, 'A1')).toHaveLength(20);
      process.env['PSICQUIC_MAX_BYTES'] = String(body.length - 1);
      expect(told(await failure(fetchInteractions(base, 'A1')))).toEqual([NOT_RESPONDING, 502]);
    } finally {
      server.close();
    }
  });

  it('fails a declared length past PSICQUIC_MAX_BYTES before reading, as the server’s 502', async () => {
    process.env['PSICQUIC_MAX_BYTES'] = '1000';
    process.env['PSICQUIC_TIMEOUT_MS'] = '3000';
    // Declares more than it sends, and holds the connection open: only the declared length refuses it.
    const sockets: Socket[] = [];
    const server = createTcpServer((socket) => {
      sockets.push(socket);
      socket.on('error', () => undefined);
      socket.once('data', () => socket.write('HTTP/1.1 200 OK\r\nContent-Length: 5000\r\n\r\nx'));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const started = Date.now();
      expect(
        told(await failure(fetchInteractions(`http://127.0.0.1:${String(port)}/`, 'A1')))
      ).toEqual([NOT_RESPONDING, 502]);
      expect(Date.now() - started).toBeLessThan(2_000);
    } finally {
      for (const socket of sockets) socket.destroy();
      server.close();
    }
  });

  it('stops reading an endless answer at PSICQUIC_MAX_BYTES, where Java reads on', async () => {
    process.env['PSICQUIC_MAX_BYTES'] = '100000';
    process.env['PSICQUIC_TIMEOUT_MS'] = '5000';
    let written = 0;
    const sockets: Socket[] = [];
    // HTTP/1.0 framing: the body ends when the connection closes, which this one never does.
    const server = createTcpServer((socket) => {
      sockets.push(socket);
      socket.on('error', () => undefined);
      socket.once('data', () => {
        socket.write('HTTP/1.0 200 OK\r\ncontent-type: text/plain\r\n\r\n');
        const flood = setInterval(() => {
          written += 4_096;
          socket.write('x'.repeat(4_096));
        }, 1);
        socket.on('close', () => clearInterval(flood));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const error = await failure(fetchInteractions(`http://127.0.0.1:${String(port)}/`, 'A1'));
      expect(told(error)).toEqual([NOT_RESPONDING, 502]);
      expect(written).toBeLessThan(5_000_000);
    } finally {
      for (const socket of sockets) socket.destroy();
      server.close();
    }
  });

  it.each(UNDICI_REFUSES)('fails %s as the server’s 502', async (_case, reply) => {
    const server = await rawServer(reply);
    try {
      expect(told(await failure(fetchInteractions(`${server.base}/`, 'A1')))).toEqual([
        NOT_RESPONDING,
        502,
      ]);
    } finally {
      server.close();
    }
  });

  describe('by what the name lookup answers', () => {
    afterEach(() => vi.restoreAllMocks());
    /** dns.lookup, which the global fetch asks, failing with `code`. */
    const lookupFails = (code: string) =>
      vi.spyOn(dns, 'lookup').mockImplementation(((
        name: string,
        options: unknown,
        callback?: (error: Error) => void
      ) => {
        const done = typeof options === 'function' ? (options as typeof callback) : callback;
        const error = Object.assign(new Error(`getaddrinfo ${code} ${name}`), { code });
        process.nextTick(() => done?.(error));
      }) as unknown as typeof dns.lookup);

    it('fails on undici’s own timeout (connecting, inside the deadline) as the server’s 504', async () => {
      // A server that never accepts the connection: undici gives up at 10 s, before
      // PSICQUIC_TIMEOUT_MS; no loopback address can be made to drop a connection.
      const timedOut = Object.assign(new Error('Connect Timeout Error'), {
        code: 'UND_ERR_CONNECT_TIMEOUT',
      });
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(
        new TypeError('fetch failed', { cause: timedOut })
      );
      expect(told(await failure(fetchInteractions('http://psicquic.test/', 'A1')))).toEqual([
        NOT_RESPONDING,
        504,
      ]);
    });

    it('fails a name that does not exist as the server’s 502', async () => {
      const lookup = lookupFails('ENOTFOUND');
      expect(told(await failure(fetchInteractions('http://psicquic.test/', 'A1')))).toEqual([
        NOT_RESPONDING,
        502,
      ]);
      // The answer is the stub's: the name was looked up through it.
      expect(lookup).toHaveBeenCalledWith('psicquic.test', expect.anything(), expect.any(Function));
    });

    it.each(['EAI_AGAIN', 'EMFILE'])(
      'keeps node’s own fault (%s: its own resolver, too many open files) Java’s 500',
      async (code) => {
        lookupFails(code);
        const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        expect(told(await failure(fetchInteractions('http://psicquic.test/', 'A1')))).toEqual([
          NOT_RESPONDING,
          500,
        ]);
        expect(warned).toHaveBeenCalledOnce();
      }
    );
  });

  it('asks one server at most PSICQUIC_PER_SERVER at once, the rest in turn', async () => {
    process.env['PSICQUIC_PER_SERVER'] = '2';
    const server = await stub(() => ({ body: `${LINE}\n`, delay: 50 }));
    await Promise.all(
      ['A1', 'A2', 'A3', 'A4', 'A5'].map((acc) => fetchInteractions(server.base, acc))
    );
    server.close();
    expect(server.most()).toBe(2);
    expect(server.seen).toHaveLength(5);
  });

  it('gives a failed fetch’s place to the next in line', async () => {
    process.env['PSICQUIC_PER_SERVER'] = '1';
    const server = await stub((path) =>
      path.endsWith('/A1') ? { status: 500, delay: 50 } : { body: `${LINE}\n` }
    );
    const results = await Promise.allSettled(
      ['A1', 'A2'].map((acc) => fetchInteractions(server.base, acc))
    );
    server.close();
    expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled']);
  });

  it('counts the wait for a place against the deadline, so a dead server’s line ends: the 504', async () => {
    process.env['PSICQUIC_PER_SERVER'] = '1';
    // Long enough that a busy machine's late timers cannot make one deadline
    // look like two: its own ends at 2 s, the first's and then its own at 4 s.
    process.env['PSICQUIC_TIMEOUT_MS'] = '2000';
    const server = await stub(() => ({ never: true }));
    const started = Date.now();
    const first = fetchInteractions(server.base, 'A1').catch(() => Date.now() - started);
    let waitedFor: unknown;
    const second = fetchInteractions(server.base, 'A2').catch((error: unknown) => {
      waitedFor = error;
      return Date.now() - started;
    });
    const [, waited] = await Promise.all([first, second]);
    server.close();
    // Its own deadline, not the first's and then its own.
    expect(waited).toBeLessThan(3_000);
    expect(server.seen).toEqual(['/psicquic/interactor/A1']);
    expect(told(waitedFor)).toEqual([NOT_RESPONDING, 504]);
  });

  it('fails a wait for a place that outlasts its deadline as the server’s 504', async () => {
    process.env['PSICQUIC_PER_SERVER'] = '1';
    // The one place held throughout, so the waiter can only fail by its own deadline.
    const holder = await enterLane('http://lane.test', new AbortController().signal);
    try {
      const waited = await failure(enterLane('http://lane.test', AbortSignal.timeout(50)));
      expect(told(waited)).toEqual([NOT_RESPONDING, 504]);
    } finally {
      holder();
    }
  });

  it('fails a fetch at once when the server’s queue is full', async () => {
    process.env['PSICQUIC_PER_SERVER'] = '1';
    process.env['PSICQUIC_QUEUE'] = '1';
    const server = await stub(() => ({ body: `${LINE}\n`, delay: 100 }));
    const results = await Promise.allSettled(
      ['A1', 'A2', 'A3'].map((acc) => fetchInteractions(server.base, acc))
    );
    server.close();
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', 'rejected']);
    expect(server.seen).toHaveLength(2);
    // Node's own lane full: the 503.
    const [, , full] = results;
    expect(told(full?.status === 'rejected' ? full.reason : null)).toEqual([NOT_RESPONDING, 503]);
  });

  it('forgets a server’s lane once nothing runs or waits in it', async () => {
    process.env['PSICQUIC_PER_SERVER'] = '1';
    const before = laneCount();
    const servers = await Promise.all([1, 2, 3].map(() => stub(() => ({ body: `${LINE}\n` }))));
    await Promise.all(
      servers.flatMap((server) => ['A1', 'A2'].map((acc) => fetchInteractions(server.base, acc)))
    );
    for (const server of servers) server.close();
    expect(laneCount()).toBe(before);
    // A server whose fetches fail leaves none behind either.
    const failing = await stub(() => ({ status: 500 }));
    await Promise.allSettled(['A1', 'A2'].map((acc) => fetchInteractions(failing.base, acc)));
    failing.close();
    expect(laneCount()).toBe(before);
  });
});

describe('serviceAddress, from the registry’s last reading', () => {
  afterEach(() => setRegistryReading(null));

  it('fails as Java does when the registry has not been read', () => {
    setRegistryReading(null);
    expect(() => serviceAddress('MINT')).toThrow("Couldn't query PSICQUIC Resources");
  });

  it('finds a resource by its name without case, an inactive one too, and names one it does not have', () => {
    setRegistryReading([
      { name: 'MINT', soapUrl: null, restUrl: 'http://mint/', active: true },
      { name: 'BIND', soapUrl: null, restUrl: 'http://bind/', active: false },
    ]);
    expect(serviceAddress('mint')).toBe('http://mint/');
    expect(serviceAddress('bind')).toBe('http://bind/');
    expect(() => serviceAddress('no-such-resource')).toThrow('no-such-resource not found');
  });

  it('gives no address for a service listed without one, whose failure is the caller’s', () => {
    setRegistryReading([{ name: 'BARE', soapUrl: null, restUrl: null, active: true }]);
    expect(serviceAddress('bare')).toBe(null);
  });
});

describe('an address java.net.URL refuses', () => {
  it('fails as its MalformedURLException does: the resource is not responding, the registry’s 502', async () => {
    expect(told(await failure(fetchInteractions('', 'P04637')))).toEqual([NOT_RESPONDING, 502]);
  });
});
