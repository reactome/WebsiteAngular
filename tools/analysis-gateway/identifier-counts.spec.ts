// @vitest-environment node
//
// The identifier counts the analysis gateway answers for the phone's results
// summary (spec 034): counted from the service's mapping as it streams, kept
// per token and resource, and a failure of the service never a 500.
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { gateway } from './gateway.ts';
import { columnCounter, countsRequest, identifierCounts } from './identifier-counts.ts';

/** The head of the mapping the service wrote for the 20-gene example. */
const MAPPING = [
  'Submitted identifier,Found identifier,Resource',
  'RB1,P06400,UNIPROT',
  'CDKN1A,ENST00000244741,ENSEMBL',
  'CDKN1A,ENSG00000124762,ENSEMBL',
  'CDKN1A,P38936,UNIPROT',
  '',
].join('\n');

/**
 * The head of a pathways download of an analysis run with interactors: a
 * name quoted for its comma, and an identifier found through an interactor
 * alone (Q06455), which the mapping leaves out.
 */
const PATHWAYS = [
  'Pathway identifier,Pathway name,Submitted entities found,Mapped entities,Submitted entities hit interactor,Interacts with',
  'R-HSA-1,"Signaling by A, B and ""C""",P04637;P00533,P04637;P00533,Q06455;P04637,P1',
  'R-HSA-2,Other,P04637,P04637,,',
  '',
].join('\r\n');
const INTERACTOR_COLUMNS = ['Submitted entities found', 'Submitted entities hit interactor'];

const count = (...pieces: string[]) => {
  const counter = columnCounter(['Submitted identifier']);
  for (const piece of pieces) counter.push(piece);
  return counter.end();
};

describe('counting a mapping', () => {
  it('counts each submitted identifier once, however many it maps to', () => {
    expect(count(MAPPING)).toBe(2);
  });

  it('counts the same split anywhere, a line or a Windows line end across pieces', () => {
    const windows = MAPPING.replace(/\n/g, '\r\n');
    for (let at = 0; at <= windows.length; at++)
      expect([at, count(windows.slice(0, at), windows.slice(at))]).toEqual([at, 2]);
  });

  it('reads a last line without its line end', () => {
    expect(count('Submitted identifier,Found identifier,Resource\nTP53,P04637,UNIPROT')).toBe(1);
  });

  it('is 0 for a mapping with nothing found, as for a resource that found nothing', () => {
    expect(count('Submitted identifier,Found identifier,Resource\n')).toBe(0);
    // An unknown resource's answer: its header, without the resource column.
    expect(count('Submitted identifier,Found identifier\n')).toBe(0);
  });

  it("counts a pathways download's two submitted columns, quoted names and all", () => {
    for (let at = 0; at <= PATHWAYS.length; at++) {
      const counter = columnCounter(INTERACTOR_COLUMNS, ';');
      counter.push(PATHWAYS.slice(0, at));
      counter.push(PATHWAYS.slice(at));
      expect([at, counter.end()]).toEqual([at, 3]);
    }
  });

  it('reads an escaped quote as part of its field, not the end of it', () => {
    const counter = columnCounter(['b']);
    counter.push('a,b\n"x,""y""",P1\n"q"",r",P1\nw,P2\n');
    expect(counter.end()).toBe(2);
    const names = columnCounter(['a']);
    names.push('a,b\n"x,""y""",P1\n"z",P1\n');
    expect(names.end()).toBe(2);
  });

  it('is null for an answer that is not a mapping', () => {
    expect(count('')).toBeNull();
    expect(count('<html>Not found</html>')).toBeNull();
    expect(count('Not found\nRNF10\n')).toBeNull();
  });
});

describe('the route', () => {
  it('takes a token and a resource, TOTAL when none', () => {
    const token = 'MjAyNjExMjQwMzQzMDRfMTM%3D';
    expect(countsRequest('GET', `/AnalysisService/token/${token}/counts/UNIPROT`)).toEqual({
      token,
      resource: 'UNIPROT',
    });
    expect(countsRequest('GET', `/AnalysisService/token/${token}/counts/`)).toEqual({
      token,
      resource: 'TOTAL',
    });
    expect(countsRequest('HEAD', `/AnalysisService/token/${token}/counts/total?x=1`)).toEqual({
      token,
      resource: 'TOTAL',
    });
  });

  it('leaves every other request to the service', () => {
    for (const [method, url] of [
      ['POST', '/AnalysisService/token/T/counts/TOTAL'],
      ['GET', '/AnalysisService/token/T'],
      ['GET', '/AnalysisService/token/T/counts/TOTAL/x'],
      ['GET', '/AnalysisService/token/T/counts/..%2F'],
      // Only a token as the service writes one: nothing else reaches its paths.
      ['GET', '/AnalysisService/token/../counts/TOTAL'],
      ['GET', '/AnalysisService/token/a%2Fb/counts/TOTAL'],
      ['GET', '/AnalysisService/token/a.b/counts/TOTAL'],
      // Only the resources the service has.
      ['GET', '/AnalysisService/token/T/counts/A1'],
      ['GET', '/AnalysisService/token/T/counts/BOGUS'],
      ['GET', '/AnalysisService/token/a/b/counts/TOTAL'],
      ['GET', '/AnalysisService/download/T/entities/found/TOTAL/mapping.csv'],
    ] as const)
      expect([method, url, countsRequest(method, url)]).toEqual([method, url, undefined]);
  });
});

/** What the stand-in service was asked, and how it answers each token. */
const asked: string[] = [];
let upstream: Server;
let upstreamUrl: string;
/** A port nothing listens on. */
let closedUrl: string;

beforeAll(async () => {
  upstream = createServer((req, res) => {
    const url = req.url ?? '';
    asked.push(url);
    const token = /\/(?:token|download)\/([^/?]+)/.exec(url)?.[1] ?? '';
    const isMapping = url.includes('/mapping.csv');
    const isPathways = url.includes('/pathways/');
    if (token === 'unknown') {
      res.writeHead(404, { 'Content-Type': 'application/json;charset=UTF-8' });
      res.end('{"code":404,"reason":"Not Found","messages":[]}');
    } else if (token === 'failing') {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end('{"code":500}');
    } else if (token === 'busy') {
      res.writeHead(503);
      res.end();
    } else if (token === 'html') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html>a proxy page</html>');
    } else if (token === 'drip') {
      // Never silent, never done: a byte at a time.
      res.writeHead(200);
      const drip = setInterval(() => res.write(' '), 20);
      res.on('close', () => clearInterval(drip));
    } else if (token === 'silent') {
      // Headers, then nothing: the service gone quiet mid-answer.
      res.writeHead(200);
      res.write(isMapping ? 'Submitted identifier,Found identifier\n' : '{');
    } else if (isPathways) {
      res.writeHead(200, { 'Content-Type': 'text/csv' });
      res.end(PATHWAYS);
    } else if (isMapping && token === 'nothing') {
      res.writeHead(200, { 'Content-Type': 'text/csv' });
      res.end('Submitted identifier,Found identifier,Resource\n');
    } else if (isMapping) {
      res.writeHead(200, { 'Content-Type': 'text/csv' });
      // In pieces, a line split across them.
      res.write(MAPPING.slice(0, 60));
      setTimeout(() => res.end(MAPPING.slice(60)), 5);
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json;charset=UTF-8' });
      res.end(
        JSON.stringify({
          summary: { token, interactors: token === 'interactors' },
          identifiersNotFound: token === 'none' ? 0 : 46,
          pathways: [],
        })
      );
    }
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  upstreamUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  closedUrl = `http://127.0.0.1:${(probe.address() as AddressInfo).port}`;
  await new Promise((resolve) => probe.close(resolve));
});
afterAll(async () => {
  upstream.closeAllConnections();
  await new Promise((resolve) => upstream.close(resolve));
});
beforeEach(() => {
  asked.length = 0;
});

describe('asking the service', () => {
  const counts = (
    cacheSize = 10,
    timeoutMs = 2000,
    at = upstreamUrl,
    concurrent = 10,
    perClient = 10,
    deadlineMs = 5000
  ) => identifierCounts({ upstream: at, timeoutMs, deadlineMs, cacheSize, concurrent, perClient });

  it("counts the mapping's identifiers and reads the result's not found", async () => {
    expect(await counts().get('T1', 'TOTAL', 'a')).toEqual({
      kind: 'counts',
      counts: { found: 2, notFound: 46 },
    });
    expect(asked).toEqual([
      '/AnalysisService/token/T1?pageSize=0&page=1',
      '/AnalysisService/download/T1/entities/found/TOTAL/mapping.csv',
    ]);
  });

  it('counts the pathways download for an analysis run with interactors', async () => {
    expect(await counts().get('interactors', 'TOTAL', 'a')).toEqual({
      kind: 'counts',
      counts: { found: 3, notFound: 46 },
    });
    expect(asked).toEqual([
      '/AnalysisService/token/interactors?pageSize=0&page=1',
      '/AnalysisService/download/interactors/pathways/TOTAL/result.csv',
    ]);
  });

  it('asks only so many at once, and is busy past them', async () => {
    const cache = counts(10, 300, upstreamUrl, 1);
    const first = cache.get('silent', 'TOTAL', 'a');
    const again = cache.get('silent', 'TOTAL', 'a');
    expect(await cache.get('T1', 'TOTAL', 'a')).toEqual({ kind: 'failed', status: 503 });
    expect(await first).toEqual({ kind: 'failed', status: 504 });
    expect(await again).toEqual({ kind: 'failed', status: 504 });
    // Its place given back.
    expect((await cache.get('T1', 'TOTAL', 'a')).kind).toBe('counts');
  });

  it('gives one client only its share of the places, and another client one still', async () => {
    const cache = counts(10, 300, upstreamUrl, 4, 1);
    const first = cache.get('silent', 'TOTAL', 'a');
    expect(await cache.get('T1', 'TOTAL', 'a')).toEqual({ kind: 'failed', status: 503 });
    // Joining a count already being asked takes no place.
    const joined = cache.get('silent', 'TOTAL', 'a');
    expect((await cache.get('T1', 'TOTAL', 'b')).kind).toBe('counts');
    expect(await first).toEqual({ kind: 'failed', status: 504 });
    expect(await joined).toEqual({ kind: 'failed', status: 504 });
    // Its place given back.
    expect((await cache.get('T2', 'TOTAL', 'a')).kind).toBe('counts');
  });

  it('gives up a count past its deadline, however steadily the service answers', async () => {
    const started = Date.now();
    expect(await counts(10, 1000, upstreamUrl, 10, 10, 200).get('drip', 'TOTAL', 'a')).toEqual({
      kind: 'failed',
      status: 504,
    });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('asks once per token and resource, however many ask at once', async () => {
    const cache = counts();
    // The same token, as `%3D` and as `=`: Java reads both as one.
    const answers = await Promise.all([
      cache.get('T1%3D', 'TOTAL', 'a'),
      cache.get('T1=', 'TOTAL', 'a'),
    ]);
    await cache.get('T1%3D', 'TOTAL', 'a');
    expect(answers[0]).toEqual(answers[1]);
    expect(asked).toHaveLength(2);
    // Another resource is another count.
    await cache.get('T1%3D', 'UNIPROT', 'a');
    expect(asked).toHaveLength(4);
  });

  it('keeps only so many, dropping the least recently asked for', async () => {
    const cache = counts(2);
    await cache.get('A', 'TOTAL', 'a');
    await cache.get('B', 'TOTAL', 'a');
    await cache.get('A', 'TOTAL', 'a'); // A is the newer now
    await cache.get('C', 'TOTAL', 'a'); // so B goes
    expect(cache.size).toBe(2);
    asked.length = 0;
    await cache.get('A', 'TOTAL', 'a');
    expect(asked).toEqual([]);
    await cache.get('B', 'TOTAL', 'a');
    expect(asked).toHaveLength(2);
  });

  it("passes on the service's refusal of an unknown token, and keeps nothing", async () => {
    const cache = counts();
    expect(await cache.get('unknown', 'TOTAL', 'a')).toEqual({
      kind: 'refused',
      status: 404,
      contentType: 'application/json;charset=UTF-8',
      body: '{"code":404,"reason":"Not Found","messages":[]}',
    });
    expect(cache.size).toBe(0);
  });

  it('is 502 for a failed or a wrong answer, 503 for a service down or busy, 504 for one silent', async () => {
    expect(await counts().get('failing', 'TOTAL', 'a')).toEqual({ kind: 'failed', status: 502 });
    expect(await counts().get('html', 'TOTAL', 'a')).toEqual({ kind: 'failed', status: 502 });
    expect(await counts().get('busy', 'TOTAL', 'a')).toEqual({ kind: 'failed', status: 503 });
    expect(await counts(10, 2000, closedUrl).get('T1', 'TOTAL', 'a')).toEqual({
      kind: 'failed',
      status: 503,
    });
    expect(await counts(10, 100).get('silent', 'TOTAL', 'a')).toEqual({
      kind: 'failed',
      status: 504,
    });
  });

  it('does not keep a failure: the next request asks again', async () => {
    const cache = counts();
    await cache.get('failing', 'TOTAL', 'a');
    await cache.get('failing', 'TOTAL', 'a');
    expect(asked.filter((url) => url.includes('/token/failing'))).toHaveLength(2);
  });
});

/** A GET through a gateway: its status, headers and body. */
function get(port: number, path: string, method = 'GET') {
  return new Promise<{ status: number; headers: Record<string, unknown>; body: string }>(
    (resolve, reject) => {
      const call = httpRequest({ host: '127.0.0.1', port, path, method }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (text: string) => (body += text));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      });
      call.on('error', reject);
      call.end();
    }
  );
}

describe('through the gateway', () => {
  let server: Server;
  let port: number;
  beforeAll(async () => {
    server = gateway({ upstream: upstreamUrl, countTimeoutMs: 200 });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it('answers the counts as JSON, the service never asked the route itself', async () => {
    const answer = await get(port, '/AnalysisService/token/T2/counts/TOTAL');
    expect([answer.status, answer.headers['content-type'], JSON.parse(answer.body)]).toEqual([
      200,
      'application/json;charset=UTF-8',
      { found: 2, notFound: 46 },
    ]);
    expect(answer.headers['access-control-allow-origin']).toBe('*');
    expect(asked.some((url) => url.includes('/counts'))).toBe(false);
  });

  it('answers 0 found as 0, not as nothing, and none not found as 0', async () => {
    const nothing = await get(port, '/AnalysisService/token/nothing/counts');
    expect([nothing.status, JSON.parse(nothing.body)]).toEqual([200, { found: 0, notFound: 46 }]);
    const all = await get(port, '/AnalysisService/token/none/counts');
    expect(JSON.parse(all.body)).toEqual({ found: 2, notFound: 0 });
  });

  it('passes a path that is not a token as the service writes one on to the service', async () => {
    await get(port, '/AnalysisService/token/../counts/TOTAL');
    expect(asked.some((url) => url.includes('/download/'))).toBe(false);
  });

  it("answers an unknown token with the service's 404", async () => {
    const answer = await get(port, '/AnalysisService/token/unknown/counts/TOTAL');
    expect([answer.status, answer.body]).toEqual([
      404,
      '{"code":404,"reason":"Not Found","messages":[]}',
    ]);
  });

  it('never answers 500 for a failing service', async () => {
    for (const [token, status] of [
      ['failing', 502],
      ['busy', 503],
      ['silent', 504],
    ] as const) {
      const answer = await get(port, `/AnalysisService/token/${token}/counts/TOTAL`);
      expect([token, answer.status, JSON.parse(answer.body)]).toEqual([
        token,
        status,
        expect.objectContaining({ code: status }),
      ]);
      expect(answer.headers['cache-control']).toBe('no-store');
    }
    const busy = await get(port, '/AnalysisService/token/busy/counts/TOTAL');
    expect(busy.headers['retry-after']).toBeDefined();
  });

  it('answers a HEAD with the headers alone', async () => {
    const answer = await get(port, '/AnalysisService/token/T2/counts/TOTAL', 'HEAD');
    expect([answer.status, answer.body]).toEqual([200, '']);
  });
});
