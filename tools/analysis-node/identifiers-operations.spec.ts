// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readData } from './core/data.ts';
import type { DataState } from './data-state.ts';
import { readDataFile } from './data-file.ts';
import { AnalysisPool } from './pool.ts';
import { ResultStore } from './results.ts';
import { app } from './server.ts';

/**
 * Operations 3-5, 7 and 8 (spec 040 T033b-2b, contracts/operations.md):
 * `GET /identifier/{id}` and its projection, `POST /identifiers/`, and the
 * two uploads, over HTTP on the exporter's fixture (deploy/analysis-export,
 * FlatTest): P00001 and P00002 human (UniProt), Q00005 P00001's mouse
 * orthologue, GENE1 an HGNC name of P00001; pathways R-HSA-1 to R-HSA-3
 * (human, 48887, taxonomy 9606) and R-MMU-10 (mouse, 48892, 10090).
 * Operation 6 and what all six share (the store, the filters, the Integers)
 * are identifiers-endpoints.spec.ts's.
 */
const FIXTURE = join(__dirname, '../../deploy/analysis-export/src/test/resources/fixture.flat');
const RECORDED = join(__dirname, '../analysis-types/recorded');
const scratch = mkdtempSync(join(tmpdir(), 'analysis-node-operations-'));

let pool: AnalysisPool;
let server: Server;
let base = '';

beforeAll(async () => {
  const source = await readDataFile(FIXTURE);
  const data = readData(source, 99);
  pool = new AnalysisPool(source, 99, { size: 1 });
  await pool.ready;
  const results = await ResultStore.open(mkdtempSync(join(scratch, 'results-')), 1_000_000);
  const state: DataState = { kind: 'ready', data, analyses: { pool, results } };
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

const ask = async (method: string, path: string, body?: BodyInit, type?: string) => {
  const response = await fetch(`${base}/AnalysisService${path}`, {
    method,
    body: body ?? null,
    headers: type ? { 'content-type': type } : {},
  });
  return {
    status: response.status,
    type: response.headers.get('content-type'),
    allow: response.headers.get('allow'),
    body: await response.text(),
  };
};
const get = (path: string) => ask('GET', path);
const post = (path: string, body: string) => ask('POST', path, body, 'text/plain');
const upload = (
  path: string,
  file: string,
  name = 'ids.txt',
  fields: Record<string, string> = {}
) => {
  const form = new FormData();
  for (const [field, value] of Object.entries(fields)) form.append(field, value);
  form.append('file', new Blob([file], { type: 'text/plain' }), name);
  return ask('POST', path, form);
};
/** An upload written out, for what FormData cannot send (a NUL in a file name). */
const rawUpload = (path: string, disposition: string, file: string) =>
  ask(
    'POST',
    path,
    `--b\r\nContent-Disposition: form-data; name="file"; ${disposition}\r\n` +
      `Content-Type: text/plain\r\n\r\n${file}\r\n--b--\r\n`,
    'multipart/form-data; boundary=b'
  );

/** A GET written on a socket, its target as given: what fetch would rewrite (`\\`, `..`, an absolute URL). */
const rawGet = (target: string) =>
  new Promise<{ status: number; head: string; body: string }>((resolve, reject) => {
    const { port } = server.address() as AddressInfo;
    const socket = connect(port, '127.0.0.1', () =>
      socket.write(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)
    );
    let text = '';
    socket.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
    socket.on('error', reject);
    socket.on('end', () => {
      const [head = '', body = ''] = text.split('\r\n\r\n');
      resolve({ status: Number(head.split(' ')[1]), head, body });
    });
  });

interface Result {
  summary: Record<string, unknown> & { token: string };
  pathways: { stId: string; species: { dbId: number } }[];
  speciesSummary: { dbId: number; pathways: number; filtered: number }[];
  pathwaysFound: number;
  identifiersNotFound: number;
}
const result = (body: string) => JSON.parse(body) as Result;
const stIds = (body: string) => result(body).pathways.map((p) => p.stId);

describe('GET /identifier/{id} and /identifier/{id}/projection', () => {
  it('analyses the identifier in every species, or projected to human', async () => {
    const { status, type, body } = await get('/identifier/Q00005');
    expect([status, type]).toEqual([200, 'application/json;charset=UTF-8']);
    const { summary, pathways } = result(body);
    expect(summary).toEqual({
      token: summary.token,
      projection: false,
      interactors: false,
      type: 'OVERREPRESENTATION',
      sampleName: '',
      text: true,
      includeDisease: true,
    });
    // Mouse's own pathway, unprojected; projected, its human orthologue's.
    expect(pathways.map((p) => [p.stId, p.species.dbId])).toEqual([['R-MMU-10', 48892]]);
    const projected = result((await get('/identifier/Q00005/projection')).body);
    expect(projected.summary['projection']).toBe(true);
    expect(projected.pathways.map((p) => p.species.dbId)).toEqual([48887, 48887, 48887]);
  });

  it('keys the path’s text as posted text is keyed, as Java’s MD5 of it', async () => {
    const path = result((await get('/identifier/P00002')).body);
    const posted = result((await post('/identifiers/', 'P00002')).body);
    expect(posted.summary.token).toBe(path.summary.token);
    const projected = result((await get('/identifier/P00002/projection')).body);
    expect(projected.summary.token).not.toBe(path.summary.token);
    expect(result((await post('/identifiers/projection', 'P00002')).body).summary.token).toBe(
      projected.summary.token
    );
  });

  it('decodes the path as Spring decodes a path variable', async () => {
    // GENE%31 is GENE1, an HGNC name of P00001.
    expect(result((await get('/identifier/GENE%31')).body).pathwaysFound).toBe(3);
    // Not UTF-8: U+FFFD, an identifier found nowhere, where decodeURIComponent throws.
    const replaced = await get('/identifier/%FF');
    expect(replaced.status).toBe(200);
    expect(result(replaced.body).identifiersNotFound).toBe(1);
    // An encoded `;` is part of the identifier.
    expect(result((await get('/identifier/P00001%3Bx')).body).identifiersNotFound).toBe(1);
    // Spring's trailing-slash match.
    expect((await get('/identifier/P00001/')).status).toBe(200);
    expect((await get('/identifier/P00001/projection/')).status).toBe(200);
  });

  it.each([
    ['an encoded slash', '/identifier/P%2F1', 400],
    ['an encoded backslash', '/identifier/P%5C1', 400],
    ['a malformed escape', '/identifier/P%zz', 400],
    ['an encoded NUL', '/identifier/P%001', 400],
  ])('answers %s with Tomcat’s 400 page', async (_, path, status) => {
    const answer = await get(path);
    expect([answer.status, answer.type]).toEqual([status, 'text/html; charset=utf-8']);
    expect(answer.body).toContain('HTTP Status 400 – Bad Request');
  });

  // #1577's review: an absolute-form target (`GET http://host/…`), which Express and
  // Tomcat route by its path, analysed its host's first segment.
  it('reads the identifier of an absolute-form target from its path', async () => {
    const answer = await rawGet('/AnalysisService/identifier/GENE%31?pageSize=1&page=1');
    const absolute = await rawGet('http://x/AnalysisService/identifier/GENE%31?pageSize=1&page=1');
    expect(absolute.status).toBe(200);
    expect(result(absolute.body).pathwaysFound).toBe(3);
    expect(result(absolute.body).summary.token).toBe(result(answer.body).summary.token);
  });

  // Measured on Java, 1 Jan 2027: Spring matches the path as sent, so `..` and
  // `%2e%2e` are the identifier "..", `.` the identifier "."; a raw backslash is
  // Tomcat's 400, and `/identifier/P04637/../P04637` Spring's 404.
  it('takes dot segments as Java does, and a raw backslash as Tomcat does', async () => {
    const dots = result((await rawGet('/AnalysisService/identifier/..')).body);
    expect(dots.identifiersNotFound).toBe(1);
    const encoded = result((await rawGet('/AnalysisService/identifier/%2e%2e')).body);
    expect(encoded.summary.token).toBe(dots.summary.token);
    const dot = result((await rawGet('/AnalysisService/identifier/.')).body);
    expect(dot.summary.token).not.toBe(dots.summary.token);
    expect((await rawGet('/AnalysisService/identifier/P00001/../P00001')).status).toBe(404);
    const backslash = await rawGet('/AnalysisService/identifier/a\\b');
    expect(backslash.status).toBe(400);
    expect(backslash.body).toContain('HTTP Status 400 – Bad Request');
    expect(backslash.head.toLowerCase()).not.toContain('access-control-allow-origin');
  });

  it('answers a matrix parameter with Spring’s 404 and the CORS header', async () => {
    const response = await fetch(`${base}/AnalysisService/identifier/P00001;x=1`);
    expect(response.status).toBe(404);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('answers a matrix parameter, no identifier or another segment with Spring’s 404', async () => {
    for (const path of [
      '/identifier/P00001;x=1',
      '/identifier/',
      '/identifier//projection',
      '/identifier/P00001/other',
    ]) {
      const answer = await get(path);
      expect([path, answer.status]).toEqual([path, 404]);
      expect(JSON.parse(answer.body)).toMatchObject({ status: 404, error: 'Not Found' });
    }
  });

  it('allows GET alone on the path, as Spring’s OPTIONS and 405 say', async () => {
    expect((await ask('OPTIONS', '/identifier/P00001')).allow).toBe('GET,HEAD,OPTIONS');
    const refused = await ask('POST', '/identifier/P00001/projection', 'x', 'text/plain');
    expect([refused.status, refused.allow]).toEqual([405, 'GET,HEAD,OPTIONS']);
  });

  it.each([
    ['?interactors=maybe', 400],
    ['?interactors=%20', 400],
    ['?page=1.5', 400],
    ['?resource=NOT_A_RESOURCE', 400],
    ['?pageSize=1&page=2', 200],
  ])('binds %s as the projection does (%i)', async (query, status) => {
    expect((await get(`/identifier/P00001${query}`)).status).toBe(status);
    expect((await get(`/identifier/P00001/projection${query}`)).status).toBe(status);
  });
});

describe('the species list', () => {
  const both = 'P00001\nQ00005';
  const species = async (query: string, path = '/identifiers/') =>
    stIds((await post(`${path}?${query}`, both)).body);
  const all = ['R-MMU-10', 'R-HSA-3', 'R-HSA-2', 'R-HSA-1'];

  it('keeps every species’ pathways without one', async () => {
    expect((await species('')).sort()).toEqual([...all].sort());
  });

  it.each([
    // getSpecies: digits a taxonomy id, then a database id.
    ['species=10090', ['R-MMU-10']],
    ['species=48892', ['R-MMU-10']],
    // A name: trimmed, spaces made one, lower-cased, `_` a space, capitalised.
    ['species=Mus%20musculus', ['R-MMU-10']],
    ['species=%20MUS__musculus%20', ['R-MMU-10']],
    ['species=mus%20%20%20musculus', ['R-MMU-10']],
    // Each part in turn, those not found dropped; a repeated parameter joined by `,`.
    ['species=nope,9606', ['R-HSA-3', 'R-HSA-2', 'R-HSA-1']],
    ['species=10090&species=homo%20sapiens', all],
  ])('filters by %s', async (query, expected) => {
    expect((await species(query)).sort()).toEqual([...expected].sort());
  });

  it.each([
    'species=',
    'species=nope',
    'species=,',
    // Neither a taxonomy id nor a database id of the data file's.
    'species=12345',
  ])('filters nothing when no species is found (%s), as Java’s empty list', async (query) => {
    expect((await species(query)).sort()).toEqual([...all].sort());
  });

  it('counts each species’ pathways kept in the species summary', async () => {
    const answer = result((await post('/identifiers/?species=10090', both)).body);
    expect(answer.pathwaysFound).toBe(1);
    const counted = answer.speciesSummary.map((s) => [s.dbId, s.pathways, s.filtered]);
    expect(counted.sort()).toEqual([
      [48887, 3, 0],
      [48892, 1, 1],
    ]);
  });

  it('refuses a database id past a Long, Java’s 500, with a 400', async () => {
    const answer = await post('/identifiers/?species=9223372036854775808', both);
    expect(answer.status).toBe(400);
    expect(JSON.parse(answer.body)).toMatchObject({
      code: 400,
      messages: [
        "'9223372036854775808' is no species: a database id must be at most 9223372036854775807",
      ],
    });
    expect((await post('/identifiers/?species=9223372036854775807', both)).status).toBe(200);
  });

  it('is bound by operations 3, 4, 5 and 7 alone, as each method declares it', async () => {
    // Projected, the pathways are human's: none is mouse's.
    expect(stIds((await get('/identifier/Q00005/projection?species=10090')).body)).toEqual([]);
    expect(stIds((await get('/identifier/Q00005?species=9606')).body)).toEqual([]);
    const form = await upload('/identifiers/form?species=9606', both, 'species.txt');
    expect(stIds(form.body).sort()).toEqual(['R-HSA-1', 'R-HSA-2', 'R-HSA-3']);
    // Operations 6 and 8 declare no `species`.
    expect(stIds((await post('/identifiers/projection?species=10090', both)).body)).toHaveLength(3);
    const projected = await upload('/identifiers/form/projection?species=10090', both, 'p.txt');
    expect(stIds(projected.body)).toHaveLength(3);
  });
});

describe('POST /identifiers/form and /identifiers/form/projection', () => {
  it('analyses the file, its name in the summary', async () => {
    const { status, body } = await upload('/identifiers/form', 'P00001\nP00002', 'dir/ids.tsv');
    expect(status).toBe(200);
    const { summary, pathways } = result(body);
    // getOriginalFilename: after the last `/`; the summary's text false.
    expect(summary).toEqual({
      token: summary.token,
      projection: false,
      interactors: false,
      type: 'OVERREPRESENTATION',
      sampleName: '',
      text: false,
      includeDisease: true,
      fileName: 'ids.tsv',
    });
    // Jackson's order, as Java answered an upload on 1 Jan 2027.
    expect(body).toContain('"text":false,"includeDisease":true,"fileName":"ids.tsv"},');
    expect(pathways.map((p) => p.stId).sort()).toEqual(['R-HSA-1', 'R-HSA-2', 'R-HSA-3']);
    // Keyed by the text, as posted text: the first submission's summary kept.
    const posted = result((await post('/identifiers/', 'P00001\nP00002')).body);
    expect(posted.summary).toEqual(summary);
  });

  it('keeps the name up to a `?`, and a name it leaves empty', async () => {
    const named = async (name: string, file: string) =>
      result((await upload('/identifiers/form/projection', file, name)).body).summary['fileName'];
    expect(await named('C:\\data\\x.txt?v=2', 'P00002 Q00005')).toBe('x.txt');
    expect(await named('?v=2', 'P00001 P00002 Q00005')).toBe('');
  });

  it('keeps a text summary for a file with an empty name', async () => {
    const answer = result(
      (await rawUpload('/identifiers/form', 'filename=""', 'P00001 GENE1')).body
    );
    expect(answer.summary['text']).toBe(true);
    expect(answer.summary).not.toHaveProperty('fileName');
  });

  it.each([
    ['made of `?` alone (the split leaves nothing)', 'filename="dir/??"'],
    ['holding a NUL (InvalidFileNameException)', 'filename="a\0b.txt"'],
  ])('refuses a file name %s, Java’s 500, with a 400', async (_, disposition) => {
    const answer = await rawUpload('/identifiers/form', disposition, 'P00002 GENE1');
    expect(answer.status).toBe(400);
    expect(JSON.parse(answer.body)).toMatchObject({
      code: 400,
      messages: ['the file name must hold no NUL and more than `?`'],
    });
  });

  it('reads the parameters from the form’s fields before the query’s', async () => {
    const fields = { species: '10090', pageSize: '1', page: '1' };
    const query = '?species=9606&pageSize=2';
    const answer = await upload(`/identifiers/form${query}`, 'P00001\nQ00005', 'f.txt', fields);
    // `species` is "10090,9606": both species; an Integer's first value is the field's: one a page.
    expect(result(answer.body).pathwaysFound).toBe(4);
    expect(stIds(answer.body)).toHaveLength(1);
    const refused = await upload('/identifiers/form', 'P00001', 'f.txt', { interactors: 'maybe' });
    expect(refused.status).toBe(400);
  });

  it('answers as the mapping’s upload does: no file 400, not text or empty 415', async () => {
    const form = new FormData();
    form.append('other', 'P00001');
    expect((await ask('POST', '/identifiers/form', form)).status).toBe(400);
    expect((await upload('/identifiers/form', '')).status).toBe(415);
    expect((await upload('/identifiers/form/projection', '\u0000\u0001\u0002\u0003')).status).toBe(
      415
    );
    const text = await ask('POST', '/identifiers/form', 'P00001', 'text/plain');
    expect(text.status).toBe(415);
  });
});

describe('the recordings', () => {
  it('answers every recorded request to operations 3-5, 7 and 8 as it was answered', async () => {
    const recorded = ['expression', 'gene-names', 'metabolites', 'operations'].flatMap((name) =>
      (
        JSON.parse(readFileSync(join(RECORDED, `${name}.json`), 'utf8')) as {
          route: string;
          status?: number;
        }[]
      ).filter(({ route }) =>
        /^(GET \/AnalysisService\/identifier\/|POST \/AnalysisService\/identifiers\/(form)?(\/projection)?(\?|$))/.test(
          route
        )
      )
    );
    const asked = recorded.map(({ route }) => route.replace(/\?.*/, ''));
    expect(asked.sort()).toEqual(
      [
        'GET /AnalysisService/identifier/P04637',
        'GET /AnalysisService/identifier/P04637/projection',
        'POST /AnalysisService/identifiers/',
        'POST /AnalysisService/identifiers/',
        'POST /AnalysisService/identifiers/',
        'POST /AnalysisService/identifiers/form',
        'POST /AnalysisService/identifiers/form/projection',
      ].sort()
    );
    for (const { route, status = 200 } of recorded) {
      const [method = '', target = ''] = route.split(' ');
      const path = target.replace('/AnalysisService', '');
      // The recorded error is Java's to an empty body; the others, an analysis.
      const answer = path.includes('/form')
        ? await upload(path, 'P00001')
        : method === 'GET'
          ? await get(path)
          : await post(path, status === 200 ? 'P00001' : '');
      expect([route, answer.status]).toEqual([route, status]);
    }
  });
});
