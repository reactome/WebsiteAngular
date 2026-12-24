// @vitest-environment node
//
// The replay (spec 040 T005) against two stub AnalysisServices on loopback,
// started here, never a real service. Each stub answers the recorded demo
// answers of fixtures/ (compare.spec.ts) under a token of its own, and
// refuses any other token, as the services do.
//
// Seen failing (T005), each by mutating replay.ts from a saved copy:
// - B's follow-up sent with A's token ("each side's follow-ups carry its own token");
// - a run that compared nothing exiting 0 ("exits 2 when the two sides held nothing");
// - a request to a host outside the run allowed ("refuses a case naming a host ...");
// - a body written into the report ("writes no answer body into the report").
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, get, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { humanPass } from '../human-pass.ts';
import { decompressed, type Json, statisticsOf } from './compare.ts';
import { startFixtureServer, type FixtureServer } from './fixture-server.ts';
import { golden, parseHexDouble, readRows } from './golden.ts';
import {
  type CaseReport,
  exitOf,
  hexDouble,
  readCase,
  readRoutes,
  redacted,
  replay,
  type ReplayOptions,
  reportMarkdown,
  rowsOf,
  rowsTsv,
  shapeOf,
} from './replay.ts';

const HERE = import.meta.dirname;
const read = (name: string) => readFileSync(path.join(HERE, 'fixtures', name));
const projectionText = read('demo.projection.json').toString('utf8');
const stored = () => decompressed(read('demo.result.json.gz'));
const csv = read('demo.pathways.csv');
/** The recorded token placeholder, replaced by each stub's own. */
const RECORDED = 'MjAwMDAxMDEwMDAwMDBfMA%3D%3D';
const tokenOfSide = (n: number) =>
  encodeURIComponent(Buffer.from(`20000101000000_${n}`).toString('base64'));
const SECRET = 'replay-test-secret';

interface Pathway {
  stId: string;
  name: string;
  llp: boolean;
  entities: { found: number };
}
interface Projection {
  pathways: Pathway[];
}
const isProjection = (value: unknown): value is Projection =>
  typeof value === 'object' &&
  value !== null &&
  'pathways' in value &&
  Array.isArray(value.pathways);

/** A stub service: its origin, every request it was sent, and how to stop it. */
interface Stub {
  origin: string;
  requests: { method: string; url: string; cookie: string | undefined }[];
  close: () => Promise<void>;
}

interface StubOptions {
  /** Its token's number: 1 for A, 2 for B. */
  side: number;
  /** A change to its token answers. */
  tweak?: (answer: Projection) => void;
  /** Every analysis answered `{}`, with no token. */
  empty?: boolean;
  /** What /AnalysisService/database/version answers. */
  version?: string;
}

/** The body at `url`, fetched as a service's URL operation fetches it. */
function fetchText(url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = get(url, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
      );
    });
    req.setTimeout(2000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function stubService({
  side,
  tweak,
  empty = false,
  version = '99',
}: StubOptions): Promise<Stub> {
  const token = tokenOfSide(side);
  const answer = () => {
    const parsed: unknown = JSON.parse(projectionText.replaceAll(RECORDED, token));
    if (!isProjection(parsed)) throw new Error('no projection');
    tweak?.(parsed);
    return JSON.stringify(parsed);
  };
  const json = (res: ServerResponse, status: number, body: string) =>
    res.writeHead(status, { 'Content-Type': 'application/json;charset=UTF-8' }).end(body);
  const analysis = (res: ServerResponse) => json(res, 200, empty ? '{}' : answer());
  const requests: Stub['requests'] = [];
  const handle = async (req: IncomingMessage, res: ServerResponse, body: string) => {
    const url = req.url ?? '/';
    requests.push({ method: req.method ?? '', url, cookie: req.headers.cookie });
    if (url === '/health')
      return json(res, 200, '{"ok":true,"upstream":"http://upstream.invalid:1","queueLength":4}');
    if (url === '/AnalysisService/database/version')
      return res.writeHead(200, { 'Content-Type': 'text/plain;charset=UTF-8' }).end(version);
    if (req.method === 'POST' && url.startsWith('/AnalysisService/identifiers/url')) {
      const fetched = await fetchText(body.trim()).catch(() => ({ status: 0, body: '' }));
      return fetched.status === 200 ? analysis(res) : json(res, 400, '{"code":400}');
    }
    if (req.method === 'POST' && url.startsWith('/AnalysisService/identifiers/'))
      return analysis(res);
    const match = /^\/AnalysisService\/(token|download|report)\/([^/?]+)(.*)$/.exec(url);
    if (!match) return json(res, 404, '{"code":404}');
    const [, operation, given, rest = ''] = match;
    if (given !== token)
      return json(
        res,
        404,
        `{"code":404,"reason":"Not Found","messages":["token ${given} unknown"]}`
      );
    if (operation === 'token') return analysis(res);
    if (operation === 'report') {
      if (humanPass(req.headers.cookie, SECRET) !== 'valid')
        return res.writeHead(403, { 'Content-Type': 'text/html' }).end('<p>human check</p>');
      return res
        .writeHead(200, { 'Content-Type': 'application/pdf' })
        .end(`%PDF-1.4 ${Date.now()}`);
    }
    if (rest === '/result.json.gz') {
      const text = JSON.stringify(stored()).replaceAll(RECORDED, token);
      return res
        .writeHead(200, { 'Content-Type': 'application/x-gzip;charset=UTF-8' })
        .end(gzipSync(text));
    }
    if (rest.startsWith('/pathways/TOTAL/'))
      return res.writeHead(200, { 'Content-Type': 'text/csv;charset=UTF-8' }).end(csv);
    return json(res, 404, '{"code":404}');
  };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      handle(req, res, Buffer.concat(chunks).toString('utf8')).catch(() =>
        res.writeHead(500).end()
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

let scratch: string;
let stubs: Stub[] = [];
const started = async (options: StubOptions) => {
  const stub = await stubService(options);
  stubs.push(stub);
  return stub;
};

beforeAll(() => {
  scratch = mkdtempSync(path.join(tmpdir(), 'replay-'));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(async () => {
  await Promise.all(stubs.map((s) => s.close()));
  stubs = [];
});

let corpora = 0;
/** A corpus of these cases (family, id and body of each case file), with an input. */
function corpus(cases: Record<string, unknown>[]): string {
  const dir = path.join(scratch, `corpus-${++corpora}`);
  mkdirSync(path.join(dir, 'inputs'), { recursive: true });
  writeFileSync(path.join(dir, 'inputs', 'demo.txt'), 'P35052\nP78333\n');
  for (const kase of cases) {
    const folder = path.join(dir, 'cases', String(kase['family']));
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, `${String(kase['id'])}.json`), JSON.stringify(kase));
  }
  return dir;
}

const JSON_TYPE = 'application/json;charset=UTF-8';
/** The demo submission with a follow-up for each kind of answer. */
const demoCase = (extra: Record<string, unknown> = {}) => ({
  id: 'demo',
  family: 'identifiers',
  submit: { method: 'POST', path: '/AnalysisService/identifiers/projection', bodyFile: 'demo.txt' },
  expect: { status: 200, contentType: JSON_TYPE },
  followUps: [
    { path: '/AnalysisService/token/{token}' },
    { path: '/AnalysisService/token/{token}?pageSize=5&page=1' },
    { path: '/AnalysisService/download/{token}/result.json.gz' },
    { path: '/AnalysisService/download/{token}/pathways/TOTAL/result.csv' },
  ],
  ...extra,
});

/** Golden for the demo case: the stubs' own p-values and FDRs, so that only a mutation differs. */
function demoGolden(): string {
  const rows = new Map([
    ...statisticsOf(stored()),
    ...statisticsOf(JSON.parse(projectionText) as Json),
  ]);
  const lines = [...rows].map(([key, { pValue, fdr }]) => {
    const [stId, resource] = key.split(' ');
    return ['demo', stId, resource, String(pValue), String(fdr)].join('\t');
  });
  const file = path.join(scratch, `golden-${++corpora}.tsv`);
  writeFileSync(file, `${['case\tstId\tresource\tpValue\tfdr', ...lines].join('\n')}\n`);
  return file;
}

async function run(a: Stub, b: Stub, dir: string, more: Partial<ReplayOptions> = {}) {
  return replay({ a: a.origin, b: b.origin, corpus: dir, timeout: 5000, ...more });
}

const verdicts = (cases: CaseReport[]) => cases.map((c) => `${c.id} ${c.verdict}`);

describe('the replay against two stubs', () => {
  it('passes two sides that answer alike, against each other and against golden', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const dir = corpus([demoCase()]);
    const plain = await run(a, b, dir);
    expect(verdicts(plain.report.cases)).toEqual(['demo pass']);
    expect(plain.report.exit).toBe(0);
    const judged = await run(a, b, dir, { golden: demoGolden() });
    expect(judged.report.cases[0]?.differences).toEqual([]);
    expect(judged.report.exit).toBe(0);
    expect(judged.report.floats.some((f) => f.goldenA && f.goldenB)).toBe(true);
    expect(judged.report.run.release).toEqual({ a: '99', b: '99' });
  });

  it("sends each side's follow-ups with its own token", async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const { report } = await run(a, b, corpus([demoCase()]));
    const used = (stub: Stub) =>
      stub.requests
        .map((r) => /^\/AnalysisService\/(?:token|download)\/([^/?]+)/.exec(r.url)?.[1])
        .filter((t) => t !== undefined);
    expect(used(a)).toEqual(Array(4).fill(tokenOfSide(1)));
    expect(used(b)).toEqual(Array(4).fill(tokenOfSide(2)));
    expect(report.exit).toBe(0);
  });

  it('exits 2 when the two sides held nothing, and when there is no case', async () => {
    const [a, b] = [
      await started({ side: 1, empty: true }),
      await started({ side: 2, empty: true }),
    ];
    const { report } = await run(a, b, corpus([demoCase({ followUps: [] })]));
    expect(verdicts(report.cases)).toEqual(['demo nothing compared']);
    expect(report.exit).toBe(2);
    expect((await run(a, b, corpus([]))).report.exit).toBe(2);
  });

  it('exits 1 on a difference, and 2 when another case errs', async () => {
    const [a, b] = [
      await started({ side: 1 }),
      await started({
        side: 2,
        tweak: (answer) => {
          const first = answer.pathways[0];
          if (first) first.entities.found += 1;
        },
      }),
    ];
    const differ = await run(a, b, corpus([demoCase({ followUps: [] })]));
    expect(verdicts(differ.report.cases)).toEqual(['demo differ']);
    expect(differ.report.cases[0]?.differences.map((d) => d.at)).toContain(
      'pathways[R-HSA-3656237].entities.found'
    );
    expect(differ.report.exit).toBe(1);
    const unknown = {
      id: 'no-token',
      family: 'token',
      submit: { path: '/AnalysisService/database/version' },
    };
    const both = await run(
      a,
      b,
      corpus([
        demoCase({ followUps: [] }),
        {
          ...unknown,
          expect: { status: 200 },
          followUps: [{ path: '/AnalysisService/token/{token}' }],
        },
      ])
    );
    expect(verdicts(both.report.cases)).toEqual(['demo differ', 'no-token error']);
    expect(both.report.cases[1]?.error).toBe('the submission gave no token for its follow-ups');
    expect(both.report.exit).toBe(2);
  });

  it('judges each side against what the case expects', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const { report } = await run(
      a,
      b,
      corpus([demoCase({ expect: { status: 201 }, followUps: [] })])
    );
    expect(report.cases[0]?.differences.map((d) => `${d.side} ${d.rule} ${d.at}`)).toEqual([
      'A expect status',
      'B expect status',
    ]);
  });

  it('refuses a case naming a host other than the fixture server, before sending it', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const outside = await started({ side: 3 });
    const fixture: FixtureServer = await startFixtureServer(path.join(HERE, 'fixtures'));
    try {
      const urlCase = (id: string, body: string) => ({
        id,
        family: 'identifiers',
        submit: { method: 'POST', path: '/AnalysisService/identifiers/url', body },
        expect: { status: 200 },
      });
      const dir = corpus([
        urlCase('fixture', '{fixture}/inputs/demo.pathways.csv'),
        urlCase('outside', `${outside.origin}/inputs/x`),
        {
          ...urlCase('address', ''),
          submit: { path: `${outside.origin}/AnalysisService/database/version` },
        },
        {
          ...urlCase('header', ''),
          submit: {
            path: '/AnalysisService/database/version',
            headers: { referer: `${outside.origin}/` },
          },
        },
      ]);
      const { report } = await run(a, b, dir, { fixture: fixture.origin });
      expect(verdicts(report.cases)).toEqual([
        'address error',
        'fixture pass',
        'header error',
        'outside error',
      ]);
      expect(report.cases.find((c) => c.id === 'outside')?.error).toBe(
        'the case names a host other than the fixture server'
      );
      expect(outside.requests).toEqual([]);
      // {fixture} with no --fixture: refused, not sent with the placeholder.
      const without = await run(a, b, dir, { only: ['fixture'] });
      expect(without.report.cases[0]?.error).toBe(
        'the case names {fixture}, and no --fixture was given'
      );
    } finally {
      await fixture.close();
    }
  });

  it('writes no answer body into the report: a string from an answer as its digest', async () => {
    const MARKER = 'MARKER-from-the-body-7f3a';
    const [a, b] = [
      await started({ side: 1 }),
      await started({
        side: 2,
        tweak: (answer) => {
          const first = answer.pathways[0];
          if (first) first.name = `${MARKER} name`;
        },
        version: `99 ${MARKER}`,
      }),
    ];
    const versionCase = {
      id: 'version',
      family: 'database',
      submit: { path: '/AnalysisService/database/version' },
      expect: { status: 200 },
    };
    const { report } = await run(a, b, corpus([demoCase(), versionCase]), { routes: routesFile() });
    expect(report.exit).toBe(1);
    const name = report.cases[0]?.differences.find((d) => d.at === 'pathways[R-HSA-3656237].name');
    expect(name?.b).toMatch(/^sha256:[0-9a-f]{12} \(\d+ chars\)$/);
    expect(report.cases[1]?.differences.map((d) => `${d.rule} ${d.at}`)).toEqual(['body text']);
    const text = `${JSON.stringify(report)}\n${reportMarkdown(report)}`;
    expect(text).not.toContain('MARKER-from-the-body');
    // Nor a host from either side's /health.
    expect(text).not.toContain('upstream.invalid');
    expect(report.run.health.a).toEqual({ status: 200, fields: { ok: true, queueLength: 4 } });
  });

  it('signs a report request with the candidate test secret, and errs without one', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const dir = corpus([
      demoCase({
        id: 'report',
        family: 'report',
        followUps: [
          {
            path: '/AnalysisService/report/{token}/Homo_sapiens/report.pdf',
            expect: { status: 200, contentType: 'application/pdf' },
          },
        ],
      }),
    ]);
    const signed = await run(a, b, dir, { humanSecret: SECRET });
    expect(verdicts(signed.report.cases)).toEqual(['report pass']);
    expect(a.requests.find((r) => r.url.includes('/report/'))?.cookie).toMatch(
      /^ra_human=replay\.\d+\./
    );
    const unsigned = await run(a, b, dir);
    expect(unsigned.report.cases[0]?.error).toBe('a report request needs REPLAY_HUMAN_SECRET');
    const wrong = await run(a, b, dir, { humanSecret: 'another' });
    expect(wrong.report.cases[0]?.differences.map((d) => `${d.side} ${d.rule}`)).toContain(
      'A expect'
    );
  });
});

/** Routes for the demo pathways, each with one route flagged as the recorded answer flags it. */
function routesFile(flip?: string): string {
  const parsed: unknown = JSON.parse(projectionText);
  if (!isProjection(parsed)) throw new Error('no projection');
  const lines = parsed.pathways.map(
    (p) => `${p.stId}\tR-HSA-1;${p.stId}\t${String(p.stId === flip ? !p.llp : p.llp)}`
  );
  const file = path.join(scratch, `routes-${++corpora}.tsv`);
  writeFileSync(file, `${['stId\troute\tllp', ...lines].join('\n')}\n`);
  return file;
}

describe('llp', () => {
  it('is reported as not judged without the routes file, never passed in silence', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const { report } = await run(a, b, corpus([demoCase({ followUps: [] })]));
    expect(report.llp).toEqual({ judged: false, differences: [] });
    expect(reportMarkdown(report)).toContain(
      '- llp: NOT JUDGED (not judged: no --routes file (T007 dump))'
    );
  });

  it('is judged against the routes, as information', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const dir = corpus([demoCase({ followUps: [] })]);
    expect((await run(a, b, dir, { routes: routesFile() })).report.llp).toEqual({
      judged: true,
      differences: [],
    });
    const flipped = await run(a, b, dir, { routes: routesFile('R-HSA-3656237') });
    expect(flipped.report.llp.differences.map((d) => `${d.side} ${d.at}`)).toEqual([
      'A pathways[R-HSA-3656237].llp',
      'B pathways[R-HSA-3656237].llp',
    ]);
    expect(flipped.report.exit).toBe(0);
  });

  it('reads "llp if any route is" from several routes, and refuses a flag that is not true or false', () => {
    const routes = readRoutes('stId\troute\tllp\nR-HSA-1\ta\tfalse\nR-HSA-1\tb\ttrue\n');
    expect(routes.get('R-HSA-1')).toEqual([false, true]);
    expect(() => readRoutes('stId\troute\tllp\nR-HSA-1\ta\tyes\n')).toThrow(
      /llp must be true or false/
    );
  });
});

describe('shapeOf', () => {
  it('never marks a full follow-up as a subset', () => {
    for (const full of [
      '/AnalysisService/token/{token}',
      '/AnalysisService/token/{token}?sortBy=ENTITIES_PVALUE&order=ASC',
      '/AnalysisService/token/{token}?resource=TOTAL',
      '/AnalysisService/identifiers/projection?interactors=false',
      '/AnalysisService/download/{token}/pathways/TOTAL/result.csv',
      '/AnalysisService/download/{token}/result.json.gz',
    ])
      expect(shapeOf(full)).toEqual({});
  });

  it('marks a page, one resource, a size bound, diseases left out and a filter operation as a subset', () => {
    for (const part of [
      '/AnalysisService/token/{token}?pageSize=20&page=1',
      '/AnalysisService/token/{token}?page=2',
      '/AnalysisService/token/{token}?resource=UNIPROT',
      '/AnalysisService/token/{token}?min=5&max=500',
      '/AnalysisService/token/{token}?includeDisease=false',
      '/AnalysisService/token/{token}/filter/species/48887',
      '/AnalysisService/download/{token}/pathways/UNIPROT/result.csv',
    ])
      expect(shapeOf(part)).toEqual({ subset: true });
  });

  it('reads a pValue filter and importableOnly, and refuses a pValue that is not one', () => {
    expect(shapeOf('/AnalysisService/token/{token}?pValue=0.05')).toEqual({ pValue: 0.05 });
    expect(shapeOf('/AnalysisService/token/{token}?importableOnly=TRUE')).toEqual({
      importableOnly: true,
    });
    expect(() => shapeOf('/AnalysisService/token/{token}?pValue=x')).toThrow(/not a p-value/);
  });
});

describe('rows.tsv', () => {
  it('writes doubles as Java toHexString does, as golden.ts reads them back exactly', () => {
    for (const x of [
      0,
      1,
      0.5,
      0.0009718172983479105,
      Number.MIN_VALUE,
      2.2250738585072014e-308,
      1 / 3,
    ]) {
      const { num, shift } = parseHexDouble(hexDouble(x));
      // Times a power of two, exact while representable (2 ** 1074 itself is not).
      expect(Number(num) * 2 ** -shift).toBe(x);
    }
    expect(hexDouble(1)).toBe('0x1.0p0');
    expect(hexDouble(0.5)).toBe('0x1.0p-1');
    expect(hexDouble(Number.MIN_VALUE)).toBe('0x0.0000000000001p-1022');
    expect(() => hexDouble(Number.NaN)).toThrow();
  });

  it('derives n as distinct main identifiers plus the not-found count', () => {
    const answer = {
      summary: { interactors: false },
      notFound: [{ id: 'X1' }, { id: 'X2' }],
      pathways: [
        {
          stId: 'R-HSA-1',
          data: {
            entities: [
              { id: 'a', mapsTo: [{ resource: 'UNIPROT', id: 'P1' }] },
              { id: 'b', mapsTo: [{ resource: 'UNIPROT', id: 'P1' }] },
            ],
            statistics: [
              {
                resource: 'TOTAL',
                entitiesFound: 2,
                entitiesAndInteractorsFound: 3,
                entitiesRatio: 0.25,
              },
              {
                resource: 'UNIPROT',
                entitiesFound: 2,
                entitiesAndInteractorsFound: 3,
                entitiesRatio: 0.5,
              },
            ],
          },
        },
        {
          stId: 'R-HSA-2',
          data: {
            entities: [{ id: 'c', mapsTo: [{ resource: 'CHEBI', id: '15422' }] }],
            statistics: [],
          },
        },
      ],
    };
    expect(rowsOf('c', answer)).toEqual([
      ['c', 'R-HSA-1', 'TOTAL', '4', '0x1.0p-2', '2'],
      ['c', 'R-HSA-1', 'UNIPROT', '3', '0x1.0p-1', '2'],
    ]);
    expect(rowsOf('c', { ...answer, summary: { interactors: true } }).map((r) => r[5])).toEqual([
      '3',
      '3',
    ]);
    expect(() => rowsOf('c', { pathways: [] })).toThrow(/notFound/);
  });

  it('is what golden.ts --from reads: written by a run, read back and built into golden', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const { rows } = await run(a, b, corpus([demoCase()]));
    expect(rows.length).toBeGreaterThan(51);
    const text = rowsTsv(rows);
    const back = readRows(text);
    expect(back).toHaveLength(rows.length);
    expect(golden(back).every((row) => Number(row.pValue) >= 0)).toBe(true);
    const file = path.join(scratch, 'rows.tsv');
    writeFileSync(file, text);
    const cli = spawnSync(
      process.execPath,
      [path.join(HERE, 'golden.ts'), '--from', file, '--out', path.join(scratch, 'golden-out.tsv')],
      { encoding: 'utf8' }
    );
    expect(cli.stderr).toBe('');
    expect(cli.status).toBe(0);
  });
});

describe('the report', () => {
  it('hides every token with --redact, encoded once or not at all', () => {
    const token = tokenOfSide(1);
    const text = `a ${token} b ${decodeURIComponent(token)} c`;
    expect(redacted(text, [token])).toBe('a <token> b <token> c');
  });

  it('exits as parity.ts: error over difference over nothing compared over pass', () => {
    const entry = (verdict: CaseReport['verdict']): CaseReport => ({
      id: verdict,
      family: 'token',
      verdict,
      compared: 0,
      differences: [],
      information: [],
    });
    expect(exitOf([entry('pass'), entry('differ'), entry('error')])).toBe(2);
    expect(exitOf([entry('pass'), entry('differ'), entry('nothing compared')])).toBe(1);
    expect(exitOf([entry('pass'), entry('nothing compared')])).toBe(2);
    expect(exitOf([entry('pass')])).toBe(0);
    expect(exitOf([])).toBe(2);
  });

  it('refuses a case file out of its place or without what it needs', () => {
    const good = JSON.stringify(demoCase());
    expect(readCase(good, 'identifiers', 'demo').followUps).toHaveLength(4);
    expect(() => readCase(good, 'token', 'demo')).toThrow(/its file's and folder's/);
    expect(() =>
      readCase(JSON.stringify({ ...demoCase(), expect: undefined }), 'identifiers', 'demo')
    ).toThrow(/no expect/);
    expect(() => readCase('{', 'identifiers', 'demo')).toThrow(/not JSON/);
  });
});

describe('the command line', () => {
  const cli = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [path.join(HERE, 'replay.ts'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, ...env },
    });

  it('writes report.md, report.json and rows.tsv into --out, with tokens redacted', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const out = path.join(scratch, 'out');
    const dir = corpus([demoCase()]);
    // spawnSync would block the stubs' own event loop: a child that is awaited.
    const status = await new Promise<number | null>((resolve) => {
      const child = spawn(
        process.execPath,
        [
          path.join(HERE, 'replay.ts'),
          '--a',
          a.origin,
          '--b',
          b.origin,
          '--corpus',
          dir,
          '--out',
          out,
          '--redact',
        ],
        { stdio: 'ignore' }
      );
      child.on('exit', resolve);
    });
    expect(status).toBe(0);
    const report = readFileSync(path.join(out, 'report.md'), 'utf8');
    expect(report).toContain('- Exit: 0');
    expect(JSON.parse(readFileSync(path.join(out, 'report.json'), 'utf8'))).toMatchObject({
      exit: 0,
    });
    expect(readRows(readFileSync(path.join(out, 'rows.tsv'), 'utf8')).length).toBeGreaterThan(51);
    for (const file of ['report.md', 'report.json'])
      expect(readFileSync(path.join(out, file), 'utf8')).not.toMatch(/MjAwMDAxMDEwMDAwMDBf/);
  });

  it('exits 3 on misuse: a flag twice, an unknown one, no value, a loose tolerance, an unknown family', () => {
    const base = ['--a', 'http://127.0.0.1:9', '--b', 'http://127.0.0.1:9'];
    for (const args of [
      [...base, '--a', 'http://127.0.0.1:9'],
      [...base, '--nope'],
      [...base, '--golden'],
      [...base, '--tolerance', '1e-9'],
      [...base, '--family', 'nope'],
      ['--a', 'ftp://x', '--b', 'http://127.0.0.1:9'],
      ['--a', 'http://127.0.0.1:9'],
    ])
      expect(cli(args).status).toBe(3);
  });

  it('takes --only and --family more than once, and exits 2 on a case the corpus lacks', () => {
    const dir = corpus([]);
    const result = cli([
      '--a',
      'http://127.0.0.1:9',
      '--b',
      'http://127.0.0.1:9',
      '--corpus',
      dir,
      '--only',
      'x',
      '--only',
      'y',
      '--family',
      'token',
      '--family',
      'download',
    ]);
    expect(result.stderr).toContain('no case x, y in the corpus');
    expect(result.status).toBe(2);
  });
});
