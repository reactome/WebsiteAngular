// @vitest-environment node
//
// Fetching a resource's MITAB (spec 033 T012): the address Java builds, the
// failures Java gives, and the bounds Java lacks, against stub servers on
// loopback.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  NOT_RESPONDING,
  PsicquicFailure,
  fetchInteractions,
  laneCount,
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

const SETTINGS = ['PSICQUIC_TIMEOUT_MS', 'PSICQUIC_PER_SERVER', 'PSICQUIC_QUEUE'];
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
    'fails a %i as Java does: the resource is not responding',
    async (status) => {
      const server = await stub(() => ({ status }));
      const error = await failure(fetchInteractions(server.base, 'P04637'));
      server.close();
      expect(error).toBeInstanceOf(PsicquicFailure);
      expect((error as Error).message).toBe(NOT_RESPONDING);
    }
  );

  it('fails a server that does not answer within the timeout, where Java would wait', async () => {
    process.env['PSICQUIC_TIMEOUT_MS'] = '200';
    const server = await stub(() => ({ never: true }));
    const started = Date.now();
    const error = await failure(fetchInteractions(server.base, 'P04637'));
    server.close();
    expect((error as Error).message).toBe(NOT_RESPONDING);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('fails a server nothing listens on', async () => {
    const server = await stub(() => ({}));
    server.close();
    expect(((await failure(fetchInteractions(server.base, 'P04637'))) as Error).message).toBe(
      NOT_RESPONDING
    );
  });

  it('gives psimitab’s failures: a blank line, and a line it cannot read', async () => {
    const blank = await stub(() => ({ body: `${LINE}\n\n${LINE}\n` }));
    expect(((await failure(fetchInteractions(blank.base, 'P04637'))) as Error).message).toBe(
      'Empty String passed to create Field'
    );
    blank.close();
    const bad = await stub(() => ({ body: 'uniprotkb:P04637\tnot:a:valid:xref\n' }));
    expect(((await failure(fetchInteractions(bad.base, 'P04637'))) as Error).message).toBe(
      "Couldn't parse PSICQUIC result"
    );
    bad.close();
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

  it('counts the wait for a place against the deadline, so a dead server’s line ends', async () => {
    process.env['PSICQUIC_PER_SERVER'] = '1';
    process.env['PSICQUIC_TIMEOUT_MS'] = '500';
    const server = await stub(() => ({ never: true }));
    const started = Date.now();
    const first = fetchInteractions(server.base, 'A1').catch(() => Date.now() - started);
    const second = fetchInteractions(server.base, 'A2').catch(() => Date.now() - started);
    const [, waited] = await Promise.all([first, second]);
    server.close();
    // Its own deadline, not the first's and then its own (1,000 ms).
    expect(waited).toBeLessThan(800);
    expect(server.seen).toEqual(['/psicquic/interactor/A1']);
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
  it('fails as its MalformedURLException does: the resource is not responding', async () => {
    expect(((await failure(fetchInteractions('', 'P04637'))) as Error).message).toBe(
      NOT_RESPONDING
    );
  });
});
