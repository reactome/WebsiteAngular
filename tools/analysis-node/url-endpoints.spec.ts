// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addressBody, fetchRate, fetchesUnderWay, refusalAnswer } from './address-body.ts';
import { AddressRefusal } from '../java-compat/user-address-fetch.ts';
import { fileText } from './body.ts';
import { readData } from './core/data.ts';
import type { DataState } from './data-state.ts';
import { readDataFile } from './data-file.ts';
import { readImportFile } from './import-file.ts';
import { type CaseServers, type JavaUrlCase, startCaseServers } from './java-probes/url-cases.ts';
import { AnalysisPool } from './pool.ts';
import { ResultStore } from './results.ts';
import { app } from './server.ts';
import { UPLOAD_LIMIT } from './answers.ts';

/**
 * The operations by address, 9, 10, 15, 16 and 19 (spec 040 T040,
 * contracts/operations.md), over HTTP on the exporter's fixture
 * (deploy/analysis-export, FlatTest), against servers on 127.0.0.1 that the
 * service's allowlist names (ANALYSIS_FETCH_ALLOWLIST, its test-only
 * setting). fixtures/url-jdk11.json is what the service's own AnalysisHelper
 * made of each of java-probes/url-cases.ts's addresses on JDK 11
 * (java-probes/UrlProbe.java); each is asked here, and answered as Java
 * answered it or as the register declares.
 */
const FIXTURE = join(__dirname, '../../deploy/analysis-export/src/test/resources/fixture.flat');
const JAVA = (
  JSON.parse(readFileSync(join(__dirname, 'fixtures/url-jdk11.json'), 'utf8')) as {
    cases: JavaUrlCase[];
  }
).cases;
const IMPORTS = JSON.parse(readFileSync(join(__dirname, 'fixtures/import-jdk11.json'), 'utf8')) as {
  cases: { case: string; text?: string }[];
};
const scratch = mkdtempSync(join(tmpdir(), 'analysis-node-url-'));

let pool: AnalysisPool;
let server: Server;
let base = '';
let cases: CaseServers;
/** A server of the spec's own: each path's body, and every connection it was asked for. */
let mine: {
  origin: string;
  bodies: Map<string, Buffer>;
  connections: () => number;
  open: () => number;
  close: () => Promise<void>;
};

const SETTINGS = [
  'ANALYSIS_FETCH_ALLOWLIST',
  'ANALYSIS_FETCH_TIMEOUT_MS',
  'ANALYSIS_FETCH_RATE_PER_MINUTE',
  'ANALYSIS_FETCHES_AT_ONCE_PER_CLIENT',
  'ANALYSIS_FETCHES_AT_ONCE',
] as const;

async function serveBodies() {
  const bodies = new Map<string, Buffer>();
  const sockets = new Set<Socket>();
  let connections = 0;
  const own = createServer((request, response) => {
    const path = (request.url ?? '').split('?')[0] ?? '';
    if (path === '/hold') return; // never answered
    const body = bodies.get(path);
    if (body) response.writeHead(200, { 'Content-Type': 'text/plain' }).end(body);
    else response.writeHead(404).end();
  });
  own.on('connection', (socket: Socket) => {
    connections += 1;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((ready) => own.listen(0, '127.0.0.1', ready));
  return {
    origin: `127.0.0.1:${String((own.address() as AddressInfo).port)}`,
    bodies,
    connections: () => connections,
    open: () => sockets.size,
    close: () =>
      new Promise<void>((done) => {
        for (const socket of sockets) socket.destroy();
        own.close(() => done());
      }),
  };
}

beforeAll(async () => {
  const source = await readDataFile(FIXTURE);
  const data = readData(source, 99);
  pool = new AnalysisPool(source, 99, { size: 1 });
  await pool.ready;
  const results = await ResultStore.open(scratch, 1_000_000);
  const state: DataState = { kind: 'ready', data, analyses: { pool, results } };
  await new Promise<void>((resolve) => {
    server = app(() => state).listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  cases = await startCaseServers();
  mine = await serveBodies();
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await cases.close();
  await mine.close();
  await pool.close();
  rmSync(scratch, { recursive: true, force: true });
});

const allowAll = () => {
  process.env['ANALYSIS_FETCH_ALLOWLIST'] = [
    cases.http,
    cases.https,
    cases.raw,
    cases.refused,
    mine.origin,
  ].join(',');
};
beforeEach(() => {
  allowAll();
  process.env['ANALYSIS_FETCH_RATE_PER_MINUTE'] = '100000';
  fetchRate.forget();
});
afterEach(() => {
  for (const name of SETTINGS) delete process.env[name];
});

const post = async (
  path: string,
  body: string,
  query = '',
  headers: Record<string, string> = {}
) => {
  const response = await fetch(`${base}/AnalysisService${path}${query}`, {
    method: 'POST',
    body,
    headers: { 'content-type': 'text/plain', ...headers },
  });
  return {
    status: response.status,
    type: response.headers.get('content-type'),
    retryAfter: response.headers.get('retry-after'),
    body: await response.text(),
  };
};
/** A body served at a path of the spec's own server, and its address. */
const served = (path: string, body: string | Buffer) => {
  mine.bodies.set(path, Buffer.from(body));
  return `http://${mine.origin}${path}`;
};
const summaryOf = (body: string) =>
  (JSON.parse(body) as { summary: Record<string, unknown> & { token: string } }).summary;
const error = (code: number, reason: string, messages: string[] = []) =>
  `${JSON.stringify({ code, reason, messages })}\n`;

describe('the operations by address answer as the text they fetch', () => {
  it('9: the same token and answer as operation 5 for the same text', async () => {
    const text = 'P00001\nQ00005\nNOPE';
    const posted = await post('/identifiers/', text);
    expect(posted.status).toBe(200);
    const byAddress = await post('/identifiers/url', served('/nine.txt', text));
    expect([byAddress.status, byAddress.type]).toEqual([200, 'application/json;charset=UTF-8']);
    // Given back as Java's analyse gives it: the held result, the first submission's summary.
    expect(byAddress.body).toBe(posted.body);
  });

  it('10: the same token and answer as operation 6 for the same text', async () => {
    const text = 'P00002\nGENE1';
    const posted = await post('/identifiers/projection', text, '?pageSize=1&page=1');
    const byAddress = await post(
      '/identifiers/url/projection',
      served('/ten.txt', text),
      '?pageSize=1&page=1'
    );
    expect(byAddress.status).toBe(200);
    expect(byAddress.body).toBe(posted.body);
  });

  it('9 first: the summary names the address’s file, the query and reference left out', async () => {
    const text = 'P00002\nQ00005\nNOPE9';
    const first = await post('/identifiers/url', `${served('/dir/first.txt', text)}?x=1#y`);
    expect(first.status).toBe(200);
    const summary = summaryOf(first.body);
    expect(summary).toMatchObject({ text: false, fileName: 'first.txt', projection: false });
    // And operation 5 is given the same result back.
    expect(summaryOf((await post('/identifiers/', text)).body).token).toBe(summary.token);
    // An address with no file name is a text summary, as Java's TokenUtils makes it.
    mine.bodies.set('/', Buffer.from('P00002\nNOPE7'));
    const unnamed = summaryOf((await post('/identifiers/url', `http://${mine.origin}/`)).body);
    expect(unnamed).toMatchObject({ text: true });
    expect(unnamed).not.toHaveProperty('fileName');
    // A file name of `?` alone: Java's 500 once fetched (AnalysisSummary's split), here 400.
    mine.bodies.set('/', Buffer.from('P00002\nNOPE8'));
    expect((await post('/identifiers/url', `http://${mine.origin}/?`)).body).toBe(
      error(400, 'Bad Request', ['the file name must hold no NUL and more than `?`'])
    );
  });

  it('15 and 16: the same mapping as 11 and 12', async () => {
    const text = 'P00001\nQ00005\nGENE1';
    for (const [byAddress, posted] of [
      ['/mapping/url', '/mapping/'],
      ['/mapping/url/projection', '/mapping/projection'],
    ] as const) {
      const expected = await post(posted, text, '?interactors=true');
      const got = await post(byAddress, served('/map.txt', text), '?interactors=true');
      expect([got.status, got.body]).toEqual([200, expected.body]);
    }
  });

  it('19: the same token and summary as operation 17 for the same text, gzipped or not', async () => {
    const text = IMPORTS.cases.find((c) => c.case === 'ora')?.text ?? '';
    const posted = await post('/import/', text);
    expect(posted.status).toBe(200);
    expect(await post('/import/url', served('/import.json', text))).toMatchObject({
      status: 200,
      body: posted.body,
    });
    expect(await post('/import/url', served('/import.gz', gzipSync(text)))).toMatchObject({
      status: 200,
      body: posted.body,
    });
  });

  it('binds the parameters before it fetches, as Spring does', async () => {
    const before = mine.connections();
    expect((await post('/identifiers/url', served('/p.txt', 'P00001'), '?pageSize=x')).status).toBe(
      400
    );
    expect((await post('/mapping/url', served('/p.txt', 'P00001'), '?interactors=x')).status).toBe(
      400
    );
    expect(mine.connections()).toBe(before);
    // No body: Spring's 400.
    expect((await post('/import/url', '')).status).toBe(400);
  });
});

/**
 * What Node answers where the register declares a difference from Java's
 * fixture (documentation/declared-differences.md), by case: anything not
 * here is answered as Java answered it.
 */
const DECLARED: Record<string, number> = {
  // Followed (Java follows neither, and reads the redirect's empty body: its 400).
  'redirect-308': 200,
  // Followed, then the certificate no authority signed refused.
  'redirect-to-https': 502,
  'redirect-loop': 502,
  'status-400': 400,
  'status-404': 400,
  'status-410': 400,
  'status-500': 502,
  'status-503': 502,
  'past-limit': 431,
  stall: 504,
  never: 504,
  // Java reads a body cut short as far as it came.
  'cut-short': 502,
  reset: 502,
  // A body that breaks after a 200: Java's IOException reading it, its 415.
  'reset-mid-body': 502,
  'bad-chunk': 502,
  'chunked-early': 502,
  'import-reset-mid-body': 502,
  'not-http': 502,
  refused: 502,
  'https-unsigned': 502,
  ftp: 400,
  mailto: 400,
  file: 400,
  'import-404': 400,
};

describe('each address of the JDK 11 fixture', () => {
  const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
  const md5 = (text: string) => createHash('md5').update(text, 'utf8').digest('hex');

  it('holds every case url-cases.ts serves, each once', () => {
    expect(JAVA.map((c) => c.case)).toEqual(cases.cases.map((c) => c.name));
    for (const name of Object.keys(DECLARED)) expect(JAVA.map((c) => c.case)).toContain(name);
  });

  it.each(JAVA.map((java) => [java.case, java] as const))(
    '%s',
    async (name, java) => {
      const asked = cases.cases.find((c) => c.name === name);
      if (!asked) throw new Error(`no case ${name}`);
      if (java.hung) process.env['ANALYSIS_FETCH_TIMEOUT_MS'] = '1500';
      const path = asked.op === 'import' ? '/import/url' : '/mapping/url';
      const started = Date.now();
      const got = await post(path, asked.address);
      expect(got.status).toBe(DECLARED[name] ?? java.status);
      if (java.hung) expect(Date.now() - started).toBeLessThan(5_000);
      if (got.status !== 200 || java.status !== 200 || !java.digest) return;
      // The same text read: its MD5 (identifiers, UserData's) or SHA-256 (an import's).
      const body = await addressBody({ get: () => undefined }, asked.address);
      if (!Buffer.isBuffer(body)) throw new Error(`${name}: ${String(body.status)}`);
      if (asked.op === 'import') {
        const read = readImportFile(body, UPLOAD_LIMIT);
        expect('text' in read && sha256(read.text)).toBe(java.digest);
      } else expect(md5(fileText(body))).toBe(java.digest);
    },
    20_000
  );

  it('answers an address’s failure in Java’s envelope', async () => {
    const at = (name: string) => cases.cases.find((c) => c.name === name)?.address ?? '';
    expect((await post('/identifiers/url', at('status-404'))).body).toBe(
      error(400, 'Bad Request', ['The address answered 404'])
    );
    expect((await post('/identifiers/url/projection', at('status-500'))).body).toBe(
      error(502, 'Bad Gateway', ['The address answered 500'])
    );
    expect((await post('/mapping/url/projection', at('refused'))).body).toBe(
      error(502, 'Bad Gateway', ['The address failed: unreachable'])
    );
    expect((await post('/import/url', at('not-an-address'))).body).toBe(
      error(422, 'Unprocessable Entity')
    );
    // One java.net.URL takes and the URL parser does not (a space in the host): Java's 422
    // for what it cannot reach, here before any name is looked up.
    expect((await post('/mapping/url', 'http://exa mple.org/ok')).body).toBe(
      error(422, 'Unprocessable Entity')
    );
    expect((await post('/mapping/url', at('declared-large'))).body).toBe(
      error(431, 'Request Header Fields Too Large')
    );
    process.env['ANALYSIS_FETCH_TIMEOUT_MS'] = '500';
    expect((await post('/identifiers/url', at('never'))).body).toBe(
      error(504, 'Gateway Timeout', ['The address did not answer in time'])
    );
  });
});

describe('each refusal of the fetch', () => {
  const statusOf = (...args: ConstructorParameters<typeof AddressRefusal>) =>
    refusalAnswer(new AddressRefusal(...args)).status;
  const UNKNOWN = 'java.net.UnknownHostException: x.example.org';

  it('is Java’s where Java fails alike, else FR-025’s', () => {
    // No name server is asked in a spec: the two a name gives, by the refusal alone.
    expect(statusOf(422, 'unresolved', 'x', undefined, UNKNOWN)).toBe(422);
    // A name resolving inside is told as one that does not resolve; a literal address is not.
    expect(statusOf(422, 'not public', 'x', undefined, UNKNOWN)).toBe(422);
    expect(statusOf(422, 'not public', 'x')).toBe(400);
    expect(statusOf(422, 'scheme', 'x')).toBe(400);
    expect(statusOf(422, 'answered', 'x', undefined, 'e', 499)).toBe(400);
    expect(statusOf(422, 'answered', 'x', undefined, 'e', 500)).toBe(502);
    expect(statusOf(431, 'too large', 'x')).toBe(431);
    expect(statusOf(422, 'timed out', 'x')).toBe(504);
    for (const kind of ['unreachable', 'certificate', 'unreadable', 'redirects'] as const)
      expect(statusOf(422, kind, 'x')).toBe(502);
  });
});

/** Waits until `ready` holds, for at most `ms`. */
async function until(ready: () => boolean, ms = 3_000) {
  const ends = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > ends) throw new Error('waited too long');
    await new Promise((wake) => setTimeout(wake, 20));
  }
}

describe('the bounds', () => {
  it('stops fetching once the caller has gone', async () => {
    process.env['ANALYSIS_FETCH_TIMEOUT_MS'] = '20000';
    const leaving = new AbortController();
    const asked = fetch(`${base}/AnalysisService/mapping/url`, {
      method: 'POST',
      body: `http://${mine.origin}/hold`,
      headers: { 'content-type': 'text/plain' },
      signal: leaving.signal,
    }).catch(() => undefined);
    await until(() => mine.open() > 0);
    leaving.abort();
    await asked;
    // Well inside the deadline: the fetch's own connection closed.
    await until(() => mine.open() === 0, 2_000);
  });

  it('refuses a loopback address with the allowlist empty, before any connection', async () => {
    delete process.env['ANALYSIS_FETCH_ALLOWLIST'];
    const address = served('/loop.txt', 'P00001');
    const before = mine.connections();
    for (const path of [
      '/identifiers/url',
      '/identifiers/url/projection',
      '/mapping/url',
      '/mapping/url/projection',
      '/import/url',
    ]) {
      const got = await post(path, address);
      expect([got.status, got.body]).toEqual([
        400,
        error(400, 'Bad Request', ['The address is not a public address']),
      ]);
    }
    expect(mine.connections()).toBe(before);
  });

  it('refuses what JDK 11 refuses opening a connection, before connecting (#1594’s review)', async () => {
    // java.net.URL reads the host as example.org and `127.0.0.1\` as its user-info, which
    // openConnection refuses (MalformedURLException, Java's 422); the URL parser reads
    // the host as the address before the backslash.
    const address = served('/slash.txt', 'P00001').replace(
      mine.origin,
      `${mine.origin}\\@example.org`
    );
    const before = mine.connections();
    expect((await post('/mapping/url', address)).body).toBe(error(422, 'Unprocessable Entity'));
    expect(mine.connections()).toBe(before);
  });

  it('allows only the address and port the allowlist names', async () => {
    const address = served('/port.txt', 'P00001');
    process.env['ANALYSIS_FETCH_ALLOWLIST'] = `${cases.http}`;
    expect((await post('/mapping/url', address)).status).toBe(400);
    process.env['ANALYSIS_FETCH_ALLOWLIST'] = mine.origin;
    expect((await post('/mapping/url', address)).status).toBe(200);
  });

  it('holds one fetch at a time from a client, and a few from all (#1594’s review)', async () => {
    process.env['ANALYSIS_FETCH_TIMEOUT_MS'] = '20000';
    process.env['ANALYSIS_FETCHES_AT_ONCE'] = '2';
    const held = `http://${mine.origin}/hold`;
    const leaving: AbortController[] = [];
    const hold = (client: string) => {
      const controller = new AbortController();
      leaving.push(controller);
      return fetch(`${base}/AnalysisService/mapping/url`, {
        method: 'POST',
        body: held,
        headers: { 'content-type': 'text/plain', 'x-real-ip': client },
        signal: controller.signal,
      }).catch(() => undefined);
    };
    const asked = [hold('192.0.2.1')];
    await until(() => mine.open() === 1);
    const again = await post('/identifiers/url', held, '', { 'x-real-ip': '192.0.2.1' });
    expect([again.status, again.retryAfter, again.body]).toEqual([
      429,
      '5',
      error(429, 'Too Many Requests', [
        'More than 1 fetch by address at once from one client; try again when it has ended',
      ]),
    ]);
    asked.push(hold('192.0.2.2'));
    await until(() => mine.open() === 2);
    const full = await post('/import/url', held, '', { 'x-real-ip': '192.0.2.3' });
    expect([full.status, full.retryAfter, full.body]).toEqual([
      503,
      '5',
      error(503, 'Service Unavailable', [
        'Too many fetches by address are under way; try again shortly',
      ]),
    ]);
    for (const controller of leaving) controller.abort();
    await Promise.all(asked);
    await until(() => mine.open() === 0);
    // Each place given back once its fetch has ended.
    await until(() => fetchesUnderWay.total === 0);
    expect(
      (await post('/mapping/url', served('/after.txt', 'P00001'), '', { 'x-real-ip': '192.0.2.1' }))
        .status
    ).toBe(200);
  });

  it('counts fetches by client, then the 429 with Retry-After', async () => {
    process.env['ANALYSIS_FETCH_RATE_PER_MINUTE'] = '2';
    const address = served('/rate.txt', 'P00001');
    const as = (client: string) => ({ 'x-real-ip': client });
    expect((await post('/mapping/url', address, '', as('192.0.2.1'))).status).toBe(200);
    // Counted whatever the content: here no import, the check's 400.
    expect((await post('/import/url', address, '', as('192.0.2.1'))).status).toBe(400);
    const refused = await post('/identifiers/url', address, '', as('192.0.2.1'));
    expect([refused.status, refused.body]).toEqual([
      429,
      error(429, 'Too Many Requests', [
        'More than 2 fetches by address a minute; try again shortly',
      ]),
    ]);
    expect(Number(refused.retryAfter)).toBeGreaterThan(0);
    // Another client is counted apart; posted text is not counted at all.
    expect((await post('/mapping/url', address, '', as('192.0.2.2'))).status).toBe(200);
    expect((await post('/mapping/', 'P00001', '', as('192.0.2.1'))).status).toBe(200);
  });

  it('stops at the timeout, and at the size, whatever the address declares', async () => {
    process.env['ANALYSIS_FETCH_TIMEOUT_MS'] = '300';
    const at = (name: string) => cases.cases.find((c) => c.name === name)?.address ?? '';
    const started = Date.now();
    expect((await post('/mapping/url', at('stall'))).status).toBe(504);
    expect(Date.now() - started).toBeLessThan(2_000);
    delete process.env['ANALYSIS_FETCH_TIMEOUT_MS'];
    expect((await post('/mapping/url', at('past-limit'))).status).toBe(431);
  });
});
