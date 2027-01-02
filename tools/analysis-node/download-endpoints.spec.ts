// @vitest-environment node
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { get, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readData } from './core/data.ts';
import type { DataState } from './data-state.ts';
import { readDataFile } from './data-file.ts';
import { DOWNLOAD_CASES, demoResult } from './java-probes/download-cases.ts';
import { AnalysisPool } from './pool.ts';
import { ResultStore } from './results.ts';
import { app, writeParts, type PartsResponse } from './server.ts';
import { tokenFor, tokenNameAt } from '../java-compat/analysis-token.ts';

/**
 * The CSV downloads, operations 34-36 (spec 040 T041a, contracts/operations.md),
 * over HTTP on the exporter's fixture (deploy/analysis-export, FlatTest;
 * release 99). An imported case's files are Java's own, byte for byte
 * (fixtures/download-jdk11.json, measured on JDK 11 with analysis-service
 * `9b147e1`'s DownloadHelper, see download-csv.spec.ts); the headers are
 * those recorded from Java on beta (e2e/har: `text/csv;charset=UTF-8`,
 * `accept-ranges: bytes`, a length, no `Content-Disposition`). What an
 * analysis's and a species comparison's files hold is read from Java's
 * source, not measured.
 */
const FIXTURE = join(__dirname, '../../deploy/analysis-export/src/test/resources/fixture.flat');
const JAVA = (
  JSON.parse(readFileSync(join(__dirname, 'fixtures', 'download-jdk11.json'), 'utf8')) as {
    cases: Record<string, unknown>[];
  }
).cases;
const java = (name: string, download: string) =>
  String(JAVA.find((c) => c['case'] === name)?.[download]);
const scratch = mkdtempSync(join(tmpdir(), 'analysis-node-downloads-'));

let pool: AnalysisPool;
let server: Server;
let base = '';
let state: DataState;
const never = () => {
  throw new Error('the service is not ready');
};

const ask = async (path: string, init: RequestInit = {}) => {
  const response = await fetch(`${base}/AnalysisService${path}`, init);
  return {
    status: response.status,
    type: response.headers.get('content-type'),
    headers: response.headers,
    body: Buffer.from(await response.arrayBuffer()),
  };
};
const posted = async (path: string, body: string, type: string) => {
  const answer = await ask(path, { method: 'POST', body, headers: { 'content-type': type } });
  expect([path, answer.status]).toEqual([path, 200]);
  // An import answers its summary (`token` at the top); an analysis, its result.
  const read = JSON.parse(answer.body.toString('utf8')) as {
    token?: string;
    summary?: { token: string };
  };
  return read.token ?? read.summary?.token ?? '';
};
const imported = (name: string) =>
  posted('/import/', DOWNLOAD_CASES[name] ?? '', 'application/json');
const text = async (path: string) => {
  const answer = await ask(path);
  expect([path, answer.status, answer.type]).toEqual([path, 200, 'text/csv;charset=UTF-8']);
  return answer.body.toString('utf8');
};

beforeAll(async () => {
  const source = await readDataFile(FIXTURE);
  const data = readData(source, 99);
  pool = new AnalysisPool(source, 99, { size: 1 });
  await pool.ready;
  const results = await ResultStore.open(mkdtempSync(join(scratch, 'results-')), 1_000_000);
  state = { kind: 'ready', data, analyses: { pool, results } };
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

describe('operations 34-36', () => {
  it("answers an imported result's files as Java writes them, under Java's headers", async () => {
    for (const name of ['plain', 'text', 'interactors']) {
      const token = await imported(name);
      for (const [path, download] of [
        [`/download/${token}/pathways/TOTAL/result.csv`, 'pathways/TOTAL'],
        [`/download/${token}/pathways/uniprotkb/result.csv`, 'pathways/uniprotkb'],
        [`/download/${token}/entities/found/TOTAL/mapping.csv`, 'found/TOTAL'],
        [`/download/${token}/entities/found/ENSEMBL/mapping.csv`, 'found/ENSEMBL'],
        [`/download/${token}/entities/notfound/not_found.csv`, 'notfound'],
      ] as const) {
        const answer = await ask(path);
        const expected = Buffer.from(java(name, download), 'utf8');
        expect([name, path, answer.status, answer.type]).toEqual([
          name,
          path,
          200,
          'text/csv;charset=UTF-8',
        ]);
        expect(answer.body.equals(expected)).toBe(true);
        expect(answer.headers.get('content-length')).toBe(String(expected.length));
        expect(answer.headers.get('accept-ranges')).toBe('bytes');
        expect(answer.headers.get('content-disposition')).toBeNull();
      }
    }
  });

  it('takes any file name, an empty one too, and a trailing slash, as Spring matches them', async () => {
    const token = await imported('plain');
    const expected = java('plain', 'pathways/TOTAL');
    // A name past the file system's 255 bytes: Java's temporary file, its 500 (declared).
    for (const name of ['result', '', 'a.b', 'x'.repeat(300), '%C3%A9', 'result.csv'])
      expect(await text(`/download/${token}/pathways/TOTAL/${name}.csv`)).toBe(expected);
    expect(await text(`/download/${token}/pathways/TOTAL/result.csv/`)).toBe(expected);
    expect((await ask(`/download/${token}/pathways/TOTAL/result.txt`)).status).toBe(404);
    expect((await ask(`/download/${token}/pathways/TOTAL/`)).status).toBe(404);
  });

  it('answers a HEAD with the length alone, and a Range whole (declared)', async () => {
    const token = await imported('plain');
    const path = `/download/${token}/entities/notfound/x.csv`;
    const head = await ask(path, { method: 'HEAD' });
    expect([head.status, head.body.length]).toEqual([200, 0]);
    expect(head.headers.get('content-length')).toBe(String(java('plain', 'notfound').length));
    const ranged = await ask(path, { headers: { range: 'bytes=0-3' } });
    expect([ranged.status, ranged.body.toString('utf8')]).toEqual([200, java('plain', 'notfound')]);
  });

  it('refuses a resource that names none, 400 (FR-024), where Java writes the header', async () => {
    const token = await imported('plain');
    for (const path of ['pathways/NCBI_GENE/x.csv', 'entities/found/nope/x.csv']) {
      const answer = await ask(`/download/${token}/${path}`);
      expect([path, answer.status, answer.body.toString('utf8')]).toEqual([
        path,
        400,
        `{"code":400,"reason":"Bad Request","messages":["'${path.split('/').at(-2) ?? ''}' is not a resource"]}\n`,
      ]);
    }
    // An auxiliary resource names one: its header alone, as Java (no reaction found in it).
    expect(await text(`/download/${token}/pathways/EMBL/x.csv`)).toBe(
      java('plain', 'pathways/EMBL')
    );
  });

  it('is 400 undecodable, 404 older than 7 days, 410 within them and not held', async () => {
    const recent = tokenFor(tokenNameAt(new Date(Date.now() - 86_400_000), 1));
    for (const file of [
      'pathways/TOTAL/x.csv',
      'entities/found/TOTAL/x.csv',
      'entities/notfound/x.csv',
    ]) {
      expect((await ask(`/download/%21%21%21%21/${file}`)).status).toBe(400);
      expect((await ask(`/download/MjAyMDAxMDEwMDAwMDBfMQ%3D%3D/${file}`)).status).toBe(404);
      const gone = await ask(`/download/${recent}/${file}`);
      expect([gone.status, gone.body.toString('utf8')]).toEqual([
        410,
        '{"code":410,"reason":"Gone","messages":[]}\n',
      ]);
    }
  });

  it("answers Spring's 406 to an Accept that takes no text/csv", async () => {
    const token = await imported('plain');
    const answer = await ask(`/download/${token}/entities/notfound/x.csv`, {
      headers: { accept: 'application/json' },
    });
    expect(answer.status).toBe(406);
  });

  it("answers an analysis's and a species comparison's files", async () => {
    const analysis = await posted(
      '/identifiers/',
      'P00001\nP00002\nNOPE1\nNOPE2\nQ00005',
      'text/plain'
    );
    const rows = (await text(`/download/${analysis}/pathways/TOTAL/x.csv`)).split('\n');
    // By TOTAL p-value (token-endpoints.spec.ts), each stored pathway, disease included.
    expect(rows.slice(1, -1).map((row) => row.split(',')[0])).toEqual([
      'R-MMU-10',
      'R-HSA-3',
      'R-HSA-2',
      'R-HSA-1',
    ]);
    expect(await text(`/download/${analysis}/entities/notfound/x.csv`)).toBe(
      'Not found\nNOPE1\nNOPE2\n'
    );
    const found = await text(`/download/${analysis}/entities/found/UNIPROT/x.csv`);
    expect(found.split('\n')[0]).toBe('Submitted identifier,Found identifier');

    const comparing = await ask('/species/homoSapiens/48892');
    expect(comparing.status).toBe(200);
    const comparison = (
      JSON.parse(comparing.body.toString('utf8')) as { summary: { token: string } }
    ).summary.token;
    const compared = (await text(`/download/${comparison}/pathways/TOTAL/x.csv`)).split('\n');
    expect(compared.slice(1, -1).map((row) => row.split(',')[0])).toEqual([
      'R-HSA-3',
      'R-HSA-2',
      'R-HSA-1',
    ]);
    expect(await text(`/download/${comparison}/entities/found/TOTAL/x.csv`)).toBe(
      'Submitted identifier,Found identifier,Resource\nQ00005,P00001,UNIPROT\n'
    );
  });

  it('answers 503 on a service started without its analyses', async () => {
    const bare = await new Promise<Server>((resolve) => {
      const ready: DataState = {
        kind: 'ready',
        data: state.kind === 'ready' ? state.data : never(),
      };
      const started = app(() => ready).listen(0, '127.0.0.1', () => resolve(started));
    });
    try {
      const at = `http://127.0.0.1:${(bare.address() as AddressInfo).port}/AnalysisService/download/x`;
      for (const file of [
        '/pathways/TOTAL/x.csv',
        '/entities/found/TOTAL/x.csv',
        '/entities/notfound/x.csv',
        '/result.json',
        '/result.json.gz',
      ])
        expect([file, (await fetch(at + file)).status]).toEqual([file, 503]);
    } finally {
      await new Promise<void>((resolve) => bare.close(() => resolve()));
    }
  });
});

/** T041b's fixture: Java's files of each case (result-json.spec.ts). */
const RESULTS = (
  JSON.parse(readFileSync(join(__dirname, 'fixtures', 'result-json-jdk11.json'), 'utf8')) as {
    cases: Record<string, string>[];
  }
).cases;
/**
 * Java's file of a case, as this service answers it over HTTP: the summary's
 * token the one the import minted, and its server the one asked (the probe's
 * `TOKEN` and `http://localhost`).
 */
const javaResult = (name: string, file: string, token: string) => {
  const measured = RESULTS.find((c) => c['case'] === name)?.[file] ?? '';
  const text =
    file === 'result.json.gz'
      ? gunzipSync(Buffer.from(measured, 'base64')).toString('utf8')
      : measured;
  return text
    .replace('{"summary":{"token":"TOKEN",', `{"summary":{"token":${JSON.stringify(token)},`)
    .replace('"server":"http://localhost",', `"server":"${base.replace(/:\d+$/, '')}",`);
};

describe('operations 37 and 38', () => {
  it("answers an imported result's files as Java writes them, under Java's headers", async () => {
    for (const name of ['plain', 'text', 'interactors', 'statistics', 'demo']) {
      const token =
        name === 'demo'
          ? await posted('/import/', demoResult(), 'application/json')
          : await imported(name);
      for (const query of ['', '?importableOnly=true', '?importableOnly=false']) {
        const answer = await ask(`/download/${token}/result.json${query}`);
        const expected = Buffer.from(javaResult(name, 'result.json', token), 'utf8');
        expect([name, query, answer.status, answer.type]).toEqual([
          name,
          query,
          200,
          'application/json;charset=UTF-8',
        ]);
        expect(answer.body.equals(expected)).toBe(true);
        // Chunked, no length, as Java writes a JSON answer (recorded on beta).
        expect(answer.headers.get('content-length')).toBeNull();
        expect(answer.headers.get('transfer-encoding')).toBe('chunked');
        expect(answer.headers.get('content-disposition')).toBeNull();
      }
      const gz = await ask(`/download/${token}/result.json.gz`);
      expect([name, gz.status, gz.type]).toEqual([name, 200, 'application/x-gzip;charset=UTF-8']);
      expect(gunzipSync(gz.body).toString('utf8')).toBe(javaResult(name, 'result.json.gz', token));
      expect(gz.body.subarray(0, 10).toString('hex')).toBe('1f8b0800000000000000');
      expect(gz.headers.get('content-length')).toBe(String(gz.body.length));
      expect(gz.headers.get('content-disposition')).toBe('attachment; filename="result.json.gz"');
      expect(gz.headers.get('accept-ranges')).toBe('bytes');
      expect(gz.headers.get('content-encoding')).toBeNull();
    }
  });

  it("answers each token's own .gz, not another result's", async () => {
    const tokens = [await imported('plain'), await imported('numbers'), await imported('text')];
    for (const [at, name] of ['plain', 'numbers', 'text'].entries()) {
      const token = tokens[at] ?? '';
      const gz = await ask(`/download/${token}/result.json.gz`);
      expect([name, gunzipSync(gz.body).toString('utf8')]).toEqual([
        name,
        javaResult(name, 'result.json.gz', token),
      ]);
    }
  });

  it("answers a species comparison's files without its species, sample name or warnings", async () => {
    const comparing = await ask('/species/homoSapiens/48892');
    const token = (JSON.parse(comparing.body.toString('utf8')) as { summary: { token: string } })
      .summary.token;
    const server = base.replace(/:\d+$/, '');
    const json = (await ask(`/download/${token}/result.json`)).body.toString('utf8');
    expect(json).toMatch(
      new RegExp(
        `^\\{"summary":\\{"token":"${token}","version":99,"projection":false,"interactors":false,` +
          `"type":"SPECIES_COMPARISON","server":"${server}","includeDisease":true\\},` +
          '"expressionSummary":\\{"columnNames":\\[\\]\\},"pathways":\\[\\{.*\\],"notFound":\\[.*\\]\\}$'
      )
    );
    expect(json).not.toContain('warnings');
    const text = gunzipSync((await ask(`/download/${token}/result.json.gz`)).body).toString('utf8');
    expect(text).toContain(
      `"type":"SPECIES_COMPARISON","sampleName":null,"server":"${server}","includeDisease":true,"gsaToken":null,"gsaMethod":null},"expressionSummary":{"columnNames":[],"min":null,"max":null}`
    );
    expect(text.endsWith(',"warnings":null}')).toBe(true);
  });

  it("writes an analysis's file in both forms alike, 38's nulls aside", async () => {
    const token = await posted('/identifiers/', 'P00001\nP00002\nNOPE1\nQ00005', 'text/plain');
    const json = JSON.parse(
      (await ask(`/download/${token}/result.json`)).body.toString('utf8')
    ) as { pathways: unknown[] };
    const gz = await ask(`/download/${token}/result.json.gz`);
    const withoutNulls = JSON.stringify(
      JSON.parse(gunzipSync(gz.body).toString('utf8')),
      (_, v: unknown) => (v === null ? undefined : v)
    );
    expect(JSON.stringify(json)).toBe(withoutNulls);
    expect(json.pathways.length).toBeGreaterThan(0);
  });

  it('answers a HEAD with no body: 38 with its length, 37 chunked without one', async () => {
    const token = await imported('plain');
    const gz = await ask(`/download/${token}/result.json.gz`);
    const gzHead = await ask(`/download/${token}/result.json.gz`, { method: 'HEAD' });
    expect([gzHead.status, gzHead.body.length]).toEqual([200, 0]);
    expect(gzHead.headers.get('content-length')).toBe(String(gz.body.length));
    const head = await ask(`/download/${token}/result.json`, { method: 'HEAD' });
    expect([head.status, head.body.length, head.headers.get('content-length')]).toEqual([
      200,
      0,
      null,
    ]);
    // A Range on 38 answered whole (declared).
    const ranged = await ask(`/download/${token}/result.json.gz`, {
      headers: { range: 'bytes=0-3' },
    });
    expect([ranged.status, ranged.body.equals(gz.body)]).toEqual([200, true]);
  });

  it('binds importableOnly as Spring does: one it cannot convert 400, a blank one 400 after the token (declared)', async () => {
    const token = await imported('plain');
    expect((await ask(`/download/${token}/result.json?importableOnly=maybe`)).status).toBe(400);
    expect(
      (await ask(`/download/MjAyMDAxMDEwMDAwMDBfMQ%3D%3D/result.json?importableOnly=maybe`)).status
    ).toBe(400);
    expect(
      (await ask(`/download/MjAyMDAxMDEwMDAwMDBfMQ%3D%3D/result.json?importableOnly=%20`)).status
    ).toBe(404);
    expect((await ask(`/download/${token}/result.json?importableOnly=%20`)).status).toBe(400);
    expect((await ask(`/download/${token}/result.json?importableOnly=`)).status).toBe(200);
  });

  it('is 400 undecodable, 404 older than 7 days, 410 within them; 38 names its attachment on each', async () => {
    const recent = tokenFor(tokenNameAt(new Date(Date.now() - 86_400_000), 1));
    for (const file of ['result.json', 'result.json.gz']) {
      const attachment = file.endsWith('.gz') ? 'attachment; filename="result.json.gz"' : null;
      for (const [token, status] of [
        ['%21%21%21%21', 400],
        ['MjAyMDAxMDEwMDAwMDBfMQ%3D%3D', 404],
        [recent, 410],
      ] as const) {
        const answer = await ask(`/download/${token}/${file}`);
        expect([file, answer.status, answer.type]).toEqual([
          file,
          status,
          'application/json;charset=UTF-8',
        ]);
        expect(answer.headers.get('content-disposition')).toBe(attachment);
      }
    }
  });

  it('negotiates the Accept as Spring does: 38 takes either gzip type, and is x-gzip whatever it asked', async () => {
    const token = await imported('plain');
    for (const accept of ['application/gzip', 'application/x-gzip', '*/*']) {
      const answer = await ask(`/download/${token}/result.json.gz`, { headers: { accept } });
      expect([accept, answer.status, answer.type]).toEqual([
        accept,
        200,
        'application/x-gzip;charset=UTF-8',
      ]);
    }
    expect(
      (await ask(`/download/${token}/result.json.gz`, { headers: { accept: 'application/json' } }))
        .status
    ).toBe(406);
    expect(
      (await ask(`/download/${token}/result.json`, { headers: { accept: 'text/csv' } })).status
    ).toBe(406);
    expect((await ask(`/download/${token}/result.json/`)).status).toBe(200);
    expect((await ask(`/download/${token}/result.jsonx`)).status).toBe(404);
  });
});

/**
 * The review's import (#1597, F1): one pathway whose n interactors all
 * interact, through one accession, with its one entity. Each interactor
 * names the shared interaction in full, so the file writes n * n main
 * identifiers, as Java's does: 200 KB imported (n = 2048) is a 138 MB file.
 */
function quadratic(n: number) {
  const statistics = (resource: string) => ({
    resource,
    entitiesCount: 5,
    entitiesFound: 1,
    entitiesRatio: 0.5,
    entitiesPValue: 0.01,
    entitiesFDR: 0.02,
    interactorsCount: 9,
    interactorsFound: 1,
    interactorsRatio: 0.3,
    entitiesAndInteractorsCount: 5,
    entitiesAndInteractorsFound: 1,
    reactionsCount: 3,
    reactionsFound: 1,
    reactionsRatio: 0.25,
    exp: [],
  });
  const p1 = [{ resource: 'UNIPROT', id: 'P1' }];
  return JSON.stringify({
    summary: {
      token: 'X',
      version: 99,
      projection: false,
      interactors: true,
      type: 'OVERREPRESENTATION',
      sampleName: 's',
      includeDisease: true,
    },
    expressionSummary: { columnNames: [], min: null, max: null },
    pathways: [
      {
        stId: 'R-HSA-1',
        dbId: 1,
        name: 'n',
        species: { speciesID: 48887, taxID: '9606', name: 'Homo sapiens' },
        llp: true,
        inDisease: false,
        data: {
          entities: [{ id: 'P1', exp: [], mapsTo: p1 }],
          interactors: Array.from({ length: n }, (_, i) => ({
            id: `I${String(i)}`,
            exp: [],
            mapsTo: [{ id: 'Q1', interactsWith: p1 }],
          })),
          reactions: [{ resources: ['UNIPROT'], dbId: 1, stId: 'R-HSA-1' }],
          statistics: [statistics('TOTAL'), statistics('UNIPROT')],
        },
      },
    ],
    notFound: [],
    warnings: [],
  });
}

/** The service's peak resident memory, sampled while `work` runs, over what it was before. */
async function growth(work: () => Promise<unknown>) {
  const before = process.memoryUsage().rss;
  let peak = before;
  const sample = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 5);
  try {
    await work();
  } finally {
    clearInterval(sample);
  }
  return Math.max(peak, process.memoryUsage().rss) - before;
}

/** The bytes of a download, counted as they come and let go (node:http, no buffering client). */
const counted = (path: string) =>
  new Promise<{ status: number; bytes: number }>((resolve, reject) => {
    get(`${base}/AnalysisService${path}`, (response) => {
      let bytes = 0;
      response.on('data', (chunk: Buffer) => (bytes += chunk.length));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, bytes }));
    }).on('error', reject);
  });

describe("a file far larger than its result (#1597's review, F1)", () => {
  it('writes 2048 interactors of one accession (a 138 MB file) without holding it', async () => {
    const token = await posted('/import/', quadratic(2048), 'application/json');
    let json = { status: 0, bytes: 0 };
    let gz = { status: 0, bytes: 0 };
    const grew = [
      await growth(async () => (json = await counted(`/download/${token}/result.json`))),
      await growth(async () => (gz = await counted(`/download/${token}/result.json.gz`))),
    ];
    expect([json.status, gz.status]).toEqual([200, 200]);
    // 138,545,271 bytes and the token's spelling: 2048 * 2048 main identifiers written.
    expect(Math.round(json.bytes / 1_000_000)).toBe(139);
    // Held whole, 37 grew the process by 482 MB. In parts it grows by 94 MB here, where the
    // client reading it runs too (a server of its own: 12 MB, T047's item); 38 by 2 MB.
    const mb = grew.map((b) => Math.round(b / 1_048_576));
    expect(
      mb.every((m) => m < 200),
      `grew ${mb.join(' and ')} MB`
    ).toBe(true);
  }, 60_000);

  it('refuses one past the limit (4096 interactors, a 587 MB file), 422 (declared; Java writes it)', async () => {
    const token = await posted('/import/', quadratic(4096), 'application/json');
    for (const file of ['result.json', 'result.json.gz']) {
      const answer = await ask(`/download/${token}/${file}`);
      expect([file, answer.status, answer.body.toString('utf8')]).toEqual([
        file,
        422,
        '{"code":422,"reason":"Unprocessable Entity","messages":["The result is too large to write as one file: its interactions name 16777216 main identifiers, past 5000000"]}\n',
      ]);
    }
  });
});

/**
 * A response as writeParts sees it, which takes `room` writes before it says
 * to wait for `drain`; each write after it is destroyed is counted apart.
 */
class Response extends EventEmitter implements PartsResponse {
  readonly req: { method: string };
  destroyed = false;
  written: string[] = [];
  late = 0;
  ended = false;
  headers = new Map<string, string>();
  room: number;
  constructor(method: string, room = Infinity) {
    super();
    this.req = { method };
    this.room = room;
  }
  setHeader(name: string, value: string) {
    this.headers.set(name, value);
  }
  write(chunk: string) {
    if (this.destroyed) this.late += 1;
    else this.written.push(chunk);
    this.room -= 1;
    return this.room > 0;
  }
  cork() {}
  uncork() {}
  end() {
    this.ended = true;
  }
}

describe('a body written in parts (#1596 review, F5)', () => {
  it('writes parts made as they are taken without a length, and lets other work run between them', async () => {
    const response = new Response('GET');
    const ran: number[] = [];
    function* parts() {
      for (let i = 0; i < 3; i += 1) {
        setImmediate(() => ran.push(i));
        yield 'x'.repeat(70_000);
        ran.push(-1);
      }
    }
    await writeParts(response, 'application/json;charset=UTF-8', parts());
    expect([response.headers.has('Content-Length'), response.written.length]).toEqual([false, 3]);
    // Each part's other work ran before the next part was made.
    expect(ran).toEqual([0, -1, 1, -1, 2, -1]);
  });

  it('writes a HEAD its length and no part', async () => {
    const response = new Response('HEAD');
    await writeParts(response, 'text/csv;charset=UTF-8', ['é\n', 'b\n']);
    expect([response.headers.get('Content-Length'), response.written, response.ended]).toEqual([
      '5',
      [],
      true,
    ]);
  });

  it('stops, and does not wait for ever, when the client goes while it waits to drain', async () => {
    const response = new Response('GET', 1);
    const writing = writeParts(response, undefined, ['a\n', 'b\n', 'c\n']);
    // The first part fills the buffer; the client goes instead of taking it.
    response.destroyed = true;
    response.emit('close');
    await writing;
    expect([response.written, response.late, response.ended]).toEqual([['a\n'], 0, false]);
    expect(response.listenerCount('drain') + response.listenerCount('close')).toBe(0);
  });

  it('goes on once the client has taken what was written', async () => {
    const response = new Response('GET', 1);
    const writing = writeParts(response, undefined, ['a\n', 'b\n']);
    response.room = Infinity;
    response.emit('drain');
    await writing;
    expect([response.written, response.ended]).toEqual([['a\n', 'b\n'], true]);
  });
});
