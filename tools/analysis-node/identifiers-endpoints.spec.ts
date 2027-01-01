// @vitest-environment node
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { replay } from '../analysis-gateway/replay/replay.ts';
import { readData } from './core/data.ts';
import type { DataState } from './data-state.ts';
import { readDataFile } from './data-file.ts';
import type { AnalysisData } from './core/data.ts';
import { AnalysisPool, PoolUnavailable } from './pool.ts';
import { ResultStore } from './results.ts';
import { app } from './server.ts';
import { doubleWithDefault } from './spring.ts';
import { tokenName } from '../content-node/analysis-token.ts';

/**
 * `POST /identifiers/projection` (spec 040 T033b, contracts/operations.md 6)
 * over HTTP, on the exporter's fixture (deploy/analysis-export, FlatTest):
 * P00001 and P00002 human (UniProt), Q00005 P00001's mouse orthologue,
 * GENE1 an HGNC name of P00001, ChEBI 15377 with no species; pathways
 * R-HSA-1 to R-HSA-3 (R-HSA-2 in disease) and R-MMU-10. Each answer runs
 * through the worker pool and the results folder; two services, each with a
 * folder of its own, are the replay's two sides.
 */
const FIXTURE = join(__dirname, '../../deploy/analysis-export/src/test/resources/fixture.flat');
const CORPUS = join(__dirname, '../analysis-gateway/replay/corpus');
const RECORDED = join(__dirname, '../analysis-types/recorded');
const scratch = mkdtempSync(join(tmpdir(), 'analysis-node-identifiers-'));

let pool: AnalysisPool;
let data: AnalysisData;
const servers: Server[] = [];
const bases: string[] = [];
const folders: string[] = [];
const stores: ResultStore[] = [];

beforeAll(async () => {
  const source = await readDataFile(FIXTURE);
  data = readData(source, 99);
  pool = new AnalysisPool(source, 99, { size: 1 });
  await pool.ready;
  for (const side of ['a', 'b']) {
    const folder = mkdtempSync(join(scratch, `${side}-`));
    const results = await ResultStore.open(folder, 1_000_000);
    const state: DataState = { kind: 'ready', data, analyses: { pool, results } };
    await new Promise<void>((resolve) => {
      const server = app(() => state).listen(0, '127.0.0.1', () => resolve());
      servers.push(server);
    });
    bases.push(`http://127.0.0.1:${(servers.at(-1)?.address() as AddressInfo).port}`);
    folders.push(folder);
    stores.push(results);
  }
});
afterAll(async () => {
  await Promise.all(servers.map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
  await pool.close();
  rmSync(scratch, { recursive: true, force: true });
});

const post = async (body: string, query = '', base = bases[0]) => {
  const response = await fetch(`${base}/AnalysisService/identifiers/projection${query}`, {
    method: 'POST',
    body,
    headers: { 'content-type': 'text/plain' },
  });
  return {
    status: response.status,
    type: response.headers.get('content-type'),
    body: await response.text(),
  };
};

interface Result {
  summary: Record<string, unknown> & { token: string };
  pathways: { stId: string; species: { dbId: number }; entities: Record<string, unknown> }[];
  resourceSummary: { resource: string; pathways: number; filtered: number }[];
  pathwaysFound: number;
  identifiersNotFound: number;
}
const result = (body: string) => JSON.parse(body) as Result;

describe('POST /identifiers/projection', () => {
  it('analyses posted text, and answers as Java writes it', async () => {
    const { status, type, body } = await post('P00001\nQ00005\nNOPE');
    expect([status, type]).toEqual([200, 'application/json;charset=UTF-8']);
    const { token } = result(body).summary;
    expect(body).toBe(
      `{"summary":{"token":"${token}","projection":true,"interactors":false,"type":"OVERREPRESENTATION",` +
        '"sampleName":"","text":true,"includeDisease":true},"expression":{"columnNames":[]},' +
        '"identifiersNotFound":1,"pathwaysFound":3,"pathways":[' +
        '{"stId":"R-HSA-3","dbId":3,"name":"Pathway R-HSA-3","species":{"dbId":48887,"taxId":"9606","name":"Homo sapiens"},"llp":true,' +
        '"entities":{"resource":"TOTAL","total":1,"found":1,"ratio":0.25,"pValue":0.4375,"fdr":0.9375,"exp":[]},' +
        '"reactions":{"resource":"TOTAL","total":1,"found":1,"ratio":0.3333333333333333},"inDisease":false},' +
        '{"stId":"R-HSA-2","dbId":2,"name":"Pathway R-HSA-2","species":{"dbId":48887,"taxId":"9606","name":"Homo sapiens"},"llp":false,' +
        '"entities":{"resource":"TOTAL","total":2,"found":1,"ratio":0.5,"pValue":0.75,"fdr":0.9375,"exp":[]},' +
        '"reactions":{"resource":"TOTAL","total":2,"found":1,"ratio":0.6666666666666666},"inDisease":true},' +
        '{"stId":"R-HSA-1","dbId":1,"name":"Pathway R-HSA-1","species":{"dbId":48887,"taxId":"9606","name":"Homo sapiens"},"llp":false,' +
        '"entities":{"resource":"TOTAL","total":3,"found":1,"ratio":0.75,"pValue":0.9375,"fdr":0.9375,"exp":[]},' +
        '"reactions":{"resource":"TOTAL","total":2,"found":1,"ratio":0.6666666666666666},"inDisease":false}],' +
        '"resourceSummary":[{"resource":"TOTAL","pathways":3,"filtered":3},{"resource":"UNIPROT","pathways":3,"filtered":3}],' +
        '"speciesSummary":[{"dbId":48887,"taxId":"9606","name":"Homo sapiens","pathways":3,"filtered":3}],' +
        '"warnings":["Missing header. Using a default one."]}'
    );
  });

  it('mints a token content-node reads, in analysis-core’s format', async () => {
    const { token } = result((await post('P00002')).body).summary;
    expect(token).toMatch(/^[A-Za-z0-9]+(%3D)*$/);
    expect(tokenName(token).name).toMatch(/^\d{14}_\d+$/);
  });

  it('gives the same input its earlier token back, and another input a new one', async () => {
    const first = result((await post('P00001 P00002')).body).summary.token;
    expect(result((await post('P00001 P00002')).body).summary.token).toBe(first);
    expect(result((await post('P00001 P00002', '?interactors=true')).body).summary.token).not.toBe(
      first
    );
    expect(result((await post('P00002 P00001')).body).summary.token).not.toBe(first);
  });

  it('answers the same input with the first submission’s summary, filtered as the second asks', async () => {
    const first = result((await post('# sample\nP00001\nQ00005')).body);
    expect(first.summary['includeDisease']).toBe(true);
    const again = result((await post('# sample\nP00001\nQ00005', '?includeDisease=false')).body);
    // AnalysisHelper.analyse answers the stored result, with its own summary.
    expect(again.summary).toEqual(first.summary);
    expect(again.pathways.map((p) => p.stId)).toEqual(['R-HSA-3', 'R-HSA-1']);
  });

  // Java's in-memory map gives the old token back and analyses again; the store
  // cannot know an evicted name's key, so a new one (documentation/declared-differences.md).
  it('analyses again, under a new token, an input whose file was removed by hand', async () => {
    const before = result((await post('GENE1')).body).summary.token;
    const name = tokenName(before).name;
    for (const file of readdirSync(folders[0] ?? '').filter((f) => f.startsWith(`${name}.`)))
      rmSync(join(folders[0] ?? '', file));
    const after = await post('GENE1');
    expect(after.status).toBe(200);
    expect(result(after.body).summary.token).not.toBe(before);
  });

  /** The held file for a token, in side a's folder. */
  const fileOf = (token: string) => {
    const name = tokenName(token).name;
    const file = readdirSync(folders[0] ?? '').find((f) => f.startsWith(`${name}.`));
    if (!file) throw new Error(`no file for ${name}`);
    return join(folders[0] ?? '', file);
  };

  it('analyses again a held file it cannot read, and stops holding it', async () => {
    // As Java's AnalysisHelper.analyse, which analyses again on any failure to read it back.
    const before = result((await post('P00002 GENE1')).body).summary.token;
    const file = fileOf(before);
    writeFileSync(file, '{"format":0}');
    const after = await post('P00002 GENE1');
    expect(after.status).toBe(200);
    const token = result(after.body).summary.token;
    expect(token).not.toBe(before);
    expect(readdirSync(folders[0] ?? '').map((f) => join(folders[0] ?? '', f))).not.toContain(file);
    expect(result((await post('P00002 GENE1')).body).summary.token).toBe(token);
  });

  // Root reads a file whatever its mode, so the case means nothing there.
  it.skipIf(process.getuid?.() === 0)(
    'analyses again a held file the folder will not let it read, and stops holding it',
    async () => {
      // The periodic review of 31 Dec 2026 (c): a read failure other than a
      // missing file (EACCES here) was the service's 500, and stuck, as each
      // find() kept the result the most recently used. Java's analyse
      // analyses again on any failure to read the result back.
      const before = result((await post('P00001 Q00005')).body).summary.token;
      const file = fileOf(before);
      chmodSync(file, 0o000);
      const after = await post('P00001 Q00005');
      expect(after.status).toBe(200);
      const token = result(after.body).summary.token;
      expect(token).not.toBe(before);
      expect(readdirSync(folders[0] ?? '').map((f) => join(folders[0] ?? '', f))).not.toContain(
        file
      );
      expect(result((await post('P00001 Q00005')).body).summary.token).toBe(token);
    }
  );

  // #1570's review: only a file that is itself unusable is discarded. A failure
  // of the moment (EMFILE under load), or this service's own bug, is its 500,
  // and the result stays held for whoever holds its token.
  for (const [what, failure] of [
    ['too many open files (EMFILE)', Object.assign(new Error('EMFILE'), { code: 'EMFILE' })],
    ['its own bug (a TypeError)', new TypeError('not a function')],
  ] as const)
    it(`answers a held result's read failing for ${what} with its 500, and keeps it`, async () => {
      const input = `P00002 Q00005 ${what.length}`;
      const before = result((await post(input)).body).summary.token;
      const file = fileOf(before);
      const store = stores[0];
      if (!store) throw new Error('no store');
      const read = store.read;
      store.read = () => Promise.reject(failure);
      try {
        expect((await post(input)).status).toBe(500);
      } finally {
        store.read = read;
      }
      expect(readFileSync(file).byteLength).toBeGreaterThan(0);
      expect(result((await post(input)).body).summary.token).toBe(before);
    });

  it('does not answer a result of another release', async () => {
    const before = result((await post('Q00005 GENE1')).body).summary.token;
    const file = fileOf(before);
    const stored = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    writeFileSync(file, JSON.stringify({ ...stored, release: 98 }));
    const after = await post('Q00005 GENE1');
    expect(after.status).toBe(200);
    expect(result(after.body).summary.token).not.toBe(before);
  });

  it('keeps an expression bound of -0.0 when the result is read back', async () => {
    const input = '#id\tA\nP00001\t-0\nP00002\t1';
    expect((await post(input)).body).toContain('"min":-0.0');
    expect((await post(input)).body).toContain('"min":-0.0');
  });

  it('joins a repeated String parameter with commas, as Spring binds a String[] to a String', async () => {
    const body = 'P00001\nQ00005\nNOPE';
    const ids = async (query: string) =>
      result((await post(body, query)).body).pathways.map((p) => p.stId);
    const byPValue = await ids('');
    expect(await ids('?sortBy=NAME')).not.toEqual(byPValue);
    // NAME,NAME is no sort type: ENTITIES_PVALUE.
    expect(await ids('?sortBy=NAME&sortBy=NAME')).toEqual(byPValue);
    // DESC,DESC is not DESC.
    expect(await ids('?sortBy=NAME&order=DESC&order=DESC')).toEqual(await ids('?sortBy=NAME'));
    expect((await post(body, '?resource=UNIPROT&resource=NOPE')).status).toBe(400);
    const empty = await post(body, '?resource=&resource=');
    expect(empty.status).toBe(400);
    expect(JSON.parse(empty.body)).toMatchObject({ messages: ["',' is not a resource"] });
  });

  it('keeps only the target species’ pathways, though a small molecule is in every species', async () => {
    const { pathways } = result((await post('15377')).body);
    expect(pathways.map((p) => p.species.dbId)).toEqual(pathways.map(() => 48887));
  });

  it('filters, sorts and orders as asked', async () => {
    const body = 'P00001\nP00002';
    const all = result((await post(body)).body).pathways;
    const kept = all.filter((p) => Number(p.entities['pValue']) <= 0.5).map((p) => p.stId);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(all.length);
    expect(result((await post(body, '?pValue=0.5')).body).pathways.map((p) => p.stId)).toEqual(
      kept
    );
    const named = result((await post(body, '?sortBy=name&order=DESC&resource=uniprot')).body);
    expect(named.pathways.map((p) => p.stId)).toEqual(['R-HSA-3', 'R-HSA-2', 'R-HSA-1']);
    expect(named.pathways[0]?.entities['resource']).toBe('UNIPROT');
  });

  it.each([
    ['?interactors=%20', 400],
    ['?interactors=maybe', 400],
    ['?includeDisease=%20', 400],
    ['?importableOnly=x', 400],
    ['?pValue=abc', 400],
    // FR-024 (the corpus's identifier-wrong-resource): a resource that names none.
    ['?resource=NOT_A_RESOURCE', 400],
    // The Integers, as Spring binds an Integer (java-compat's springIntegerWithDefault).
    ['?pageSize=x', 400],
    ['?page=1.5', 400],
    ['?min=abc', 400],
    ['?max=2147483648', 400],
    ['?page=%20', 200],
    ['?pageSize=&pageSize=', 200],
  ])('answers %s with %i', async (query, status) => {
    expect((await post('P00001', query)).status).toBe(status);
  });

  // IdentifiersController's Integers (`required = false`, no default) and
  // AnalysisStoredResult.getResultSummary's page and filterPathways' size.
  it('pages and bounds the size as asked', async () => {
    const body = 'P00001\nQ00005\nNOPE';
    const ids = async (query: string) => {
      const answer = result((await post(body, query)).body);
      return [answer.pathwaysFound, answer.pathways.map((p) => p.stId)];
    };
    const all = ['R-HSA-3', 'R-HSA-2', 'R-HSA-1'];
    expect(await ids('')).toEqual([3, all]);
    expect(await ids('?pageSize=2&page=1')).toEqual([3, ['R-HSA-3', 'R-HSA-2']]);
    expect(await ids('?pageSize=2&page=2')).toEqual([3, ['R-HSA-1']]);
    // White space taken out, a `+` sign and Integer.decode's hex, as NumberUtils.parseNumber reads them.
    expect(await ids('?pageSize=%201%20&page=0x2')).toEqual([3, ['R-HSA-2']]);
    expect(await ids('?pageSize=1&page=%2B3')).toEqual([3, ['R-HSA-1']]);
    expect(await ids('?pageSize=1&page=0')).toEqual([3, all]);
    // 20 a page unless given.
    expect(await ids('?page=1')).toEqual([3, all]);
    // Entities in each pathway: 1, 2 and 3; both bounds, or neither.
    expect(await ids('?min=1&max=2')).toEqual([2, ['R-HSA-3', 'R-HSA-2']]);
    expect(await ids('?min=2')).toEqual([3, all]);
    expect(await ids('?max=1')).toEqual([3, all]);
  });

  // getResultSummary's loop starts at pageSize * (page - 1) in int arithmetic and
  // ends before min(pageSize * page, size); List.get of a negative index is Java's 500.
  it.each([
    ['a negative pageSize wrapping', '?pageSize=-2147483648&page=2', -2147483648],
    ['pageSize * (page - 1) past an int', '?pageSize=2&page=1073741825', -2147483648],
  ])('refuses a page starting before the first pathway (%s) with a 400', async (_, query, at) => {
    const answer = await post('P00001\nQ00005\nNOPE', query);
    expect(answer.status).toBe(400);
    expect(JSON.parse(answer.body)).toMatchObject({
      code: 400,
      messages: [`pageSize * (page - 1) is ${at}: a page cannot start before the first pathway`],
    });
  });

  it('answers no pathway, as Java, for a page that ends before it starts', async () => {
    // pageSize -5, page 2: from -5 to before -10, a loop that never runs.
    const answer = result((await post('P00001\nQ00005\nNOPE', '?pageSize=-5&page=2')).body);
    expect([answer.pathwaysFound, answer.pathways]).toEqual([3, []]);
  });

  it('accepts every recorded request’s parameters', async () => {
    const routes = ['expression', 'gene-names', 'metabolites', 'operations'].flatMap((name) =>
      (JSON.parse(readFileSync(join(RECORDED, `${name}.json`), 'utf8')) as { route: string }[]).map(
        ({ route }) => route
      )
    );
    const queries = routes
      .filter((route) => route.startsWith('POST /AnalysisService/identifiers/projection?'))
      .map((route) => route.slice(route.indexOf('?')));
    expect(queries).toHaveLength(4);
    for (const query of queries) expect((await post('P00001', query)).status).toBe(200);
  });

  it('answers an empty body with Spring’s 400, and the parser’s errors in Java’s envelope', async () => {
    expect((await post('')).status).toBe(400);
    const parsed = await post('#a\tb\nP00001\t1\t2');
    expect(parsed.status).toBe(400);
    expect(JSON.parse(parsed.body)).toMatchObject({ code: 400, reason: 'Bad Request' });
  });
});

describe('when the analyses cannot run', () => {
  const serve = async (state: DataState) => {
    const server = await new Promise<Server>((resolve) => {
      const started = app(() => state).listen(0, '127.0.0.1', () => resolve(started));
    });
    servers.push(server);
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  it('answers a pool that refuses the analysis with the service’s 503, and Retry-After', async () => {
    const results = await ResultStore.open(mkdtempSync(join(scratch, 'refused-')), 1_000_000);
    const refusing = {
      analyse: () => Promise.reject(new PoolUnavailable('64 analyses are waiting already')),
      close: () => Promise.resolve(),
      health: { available: true, workers: 1, waiting: 64 },
    };
    const base = await serve({ kind: 'ready', data, analyses: { pool: refusing, results } });
    const response = await fetch(`${base}/AnalysisService/identifiers/projection`, {
      method: 'POST',
      body: 'P00001',
      headers: { 'content-type': 'text/plain' },
    });
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('10');
    expect(JSON.parse(await response.text())).toMatchObject({
      code: 503,
      messages: ['64 analyses are waiting already'],
    });
  });

  it('answers 503 on a service started without its analyses', async () => {
    const base = await serve({ kind: 'ready', data });
    const response = await fetch(`${base}/AnalysisService/identifiers/projection`, {
      method: 'POST',
      body: 'P00001',
      headers: { 'content-type': 'text/plain' },
    });
    expect(response.status).toBe(503);
  });
});

describe('two requests for one input at once', () => {
  const serve = async (state: DataState) =>
    new Promise<string>((resolve) => {
      const server = app(() => state).listen(0, '127.0.0.1', () =>
        resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
      );
      servers.push(server);
    });

  // #1573's review: the other request's result gone or unreadable by the time it
  // is read, the input is put again, and answered under a token the store holds.
  it('puts the input again when what the other kept cannot be read', async () => {
    const results = await ResultStore.open(mkdtempSync(join(scratch, 'gone-')), 1_000_000);
    const put = results.put.bind(results);
    // A token in Java's format that the store does not hold (20261231000000_999).
    const elsewhere = 'MjAyNjEyMzEwMDAwMDBfOTk5';
    let first = true;
    results.put = async (key, bytes) => {
      if (!first) return put(key, bytes);
      first = false;
      return { token: elsewhere, wrote: false };
    };
    const base = await serve({ kind: 'ready', data, analyses: { pool, results } });
    const answer = await post('P00001\nQ00005', '', base);
    expect(answer.status).toBe(200);
    const { token } = result(answer.body).summary;
    expect(token).not.toBe(elsewhere);
    expect((await results.read(token)).byteLength).toBeGreaterThan(0);
  });

  // The periodic review of 31 Dec 2026 (c): the second's put gave the first's
  // token, but the second was answered with its own analysis, so its summary
  // (`includeDisease` here) was its own where a later read of the token gives
  // the first's. Java answers each its own, the last writer's kept (declared).
  it('are answered with what the first kept, as a later read of the token is', async () => {
    const results = await ResultStore.open(mkdtempSync(join(scratch, 'together-')), 1_000_000);
    // Each analysis waits until both have been asked for, so neither finds the other's result.
    let asked = 0;
    let both: () => void = () => undefined;
    const together = new Promise<void>((resolve) => (both = resolve));
    const gated = {
      analyse: async (request: Parameters<AnalysisPool['analyse']>[0]) => {
        asked += 1;
        if (asked === 2) both();
        await together;
        return pool.analyse(request);
      },
      close: () => Promise.resolve(),
      get health() {
        return pool.health;
      },
    };
    const base = await serve({ kind: 'ready', data, analyses: { pool: gated, results } });
    const input = 'P00002\nQ00005\nGENE1';
    const [a, b] = await Promise.all([
      post(input, '', base),
      post(input, '?includeDisease=false', base),
    ]);
    expect(asked).toBe(2);
    const later = result((await post(input, '', base)).body).summary;
    for (const answer of [a, b]) {
      expect(answer.status).toBe(200);
      expect(result(answer.body).summary).toEqual(later);
    }
  });
});

describe('a Double parameter, as Spring binds it', () => {
  // StringToNumberConverterFactory (an empty value null, else NumberUtils.parseNumber:
  // white space taken out, then Double.valueOf), then CustomNumberEditor on the values
  // joined (no text null), by the steps content-node measured for an Integer.
  it.each([
    [[], 1],
    [[''], 1],
    [['', '0.5'], null],
    [[' 0.5 '], 0.5],
    [['0 .5'], 0.5],
    // The first value converts with its white space taken out; the later ones are not read.
    [['0 .5', 'abc'], 0.5],
    [['0\u2003.5'], 0.5],
    [['1e-3'], 0.001],
    [[' '], null],
    [['abc'], undefined],
    [['abc', '0.5'], undefined],
  ])('reads %j as %s', (values, expected) => {
    expect(doubleWithDefault(values, 1)).toBe(expected);
  });
});

describe('the replay’s same-input-twice', () => {
  it('gives each side its first token back, through the server', async () => {
    const run = await replay({
      a: bases[0] ?? '',
      b: bases[1] ?? '',
      corpus: CORPUS,
      only: ['same-input-twice'],
      expect: 'information',
      timeout: 10_000,
    });
    const [kase] = run.report.cases;
    expect(kase?.error).toBeUndefined();
    expect(kase?.differences.filter((d) => d.rule === 'repeat')).toEqual([]);
    // One token a side: each side answered, and its repeat gave its first token back.
    expect(run.tokens).toHaveLength(2);
    expect(stores.every((store) => store.size > 0)).toBe(true);
  });
});
