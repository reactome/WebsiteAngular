// @vitest-environment node
//
// /search/overview (Java's /search/fireworks) -- the species-wide search behind the Pathway Browser's
// "All pathways" results and its FoamTree -- with stand-ins for Solr (both
// the reactome and target cores) and for the report service a search that
// finds nothing is reported to. Java's answers measured 16 Oct 2026.
import { URLSearchParams } from 'node:url';
import type { RequestListener, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import { until } from './spec-support.ts';

/** What the stand-in graph shares with the tests: how often it was read, and whether it is down. */
const graphState = globalThis as { graphReads?: number; graphDown?: boolean };

vi.mock('./graph.ts', () => ({
  // The release, for the report -- or the graph down, when a test says so.
  read: async () => {
    const shared = globalThis as { graphReads?: number; graphDown?: boolean };
    shared.graphReads = (shared.graphReads ?? 0) + 1;
    if (shared.graphDown) throw new Error('graph down');
    return [{ version: 97 }];
  },
  configured: () => true,
  close: async () => {},
  envSetting: (key: string, fallback = '') => process.env[key] || fallback,
}));

const { app } = await import('./server.ts');

/** A form or query as the service sent it to Solr: name and value, in order. */
type Sent = [string, string][];
/** What reached the stand-in report service. */
type Report = {
  url: string | undefined;
  authorization: string | undefined;
  type: string | undefined;
  bytes: Buffer;
  body: string;
};
let base: string;
let server: Server;
let solrServer: Server;
let reportServer: Server;
/** What the stand-in Solr was asked: method and handler, and what it was sent. */
let asked: [string, Sent][];
/** The stand-in Solr's answer to a request. */
let answer: (url: string, sent: Sent) => unknown;
let reports: Report[];
let hanging = false;

const listen = async (handler: RequestListener) => {
  const { createServer } = await import('node:http');
  const listening = createServer(handler);
  await new Promise<void>((resolve) => listening.listen(0, '127.0.0.1', resolve));
  return listening;
};
const portOf = (listening: Server) => (listening.address() as AddressInfo).port;

beforeAll(async () => {
  solrServer = await listen((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      // A GET carries its parameters in the URL, a POST in its body.
      const url = request.url ?? '';
      const [path = '', query = ''] = url.split('?');
      const sent = [...new URLSearchParams(request.method === 'GET' ? query : body)];
      asked.push([`${request.method ?? ''} ${path.replace('/solr', '')}`, sent]);
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(answer(url, sent)));
    });
  });
  reportServer = await listen((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      reports.push({
        url: request.url,
        authorization: request.headers.authorization,
        type: request.headers['content-type'],
        bytes: Buffer.concat(chunks),
        body: Buffer.concat(chunks).toString('latin1'),
      });
      // A report service that never answers, for the test that says so.
      if (!hanging) response.end();
    });
  });
  process.env['SOLR_URL'] = `http://127.0.0.1:${portOf(solrServer)}/solr/reactome`;
  process.env['REPORT_URL'] = `http://127.0.0.1:${portOf(reportServer)}`;
  process.env['REPORT_USER'] = 'reporter';
  process.env['REPORT_PASSWORD'] = 'not-a-secret';
  await new Promise<void>((resolve) => {
    server = app().listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${portOf(server)}`;
});

afterAll(async () => {
  for (const name of ['SOLR_URL', 'REPORT_URL', 'REPORT_USER', 'REPORT_PASSWORD'])
    delete process.env[name];
  for (const closing of [server, solrServer, reportServer])
    await new Promise<void>((resolve) => closing.close(() => resolve()));
});

/** The nth request Solr was asked; one not asked is the test's failure. */
const request = (at: number) => {
  const found = asked[at];
  if (!found) throw new Error(`Solr was not asked a request ${at}`);
  return found;
};
/** The nth report sent; one not sent is the test's failure. */
const report = (at: number) => {
  const found = reports[at];
  if (!found) throw new Error(`no report ${at} was sent`);
  return found;
};
const get = (path: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/ContentService/search/overview${path}`, { headers });
const fqs = (sent: Sent) => sent.filter(([name]) => name === 'fq').map(([, value]) => value);

describe('/overview, the species-wide search', () => {
  it('asks /fireworks for the species and those without, writing entries with their species', async () => {
    asked = [];
    reports = [];
    answer = () => ({
      response: {
        numFound: 4,
        docs: [{ dbId: '1', stId: 'R-HSA-1', name: 'KNTC1', fireworksSpecies: ['Homo sapiens'] }],
      },
      facet_counts: { facet_fields: { type_facet: ['Protein', 4] } },
    });
    const response = await get(
      '/?query=KNTC1&types=Protein&start=0&rows=30&scope=REFERENCE_ENTITY'
    );
    expect(await response.text()).toBe(
      '{"entries":[{"dbId":"1","stId":"R-HSA-1","id":"R-HSA-1","name":"KNTC1","fireworksSpecies":["Homo sapiens"]}],' +
        '"facets":[{"name":"Protein","count":4}],"found":4}'
    );
    expect(asked).toEqual([
      [
        'POST /reactome/fireworks',
        [
          ['wt', 'json'],
          ['json.nl', 'flat'],
          ['fq', 'hasReferenceEntity:false'],
          ['fq', 'fireworksSpecies:("Homo sapiens" OR "Entries without species")'],
          ['fq', '{!tag=tf}type_facet:("Protein")'],
          ['start', '0'],
          ['rows', '30'],
          ['q', 'KNTC1'],
        ],
      ],
    ]);
    expect(reports).toHaveLength(0);
  });

  it('finding nothing, is the 404 and reports the search as not found', async () => {
    asked = [];
    reports = [];
    answer = () => ({ response: { numFound: 0, docs: [] } });
    const response = await get('?query=zzz%20qqq', {
      'User-Agent': 'a browser',
      'X-Forwarded-For': '203.0.113.7',
    });
    expect([response.status, await response.json()]).toEqual([
      404,
      {
        code: 404,
        reason: 'NOT_FOUND',
        url: `${base}/ContentService/search/overview`,
        messages: ['No entries found for query: zzz qqq'],
        targets: null,
      },
    ]);
    // The target core, with the scope's filter, which it has no field for.
    expect(asked[1]).toEqual([
      'GET /target/search',
      [
        ['wt', 'json'],
        ['json.nl', 'flat'],
        ['fq', '-isReferenceSummary:true'],
        ['q', 'zzz qqq'],
      ],
    ]);
    await until(() => reports.length === 1, 'a report sent');
    const sent = report(0);
    expect(sent.url).toBe(
      '/report/search/notfound?releaseNumber=97&ip=203.0.113.7&agent=a+browser'
    );
    expect(sent.authorization).toBe(
      `Basic ${Buffer.from('reporter:not-a-secret').toString('base64')}`
    );
    expect(sent.type).toBe('application/json');
    expect(sent.body).toBe('{"term":"zzz qqq","resource":""}');
  });

  it('names the terms the target core knows, in their HashSet order, and reports the targets', async () => {
    asked = [];
    reports = [];
    // BRAF and VHL fall in buckets 10 and 11 by String.hashCode, 11 and 8 by
    // Objects.hash, a TargetResult's: so VHL first, then BRAF.
    answer = (url) =>
      url.includes('/target/')
        ? {
            response: {
              numFound: 2,
              docs: [
                {
                  identifier: 'MD2L1_HUMAN',
                  accessions: ['Q13257'],
                  geneNames: ['MAD2L1'],
                  resource: 'UNIPROT',
                },
                {
                  identifier: 'BRAF_HUMAN',
                  accessions: ['P15056'],
                  geneNames: ['braf'],
                  resource: 'UNIPROT',
                },
              ],
            },
          }
        : { response: { numFound: 0, docs: [] } };
    const response = await get('?query=BRAF%20VHL&scope=BOTH');
    expect(response.status).toBe(404);
    expect(await response.text()).toBe(
      `{"code":404,"reason":"NOT_FOUND","url":"${base}/ContentService/search/overview",` +
        '"messages":["No entries found for query: BRAF VHL"],' +
        '"targets":[{"term":"VHL","resource":"UNIPROT","target":false},{"term":"BRAF","resource":"UNIPROT","target":true}]}'
    );
    expect(fqs(request(1)[1])).toEqual([]);
    await until(() => reports.length === 2, 'two reports sent');
    const byPath = Object.fromEntries(
      reports.map((report): [string, string] => [
        (report.url ?? '').split('?')[0] ?? '',
        report.body,
      ])
    );
    expect(byPath).toEqual({
      '/report/search/targets': '[{"term":"BRAF","resource":"UNIPROT"}]',
      // The non-target terms, though the body is the original query, as Java's is.
      '/report/search/notfound': '{"term":"BRAF VHL","resource":""}',
    });
  });

  it("sends the report as Java's StringEntity does: Latin-1, '?' past it, and a bare name for no agent", async () => {
    reports = [];
    answer = () => ({ response: { numFound: 0, docs: [] } });
    // No User-Agent at all -- fetch always sends one -- is Java's null agent.
    const { request: send } = await import('node:http');
    await new Promise((resolve) =>
      send(`${base}/ContentService/search/overview?query=caf%C3%A9%20%F0%9F%98%80`, (response) => {
        response.resume();
        response.on('end', resolve);
      }).end()
    );
    await until(() => reports.length === 1, 'a report sent');
    expect([...report(0).bytes]).toEqual([
      ...Buffer.from('{"term":"café ?","resource":""}', 'latin1'),
    ]);
    expect(report(0).url).toMatch(/&agent$/);
  });

  it('answers without waiting on a report service that never answers', async () => {
    reports = [];
    hanging = true;
    answer = () => ({ response: { numFound: 0, docs: [] } });
    try {
      const started = Date.now();
      const response = await get('?query=zzz');
      expect(response.status).toBe(404);
      expect(Date.now() - started).toBeLessThan(1000);
    } finally {
      hanging = false;
    }
  });

  it("is Java's NullPointerException, and no report, for a target without an identifier", async () => {
    reports = [];
    answer = (url) =>
      url.includes('/target/')
        ? { response: { numFound: 1, docs: [{ accessions: ['P1'], resource: 'UNIPROT' }] } }
        : { response: { numFound: 0, docs: [] } };
    const response = await get('?query=x&scope=BOTH');
    expect([response.status, ((await response.json()) as { messages: string[] }).messages]).toEqual(
      [500, ['Something unexpected happened and the error has been reported.']]
    );
    // Reports go in order: once a later search's report has come, one from
    // this search would have come before it.
    answer = () => ({ response: { numFound: 0, docs: [] } });
    await get('?query=marker&scope=BOTH');
    await until(
      () => reports.some((report) => report.body.includes('"term":"marker"')),
      'the report of the marker'
    );
    expect(reports.filter((report) => report.body.includes('"term":"x"'))).toHaveLength(0);
  });

  it('writes the agent and address as URIBuilder does, and control escapes as Jackson does', async () => {
    reports = [];
    answer = () => ({ response: { numFound: 0, docs: [] } });
    await get('?query=a%1Fb', { 'User-Agent': 'x*y~z' });
    await until(() => reports.length === 1, 'a report sent');
    expect(report(0).url).toMatch(/&agent=x\*y%7Ez$/);
    expect(report(0).body).toBe('{"term":"a\\u001Fb","resource":""}');
    // A backslash of the term's own, before "u001f", is no escape to change.
    reports = [];
    await get('?query=c%5Cu001fd');
    await until(() => reports.length === 1, 'a report sent');
    expect(report(0).body).toBe('{"term":"c\\\\u001fd","resource":""}');
  });

  it("authenticates with Java's default credentials when none are set", async () => {
    reports = [];
    answer = () => ({ response: { numFound: 0, docs: [] } });
    delete process.env['REPORT_USER'];
    delete process.env['REPORT_PASSWORD'];
    try {
      await get('?query=zzz');
      await until(() => reports.length === 1, 'a report sent');
    } finally {
      process.env['REPORT_USER'] = 'reporter';
      process.env['REPORT_PASSWORD'] = 'not-a-secret';
    }
    expect(report(0).authorization).toBe(
      `Basic ${Buffer.from('default:default').toString('base64')}`
    );
  });

  it('finds results without the graph: the release is read only to report', async () => {
    answer = () => ({ response: { numFound: 1, docs: [{ dbId: '1' }] } });
    graphState.graphDown = true;
    const reads = graphState.graphReads ?? 0;
    try {
      const response = await get('?query=KNTC1');
      expect(response.status).toBe(200);
      // Not even the cached release is asked for.
      expect(graphState.graphReads ?? 0).toBe(reads);
    } finally {
      graphState.graphDown = false;
    }
  });

  it("is Java's NullPointerException for a target without accessions", async () => {
    answer = (url) =>
      url.includes('/target/')
        ? { response: { numFound: 1, docs: [{ identifier: 'X_HUMAN', resource: 'UNIPROT' }] } }
        : { response: { numFound: 0, docs: [] } };
    const response = await get('?query=x&scope=BOTH');
    expect(response.status).toBe(500);
    expect(((await response.json()) as { messages: string[] }).messages).toEqual([
      'Something unexpected happened and the error has been reported.',
    ]);
  });

  it('reports the targets in the fresh HashSet Collectors.toSet() makes', async () => {
    reports = [];
    // Thirteen terms grow the set past sixteen buckets, where AC comes before
    // AR (buckets 1, 16); a fresh set of sixteen puts AR first (0, 1).
    const fillers = Array.from({ length: 11 }, (_, at) => `F${at}`);
    answer = (url) =>
      url.includes('/target/')
        ? {
            response: {
              numFound: 1,
              docs: [{ identifier: 'Q_HUMAN', accessions: ['AC', 'AR'], resource: 'UNIPROT' }],
            },
          }
        : { response: { numFound: 0, docs: [] } };
    await get(`?query=${['AC', 'AR', ...fillers].join('%20')}&scope=BOTH`);
    await until(() => reports.length === 2, 'two reports sent');
    const targets = reports.find((report) => report.url?.startsWith('/report/search/targets'));
    if (!targets) throw new Error('no targets report was sent');
    expect(targets.body).toBe(
      '[{"term":"AR","resource":"UNIPROT"},{"term":"AC","resource":"UNIPROT"}]'
    );
  });

  it("is Spring's 400 for a missing query, and Java's 500 for a blank includeInteractors", async () => {
    asked = [];
    const missing = await get('');
    expect(missing.status).toBe(400);
    const blank = await get('?query=x&includeInteractors=%20');
    expect(blank.status).toBe(500);
    expect(((await blank.json()) as { messages: string[] }).messages).toEqual([
      'Something unexpected happened and the error has been reported.',
    ]);
    expect(asked).toHaveLength(0);
  });

  it('writes a lone surrogate as Java ends up with it, a ?, and never throws', async () => {
    const { sendReport } = await import('./report.ts');
    reports = [];
    expect(() =>
      sendReport(
        'notfound',
        { release: '97', ip: '\ud800', agent: 'a' },
        { term: 'x\udc00', resource: '' }
      )
    ).not.toThrow();
    await until(() => reports.length === 1, 'a report sent');
    expect(report(0).url).toMatch(/&ip=%3F&/);
    expect(report(0).body).toBe('{"term":"x?","resource":""}');
  });
});

describe("Java's names for the overview's search", () => {
  // Renamed when Fireworks was retired (decided 24 Dec 2026), with no alias:
  // the old paths are the 404 any path the service does not have gets.
  it('are gone: the 404 of a path the service does not have', async () => {
    asked = [];
    const answer = async (path: string) => {
      const response = await fetch(`${base}/ContentService/search/${path}`, {
        redirect: 'manual',
      });
      const body = (await response.text())
        .replace('fireworks', 'nosuch')
        .replace(/"timestamp":\d+/, '"timestamp":0');
      return { status: response.status, location: response.headers.get('location'), body };
    };
    for (const path of ['fireworks?query=KNTC1', 'fireworks/flag?query=KNTC1', 'fireworks/'])
      expect([path, await answer(path)]).toEqual([
        path,
        { ...(await answer(path.replace('fireworks', 'nosuch'))), status: 404 },
      ]);
    expect(asked).toHaveLength(0);
  });
});
