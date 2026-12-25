// @vitest-environment node
//
// The replay (spec 040 T005) against two stub AnalysisServices on loopback,
// started here, never a real service. Each stub answers the recorded demo
// answers of fixtures/ (compare.spec.ts) under a token of its own, refuses
// any other token, as the services do, and honours pageSize, page and
// resource.
//
// Seen failing, each by mutating replay.ts from a saved copy (T005, and the
// review of #1524):
// - B's follow-up sent with A's token ("sends each side's follow-ups with its own token");
// - a run that compared nothing exiting 0 ("exits 2 when the two sides held nothing");
// - a request to a host outside the run allowed ("refuses a case naming a host ...",
//   "namesOtherHost");
// - a body written into the report ("writes no answer text into the report");
// - each shape applied wrongly ("judges each follow-up for its own shape");
// - the timeout a no-op ("gives up on a side that does not finish answering");
// - one side's failed submission an error ("judges a submission one side fails").
// Seen failing (the second review of 24 Dec 2026), each the same way: a report
// submission sent unsigned; an importableOnly answer judged against golden; rows
// read from an importable-only result.json downloaded last; --golden without
// --routes let through, on the command line and in replay(); a repeated
// submission's new token passed; an imported case judged against golden; a
// resource's n not taken from TOTAL's rows, and the two downloads' disagreement
// not refused. And after #1528's review: golden "imported" taken on any case; a
// malformed golden accepted when no case asked it; a run golden judged nothing
// in exiting 0; a repeat missed for its header names' case or order; a resource
// TOTAL's download holds none of beside its own download; a folder as bodyFile.
// T005b (the faults T005a's runs found), each seen failing on #1529's replay.ts:
// a resource's own found mapping download, read by Java's header (no Resource
// column), an error; a case run with interactors ending the run with rows.tsv
// refused (k above n), seen so on a mutant writing its rows; the expect values
// judged with --expect information.
// T005b (the faults T005a's runs found), each seen failing on #1529's replay.ts:
// a resource's own found mapping download, read by Java's header (no Resource
// column), an error; a case run with interactors ending the run with rows.tsv
// refused (k above n), seen so on a mutant writing its rows; the expect values
// judged with --expect information.
// T008: --except, seen failing before it existed: the cases it names still sent
// (three verdicts for one), and the command line refusing the flag (usage);
// then a case of a family the run does not pick refused ("no case out").
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, get, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { humanPass } from '../human-pass.ts';
import { decompressed, isObject, type Json, relative, statisticsOf } from './compare.ts';
import { startFixtureServer, type FixtureServer } from './fixture-server.ts';
import { golden, goldenTsv, parseHexDouble, readRows, scientific, upperTail } from './golden.ts';
import {
  type CaseReport,
  type Report,
  type CaseRequest,
  exitOf,
  hexDouble,
  interactorIdentifiers,
  mainIdentifiers,
  headerNamesOtherHost,
  namesOtherHost,
  readCase,
  readRoutes,
  recentToken,
  redacted,
  repeats,
  replay,
  type Replay,
  type ReplayOptions,
  readDump,
  Usage,
  reportMarkdown,
  rowsOf,
  rowsTsv,
  safeText,
  shapeOf,
  vetted,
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
const MARKER = 'MARKER-from-the-body-7f3a';
/** Answer text in lower and mixed case, which no case rule may let through. */
const QUIET = 'quiet-marker-from-the-body';
const MIXED = 'Mixed-Marker-from-the-body';

interface Pathway {
  stId: string;
  name: string;
  llp: Json;
  entities: { [key: string]: Json };
  [key: string]: Json;
}
interface Projection {
  summary: { [key: string]: Json };
  pathways: Pathway[];
}
const isProjection = (value: unknown): value is Projection =>
  typeof value === 'object' &&
  value !== null &&
  'pathways' in value &&
  Array.isArray(value.pathways);

/** The demo's stored result, as JSON objects. */
interface StoredPathway {
  stId: string;
  data: { entities: { mapsTo: { resource: string; id: string }[] }[]; statistics: Json[] };
}
const storedPathways = (): StoredPathway[] => {
  const value = stored();
  const pathways = isObject(value) ? value['pathways'] : undefined;
  if (!Array.isArray(pathways)) throw new Error('no stored pathways');
  return pathways as unknown as StoredPathway[];
};

/**
 * A found mapping download for `resource` made from the stored result's
 * entities, with Java's header (DownloadHelper.getIdentifiersFoundMappingCVS):
 * TOTAL's names each row's resource, a resource's own has no such column.
 */
function mappingOf(resource: string): string {
  const total = resource === 'TOTAL';
  const rows = new Set<string>();
  for (const { data } of storedPathways())
    for (const entity of data.entities)
      for (const main of entity.mapsTo)
        if (total || main.resource === resource)
          rows.add(`${main.id},${main.id}${total ? `,${main.resource}` : ''}`);
  const head = `Submitted identifier,Found identifier${total ? ',Resource' : ''}`;
  return [head, ...rows].join('\n') + '\n';
}

/** A stub service: its origin, every request it was sent, and how to stop it. */
interface Stub {
  origin: string;
  requests: { method: string; url: string; cookie: string | undefined }[];
  close: () => Promise<void>;
}

/** A status alone, or with a body. */
interface Bare {
  status: number;
  body?: string;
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
  /** The submission's status: other than 200, an error envelope with no token. */
  submitStatus?: number;
  /** The found mapping download for a resource, in place of mappingOf's. */
  mapping?: (resource: string) => string;
  /** A change to the stored result (`result.json.gz`). */
  storedTweak?: (value: { [key: string]: Json }) => void;
  /** A change to the importable-only stored result (`result.json.gz?importableOnly=true`) alone. */
  importableTweak?: (value: { [key: string]: Json }) => void;
  /** Each submission given a new token, never the first one back. */
  freshTokens?: boolean;
  /** What /AnalysisService/bare answers: a status, with no body unless one is given. */
  bare?: Bare;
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
  submitStatus = 200,
  mapping,
  storedTweak,
  importableTweak,
  freshTokens = false,
  bare,
}: StubOptions): Promise<Stub> {
  let token = tokenOfSide(side);
  const held = new Set([token]);
  /** The token's answer, paged and for one resource as asked. */
  const answer = (query: URLSearchParams) => {
    const parsed: unknown = JSON.parse(projectionText.replaceAll(RECORDED, token));
    if (!isProjection(parsed)) throw new Error('no projection');
    tweak?.(parsed);
    const resource = query.get('resource');
    if (resource && resource !== 'TOTAL') {
      const statistics = new Map(
        storedPathways().map((p) => [
          p.stId,
          p.data.statistics.find((row) => isObject(row) && row['resource'] === resource),
        ])
      );
      parsed.pathways = parsed.pathways.flatMap((pathway) => {
        const row = statistics.get(pathway.stId);
        if (!isObject(row)) return [];
        const { entitiesCount, entitiesFound, entitiesRatio, entitiesPValue, entitiesFDR } = row;
        pathway.entities = {
          resource,
          total: entitiesCount ?? null,
          found: entitiesFound ?? null,
          ratio: entitiesRatio ?? null,
          pValue: entitiesPValue ?? null,
          fdr: entitiesFDR ?? null,
          exp: [],
        };
        return [pathway];
      });
    }
    const size = query.get('pageSize');
    if (size !== null) {
      const page = Number(query.get('page') ?? '1');
      parsed.pathways = parsed.pathways.slice((page - 1) * Number(size), page * Number(size));
    }
    return JSON.stringify(parsed);
  };
  const json = (res: ServerResponse, status: number, body: string) =>
    res.writeHead(status, { 'Content-Type': 'application/json;charset=UTF-8' }).end(body);
  const analysis = (res: ServerResponse, query = new URLSearchParams()) =>
    json(res, 200, empty ? '{}' : answer(query));
  const requests: Stub['requests'] = [];
  const handle = async (req: IncomingMessage, res: ServerResponse, body: string) => {
    const url = req.url ?? '/';
    const { pathname, searchParams } = new URL(url, 'http://stub.invalid');
    requests.push({ method: req.method ?? '', url, cookie: req.headers.cookie });
    if (url === '/health')
      return json(res, 200, '{"ok":true,"upstream":"http://upstream.invalid:1","queueLength":4}');
    if (url === '/AnalysisService/database/version')
      return res.writeHead(200, { 'Content-Type': 'text/plain;charset=UTF-8' }).end(version);
    // A status alone, as Spring answers a 406, or with the body given.
    if (url === '/AnalysisService/bare' && bare)
      return bare.body === undefined
        ? res.writeHead(bare.status).end()
        : res.writeHead(bare.status, { 'Content-Type': 'application/json' }).end(bare.body);
    if (url === '/AnalysisService/hang') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.write('{');
      return; // the rest never comes
    }
    if (req.method === 'POST' && url.startsWith('/AnalysisService/identifiers/url')) {
      const fetched = await fetchText(body.trim()).catch(() => ({ status: 0, body: '' }));
      return fetched.status === 200 ? analysis(res) : json(res, 400, '{"code":400}');
    }
    if (req.method === 'POST' && /^\/AnalysisService\/(?:identifiers|import)\//.test(url)) {
      if (freshTokens) held.add((token = tokenOfSide(side + 10 * held.size)));
      if (submitStatus !== 200)
        return json(res, submitStatus, `{"code":${submitStatus},"reason":"failed"}`);
      // An import is answered as Java's ImporterController answers it: the summary alone.
      if (url.startsWith('/AnalysisService/import/'))
        return json(
          res,
          200,
          JSON.stringify({ token, projection: true, type: 'OVERREPRESENTATION' })
        );
      return analysis(res, searchParams);
    }
    // The gateways check a report request's human pass before anything else.
    if (
      pathname.startsWith('/AnalysisService/report/') &&
      humanPass(req.headers.cookie, SECRET) !== 'valid'
    )
      return res.writeHead(403, { 'Content-Type': 'text/html' }).end('<p>human check</p>');
    const match = /^\/AnalysisService\/(token|download|report)\/([^/?]+)(.*)$/.exec(pathname);
    if (!match) return json(res, 404, '{"code":404}');
    const [, operation, given = '', rest = ''] = match;
    if (!held.has(given))
      return json(
        res,
        404,
        `{"code":404,"reason":"Not Found","messages":["token ${given} unknown"]}`
      );
    if (operation === 'token') return analysis(res, searchParams);
    if (operation === 'report')
      return res
        .writeHead(200, { 'Content-Type': 'application/pdf' })
        .end(`%PDF-1.4 ${Date.now()}`);
    if (rest === '/result.json.gz') {
      const value = stored();
      if (isObject(value)) storedTweak?.(value);
      if (isObject(value) && searchParams.get('importableOnly') === 'true')
        importableTweak?.(value);
      const text = JSON.stringify(value).replaceAll(RECORDED, token);
      return res
        .writeHead(200, { 'Content-Type': 'application/x-gzip;charset=UTF-8' })
        .end(gzipSync(text));
    }
    const found = /^\/entities\/found\/([^/]+)\//.exec(rest)?.[1];
    if (found)
      return res
        .writeHead(200, { 'Content-Type': 'text/csv;charset=UTF-8' })
        .end((mapping ?? mappingOf)(found));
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
const FULL = '/AnalysisService/token/{token}';
const PAGE = '/AnalysisService/token/{token}?pageSize=5&page=1';
/** The demo submission with a follow-up for each kind of answer. */
const demoCase = (extra: Record<string, unknown> = {}) => ({
  id: 'demo',
  family: 'identifiers',
  submit: { method: 'POST', path: '/AnalysisService/identifiers/projection', bodyFile: 'demo.txt' },
  expect: { status: 200, contentType: JSON_TYPE },
  followUps: [
    { path: FULL },
    { path: PAGE },
    { path: '/AnalysisService/token/{token}?resource=UNIPROT' },
    { path: '/AnalysisService/download/{token}/result.json.gz' },
    { path: '/AnalysisService/download/{token}/pathways/TOTAL/result.csv' },
    { path: '/AnalysisService/download/{token}/entities/found/TOTAL/mapping.csv' },
    { path: '/AnalysisService/download/{token}/entities/found/UNIPROT/mapping.csv' },
  ],
  ...extra,
});

/**
 * Golden for the demo case: the stubs' own p-values and FDRs, so that only a
 * mutation differs. With `importable`, TOTAL's rows again as TOTAL-importable,
 * each p-value through it: the stubs answer an importable-only token read as a
 * full one.
 */
function demoGolden(importable?: (pValue: number) => number): string {
  const rows = new Map([
    ...statisticsOf(stored()),
    ...statisticsOf(JSON.parse(projectionText) as Json),
  ]);
  const lines = [...rows].flatMap(([key, { pValue, fdr }]) => {
    const [stId, resource] = key.split(' ');
    const line = (as = resource, p = pValue) =>
      ['demo', stId, as, String(p), String(fdr)].join('\t');
    return importable && resource === 'TOTAL'
      ? [line(), line('TOTAL-importable', importable(pValue))]
      : [line()];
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
    const judged = await run(a, b, dir, { golden: demoGolden(), routes: routesFile() });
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
    expect(used(a)).toEqual(Array(7).fill(tokenOfSide(1)));
    expect(used(b)).toEqual(Array(7).fill(tokenOfSide(2)));
    expect(report.exit).toBe(0);
  });

  it('exits 2 when the two sides held nothing, and when there is no case', async () => {
    const [a, b] = [
      await started({ side: 1, empty: true }),
      await started({ side: 2, empty: true }),
    ];
    const { report } = await run(a, b, corpus([demoCase({ followUps: [] })]));
    expect(verdicts(report.cases)).toEqual(['demo nothing compared']);
    // No float lines for answers with no statistics.
    expect(report.cases[0]?.information).toEqual(['strict order: identical']);
    expect(reportMarkdown(report)).toContain('nothing compared (status only), 0 compared');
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
          if (first && typeof first.entities['found'] === 'number') first.entities['found'] += 1;
        },
      }),
    ];
    const differ = await run(a, b, corpus([demoCase({ followUps: [] })]));
    expect(verdicts(differ.report.cases)).toEqual(['demo differ']);
    expect(differ.report.cases[0]?.differences.map((d) => d.at)).toContain(
      'pathways[R-HSA-3656237].entities.found'
    );
    expect(differ.report.exit).toBe(1);
    const hang = {
      id: 'hang',
      family: 'token',
      submit: { path: '/AnalysisService/hang' },
      expect: { status: 200 },
    };
    const both = await run(a, b, corpus([demoCase({ followUps: [] }), hang]), { timeout: 300 });
    expect(verdicts(both.report.cases)).toEqual(['demo differ', 'hang error']);
    expect(both.report.exit).toBe(2);
  });

  it('gives up on a side that does not finish answering, at --timeout', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const hang = {
      id: 'hang',
      family: 'token',
      submit: { path: '/AnalysisService/hang' },
      expect: { status: 200 },
    };
    const began = Date.now();
    const { report } = await run(a, b, corpus([hang]), { timeout: 300 });
    expect(report.cases[0]?.error).toBe('timeout');
    expect(Date.now() - began).toBeLessThan(2500);
  }, 4000);

  it('judges a submission one side fails: a difference, its follow-ups not sent there', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2, submitStatus: 500 })];
    const { report } = await run(a, b, corpus([demoCase()]));
    expect(verdicts(report.cases)).toEqual(['demo differ']);
    const differences = report.cases[0]?.differences ?? [];
    expect(differences.filter((d) => d.rule === 'status')).toHaveLength(1);
    expect(differences.filter((d) => d.side === 'B' && d.rule === 'expect').length).toBeGreaterThan(
      0
    );
    expect(
      differences.filter((d) => d.rule === 'follow-up').map((d) => `${d.side} ${String(d.a)}`)
    ).toEqual(Array(7).fill('B not sent: no token'));
    expect(a.requests.filter((r) => r.url.includes(tokenOfSide(1)))).toHaveLength(7);
    expect(report.exit).toBe(1);
  });

  it('judges each side against what the case expects', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const { report } = await run(
      a,
      b,
      corpus([demoCase({ expect: { status: 201, error: true }, followUps: [] })])
    );
    expect(report.cases[0]?.differences.map((d) => `${d.side} ${d.rule} ${d.at}`)).toEqual([
      'A expect status',
      'A expect error',
      'B expect status',
      'B expect error',
    ]);
  });

  it("with --expect information, reports the corpus's expect values and still judges the sides (T005b)", async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const dir = corpus([demoCase({ expect: { status: 201, error: true }, followUps: [] })]);
    const { report } = await run(a, b, dir, { expect: 'information' });
    expect(report.cases.map((c) => `${c.verdict} ${c.differences.length}`)).toEqual(['pass 0']);
    expect(report.expect.judged).toBe('information');
    expect(report.expect.differences.map((d) => `${d.side} ${d.rule} ${d.at}`)).toEqual([
      'A expect status',
      'A expect error',
      'B expect status',
      'B expect error',
    ]);
    expect(reportMarkdown(report)).toContain(
      "- Expect: information (--expect information), 4 against the corpus's expect values"
    );
    expect(report.exit).toBe(0);
    // The sides are still compared: a difference between them exits 1.
    const c = await started({ side: 3, submitStatus: 500 });
    const differ = await run(a, c, dir, { expect: 'information' });
    expect(differ.report.cases[0]?.differences.map((d) => d.rule)).toContain('status');
    expect(differ.report.exit).toBe(1);
    // A gated run judges the expect values: --expect information with --golden is refused.
    await expect(
      run(a, b, dir, { expect: 'information', golden: demoGolden(), routes: routesFile() })
    ).rejects.toThrow('--expect information is for two unfixed Javas, never a run with --golden');
  });

  it('with --expect information, sends no case marked fixedOnly, listing each by name; with the gate, runs it (T005b)', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const fixedOnly = {
      id: 'needs-the-fix',
      family: 'identifiers',
      fixedOnly: true,
      submit: {
        method: 'POST',
        path: '/AnalysisService/identifiers/projection',
        bodyFile: 'demo.txt',
      },
      expect: { status: 504, error: true },
    };
    const dir = corpus([demoCase({ followUps: [] }), fixedOnly]);
    const sent = () => a.requests.filter((r) => r.method === 'POST').length;
    const informed = await run(a, b, dir, { expect: 'information' });
    expect(sent()).toBe(1);
    expect(informed.report.cases.map((c) => `${c.id} ${c.verdict}`)).toEqual(['demo pass']);
    expect(informed.report.fixedOnly).toEqual(['needs-the-fix']);
    expect(reportMarkdown(informed.report)).toContain(
      "## Not sent: the fixed Java's rules only (--expect information)\n\n- needs-the-fix"
    );
    expect(informed.report.exit).toBe(0);
    // Nothing but such cases: nothing compared.
    const alone = await run(a, b, corpus([fixedOnly]), { expect: 'information' });
    expect(alone.report.exit).toBe(2);
    // The gate runs it, and judges its expect.
    const gated = await run(a, b, dir);
    expect(gated.report.cases.map((c) => `${c.id} ${c.verdict}`)).toEqual([
      'demo pass',
      'needs-the-fix differ',
    ]);
    expect(gated.report.fixedOnly).toEqual([]);
  });

  it('compares an answer with no body by its status and content type: compared when both agree (T005b)', async () => {
    // Spring's 406 has no body: the answer is its status (database-not-acceptable).
    const bareCase = corpus([
      {
        id: 'bare',
        family: 'database',
        submit: { path: '/AnalysisService/bare' },
        expect: { status: 406, error: true },
      },
    ]);
    const pair = async (left: Bare, right: Bare) => {
      const [a, b] = [
        await started({ side: 1, bare: left }),
        await started({ side: 2, bare: right }),
      ];
      return (await run(a, b, bareCase)).report;
    };
    const same = await pair({ status: 406 }, { status: 406 });
    expect(same.cases.map((c) => `${c.verdict} ${c.compared}`)).toEqual(['pass 1']);
    expect(same.exit).toBe(0);
    // Another status, or a body on one side: a difference, never a pass or nothing compared.
    const status = await pair({ status: 406 }, { status: 404 });
    expect(status.cases[0]?.differences.map((d) => d.rule)).toContain('status');
    expect(status.exit).toBe(1);
    const body = await pair({ status: 406 }, { status: 406, body: '{"code":406}' });
    expect(body.cases[0]?.differences.map((d) => `${d.rule} ${d.at}`)).toEqual([
      'content type content-type',
      'body length',
    ]);
    expect(body.exit).toBe(1);
    // A body on both sides is judged by its body, as before.
    const bodies = await pair(
      { status: 500, body: '{"code":1}' },
      { status: 500, body: '{"code":2}' }
    );
    const judged = bodies.cases[0]?.differences.filter((d) => d.rule !== 'expect');
    expect(judged?.map((d) => `${d.rule} ${d.at}`)).toEqual(['exact code']);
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
        urlCase('at', `{fixture};@${outside.origin.slice('http://'.length)}/x`),
        urlCase('encoded', encodeURIComponent(`${outside.origin}/x`)),
        urlCase('tab', `http\t://${outside.origin.slice('http://'.length)}/x`),
        {
          ...urlCase('host', ''),
          submit: {
            path: '/AnalysisService/database/version',
            headers: { host: outside.origin.slice('http://'.length) },
          },
        },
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
        // The host check covers every request of a case before any is sent.
        {
          ...demoCase({ id: 'late' }),
          followUps: [{ path: FULL }, { path: FULL, headers: { referer: `${outside.origin}/` } }],
        },
      ]);
      const { report } = await run(a, b, dir, { fixture: fixture.origin });
      expect(verdicts(report.cases)).toEqual([
        'address error',
        'at error',
        'encoded error',
        'fixture pass',
        'header error',
        'host error',
        'late error',
        'outside error',
        'tab error',
      ]);
      expect(report.cases.find((c) => c.id === 'outside')?.error).toBe(
        'the case names a host other than the fixture server'
      );
      expect(outside.requests).toEqual([]);
      // Only the fixture case's submission was sent: nothing of `late`.
      expect(a.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
      // {fixture} with no --fixture: refused, not sent with the placeholder.
      const without = await run(a, b, dir, { only: ['fixture'] });
      expect(without.report.cases[0]?.error).toBe(
        'the case names {fixture}, and no --fixture was given'
      );
    } finally {
      await fixture.close();
    }
  });

  it('writes no answer text into the report: values, keys, llp, tokens and messages digested', async () => {
    const [a, b] = [
      await started({ side: 1 }),
      await started({
        side: 2,
        tweak: (answer) => {
          const first = answer.pathways[0];
          if (first) {
            first.name = `${MARKER} name`;
            first[`${MARKER} key`] = 1;
            first.llp = MARKER;
          }
          answer.summary['token'] = MARKER;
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
    const { report } = await run(a, b, corpus([demoCase({ followUps: [] }), versionCase]), {
      routes: routesFile(),
    });
    expect(report.exit).toBe(1);
    const name = report.cases[0]?.differences.find((d) => d.at === 'pathways[R-HSA-3656237].name');
    expect(name?.b).toMatch(/^sha256:[0-9a-f]{12} \(\d+ chars\)$/);
    expect(report.cases[0]?.differences.map((d) => d.rule)).toEqual(
      expect.arrayContaining(['exact', 'token', 'llp'])
    );
    expect(report.cases[1]?.differences.map((d) => `${d.rule} ${d.at}`)).toEqual(['body text']);
    const text = `${JSON.stringify(report)}\n${reportMarkdown(report)}`;
    expect(text).not.toContain('MARKER');
    // Nor a host from either side's /health.
    expect(text).not.toContain('upstream.invalid');
    expect(report.run.health.a).toEqual({ status: 200, fields: { ok: true, queueLength: 4 } });
    // An error a rule raises names a pathway the answer gave: digested too.
    const c = await started({
      side: 4,
      tweak: (answer) => {
        const first = answer.pathways[0];
        if (first) {
          first.stId = MARKER;
          first.entities['resource'] = 'TOTAL-importable';
        }
      },
    });
    const erred = await run(a, c, corpus([demoCase({ followUps: [] })]));
    expect(erred.report.cases[0]?.verdict).toBe('error');
    expect(erred.report.cases[0]?.error).toBe(
      'an answer names TOTAL-importable, which no answer names (importable-only is TOTAL)'
    );
    expect(JSON.stringify(erred.report)).not.toContain('MARKER');
  });

  it('writes no answer text in lower or mixed case: stIds in the floats, crossings and messages, resources in rows', async () => {
    // The pathway both sides name `QUIET`, whose p-value B puts across 0.05:
    // the floats' largest difference and a crossing between the sides.
    const quiet = (crossed: boolean) => (answer: Projection) => {
      const first = answer.pathways[0];
      if (!first) return;
      first.stId = QUIET;
      if (crossed) Object.assign(first.entities, { pValue: 0.9, fdr: 0.9 });
    };
    const storedTweak = (value: { [key: string]: Json }) => {
      const pathways = value['pathways'];
      const first = Array.isArray(pathways) ? pathways[0] : undefined;
      const data = isObject(first) ? first['data'] : undefined;
      const rows = isObject(data) ? data['statistics'] : undefined;
      if (Array.isArray(rows))
        rows.push({ ...(isObject(rows[0]) ? rows[0] : {}), resource: MIXED });
    };
    const [a, b] = [
      await started({ side: 1, tweak: quiet(false), storedTweak }),
      await started({ side: 2, tweak: quiet(true), storedTweak }),
    ];
    const { report } = await run(
      a,
      b,
      corpus([
        demoCase({
          followUps: [
            { path: FULL },
            { path: '/AnalysisService/download/{token}/result.json.gz' },
            { path: '/AnalysisService/download/{token}/entities/found/TOTAL/mapping.csv' },
          ],
        }),
      ])
    );
    expect(report.crossings.between.length).toBeGreaterThan(0);
    expect(report.floats[0]?.between?.maxAt).toMatch(/^sha256:[0-9a-f]{12} TOTAL (?:pValue|fdr)$/);
    expect(report.rows.underived).toEqual(
      expect.arrayContaining([expect.stringMatching(/^demo sha256:/)])
    );
    const text = `${JSON.stringify(report)}\n${reportMarkdown(report)}`.toLowerCase();
    expect(text).not.toContain('marker');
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

  it('signs a report submission too, so a token not held reaches the service (404), not the human check', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const old = encodeURIComponent(Buffer.from('20200101000000_1').toString('base64'));
    const dir = corpus([
      {
        id: 'report-old-not-held',
        family: 'report',
        submit: { path: `/AnalysisService/report/${old}/Homo%20sapiens/report.pdf` },
        expect: { status: 404, error: true },
      },
    ]);
    const { report } = await run(a, b, dir, { humanSecret: SECRET });
    expect(verdicts(report.cases)).toEqual(['report-old-not-held pass']);
    expect(a.requests.find((r) => r.url.includes('/report/'))?.cookie).toMatch(/^ra_human=/);
  });

  it('gives a repeated submission its first token back, and differs on a new one', async () => {
    const twice = (() => {
      const kase = demoCase({ id: 'same-input-twice' });
      return { ...kase, followUps: [{ ...kase.submit, expect: kase.expect }] };
    })();
    const [a, b] = [await started({ side: 1 }), await started({ side: 2, freshTokens: true })];
    const { report } = await run(a, b, corpus([twice]));
    expect(report.cases[0]?.differences.map((d) => `${d.side} ${d.rule} ${d.at}`)).toEqual([
      'B repeat token',
    ]);
    expect(report.exit).toBe(1);
  });

  it("knows a repeated submission whatever its header names' case and order", () => {
    const submit: CaseRequest = {
      method: 'POST',
      path: '/AnalysisService/identifiers/projection',
      headers: { 'Content-Type': 'text/plain', 'User-Agent': 'x' },
      bodyFile: 'demo.txt',
    };
    const again = { ...submit, headers: { 'user-agent': 'x', 'content-type': 'text/plain' } };
    expect(repeats(submit, again)).toBe(true);
    expect(repeats(submit, { ...again, bodyFile: 'other.txt' })).toBe(false);
    expect(repeats(submit, { ...again, path: `${submit.path}?interactors=true` })).toBe(false);
  });
});

describe('judges each follow-up for its own shape', () => {
  /** Both sides' answers without the pathway at `index`: they agree, and only golden sees it. */
  const without = (index: number) => (answer: Projection) => {
    answer.pathways.splice(index, 1);
  };

  it('a full answer on every golden row of its case, a page on its own rows', async () => {
    const [a, b] = [
      await started({ side: 1, tweak: without(10) }),
      await started({ side: 2, tweak: without(10) }),
    ];
    const { report } = await run(
      a,
      b,
      corpus([demoCase({ followUps: [{ path: FULL }, { path: PAGE }] })]),
      { golden: demoGolden(), routes: routesFile() }
    );
    const dropped = JSON.parse(projectionText) as Projection;
    const stId = dropped.pathways[10]?.stId ?? '';
    const missing = (report.cases[0]?.differences ?? []).map(
      (d) => `${d.exchange} ${d.side} ${d.rule} ${d.at} ${String(d.b)}`
    );
    expect(missing).toEqual([
      `POST /AnalysisService/identifiers/projection A golden ${stId} TOTAL in golden only`,
      `POST /AnalysisService/identifiers/projection B golden ${stId} TOTAL in golden only`,
      `GET ${FULL} A golden ${stId} TOTAL in golden only`,
      `GET ${FULL} B golden ${stId} TOTAL in golden only`,
    ]);
  });

  it('each side against golden with its own statistics', async () => {
    const [a, b] = [
      await started({ side: 1 }),
      await started({
        side: 2,
        tweak: (answer) => {
          const pathway = answer.pathways[30];
          const p = pathway?.entities['pValue'];
          if (pathway && typeof p === 'number') pathway.entities['pValue'] = p * (1 + 1e-9);
        },
      }),
    ];
    const { report } = await run(a, b, corpus([demoCase({ followUps: [{ path: FULL }] })]), {
      golden: demoGolden(),
      routes: routesFile(),
    });
    const golden = (report.cases[0]?.differences ?? []).filter((d) => d.rule === 'golden');
    expect(golden.map((d) => d.side)).toEqual(['B', 'B']);
    expect(report.exit).toBe(1);
  });

  // T007: until then the replay listed such an answer as not judged.
  it("judges an importableOnly answer's TOTAL against golden's TOTAL-importable (T007)", async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const importable = `${FULL}?importableOnly=true`;
    const dir = corpus([demoCase({ followUps: [{ path: importable }] })]);
    const judged = (golden: string) => run(a, b, dir, { golden, routes: routesFile() });
    const same = await judged(demoGolden((p) => p));
    expect(same.report.cases[0]?.differences).toEqual([]);
    expect(same.report.cases[0]?.notJudged).toEqual([]);
    expect(same.report.exit).toBe(0);
    // Each side's TOTAL against TOTAL-importable's p-values, not TOTAL's.
    const moved = await judged(demoGolden((p) => p * (1 + 1e-9)));
    const at = (r: Replay) =>
      new Set(
        (r.report.cases[0]?.differences ?? [])
          .filter((d) => d.exchange === `GET ${importable}`)
          .map((d) => `${d.side} ${d.rule}`)
      );
    expect(at(moved)).toEqual(new Set(['A golden', 'B golden']));
    expect(moved.report.exit).toBe(1);
    // Golden without TOTAL-importable rows: each answer row is not in golden.
    const none = await judged(demoGolden());
    expect(
      (none.report.cases[0]?.differences ?? []).some(
        (d) => d.exchange === `GET ${importable}` && d.a === 'not in golden'
      )
    ).toBe(true);
  });

  /** An import case: the demo's answers stand for the imported result's. */
  const importCase = (extra: Record<string, unknown> = {}) =>
    demoCase({
      id: 'imported',
      family: 'import',
      golden: 'imported',
      submit: { method: 'POST', path: '/AnalysisService/import/', bodyFile: 'demo.txt' },
      followUps: [
        { path: FULL },
        { path: '/AnalysisService/download/{token}/result.json.gz' },
        { path: '/AnalysisService/download/{token}/entities/found/TOTAL/mapping.csv' },
      ],
      ...extra,
    });

  it('an imported result is not judged by golden, needs no golden row, and the report says so', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const { report, rows } = await run(a, b, corpus([demoCase(), importCase()]), {
      golden: demoGolden(),
      routes: routesFile(),
    });
    expect(verdicts(report.cases)).toEqual(['demo pass', 'imported pass']);
    expect(report.cases[1]?.notJudged).toEqual([
      "an imported result: its statistics are the file's, not computed",
    ]);
    expect(rows.every(([kase]) => kase === 'demo')).toBe(true);
  });

  it('takes golden "imported" only on an import case submitted to /import/', () => {
    const read = (kase: Record<string, unknown>) => () =>
      readCase(JSON.stringify(kase), String(kase['family']), String(kase['id']));
    expect(read(importCase())).not.toThrow();
    expect(read(importCase({ golden: 'none' }))).toThrow('golden is "imported" or absent');
    expect(read(importCase({ fixedOnly: false }))).toThrow('fixedOnly is true or absent');
    expect(read(demoCase({ id: 'imported', golden: 'imported' }))).toThrow(
      'golden "imported" is for an import case'
    );
    expect(
      read(importCase({ submit: { method: 'POST', path: '/AnalysisService/identifiers/' } }))
    ).toThrow('golden "imported" is for an import case');
  });

  it('exits 2 when golden judged nothing in the whole run, and refuses a malformed golden before sending', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const dir = corpus([importCase()]);
    const nothing = await run(a, b, dir, { golden: demoGolden(), routes: routesFile() });
    expect(verdicts(nothing.report.cases)).toEqual(['imported pass']);
    expect(nothing.report.goldenJudged).toBe(0);
    expect(nothing.report.exit).toBe(2);
    expect(reportMarkdown(nothing.report)).toContain('- Golden JUDGED NOTHING in the whole run');
    const garbage = path.join(scratch, 'garbage.tsv');
    writeFileSync(garbage, 'not\ta golden file\n');
    await expect(run(a, b, dir, { golden: garbage, routes: routesFile() })).rejects.toThrow(
      /golden/
    );
    expect(a.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
  });
});

/** Routes for the demo pathways, each with one route flagged as the recorded answer flags it. */
function routesFile(flip?: string): string {
  const parsed: unknown = JSON.parse(projectionText);
  if (!isProjection(parsed)) throw new Error('no projection');
  const lines = parsed.pathways.map(
    (p) => `${p.stId}\tR-HSA-1;${p.stId}\t${String(p.stId === flip ? p.llp !== true : p.llp)}`
  );
  const file = path.join(scratch, `routes-${++corpora}.tsv`);
  writeFileSync(file, `${['stId\troute\tllp', ...lines].join('\n')}\n`);
  return file;
}

describe('llp', () => {
  it('is reported as not judged without the routes file, never passed in silence', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const { report } = await run(a, b, corpus([demoCase({ followUps: [] })]));
    expect(report.llp).toEqual({ judged: 'not judged', differences: [] });
    expect(reportMarkdown(report)).toContain("- llp: NOT JUDGED (no --routes file: T007's dump)");
  });

  // Seen failing with the skip on any answer without llp (a token answer
  // without it passed), and with the species filter's path not recognised.
  it("skips llp only in the species filter's answer: anywhere else a missing llp differs", async () => {
    const tweak = (answer: Projection) => {
      for (const pathway of answer.pathways) delete (pathway as { llp?: boolean }).llp;
    };
    const [a, b] = [await started({ side: 1, tweak }), await started({ side: 2, tweak })];
    const filtered = corpus([
      demoCase({ followUps: [{ path: '/AnalysisService/token/{token}/filter/species/48887' }] }),
    ]);
    // The stub drops llp from the submission's answer too: only the follow-up is looked at.
    const at = (report: Report, path: string) =>
      report.llp.differences.filter((d) => d.exchange === `GET ${path}`);
    const filter = '/AnalysisService/token/{token}/filter/species/48887';
    const quiet = await run(a, b, filtered, { routes: routesFile() });
    expect(at(quiet.report, filter)).toEqual([]);
    const full = await run(a, b, corpus([demoCase({ followUps: [{ path: FULL }] })]), {
      routes: routesFile(),
    });
    expect(at(full.report, FULL).length).toBeGreaterThan(0);
  });

  it('gates against the routes, or with --llp information is reported only', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const dir = corpus([demoCase({ followUps: [] })]);
    const agreeing = await run(a, b, dir, { routes: routesFile() });
    expect(agreeing.report.llp).toEqual({ judged: 'gate', differences: [] });
    expect(agreeing.report.exit).toBe(0);
    const routes = routesFile('R-HSA-3656237');
    const gated = await run(a, b, dir, { routes });
    const flipped = ['A pathways[R-HSA-3656237].llp', 'B pathways[R-HSA-3656237].llp'];
    expect(gated.report.llp.differences.map((d) => `${d.side} ${d.at}`)).toEqual(flipped);
    expect(gated.report.cases[0]?.verdict).toBe('differ');
    expect(gated.report.exit).toBe(1);
    const informed = await run(a, b, dir, { routes, llp: 'information' });
    expect(informed.report.llp.differences.map((d) => `${d.side} ${d.at}`)).toEqual(flipped);
    expect(informed.report.exit).toBe(0);
    expect(reportMarkdown(informed.report)).toContain('(information, --llp information)');
  });

  it('reads "llp if any route is" from several routes, and refuses a flag that is not true or false', () => {
    const routes = readRoutes('stId\troute\tllp\nR-HSA-1\ta\tfalse\nR-HSA-1\tb\ttrue\n');
    expect(routes.get('R-HSA-1')).toEqual([false, true]);
    expect(() => readRoutes('stId\troute\tllp\nR-HSA-1\ta\tyes\n')).toThrow(
      /llp must be true or false/
    );
  });
});

describe('namesOtherHost', () => {
  const FIXTURE = 'http://127.0.0.1:4999';
  it('allows the fixture origin followed by a slash, and identifiers with colons', () => {
    for (const text of [
      `${FIXTURE}/inputs/ids.txt`,
      'P35052\nCHEBI:15377\nGO:0008150',
      'text/plain',
      '/AnalysisService/identifiers/url',
    ])
      expect(namesOtherHost(text, FIXTURE), text).toBe(false);
  });

  it('refuses any other address-like text, encoded or not', () => {
    for (const text of [
      `${FIXTURE};@evil.example/x`,
      `${FIXTURE},@evil.example/x`,
      `${FIXTURE}'@evil.example/x`,
      `${FIXTURE}"@evil.example/x`,
      `${FIXTURE}<@evil.example/x`,
      `${FIXTURE}>@evil.example/x`,
      `${FIXTURE}\\@evil.example/x`,
      `${FIXTURE}@evil.example/x`,
      `${FIXTURE}.evil.example/x`,
      'http%3A%2F%2Fevil.example/x',
      'http%253A%252F%252Fevil.example/x',
      'http%3Aevil.example',
      'http:/evil.example/x',
      'http:\\\\evil.example/x',
      'http:evil.example',
      'HTTP://EVIL.EXAMPLE/',
      'ftp://evil.example/x',
      'file:///etc/x',
      'gopher://evil.example/x',
      'xhttp://evil.example/x',
      // A URL parser takes out ASCII tab, LF and CR before it reads.
      'http\t://evil.example/x',
      'http\n://evil',
      'http\r\n://evil',
      'h\tt\tt\tp\t:\t/\t/evil',
      'http%09://evil',
      `${FIXTURE.slice(0, 6)}\t${FIXTURE.slice(6)};@evil.example/x`,
      // Protocol-relative, and the schemes that name a host of their own.
      '//evil.example/x',
      '\\\\evil.example\\x',
      `${FIXTURE}/inputs//evil.example`,
      'mailto:someone@evil.example',
      'gopher:evil.example',
    ]) {
      expect(namesOtherHost(text, FIXTURE), text).toBe(true);
      expect(namesOtherHost(text, undefined), text).toBe(true);
    }
    expect(namesOtherHost(`${FIXTURE}/x`, undefined)).toBe(true);
  });

  it("refuses Host, X-Forwarded-Host and Forwarded naming any host but the fixture's", () => {
    const own = new URL(FIXTURE).host;
    expect(headerNamesOtherHost('Host', own, FIXTURE)).toBe(false);
    expect(headerNamesOtherHost('X-Forwarded-Host', own, FIXTURE)).toBe(false);
    expect(headerNamesOtherHost('Forwarded', `for=127.0.0.1;host="${own}"`, FIXTURE)).toBe(false);
    expect(headerNamesOtherHost('content-type', 'text/plain', FIXTURE)).toBe(false);
    for (const [name, value] of [
      ['Host', 'evil.example'],
      ['host', `${own}, evil.example`],
      ['X-Forwarded-Host', 'evil.example'],
      ['Forwarded', 'host=evil.example'],
      ['Forwarded', `host=${own}, host=evil.example`],
      ['Forwarded', 'for=127.0.0.1'],
    ] as const)
      expect(headerNamesOtherHost(name, value, FIXTURE), `${name}: ${value}`).toBe(true);
    expect(headerNamesOtherHost('Host', own, undefined)).toBe(true);
  });
});

describe('what a case names for the run to fill (T006)', () => {
  const context = { corpus: '', timeout: 1, fixture: undefined, humanSecret: undefined };
  const request = (extra: Partial<CaseRequest>): CaseRequest => ({
    method: 'GET',
    path: '/AnalysisService/database/name',
    headers: {},
    ...extra,
  });

  it("reads an examples/ body from the site's analysis examples, and nothing outside them", () => {
    const sent = vetted(request({ method: 'POST', bodyFile: 'examples/demo.tsv' }), {
      ...context,
      corpus: corpus([]),
    });
    expect(sent.body?.toString('utf8')).toBe(
      readFileSync(
        path.join(
          HERE,
          '../../../projects/pathway-browser/src/assets/data/analysis-examples/demo.tsv'
        ),
        'utf8'
      )
    );
    expect(() =>
      vetted(request({ bodyFile: 'examples/../../../../../../package.json' }), {
        ...context,
        corpus: corpus([]),
      })
    ).toThrow('a bodyFile must be a file in the corpus inputs');
    // A folder is no file: refused in the harness's words, never a raw EISDIR.
    const withFolder = corpus([]);
    mkdirSync(path.join(withFolder, 'inputs', 'folder'));
    expect(() =>
      vetted(request({ bodyFile: 'folder' }), { ...context, corpus: withFolder })
    ).toThrow('a bodyFile must be a file in the corpus inputs');
  });

  it('fills {recent-token} with a token analysis-core could have made a day before the run', () => {
    const now = new Date(2026, 11, 24, 9, 5, 7).getTime();
    expect(decodeURIComponent(recentToken(now))).toBe(
      Buffer.from('20261223090507_1').toString('base64')
    );
    const { path: sent } = vetted(
      request({ path: '/AnalysisService/token/{recent-token}' }),
      context
    );
    const name = Buffer.from(decodeURIComponent(sent.split('/').at(-1) ?? ''), 'base64').toString();
    const [, y, mo, d] = /^(\d{4})(\d{2})(\d{2})\d{6}_1$/.exec(name)?.map(Number) ?? [];
    const days = (Date.now() - new Date(y ?? 0, (mo ?? 1) - 1, d).getTime()) / 86_400_000;
    expect(days).toBeGreaterThan(0);
    expect(days).toBeLessThan(7);
  });
});

describe('safeText', () => {
  it('keeps known names, stable ids, numbers and resources, and digests other words', () => {
    expect(safeText('pathways[R-HSA-1].entities.pValue')).toBe('pathways[R-HSA-1].entities.pValue');
    expect(safeText('row R-HSA-1 Entities pValue')).toBe('row R-HSA-1 Entities pValue');
    expect(safeText(`pathways[R-HSA-1].${MARKER}`)).toMatch(
      /^pathways\[R-HSA-1\]\.sha256:[0-9a-f]{12}$/
    );
    expect(safeText('pathways[R-HSA-1].SECRETWORD TOTAL UNIPROT')).toMatch(
      /^pathways\[R-HSA-1\]\.sha256:[0-9a-f]{12} TOTAL UNIPROT$/
    );
    // No pass for lower or mixed case: answer text is untrusted whatever its case.
    expect(safeText(`R-HSA-1 ${QUIET} ${MIXED} fdr`)).toMatch(
      /^R-HSA-1 sha256:[0-9a-f]{12} sha256:[0-9a-f]{12} fdr$/
    );
  });
});

describe('shapeOf', () => {
  it('never marks a full follow-up as a subset', () => {
    for (const full of [
      '/AnalysisService/token/{token}',
      '/AnalysisService/token/{token}?sortBy=ENTITIES_PVALUE&order=ASC',
      '/AnalysisService/token/{token}?resource=TOTAL',
      '/AnalysisService/token/{token}?includeDisease=true',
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
      '/AnalysisService/token/{token}?resource=TOTAL&resource=UNIPROT',
      '/AnalysisService/token/{token}?min=5&max=500',
      '/AnalysisService/token/{token}?includeDisease=false',
      '/AnalysisService/token/{token}?includeDisease=0',
      '/AnalysisService/token/{token}?includeDisease=OFF',
      '/AnalysisService/token/{token}?includeDisease=no',
      '/AnalysisService/token/{token}/filter/species/48887',
      '/AnalysisService/download/{token}/pathways/UNIPROT/result.csv',
    ])
      expect(shapeOf(part), part).toEqual({ subset: true });
  });

  // T007: found judging an interactor case against golden, whose rows hold
  // every species' pathways. Seen failing without `species`.
  it('reads a species filter as a subset', () => {
    expect(shapeOf('/AnalysisService/identifiers/?interactors=true&species=48887')).toEqual({
      subset: true,
    });
  });

  it('reads a pValue filter and importableOnly as Spring does, and refuses a pValue that is not one', () => {
    expect(shapeOf('/AnalysisService/token/{token}?pValue=0.05')).toEqual({ pValue: 0.05 });
    for (const yes of ['TRUE', '1', 'yes', 'On'])
      expect(shapeOf(`/AnalysisService/token/{token}?importableOnly=${yes}`)).toEqual({
        importableOnly: true,
      });
    expect(shapeOf('/AnalysisService/token/{token}?importableOnly=off')).toEqual({});
    expect(() => shapeOf('/AnalysisService/token/{token}?pValue=x')).toThrow(/not a p-value/);
    expect(() => shapeOf('/AnalysisService/token/{token}?pValue=0.05&pValue=0.1')).toThrow(
      /not a p-value/
    );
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

  it("takes n from research R3's found mapping download: n = 82 reproduces Java's demo p-values, result.json's 79 does not", () => {
    // The fixture's stored result is cut to 51 pathways, whose found entities
    // hold 79 distinct main identifiers; golden's n, 82, is the whole
    // analysis's (77 identifiers, none not found). Java's p-values above its
    // floor are its upper tail at n = 82, not at 79.
    const pathways = storedPathways();
    const fromStored = new Set(
      pathways.flatMap((p) => p.data.entities.flatMap((e) => e.mapsTo.map((m) => m.id)))
    ).size;
    expect(fromStored).toBe(79);
    const worst = (n: number) => {
      let max = 0;
      for (const { data } of pathways) {
        const total = data.statistics.find((row) => isObject(row) && row['resource'] === 'TOTAL');
        if (!isObject(total)) throw new Error('no TOTAL');
        const { entitiesFound: k, entitiesRatio: p, entitiesPValue: java } = total;
        if (typeof k !== 'number' || typeof p !== 'number' || typeof java !== 'number')
          throw new Error('no numbers');
        if (java < 1e-9) continue; // Colt's floor, not the tail
        const tail = Number(scientific(upperTail(n, k, parseHexDouble(hexDouble(p)))));
        max = Math.max(max, relative(tail, java));
      }
      return max;
    };
    expect(worst(82)).toBeLessThan(1e-12);
    expect(worst(fromStored)).toBeGreaterThan(0.1);
    // The derivation: distinct main identifiers of the mapping, plus the not-found count.
    const mapping = ['Submitted identifier,Found identifier,Resource']
      .concat(
        Array.from({ length: 82 }, (_, i) => `S${i},M${i},UNIPROT`),
        ['S0,M0,UNIPROT']
      )
      .join('\n');
    expect(mainIdentifiers(mapping)).toBe(82);
    const { rows } = rowsOf('demo', stored(), new Map([['TOTAL', mapping]]));
    expect(new Set(rows.map((row) => row[3]))).toEqual(new Set(['82']));
    expect(() => mainIdentifiers('Submitted identifier,Resource\nA,UNIPROT\n')).toThrow(
      /without Java's header/
    );
    // A main identifier is a (resource, id) pair: one id in two resources is two.
    expect(
      mainIdentifiers(
        'Submitted identifier,Found identifier,Resource\na,X1,UNIPROT\nb,X1,ENSEMBL\nc,X1,UNIPROT\n'
      )
    ).toBe(2);
  });

  // T007: real found mapping downloads for the site's demo (entities/found/TOTAL
  // and UNIPROT), recorded from today's Java (T005a's image) on release 99.
  it("derives golden's n, 82, from the demo's recorded found mapping downloads, which agree (T007)", () => {
    const total = read('demo.found.TOTAL.csv').toString('utf8');
    const uniprot = read('demo.found.UNIPROT.csv').toString('utf8');
    expect(mainIdentifiers(total)).toBe(82);
    expect(mainIdentifiers(uniprot, 'UNIPROT')).toBe(mainIdentifiers(total, 'TOTAL', 'UNIPROT'));
    const mappings = new Map([
      ['TOTAL', total],
      ['UNIPROT', uniprot],
    ]);
    const { rows, underived } = rowsOf('demo', stored(), mappings);
    expect(underived).toEqual([]);
    expect(new Set(rows.map((row) => row[3]))).toEqual(new Set(['82']));
    const goldenN = read('demo.golden.tsv')
      .toString('utf8')
      .trim()
      .split('\n')
      .slice(1)
      .map((line) => line.split('\t')[3]);
    expect(new Set(goldenN)).toEqual(new Set(['82']));
    // Counting submitted identifiers, not main identifiers, gives another n.
    const submitted = new Set(
      total
        .trim()
        .split('\n')
        .slice(1)
        .map((line) => line.split(',')[0])
    );
    expect(submitted.size).not.toBe(82);
  });

  it('derives k and p, names the resources it has no mapping for, and refuses what it cannot read', () => {
    const answer = (interactors: boolean, statistics: Json[]): Json => ({
      summary: { interactors },
      notFound: [{ id: 'X1' }, { id: 'X2' }],
      pathways: [{ stId: 'R-HSA-1', data: { entities: [], statistics } }],
    });
    const statistics: Json[] = [
      {
        resource: 'TOTAL',
        entitiesFound: 2,
        entitiesAndInteractorsFound: 3,
        entitiesRatio: 0.25,
        interactorsRatio: 0.375,
      },
      {
        resource: 'CHEBI',
        entitiesFound: 1,
        entitiesAndInteractorsFound: 1,
        entitiesRatio: 0.5,
        interactorsRatio: 0.5,
      },
    ];
    const mapping = 'Submitted identifier,Found identifier,Resource\na,P1,UNIPROT\nb,P1,UNIPROT\n';
    expect(rowsOf('c', answer(false, statistics), new Map([['TOTAL', mapping]]))).toEqual({
      rows: [['c', 'R-HSA-1', 'TOTAL', '3', '0x1.0p-2', '2']],
      underived: ['CHEBI'],
    });
    // With interactors on, k counts the interactors and p is their ratio (T007).
    expect(rowsOf('c', answer(true, statistics), new Map([['TOTAL', mapping]])).rows).toEqual([
      ['c', 'R-HSA-1', 'TOTAL', '3', '0x1.8p-2', '3'],
    ]);
    // A resource with no download of its own takes TOTAL's rows of it; both must agree.
    const withChebi = `${mapping}c,C1,CHEBI\nd,C1,CHEBI\n`;
    expect(rowsOf('c', answer(false, statistics), new Map([['TOTAL', withChebi]]))).toEqual({
      rows: [
        ['c', 'R-HSA-1', 'TOTAL', '4', '0x1.0p-2', '2'],
        ['c', 'R-HSA-1', 'CHEBI', '3', '0x1.0p-1', '1'],
      ],
      underived: [],
    });
    const chebi = 'Submitted identifier,Found identifier\nc,C1\ne,C2\n';
    expect(() =>
      rowsOf(
        'c',
        answer(false, statistics),
        new Map([
          ['TOTAL', withChebi],
          ['CHEBI', chebi],
        ])
      )
    ).toThrow("a resource's found mapping download and TOTAL's rows of it hold different");
    // A resource's own download, and TOTAL's holding none of its rows: a disagreement too.
    expect(() =>
      rowsOf(
        'c',
        answer(false, statistics),
        new Map([
          ['TOTAL', mapping],
          ['CHEBI', chebi],
        ])
      )
    ).toThrow("a resource's found mapping download and TOTAL's rows of it hold different");
    const refused = (value: Json) => () => rowsOf('c', value, new Map());
    expect(refused({ pathways: [] })).toThrow(/notFound/);
    expect(refused({ summary: {}, notFound: [], pathways: [] })).toThrow(/interactors/);
    expect(
      refused({ summary: { interactors: false }, notFound: [], pathways: [{ stId: 'R-HSA-1' }] })
    ).toThrow(/without its stId, data or statistics/);
    expect(refused(answer(false, [{ resource: 'TOTAL', entitiesRatio: 0.5 }]))).toThrow(
      /without its resource, found count or ratio/
    );
  });

  it('is what golden.ts --from reads: written by a run, read back and built into golden', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const { rows, report } = await run(a, b, corpus([demoCase()]));
    expect(report.rows).toEqual({ count: 102, underived: [] });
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

  it('reads the main stored result, never the importable-only one, whatever their order', async () => {
    // The importable-only result's first found count changed: rows.tsv must not see it.
    const importableTweak = (value: { [key: string]: Json }) => {
      const pathways = value['pathways'];
      const first = Array.isArray(pathways) ? pathways[0] : undefined;
      const data = isObject(first) ? first['data'] : undefined;
      const rows = isObject(data) ? data['statistics'] : undefined;
      if (Array.isArray(rows) && isObject(rows[0])) rows[0]['entitiesFound'] = 0;
    };
    const [a, b] = [
      await started({ side: 1, importableTweak }),
      await started({ side: 2, importableTweak }),
    ];
    const { rows: main } = await run(a, b, corpus([demoCase()]));
    const last = demoCase();
    last.followUps.push({
      path: '/AnalysisService/download/{token}/result.json.gz?importableOnly=true',
    });
    const { rows } = await run(a, b, corpus([last]));
    expect(rows).toEqual(main);
  });

  it("writes rows.tsv's refusal without the answer's stIds", async () => {
    // The same pathway twice with different found counts: golden.ts --from refuses it, naming it.
    const storedTweak = (value: { [key: string]: Json }) => {
      const pathways = value['pathways'];
      if (!Array.isArray(pathways) || !isObject(pathways[0])) return;
      const twice = JSON.parse(JSON.stringify(pathways[0])) as Json;
      pathways[0]['stId'] = QUIET;
      if (isObject(twice)) twice['stId'] = QUIET;
      const data = isObject(twice) ? twice['data'] : undefined;
      const rows = isObject(data) ? data['statistics'] : undefined;
      if (Array.isArray(rows) && isObject(rows[0])) rows[0]['entitiesFound'] = 1;
      pathways.push(twice);
    };
    const [a, b] = [
      await started({ side: 1, storedTweak }),
      await started({ side: 2, storedTweak }),
    ];
    const { report } = await run(a, b, corpus([demoCase()]));
    expect(report.errors).toEqual([
      expect.stringMatching(
        /^rows\.tsv refused: rows line \d+: demo sha256:[0-9a-f]{12} TOTAL given twice/
      ),
    ]);
    expect(JSON.stringify(report).toLowerCase()).not.toContain('marker');
  });

  it("reads a resource's own found mapping download by Java's header, without a Resource column (T005b)", async () => {
    // DownloadHelper.getIdentifiersFoundMappingCVS: TOTAL's names each row's resource.
    const total = 'Submitted identifier,Found identifier,Resource\na,P1,UNIPROT\nb,C1,CHEBI\n';
    const uniprot = 'Submitted identifier,Found identifier\na,P1\nc,P1\nd,P2\n';
    expect(mainIdentifiers(total)).toBe(2);
    expect(mainIdentifiers(total, 'TOTAL', 'CHEBI')).toBe(1);
    expect(mainIdentifiers(uniprot, 'UNIPROT')).toBe(2);
    // Each download is held to its own header.
    expect(() => mainIdentifiers(uniprot)).toThrow(/without Java's header/);
    expect(() => mainIdentifiers(total, 'UNIPROT')).toThrow(/without Java's header/);
    // The demo case downloads UNIPROT's own: its n is that download's.
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const { report, rows } = await run(a, b, corpus([demoCase()]));
    expect(report.cases.map((c) => c.error ?? c.verdict)).toEqual(['pass']);
    const n = (resource: string) => new Set(rows.filter((r) => r[2] === resource).map((r) => r[3]));
    expect(n('UNIPROT')).toEqual(
      new Set([String(mainIdentifiers(mappingOf('UNIPROT'), 'UNIPROT'))])
    );
  });

  it('holds each row of a found mapping download to its header, and reads no quotes (T005b review)', () => {
    // Java writes the download unquoted: a `"` in a submitted identifier is part of it.
    const total = 'Submitted identifier,Found identifier,Resource\n"a,P1,UNIPROT\nb,P2,UNIPROT\n';
    expect(mainIdentifiers(total)).toBe(2);
    expect(
      mainIdentifiers('Submitted identifier,Found identifier\na"b,P1\nc,P2\n', 'UNIPROT')
    ).toBe(2);
    // A resource's own row with a third cell, a TOTAL row missing its resource: refused.
    expect(() =>
      mainIdentifiers('Submitted identifier,Found identifier\na,P1,UNIPROT\n', 'UNIPROT')
    ).toThrow(/row 2 has 3 cells where Java's header has 2/);
    expect(() => mainIdentifiers('Submitted identifier,Found identifier,Resource\na,P1\n')).toThrow(
      /row 2 has 2 cells where Java's header has 3/
    );
    // Line ends as Java's and Windows', and a blank last line, are read.
    expect(mainIdentifiers('Submitted identifier,Found identifier\r\na,P1\r\n\n', 'CHEBI')).toBe(1);
  });

  it("keeps a case's differences when its rows cannot be derived: the case an error (T005b review)", async () => {
    // The stored result without its notFound list: rowsOf refuses it.
    const storedTweak = (value: { [key: string]: Json }) => {
      delete value['notFound'];
    };
    const tweak = (answer: Projection) => {
      const first = answer.pathways[0];
      if (first && typeof first.entities['found'] === 'number') first.entities['found'] += 1;
    };
    const [a, b] = [
      await started({ side: 1, storedTweak }),
      await started({ side: 2, storedTweak, tweak }),
    ];
    const { report } = await run(a, b, corpus([demoCase()]));
    expect(report.cases[0]?.verdict).toBe('error');
    expect(report.cases[0]?.error).toMatch(/notFound/);
    expect(report.cases[0]?.differences.map((d) => d.at)).toContain(
      'pathways[R-HSA-3656237].entities.found'
    );
  });

  // T007: T005b wrote no rows for such a case, golden not judging it, until
  // dump checked n with interactors on. Seen failing on #1530's replay.ts.
  it('derives n with interactors on: the found mapping and what was found through an interactor (T007)', async () => {
    // The demo's stored result as if run with interactors: its first pathway
    // finds Q99999, which no entity is, through O00468, and P35052, one of its
    // entities, again so. k and p are then the interactors' columns.
    const storedTweak = (value: { [key: string]: Json }) => {
      const summary = value['summary'];
      if (isObject(summary)) summary['interactors'] = true;
      const pathways = Array.isArray(value['pathways']) ? value['pathways'] : [];
      pathways.forEach((pathway, i) => {
        const data = isObject(pathway) ? pathway['data'] : undefined;
        if (!isObject(data)) return;
        const statistics = Array.isArray(data['statistics']) ? data['statistics'] : [];
        for (const row of statistics)
          if (isObject(row) && typeof row['entitiesFound'] === 'number') {
            row['entitiesAndInteractorsFound'] = row['entitiesFound'] + (i === 0 ? 1 : 0);
            row['interactorsRatio'] = row['entitiesRatio'] ?? null;
          }
        if (i === 0)
          data['interactors'] = [
            {
              id: 'O00468',
              exp: [],
              mapsTo: ['Q99999', 'P35052'].map((id) => ({
                id,
                interactsWith: [{ resource: 'UNIPROT', id: 'O00468' }],
              })),
            },
          ];
      });
    };
    const [a, b] = [
      await started({ side: 1, storedTweak }),
      await started({ side: 2, storedTweak }),
    ];
    const plain = await run(a, b, corpus([demoCase()]));
    expect(plain.report.errors).toEqual([]);
    const n = (resource: string) =>
      new Set(plain.rows.filter((r) => r[2] === resource).map((r) => r[3]));
    expect(n('TOTAL')).toEqual(new Set([String(mainIdentifiers(mappingOf('TOTAL')) + 1)]));
    expect(n('UNIPROT')).toEqual(
      new Set([String(mainIdentifiers(mappingOf('UNIPROT'), 'UNIPROT') + 1)])
    );
    const first = plain.rows.find((r) => r[2] === 'TOTAL');
    const firstFound = storedPathways()[0]?.data.statistics.find(
      (row) => isObject(row) && row['resource'] === 'TOTAL'
    );
    expect(first?.[5]).toBe(
      String(Number(isObject(firstFound) ? firstFound['entitiesFound'] : 0) + 1)
    );
    // Golden judges the case.
    const judged = await run(a, b, corpus([demoCase()]), {
      golden: demoGolden(),
      routes: routesFile(),
    });
    expect(judged.report.cases[0]?.notJudged).toEqual([]);
    expect(judged.report.goldenJudged).toBeGreaterThan(0);
  });

  it("reads what was found through an interactor from the stored result's pathways, by resource", () => {
    const stored = (interactors: Json): Json => ({
      pathways: [
        { stId: 'R-HSA-1', data: { interactors } },
        { stId: 'R-HSA-2', data: {} },
      ],
    });
    const found = stored([
      {
        id: 'a',
        mapsTo: [
          {
            id: 'Q1',
            interactsWith: [
              { resource: 'UNIPROT', id: 'P1' },
              { resource: 'ENSEMBL', id: 'E1' },
            ],
          },
          { id: 'Q2', interactsWith: [{ resource: 'UNIPROT', id: 'P1' }] },
        ],
      },
      { id: 'b', mapsTo: [{ id: 'Q1', interactsWith: [{ resource: 'UNIPROT', id: 'P2' }] }] },
    ]);
    expect(interactorIdentifiers(found)).toEqual(
      new Set(['UNIPROT\tQ1', 'ENSEMBL\tQ1', 'UNIPROT\tQ2'])
    );
    expect(interactorIdentifiers(found, 'ENSEMBL')).toEqual(new Set(['ENSEMBL\tQ1']));
    expect(() => interactorIdentifiers(stored({}))).toThrow(/not a list/);
    expect(() => interactorIdentifiers(stored([{ id: 'a' }]))).toThrow(/mapsTo/);
    expect(() => interactorIdentifiers(stored([{ id: 'a', mapsTo: [{ id: 'Q1' }] }]))).toThrow(
      /interactsWith/
    );
    expect(() =>
      interactorIdentifiers(stored([{ id: 'a', mapsTo: [{ id: 'Q1', interactsWith: [{}] }] }]))
    ).toThrow(/no resource/);
  });

  it('is refused, exit 2, when golden.ts --from would refuse it (k above n)', async () => {
    // Each download its header alone.
    const empty = (resource: string) => `${mappingOf(resource).split('\n')[0]}\n`;
    const [a, b] = [
      await started({ side: 1, mapping: empty }),
      await started({ side: 2, mapping: empty }),
    ];
    const { rows, report } = await run(a, b, corpus([demoCase()]));
    expect(rows).toEqual([]);
    expect(report.errors).toEqual([expect.stringMatching(/^rows\.tsv refused: rows line 2: k/)]);
    expect(report.exit).toBe(2);
  });
});

// T007: golden's rows are the dump's (research R3, as amended 25 Dec 2026), and
// the rows derived from the answers cross-check every row they can derive.
// Seen failing: the check removed (each derived row written as it is); each
// reason a row is not derivable taken without its condition (an interactor-only
// pathway with entities found, an n short by other than the unshown identifiers,
// an unshown identifier present in the download); and golden asking a stored
// result for a pathway it leaves out.
describe('--dump', () => {
  let dumps = 0;
  /** A dump folder: stats.tsv (a row given no entities found has 1) and unplaced.tsv. */
  const dumpDir = (rows: string[][], unplaced: string[][] = []) => {
    const dir = path.join(scratch, `dump-${++dumps}`);
    mkdirSync(dir);
    const lines = rows.map((row) => (row.length === 7 ? row : [...row, '1']));
    writeFileSync(
      path.join(dir, 'stats.tsv'),
      `${[[...['case', 'stId', 'resource', 'n', 'p_hex', 'k'], 'entities'], ...lines].map((l) => l.join('\t')).join('\n')}\n`
    );
    writeFileSync(
      path.join(dir, 'unplaced.tsv'),
      `${[['case', 'resource', 'id'], ...unplaced].map((l) => l.join('\t')).join('\n')}\n`
    );
    return dir;
  };
  const byPathway = (rows: string[][]) =>
    [...rows].sort(([, s1 = '', r1 = ''], [, s2 = '', r2 = '']) =>
      `${s1}\t${r1}` < `${s2}\t${r2}` ? -1 : 1
    );
  const importableOf = (rows: string[][]) =>
    rows
      .filter((r) => r[2] === 'TOTAL')
      .map(([c = '', s = '', , ...rest]) => [c, s, 'TOTAL-importable', ...rest]);
  const storedOnly = (extra: Record<string, unknown> = {}) =>
    demoCase({
      followUps: [
        { path: '/AnalysisService/download/{token}/result.json.gz' },
        { path: '/AnalysisService/download/{token}/entities/found/TOTAL/mapping.csv' },
        { path: '/AnalysisService/download/{token}/entities/found/UNIPROT/mapping.csv' },
      ],
      ...extra,
    });

  it("writes the dump's rows, every derived one agreeing, and says so", async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const dir = corpus([demoCase()]);
    const plain = await run(a, b, dir);
    expect(reportMarkdown(plain.report)).toContain("NOT checked against T007's dump (no --dump)");
    const importable = importableOf(plain.rows);
    // Given in reverse, its rows are written sorted by pathway and resource: a
    // dump's order is analysis-core's hash order, not the same twice.
    const all = [...plain.rows, ...importable];
    const checked = await run(a, b, dir, { dump: dumpDir([...all].reverse()) });
    expect(checked.report.cases.map((c) => c.error ?? c.verdict)).toEqual(['pass']);
    expect(checked.rows).toEqual(byPathway(all));
    expect(checked.report.rows.dump).toEqual({
      cases: 1,
      rows: plain.rows.length + importable.length,
      agree: plain.rows.length,
      interactorOnly: 0,
      unplaced: 0,
    });
    expect(reportMarkdown(checked.report)).toContain(
      `derivable rows: ${plain.rows.length} agree; 0 not derivable, by reason`
    );
  });

  it('takes a pathway found through an interactor alone, which result.json leaves out, and judges what result.json holds', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const dir = corpus([storedOnly()]);
    const { rows } = await run(a, b, dir);
    const alone = ['demo', 'R-HSA-9999999', 'TOTAL', rows[0]?.[3] ?? '', '0x1.0p-10', '1'];
    const dumped = (entities: string) => dumpDir([...rows, [...alone, entities]]);
    const taken = await run(a, b, dir, { dump: dumped('0') });
    expect(taken.report.cases.map((c) => c.error ?? c.verdict)).toEqual(['pass']);
    expect(taken.rows).toContainEqual(alone);
    expect(taken.report.rows.dump?.interactorOnly).toBe(1);
    // Golden holding it does not ask result.json for it (the stubs' token answers lack it
    // too, and carry Java's p-values, not golden's: only result.json is looked at here).
    const goldenFile = path.join(scratch, `golden-alone-${dumps}.tsv`);
    writeFileSync(goldenFile, goldenTsv(golden(readRows(rowsTsv(taken.rows)))));
    const judged = await run(a, b, dir, {
      dump: dumped('0'),
      golden: goldenFile,
      routes: routesFile(),
    });
    const fromStored = (judged.report.cases[0]?.differences ?? []).filter(
      (d) => d.rule === 'golden' && d.exchange.includes('result.json')
    );
    expect(fromStored.filter((d) => d.at.startsWith('R-HSA-9999999'))).toEqual([]);
    // Every row result.json holds is judged: its k and ratio equal golden's exactly.
    expect(fromStored.filter((d) => / (found|ratio)$/.test(d.at))).toEqual([]);
    expect(fromStored.length).toBeGreaterThan(0);
    // A pathway with entities found is no such pathway: its missing row is a disagreement.
    const refused = await run(a, b, dir, { dump: dumped('2') });
    expect(refused.report.cases[0]?.error).toMatch(
      /^1 of its rows .*R-HSA-9999999 TOTAL: none \| dump/
    );
  });

  it('takes an n short by exactly the identifiers result.json shows nowhere, and nothing else', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const dir = corpus([storedOnly()]);
    const { rows } = await run(a, b, dir);
    const plus = (by: number) =>
      rows.map(([c = '', s = '', r = '', n = '', ...rest]) => [
        c,
        s,
        r,
        String(Number(n) + by),
        ...rest,
      ]);
    const unshown = [
      ['demo', 'UNIPROT', 'Q0UNSHOWN1'],
      ['demo', 'UNIPROT', 'Q0UNSHOWN2'],
    ];
    const taken = await run(a, b, dir, { dump: dumpDir(plus(2), unshown) });
    expect(taken.report.cases.map((c) => c.error ?? c.verdict)).toEqual(['pass']);
    expect(taken.report.rows.dump?.unplaced).toBe(rows.length);
    expect(taken.rows).toEqual(byPathway(plus(2)));
    // Short by another count: a disagreement.
    const other = await run(a, b, dir, { dump: dumpDir(plus(3), unshown) });
    expect(other.report.cases[0]?.error).toMatch(/^\d+ of its rows \(n p k\) differ/);
    // Short by exactly those, but with another p or k: a disagreement, one row.
    for (const at of [4, 5]) {
      const changed = plus(2).map((row, i) =>
        i === 0
          ? row.map((v, j) => (j === at ? (at === 5 ? String(Number(v) + 1) : '0x1.0p-1') : v))
          : row
      );
      const wrong = await run(a, b, dir, { dump: dumpDir(changed, unshown) });
      expect(wrong.report.cases[0]?.error, `column ${at}`).toMatch(
        /^1 of its rows \(n p k\) differ/
      );
    }
    // An identifier the download holds is not one result.json shows nowhere.
    const shownId = mappingOf('UNIPROT').split('\n')[1]?.split(',')[1] ?? '';
    const held = await run(a, b, dir, {
      dump: dumpDir(plus(2), [unshown[0] ?? [], ['demo', 'UNIPROT', shownId]]),
    });
    expect(held.report.cases[0]?.error).toBe(
      "an identifier the dump says result.json shows nowhere is in the case's answers"
    );
  });

  it("makes a case an error when its rows and the dump's differ, or the dump has none of it", async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const dir = corpus([demoCase()]);
    const { rows } = await run(a, b, dir);
    const [first = [], ...rest] = rows;
    const errorWith = async (dumped: string[][]) => {
      const { report, rows: written } = await run(a, b, dir, { dump: dumpDir(dumped) });
      expect(written).toEqual([]);
      expect(report.exit).toBe(2);
      return report.cases[0]?.error;
    };
    const n = Number(first[3]);
    expect(
      await errorWith([[...first.slice(0, 3), String(n + 1), ...first.slice(4)], ...rest])
    ).toBe(
      `1 of its rows (n p k) differ from the dump's: ${first[1]} ${first[2]}: ${n} ${first[4]} ${first[5]} | dump ${n + 1} ${first[4]} ${first[5]}`
    );
    expect(await errorWith(rest)).toMatch(/^1 of its rows .*\| dump none$/);
    expect(await errorWith([['other', ...first.slice(1)]])).toBe(
      'the dump holds no row for the case'
    );
  });

  it('is read whole, and refused as golden.ts --from refuses a row, before anything is sent', async () => {
    const header = 'case\tstId\tresource\tn\tp_hex\tk\tentities\n';
    expect(() =>
      readDump(`${header}c\tR-HSA-1\tTOTAL\t2\t0x1.0p-1\t3\t1\n`, 'case\tresource\tid\n')
    ).toThrow(/k/);
    expect(() =>
      readDump(`${header}c\tR-HSA-1\tTOTAL\t2\t0x1.0p-1\t1\tx\n`, 'case\tresource\tid\n')
    ).toThrow(/entities must be a whole number/);
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    await expect(
      run(a, b, corpus([demoCase()]), { dump: path.join(scratch, 'no-such-dump') })
    ).rejects.toThrow('--dump stats.tsv cannot be read (ENOENT)');
    expect(a.requests).toEqual([]);
  });

  // Golden made from another dump would have its rows judged as the services'
  // differences. Seen failing (the periodic review of 25 Dec 2026): the run
  // with one n changed in golden went ahead and reported the case as differing.
  it('refuses golden that does not hold the dump’s rows, before anything is sent', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const dir = corpus([storedOnly()]);
    const { rows } = await run(a, b, dir);
    const all = [...rows, ...importableOf(rows)];
    const dump = dumpDir(all);
    const goldenOf = (from: string[][]) => {
      const file = path.join(scratch, `golden-held-${++dumps}.tsv`);
      writeFileSync(file, goldenTsv(golden(readRows(rowsTsv(from)))));
      return file;
    };
    const gated = { dump, routes: routesFile() };
    // The same rows: judged as ever.
    const same = await run(a, b, dir, { ...gated, golden: goldenOf(all) });
    expect(same.report.cases.map((c) => c.error ?? c.verdict)).not.toContain('error');
    const before = a.requests.length;
    const [first = [], ...rest] = all;
    const changed = [first.map((cell, i) => (i === 3 ? String(Number(cell) + 1) : cell)), ...rest];
    await expect(run(a, b, dir, { ...gated, golden: goldenOf(changed) })).rejects.toThrow(
      'golden and the dump differ on case demo (2 rows): golden was not made from this dump'
    );
    await expect(run(a, b, dir, { ...gated, golden: goldenOf(rest) })).rejects.toThrow(
      'golden and the dump differ on case demo (1 rows)'
    );
    // Golden without its inputs cannot be held to the dump.
    await expect(run(a, b, dir, { ...gated, golden: demoGolden() })).rejects.toThrow(
      'golden has no n, p_hex and k to hold to the dump'
    );
    expect(a.requests).toHaveLength(before);
  });

  // Golden is held to the dump only for the cases the run sends and golden holds.
  // Seen failing (the review of #1534), each a mutant of a kept copy: every golden
  // case checked (an --only run with the whole golden file and a partial dump
  // refused); a run case golden lacks refused rather than passed over.
  it('holds golden to the dump only for the run’s cases that golden holds', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const dir = corpus([storedOnly(), storedOnly({ id: 'other' })]);
    const { rows } = await run(a, b, dir, { only: ['demo'] });
    const all = [...rows, ...importableOf(rows)];
    const asOther = all.map(([, ...rest]) => ['other', ...rest]);
    const file = path.join(scratch, `golden-two-${++dumps}.tsv`);
    writeFileSync(file, goldenTsv(golden(readRows(rowsTsv([...all, ...asOther])))));
    // The whole golden file, a dump of demo alone, a run of demo alone: judged.
    const partial = await run(a, b, dir, {
      only: ['demo'],
      golden: file,
      dump: dumpDir(all),
      routes: routesFile(),
    });
    expect(partial.report.cases.map((c) => c.error ?? c.verdict)).not.toContain('error');
    // A case of the run that golden does not hold is not golden's to hold to the
    // dump: the run goes ahead, and judges it as ever.
    const demoOnly = path.join(scratch, `golden-demo-${++dumps}.tsv`);
    writeFileSync(demoOnly, goldenTsv(golden(readRows(rowsTsv(all)))));
    const lacking = await run(a, b, dir, {
      golden: demoOnly,
      dump: dumpDir([...all, ...asOther]),
      routes: routesFile(),
    });
    expect(lacking.report.cases.map((c) => c.id)).toEqual(['demo', 'other']);
    expect(lacking.report.cases[1]?.error).toBe('golden holds no row for case other');
  });
});

describe('the report', () => {
  it('hides every token with --redact, encoded once or not at all, a malformed one too', () => {
    const token = tokenOfSide(1);
    const text = `a ${token} b ${decodeURIComponent(token)} c`;
    expect(redacted(text, [token])).toBe('a <token> b <token> c');
    expect(redacted('x %E0%A4%A y', ['%E0%A4%A'])).toBe('x <token> y');
  });

  it('exits as parity.ts: error over difference over nothing compared over pass', () => {
    const entry = (verdict: CaseReport['verdict']): CaseReport => ({
      id: verdict,
      family: 'token',
      verdict,
      compared: 0,
      differences: [],
      information: [],
      notJudged: [],
    });
    expect(exitOf([entry('pass'), entry('differ'), entry('error')])).toBe(2);
    expect(exitOf([entry('pass'), entry('differ'), entry('nothing compared')])).toBe(1);
    expect(exitOf([entry('pass'), entry('nothing compared')])).toBe(2);
    expect(exitOf([entry('pass')])).toBe(0);
    expect(exitOf([entry('pass')], ['rows.tsv refused'])).toBe(2);
    expect(exitOf([])).toBe(2);
    // Golden given and judging nothing in the whole run: as nothing compared.
    expect(exitOf([entry('pass')], [], true)).toBe(2);
    expect(exitOf([entry('pass'), entry('differ')], [], true)).toBe(1);
  });

  it('refuses a case file out of its place, without what it needs, or with a field it does not know', () => {
    const good = JSON.stringify(demoCase({ exercises: ['projection'], species: 'Homo sapiens' }));
    expect(readCase(good, 'identifiers', 'demo').followUps).toHaveLength(7);
    expect(() => readCase(good, 'token', 'demo')).toThrow(/its file's and folder's/);
    const refused = (extra: Record<string, unknown>) => () =>
      readCase(JSON.stringify(demoCase(extra)), 'identifiers', 'demo');
    expect(refused({ expect: undefined })).toThrow(/no expect/);
    expect(refused({ expects: {} })).toThrow(/unknown field expects/);
    expect(refused({ expect: { status: 200, eror: true } })).toThrow(/unknown field eror/);
    expect(refused({ expect: { status: 200, error: 'yes' } })).toThrow(
      /error must be true or false/
    );
    expect(refused({ exercises: 'projection' })).toThrow(/exercises must be a list/);
    expect(refused({ species: ['Homo sapiens'] })).toThrow(/species must be/);
    expect(refused({ followUps: [{ path: FULL, bodyfile: 'x' }] })).toThrow(
      /unknown field bodyfile/
    );
    expect(() => readCase('{', 'identifiers', 'demo')).toThrow(/not JSON/);
  });
});

describe('the command line', () => {
  const cli = (args: string[]) =>
    spawnSync(process.execPath, [path.join(HERE, 'replay.ts'), ...args], { encoding: 'utf8' });

  /** The script against the stubs, awaited (spawnSync would block the stubs' own event loop). */
  const cliAsync = (args: string[]) =>
    new Promise<{ status: number | null; stdout: string }>((resolve) => {
      const child = spawn(process.execPath, [path.join(HERE, 'replay.ts'), ...args]);
      let stdout = '';
      child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
      child.on('exit', (status) => resolve({ status, stdout }));
    });

  it('writes report.md, report.json and rows.tsv into --out, with tokens redacted', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const out = path.join(scratch, 'out');
    const dir = corpus([demoCase()]);
    const { status } = await cliAsync([
      '--a',
      a.origin,
      '--b',
      b.origin,
      '--corpus',
      dir,
      '--out',
      out,
      '--redact',
    ]);
    expect(status).toBe(0);
    const report = readFileSync(path.join(out, 'report.md'), 'utf8');
    expect(report).toContain('- Exit: 0');
    expect(JSON.parse(readFileSync(path.join(out, 'report.json'), 'utf8'))).toMatchObject({
      exit: 0,
    });
    expect(readRows(readFileSync(path.join(out, 'rows.tsv'), 'utf8')).length).toBe(102);
    for (const file of ['report.md', 'report.json'])
      expect(readFileSync(path.join(out, file), 'utf8')).not.toMatch(/MjAwMDAxMDEwMDAwMDBf/);
  });

  it('exits 2 when --out cannot be written, the report still printed', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const file = path.join(scratch, 'a-file');
    writeFileSync(file, '');
    const { status, stdout } = await cliAsync([
      '--a',
      a.origin,
      '--b',
      b.origin,
      '--corpus',
      corpus([demoCase({ followUps: [] })]),
      '--out',
      path.join(file, 'out'),
      '--redact',
    ]);
    expect(stdout).toContain('- Error: --out not written: ENOTDIR');
    expect(stdout).toContain('- Exit: 2');
    expect(status).toBe(2);
  });

  it('exits 3 on misuse: a flag twice, an unknown one, no value, a loose tolerance, an unknown family, llp or expect, golden without routes, golden with --expect information', () => {
    const base = ['--a', 'http://127.0.0.1:9', '--b', 'http://127.0.0.1:9'];
    for (const args of [
      [...base, '--a', 'http://127.0.0.1:9'],
      [...base, '--nope'],
      [...base, '--golden'],
      [...base, '--tolerance', '1e-9'],
      [...base, '--family', 'nope'],
      [...base, '--llp', 'sometimes'],
      [...base, '--llp', 'information'],
      [...base, '--golden', 'golden.tsv'],
      [...base, '--golden', 'golden.tsv', '--llp', 'information'],
      [...base, '--expect', 'sometimes'],
      [...base, '--expect', 'information', '--golden', 'golden.tsv', '--routes', 'routes.tsv'],
      ['--a', 'ftp://x', '--b', 'http://127.0.0.1:9'],
      ['--a', 'http://127.0.0.1:9'],
    ])
      expect(cli(args).status).toBe(3);
  });

  it('names the flag whose file is missing, and the bodyFile a case lacks', async () => {
    const missing = cli([
      '--a',
      'http://127.0.0.1:9',
      '--b',
      'http://127.0.0.1:9',
      '--corpus',
      corpus([]),
      '--golden',
      path.join(scratch, 'no-golden.tsv'),
      '--routes',
      path.join(scratch, 'no-routes.tsv'),
    ]);
    expect(missing.stderr).toContain('replay.ts: --golden no-golden.tsv cannot be read (ENOENT)');
    expect(missing.status).toBe(2);
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const { report } = await run(
      a,
      b,
      corpus([
        demoCase({
          submit: { method: 'POST', path: '/AnalysisService/identifiers/', bodyFile: 'none.txt' },
        }),
      ])
    );
    expect(report.cases[0]?.error).toBe('bodyFile none.txt is not in the corpus inputs (ENOENT)');
    // Each is misuse (Usage), which the command line exits 3 on. Seen failing (the
    // review of #1534): each thrown as a plain failure.
    const llpAlone = replay({ a: a.origin, b: b.origin, corpus: corpus([]), llp: 'information' });
    await expect(llpAlone).rejects.toThrow('--llp information needs --routes');
    await expect(llpAlone).rejects.toBeInstanceOf(Usage);
    const goldenAlone = replay({
      a: a.origin,
      b: b.origin,
      corpus: corpus([]),
      golden: demoGolden(),
    });
    await expect(goldenAlone).rejects.toThrow('--golden needs --routes');
    await expect(goldenAlone).rejects.toBeInstanceOf(Usage);
    const expectInformation = replay({
      a: a.origin,
      b: b.origin,
      corpus: corpus([]),
      golden: demoGolden(),
      routes: routesFile(),
      expect: 'information',
    });
    await expect(expectInformation).rejects.toThrow(
      '--expect information is for two unfixed Javas'
    );
    await expect(expectInformation).rejects.toBeInstanceOf(Usage);
    // A case with interactors on needs the dump beside golden; one without does not.
    const interacting = corpus([
      demoCase({
        id: 'with-interactors',
        submit: {
          method: 'POST',
          path: '/AnalysisService/identifiers/projection?interactors=TRUE',
          bodyFile: 'demo.txt',
        },
        followUps: [],
      }),
    ]);
    const gated = { a: a.origin, b: b.origin, golden: demoGolden(), routes: routesFile() };
    const before = a.requests.length;
    const noDump = replay({ ...gated, corpus: interacting });
    await expect(noDump).rejects.toThrow(
      '--golden needs --dump for a case with interactors on (with-interactors)'
    );
    await expect(noDump).rejects.toBeInstanceOf(Usage);
    expect(a.requests).toHaveLength(before);
    // On the command line it is misuse, exit 3, as the contract says, not an error (2).
    // Seen failing (the periodic review of 25 Dec 2026): exit 2.
    const misuse = cli([
      '--a',
      a.origin,
      '--b',
      b.origin,
      '--corpus',
      interacting,
      '--golden',
      demoGolden(),
      '--routes',
      routesFile(),
    ]);
    expect(misuse.stderr).toContain('--golden needs --dump for a case with interactors on');
    expect(misuse.status).toBe(3);
    expect(a.requests).toHaveLength(before);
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

  it('leaves out each case --except names, given more than once, and the report lists them (T008)', async () => {
    const [a, b] = [await started({ side: 1 }), await started({ side: 2 })];
    const dir = corpus([
      demoCase({ followUps: [] }),
      demoCase({ id: 'left', followUps: [] }),
      demoCase({ id: 'out', family: 'token', followUps: [] }),
    ]);
    const { report } = await run(a, b, dir, { except: ['left', 'out'] });
    expect(verdicts(report.cases)).toEqual(['demo pass']);
    expect(a.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
    expect(report.run.except).toEqual(['left', 'out']);
    expect(reportMarkdown(report)).toContain('- Left out (--except): left, out');
    expect(report.exit).toBe(0);
    // A case of a family the run does not pick may be named: one list for a
    // run made family by family.
    const picked = await run(a, b, dir, { families: ['identifiers'], except: ['out'] });
    expect(verdicts(picked.report.cases)).toEqual(['demo pass', 'left pass']);
    // Nothing left out: the report says so.
    expect(reportMarkdown((await run(a, b, dir)).report)).toContain('- Left out (--except): none');
    // On the command line, more than once.
    const { status, stdout } = await cliAsync([
      '--a',
      a.origin,
      '--b',
      b.origin,
      '--corpus',
      dir,
      '--except',
      'left',
      '--except',
      'out',
    ]);
    expect(stdout).toContain('- Left out (--except): left, out');
    expect(stdout).toContain('- identifiers/demo: pass');
    expect(stdout).not.toContain('/left:');
    expect(status).toBe(0);
  });

  it('exits 2 when --except names a case the corpus lacks, or one --only names too (T008)', () => {
    const dir = corpus([demoCase({ followUps: [] })]);
    const base = ['--a', 'http://127.0.0.1:9', '--b', 'http://127.0.0.1:9', '--corpus', dir];
    const lacking = cli([...base, '--except', 'x', '--except', 'y']);
    expect(lacking.stderr).toContain('no case x, y in the corpus');
    expect(lacking.status).toBe(2);
    const both = cli([...base, '--only', 'demo', '--except', 'demo']);
    expect(both.stderr).toContain('--only and --except both name demo');
    expect(both.status).toBe(2);
    // --only, unlike --except, names a case of the families picked.
    const other = cli([
      ...base.slice(0, 5),
      corpus([demoCase({ followUps: [] }), demoCase({ id: 'elsewhere', family: 'token' })]),
      '--family',
      'identifiers',
      '--only',
      'elsewhere',
    ]);
    expect(other.stderr).toContain('no case elsewhere in the corpus');
    expect(other.status).toBe(2);
  });
});
