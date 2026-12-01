// @vitest-environment node
//
// The four PSICQUIC operations (spec 033 T014), through the service as it
// runs, against a stub PSICQUIC server serving the MITAB T002 recorded:
// each of Java's recorded answers byte for byte, its errors, what a failed
// fetch does to each operation, and the cache in front of them.
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import dns from 'node:dns';
import { request as httpRequest, createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetIndex } from './psicquic-cache.ts';
import { setRegistryReading } from './psicquic.ts';
import { app } from './server.ts';

const RECORDED = new URL('fixtures/interactors-java/', import.meta.url);
const recorded = (name: string) =>
  JSON.parse(readFileSync(new URL(`${name}.json`, RECORDED), 'utf8')) as {
    status: number;
    body: string;
  };

/** What the stub was asked, as resource/accession. */
const asked: string[] = [];
/** Accessions the stub answers 500 for, and a score column it writes into the first line. */
let failing = new Set<string>();
let numberColumn: string | null = null;
/** Mentha's interaction id column: none, or one a test sets. */
let menthaInteractionId = '-';

let psicquic: Server;
let service: Server;
let servicePort = 0;
let stubBase = '';

beforeAll(async () => {
  psicquic = createServer((request, response) => {
    const [, resource = '', , acc = ''] = (request.url ?? '').split('/');
    const decoded = decodeURIComponent(acc.replace(/\+/g, ' '));
    asked.push(`${resource}/${decoded}`);
    if (failing.has(decoded)) {
      // Slow to fail, so requests can be in flight together.
      setTimeout(() => {
        response.statusCode = 500;
        response.end();
      }, 100);
      return;
    }
    if (resource === 'mentha') {
      // MINT's first line for P04637 with no source database and no interaction id:
      // Mentha's evidence is then "#", which Java's Toolbox cannot split.
      const columns =
        gunzipSync(readFileSync(new URL('mitab/mint-P04637.tsv.gz', RECORDED)))
          .toString('utf8')
          .split('\n')[0]
          ?.split('\t') ?? [];
      columns[12] = '-';
      columns[13] = menthaInteractionId;
      response.end(`${columns.join('\t')}\n`);
      return;
    }
    // An accession ending in a no-break space has its interactions in the file without it.
    const file = new URL(`mitab/${resource}-${decoded.replace(/\u00a0$/, '')}.tsv.gz`, RECORDED);
    let body = existsSync(file) ? gunzipSync(readFileSync(file)).toString('utf8') : '';
    // A score column Java cannot read as a number: the 15th, MITAB 2.5's confidence.
    if (numberColumn !== null)
      body = body.replace(/^((?:[^\t\n]*\t){14})[^\t\n]*/m, `$1intact-miscore:${numberColumn}`);
    response.end(body);
  });
  await new Promise<void>((resolve) => psicquic.listen(0, '127.0.0.1', resolve));
  stubBase = `http://127.0.0.1:${String((psicquic.address() as AddressInfo).port)}`;
  service = app().listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => service.once('listening', resolve));
  servicePort = (service.address() as AddressInfo).port;
});
afterAll(() => {
  psicquic.closeAllConnections();
  psicquic.close();
  service.close();
});

let cacheFolder = '';
beforeEach(() => {
  asked.length = 0;
  failing = new Set();
  numberColumn = null;
  menthaInteractionId = '-';
  cacheFolder = mkdtempSync(path.join(tmpdir(), 'psicquic-endpoints-'));
  process.env['PSICQUIC_CACHE'] = cacheFolder;
  forgetIndex();
  const service = (name: string) => ({
    name,
    soapUrl: null,
    restUrl: `${stubBase}/${name.toLowerCase()}/`,
    active: true,
  });
  setRegistryReading([service('MINT'), service('BioGrid'), service('Mentha')]);
});
afterEach(() => {
  delete process.env['PSICQUIC_CACHE'];
  rmSync(cacheFolder, { recursive: true, force: true });
  forgetIndex();
  setRegistryReading(null);
});

/** A request as the recordings made it: to Java's own host, so an error's url is Java's too. */
function ask(method: 'GET' | 'POST', path: string, body?: string, contentType = 'text/plain') {
  return new Promise<{ status: number; type: string; body: string }>((resolve, reject) => {
    const sent = httpRequest(
      {
        host: '127.0.0.1',
        port: servicePort,
        method,
        path: `/ContentService${path}`,
        headers: {
          host: '127.0.0.1:8080',
          ...(body === undefined ? {} : { 'content-type': contentType }),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            type: String(response.headers['content-type']),
            body: Buffer.concat(chunks).toString('utf8'),
          })
        );
      }
    );
    sent.on('error', reject);
    sent.end(body);
  });
}

const BODY = 'P04637,Q14204,Q13409';
/** Spring's reason for each status a failure is answered with. */
const REASONS: Record<number, string> = {
  500: 'INTERNAL_SERVER_ERROR',
  502: 'BAD_GATEWAY',
  503: 'SERVICE_UNAVAILABLE',
  504: 'GATEWAY_TIMEOUT',
};
const error = (status: number, reason: string, path: string, message: string) =>
  JSON.stringify({
    code: status,
    reason,
    url: `http://127.0.0.1:8080/ContentService${path}`,
    messages: [message],
    targets: null,
  });

describe("the four operations give Java's recorded answers, byte for byte", () => {
  for (const resource of ['MINT', 'BioGrid']) {
    const r = resource.toLowerCase();
    for (const operation of ['details', 'summary']) {
      it(`POST ${operation} for ${resource}`, async () => {
        const answer = await ask(
          'POST',
          `/interactors/psicquic/molecules/${resource}/${operation}`,
          BODY
        );
        expect(answer.status).toBe(200);
        expect(answer.type).toMatch(/^application\/json/);
        expect(answer.body).toBe(recorded(`post-${r}-${operation}`).body);
      });
      it(`GET ${operation} for ${resource}`, async () => {
        const answer = await ask(
          'GET',
          `/interactors/psicquic/molecule/${resource}/Q14204/${operation}`
        );
        expect([answer.status, answer.body]).toEqual([
          200,
          recorded(`get-${r}-Q14204-${operation}`).body,
        ]);
      });
    }
  }

  it("answers an accession the resource does not know with Java's empty answer", async () => {
    const answer = await ask('GET', '/interactors/psicquic/molecule/MINT/NOT_AN_ACCESSION/details');
    expect([answer.status, answer.body]).toEqual([200, recorded('error-unknown-accession').body]);
  });

  it("refuses a resource the registry does not have with Java's 500", async () => {
    const path = '/interactors/psicquic/molecule/no-such-resource/P04637/details';
    const answer = await ask('GET', path);
    expect([answer.status, answer.body]).toEqual([500, recorded('error-unknown-resource').body]);
    expect(asked).toEqual([]);
  });

  it("refuses an empty body with Spring's 422, naming the controller's method", async () => {
    const answer = await ask('POST', '/interactors/psicquic/molecules/MINT/details', '');
    expect([answer.status, answer.body]).toEqual([422, recorded('error-empty-body').body]);
  });
});

describe('the resource and accessions, as Java reads them', () => {
  it('finds the resource without regard to case, and writes it back as the path gave it', async () => {
    const answer = await ask('GET', '/interactors/psicquic/molecule/mint/Q14204/summary');
    expect(answer.body).toBe(recorded('get-mint-Q14204-summary').body.replace('"MINT"', '"mint"'));
  });

  it('asks for each accession of a body once, split and trimmed as the controller does', async () => {
    await ask('POST', '/interactors/psicquic/molecules/MINT/summary', ' Q14204 ;Q14204\tP04637\n,');
    expect(asked.sort()).toEqual(['mint/P04637', 'mint/Q14204']);
  });

  it('looks no resource up for a summary of no accession, as countInteraction loops over none', async () => {
    const answer = await ask(
      'POST',
      '/interactors/psicquic/molecules/no-such-resource/summary',
      ','
    );
    expect([answer.status, answer.body]).toEqual([200, '{"resource":"no-such-resource"}']);
  });

  it('looks the resource up for details of no accession, as getInteraction does first', async () => {
    const path = '/interactors/psicquic/molecules/no-such-resource/details';
    const answer = await ask('POST', path, ',');
    expect([answer.status, answer.body]).toEqual([
      500,
      error(500, 'INTERNAL_SERVER_ERROR', path, 'no-such-resource not found'),
    ]);
  });

  it("answers Java's 500 when the registry has not been read", async () => {
    setRegistryReading(null);
    const path = '/interactors/psicquic/molecule/MINT/Q14204/details';
    const answer = await ask('GET', path);
    expect([answer.status, answer.body]).toEqual([
      500,
      error(500, 'INTERNAL_SERVER_ERROR', path, "Couldn't query PSICQUIC Resources"),
    ]);
  });

  it('refuses a body that is not text/plain, as the mapping consumes only that', async () => {
    const answer = await ask(
      'POST',
      '/interactors/psicquic/molecules/MINT/summary',
      BODY,
      'application/json'
    );
    expect(answer.status).toBe(415);
    expect(asked).toEqual([]);
  });
});

describe('a failed fetch, per operation as Java handles it, with the status of whose failure it is', () => {
  const NOT_RESPONDING = 'PSICQUIC resource is not responding';

  it("fails a GET with Java's message, the server's failure a 502 where Java's is 500", async () => {
    failing = new Set(['Q14204']);
    for (const operation of ['details', 'summary']) {
      const path = `/interactors/psicquic/molecule/MINT/Q14204/${operation}`;
      const answer = await ask('GET', path);
      expect([answer.status, answer.body]).toEqual([
        502,
        error(502, 'BAD_GATEWAY', path, NOT_RESPONDING),
      ]);
    }
  });

  it('fails a POST summary, any accession failing', async () => {
    failing = new Set(['Q13409']);
    const path = '/interactors/psicquic/molecules/MINT/summary';
    const answer = await ask('POST', path, BODY);
    expect([answer.status, answer.body]).toEqual([
      502,
      error(502, 'BAD_GATEWAY', path, NOT_RESPONDING),
    ]);
  });

  it('answers a server that timed out 504, and one nothing listens on 502', async () => {
    const quiet = createServer(() => undefined);
    await new Promise<void>((resolve) => quiet.listen(0, '127.0.0.1', resolve));
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const closedPort = (closed.address() as AddressInfo).port;
    await new Promise((resolve) => closed.close(resolve));
    const at = (port: number) => `http://127.0.0.1:${String(port)}/`;
    setRegistryReading([
      {
        name: 'Quiet',
        soapUrl: null,
        restUrl: at((quiet.address() as AddressInfo).port),
        active: true,
      },
      { name: 'Closed', soapUrl: null, restUrl: at(closedPort), active: true },
    ]);
    process.env['PSICQUIC_TIMEOUT_MS'] = '300';
    try {
      const answers = [];
      for (const [resource, method] of [
        ['Quiet', 'GET'],
        ['Quiet', 'POST'],
        ['Closed', 'GET'],
        ['Closed', 'POST'],
      ] as const) {
        const path =
          method === 'GET'
            ? `/interactors/psicquic/molecule/${resource}/Q14204/summary`
            : `/interactors/psicquic/molecules/${resource}/summary`;
        const answer = await ask(method, path, method === 'POST' ? BODY : undefined);
        answers.push([
          answer.status,
          answer.body === error(answer.status, REASONS[answer.status] ?? '', path, NOT_RESPONDING),
        ]);
      }
      expect(answers).toEqual([
        [504, true],
        [504, true],
        [502, true],
        [502, true],
      ]);
    } finally {
      delete process.env['PSICQUIC_TIMEOUT_MS'];
      quiet.closeAllConnections();
      quiet.close();
    }
  });

  it("answers 503 when node's own lane to the server is full", async () => {
    process.env['PSICQUIC_PER_SERVER'] = '1';
    process.env['PSICQUIC_QUEUE'] = '1';
    // Each slow, so whichever arrives first holds the lane, the next waits,
    // and the last finds the line full.
    const accs = ['Q14204', 'P04637', 'Q13409'];
    failing = new Set(accs);
    try {
      const path = (acc: string) => `/interactors/psicquic/molecule/MINT/${acc}/summary`;
      const answers = await Promise.all(accs.map((acc) => ask('GET', path(acc))));
      expect(answers.map((answer) => answer.status).sort()).toEqual([502, 502, 503]);
      const full = answers.findIndex((answer) => answer.status === 503);
      expect(answers[full]?.body).toBe(
        error(503, 'SERVICE_UNAVAILABLE', path(accs[full] ?? ''), NOT_RESPONDING)
      );
    } finally {
      delete process.env['PSICQUIC_PER_SERVER'];
      delete process.env['PSICQUIC_QUEUE'];
    }
  });

  it("keeps node's own fault Java's 500: its own resolver failing", async () => {
    setRegistryReading([
      { name: 'Named', soapUrl: null, restUrl: 'http://psicquic.test/named/', active: true },
    ]);
    const lookup = vi.spyOn(dns, 'lookup').mockImplementation(((
      name: string,
      options: unknown,
      callback?: (error: Error) => void
    ) => {
      const done = typeof options === 'function' ? (options as typeof callback) : callback;
      const failed = Object.assign(new Error(`getaddrinfo EAI_AGAIN ${name}`), {
        code: 'EAI_AGAIN',
      });
      process.nextTick(() => done?.(failed));
    }) as unknown as typeof dns.lookup);
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const path = '/interactors/psicquic/molecule/Named/Q14204/details';
      const answer = await ask('GET', path);
      expect([answer.status, answer.body]).toEqual([
        500,
        error(500, 'INTERNAL_SERVER_ERROR', path, NOT_RESPONDING),
      ]);
    } finally {
      lookup.mockRestore();
      warned.mockRestore();
    }
  });

  it('leaves the accession out of a POST for details, and answers the rest', async () => {
    failing = new Set(['P04637']);
    const answer = await ask('POST', '/interactors/psicquic/molecules/MINT/details', BODY);
    expect(answer.status).toBe(200);
    const entities = (JSON.parse(answer.body) as { entities: { acc: string }[] }).entities;
    expect(entities.map((e) => e.acc).sort()).toEqual(['Q13409', 'Q14204']);
  });

  it("keeps one request's fetches within a server's places, so a long body never fills its queue", async () => {
    process.env['PSICQUIC_PER_SERVER'] = '1';
    process.env['PSICQUIC_QUEUE'] = '1';
    try {
      const answer = await ask('POST', '/interactors/psicquic/molecules/MINT/summary', BODY);
      expect([answer.status, answer.body]).toEqual([200, recorded('post-mint-summary').body]);
    } finally {
      delete process.env['PSICQUIC_PER_SERVER'];
      delete process.env['PSICQUIC_QUEUE'];
    }
  });

  // Java's messages, checked on JDK 11; String.trim keeps a no-break space, which JavaScript's trim would drop.
  it.each([
    ['0.5.1', 'multiple points'],
    ['x\u00a0', 'For input string: "x\u00a0"'],
    ['0x1A', 'For input string: "0x1A"'],
  ])(
    "fails on a score column Java cannot read (%j), with NumberFormatException's message: the server's 502",
    async (column, message) => {
      numberColumn = column;
      const path = '/interactors/psicquic/molecule/MINT/Q14204/summary';
      const answer = await ask('GET', path);
      expect([answer.status, answer.body]).toEqual([502, error(502, 'BAD_GATEWAY', path, message)]);
    }
  );
});

describe('a service the registry lists with no address', () => {
  beforeEach(() =>
    setRegistryReading([{ name: 'BARE', soapUrl: null, restUrl: null, active: true }])
  );

  it("fails a GET and a POST summary as Java's NullPointerException does", async () => {
    for (const [method, path] of [
      ['GET', '/interactors/psicquic/molecule/BARE/Q14204/details'],
      ['GET', '/interactors/psicquic/molecule/BARE/Q14204/summary'],
      ['POST', '/interactors/psicquic/molecules/BARE/summary'],
    ] as const) {
      const answer = await ask(method, path, method === 'POST' ? BODY : undefined);
      expect([answer.status, answer.body]).toEqual([
        500,
        error(
          500,
          'INTERNAL_SERVER_ERROR',
          path,
          'Something unexpected happened and the error has been reported.'
        ),
      ]);
    }
  });

  it('leaves every accession out of a POST for details, as its loop catches each failure', async () => {
    const answer = await ask('POST', '/interactors/psicquic/molecules/BARE/details', BODY);
    expect([answer.status, answer.body]).toEqual([200, '{"resource":"BARE"}']);
  });
});

describe('what Java writes from what it fetched', () => {
  it("answers Toolbox's ArrayIndexOutOfBoundsException for an evidence with no database with Java's message, the server's 502", async () => {
    // Checked on the deployed classes (InteractionManager writing Mentha's
    // answer for this line): "Index 0 out of bounds for length 0".
    const path = '/interactors/psicquic/molecule/Mentha/P04637/details';
    const answer = await ask('GET', path);
    expect({ status: answer.status, body: answer.body }).toEqual({
      status: 502,
      body: error(502, 'BAD_GATEWAY', path, 'Index 0 out of bounds for length 0'),
    });
  });

  it("answers Toolbox's NullPointerException for an empty database (a##b) with Java's message, the server's 502", async () => {
    // ResourceURL.getByName("") is null, as the custom service's T026a case.
    menthaInteractionId = 'intact:EBI-1##x';
    const path = '/interactors/psicquic/molecule/Mentha/P04637/details';
    const answer = await ask('GET', path);
    expect({ status: answer.status, body: answer.body }).toEqual({
      status: 502,
      body: error(
        502,
        'BAD_GATEWAY',
        path,
        'Something unexpected happened and the error has been reported.'
      ),
    });
  });

  it('keeps an accession as String.trim leaves it: a no-break space at its end stays', async () => {
    const details = await ask('GET', '/interactors/psicquic/molecule/MINT/Q14204%C2%A0/details');
    expect(details.status).toBe(200);
    expect(details.body).toContain('"entities":[{"acc":"Q14204\u00a0","count":');
    const summary = await ask('GET', '/interactors/psicquic/molecule/MINT/Q14204%C2%A0/summary');
    expect(summary.body).toMatch(
      /^\{"resource":"MINT","entities":\[\{"acc":"Q14204\u00a0","count":\d+\}\]\}$/
    );
  });
});

describe('the cache in front of them', () => {
  it('never gives a GET for details the answer of a POST in flight, which Java answers otherwise', async () => {
    failing = new Set(['Q14204']);
    const [posted, got] = await Promise.all([
      ask('POST', '/interactors/psicquic/molecules/MINT/details', 'Q14204'),
      ask('GET', '/interactors/psicquic/molecule/MINT/Q14204/details'),
    ]);
    expect([posted.status, posted.body]).toEqual([200, '{"resource":"MINT"}']);
    expect(got.status).toBe(502);
    expect(asked).toEqual(['mint/Q14204', 'mint/Q14204']);
  });

  it('asks the resource once for the same request, and answers the second from the cache', async () => {
    const first = await ask('POST', '/interactors/psicquic/molecules/MINT/summary', BODY);
    const count = asked.length;
    const second = await ask('POST', '/interactors/psicquic/molecules/MINT/summary', BODY);
    expect(count).toBe(3);
    expect(asked.length).toBe(3);
    expect(second.body).toBe(first.body);
  });

  it('keeps no answer an accession was left out of, nor a failure', async () => {
    failing = new Set(['P04637']);
    await ask('POST', '/interactors/psicquic/molecules/MINT/details', BODY);
    failing = new Set();
    const whole = await ask('POST', '/interactors/psicquic/molecules/MINT/details', BODY);
    expect(whole.body).toBe(recorded('post-mint-details').body);
    failing = new Set(['Q14204']);
    await ask('GET', '/interactors/psicquic/molecule/MINT/Q14204/details');
    failing = new Set();
    const after = await ask('GET', '/interactors/psicquic/molecule/MINT/Q14204/details');
    expect(after.body).toBe(recorded('get-mint-Q14204-details').body);
  });
});
