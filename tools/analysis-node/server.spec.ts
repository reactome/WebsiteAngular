// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadData } from './data-state.ts';
import type { DataState } from './data-state.ts';
import type { Endpoint } from './endpoint.ts';
import { endpoints } from './registry.ts';
import { ResultStore } from './results.ts';
import { app, health } from './server.ts';

/**
 * The service's skeleton (spec 040 T029): /health, the two `database`
 * operations (contracts/operations.md 1 and 2) as Java's DatabaseController
 * answers them, and Spring's answers for what reaches no controller, all on
 * the exporter's fixture (deploy/analysis-export, FlatTest: release 99).
 */
const FIXTURE = join(__dirname, '../../deploy/analysis-export/src/test/resources/fixture.flat');
const dir = mkdtempSync(join(tmpdir(), 'analysis-node-server-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The fixture with one byte of its sections changed: its checksum fails. */
function tampered() {
  const bytes = readFileSync(FIXTURE);
  bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 1;
  const file = join(dir, 'tampered.flat');
  writeFileSync(file, bytes);
  return file;
}

let state: DataState = { kind: 'loading', release: 99 };
let server: Server;
let base = '';
beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = app(() => state).listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

/** A request each endpoint takes: a GET, or a POST of what it consumes (identifiers as text, or a file). */
function asked(endpoint: Endpoint): RequestInit | undefined {
  if (endpoint.method !== 'post') return undefined;
  if (endpoint.consumes?.[0]?.[0] !== 'multipart')
    return { method: 'POST', body: 'P00001', headers: { 'content-type': 'text/plain' } };
  const body = new FormData();
  body.append('file', new Blob(['P00001']), 'ids.txt');
  return { method: 'POST', body };
}

const get = async (path: string, init?: RequestInit) => {
  const response = await fetch(base + path, init);
  return { response, body: await response.text() };
};

describe('/health', () => {
  it('is ready on the fixture, with its release, format version and checksum', async () => {
    state = await loadData(FIXTURE, 99);
    const { response, body } = await get('/health');
    expect(response.status).toBe(200);
    const said = JSON.parse(body) as Record<string, unknown>;
    expect(said).toMatchObject({ ready: true, release: 99, formatVersion: 1 });
    expect(said['checksum']).toMatch(/^[0-9a-f]{64}$/);
    // With a trailing slash too, though routing is strict (the review of #1550).
    expect((await get('/health/')).body).toBe(body);
    expect(state.kind === 'ready' && said['checksum'] === state.data.header.sha256).toBe(true);
  });

  it.each([
    ['a checksum that fails', () => loadData(tampered(), 99), 'checksum'],
    ['another release’s file', () => loadData(FIXTURE, 100), 'release'],
    ['a file that is not there', () => loadData(join(dir, 'absent.flat'), 99), 'unreadable'],
    ['no file configured', () => loadData(undefined, 99), 'settings'],
    ['no release configured', () => loadData(FIXTURE, undefined), 'settings'],
  ])('is not ready, and says why, on %s', async (_what, load, problem) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    state = await load();
    error.mockRestore();
    const { response, body } = await get('/health');
    expect(response.status).toBe(503);
    expect(JSON.parse(body)).toMatchObject({
      ready: false,
      formatVersion: null,
      checksum: null,
      problem,
    });
  });

  it('is not ready while the file loads', () => {
    expect(health({ kind: 'loading', release: 99 })).toMatchObject({
      ready: false,
      release: 99,
      problem: 'loading',
    });
  });

  it('is not ready once the analysis pool is left with no worker', async () => {
    const loaded = await loadData(FIXTURE, 99);
    if (loaded.kind !== 'ready') throw new Error('not ready');
    const pool = {
      analyse: () => Promise.reject(new Error('unused')),
      close: () => Promise.resolve(),
      health: {
        available: false,
        workers: 0,
        waiting: 0,
        problem: 'no analysis worker could be started',
      },
    };
    const results = await ResultStore.open(dir, 1);
    state = { ...loaded, analyses: { pool, results } };
    const { response, body } = await get('/health');
    expect(response.status).toBe(503);
    expect(JSON.parse(body)).toMatchObject({
      ready: false,
      problem: 'pool',
      message: 'no analysis worker could be started',
    });
  });

  it('names no path of the host in what it says', async () => {
    state = await loadData(join(dir, 'absent.flat'), 99);
    expect(JSON.stringify(health(state))).not.toContain(dir);
  });
});

describe('the database operations, as Java answers them', () => {
  beforeAll(async () => {
    state = await loadData(FIXTURE, 99);
  });

  it.each([
    ['/AnalysisService/database/version', '99'],
    ['/AnalysisService/database/version/', '99'],
    ['/AnalysisService/database/name', 'reactome'],
    ['/AnalysisService/database/name/', 'reactome'],
  ])('%s answers %s as text', async (path, text) => {
    const { response, body } = await get(path);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/plain;charset=UTF-8');
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('etag')).toBeNull();
    expect(body).toBe(text);
  });

  it('answers the name a deployment sets', async () => {
    vi.stubEnv('ANALYSIS_DATABASE_NAME', 'graph.db');
    try {
      expect((await get('/AnalysisService/database/name')).body).toBe('graph.db');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(['text/plain', 'text/*', '*/*', '*', 'image/png, text/plain;q=0.1', ''])(
    'answers an Accept of %j',
    async (accept) => {
      const { response } = await get('/AnalysisService/database/version', {
        headers: accept ? { accept } : {},
      });
      expect(response.status).toBe(200);
    }
  );

  // The corpus's database-not-acceptable case: Spring's 406, before the
  // controller, with nothing Boot's error controller could write for an image.
  it.each([
    ['image/png', ''],
    ['not a type', ''],
    ['application/json', 'json'],
  ])('refuses an Accept of %j with 406', async (accept, kind) => {
    const { response, body } = await get('/AnalysisService/database/version', {
      headers: { accept },
    });
    expect(response.status).toBe(406);
    if (kind === '') expect(body).toBe('');
    else
      expect(JSON.parse(body)).toMatchObject({
        status: 406,
        error: 'Not Acceptable',
        path: '/AnalysisService/database/version',
      });
  });

  it('answers HEAD as GET, without the body', async () => {
    const { response, body } = await get('/AnalysisService/database/name', { method: 'HEAD' });
    expect(response.status).toBe(200);
    expect(body).toBe('');
  });
});

describe('Spring’s answers for what reaches no controller', () => {
  it('a path no mapping matches is Boot’s 404, in its JSON', async () => {
    const { response, body } = await get('/AnalysisService/database/VERSION?x=1');
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toBe('application/json;charset=UTF-8');
    const said = JSON.parse(body) as Record<string, unknown>;
    expect(Object.keys(said)).toEqual(['timestamp', 'status', 'error', 'path']);
    expect(said).toMatchObject({
      status: 404,
      error: 'Not Found',
      path: '/AnalysisService/database/VERSION',
    });
    expect(said['timestamp']).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}\+00:00$/);
  });

  it('another method is Spring’s 405, naming those allowed', async () => {
    const { response, body } = await get('/AnalysisService/database/name', { method: 'POST' });
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET,HEAD,OPTIONS');
    expect(JSON.parse(body)).toMatchObject({ status: 405, error: 'Method Not Allowed' });
  });

  it('a preflight is given Java’s CORS headers', async () => {
    const { response, body } = await get('/AnalysisService/database/name', {
      method: 'OPTIONS',
      headers: { 'access-control-request-method': 'GET', origin: 'http://example.org' },
    });
    expect(response.status).toBe(200);
    expect(body).toBe('');
    expect(response.headers.get('access-control-allow-methods')).toBe('GET, POST, PUT, DELETE');
    expect(response.headers.get('allow')).toBe('GET,HEAD,OPTIONS');
  });
});

describe('until the data is ready', () => {
  afterEach(async () => {
    state = await loadData(FIXTURE, 99);
  });

  it('every operation is a 503 in Java’s envelope, saying why', async () => {
    state = await loadData(tampered(), 99);
    for (const endpoint of endpoints) {
      const { response, body } = await get(endpoint.path, asked(endpoint));
      expect(response.status, endpoint.path).toBe(503);
      expect(response.headers.get('retry-after')).toBe('10');
      const said = JSON.parse(body) as { code: number; reason: string; messages: string[] };
      expect(said.code).toBe(503);
      expect(said.reason).toBe('Service Unavailable');
      expect(said.messages[0]).toMatch(/refused \(checksum\)/);
      expect(body.endsWith('}\n')).toBe(true);
    }
  });

  it('the Accept is still judged first, as Spring judges it before the controller', async () => {
    state = { kind: 'loading', release: 99 };
    const { response } = await get('/AnalysisService/database/version', {
      headers: { accept: 'image/png' },
    });
    expect(response.status).toBe(406);
  });
});

describe('a handler’s failure', () => {
  it('is Java’s 500, in its envelope, never a stack trace', async () => {
    state = await loadData(FIXTURE, 99);
    const version = endpoints.find((e) => e.path.endsWith('/database/version'));
    if (!version) throw new Error('no version endpoint');
    const handler = version.handler;
    version.handler = () => Promise.reject(new Error('broken'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const { response, body } = await get('/AnalysisService/database/version');
      expect(response.status).toBe(500);
      expect(body).toBe(
        '{"code":500,"reason":"Internal Server Error","messages":["Please get in touch with our help desk (help@reactome.org) for more details about this problem"]}\n'
      );
    } finally {
      version.handler = handler;
      error.mockRestore();
    }
  });
});
