// @vitest-environment node
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { replay } from '../analysis-gateway/replay/replay.ts';
import { readData } from './core/data.ts';
import type { DataState } from './data-state.ts';
import { readDataFile } from './data-file.ts';
import { AnalysisPool } from './pool.ts';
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
const scratch = mkdtempSync(join(tmpdir(), 'analysis-node-identifiers-'));

let pool: AnalysisPool;
const servers: Server[] = [];
const bases: string[] = [];
const folders: string[] = [];
const stores: ResultStore[] = [];

beforeAll(async () => {
  const source = await readDataFile(FIXTURE);
  const data = readData(source, 99);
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

  it('analyses again, under a new token, an input whose file was removed by hand', async () => {
    const before = result((await post('GENE1')).body).summary.token;
    const name = tokenName(before).name;
    for (const file of readdirSync(folders[0] ?? '').filter((f) => f.startsWith(`${name}.`)))
      rmSync(join(folders[0] ?? '', file));
    const after = await post('GENE1');
    expect(after.status).toBe(200);
    expect(result(after.body).summary.token).not.toBe(before);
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
    ['?pageSize=5', 501],
  ])('answers %s with %i', async (query, status) => {
    expect((await post('P00001', query)).status).toBe(status);
  });

  it('answers an empty body with Spring’s 400, and the parser’s errors in Java’s envelope', async () => {
    expect((await post('')).status).toBe(400);
    const parsed = await post('#a\tb\nP00001\t1\t2');
    expect(parsed.status).toBe(400);
    expect(JSON.parse(parsed.body)).toMatchObject({ code: 400, reason: 'Bad Request' });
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
