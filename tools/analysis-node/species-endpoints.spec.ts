// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AnalysisRequest } from './core/analysis.ts';
import { readData } from './core/data.ts';
import type { DataState } from './data-state.ts';
import { readDataFile } from './data-file.ts';
import { AnalysisPool } from './pool.ts';
import { ResultStore, comparisonKey } from './results.ts';
import { app } from './server.ts';
import { dataFile, dataSource, type Model } from './spec-support.ts';
import { decodeStored } from './stored-result.ts';

/**
 * The species comparison, operation 20 (spec 040 T038, contracts/operations.md),
 * over HTTP on the exporter's fixture (deploy/analysis-export, FlatTest):
 * P00001, P00002 and P00004 human (48887), Q00005 mouse (48892), P00001's
 * orthologue; 15377 a small molecule of no species. R-HSA-3 (P00001's) is
 * under R-HSA-1 and R-HSA-2 (in disease); R-MMU-10 is Q00005's. The expected
 * answers are SpeciesController's, `AnalysisHelper.compareSpecies` and
 * analysis-core's `SpeciesComparison` (analysis-service `9b147e1`,
 * analysis-core `74e3ffe`), read from their source; the summary's members as
 * Jackson 2.13.4 writes analysis-core's `AnalysisSummary` for a comparison
 * (measured: `{"token":…,"projection":false,"interactors":false,"type":
 * "SPECIES_COMPARISON","species":48892,"text":false,"includeDisease":true}`).
 */
const FIXTURE = join(__dirname, '../../deploy/analysis-export/src/test/resources/fixture.flat');
const RECORDED = join(__dirname, '../analysis-types/recorded');
const scratch = mkdtempSync(join(tmpdir(), 'analysis-node-species-'));

let pool: AnalysisPool;
let results: ResultStore;
/** What the pool was asked to analyse, in order. */
const asked: AnalysisRequest[] = [];
let server: Server;
let base = '';

const get = async (path: string) => {
  const response = await fetch(`${base}/AnalysisService${path}`);
  return { status: response.status, body: await response.text() };
};
interface Compared {
  summary: { token: string };
  pathways: { stId: string; species: { dbId: number } }[];
  identifiersNotFound: number;
  pathwaysFound: number;
  warnings?: unknown;
}
const compared = async (path: string) => {
  const answer = await get(path);
  expect([path, answer.status]).toEqual([path, 200]);
  return JSON.parse(answer.body) as Compared;
};
const stIds = ({ pathways }: Compared) => pathways.map((p) => p.stId).sort();

beforeAll(async () => {
  const source = await readDataFile(FIXTURE);
  const data = readData(source, 99);
  pool = new AnalysisPool(source, 99, { size: 1 });
  await pool.ready;
  results = await ResultStore.open(mkdtempSync(join(scratch, 'results-')), 1_000_000);
  const recording = {
    analyse: (request: AnalysisRequest) => {
      asked.push(request);
      return pool.analyse(request);
    },
    get health() {
      return pool.health;
    },
    close: () => pool.close(),
  };
  const state: DataState = { kind: 'ready', data, analyses: { pool: recording, results } };
  await new Promise<void>((resolve) => {
    server = app(() => state).listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.close();
  rmSync(scratch, { recursive: true, force: true });
});

describe('operation 20', () => {
  it('analyses the species’ own identifiers projected to human, not to the species', async () => {
    // Q00005 projected to human is P00001: R-HSA-3 and its ancestors. Projected to
    // the mouse itself (the species' own projection) it would be R-MMU-10.
    const mouse = await compared('/species/homoSapiens/48892');
    expect(stIds(mouse)).toEqual(['R-HSA-1', 'R-HSA-2', 'R-HSA-3']);
    expect(new Set(mouse.pathways.map((p) => p.species.dbId))).toEqual(new Set([48887]));
    expect(mouse.identifiersNotFound).toBe(0);
    const stored = decodeStored(await results.read(mouse.summary.token));
    expect(stored.identifiers).toEqual(['Q00005']);
    expect(stored.projectTo).toBe(48887);
    // Asked of the pool as `analyse(summary, ud, speciesFrom, false, …)` asks it: human's row
    // (0 in the fixture), no interactors.
    expect(asked[0]).toEqual({ identifiers: ['Q00005'], species: 0 });
  });

  it('writes the summary Java makes, and no warnings', async () => {
    const answer = await get('/species/homoSapiens/48892');
    const { token } = (JSON.parse(answer.body) as Compared).summary;
    expect(answer.body).toMatch(
      new RegExp(
        `^\\{"summary":\\{"token":"${token}","projection":false,"interactors":false,` +
          `"type":"SPECIES_COMPARISON","species":48892,"text":false,"includeDisease":true\\},` +
          `"expression":\\{"columnNames":\\[\\]\\},"identifiersNotFound":0,"pathwaysFound":3,`
      )
    );
    expect(answer.body).not.toContain('"warnings"');
    // Read back through the token, as the comparison answered it.
    expect((await get(`/token/${token}`)).body).toBe(answer.body);
  });

  it('gives a repeated comparison its token back, whatever spelling of the species', async () => {
    const first = (await compared('/species/homoSapiens/48892')).summary.token;
    expect((await compared('/species/homoSapiens/48892/')).summary.token).toBe(first);
    // Long.toString of the species is Java's key: 0xBEFC, +48892 and # are 48892.
    for (const spelt of ['0xBEFC', '%2B48892', '%23BEFC', '%2048892'])
      expect([spelt, (await compared(`/species/homoSapiens/${spelt}`)).summary.token]).toEqual([
        spelt,
        first,
      ]);
    expect(await results.find(comparisonKey(48887, 48892))).toBe(first);
    // Another species, its own token; and human's own identifiers posted are another input.
    const human = (await compared('/species/homoSapiens/48887')).summary.token;
    expect(human).not.toBe(first);
    const posted = await fetch(`${base}/AnalysisService/identifiers/projection`, {
      method: 'POST',
      body: 'Q00005',
      headers: { 'content-type': 'text/plain' },
    });
    expect(((await posted.json()) as Compared).summary.token).not.toBe(first);
  });

  it('includes the disease whatever the query, and filters as Java does', async () => {
    // Human against itself: P00001, P00002 and P00004 (not the small molecule).
    const human = await compared('/species/homoSapiens/48887?includeDisease=false');
    expect(stIds(human)).toEqual(['R-HSA-1', 'R-HSA-2', 'R-HSA-3']);
    const stored = decodeStored(await results.read(human.summary.token));
    expect([...stored.identifiers].sort()).toEqual(['P00001', 'P00002', 'P00004']);
    const paged = await compared(
      '/species/homoSapiens/48887?sortBy=NAME&order=DESC&pageSize=1&page=2'
    );
    expect(paged.pathways.map((p) => p.stId)).toEqual(['R-HSA-2']);
    expect(paged.pathwaysFound).toBe(3);
    const none = await compared('/species/homoSapiens/48887?pValue=0');
    expect(none.pathways).toEqual([]);
    // A blank pValue is Spring's null Double: no p-value filter.
    expect((await compared('/species/homoSapiens/48887?pValue=%20')).pathwaysFound).toBe(3);
  });

  it('is 404 for a species with no hierarchy, in Java’s envelope with no message', async () => {
    // 4295016188 is 2^32 + 48892: no species, however a Long is narrowed.
    for (const species of ['1', '-48892', '9223372036854775807', '0', '4295016188'])
      expect([species, await get(`/species/homoSapiens/${species}`)]).toEqual([
        species,
        { status: 404, body: '{"code":404,"reason":"Not Found","messages":[]}\n' },
      ]);
  });

  it('answers the caller’s wrong input 400, never a 500', async () => {
    for (const path of [
      // Spring cannot convert them.
      '/species/homoSapiens/abc',
      '/species/homoSapiens/9223372036854775808',
      '/species/homoSapiens/48892?pageSize=x',
      '/species/homoSapiens/48892?page=x',
      '/species/homoSapiens/48892?pValue=x',
      '/species/homoSapiens/48892?min=x',
      '/species/homoSapiens/48892?max=x',
      '/species/homoSapiens/48892?importableOnly=x',
      // Java's 500s, declared: a species that trims to nothing (Spring's
      // MissingPathVariableException), a flag unboxed from null, a page
      // before the first pathway.
      '/species/homoSapiens/%20',
      '/species/homoSapiens/48892?importableOnly=%20',
      '/species/homoSapiens/48892?pageSize=2&page=1073741825',
      // FR-024.
      '/species/homoSapiens/48892?resource=nope',
    ])
      expect([path, (await get(path)).status]).toEqual([path, 400]);
  });

  it('finds the species before it refuses a blank flag, as compareSpecies runs first', async () => {
    expect((await get('/species/homoSapiens/1?importableOnly=%20')).status).toBe(404);
    expect((await get('/species/homoSapiens/1?resource=nope')).status).toBe(404);
  });

  it('answers a comparison’s token through the token reads', async () => {
    const { summary } = await compared('/species/homoSapiens/48892');
    const at = `/token/${summary.token}`;
    for (const path of [
      '',
      '/filter/species/48887',
      '/resources',
      '/notFound',
      '/page/R-HSA-3',
      '/pathways/binned',
      '/found/all/R-HSA-3',
      '/found/entities/R-HSA-3',
      '/reactions/R-HSA-3',
    ])
      expect([path, (await get(at + path)).status]).toEqual([path, 200]);
    // Found by its own identifier, mapped to the human orthologue's.
    const found = JSON.parse((await get(`${at}/found/entities/R-HSA-3`)).body) as {
      identifiers: { id: string; mapsTo: { ids: string[] }[] }[];
    };
    expect(found.identifiers.map((e) => [e.id, e.mapsTo.flatMap((m) => m.ids)])).toEqual([
      ['Q00005', ['P00001']],
    ]);
  });

  it('answers 503 on a service started without its analyses', async () => {
    const data = readData(await readDataFile(FIXTURE), 99);
    const state: DataState = { kind: 'ready', data };
    const bare = await new Promise<Server>((resolve) => {
      const started = app(() => state).listen(0, '127.0.0.1', () => resolve(started));
    });
    try {
      const at = `http://127.0.0.1:${(bare.address() as AddressInfo).port}/AnalysisService`;
      expect((await fetch(`${at}/species/homoSapiens/48892`)).status).toBe(503);
    } finally {
      await new Promise<void>((resolve) => bare.close(() => resolve()));
    }
  });

  it('answers every recorded request to operation 20 with its recorded status', async () => {
    const recorded = ['expression', 'gene-names', 'metabolites', 'operations'].flatMap((name) =>
      (
        JSON.parse(readFileSync(join(RECORDED, `${name}.json`), 'utf8')) as {
          route: string;
          status?: number;
        }[]
      ).filter(({ route }) => route.startsWith('GET /AnalysisService/species/'))
    );
    expect(recorded.map(({ route }) => route)).toEqual([
      'GET /AnalysisService/species/homoSapiens/1',
    ]);
    for (const { route, status = 200 } of recorded)
      expect([route, (await get(route.slice('GET /AnalysisService'.length))).status]).toEqual([
        route,
        status,
      ]);
  });
});

// #1589's review: the identifiers not found, in operation 25, come in the order Java's
// HashSets give them: getSyntheticUserData's walked by the analysis, the misses added to
// HierarchiesData's notFound, read back by Kryo (measured on JDK 11,
// fixtures/comparison-order-jdk11.json). In the file's order they differ.
describe('a comparison’s identifiers not found', () => {
  const measured = JSON.parse(
    readFileSync(join(__dirname, 'fixtures/comparison-order-jdk11.json'), 'utf8')
  ) as { file: string[]; notFound: string[]; operation25: string[] };
  const missing = new Set(measured.notFound);
  const model: Model = {
    resources: [['UNIPROT', 1]],
    // 48895: a hierarchy (pathway 20) and no entity of its own.
    species: [48887, 48892, 48895],
    pathways: [1, 10, 20],
    pathwayModels: [{ species: 0 }, { species: 1 }, { species: 2 }],
    entities: [
      { species: 0, resource: 0, mainId: 'H00001', pathways: [[0, []]] },
      // A mouse entity with a human orthologue (the human entity), or none.
      ...measured.file.map((mainId) => ({
        species: 1,
        resource: 0,
        mainId,
        pathways: [[1, []] as const],
        projection: missing.has(mainId) ? [] : [[0, 0] as const],
      })),
    ],
    keys: Object.fromEntries([
      ['H00001', [[0, 0]]],
      ...measured.file.map((id, e) => [id, [[0, e + 1]]]),
    ]) as Model['keys'],
    interactorKeys: {},
    interactors: [],
  };

  let own: AnalysisPool;
  let started: Server;
  let at = '';
  beforeAll(async () => {
    own = new AnalysisPool(dataSource(model), 99, { size: 1 });
    await own.ready;
    const folder = await ResultStore.open(mkdtempSync(join(scratch, 'order-')), 1_000_000);
    const state: DataState = {
      kind: 'ready',
      data: dataFile(model),
      analyses: { pool: own, results: folder },
    };
    started = await new Promise<Server>((resolve) => {
      const s = app(() => state).listen(0, '127.0.0.1', () => resolve(s));
    });
    at = `http://127.0.0.1:${(started.address() as AddressInfo).port}/AnalysisService`;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => started.close(() => resolve()));
    await own.close();
  });

  it('come in Java’s order, not the data file’s', async () => {
    const compared = (await (await fetch(`${at}/species/homoSapiens/48892`)).json()) as {
      summary: { token: string };
      identifiersNotFound: number;
    };
    expect(compared.identifiersNotFound).toBe(measured.notFound.length);
    const notFound = (await (
      await fetch(`${at}/token/${compared.summary.token}/notFound`)
    ).json()) as { id: string }[];
    expect(notFound.map(({ id }) => id)).toEqual(measured.operation25);
  });

  it('answers a species with a hierarchy and no identifier of its own: nothing found', async () => {
    // getSyntheticUserData's empty set: analysed, no pathway hit, nothing not found.
    const answer = await fetch(`${at}/species/homoSapiens/48895`);
    expect(answer.status).toBe(200);
    expect(
      (await answer.json()) as { pathwaysFound: number; identifiersNotFound: number }
    ).toMatchObject({ pathwaysFound: 0, identifiersNotFound: 0 });
  });
});
