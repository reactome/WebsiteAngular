// @vitest-environment node
//
// The four uploads (spec 033 T023), through the service as it runs: T002's
// recorded answers from the deployed Java service, byte for byte, for an
// upload of each form and a custom PSICQUIC registration; T019's corpus,
// each file's answer as the deployed service's own classes gave it
// (fixtures/UploadProbe.java), through Java's exception handlers; and each
// refusal in the order Spring makes it.
//
// An address is fetched by user-address-fetch, which refuses loopback, where
// the stub serving the files is: here its fetch is replaced by a plain one
// that fails as it does (its own spec holds that it does).
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { type Server, createServer, get as httpGet, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { psicquicRegistration, uploadToken } from './custom-interactors-store.ts';
import { workerLimits } from './custom-interactors-worker.ts';
import { forgetUploadRate } from './interactors-custom-endpoints.ts';
import { app } from './server.ts';
import { AddressRefusal, type FetchOptions, fetchUserAddress } from './user-address-fetch.ts';
import type * as AddressFetch from './user-address-fetch.ts';

vi.mock('./user-address-fetch.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof AddressFetch>();
  return { ...actual, fetchUserAddress: vi.fn(actual.fetchUserAddress) };
});

const FIXTURES = new URL('fixtures/', import.meta.url);
const RECORDED = new URL('interactors-java/', FIXTURES);
const CORPUS = new URL('custom-interactors/', FIXTURES);
/** T002's file, as record-interactors-java.ts uploaded it. */
const TUPLE = '#ID_A\tID_B\nP04637\tQ14204\nP04637\tQ13409\nQ14204\tQ13409\n';

interface Recorded {
  request: { path: string; body?: string };
  status: number;
  headers: Record<string, string>;
  body: string;
}
const recorded = (name: string) =>
  JSON.parse(readFileSync(new URL(`${name}.json`, RECORDED), 'utf8')) as Recorded;

/** What the stub serves, by path. */
const served = new Map<string, Buffer | string>();
let stub: Server;
let stubBase = '';
let service: Server;
let servicePort = 0;

beforeAll(async () => {
  stub = createServer((request, response) => {
    const body = served.get(request.url ?? '');
    if (body === undefined) response.statusCode = 404;
    response.end(body ?? '');
  });
  await new Promise<void>((resolve) => stub.listen(0, '127.0.0.1', resolve));
  stubBase = `http://127.0.0.1:${String((stub.address() as AddressInfo).port)}`;
  service = app().listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => service.once('listening', resolve));
  servicePort = (service.address() as AddressInfo).port;
});
afterAll(() => {
  stub.closeAllConnections();
  stub.close();
  service.close();
});

/** What the service fetched through user-address-fetch, and with what bounds. */
const fetched: { address: string; options: FetchOptions }[] = [];

/** fetchUserAddress without its address check, failing as it fails: for the stub on loopback. */
function loopbackFetch(address: string, options: FetchOptions): Promise<Buffer> {
  fetched.push({ address, options });
  return new Promise<Buffer>((resolve, reject) => {
    httpGet(address, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => {
        const status = response.statusCode ?? 0;
        if (status >= 400) reject(new AddressRefusal(422, 'answered', `answered ${status}`));
        else resolve(Buffer.concat(chunks));
      });
    }).on('error', (error) => reject(new AddressRefusal(422, 'unreachable', error.message)));
  });
}

let store = '';
beforeEach(() => {
  fetched.length = 0;
  served.clear();
  vi.mocked(fetchUserAddress).mockImplementation(loopbackFetch);
  store = mkdtempSync(path.join(tmpdir(), 'custom-uploads-store-'));
  process.env['CUSTOM_INTERACTORS'] = store;
  process.env['UPLOAD_RATE_PER_MINUTE'] = '100000';
  forgetUploadRate();
});
afterEach(() => {
  delete process.env['CUSTOM_INTERACTORS'];
  delete process.env['UPLOAD_RATE_PER_MINUTE'];
  rmSync(store, { recursive: true, force: true });
});

interface Sent {
  status: number;
  type: string;
  body: string;
  headers: Record<string, string | string[] | undefined>;
}

/** A POST as Java's recordings made it: to Java's own host, so an error's url is Java's too. */
function post(
  route: string,
  body: Buffer | string | undefined,
  headers: Record<string, string> = { 'content-type': 'text/plain' },
  port = servicePort
) {
  return new Promise<Sent>((resolve, reject) => {
    const sent = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: `/ContentService/interactors/upload/${route}`,
        headers: { host: '127.0.0.1:8080', ...headers },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            type: String(response.headers['content-type']),
            body: Buffer.concat(chunks).toString('utf8'),
            headers: response.headers,
          })
        );
      }
    );
    sent.on('error', reject);
    sent.end(body);
  });
}

/** A multipart form of the given parts, as a browser sends it. */
async function form(parts: [string, string | Blob, string?][]) {
  const data = new FormData();
  for (const [name, value, fileName] of parts)
    if (typeof value === 'string') data.append(name, value);
    else data.append(name, value, fileName);
  const encoded = new Response(data);
  return {
    body: Buffer.from(await encoded.arrayBuffer()),
    headers: { 'content-type': encoded.headers.get('content-type') ?? '' },
  };
}

/** Java's envelope for a request to `route`, as the recordings' host has it. */
const envelope = (route: string, status: number, reason: string, message: string | null) =>
  JSON.stringify({
    code: status,
    reason,
    url: `http://127.0.0.1:8080/ContentService/interactors/upload/${route}`,
    messages: [message],
    targets: null,
  });

const stored = (token: string) =>
  JSON.parse(readFileSync(path.join(store, `${token}.json`), 'utf8')) as Record<string, unknown>;

describe("T002's recorded uploads, byte for byte", () => {
  for (const kind of ['tuple', 'extended', 'psimitab'])
    it(`answers the ${kind} upload as content`, async () => {
      const upload = recorded(`upload-content-${kind}`);
      const route = upload.request.path.replace('/interactors/upload/', '');
      const answer = await post(route, upload.request.body);
      expect({ status: answer.status, body: answer.body, type: answer.type }).toEqual({
        status: upload.status,
        body: upload.body,
        type: upload.headers['content-type'],
      });
    });

  it('answers the form upload, its file name kept', async () => {
    const upload = recorded('upload-form-tuple');
    const sent = await form([
      ['file', new Blob([TUPLE], { type: 'text/plain' }), 'placeholder.txt'],
    ]);
    const answer = await post('tuple/form?name=placeholder-form', sent.body, sent.headers);
    expect({ status: answer.status, body: answer.body }).toEqual({
      status: upload.status,
      body: upload.body,
    });
  });

  it('answers the upload by address, fetched once by user-address-fetch within its bounds', async () => {
    const upload = recorded('upload-url-tuple');
    served.set('/tuple.txt', TUPLE);
    const answer = await post('tuple/url?name=placeholder-url', `${stubBase}/tuple.txt`);
    expect({ status: answer.status, body: answer.body }).toEqual({
      status: upload.status,
      body: upload.body,
    });
    expect(fetched.map((f) => [f.address, f.options.maxBytes, f.options.timeoutMs])).toEqual([
      [`${stubBase}/tuple.txt`, 52_428_800, 15_000],
    ]);
  });

  it('answers the custom PSICQUIC registration, stored with the `/` Java adds', async () => {
    const upload = recorded('upload-psicquic-url');
    // The token is the address's, which held the recording's port: the same address here.
    const address = upload.request.body ?? '';
    const answer = await post('psicquic/url?name=placeholder-psicquic', address);
    expect({ status: answer.status, body: answer.body }).toEqual({
      status: upload.status,
      body: upload.body,
    });
    const { token } = psicquicRegistration('placeholder-psicquic', address);
    expect(stored(token)).toMatchObject({ kind: 'psicquic', url: `${address}/` });
    // Nothing was fetched: Java only parses the address.
    expect(fetched).toEqual([]);
  });

  it('answers a re-upload from the stored copy, its first file name kept', async () => {
    const sent = await form([['file', new Blob([TUPLE]), 'placeholder.txt']]);
    const first = await post('tuple/form?name=placeholder-form', sent.body, sent.headers);
    const again = await post('tuple/content?name=placeholder-form', TUPLE);
    expect(again).toMatchObject({ status: 200, body: first.body });
    expect(first.body).toContain('"fileName":"placeholder.txt"');
  });
});

interface JavaResult {
  status?: number;
  body?: string;
  messages?: string[];
  message?: string;
  exception?: string;
}

describe("T019's corpus, each file's answer as Java's classes and handlers give it", () => {
  const cases = readdirSync(CORPUS)
    .filter((file) => file.endsWith('.txt'))
    .map((file) => file.slice(0, -4));

  /** The answer GlobalExceptionHandler makes of Java's result, for /upload/tuple/content. */
  function javaAnswer(java: JavaResult) {
    const route = 'tuple/content';
    if (java.status === 200) return { status: 200, body: java.body };
    if (java.messages)
      return {
        status: 400,
        body: JSON.stringify({
          code: 400,
          reason: 'BAD_REQUEST',
          url: `http://127.0.0.1:8080/ContentService/interactors/upload/${route}`,
          messages: java.messages,
        }),
      };
    if (java.status === 400)
      return { status: 400, body: envelope(route, 400, 'BAD_REQUEST', java.message ?? null) };
    if (java.exception === 'java.lang.NullPointerException')
      return {
        status: 500,
        body: envelope(
          route,
          500,
          'INTERNAL_SERVER_ERROR',
          'Something unexpected happened and the error has been reported.'
        ),
      };
    return {
      status: 500,
      body: envelope(route, 500, 'INTERNAL_SERVER_ERROR', java.message ?? null),
    };
  }

  it('holds every kind of result', () => {
    const kinds = new Set(
      cases.map((name) => {
        const java = JSON.parse(
          readFileSync(new URL(`${name}.java.json`, CORPUS), 'utf8')
        ) as JavaResult;
        return java.exception ?? (java.messages ? 'messages' : String(java.status));
      })
    );
    expect([...kinds].sort()).toEqual(
      [
        '200',
        '400',
        'messages',
        'java.lang.ArrayIndexOutOfBoundsException',
        'java.lang.IllegalArgumentException',
        'java.lang.NullPointerException',
        'org.supercsv.exception.SuperCsvException',
        'org.supercsv.exception.SuperCsvReflectionException',
      ].sort()
    );
  });

  for (const name of cases)
    it(name, async () => {
      const content = readFileSync(new URL(`${name}.txt`, CORPUS), 'utf8');
      const java = JSON.parse(
        readFileSync(new URL(`${name}.java.json`, CORPUS), 'utf8')
      ) as JavaResult;
      const answer = await post(`tuple/content?name=placeholder-${name}`, content);
      expect({ status: answer.status, body: answer.body }).toEqual(javaAnswer(java));
      // A refusal keeps nothing.
      if (java.status !== 200) expect(readdirSync(store)).toEqual([]);
    });
});

describe('the refusals, in the order Spring makes them', () => {
  const missingBody = (method: string, type: string) =>
    `Required request body is missing: public ${type} org.reactome.server.service.controller.interactors.${method}(java.lang.String,java.lang.String) throws org.reactome.server.interactors.tuple.exception.ParserException`;
  const TUPLE_RESULT = 'org.reactome.server.interactors.tuple.model.TupleResult';

  for (const [route, method, type] of [
    ['tuple/content', 'CustomInteractorsController.postFileContent', TUPLE_RESULT],
    ['tuple/url', 'CustomInteractorsController.postUrl', TUPLE_RESULT],
    [
      'psicquic/url',
      'CustomPsicquicController.registryPsicquicURL',
      'org.reactome.server.interactors.model.CustomPsicquicResource',
    ],
  ] as const) {
    it(`${route}: the body's type, then the name, then the body`, async () => {
      expect(
        await post(`${route}?name=x`, 'P1 P2', { 'content-type': 'application/json' })
      ).toMatchObject({
        status: 415,
        body: envelope(
          route,
          415,
          'UNSUPPORTED_MEDIA_TYPE',
          "Content type 'application/json' not supported"
        ),
      });
      expect(await post(route, '')).toMatchObject({
        status: 400,
        body: envelope(
          route,
          400,
          'BAD_REQUEST',
          "Required request parameter 'name' for method parameter type String is not present"
        ),
      });
      expect(await post(`${route}?name=x`, '')).toMatchObject({
        status: 422,
        body: envelope(route, 422, 'UNPROCESSABLE_ENTITY', missingBody(method, type)),
      });
    });
  }

  it('tuple/form: not multipart is the 415; no name the 400; no file part, Java’s own 500', async () => {
    expect(await post('tuple/form?name=x', TUPLE)).toMatchObject({
      status: 415,
      body: envelope(
        'tuple/form',
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        "Content type 'text/plain' not supported"
      ),
    });
    const file = await form([['file', new Blob([TUPLE]), 'a.txt']]);
    expect(await post('tuple/form', file.body, file.headers)).toMatchObject({ status: 400 });
    // The name may come in the form itself, as a field.
    const named = await form([
      ['name', 'placeholder-form-field'],
      ['file', new Blob([TUPLE]), 'a.txt'],
    ]);
    const answer = await post('tuple/form', named.body, named.headers);
    expect(answer.status).toBe(200);
    expect(answer.body).toContain(`"token":"${uploadToken('placeholder-form-field', TUPLE)}"`);
    const noFile = await form([['other', new Blob([TUPLE]), 'a.txt']]);
    expect(await post('tuple/form?name=x', noFile.body, noFile.headers)).toMatchObject({
      status: 500,
      body: envelope(
        'tuple/form',
        500,
        'INTERNAL_SERVER_ERROR',
        "Required request part 'file' is not present"
      ),
    });
  });

  it('tuple/form: an empty file, or one Tika does not take as text, is the 415 with no message', async () => {
    for (const bytes of [
      Buffer.alloc(0),
      Buffer.from('\u0089PNG\r\n\u001a\n', 'latin1'),
      Buffer.from('%PDF-1.4\n'),
    ]) {
      const sent = await form([['file', new Blob([bytes]), 'a.txt']]);
      expect(await post('tuple/form?name=x', sent.body, sent.headers)).toMatchObject({
        status: 415,
        body: envelope('tuple/form', 415, 'UNSUPPORTED_MEDIA_TYPE', null),
      });
    }
    expect(readdirSync(store)).toEqual([]);
  });

  it('tuple/form: the file name as CommonsMultipartFile gives it, after the last / or \\', async () => {
    const sent = await form([['file', new Blob([TUPLE]), 'C:\\data\\dir/interactors.txt']]);
    const answer = await post('tuple/form?name=x', sent.body, sent.headers);
    expect(answer.body).toContain('"fileName":"interactors.txt"');
  });

  it('the store unset is the 503, nothing parsed', async () => {
    delete process.env['CUSTOM_INTERACTORS'];
    expect(await post('tuple/content?name=x', TUPLE)).toMatchObject({ status: 503 });
    expect(await post('psicquic/url?name=x', 'https://example.org/psicquic')).toMatchObject({
      status: 503,
    });
  });
});

describe('an upload by address', () => {
  it('fetches the address with its file name encoded as Java encodes it, keeping the name as given', async () => {
    served.set('/my%20file.txt', TUPLE);
    const answer = await post('tuple/url?name=x', `${stubBase}/my file.txt`);
    expect(fetched.map((f) => f.address)).toEqual([`${stubBase}/my%20file.txt`]);
    expect(answer.status).toBe(200);
    expect(answer.body).toContain('"fileName":"my file.txt"');
  });

  it('is the 422 with no message when the address cannot be read, Java’s or node’s refusal alike', async () => {
    const unprocessable = envelope('tuple/url', 422, 'UNPROCESSABLE_ENTITY', null);
    // Java refuses these before any connection: never fetched.
    for (const address of ['example.org/t.txt', 'http://example.org:-5/t.txt', 'http://a\\b/t.txt'])
      expect(await post('tuple/url?name=x', address)).toMatchObject({
        status: 422,
        body: unprocessable,
      });
    expect(fetched).toEqual([]);
    // Nothing there: the fetch's own refusal.
    expect(await post('tuple/url?name=x', `${stubBase}/missing.txt`)).toMatchObject({
      status: 422,
      body: unprocessable,
    });
  });

  it('is the 431 when the content is too large, as Java words it', async () => {
    vi.mocked(fetchUserAddress).mockRejectedValueOnce(new AddressRefusal(431, 'too large', 'big'));
    expect(await post('tuple/url?name=x', `${stubBase}/big.txt`)).toMatchObject({
      status: 431,
      body: envelope(
        'tuple/url',
        431,
        'REQUEST_HEADER_FIELDS_TOO_LARGE',
        'Requested entity is too large'
      ),
    });
  });

  it('is the 415 for content Tika does not take as text', async () => {
    served.set('/a.png', Buffer.from('\u0089PNG\r\n\u001a\n', 'latin1'));
    expect(await post('tuple/url?name=x', `${stubBase}/a.png`)).toMatchObject({
      status: 415,
      body: envelope('tuple/url', 415, 'UNSUPPORTED_MEDIA_TYPE', null),
    });
  });

  it('answers what URLDecoder and FilenameUtils throw as Java’s 500, with their message', async () => {
    expect(await post('tuple/url?name=x', 'http://example.org/100%.txt')).toMatchObject({
      status: 500,
      body: envelope(
        'tuple/url',
        500,
        'INTERNAL_SERVER_ERROR',
        'URLDecoder: Illegal hex characters in escape (%) pattern - Error at index 0 in: ".t"'
      ),
    });
    expect((await post('tuple/url?name=x', 'http://example.org/a\u0000b/t.txt')).body).toContain(
      'Null character present in file/path name'
    );
    expect(fetched).toEqual([]);
  });
});

describe('a custom PSICQUIC registration', () => {
  it('only parses the address: Java’s 422 for one it refuses, its 500 for an ftp host it cannot take', async () => {
    expect(await post('psicquic/url?name=x', 'example.org/psicquic')).toMatchObject({
      status: 422,
      body: envelope('psicquic/url', 422, 'UNPROCESSABLE_ENTITY', null),
    });
    expect(await post('psicquic/url?name=x', 'ftp://a\\b/psicquic')).toMatchObject({
      status: 500,
      body: envelope(
        'psicquic/url',
        500,
        'INTERNAL_SERVER_ERROR',
        "Illegal character found in host: '\\'"
      ),
    });
    // https is never opened, so its host is not checked.
    expect((await post('psicquic/url?name=x', 'https://a\\b/psicquic')).status).toBe(200);
    expect(fetched).toEqual([]);
  });

  it('refuses a token that names another service already (the store’s 409, declared)', async () => {
    expect((await post('psicquic/url?name=', 'https://example.org/one')).status).toBe(200);
    // An empty name is PSI-0 whatever the address.
    expect(await post('psicquic/url?name=', 'https://example.org/two')).toMatchObject({
      status: 409,
    });
    expect(await post('psicquic/url?name=', 'https://example.org/one')).toMatchObject({
      status: 200,
    });
  });
});

describe('the bounds node adds', () => {
  it('counts uploads by X-Real-IP, never X-Forwarded-For, refusing past UPLOAD_RATE_PER_MINUTE', async () => {
    process.env['UPLOAD_RATE_PER_MINUTE'] = '2';
    const from = (real: string, forwarded: string) => ({
      'content-type': 'text/plain',
      'x-real-ip': real,
      'x-forwarded-for': forwarded,
    });
    expect(
      (await post('tuple/content?name=x', TUPLE, from('192.0.2.1', '198.51.100.1'))).status
    ).toBe(200);
    expect(
      (
        await post(
          'psicquic/url?name=x',
          'https://example.org/p',
          from('192.0.2.1', '198.51.100.2')
        )
      ).status
    ).toBe(200);
    const refused = await post('tuple/content?name=x', TUPLE, from('192.0.2.1', '198.51.100.3'));
    expect(refused).toMatchObject({
      status: 429,
      body: envelope(
        'tuple/content',
        429,
        'TOO_MANY_REQUESTS',
        'More than 2 uploads a minute; try again shortly'
      ),
    });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(refused.headers['retry-after'])).toBeLessThanOrEqual(60);
    // Another client is counted apart.
    expect(
      (await post('tuple/content?name=x', TUPLE, from('192.0.2.2', '198.51.100.3'))).status
    ).toBe(200);
  });

  it('refuses more than UPLOAD_MAX_BYTES on every form', async () => {
    process.env['UPLOAD_MAX_BYTES'] = '100';
    const small = app().listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => small.once('listening', resolve));
    const port = (small.address() as AddressInfo).port;
    try {
      const big = `#ID_A\tID_B\n${'P04637\tQ14204\n'.repeat(10)}`;
      for (const route of ['tuple/content', 'tuple/url', 'psicquic/url'])
        expect(await post(`${route}?name=x`, big, undefined, port)).toMatchObject({
          status: 413,
          body: envelope(
            route,
            413,
            'PAYLOAD_TOO_LARGE',
            'Maximum upload size of 100 bytes exceeded'
          ),
        });
      const sent = await form([['file', new Blob([big]), 'a.txt']]);
      expect(await post('tuple/form?name=x', sent.body, sent.headers, port)).toMatchObject({
        status: 413,
        body: envelope(
          'tuple/form',
          413,
          'PAYLOAD_TOO_LARGE',
          `Maximum upload size of 100 bytes exceeded; nested exception is org.apache.commons.fileupload.FileUploadBase$SizeLimitExceededException: the request was rejected because its size (${String(sent.body.length)}) exceeds the configured maximum (100)`
        ),
      });
      // At the limit, taken.
      const atLimit = `${TUPLE}${'P04637\tQ14204\n'.repeat(3)}XX\tY\n`;
      expect(atLimit).toHaveLength(100);
      expect((await post('tuple/content?name=x', atLimit, undefined, port)).status).toBe(200);
    } finally {
      delete process.env['UPLOAD_MAX_BYTES'];
      small.close();
    }
    expect(readdirSync(store)).toHaveLength(1);
  });
});

describe('the stored pairs, in the order a Java token read sees them', () => {
  /** ReadBackProbe's store: each identifier's pairs, as Java reads them back and as written. */
  const java = (name: string) =>
    JSON.parse(
      readFileSync(new URL(`custom-interactors-read-back/${name}.java.json`, FIXTURES), 'utf8')
    ) as Record<'readBack' | 'written', Record<string, string[]>>;

  for (const pairs of [12, 24])
    it(`an identifier of ${String(pairs)} pairs, its set read back at twice the buckets`, async () => {
      const name = `tuple-${String(pairs)}`;
      const content = readFileSync(
        new URL(`custom-interactors-read-back/${name}.txt`, FIXTURES),
        'utf8'
      );
      const answer = await post(`tuple/content?name=placeholder-${name}`, content);
      expect(answer.status).toBe(200);
      const file = stored(uploadToken(`placeholder-${name}`, content)) as {
        pairs: { idA: string; idB: string }[];
        byIdentifier: Record<string, number[]>;
      };
      const order = Object.fromEntries(
        Object.entries(file.byIdentifier).map(([identifier, indices]) => [
          identifier,
          indices.map((index) => `${file.pairs[index]?.idA ?? ''} ${file.pairs[index]?.idB ?? ''}`),
        ])
      );
      const { readBack, written } = java(name);
      expect(order).toEqual(readBack);
      // Where Java reads it back in another order than it wrote it: the case this is about.
      expect(readBack['P04637']).toHaveLength(pairs);
      expect(readBack['P04637']).not.toEqual(written['P04637']);
    });
});

describe('an upload parsed on a worker', () => {
  /** A tuple file of `count` distinct pairs. */
  const pairs = (count: number) => {
    const lines = ['#ID_A\tID_B'];
    for (let i = 0; i < count; i += 1) lines.push(`A${String(i % 500)}\tB${String(i)}`);
    return `${lines.join('\n')}\n`;
  };
  const limits = { ...workerLimits };
  afterEach(() => Object.assign(workerLimits, limits));

  it('leaves the service’s thread free while it parses', async () => {
    // The service runs in this process: a timer here is held as long as its thread is.
    let last = performance.now();
    let longest = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
    }, 20);
    try {
      // Seconds of parsing: on the service's thread, the timer would wait them all.
      const answer = await post('tuple/content?name=x', pairs(300_000));
      expect(answer.status).toBe(200);
    } finally {
      clearInterval(timer);
    }
    expect(longest).toBeLessThan(1_000);
  });

  it('is the 413, nothing kept, when its parse needs more heap than the worker has', async () => {
    workerLimits.heapMb = 32;
    expect(await post('tuple/content?name=x', pairs(400_000))).toMatchObject({
      status: 413,
      body: envelope(
        'tuple/content',
        413,
        'PAYLOAD_TOO_LARGE',
        'The upload is too large to read: it took more than 32 MB'
      ),
    });
    expect(readdirSync(store)).toEqual([]);
  });

  it('waits for a place, and is the 503 when too many wait', async () => {
    workerLimits.workers = 1;
    workerLimits.waiting = 1;
    const answers = await Promise.all(
      ['a', 'b', 'c'].map((name) => post(`tuple/content?name=${name}`, pairs(20_000)))
    );
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 200, 503]);
  });
});
