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
      for (const path of ['', '/resources', '/notFound', '/page/R-HSA-1', '/pathways/binned'])
        expect([path, (await fetch(at + path)).status]).toEqual([path, 503]);
      expect((await fetch(`${at}/filter/species/48887`)).status).toBe(503);
      const posted = await fetch(`${at}/filter/pathways`, {
        method: 'POST',
        body: 'R-HSA-1',
        headers: { 'content-type': 'text/plain' },
      });
      expect(posted.status).toBe(503);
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
});
