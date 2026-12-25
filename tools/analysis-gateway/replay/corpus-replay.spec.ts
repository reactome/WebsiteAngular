// @vitest-environment node
//
// The whole corpus through replay.ts (the second review of 24 Dec 2026, A-H1),
// against two stub AnalysisServices on loopback and the real fixture server,
// never a real service. The run is made once for its rows.tsv, again with
// those rows and their TOTAL-importable as T007's dump (--dump), golden is
// built from that run's rows by golden.ts, and the run is made again against
// that golden, with --routes, as the release step and the parity run make it: it
// must exit 0, no case an error ("golden holds no row"), and no statistic
// missing from golden. So every case whose answers carry statistics downloads
// what rowsOf needs, or says why golden does not judge it.
//
// The stubs answer each operation as the services would for the corpus's
// cases, all from the replay's recorded demo answers (fixtures/), with the
// statistics set to golden's own values for the demo's n, p and k, so that
// only what the corpus lacks can fail. `url-allowlist-empty` is left out: it
// runs alone, with the allowlist empty (T045).
//
// Seen failing on the corpus as #1525 left it: first on rows.underived (seven
// cases with statistics and no found mapping download), and, that check taken
// out, on twelve cases "golden holds no row". And with each of these undone in a
// saved copy: a species case's found
// mapping download; same-input-twice's result.json; the import cases'
// `golden: "imported"`; the human pass on a report submission (the
// report-*-not-held cases 403).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, get, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { humanPass } from '../human-pass.ts';
import { decompressed, isObject, type Json } from './compare.ts';
import { startFixtureServer, type FixtureServer } from './fixture-server.ts';
import { golden, goldenTsv, readRows } from './golden.ts';
import { readCorpus, replay, type Replay, rowsOf, rowsTsv } from './replay.ts';

const HERE = import.meta.dirname;
const CORPUS = path.join(HERE, 'corpus');
const SECRET = 'corpus-replay-test-secret';
/** The recorded token, replaced by each stub's own. */
const RECORDED = 'MjAwMDAxMDEwMDAwMDBfMA%3D%3D';
const JSON_TYPE = 'application/json;charset=UTF-8';

type Obj = { [key: string]: Json };
const objects = (value: Json | undefined): Obj[] =>
  Array.isArray(value) ? value.filter((item): item is Obj => isObject(item)) : [];

const fixture = (name: string) => readFileSync(path.join(HERE, 'fixtures', name));
const storedValue = decompressed(fixture('demo.result.json.gz'));
const projectionValue = JSON.parse(fixture('demo.projection.json').toString('utf8')) as Json;
if (!isObject(storedValue) || !isObject(projectionValue)) throw new Error('no demo answers');
const stored: Obj = storedValue;
const projection: Obj = projectionValue;
// Eight pathways are enough to judge the corpus by, and keep two runs of it quick.
stored['pathways'] = objects(stored['pathways']).slice(0, 8);
const kept = new Set(objects(stored['pathways']).map((p) => p['stId']));
projection['pathways'] = objects(projection['pathways']).filter((p) => kept.has(p['stId']));

/**
 * A found mapping download for `resource` (TOTAL: every resource) from the
 * stored entities, with Java's header: only TOTAL's names each row's resource.
 */
function mapping(resource: string): string {
  const total = resource === 'TOTAL';
  const rows = new Set<string>();
  for (const pathway of objects(stored['pathways'])) {
    const data = pathway['data'];
    for (const entity of objects(isObject(data) ? data['entities'] : undefined))
      for (const main of objects(entity['mapsTo'])) {
        const [id, of] = [String(main['id']), String(main['resource'])];
        if (total || of === resource) rows.add(`${id},${id}${total ? `,${of}` : ''}`);
      }
  }
  const head = `Submitted identifier,Found identifier${total ? ',Resource' : ''}`;
  return [head, ...rows].join('\n') + '\n';
}

// Golden's values for the demo's own n, p and k, written into every answer.
const truth = new Map(
  golden(
    readRows(rowsTsv(rowsOf('demo', stored, new Map([['TOTAL', mapping('TOTAL')]])).rows))
  ).map((row) => [
    `${row.stId} ${row.resource}`,
    { pValue: Number(row.pValue), fdr: Number(row.fdr) },
  ])
);
const valueOf = (stId: Json | undefined, resource: Json | undefined) => {
  const value = truth.get(`${String(stId)} ${String(resource)}`);
  if (!value) throw new Error('a demo statistic golden has not');
  return value;
};
for (const pathway of objects(stored['pathways'])) {
  const data = pathway['data'];
  for (const row of objects(isObject(data) ? data['statistics'] : undefined)) {
    const { pValue, fdr } = valueOf(pathway['stId'], row['resource']);
    Object.assign(row, { entitiesPValue: pValue, entitiesFDR: fdr });
  }
}
for (const pathway of objects(projection['pathways'])) {
  const entities = pathway['entities'];
  if (isObject(entities)) Object.assign(entities, valueOf(pathway['stId'], entities['resource']));
}

/** A pathways CSV for `resource`, from the stored statistics. */
function pathwaysCsv(resource: string): string {
  const lines = ['Pathway identifier,Entities pValue,Entities FDR'];
  for (const pathway of objects(stored['pathways'])) {
    const data = pathway['data'];
    for (const row of objects(isObject(data) ? data['statistics'] : undefined))
      if (row['resource'] === resource)
        lines.push(
          `${String(pathway['stId'])},${String(row['entitiesPValue'])},${String(row['entitiesFDR'])}`
        );
  }
  return `${lines.join('\n')}\n`;
}

/** Each pathway's one route, flagged as the stored result flags it. */
const routes = [
  'stId\troute\tllp',
  ...objects(stored['pathways']).map(
    (p) => `${String(p['stId'])}\tR-HSA-1;${String(p['stId'])}\t${String(p['llp'])}`
  ),
].join('\n');

/** The status of a URL a service fetches: 0 when it does not answer in time. */
function fetched(url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve) => {
    const req = get(url, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
      );
    });
    req.setTimeout(1000, () => req.destroy());
    req.on('error', () => resolve({ status: 0, body: '' }));
  });
}

/** What a token not held answers, as analysis-core's Tokenizer reads it: 400, 404 or 410. */
function notHeld(given: string): number {
  const name = Buffer.from(decodeURIComponent(given), 'base64').toString('latin1');
  const date = /^(\d{4})(\d{2})(\d{2})\d{6}_\d+$/.exec(name);
  if (!date) return 400;
  const [, y, m, d] = date.map(Number);
  const age = Date.now() - new Date(y ?? 0, (m ?? 1) - 1, d).getTime();
  return age > 7 * 86_400_000 ? 404 : 410;
}

/** A stub service: its origin, the report requests it was sent and whether each had a cookie. */
interface Stub {
  origin: string;
  reports: { url: string; cookie: boolean }[];
  close: () => Promise<void>;
}

async function stubService(side: number): Promise<Stub> {
  const token = encodeURIComponent(Buffer.from(`20000101000000_${side}`).toString('base64'));
  const filled = (value: Json) => JSON.stringify(value).replaceAll(RECORDED, token);
  /** The token's answer, paged and filtered by p-value as asked; or nothing found. */
  const analysis = (query: URLSearchParams, nothing = false) => {
    const answer = JSON.parse(filled(projection)) as Obj;
    let pathways = objects(answer['pathways']);
    const limit = query.get('pValue');
    if (limit !== null)
      pathways = pathways.filter((p) => {
        const entities = p['entities'];
        return isObject(entities) && Number(entities['pValue']) <= Number(limit);
      });
    const size = query.get('pageSize');
    if (size !== null) {
      const page = Number(query.get('page') ?? '1');
      pathways = pathways.slice((page - 1) * Number(size), page * Number(size));
    }
    answer['pathways'] = nothing ? [] : pathways;
    return JSON.stringify(answer);
  };
  const reports: Stub['reports'] = [];
  const handle = async (req: IncomingMessage, res: ServerResponse, body: string) => {
    const { pathname: at, searchParams: query } = new URL(req.url ?? '/', 'http://stub.invalid');
    const send = (status: number, type: string, text: string | Buffer) =>
      res.writeHead(status, { 'Content-Type': type }).end(text);
    const json = (status: number, text: string) => send(status, JSON_TYPE, text);
    const error = (status: number) => json(status, `{"code":${status},"reason":"stub"}`);
    const csv = (text: string) => send(200, 'text/csv;charset=UTF-8', text);
    if (at === '/health') return json(200, '{"ok":true}');
    const op = at.replace(/^\/AnalysisService/, '');
    if (op === '/database/version')
      return req.headers.accept === 'image/png' ? error(406) : send(200, 'text/plain', '99');
    if (op === '/database/name') return send(200, 'text/plain', 'reactome');
    if (op.startsWith('/report/')) {
      reports.push({ url: op, cookie: req.headers.cookie !== undefined });
      // The gateways check a report request's human pass before anything else.
      if (humanPass(req.headers.cookie, SECRET) !== 'valid') return send(403, 'text/html', 'human');
    }
    let input = body;
    if (req.method === 'POST') {
      if (/^\/(?:identifiers|mapping|import)\/(?:form\/)?(?:projection\/)?url/.test(op)) {
        const answer = await fetched(body.trim());
        if (answer.status === 0) return error(504);
        if (answer.status >= 500) return error(502);
        if (answer.status !== 200) return error(400);
        input = answer.body;
      }
      if (input.trim() === '') return error(400);
      if (op.startsWith('/mapping/')) return json(200, '[{"identifier":"P1","mapsTo":[]}]');
      if (op.startsWith('/import/') && !op.startsWith('/import/form')) {
        try {
          JSON.parse(input);
        } catch {
          return error(400);
        }
      }
      // An import is answered as Java's ImporterController answers it: the summary alone.
      if (op.startsWith('/import/'))
        return json(200, JSON.stringify({ token, projection: true, type: 'OVERREPRESENTATION' }));
      if (op.startsWith('/identifiers/'))
        return json(200, analysis(query, input.includes('CORPUS-NOT-FOUND')));
    }
    if (/^\/(?:identifier|species)\//.test(op)) {
      if (query.get('resource') === 'NOT_A_RESOURCE') return error(400);
      if (op.endsWith('/999999999')) return error(404);
      return json(200, analysis(query, op.includes('CORPUS-NOT-FOUND')));
    }
    const held = /^\/(token|download|report)\/([^/]+)(.*)$/.exec(op);
    if (!held) return error(404);
    const [, kind, given = '', rest = ''] = held;
    if (given !== token) return error(notHeld(given));
    if (kind === 'report') return send(200, 'application/pdf', '%PDF-1.4 stub');
    if (kind === 'token') {
      if (query.get('resource') === 'NOT_A_RESOURCE') return error(400);
      if (rest === '') return json(200, analysis(query));
      const stId = /^\/found\/[^/]+\/([^/]+)$/.exec(rest)?.[1];
      // A pathway not in the result: one of another species.
      if (stId !== undefined && !stId.startsWith('R-HSA-')) return error(404);
      return json(200, JSON.stringify({ text: rest }));
    }
    if (rest === '/result.json.gz')
      return send(200, 'application/x-gzip', gzipSync(filled(stored)));
    if (rest === '/result.json') return json(200, filled(stored));
    const found = /^\/entities\/found\/([^/]+)\//.exec(rest)?.[1];
    if (found) return csv(mapping(found));
    if (rest.startsWith('/entities/notfound/')) return csv('Not found\n');
    const pathways = /^\/pathways\/([^/]+)\//.exec(rest)?.[1];
    return pathways ? csv(pathwaysCsv(pathways)) : error(404);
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
    reports,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

let scratch: string;
let stubs: Stub[];
let fixtureServer: FixtureServer;
beforeAll(async () => {
  scratch = mkdtempSync(path.join(tmpdir(), 'corpus-replay-'));
  stubs = [await stubService(1), await stubService(2)];
  fixtureServer = await startFixtureServer(path.join(CORPUS, 'inputs'));
});
afterAll(async () => {
  await Promise.all([...stubs.map((s) => s.close()), fixtureServer.close()]);
  rmSync(scratch, { recursive: true, force: true });
});

/** The whole corpus but the case that runs alone with the allowlist empty. */
const only = readCorpus(CORPUS)
  .map((kase) => kase.id)
  .filter((id) => id !== 'url-allowlist-empty');

const runCorpus = (more: { golden?: string; dump?: string } = {}): Promise<Replay> => {
  const [a, b] = stubs;
  const routesFile = path.join(scratch, 'routes.tsv');
  writeFileSync(routesFile, `${routes}\n`);
  return replay({
    a: a?.origin ?? '',
    b: b?.origin ?? '',
    corpus: CORPUS,
    only,
    fixture: fixtureServer.origin,
    humanSecret: SECRET,
    routes: routesFile,
    timeout: 10_000,
    ...more,
  });
};

/** Each case that did not pass, with its error or its differences. */
const failures = ({ report }: Replay) =>
  report.cases
    .filter((c) => c.verdict !== 'pass')
    .map(
      (c) =>
        `${c.id} ${c.verdict}: ${c.error ?? c.differences.map((d) => `${d.side ?? ''} ${d.rule} ${d.at} ${String(d.a)} | ${String(d.b)}`).join('; ')}`
    );

describe('the whole corpus through the replay', () => {
  it('passes against golden built from its own rows: every case with statistics judged, or said why not', async () => {
    const first = await runCorpus();
    expect(failures(first)).toEqual([]);
    expect(first.report.rows.underived).toEqual([]);
    // T007's dump stands in: the run's own rows, and TOTAL's again as
    // TOTAL-importable, which the stubs answer an importable-only read with.
    // Every stub pathway has entities found, and no identifier is unshown.
    const dump = path.join(scratch, 'dump');
    mkdirSync(dump);
    const importable = first.rows
      .filter((row) => row[2] === 'TOTAL')
      .map(([c = '', s = '', , ...rest]) => [c, s, 'TOTAL-importable', ...rest]);
    writeFileSync(
      path.join(dump, 'stats.tsv'),
      rowsTsv([...first.rows, ...importable])
        .split('\n')
        .map((line, i) => (line === '' ? line : `${line}\t${i === 0 ? 'entities' : '1'}`))
        .join('\n')
    );
    writeFileSync(path.join(dump, 'unplaced.tsv'), 'case\tresource\tid\n');
    const checked = await runCorpus({ dump });
    expect(failures(checked)).toEqual([]);
    expect(checked.report.rows.dump).toEqual({
      cases: new Set(first.rows.map(([kase]) => kase)).size,
      rows: first.rows.length + importable.length,
      agree: first.rows.length,
      interactorOnly: 0,
      unplaced: 0,
    });
    const goldenFile = path.join(scratch, 'golden.tsv');
    writeFileSync(goldenFile, goldenTsv(golden(readRows(rowsTsv(checked.rows)))));

    const judged = await runCorpus({ golden: goldenFile, dump });
    expect(failures(judged)).toEqual([]);
    expect(judged.report.errors).toEqual([]);
    expect(judged.report.exit).toBe(0);
    // T007 checks the n derivation on species comparison: each species case has rows.
    const cases = new Set(judged.rows.map(([kase]) => kase));
    for (const id of ['species-mouse', 'species-plasmodium', 'species-yeast'])
      expect(cases.has(id)).toBe(true);
    // What golden did not judge is said, never passed in silence.
    const notJudged = (id: string) => judged.report.cases.find((c) => c.id === id)?.notJudged;
    expect(notJudged('gsa-import-form')).toEqual([expect.stringMatching(/^an imported result/)]);
    // An importable-only answer is judged against TOTAL-importable (T007).
    expect(notJudged('downloads')).toEqual([]);
    expect(judged.report.goldenJudged).toBeGreaterThan(0);
    // Every report request is signed: the report-*-not-held submissions reached the
    // service, and had its 404 and 410 (each case's expect), not the human check's 403.
    expect(stubs.flatMap((stub) => stub.reports).every((r) => r.cookie)).toBe(true);
    expect(
      judged.report.cases.filter((c) => c.family === 'report').map((c) => `${c.id} ${c.verdict}`)
    ).toEqual(['report-old-not-held pass', 'report-recent-not-held pass', 'report pass']);
  }, 240_000);
});
