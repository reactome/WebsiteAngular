// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readData } from './core/data.ts';
import type { DataState } from './data-state.ts';
import { readDataFile } from './data-file.ts';
import { AnalysisPool } from './pool.ts';
import { ResultStore, resultKey } from './results.ts';
import { app } from './server.ts';
import { decodeStored, encodeStored } from './stored-result.ts';
import { tokenFor, tokenNameAt } from '../java-compat/analysis-token.ts';

/**
 * The token reads, operations 21-27 (spec 040 T034, contracts/operations.md),
 * over HTTP on the exporter's fixture (deploy/analysis-export, FlatTest):
 * P00001 and P00002 human (UniProt), Q00005 P00001's mouse orthologue;
 * pathways R-HSA-1 to R-HSA-3 (human, 48887, taxonomy 9606; R-HSA-2 in
 * disease) and R-MMU-10 (mouse, 48892, 10090). Submitted unprojected, with
 * two identifiers not found, the result holds, by TOTAL p-value: R-MMU-10
 * (0.0), R-HSA-3 (0.7626953125), R-HSA-2 (0.96875), R-HSA-1 (0.984375).
 * The expected values are TokenController's and AnalysisStoredResult's
 * (analysis-service `9b147e1`, analysis-core `74e3ffe`), read from their
 * source.
 */
const FIXTURE = join(__dirname, '../../deploy/analysis-export/src/test/resources/fixture.flat');
const RECORDED = join(__dirname, '../analysis-types/recorded');
const scratch = mkdtempSync(join(tmpdir(), 'analysis-node-tokens-'));
const SUBMITTED = 'P00001\nP00002\nNOPE1\nNOPE2\nQ00005';

let pool: AnalysisPool;
let results: ResultStore;
let server: Server;
let base = '';
let token = '';
let analysed = '';

const ask = async (method: string, path: string, body?: string) => {
  const response = await fetch(`${base}/AnalysisService${path}`, {
    method,
    body: body ?? null,
    headers: body === undefined ? {} : { 'content-type': 'text/plain' },
  });
  return { status: response.status, body: await response.text() };
};
const get = (path: string) => ask('GET', path);
const post = (path: string, body: string) => ask('POST', path, body);
const json = async (path: string): Promise<unknown> => {
  const answer = await get(path);
  expect([path, answer.status]).toEqual([path, 200]);
  return JSON.parse(answer.body);
};
const stIds = (pathways: unknown) => (pathways as { stId: string }[]).map((p) => p.stId);

beforeAll(async () => {
  const source = await readDataFile(FIXTURE);
  const data = readData(source, 99);
  pool = new AnalysisPool(source, 99, { size: 1 });
  await pool.ready;
  results = await ResultStore.open(mkdtempSync(join(scratch, 'results-')), 1_000_000);
  const state: DataState = { kind: 'ready', data, analyses: { pool, results } };
  await new Promise<void>((resolve) => {
    server = app(() => state).listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const answer = await post('/identifiers/', SUBMITTED);
  analysed = answer.body;
  token = (JSON.parse(analysed) as { summary: { token: string } }).summary.token;
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.close();
  rmSync(scratch, { recursive: true, force: true });
});

describe('the token', () => {
  it('answers 21 with the stored result, as the analysis answered it', async () => {
    expect(await get(`/token/${token}`)).toEqual({ status: 200, body: analysed });
    // The same token spelt otherwise (decoded): the summary's is the one minted.
    const spelt = token.replaceAll('%3D', '=');
    expect((await json(`/token/${spelt}`)) as object).toMatchObject({ summary: { token } });
  });

  it('is 400 undecodable, 404 older than 7 days, 410 within them and not held', async () => {
    expect((await get('/token/%21%21%21%21')).status).toBe(400);
    expect((await get('/token/MjAyMDAxMDEwMDAwMDBfMQ%3D%3D')).status).toBe(404);
    const recent = tokenFor(tokenNameAt(new Date(Date.now() - 86_400_000), 1));
    for (const path of ['', '/resources', '/notFound', '/page/R-HSA-1', '/pathways/binned'])
      expect([path, (await get(`/token/${recent}${path}`)).status]).toEqual([path, 410]);
    expect((await get(`/token/${recent}/filter/species/48887`)).status).toBe(410);
    expect((await post(`/token/${recent}/filter/pathways`, 'R-HSA-1')).status).toBe(410);
    for (const path of [
      '/found/all/R-HSA-1',
      '/found/entities/R-HSA-1',
      '/found/interactors/R-HSA-1',
      '/reactions/R-HSA-1',
    ])
      expect([path, (await get(`/token/${recent}${path}`)).status]).toEqual([path, 410]);
    for (const path of ['/found/all', '/reactions/pathways'])
      expect([path, (await post(`/token/${recent}${path}`, 'R-HSA-1')).status]).toEqual([
        path,
        410,
      ]);
    // Java's envelope, with no message (ResourceGoneException).
    expect((await get(`/token/${recent}`)).body).toBe(
      '{"code":410,"reason":"Gone","messages":[]}\n'
    );
  });

  it('answers a result of another release as stored, as Java reads any file it holds', async () => {
    const stored = decodeStored(await results.read(token));
    const { token: other } = await results.put(
      resultKey('another release', null, false),
      encodeStored({ ...stored, release: 98 })
    );
    expect(stIds(((await json(`/token/${other}`)) as { pathways: unknown }).pathways)).toEqual([
      'R-MMU-10',
      'R-HSA-3',
      'R-HSA-2',
      'R-HSA-1',
    ]);
    // Still held afterwards.
    expect((await get(`/token/${other}/resources`)).status).toBe(200);
  });

  it('discards a held file it can no longer read, and answers it as not held', async () => {
    const { token: unreadable } = await results.put(
      resultKey('not a stored form', null, false),
      new TextEncoder().encode('not JSON')
    );
    expect((await get(`/token/${unreadable}`)).status).toBe(410);
    expect(await results.find(resultKey('not a stored form', null, false))).toBeUndefined();
  });

  // The periodic review of 1 Jan 2027 (b): as the identifiers operations answer it
  // (identifiers-endpoints.spec.ts), never the error handler's 500.
  it('answers 503 on a service started without its analyses, in every token read', async () => {
    const data = readData(await readDataFile(FIXTURE), 99);
    const state: DataState = { kind: 'ready', data };
    const bare = await new Promise<Server>((resolve) => {
      const started = app(() => state).listen(0, '127.0.0.1', () => resolve(started));
    });
    try {
      const at = `http://127.0.0.1:${(bare.address() as AddressInfo).port}/AnalysisService/token/${token}`;
      for (const path of [
        '',
        '/resources',
        '/notFound',
        '/page/R-HSA-1',
        '/pathways/binned',
        '/filter/species/48887',
        '/found/all/R-HSA-1',
        '/found/entities/R-HSA-1',
        '/found/interactors/R-HSA-1',
        '/reactions/R-HSA-1',
      ])
        expect([path, (await fetch(at + path)).status]).toEqual([path, 503]);
      for (const path of ['/filter/pathways', '/found/all', '/reactions/pathways']) {
        const posted = await fetch(at + path, {
          method: 'POST',
          body: 'R-HSA-1',
          headers: { 'content-type': 'text/plain' },
        });
        expect([path, posted.status]).toEqual([path, 503]);
      }
    } finally {
      await new Promise<void>((resolve) => bare.close(() => resolve()));
    }
  });
});

describe('operation 21', () => {
  it("keeps a pathway whose p-value is pValue exactly (Java's <=)", async () => {
    const kept = (await json('/token/' + token + '?pValue=0.96875')) as { pathways: unknown };
    expect(stIds(kept.pathways)).toEqual(['R-MMU-10', 'R-HSA-3', 'R-HSA-2']);
    const below = (await json('/token/' + token + '?pValue=0.9687499999999999')) as {
      pathways: unknown;
    };
    expect(stIds(below.pathways)).toEqual(['R-MMU-10', 'R-HSA-3']);
  });

  it("says the includeDisease given in the summary, the result's own when absent", async () => {
    const given = (await json(`/token/${token}?includeDisease=false`)) as {
      summary: { includeDisease: boolean };
      pathways: unknown;
    };
    expect(given.summary.includeDisease).toBe(false);
    expect(stIds(given.pathways)).toEqual(['R-MMU-10', 'R-HSA-3', 'R-HSA-1']);
    // A result kept with includeDisease false says so, and filters so, unless asked otherwise.
    const kept = await post('/identifiers/?includeDisease=false', 'P00001\nP00002');
    const other = (JSON.parse(kept.body) as { summary: { token: string } }).summary.token;
    const own = (await json(`/token/${other}`)) as {
      summary: { includeDisease: boolean };
      pathways: unknown;
    };
    expect([own.summary.includeDisease, stIds(own.pathways)]).toEqual([
      false,
      ['R-HSA-3', 'R-HSA-1'],
    ]);
    // Operation 27 reads the result's own too (#1581's review): R-HSA-2, in disease, left out.
    expect(await json(`/token/${other}/pathways/binned`)).toEqual([{ key: 0, value: 2 }]);
    expect(await json(`/token/${other}/pathways/binned?includeDisease=true`)).toEqual([
      { key: 0, value: 3 },
    ]);
    // No default: blank is null, so the result's own (true), where operations 3-8's is 400.
    const blank = (await json(`/token/${token}?includeDisease=%20`)) as {
      summary: { includeDisease: boolean };
    };
    expect(blank.summary.includeDisease).toBe(true);
  });

  it('pages from 1, species and sort as the identifiers operations', async () => {
    const page = (await json(`/token/${token}?pageSize=2&page=2&species=48892`)) as {
      pathways: unknown;
      pathwaysFound: number;
    };
    expect([page.pathwaysFound, stIds(page.pathways)]).toEqual([1, []]);
    const first = (await json(`/token/${token}?pageSize=3&page=1&sortBy=NAME`)) as {
      pathways: unknown;
    };
    expect(stIds(first.pathways)).toEqual(['R-HSA-1', 'R-HSA-2', 'R-HSA-3']);
    // `order` (#1581's review): DESC reverses the comparator.
    const last = (await json(`/token/${token}?pageSize=3&page=1&sortBy=NAME&order=DESC`)) as {
      pathways: unknown;
    };
    expect(stIds(last.pathways)).toEqual(['R-MMU-10', 'R-HSA-3', 'R-HSA-2']);
  });

  it("is the caller's 400 for a page before the first, a flag's null and a resource naming none", async () => {
    for (const query of [
      'pageSize=2&page=1073741825',
      'pageSize=-2147483648&page=2',
      'importableOnly=%20',
      'resource=NOT_A_RESOURCE',
      'page=1.5',
      'pValue=abc',
      'includeDisease=maybe',
      'species=9223372036854775808',
    ])
      expect([query, (await get(`/token/${token}?${query}`)).status]).toEqual([query, 400]);
    // A species part past a Long is read before the token, as getSpeciesList is.
    expect(
      (await get('/token/MjAyMDAxMDEwMDAwMDBfMQ%3D%3D?species=9223372036854775808')).status
    ).toBe(400);
    // The flag's null is unboxed after the token.
    expect((await get('/token/MjAyMDAxMDEwMDAwMDBfMQ%3D%3D?importableOnly=%20')).status).toBe(404);
  });
});

describe('operation 22', () => {
  it("answers the species' pathways, sorted, as PathwayBase", async () => {
    const answer = (await json(`/token/${token}/filter/species/48887?sortBy=NAME`)) as {
      type: string;
      expressionSummary: unknown;
      pathways: { stId: string; disease: boolean; entities: unknown }[];
    };
    expect(answer.type).toBe('OVERREPRESENTATION');
    expect(answer.expressionSummary).toEqual({ columnNames: [] });
    expect(stIds(answer.pathways)).toEqual(['R-HSA-1', 'R-HSA-2', 'R-HSA-3']);
    expect(answer.pathways.map((p) => p.disease)).toEqual([false, true, false]);
    expect(Object.keys(answer.pathways[0] ?? {})).toEqual(['stId', 'dbId', 'entities', 'disease']);
    // By name, as getSpecies finds one; the mouse's by its taxonomy id.
    expect(await get(`/token/${token}/filter/species/Homo%20%20sapiens%20`)).toEqual(
      await get(`/token/${token}/filter/species/48887`)
    );
    const mouse = (await json(`/token/${token}/filter/species/10090`)) as { pathways: unknown };
    expect(stIds(mouse.pathways)).toEqual(['R-MMU-10']);
  });

  it('is 404 for a species not found, after the token; 400 past a Long, before it', async () => {
    expect((await get(`/token/${token}/filter/species/nope`)).status).toBe(404);
    const old = '/token/MjAyMDAxMDEwMDAwMDBfMQ%3D%3D/filter/species';
    expect(await get(`${old}/nope`)).toEqual({
      status: 404,
      body: '{"code":404,"reason":"Not Found","messages":[]}\n',
    });
    expect((await get(`${old}/9223372036854775808`)).status).toBe(400);
    expect((await get(`/token/${token}/filter/species/48887?importableOnly=%20`)).status).toBe(400);
    expect((await get(`/token/${token}/filter/species/48887?resource=NOPE`)).status).toBe(400);
  });
});

describe('operation 23', () => {
  it('answers the pathways the body names, filtered, in the stored order', async () => {
    const all = await post(`/token/${token}/filter/pathways`, 'R-HSA-1, 2\n\n+10,nope');
    expect(all.status).toBe(200);
    expect(stIds(JSON.parse(all.body))).toEqual(['R-MMU-10', 'R-HSA-2', 'R-HSA-1']);
    // After a `=`, the text that follows it.
    const form = await post(
      `/token/${token}/filter/pathways?includeDisease=false`,
      'ids=R-HSA-2,R-HSA-3'
    );
    expect(stIds(JSON.parse(form.body))).toEqual(['R-HSA-3']);
    const filtered = await post(`/token/${token}/filter/pathways?pValue=0.8`, 'R-HSA-1,R-HSA-3');
    expect(stIds(JSON.parse(filtered.body))).toEqual(['R-HSA-3']);
    const species = await post(`/token/${token}/filter/pathways?species=48892`, 'R-HSA-1,10');
    expect(stIds(JSON.parse(species.body))).toEqual(['R-MMU-10']);
  });

  it("is the caller's 400 for nothing after a `=`, and Spring's for no body", async () => {
    expect((await post(`/token/${token}/filter/pathways`, 'R-HSA-1=')).status).toBe(400);
    expect((await ask('POST', `/token/${token}/filter/pathways`, '')).status).toBe(400);
  });
});

describe('operations 24 and 25', () => {
  it('answers the resources as stored, each filtered its pathways', async () => {
    expect(await json(`/token/${token}/resources?resource=UNIPROT&pValue=0.1`)).toEqual([
      { resource: 'TOTAL', pathways: 4, filtered: 4 },
      { resource: 'UNIPROT', pathways: 4, filtered: 4 },
    ]);
  });

  it('answers the identifiers not found, paged as AnalysisHelper.filter pages', async () => {
    expect(await json(`/token/${token}/notFound`)).toEqual([
      { id: 'NOPE1', exp: [] },
      { id: 'NOPE2', exp: [] },
    ]);
    expect(await json(`/token/${token}/notFound?pageSize=1&page=2`)).toEqual([
      { id: 'NOPE2', exp: [] },
    ]);
    expect(await json(`/token/${token}/notFound?pageSize=1&page=3`)).toEqual([]);
    // One given alone: all of them.
    expect(await json(`/token/${token}/notFound?pageSize=1`)).toHaveLength(2);
    // A negative page or pageSize read as 0: nothing.
    expect(await json(`/token/${token}/notFound?pageSize=1&page=-4`)).toEqual([]);
    expect(await json(`/token/${token}/notFound?pageSize=-1&page=1`)).toEqual([]);
  });
});

describe('operation 26', () => {
  it('counts the page from 1, in the order asked for; -1 for a pathway not kept', async () => {
    const page = async (query: string) => Number((await get(`/token/${token}/page/${query}`)).body);
    expect(await page('R-MMU-10?pageSize=2')).toBe(1);
    expect(await page('R-HSA-2?pageSize=2')).toBe(2);
    expect(await page('R-HSA-2')).toBe(1);
    expect(await page('R-HSA-2?pageSize=2&sortBy=NAME')).toBe(1);
    // A database id as Long.valueOf reads it.
    expect(await page('%2B001?pageSize=3')).toBe(2);
    // Java's int division: 3 / -2 is -1, so the page is 0.
    expect(await page('R-HSA-1?pageSize=-2')).toBe(0);
    expect(await page('R-HSA-2?pageSize=2&includeDisease=false')).toBe(-1);
    expect(await page('R-HSA-9?pageSize=2')).toBe(-1);
    expect(await page('R-HSA-9?pageSize=0')).toBe(-1);
    // A path variable decoded as Spring decodes one: a byte that is no UTF-8 is U+FFFD.
    expect(await page('%FF')).toBe(-1);
    // No suffix pattern: Spring Boot 2.7.6's PathPatternParser, `useSuffixPattern` false,
    // and analysis-service sets neither, so `{pathway}` is `R-HSA-1.x`, no pathway.
    expect(await page('R-HSA-1.x')).toBe(-1);
  });

  it("is the caller's 400 for a pageSize of 0 where the pathway is found", async () => {
    expect((await get(`/token/${token}/page/R-HSA-1?pageSize=0`)).status).toBe(400);
  });
});

describe('operation 27', () => {
  it("bins every pathway with a p-value at most pValue (Java's <=), by size over binSize", async () => {
    expect(await json(`/token/${token}/pathways/binned`)).toEqual([{ key: 0, value: 4 }]);
    expect(await json(`/token/${token}/pathways/binned?pValue=0.96875`)).toEqual([
      { key: 0, value: 3 },
    ]);
    expect(await json(`/token/${token}/pathways/binned?pValue=0.9687499999999999`)).toEqual([
      { key: 0, value: 2 },
    ]);
    // Math.max(binSize, 100): a smaller size is 100.
    expect(await json(`/token/${token}/pathways/binned?binSize=1`)).toEqual([{ key: 0, value: 4 }]);
    expect(await json(`/token/${token}/pathways/binned?species=9606&includeDisease=false`)).toEqual(
      [{ key: 0, value: 2 }]
    );
  });

  it("is the caller's 400 for a binSize before the token, and a pValue after it, trimming to nothing", async () => {
    const old = '/token/MjAyMDAxMDEwMDAwMDBfMQ%3D%3D/pathways/binned';
    expect((await get(`${old}?binSize=%20`)).status).toBe(400);
    expect((await get(`${old}?pValue=%20`)).status).toBe(404);
    expect((await get(`/token/${token}/pathways/binned?pValue=%20`)).status).toBe(400);
    expect((await get(`/token/${token}/pathways/binned?resource=NOPE`)).status).toBe(400);
  });
});

describe('operations 28-30 (T035)', () => {
  it('answer each identifier found with the main identifiers it maps to', async () => {
    // Projected, Q00005 (mouse) is found in R-HSA-1 as its human orthologue P00001.
    const projected = await post('/identifiers/projection', SUBMITTED);
    const other = (JSON.parse(projected.body) as { summary: { token: string } }).summary.token;
    const all = await json(`/token/${other}/found/all/R-HSA-1`);
    expect(all).toEqual({
      pathway: 'R-HSA-1',
      entities: [
        { id: 'Q00005', exp: [], mapsTo: [{ resource: 'UNIPROT', ids: ['P00001'] }] },
        { id: 'P00001', exp: [], mapsTo: [{ resource: 'UNIPROT', ids: ['P00001'] }] },
        { id: 'P00002', exp: [], mapsTo: [{ resource: 'UNIPROT', ids: ['P00002'] }] },
      ],
      interactors: [],
      resources: ['UNIPROT'],
      expNames: [],
      foundEntities: 3,
      foundInteractors: 0,
    });
    const found = await get(`/token/${other}/found/entities/R-HSA-1?pageSize=1&page=2`);
    expect(found.body).toBe(
      '{"identifiers":[{"id":"P00001","exp":[],"mapsTo":[{"resource":"UNIPROT","ids":["P00001"]}]}],' +
        '"resources":["UNIPROT"],"expNames":[],"found":3,"totalEntitiesCount":3,' +
        '"resourceToMappedEntitiesCount":{"UNIPROT":2}}'
    );
    // An end past the largest int (from 2, to 2 + 2147483646): Java's 500, the caller's 400.
    const wrapped = '?pageSize=2147483646&page=1073741824';
    expect((await get(`/token/${other}/found/entities/R-HSA-1${wrapped}`)).status).toBe(400);
    // A negative page is 0 first (#1583's review): the start is then negative, Java's null.
    expect(await get(`/token/${other}/found/entities/R-HSA-1?page=-1&pageSize=2147483647`)).toEqual(
      { status: 200, body: '' }
    );
    // The hidden, deprecated `/summary/{pathway}` answers as operation 30.
    expect(await get(`/token/${other}/summary/R-HSA-1?pageSize=1&page=2`)).toEqual(
      await get(`/token/${other}/found/entities/R-HSA-1?pageSize=1&page=2`)
    );
  });

  it('answer every stored pathway, whatever the filters; 404 where none is named', async () => {
    // R-HSA-2, in disease, of a result kept with includeDisease false: answered all the same.
    // The path variable is trimmed to find it, and answered as sent.
    const kept = await post('/identifiers/?includeDisease=false', 'P00001\nP00002');
    const other = (JSON.parse(kept.body) as { summary: { token: string } }).summary.token;
    expect(await json(`/token/${other}/found/all/%202`)).toMatchObject({
      pathway: ' 2',
      foundEntities: 1,
    });
    const listed = await post(`/token/${token}/found/all?resource=uniprot`, 'R-HSA-9,10\n1,10');
    expect(listed.status).toBe(200);
    const pathways = JSON.parse(listed.body) as { pathway: string; foundEntities: number }[];
    expect(pathways.map((p) => [p.pathway, p.foundEntities])).toEqual([
      ['10', 1],
      ['1', 2],
      ['10', 1],
    ]);
    expect(await get(`/token/${token}/found/all/R-HSA-9`)).toEqual({
      status: 404,
      body: '{"code":404,"reason":"Not Found","messages":[]}\n',
    });
    expect((await post(`/token/${token}/found/all`, 'R-HSA-9,nope')).status).toBe(404);
    expect((await get(`/token/${token}/found/entities/R-HSA-9`)).status).toBe(404);
  });

  it('answer a page not within the identifiers, or `total` in lower case, with no body', async () => {
    for (const query of ['page=2', 'resource=total', 'page=-1&pageSize=1']) {
      const response = await fetch(
        `${base}/AnalysisService/token/${token}/found/entities/R-HSA-1?${query}`
      );
      expect([
        query,
        response.status,
        response.headers.get('content-type'),
        await response.text(),
      ]).toEqual([query, 200, null, '']);
    }
  });

  it("is the caller's 400 for a resource naming none, or nothing after a `=`", async () => {
    expect((await get(`/token/${token}/found/all/R-HSA-1?resource=NOPE`)).status).toBe(400);
    expect((await get(`/token/${token}/found/entities/R-HSA-1?resource=NOPE`)).status).toBe(400);
    expect((await post(`/token/${token}/found/all?resource=NOPE`, 'R-HSA-1')).status).toBe(400);
    expect((await post(`/token/${token}/found/all`, 'R-HSA-1=')).status).toBe(400);
    expect((await get(`/token/${token}/found/entities/R-HSA-1?page=x`)).status).toBe(400);
  });
});

describe('operations 32 and 33 (T035)', () => {
  it("answer the pathways' own reactions, never another species'", async () => {
    // Unprojected: R-HSA-1 holds reactions 101 and 103; R-MMU-10, mouse, 110.
    expect(await json(`/token/${token}/reactions/R-HSA-1`)).toEqual([101, 103]);
    expect(await json(`/token/${token}/reactions/10`)).toEqual([110]);
    expect((await post(`/token/${token}/reactions/pathways`, 'R-HSA-1')).body).toBe('[101,103]');
    const both = await post(`/token/${token}/reactions/pathways`, 'ids=R-HSA-1, 10');
    expect(both.body).toBe('[101,103,110]');
  });

  it('answer only the pathways filterPathways keeps, by the resource asked for', async () => {
    // R-HSA-1's p-value is 0.984375; R-HSA-2 is in disease.
    expect(await json(`/token/${token}/reactions/R-HSA-1?pValue=0.984375`)).toEqual([101, 103]);
    expect(await json(`/token/${token}/reactions/R-HSA-1?pValue=0.98`)).toEqual([]);
    expect(await json(`/token/${token}/reactions/R-HSA-2`)).toEqual([103]);
    expect(await json(`/token/${token}/reactions/R-HSA-2?includeDisease=false`)).toEqual([]);
    expect(await json(`/token/${token}/reactions/R-HSA-1?resource=uniprotkb`)).toEqual([101, 103]);
    expect(await json(`/token/${token}/reactions/R-HSA-1?resource=CHEBI`)).toEqual([]);
    // TOTAL as getFoundReactions reads it, upper-cased alone: `total\u0001` is getResource's
    // TOTAL once trimmed (so a resource, FR-024), and no main resource: nothing.
    expect(await json(`/token/${token}/reactions/R-HSA-1?resource=total%01`)).toEqual([]);
    expect(await json(`/token/${token}/reactions/R-HSA-1?importableOnly=true`)).toEqual([101, 103]);
  });

  it("is the caller's 400 for a flag's null, a resource naming none or nothing after a `=`", async () => {
    expect((await get(`/token/${token}/reactions/R-HSA-1?importableOnly=%20`)).status).toBe(400);
    expect((await get(`/token/${token}/reactions/R-HSA-1?resource=NOPE`)).status).toBe(400);
    expect((await get(`/token/${token}/reactions/R-HSA-1?min=x`)).status).toBe(400);
    expect((await post(`/token/${token}/reactions/pathways`, 'R-HSA-1=')).status).toBe(400);
    // Spring binds the parameters before the controller reads the body: its 400, not the envelope's.
    const unbound = await post(`/token/${token}/reactions/pathways?pValue=abc`, 'R-HSA-1=');
    expect(JSON.parse(unbound.body)).toMatchObject({ status: 400, error: 'Bad Request' });
    expect((await ask('POST', `/token/${token}/reactions/pathways`, '')).status).toBe(400);
    // Two mappings match `/reactions/pathways`: Spring allows both methods there.
    const options = await fetch(`${base}/AnalysisService/token/${token}/reactions/pathways`, {
      method: 'OPTIONS',
    });
    expect(options.headers.get('allow')).toBe('GET,HEAD,POST,OPTIONS');
  });
});

describe('the recordings', () => {
  it('answers every recorded request to operations 21-27 with its recorded status', async () => {
    const recorded = ['expression', 'gene-names', 'metabolites', 'operations'].flatMap((name) =>
      (
        JSON.parse(readFileSync(join(RECORDED, `${name}.json`), 'utf8')) as {
          route: string;
          status?: number;
        }[]
      ).filter(({ route }) =>
        /^(GET \/AnalysisService\/token\/[^/?]+(\/(filter\/species\/[^/?]+|resources|notFound|page\/[^/?]+|pathways\/binned))?(\?|$)|POST \/AnalysisService\/token\/[^/]+\/filter\/pathways)/.test(
          route
        )
      )
    );
    expect(recorded.map(({ route }) => route.replace(/\?.*/, '')).sort()).toEqual(
      [
        ...['expression', 'gene-names', 'metabolites'].flatMap(() => [
          'GET /AnalysisService/token/T',
          'GET /AnalysisService/token/T/notFound',
          'POST /AnalysisService/token/T/filter/pathways',
        ]),
        'GET /AnalysisService/token/T/filter/species/48887',
        'GET /AnalysisService/token/T/resources',
        'GET /AnalysisService/token/T/page/R-HSA-162582',
        'GET /AnalysisService/token/T/pathways/binned',
        'GET /AnalysisService/token/T',
      ].sort()
    );
    for (const { route, status = 200 } of recorded) {
      const [method = '', target = ''] = route.split(' ');
      const path = target.replace('/AnalysisService', '');
      const answer =
        status === 200
          ? method === 'GET'
            ? await get(path.replace('/token/T', `/token/${token}`))
            : await post(path.replace('/token/T', `/token/${token}`), 'R-HSA-1')
          : // Java's 500 for a token it cannot decode (`token/not-a-token`): 400 by
            // T020's rule, which T023 declares.
            await get('/token/not-a-token');
      expect([route, answer.status]).toEqual([route, status === 500 ? 400 : status]);
    }
  });

  // T035: the recorded requests to operations 28-30, 32 and 33, each pathway
  // the recording names read as the fixture's R-HSA-1 (the recordings' are of
  // a full release); operation 31's are T036's.
  it('answers every recorded request to operations 28-30, 32 and 33 with its recorded status', async () => {
    const recorded = ['expression', 'gene-names', 'metabolites', 'operations'].flatMap((name) =>
      (
        JSON.parse(readFileSync(join(RECORDED, `${name}.json`), 'utf8')) as {
          route: string;
          status?: number;
        }[]
      ).filter(({ route }) =>
        /^\w+ \/AnalysisService\/token\/T\/(found\/(all|entities)|reactions)/.test(route)
      )
    );
    expect(
      recorded.map(({ route }) => route.replace(/R-HSA-\d+/, 'P').replace(/\?.*/, '')).sort()
    ).toEqual(
      [
        ...['expression', 'gene-names', 'metabolites'].flatMap(() => [
          'GET /AnalysisService/token/T/found/all/P',
          'GET /AnalysisService/token/T/reactions/P',
        ]),
        'POST /AnalysisService/token/T/found/all',
        'GET /AnalysisService/token/T/found/entities/P',
        'POST /AnalysisService/token/T/reactions/pathways',
      ].sort()
    );
    for (const { route, status = 200 } of recorded) {
      const [method = '', target = ''] = route.split(' ');
      const path = target
        .replace('/AnalysisService', '')
        .replace('/token/T', `/token/${token}`)
        .replace(/R-HSA-\d+/, 'R-HSA-1');
      const answer = method === 'GET' ? await get(path) : await post(path, 'R-HSA-1');
      expect([route, answer.status]).toEqual([route, status]);
    }
  });
});

describe('interactors (T036)', () => {
  // The fixture's interactor Q99999 interacts with P00001 in R-HSA-3 (reaction
  // R-HSA-103): with interactors, Q99999 is found there and in R-HSA-3's
  // ancestors, R-HSA-1 and R-HSA-2, beside P00001 itself.
  let interactors = '';
  beforeAll(async () => {
    const answer = await post('/identifiers/?interactors=true', 'Q99999\nP00001');
    interactors = (JSON.parse(answer.body) as { summary: { token: string } }).summary.token;
  });
  const EXPECTED =
    '{"identifiers":[{"id":"Q99999","exp":[],"mapsTo":["Q99999"],' +
    '"interactsWith":{"resource":"UNIPROT","ids":["P00001"]}}],';

  it('answer 31 with the interactors found, no resources for TOTAL, the page’s size', async () => {
    for (const resource of ['', '?resource=TOTAL', '?resource=total'])
      expect(await get(`/token/${interactors}/found/interactors/R-HSA-3${resource}`)).toEqual({
        status: 200,
        body: `${EXPECTED}"resources":[],"expNames":[],"found":1}`,
      });
    expect(await get(`/token/${interactors}/found/interactors/1?resource=uniprot`)).toEqual({
      status: 200,
      body: `${EXPECTED}"resources":["UNIPROT"],"expNames":[],"found":1}`,
    });
  });

  it('answer 31 with no body for a page not within them, or a resource without any', async () => {
    for (const query of ['page=2', 'resource=CHEBI', 'page=-1&pageSize=1']) {
      const response = await fetch(
        `${base}/AnalysisService/token/${interactors}/found/interactors/R-HSA-3?${query}`
      );
      expect([
        query,
        response.status,
        response.headers.get('content-type'),
        await response.text(),
      ]).toEqual([query, 200, null, '']);
    }
  });

  it('answer 31 with 404 where the pathway is none or found no interactor, 400 for a resource naming none', async () => {
    const notFound = { status: 404, body: '{"code":404,"reason":"Not Found","messages":[]}\n' };
    expect(await get(`/token/${interactors}/found/interactors/R-HSA-9`)).toEqual(notFound);
    // The result without interactors: R-HSA-3 is stored, with none.
    expect(await get(`/token/${token}/found/interactors/R-HSA-3`)).toEqual(notFound);
    expect(
      (await get(`/token/${interactors}/found/interactors/R-HSA-3?resource=NOPE`)).status
    ).toBe(400);
    expect((await get(`/token/${interactors}/found/interactors/R-HSA-3?page=x`)).status).toBe(400);
  });

  it('answer 31’s page as 30’s, an end past the largest int the caller’s 400', async () => {
    // Three identifiers found as interactors in R-HSA-3, made by hand in the
    // stored form: Q99999; P00001, by A1 and by A2; X3, by A1.
    const stored = decodeStored(await results.read(interactors));
    const names = [...stored.names, 'A1', 'A2'];
    const [a1, a2] = [names.length - 2, names.length - 1];
    const p00001 = names.indexOf('P00001');
    const identifiers = [...stored.identifiers, 'X3'];
    const pathways = stored.pathways.map((p) =>
      p.stId === 'R-HSA-3'
        ? {
            ...p,
            interactors: [
              ...p.interactors,
              ...[a1, 0, p00001, 1],
              ...[a2, 0, p00001, 1],
              ...[a1, 0, p00001, 2],
            ],
          }
        : p
    );
    const { token: three } = await results.put(
      resultKey('three interactors', null, true),
      encodeStored({ ...stored, names, identifiers, pathways })
    );
    const at = `/token/${three}/found/interactors/R-HSA-3`;
    const all = JSON.parse((await get(at)).body) as {
      identifiers: { id: string; mapsTo: string[] }[];
      found: number;
    };
    // P00001 once, with both accessions: Java keys mapsTo by the identifier alone.
    expect(all.identifiers.map(({ id, mapsTo }) => `${id}:${mapsTo.join(',')}`).sort()).toEqual([
      'P00001:A1,A2',
      'Q99999:Q99999',
      'X3:A1',
    ]);
    expect(JSON.parse((await get(`${at}?pageSize=2&page=2`)).body)).toMatchObject({
      identifiers: [all.identifiers[2]],
      found: 1,
    });
    // From 2 to 2 + 2147483646, past the largest int: Java's 500, the caller's 400.
    expect((await get(`${at}?pageSize=2147483646&page=1073741824`)).status).toBe(400);
  });

  it('answer 28 and 29 with the interactors, filtered as FoundInteractors.filter(resource)', async () => {
    const all = await json(`/token/${interactors}/found/all/R-HSA-3`);
    expect(all).toMatchObject({
      interactors: [
        {
          id: 'Q99999',
          exp: [],
          mapsTo: ['Q99999'],
          interactsWith: { resource: 'UNIPROT', ids: ['P00001'] },
        },
      ],
      resources: ['UNIPROT'],
      foundEntities: 1,
      foundInteractors: 1,
    });
    // `total` in lower case is no resource here: no interactors, as no entities.
    expect(await json(`/token/${interactors}/found/all/R-HSA-3?resource=total`)).toMatchObject({
      interactors: [],
      foundInteractors: 0,
    });
    const listed = await post(`/token/${interactors}/found/all?resource=UNIPROT`, 'R-HSA-1');
    expect(JSON.parse(listed.body)).toMatchObject([{ foundInteractors: 1 }]);
  });

  it('answer 21 with entities and interactors counted together, and the p-value of both (fix c)', async () => {
    const result = (await json(`/token/${interactors}`)) as {
      summary: { interactors: boolean };
      pathways: { stId: string; entities: Record<string, unknown> }[];
    };
    expect(result.summary.interactors).toBe(true);
    const r3 = result.pathways.find((p) => p.stId === 'R-HSA-3');
    // R-HSA-3's TOTAL: P00001 and Q99999 found, its interactors ratio 0.4, n 2.
    expect(r3?.entities).toMatchObject({
      found: 2,
      ratio: 0.4,
      curatedFound: 1,
      interactorsFound: 1,
      pValue: 0.4 * 0.4,
    });
  });

  // The recorded request to operation 31, its pathway read as the fixture's R-HSA-1.
  it('answers the recorded request to operation 31 with its recorded status', async () => {
    const recorded = ['expression', 'gene-names', 'metabolites', 'operations'].flatMap((name) =>
      (
        JSON.parse(readFileSync(join(RECORDED, `${name}.json`), 'utf8')) as {
          route: string;
          status?: number;
        }[]
      ).filter(({ route }) => route.includes('/found/interactors/'))
    );
    expect(recorded.map(({ route }) => route.replace(/R-HSA-\d+/, 'P'))).toEqual([
      'GET /AnalysisService/token/T/found/interactors/P?resource=TOTAL',
    ]);
    for (const { route, status = 200 } of recorded) {
      const path = (route.split(' ')[1] ?? '')
        .replace('/AnalysisService', '')
        .replace('/token/T', `/token/${interactors}`)
        .replace(/R-HSA-\d+/, 'R-HSA-1');
      expect([route, (await get(path)).status]).toEqual([route, status]);
    }
  });
});

describe('expression values (T037)', () => {
  // P00001 and GENE1 (a name of P00001) are one main identifier, in R-HSA-3 and its
  // ancestors R-HSA-1 and R-HSA-2; P00002 and 15377 in R-HSA-1; Q99999 an interactor of
  // P00001 in R-HSA-3; NOPE not found.
  const ROWS =
    'P00001\t1\t2\nGENE1\t3\t10\nP00002\t5\t6\n15377\t7\t-1\nQ99999\t100\t200\nNOPE\t9\t9';
  let expression = '';
  let first = '';
  beforeAll(async () => {
    first = (await post('/identifiers/?interactors=true', `#id\ta\tb\n${ROWS}`)).body;
    expression = (JSON.parse(first) as { summary: { token: string } }).summary.token;
  });
  type Pathways = { stId: string; entities: { exp: number[] } }[];
  const expOf = (pathways: unknown) =>
    Object.fromEntries((pathways as Pathways).map((p) => [p.stId, p.entities.exp]));

  it('answer 3-8 and 21 with each pathway’s averages, one value per main identifier', async () => {
    // R-HSA-3 and R-HSA-2: P00001 ([1, 2] and [3, 10] averaged, [2, 6]) and Q99999.
    // R-HSA-1: P00001, P00002, 15377 and Q99999, each once.
    const expected = {
      'R-HSA-1': [28.5, 52.75],
      'R-HSA-2': [51, 103],
      'R-HSA-3': [51, 103],
      'R-MMU-10': [7, -1],
    };
    const result = JSON.parse(first) as { pathways: Pathways; expression: unknown };
    expect(expOf(result.pathways)).toEqual(expected);
    expect(result.expression).toEqual({ columnNames: ['a', 'b'], min: -1, max: 200 });
    expect(first).toContain('"exp":[51.0,103.0]');
    const token = (await json(`/token/${expression}`)) as { pathways: Pathways };
    expect(expOf(token.pathways)).toEqual(expected);
    // UNIPROT: P00001, P00002 and Q99999 (interacting with P00001) in R-HSA-1.
    const uniprot = (await json(`/token/${expression}?resource=UNIPROT`)) as { pathways: Pathways };
    expect(expOf(uniprot.pathways)['R-HSA-1']).toEqual([107 / 3, 212 / 3]);
    const pathways = await post(`/token/${expression}/filter/pathways`, 'R-HSA-3');
    expect(expOf(JSON.parse(pathways.body))).toEqual({ 'R-HSA-3': [51, 103] });
  });

  it('answer 22 with the bounds of the species’ averages', async () => {
    const human = (await json(`/token/${expression}/filter/species/48887`)) as {
      expressionSummary: unknown;
      pathways: Pathways;
    };
    expect(human.expressionSummary).toEqual({ columnNames: ['a', 'b'], min: 28.5, max: 103 });
    expect(expOf(human.pathways)['R-HSA-3']).toEqual([51, 103]);
    // `total` is TOTAL's filter but not its bounds (`resource.equals("TOTAL")`).
    expect(
      (
        (await json(`/token/${expression}/filter/species/48887?resource=total`)) as {
          expressionSummary: unknown;
        }
      ).expressionSummary
    ).toEqual({ columnNames: ['a', 'b'] });
  });

  it('answer 25 and 28-31 with each identifier’s submitted values', async () => {
    expect((await get(`/token/${expression}/notFound`)).body).toBe(
      '[{"id":"NOPE","exp":[9.0,9.0]}]'
    );
    const all = await json(`/token/${expression}/found/all/R-HSA-3`);
    expect(all).toMatchObject({
      entities: expect.arrayContaining([
        expect.objectContaining({ id: 'P00001', exp: [1, 2] }),
        expect.objectContaining({ id: 'GENE1', exp: [3, 10] }),
      ]) as unknown,
      interactors: [expect.objectContaining({ id: 'Q99999', exp: [100, 200] })],
      expNames: ['a', 'b'],
    });
    const listed = await post(`/token/${expression}/found/all`, 'R-HSA-3');
    expect(JSON.parse(listed.body)).toEqual([all]);
    const entities = await get(`/token/${expression}/found/entities/R-HSA-3`);
    expect(entities.body).toContain('"id":"GENE1","exp":[3.0,10.0]');
    const found = await get(`/token/${expression}/found/interactors/R-HSA-3`);
    expect(found.body).toContain('{"id":"Q99999","exp":[100.0,200.0],');
  });

  it('answers the recorded expression analysis with Java’s summary, and each row as Java did', async () => {
    const recorded = JSON.parse(readFileSync(join(RECORDED, 'expression.json'), 'utf8')) as {
      route: string;
      status?: number;
      answer: unknown;
    }[];
    const [analysis, ...reads] = recorded;
    const demo = readFileSync(
      join(__dirname, '../../projects/pathway-browser/src/assets/data/analysis-examples/demo.tsv'),
      'utf8'
    );
    const target = (analysis?.route.split(' ')[1] ?? '').replace('/AnalysisService', '');
    // With one fixture identifier added, so the fixture's pathways are hit; its values are
    // within the file's, so the bounds are the file's.
    const answer = await post(target, `${demo.trimEnd()}\nP00001\t0\t0\t0\t0\n`);
    expect(answer.status).toBe(analysis?.status ?? 200);
    const ours = JSON.parse(answer.body) as {
      summary: { token: string; type: string };
      expression: unknown;
    };
    const java = analysis?.answer as { summary: { type: string }; expression: unknown };
    expect([ours.summary.type, ours.expression]).toEqual([java.summary.type, java.expression]);
    expect(answer.body).toContain(
      '"expression":{"columnNames":["Control","10h","14h","18h"],"min":-4.9,"max":4.98}'
    );
    // The token's reads answer their recorded statuses, the pathway read as the fixture's R-HSA-1.
    const mine = ours.summary.token;
    for (const { route, status = 200 } of reads) {
      const [method = '', path = ''] = route.split(' ');
      const at = path
        .replace('/AnalysisService', '')
        .replace('/token/T', `/token/${mine}`)
        .replace(/R-HSA-\d+/, 'R-HSA-1');
      const read = method === 'GET' ? await get(at) : await post(at, 'R-HSA-1');
      expect([route, read.status]).toEqual([route, status]);
    }
    // None of demo.tsv is in the fixture: every one of its identifiers is not found, with its
    // row, which for those Java found in R-HSA-2514859 is the row Java answered.
    const notFound = JSON.parse((await get(`/token/${mine}/notFound`)).body) as {
      id: string;
      exp: number[];
    }[];
    const rows = new Map(notFound.map(({ id, exp }) => [id, exp]));
    const javaFound = reads.find((r) => r.route.includes('/found/all/'))?.answer as {
      entities: { id: string; exp: number[] }[];
      interactors: { id: string; exp: number[] }[];
    };
    const javaRows = [...javaFound.entities, ...javaFound.interactors];
    expect(javaRows).toHaveLength(28);
    for (const { id, exp } of javaRows) expect([id, rows.get(id)]).toEqual([id, exp]);
  });
});
