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
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import {
  type ClientRequest,
  type Server,
  createServer,
  get as httpGet,
  request as httpRequest,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreRefusal, psicquicRegistration, uploadToken } from './custom-interactors-store.ts';
import {
  TOKEN_APART,
  handedOver,
  storeUploadApart,
  workerHolds,
  workerLimits,
  workersNow,
} from './custom-interactors-worker.ts';
import type { Admitted, Request } from './endpoint.ts';
import {
  DayCount,
  clientOf,
  forgetUploadRate,
  interactorsCustomEndpoints,
  rememberedClients,
  uploadsInFlight,
  uploadsUnderWay,
} from './interactors-custom-endpoints.ts';
import { app } from './server.ts';
import { type Holding, endHolds, holdWorkers, until } from './spec-support.ts';
import {
  AddressRefusal,
  type FetchOptions,
  fetchUserAddress,
} from '../java-compat/user-address-fetch.ts';
import type * as AddressFetch from '../java-compat/user-address-fetch.ts';
import type * as Store from './custom-interactors-store.ts';
import { consumesProblem } from '../java-compat/spring-text.ts';

vi.mock('../java-compat/user-address-fetch.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof AddressFetch>();
  return { ...actual, fetchUserAddress: vi.fn(actual.fetchUserAddress) };
});

/** A writer's release made to fail after it has done its work: for the fifth review's case. */
const storeFaults = vi.hoisted(() => ({ release: null as Error | null }));
vi.mock('./custom-interactors-store.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof Store>();
  return {
    ...actual,
    reserveRoom: async (aside: string | null) => {
      const reservation = await actual.reserveRoom(aside);
      return {
        ...reservation,
        release: async (written: number) => {
          await reservation.release(written);
          if (storeFaults.release) throw storeFaults.release;
        },
      };
    },
  };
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

/**
 * The workers a case holds (held nowhere until it sets workerHolds.at): a
 * case that needs a worker under way holds it there, rather than counting
 * on how long it takes, which a busy machine stretches.
 */
let holding: Holding;
/**
 * The requests a case sent, ended after every case: one that failed partway
 * must not leave a request under way for the cases after it.
 */
const openRequests: ClientRequest[] = [];

let store = '';
beforeEach(() => {
  holding = holdWorkers();
  // A custom PSICQUIC service's worker is kept idle for a minute: here, a tenth of a
  // second, so that a registration's reads leave none alive for a later case to count.
  workerLimits.serviceIdleMs = 100;
  fetched.length = 0;
  served.clear();
  vi.mocked(fetchUserAddress).mockImplementation(loopbackFetch);
  store = mkdtempSync(path.join(tmpdir(), 'custom-uploads-store-'));
  process.env['CUSTOM_INTERACTORS'] = store;
  process.env['UPLOAD_RATE_PER_MINUTE'] = '100000';
  // The specs send many uploads at once, from no X-Real-IP: one client.
  process.env['UPLOADS_AT_ONCE_PER_CLIENT'] = '1000';
  process.env['UPLOAD_STORED_BYTES_PER_DAY'] = String(2 ** 40);
  process.env['UPLOAD_STORED_BYTES_PER_DAY_TOTAL'] = String(2 ** 40);
  forgetUploadRate();
});
afterEach(() => {
  // Nothing left held or under way for a later case: every worker held, or
  // held after its case ended, is timed up, and every request ended.
  endHolds();
  for (const sent of openRequests.splice(0)) sent.destroy();
  delete process.env['CUSTOM_INTERACTORS'];
  delete process.env['UPLOAD_RATE_PER_MINUTE'];
  delete process.env['UPLOADS_AT_ONCE_PER_CLIENT'];
  delete process.env['UPLOAD_STORED_BYTES_PER_DAY'];
  delete process.env['UPLOAD_STORED_BYTES_PER_DAY_TOTAL'];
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
  const answer = new Promise<Sent>((resolve, reject) => {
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
    openRequests.push(sent);
    sent.on('error', reject);
    sent.end(body);
  });
  // A case that failed before awaiting it leaves its failure, its request
  // ended after the case, to nobody: not an unhandled rejection.
  answer.catch(() => undefined);
  return answer;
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
    // The first held at its start, its place taken until it is let go on.
    workerHolds.at = ['started'];
    const first = post('tuple/content?name=a', pairs(20_000));
    const running = await holding.nth();
    workerHolds.at = [];
    const second = post('tuple/content?name=b', pairs(20_000));
    await until(() => workersNow().uploadsWaiting === 1, 'an upload waiting for a worker');
    expect((await post('tuple/content?name=c', pairs(20_000))).status).toBe(503);
    running.release();
    expect([(await first).status, (await second).status]).toEqual([200, 200]);
  });

  it('is its own 503 when too many wait, past the endpoint’s count', async () => {
    // The endpoint refuses first (interactors-custom-endpoints, admitUpload):
    // here the uploads come to the workers without it, as they would were its
    // count of those under way ever to fall behind.
    workerLimits.workers = 1;
    workerLimits.waiting = 1;
    const upload = (name: string) =>
      storeUploadApart({ name, fileName: null, content: pairs(100) }).then(
        () => 'stored',
        (failure: unknown) => failure
      );
    workerHolds.at = ['started'];
    const first = upload('a');
    const running = await holding.nth();
    workerHolds.at = [];
    const second = upload('b');
    await until(() => workersNow().uploadsWaiting === 1, 'an upload waiting for a worker');
    let third: unknown;
    void upload('c').then((settled) => (third = settled));
    await until(() => third !== undefined, 'the third upload refused');
    expect(third).toBeInstanceOf(StoreRefusal);
    expect(third).toMatchObject({
      status: 503,
      message: 'Too many uploads are being read; try again shortly',
    });
    running.release();
    expect([await first, await second]).toEqual(['stored', 'stored']);
  });
});

/**
 * A POST begun but not finished: its headers and the first part of its
 * body sent, the rest held until `finish`, or `abort` going away. `answer`
 * is the service's, whenever it comes.
 */
function begun(route: string, first: string, length: number, headers: Record<string, string> = {}) {
  let resolveAnswer: (status: number) => void = () => undefined;
  const answer = new Promise<number>((resolve) => (resolveAnswer = resolve));
  const sent = httpRequest(
    {
      host: '127.0.0.1',
      port: servicePort,
      method: 'POST',
      path: `/ContentService/interactors/upload/${route}`,
      headers: {
        host: '127.0.0.1:8080',
        'content-type': 'text/plain',
        'content-length': String(length),
        ...headers,
      },
    },
    (response) => {
      response.resume();
      resolveAnswer(response.statusCode ?? 0);
    }
  );
  openRequests.push(sent);
  sent.on('error', () => resolveAnswer(-1));
  sent.write(first);
  return {
    answer,
    finish: (rest: string) => sent.end(rest),
    abort: () => sent.destroy(),
  };
}

/** A tuple file of `count` distinct pairs. */
const manyPairs = (count: number) => {
  const lines = ['#ID_A\tID_B'];
  for (let i = 0; i < count; i += 1) lines.push(`A${String(i % 500)}\tB${String(i)}`);
  return `${lines.join('\n')}\n`;
};

describe("T023's review: what an upload holds, and for how long", () => {
  const limits = { ...workerLimits };
  const largest = uploadsUnderWay.largest;
  afterEach(() => {
    Object.assign(workerLimits, limits);
    uploadsUnderWay.largest = largest;
    delete process.env['UPLOAD_MAX_BYTES'];
  });

  it('refuses an upload past the bytes under way before reading its body (the 503)', async () => {
    process.env['UPLOAD_MAX_BYTES'] = '1000';
    uploadsUnderWay.largest = 1;
    // 600 bytes declared and 10 sent: held, under way, its body not yet read.
    const first = begun('tuple/content?name=x', '#ID_A\tID_B', 600);
    await until(() => uploadsInFlight().uploads === 1, 'an upload under way');
    expect(uploadsInFlight()).toEqual({ uploads: 1, bytes: 600 });
    // 500 more would pass the 1,000: refused at once, though its body never comes.
    const second = begun('tuple/content?name=y', '#', 500);
    expect(await second.answer).toBe(503);
    second.abort();
    // 400 fit.
    const third = begun('tuple/content?name=z', '#', 400);
    await until(() => uploadsInFlight().uploads === 2, 'two uploads under way');
    third.abort();
    first.abort();
    // Each let go when its visitor went: nothing is held for them.
    await until(() => uploadsInFlight().uploads === 0, 'every upload let go');
    expect(uploadsInFlight()).toEqual({ uploads: 0, bytes: 0 });
  });

  it('counts an upload by address at UPLOAD_MAX_BYTES, the file it fetches', async () => {
    process.env['UPLOAD_MAX_BYTES'] = '1000';
    uploadsUnderWay.largest = 1;
    const held = begun('tuple/url?name=x', 'http', 30);
    await until(() => uploadsInFlight().uploads === 1, 'an upload under way');
    expect(uploadsInFlight().bytes).toBe(1000);
    expect(await begun('tuple/content?name=y', '#', 10).answer).toBe(503);
    held.abort();
    await until(() => uploadsInFlight().uploads === 0, 'every upload let go');
  });

  it('refuses past its client’s rate before reading the body (the 429)', async () => {
    process.env['UPLOAD_RATE_PER_MINUTE'] = '1';
    const headers = { 'x-real-ip': '192.0.2.9' };
    expect(
      (await post('tuple/content?name=x', TUPLE, { 'content-type': 'text/plain', ...headers }))
        .status
    ).toBe(200);
    // Its body never comes, and the 429 does.
    const refused = begun('tuple/content?name=x', '#', 1_000_000, headers);
    expect(await refused.answer).toBe(429);
    refused.abort();
  });

  it('is the 413, nothing kept or left aside, when its parse takes longer than the worker may', async () => {
    workerLimits.ms = 300;
    expect(await post('tuple/content?name=x', manyPairs(400_000))).toMatchObject({
      status: 413,
      body: envelope(
        'tuple/content',
        413,
        'PAYLOAD_TOO_LARGE',
        'The upload is too large to read: it took more than 0.3 s'
      ),
    });
    await until(() => workersNow().uploadsRunning === 0, 'every upload worker stopped');
    expect(readdirSync(store)).toEqual([]);
  });

  it('gives up its place and stops its worker when its visitor goes', async () => {
    workerLimits.workers = 1;
    const content = manyPairs(400_000);
    // Held at its start: under way until its visitor goes, however long that takes.
    workerHolds.at = ['started'];
    const running = begun('tuple/content?name=a', '', Buffer.byteLength(content));
    running.finish(content);
    await holding.nth();
    workerHolds.at = [];
    expect(workersNow().uploadsRunning).toBe(1);
    const waiting = begun('tuple/content?name=b', '', Buffer.byteLength(content));
    waiting.finish(content);
    await until(() => workersNow().uploadsWaiting === 1, 'an upload waiting for a worker');
    // The one waiting goes: its place in the queue is given up.
    waiting.abort();
    await until(() => workersNow().uploadsWaiting === 0, 'no upload waiting for a worker');
    // The one running goes: its worker, which would never end, is stopped.
    const went = performance.now();
    running.abort();
    await until(() => workersNow().uploadsRunning === 0, 'every upload worker stopped');
    expect(performance.now() - went).toBeLessThan(2_000);
    await until(() => uploadsInFlight().uploads === 0, 'every upload let go');
    // Stopped, it kept nothing and left nothing aside.
    expect(readdirSync(store)).toEqual([]);
  });

  it('removes the file a stopped worker left aside', async () => {
    // Held once its file is open aside, and stopped there.
    workerHolds.at = ['writing'];
    const upload = begun('tuple/content?name=a', '', Buffer.byteLength(TUPLE));
    upload.finish(TUPLE);
    await holding.nth();
    expect(readdirSync(store).filter((name) => name.endsWith('.tmp'))).toHaveLength(1);
    upload.abort();
    await until(() => workersNow().uploadsRunning === 0, 'every upload worker stopped');
    await until(() => readdirSync(store).length === 0, 'the store emptied');
  });
});

describe("T023's review: the store's cap (CUSTOM_INTERACTORS_MAX_BYTES)", () => {
  afterEach(() => {
    delete process.env['CUSTOM_INTERACTORS_MAX_BYTES'];
  });

  it('refuses one whose file would pass the room left, removing nothing for it', async () => {
    process.env['CUSTOM_INTERACTORS_MAX_BYTES'] = '5000';
    expect((await post('tuple/content?name=small', TUPLE)).status).toBe(200);
    expect(await post('tuple/content?name=large', manyPairs(200))).toMatchObject({ status: 503 });
    expect(readdirSync(store)).toHaveLength(1);
  });
});

describe("T023's review: a form's name and type as Spring's multipart resolver reads them", () => {
  it('takes the form’s `name` values before the query’s (DefaultMultipartHttpServletRequest)', async () => {
    const sent = await form([
      ['name', 'field'],
      ['name', 'field2'],
      ['file', new Blob([TUPLE]), 'a.txt'],
    ]);
    const answer = await post('tuple/form?name=q1&name=q2', sent.body, sent.headers);
    expect(answer.status).toBe(200);
    expect(answer.body).toContain(`"name":"field,field2,q1,q2"`);
    expect(answer.body).toContain(`"token":"${uploadToken('field,field2,q1,q2', TUPLE)}"`);
  });

  it('cuts the file name at its last \\ as at its last /', async () => {
    const sent = await form([['file', new Blob([TUPLE]), 'dir/sub\\interactors.txt']]);
    const answer = await post('tuple/form?name=x', sent.body, sent.headers);
    expect(answer.body).toContain('"fileName":"interactors.txt"');
  });

  it('is the 415, not the 413, for a large body that is not multipart', async () => {
    process.env['UPLOAD_MAX_BYTES'] = '100';
    const small = app().listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => small.once('listening', resolve));
    try {
      const answer = await post(
        'tuple/form?name=x',
        'x'.repeat(500),
        undefined,
        (small.address() as AddressInfo).port
      );
      expect(answer).toMatchObject({
        status: 415,
        body: envelope(
          'tuple/form',
          415,
          'UNSUPPORTED_MEDIA_TYPE',
          "Content type 'text/plain' not supported"
        ),
      });
    } finally {
      delete process.env['UPLOAD_MAX_BYTES'];
      small.close();
    }
  });

  // Each body with the verdict fixtures/MultipartProbe.java gave on the deployed
  // libraries: read (then the mapping's 415, for a type that is not a form) or
  // refused (the resolver's 500, before any mapping).
  const PART = 'Content-Type: text/plain\r\n\r\n';
  const MIXED = 'multipart/mixed; boundary=XB';
  const cases: [string, string, 'read' | 'refused'][] = [
    [MIXED, `--XB\r\n${PART}hello\r\n--XB--\r\n`, 'read'],
    [
      MIXED,
      '--XB\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\nP1\tP2\n',
      'refused',
    ],
    [MIXED, 'not multipart at all', 'read'],
    [MIXED, '', 'read'],
    ['multipart/mixed', `--XB\r\n${PART}hello\r\n--XB--\r\n`, 'refused'],
    [MIXED, `--XBxx\r\n${PART}hello\r\n--XB--\r\n`, 'read'],
    [MIXED, '--XB', 'read'],
    [MIXED, '--XB\r\nContent-Type: text/plain\r\n', 'refused'],
    [MIXED, `--XB\r\nX-Long: ${'a'.repeat(10_300)}\r\n\r\nhello\r\n--XB--\r\n`, 'refused'],
    [MIXED, `--XB\r\n${PART}hello\r\n--XB--\r\nepilogue\r\n--XBzz`, 'read'],
    [MIXED, `preamble\r\n--XB\r\n${PART}hello\r\n--XB--`, 'read'],
    ['multipart/mixed; boundary="XB"', `--XB\r\n${PART}hello\r\n--XB--`, 'read'],
    ['Multipart/Mixed; BOUNDARY=XB', `--XB\r\n${PART}hello\r\n--XB--`, 'read'],
    [MIXED, `--XB\r\n${PART}hello\r\n--XB\r\n${PART}cut`, 'refused'],
    [MIXED, `x--XB\r\n${PART}hello`, 'refused'],
    [MIXED, '--XB--', 'read'],
    [MIXED, '--XB\r\n\r\nhello\r\n--XB--', 'refused'],
    [MIXED, `--XB \r\n${PART}hello\r\n--XB--`, 'read'],
    ['multipart/related; boundary=XB', `--XB\r\n${PART}\r\n--XB--`, 'read'],
    ['multipart/mixed; charset=utf-8, boundary=XB', `--XB\r\n${PART}hi\r\n--XB--`, 'refused'],
    ['multipart/mixed; boundary=', `--\r\n${PART}hi\r\n----`, 'refused'],
    [MIXED, `\r\n--XB\r\n${PART}hi\r\n--XB--`, 'read'],
    [MIXED, `--XB\n${PART}cut`, 'refused'],
    ['multipart/mixed, boundary=XB', `--XB\r\n${PART}hi\r\n--XB--`, 'read'],
    [MIXED, `--XB\n${PART}hi\r\n--XB\n${PART}yo\r\n--XB--`, 'read'],
    [MIXED, `--XB\r\n${PART}hi\r\n--XBzz`, 'read'],
    [MIXED, `--XB\r\n${PART}hi\r\n--XB`, 'read'],
    [MIXED, `--XB\r\n${'h'.repeat(10_234)}\r\n\r\nhi\r\n--XB--`, 'read'],
    [MIXED, `--XB\r\n${'h'.repeat(10_235)}\r\n\r\nhi\r\n--XB--`, 'read'],
    // MultipartStream.readHeaders matches CRLFCRLF byte by byte, back to its
    // start on any other byte without trying that byte again: a CR before
    // the end hides it (T024's second review, on commons-fileupload 1.4's source).
    [MIXED, '--XB\r\nh: v\r\r\n\r\nc\r\n--XB--', 'refused'],
    [MIXED, '--XB\r\nh: v\r\n\r\r\n\r\nc\r\n--XB--', 'refused'],
    [MIXED, '--XB\r\n\r\r\n\r\nc\r\n--XB--', 'refused'],
    // ... and goes on into the content for one.
    [MIXED, '--XB\r\nh: v\r\r\n\r\nc\r\n\r\nd\r\n--XB--', 'read'],
  ];
  it('reads any multipart body first, as commons-fileupload does: its 500, or the 415', async () => {
    const answers = [];
    for (const [type, body] of cases)
      answers.push(
        (await post('tuple/form?name=q', Buffer.from(body, 'latin1'), { 'content-type': type }))
          .status
      );
    expect(answers).toEqual(cases.map(([, , java]) => (java === 'read' ? 415 : 500)));
  });
});

describe("T023's review: a registration's address as JDK 11 opens it", () => {
  it('is Java’s 500 for an escape ParseUtil.decode cannot read, with its message or none', async () => {
    for (const [address, message] of [
      ['file:%/x.txt', null],
      ['file:/b.txt/%zz.txt/f', null],
      ['file:a@example.org/%', null],
      ['file:/a%e0.txt', 'Error decoding percent encoded characters'],
      ['ftp://u%zz@example.org/x', null],
    ] as const)
      expect(await post('psicquic/url?name=x', address)).toMatchObject({
        status: 500,
        body: envelope('psicquic/url', 500, 'INTERNAL_SERVER_ERROR', message),
      });
    expect(readdirSync(store)).toEqual([]);
  });
});

describe("T023's review: who a client is", () => {
  /** A request as the rate reads it: its X-Real-IP and X-Forwarded-For, as accept.spec makes one. */
  const as = (real: string | undefined, forwarded?: string) =>
    ({
      get: (name: string) =>
        name === 'x-real-ip' ? real : name === 'x-forwarded-for' ? forwarded : undefined,
    }) as unknown as Request;

  it('is nginx’s X-Real-IP, an IPv6 address by its /64, never X-Forwarded-For', () => {
    expect(clientOf(as('192.0.2.1', '198.51.100.1'))).toBe('192.0.2.1');
    expect(clientOf(as('2001:db8:1:2:3:4:5:6'))).toBe('2001:db8:1:2::/64');
    expect(clientOf(as('2001:DB8:1:2::99'))).toBe('2001:db8:1:2::/64');
    expect(clientOf(as('2001:db8::1'))).toBe('2001:db8:0:0::/64');
    expect(clientOf(as('fe80::1%eth0'))).toBe('fe80:0:0:0::/64');
    expect(clientOf(as('::ffff:192.0.2.7'))).toBe('192.0.2.7');
    expect(clientOf(as('::1.2.3.4'))).toBe('0:0:0:0::/64');
    // Without X-Real-IP, every such request is one client: X-Forwarded-For is never read.
    expect(clientOf(as(undefined, '198.51.100.1'))).toBe('');
    expect(clientOf(as(undefined, '198.51.100.2'))).toBe('');
  });

  it('counts requests without X-Real-IP together, whatever X-Forwarded-For says', async () => {
    process.env['UPLOAD_RATE_PER_MINUTE'] = '1';
    const forwarded = (address: string) => ({
      'content-type': 'text/plain',
      'x-forwarded-for': address,
    });
    expect((await post('tuple/content?name=x', TUPLE, forwarded('198.51.100.1'))).status).toBe(200);
    expect((await post('tuple/content?name=x', TUPLE, forwarded('198.51.100.2'))).status).toBe(429);
  });

  it('counts the addresses of one /64 together', async () => {
    process.env['UPLOAD_RATE_PER_MINUTE'] = '1';
    const from = (address: string) => ({ 'content-type': 'text/plain', 'x-real-ip': address });
    expect((await post('tuple/content?name=x', TUPLE, from('2001:db8:5:6::1'))).status).toBe(200);
    expect((await post('tuple/content?name=x', TUPLE, from('2001:db8:5:6::2'))).status).toBe(429);
    expect((await post('tuple/content?name=x', TUPLE, from('2001:db8:5:7::1'))).status).toBe(200);
  });

  it('forgets a client not counted for a minute, without walking those still counted', () => {
    const admit = interactorsCustomEndpoints.find((e) => e.path.endsWith('/tuple/content'))?.admit;
    if (!admit) throw new Error('no admit');
    const now = vi.spyOn(Date, 'now');
    try {
      const release = (admitted: Admitted) => {
        if (typeof admitted === 'function') admitted();
      };
      now.mockReturnValue(1_000_000);
      for (const address of ['192.0.2.1', '192.0.2.2', '192.0.2.3']) release(admit(as(address)));
      expect(rememberedClients().uploads).toBe(3);
      // The first counted again: no longer among the oldest.
      now.mockReturnValue(1_000_000 + 30_000);
      release(admit(as('192.0.2.1')));
      now.mockReturnValue(1_000_000 + 60_000);
      release(admit(as('192.0.2.4')));
      expect(rememberedClients().uploads).toBe(2);
      now.mockReturnValue(1_000_000 + 90_000);
      release(admit(as('192.0.2.4')));
      expect(rememberedClients().uploads).toBe(1);
      // 50,000 clients in a minute, each counted in time independent of the others'.
      const started = performance.now();
      for (let i = 0; i < 50_000; i += 1)
        release(admit(as(`10.${String(i >> 16)}.${String((i >> 8) & 255)}.${String(i & 255)}`)));
      expect(performance.now() - started).toBeLessThan(3_000);
      expect(rememberedClients().uploads).toBe(50_001);
    } finally {
      now.mockRestore();
      forgetUploadRate();
    }
  });
});

describe("T023's review: a token read", () => {
  const apart = TOKEN_APART.bytes;
  const limits = { ...workerLimits };
  afterEach(() => {
    TOKEN_APART.bytes = apart;
    Object.assign(workerLimits, limits);
    delete process.env['TOKEN_READ_RATE_PER_MINUTE'];
  });

  /** A token read of `token` for these accessions, from `client`. */
  function read(token: string, accessions: string, client = '192.0.2.50') {
    return new Promise<Sent>((resolve, reject) => {
      const sent = httpRequest(
        {
          host: '127.0.0.1',
          port: servicePort,
          method: 'POST',
          path: `/ContentService/interactors/token/${token}`,
          headers: { host: '127.0.0.1:8080', 'content-type': 'text/plain', 'x-real-ip': client },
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
      sent.end(accessions);
    });
  }

  it('reads a large token’s file on a worker, answering as the service’s thread does', async () => {
    const content = manyPairs(2_000);
    expect((await post('tuple/content?name=x', content)).status).toBe(200);
    const token = uploadToken('x', content);
    const accessions = 'A1,B1,A7,B7,A499,NOPE';
    const here = await read(token, accessions);
    expect(here.status).toBe(200);
    TOKEN_APART.bytes = 1;
    const apartAnswer = await read(token, accessions);
    expect(apartAnswer).toMatchObject({ status: 200, body: here.body });
    // On a worker: its bounds are the worker's.
    workerLimits.ms = 1;
    expect((await read(token, accessions)).body).toContain(
      'The token is too large to read: it took more than 0.001 s'
    );
    expect(await read('0'.repeat(32), accessions)).toMatchObject({ status: 404 });
  });

  it('is counted against its client’s TOKEN_READ_RATE_PER_MINUTE, the 429 past it', async () => {
    process.env['TOKEN_READ_RATE_PER_MINUTE'] = '2';
    const token = '0'.repeat(32);
    expect((await read(token, 'P04637')).status).toBe(404);
    expect((await read(token, 'P04637')).status).toBe(404);
    const refused = await read(token, 'P04637');
    expect(refused.status).toBe(429);
    expect(refused.body).toContain('More than 2 token reads a minute; try again shortly');
    expect((await read(token, 'P04637', '192.0.2.51')).status).toBe(404);
  });
});

describe("T023's second review: the store at its cap, and what one client may hold", () => {
  const limits = { ...workerLimits };
  const apart = TOKEN_APART.bytes;
  afterEach(() => {
    Object.assign(workerLimits, limits);
    TOKEN_APART.bytes = apart;
    delete process.env['CUSTOM_INTERACTORS_MAX_BYTES'];
  });
  const file = (token: string) => path.join(store, `${token}.json`);
  const from = (address: string) => ({ 'content-type': 'text/plain', 'x-real-ip': address });
  /** Sets a token's file's last read, `ago` seconds ago. */
  const readAgo = (token: string, ago: number) => {
    const at = new Date(Date.now() - ago * 1000);
    utimesSync(file(token), at, at);
  };

  it('makes room at the cap by removing the least recently read, however recent, and no more', async () => {
    // Three uploads, their files of one size (names of one length).
    for (const name of ['a', 'b', 'c'])
      expect((await post(`tuple/content?name=${name}`, TUPLE)).status).toBe(200);
    const size = statSync(file(uploadToken('a', TUPLE))).size;
    process.env['CUSTOM_INTERACTORS_MAX_BYTES'] = String(3 * size + Math.floor(size / 2));
    // All read within the minute: none old enough for Java's week, b the least recent.
    readAgo(uploadToken('b', TUPLE), 30);
    readAgo(uploadToken('c', TUPLE), 20);
    readAgo(uploadToken('a', TUPLE), 10);
    // A fourth needs one file's room: b's alone is taken.
    expect((await post('tuple/content?name=d', TUPLE)).status).toBe(200);
    expect(readdirSync(store).sort()).toEqual(
      ['a', 'c', 'd'].map((name) => `${uploadToken(name, TUPLE)}.json`).sort()
    );
    // A registration, then c's.
    readAgo(uploadToken('d', TUPLE), 5);
    const registered = await post('psicquic/url?name=p', `https://example.org/${'p'.repeat(size)}`);
    expect(registered.status).toBe(200);
    expect(existsSync(file(uploadToken('c', TUPLE)))).toBe(false);
    expect(existsSync(file(uploadToken('a', TUPLE)))).toBe(true);
  });

  it('is the 503 only when nothing can be removed: files not the store’s, or being written', async () => {
    process.env['CUSTOM_INTERACTORS_MAX_BYTES'] = '1000';
    writeFileSync(path.join(store, 'notes.txt'), 'x'.repeat(600));
    writeFileSync(path.join(store, `${'b'.repeat(32)}.0000.tmp`), 'x'.repeat(400));
    const full = envelope(
      'tuple/content',
      503,
      'SERVICE_UNAVAILABLE',
      'The store of custom interactors is full; try again later'
    );
    expect(await post('tuple/content?name=x', TUPLE)).toMatchObject({ status: 503, body: full });
    expect((await post('psicquic/url?name=x', 'https://example.org/p')).status).toBe(503);
    expect(readdirSync(store).sort()).toEqual([`${'b'.repeat(32)}.0000.tmp`, 'notes.txt']);
  });

  it('keeps every upload of a store filled to just under its cap: no reservation is left held', async () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f'];
    expect((await post('tuple/content?name=z', TUPLE)).status).toBe(200);
    const size = statSync(file(uploadToken('z', TUPLE))).size;
    rmSync(file(uploadToken('z', TUPLE)));
    process.env['CUSTOM_INTERACTORS_MAX_BYTES'] = String(names.length * size + 10);
    for (const name of names) {
      expect((await post(`tuple/content?name=${name}`, TUPLE)).status).toBe(200);
      // One at a time, so that a reservation left held is in the way of the next.
    }
    expect(readdirSync(store)).toHaveLength(names.length);
  });

  it('holds a client to UPLOAD_STORED_BYTES_PER_DAY of new files, the 429 past it', async () => {
    expect((await post('tuple/content?name=a', TUPLE, from('192.0.2.30'))).status).toBe(200);
    const size = statSync(file(uploadToken('a', TUPLE))).size;
    process.env['UPLOAD_STORED_BYTES_PER_DAY'] = String(2 * size + Math.floor(size / 2));
    expect((await post('tuple/content?name=b', TUPLE, from('192.0.2.30'))).status).toBe(200);
    // A third file would pass it: refused, nothing kept.
    const refused = await post('tuple/content?name=c', TUPLE, from('192.0.2.30'));
    expect(refused).toMatchObject({
      status: 429,
      body: envelope(
        'tuple/content',
        429,
        'TOO_MANY_REQUESTS',
        `More than ${String(2 * size + Math.floor(size / 2))} bytes of uploads stored a day from one client; try again later`
      ),
    });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(86_000);
    expect(existsSync(file(uploadToken('c', TUPLE)))).toBe(false);
    // A stored copy takes nothing more; another client is counted apart.
    expect((await post('tuple/content?name=a', TUPLE, from('192.0.2.30'))).status).toBe(200);
    expect((await post('tuple/content?name=c', TUPLE, from('192.0.2.31'))).status).toBe(200);
    // A registration counts too.
    expect(
      (
        await post(
          'psicquic/url?name=p',
          `https://example.org/${'p'.repeat(size)}`,
          from('192.0.2.30')
        )
      ).status
    ).toBe(429);
    // Nothing left: refused once no stored copy is found, before the
    // upload is parsed (content the parser refuses, Java's 500, is the 429).
    process.env['UPLOAD_STORED_BYTES_PER_DAY'] = String(2 * size);
    expect((await post('tuple/content?name=d', `\n${TUPLE}`, from('192.0.2.30'))).status).toBe(429);
  });

  it('lets one upload per client be under way at once, the 429 for a second before its body', async () => {
    delete process.env['UPLOADS_AT_ONCE_PER_CLIENT'];
    const held = begun('tuple/content?name=x', '#', 100, { 'x-real-ip': '192.0.2.40' });
    await until(() => uploadsInFlight().uploads === 1, 'an upload under way');
    const second = begun('tuple/content?name=y', '#', 100, { 'x-real-ip': '192.0.2.40' });
    expect(await second.answer).toBe(429);
    second.abort();
    expect((await post('tuple/content?name=y', TUPLE, from('192.0.2.41'))).status).toBe(200);
    held.abort();
    await until(() => uploadsInFlight().uploads === 0, 'every upload let go');
    expect((await post('tuple/content?name=y', TUPLE, from('192.0.2.40'))).status).toBe(200);
  });

  it('answers the upload kept when the time limit comes after its file was put in place', async () => {
    // Held once its file is in place, and its time up there.
    workerHolds.at = ['stored'];
    const sent = post('tuple/content?name=x', TUPLE);
    (await holding.nth()).timeUp();
    const answer = await sent;
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toMatchObject({ summary: { token: uploadToken('x', TUPLE) } });
    expect(readdirSync(store)).toEqual([`${uploadToken('x', TUPLE)}.json`]);
  });

  it('answers a stopped upload as kept only when the file in place is its own', async () => {
    // Two of the same upload at once: one puts its file in place, the other
    // finds it there; both held there, and their time up.
    workerHolds.at = ['stored'];
    const sent = [post('tuple/content?name=x', TUPLE), post('tuple/content?name=x', TUPLE)];
    for (const worker of await Promise.all([holding.nth(1), holding.nth(2)])) worker.timeUp();
    const answers = await Promise.all(sent);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 413]);
    expect(readdirSync(store)).toEqual([`${uploadToken('x', TUPLE)}.json`]);
  });

  it('answers an upload stopped while writing beside another’s file in place as not kept', async () => {
    // Both held with their files open aside; one let go on to put its file in place.
    workerHolds.at = ['writing', 'stored'];
    const sent = [post('tuple/content?name=x', TUPLE), post('tuple/content?name=x', TUPLE)];
    const [first, second] = await Promise.all([holding.nth(1), holding.nth(2)]);
    expect([first.point, second.point]).toEqual(['writing', 'writing']);
    first.release();
    const stored = await holding.nth(3);
    expect(stored.point).toBe('stored');
    // Both stopped there: the one whose file is in place kept it, the other not.
    stored.timeUp();
    second.timeUp();
    const answers = await Promise.all(sent);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 413]);
    await until(() => workersNow().uploadsRunning === 0, 'every upload worker stopped');
    expect(readdirSync(store)).toEqual([`${uploadToken('x', TUPLE)}.json`]);
  });

  it('counts a client’s uploads under way against what it may store', async () => {
    expect((await post('tuple/content?name=a', TUPLE, from('192.0.2.32'))).status).toBe(200);
    const size = statSync(file(uploadToken('a', TUPLE))).size;
    rmSync(file(uploadToken('a', TUPLE)));
    forgetUploadRate();
    process.env['UPLOAD_STORED_BYTES_PER_DAY'] = String(size + Math.floor(size / 2));
    process.env['UPLOADS_AT_ONCE_PER_CLIENT'] = '2';
    // The first held under way once its file is written; the second sent meanwhile.
    workerHolds.at = ['stored'];
    const first = post('tuple/content?name=b', TUPLE, from('192.0.2.32'));
    const underWay = await holding.nth();
    workerHolds.at = [];
    const refused = await post('tuple/content?name=c', TUPLE, from('192.0.2.32'));
    expect(refused.status).toBe(429);
    // Refused for what is under way, not for what was kept: a few seconds, not a day.
    expect(refused.headers['retry-after']).toBe('5');
    underWay.release();
    expect((await first).status).toBe(200);
  });

  it('frees a worker’s place as soon as it has answered, whether or not it ends', async () => {
    workerHolds.at = ['answered'];
    workerLimits.workers = 1;
    workerLimits.waiting = 0;
    const started = performance.now();
    expect((await post('tuple/content?name=x', TUPLE)).status).toBe(200);
    await until(() => uploadsInFlight().uploads === 0, 'every upload let go');
    expect(workersNow().uploadsRunning).toBe(0);
    expect((await post('tuple/content?name=y', TUPLE)).status).toBe(200);
    expect(performance.now() - started).toBeLessThan(20_000);
  });

  it('reads a large registration’s token on the service’s thread, never on a worker', async () => {
    const registered = await post('psicquic/url?name=p', `${stubBase}/psicquic`);
    expect(registered.status).toBe(200);
    served.set('/psicquic/P04637', '');
    const token = psicquicRegistration('p', `${stubBase}/psicquic`).token;
    const read = (body: string) =>
      new Promise<number>((resolve, reject) => {
        const sent = httpRequest(
          {
            host: '127.0.0.1',
            port: servicePort,
            method: 'POST',
            path: `/ContentService/interactors/token/${token}`,
            headers: { 'content-type': 'text/plain' },
          },
          (response) => {
            response.resume();
            resolve(response.statusCode ?? 0);
          }
        );
        sent.on('error', reject);
        sent.end(body);
      });
    expect(await read('P04637')).toBe(200);
    TOKEN_APART.bytes = 1;
    expect(await read('P04637')).toBe(200);
  });

  it('reads one large token at a time', async () => {
    const content = manyPairs(20_000);
    expect((await post('tuple/content?name=x', content)).status).toBe(200);
    TOKEN_APART.bytes = 1;
    workerLimits.waiting = 0;
    const token = uploadToken('x', content);
    // The first read held at its start: the second comes while it is under way.
    const read = () =>
      new Promise<number>((resolve, reject) => {
        const sent = httpRequest(
          {
            host: '127.0.0.1',
            port: servicePort,
            method: 'POST',
            path: `/ContentService/interactors/token/${token}`,
            headers: { 'content-type': 'text/plain' },
          },
          (response) => {
            response.resume();
            resolve(response.statusCode ?? 0);
          }
        );
        sent.on('error', reject);
        sent.end('A1,B1');
      });
    workerHolds.at = ['started'];
    const first = read();
    const reading = await holding.nth();
    workerHolds.at = [];
    expect(await read()).toBe(503);
    reading.release();
    expect(await first).toBe(200);
  });
});

describe("T023's third review: what is counted, and what is removed", () => {
  const limits = { ...workerLimits };
  afterEach(() => {
    Object.assign(workerLimits, limits);
    delete process.env['CUSTOM_INTERACTORS_MAX_BYTES'];
  });
  const file = (token: string) => path.join(store, `${token}.json`);
  const from = (address: string) => ({ 'content-type': 'text/plain', 'x-real-ip': address });
  /** The size of one upload's file of TUPLE (names of one letter), none kept. */
  const tupleSize = async () => {
    expect((await post('tuple/content?name=z', TUPLE)).status).toBe(200);
    const size = statSync(file(uploadToken('z', TUPLE))).size;
    rmSync(file(uploadToken('z', TUPLE)));
    forgetUploadRate();
    return size;
  };

  it('counts a file kept against the day though its client went after it was put in place', async () => {
    const size = await tupleSize();
    process.env['UPLOAD_STORED_BYTES_PER_DAY'] = String(size + Math.floor(size / 2));
    // Held once its file is in place: its client goes then.
    workerHolds.at = ['stored'];
    const going = begun('tuple/content?name=b', '', Buffer.byteLength(TUPLE), {
      'x-real-ip': '192.0.2.60',
    });
    going.finish(TUPLE);
    await holding.nth();
    workerHolds.at = [];
    expect(existsSync(file(uploadToken('b', TUPLE)))).toBe(true);
    going.abort();
    await until(() => uploadsInFlight().uploads === 0, 'every upload let go');
    // Kept, and counted: a second file would pass the client's day.
    expect(existsSync(file(uploadToken('b', TUPLE)))).toBe(true);
    expect((await post('tuple/content?name=c', TUPLE, from('192.0.2.60'))).status).toBe(429);
  });

  it('holds every client together to UPLOAD_STORED_BYTES_PER_DAY_TOTAL, the 503 past it', async () => {
    const size = await tupleSize();
    expect((await post('tuple/content?name=a', TUPLE, from('192.0.2.70'))).status).toBe(200);
    const total = 2 * size + Math.floor(size / 2);
    process.env['UPLOAD_STORED_BYTES_PER_DAY_TOTAL'] = String(total);
    expect((await post('tuple/content?name=b', TUPLE, from('192.0.2.71'))).status).toBe(200);
    // A third file, from a third client, would pass it: refused, nothing kept.
    const refused = await post('tuple/content?name=c', TUPLE, from('192.0.2.72'));
    expect(refused).toMatchObject({
      status: 503,
      body: envelope(
        'tuple/content',
        503,
        'SERVICE_UNAVAILABLE',
        `More than ${String(total)} bytes of uploads stored a day from all clients together; try again later`
      ),
    });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(86_000);
    expect(existsSync(file(uploadToken('c', TUPLE)))).toBe(false);
    // A stored copy takes nothing.
    expect((await post('tuple/content?name=a', TUPLE, from('192.0.2.72'))).status).toBe(200);
    // A registration counts too.
    const registration = await post(
      'psicquic/url?name=p',
      `https://example.org/${'p'.repeat(size)}`,
      from('192.0.2.73')
    );
    expect(registration.status).toBe(503);
    expect(Number(registration.headers['retry-after'])).toBeGreaterThan(86_000);
    // Nothing left: refused once no stored copy is found, before the upload is parsed.
    process.env['UPLOAD_STORED_BYTES_PER_DAY_TOTAL'] = String(2 * size);
    expect((await post('tuple/content?name=d', `\n${TUPLE}`, from('192.0.2.74'))).status).toBe(503);
  });

  it('counts every client’s uploads under way against the day of all clients together', async () => {
    const size = await tupleSize();
    process.env['UPLOAD_STORED_BYTES_PER_DAY_TOTAL'] = String(size + Math.floor(size / 2));
    // The first held under way once its file is written; another client's sent meanwhile.
    workerHolds.at = ['stored'];
    const first = post('tuple/content?name=b', TUPLE, from('192.0.2.75'));
    const underWay = await holding.nth();
    workerHolds.at = [];
    const refused = await post('tuple/content?name=c', TUPLE, from('192.0.2.76'));
    expect(refused.status).toBe(503);
    // Refused for what is under way: a few seconds, not a day.
    expect(refused.headers['retry-after']).toBe('5');
    underWay.release();
    expect((await first).status).toBe(200);
  });

  it('asks a client past its day to wait until enough of it is no longer counted', async () => {
    const size = await tupleSize();
    process.env['UPLOAD_STORED_BYTES_PER_DAY'] = String(2 * size + Math.floor(size / 2));
    // a kept ten hours ago, b now: c fits once a is a day old, in fourteen hours.
    // The clock held at "now" too, so the wait is exact: on a loaded machine
    // the uploads took long enough to move a running clock's past its slack.
    // Twenty seconds into a minute: a is counted from its minute's start, so
    // it stops counting twenty seconds before a day after it was kept.
    const now = Date.now() - (Date.now() % 60_000) + 20_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now - 10 * 3_600_000);
    let refused;
    try {
      expect((await post('tuple/content?name=a', TUPLE, from('192.0.2.90'))).status).toBe(200);
      clock.mockReturnValue(now);
      expect((await post('tuple/content?name=b', TUPLE, from('192.0.2.90'))).status).toBe(200);
      refused = await post('tuple/content?name=c', TUPLE, from('192.0.2.90'));
    } finally {
      clock.mockRestore();
    }
    expect(refused.status).toBe(429);
    expect(Number(refused.headers['retry-after'])).toBe(14 * 3600 - 20);
  });

  it('refuses a second upload under way before counting it against the rate', async () => {
    process.env['UPLOAD_RATE_PER_MINUTE'] = '2';
    delete process.env['UPLOADS_AT_ONCE_PER_CLIENT'];
    const headers = { 'x-real-ip': '192.0.2.80' };
    const held = begun('tuple/content?name=x', '#', 100, headers);
    await until(() => uploadsInFlight().uploads === 1, 'an upload under way');
    // Retried on its Retry-After while the first is under way: never counted.
    for (let tries = 0; tries < 3; tries += 1) {
      const again = begun('tuple/content?name=y', '#', 100, headers);
      expect(await again.answer).toBe(429);
      again.abort();
    }
    held.abort();
    await until(() => uploadsInFlight().uploads === 0, 'every upload let go');
    expect((await post('tuple/content?name=y', TUPLE, from('192.0.2.80'))).status).toBe(200);
  });

  it('removes nothing at the cap for an upload that writes nothing: a stored copy, a refusal', async () => {
    for (const name of ['a', 'b'])
      expect((await post(`tuple/content?name=${name}`, TUPLE)).status).toBe(200);
    const kept = ['a', 'b'].map((name) => file(uploadToken(name, TUPLE)));
    process.env['CUSTOM_INTERACTORS_MAX_BYTES'] = String(
      kept.reduce((sum, one) => sum + statSync(one).size, 0)
    );
    // b read longest ago: the first to go, were anything to go.
    const at = new Date(Date.now() - 20_000);
    utimesSync(kept[1] ?? '', at, at);
    expect((await post('tuple/content?name=a', TUPLE)).status).toBe(200);
    // A blank first line: psimitab's IllegalArgumentException, Java's 500.
    expect((await post('tuple/content?name=bad', `\n${TUPLE}`)).status).toBe(500);
    expect(kept.map((one) => existsSync(one))).toEqual([true, true]);
  });

  it('stops a worker that would go on once it has answered', async () => {
    workerHolds.at = ['answered'];
    expect((await post('tuple/content?name=x', TUPLE)).status).toBe(200);
    await until(() => workersNow().alive === 0, 'every worker ended');
  });
});

describe("T023's fourth review: a day's count, and what it never refuses", () => {
  const limits = { ...workerLimits };
  afterEach(() => {
    Object.assign(workerLimits, limits);
    delete process.env['CUSTOM_INTERACTORS_MAX_BYTES'];
    vi.restoreAllMocks();
  });
  const file = (token: string) => path.join(store, `${token}.json`);
  const from = (address: string) => ({ 'content-type': 'text/plain', 'x-real-ip': address });
  const DAY = 86_400_000;
  /** The size of one upload's file of TUPLE (names of one letter), none kept. */
  const tupleSize = async () => {
    expect((await post('tuple/content?name=z', TUPLE)).status).toBe(200);
    const size = statSync(file(uploadToken('z', TUPLE))).size;
    rmSync(file(uploadToken('z', TUPLE)));
    forgetUploadRate();
    return size;
  };

  it('keeps a day by the minute: at most 1,440 counted however many files are kept', () => {
    const count = new DayCount();
    const start = 1_000_000_000_000;
    // A million files over two days, one every 173 ms.
    let now = start;
    for (let i = 0; i < 1_000_000; i += 1) {
      now = start + i * 173;
      count.keep(now, 10);
    }
    expect(count.minutes).toBeLessThanOrEqual(1_440);
    // What is counted is the last day's files, to within the minute they began.
    const lastDay = Math.floor(DAY / 173);
    expect(count.sum(now)).toBeGreaterThanOrEqual(10 * (lastDay - 60_000 / 173 - 1));
    expect(count.sum(now)).toBeLessThanOrEqual(10 * (lastDay + 1));
    expect(count.sum(now + DAY)).toBe(0);
    expect(count.minutes).toBe(0);
  });

  it('asks for a second, never 0, the moment before a minute stops being counted', () => {
    const count = new DayCount();
    const minute = 1_000_000_020_000 - (1_000_000_020_000 % 60_000);
    count.keep(minute + 59_999, 100);
    expect(count.wait(100, 1, minute + DAY - 1)).toBe(1);
    expect(count.wait(100, 1, minute + DAY - 1_001)).toBe(2);
    // A day on from its minute's start, it is no longer counted.
    expect(count.sum(minute + DAY)).toBe(0);
    // Past any wait: the day.
    expect(count.wait(100, 101, minute)).toBe(86_400);
    // The clock set back five minutes: counted with the latest minute, not one before it.
    const setBack = new DayCount();
    setBack.keep(minute, 100);
    setBack.keep(minute - 300_000, 5);
    expect(setBack.minutes).toBe(1);
    expect(setBack.sum(minute)).toBe(105);
  });

  it('forgets clients in the order they last kept a file, not the order they first did', async () => {
    const now = vi.spyOn(Date, 'now');
    const start = 1_000_000_000_000;
    now.mockReturnValue(start);
    expect((await post('tuple/content?name=a', TUPLE, from('192.0.2.101'))).status).toBe(200);
    now.mockReturnValue(start + 3_600_000);
    expect((await post('tuple/content?name=b', TUPLE, from('192.0.2.102'))).status).toBe(200);
    // The first client keeps another: now the last to have kept one.
    now.mockReturnValue(start + 2 * 3_600_000);
    expect((await post('tuple/content?name=c', TUPLE, from('192.0.2.101'))).status).toBe(200);
    expect(rememberedClients().stored).toBe(2);
    // A day after the second client's file, before the first client's second is a day old.
    now.mockReturnValue(start + 3_600_000 + DAY + 60_000);
    expect((await post('tuple/content?name=d', TUPLE, from('192.0.2.103'))).status).toBe(200);
    // The second client, counting nothing, is forgotten; the first is still counted.
    expect(rememberedClients().stored).toBe(2);
  });

  it('counts nothing for an upload under way when the counts are forgotten (the spec’s reset)', async () => {
    const size = await tupleSize();
    process.env['UPLOAD_STORED_BYTES_PER_DAY_TOTAL'] = String(2 * size + Math.floor(size / 2));
    // Held once its file is in place, the counts forgotten then.
    workerHolds.at = ['stored'];
    const underWay = post('tuple/content?name=a', TUPLE, from('192.0.2.110'));
    const worker = await holding.nth();
    workerHolds.at = [];
    expect(existsSync(file(uploadToken('a', TUPLE)))).toBe(true);
    forgetUploadRate();
    worker.release();
    expect((await underWay).status).toBe(200);
    // Its file not counted: two more files fit the day of all clients, a third does not.
    const fits = async (names: string[]) => {
      const statuses = [];
      for (const [i, name] of names.entries())
        statuses.push(
          (await post(`tuple/content?name=${name}`, TUPLE, from(`192.0.2.${String(111 + i)}`)))
            .status
        );
      return statuses;
    };
    expect(await fits(['b', 'c', 'd'])).toEqual([200, 200, 503]);
    // A day on, nothing counted: the same again, nothing it was writing left owed.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + DAY + 120_000);
    expect(await fits(['e', 'f', 'g'])).toEqual([200, 200, 503]);
  });

  it('never refuses a stored copy for a day’s count, and refuses a new upload before parsing it', async () => {
    const size = await tupleSize();
    expect((await post('tuple/content?name=a', TUPLE, from('192.0.2.120'))).status).toBe(200);
    // The client's day used to the byte.
    process.env['UPLOAD_STORED_BYTES_PER_DAY'] = String(size);
    expect((await post('tuple/content?name=a', TUPLE, from('192.0.2.120'))).status).toBe(200);
    // A new upload is the 429, before it is parsed: content the parser
    // refuses (a blank first line, Java's 500) is the 429 too.
    expect((await post('tuple/content?name=b', TUPLE, from('192.0.2.120'))).status).toBe(429);
    expect((await post('tuple/content?name=bad', `\n${TUPLE}`, from('192.0.2.120'))).status).toBe(
      429
    );
    // Everyone's day used to the byte: a stored copy from another client still.
    process.env['UPLOAD_STORED_BYTES_PER_DAY'] = String(2 ** 40);
    process.env['UPLOAD_STORED_BYTES_PER_DAY_TOTAL'] = String(size);
    expect((await post('tuple/content?name=a', TUPLE, from('192.0.2.121'))).status).toBe(200);
    expect((await post('tuple/content?name=b', TUPLE, from('192.0.2.121'))).status).toBe(503);
  });

  it('never refuses, counts or makes room for a registration already stored', async () => {
    const address = `https://example.org/${'p'.repeat(40)}`;
    expect((await post('psicquic/url?name=p', address, from('192.0.2.130'))).status).toBe(200);
    expect((await post('tuple/content?name=a', TUPLE, from('192.0.2.131'))).status).toBe(200);
    const registered = file(psicquicRegistration('p', address).token);
    const upload = file(uploadToken('a', TUPLE));
    const size = statSync(registered).size;
    // The client's day used to the byte, and the store at its cap, the upload read longest ago.
    process.env['UPLOAD_STORED_BYTES_PER_DAY'] = String(size);
    process.env['CUSTOM_INTERACTORS_MAX_BYTES'] = String(size + statSync(upload).size);
    const minuteAgo = new Date(Date.now() - 60_000);
    utimesSync(upload, minuteAgo, minuteAgo);
    expect((await post('psicquic/url?name=p', address, from('192.0.2.130'))).status).toBe(200);
    expect(existsSync(upload)).toBe(true);
    // Nothing counted for it: another stored copy is still let through, a new one is not.
    expect((await post('psicquic/url?name=p', address, from('192.0.2.130'))).status).toBe(200);
    const another = await post('psicquic/url?name=q', address, from('192.0.2.130'));
    expect(another.status).toBe(429);
    expect(readdirSync(store).sort()).toEqual(
      [registered, upload].map((f) => path.basename(f)).sort()
    );
  });
});

describe("T023's fifth review: an upload whose room fails to be given back", () => {
  const file = (token: string) => path.join(store, `${token}.json`);
  const from = (address: string) => ({ 'content-type': 'text/plain', 'x-real-ip': address });
  afterEach(() => {
    storeFaults.release = null;
  });

  it('still answers what it kept, gives up its place and counts its file', async () => {
    storeFaults.release = new Error('the release failed');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const sent = await post('tuple/content?name=a', TUPLE, from('192.0.2.140'));
    storeFaults.release = null;
    // The upload's own answer, not the release's failure, which is logged.
    expect(sent.status).toBe(200);
    expect(JSON.parse(sent.body)).toMatchObject({ summary: { token: uploadToken('a', TUPLE) } });
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('the release failed'));
    errors.mockRestore();
    // Its place among the workers' is given up.
    await until(() => workersNow().uploadsRunning === 0, 'every upload worker stopped');
    // And its file, kept, is counted: the client's day is now used to the byte.
    process.env['UPLOAD_STORED_BYTES_PER_DAY'] = String(
      statSync(file(uploadToken('a', TUPLE))).size
    );
    expect((await post('tuple/content?name=b', TUPLE, from('192.0.2.140'))).status).toBe(429);
  });
});

describe("T024: a form's file name as beta's Java service read it", () => {
  const content = readFileSync(new URL('tuple-header.txt', CORPUS));
  const fileName = 't024-é中.txt';
  /** A form of one `file` part with the given Content-Disposition parameters, sent as its bytes. */
  const formOf = (parameters: Buffer) => {
    const boundary = 't024boundaryXyZ';
    return {
      body: Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; `),
        parameters,
        Buffer.from('\r\nContent-Type: text/plain\r\n\r\n'),
        content,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    };
  };
  const extended = `filename*=UTF-8''${encodeURIComponent(fileName)}`;
  const answer = (name: string, file: string) =>
    `{"summary":{"token":"${uploadToken(name, content.toString('utf8'))}","interactors":3,"interactions":3,"fileName":"${file}","name":"${name}"}}`;

  it('takes a file name in UTF-8 as it is sent', async () => {
    const { body, headers } = formOf(Buffer.from(`filename="${fileName}"`));
    const sent = await post('tuple/form?name=t024-form-filename-utf8-raw', body, headers);
    expect(sent).toMatchObject({
      status: 200,
      body: answer('t024-form-filename-utf8-raw', fileName),
    });
  });

  it('ignores an RFC 5987 file name (filename*), taking the plain one', async () => {
    const { body, headers } = formOf(Buffer.from(`filename="t024-plain.txt"; ${extended}`));
    const sent = await post('tuple/form?name=t024-form-filename-both', body, headers);
    // Beta's answer, byte for byte.
    expect(sent).toMatchObject({
      status: 200,
      body: '{"summary":{"token":"82c9a2a6ac18148947573c8cb7f0cafb","interactors":3,"interactions":3,"fileName":"t024-plain.txt","name":"t024-form-filename-both"}}',
    });
  });

  it('takes a part with only an RFC 5987 file name, in any case, for no file', async () => {
    for (const parameter of [extended, extended.replace('filename', 'FileName')]) {
      const { body, headers } = formOf(Buffer.from(parameter));
      const sent = await post('tuple/form?name=t024-form-filename-rfc5987', body, headers);
      expect(sent).toMatchObject({
        status: 500,
        body: '{"code":500,"reason":"INTERNAL_SERVER_ERROR","url":"http://127.0.0.1:8080/ContentService/interactors/upload/tuple/form","messages":["Required request part \'file\' is not present"],"targets":null}',
      });
    }
  });
});

describe("T024's review: a quoted file name holding `filename*`", () => {
  it('is the file name, as Java reads it', async () => {
    const boundary = 't024boundaryXyZ';
    const content = readFileSync(new URL('tuple-header.txt', CORPUS));
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a; filename*=b"\r\nContent-Type: text/plain\r\n\r\n`
      ),
      content,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const sent = await post('tuple/form?name=t024-quoted', body, {
      'content-type': `multipart/form-data; boundary=${boundary}`,
    });
    expect(sent).toMatchObject({
      status: 200,
      body: `{"summary":{"token":"${uploadToken('t024-quoted', content.toString('utf8'))}","interactors":3,"interactions":3,"fileName":"a; filename*=b","name":"t024-quoted"}}`,
    });
  });
});

describe("T024's second review: a file name `filename*` never chooses", () => {
  const boundary = 't024boundaryXyZ';
  const content = readFileSync(new URL('tuple-header.txt', CORPUS));
  const upload = (disposition: string) =>
    post(
      'tuple/form?name=t024-cd',
      Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; ${disposition}\r\nContent-Type: text/plain\r\n\r\n`,
          'latin1'
        ),
        content,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
      { 'content-type': `multipart/form-data; boundary=${boundary}` }
    );
  const named = async (disposition: string) => {
    const sent = await upload(disposition);
    expect(sent.status).toBe(200);
    return (JSON.parse(sent.body) as { summary: { fileName?: string } }).summary.fileName;
  };

  it('takes `filename`, as Java does, whatever stands between them', async () => {
    for (const between of ['x=1 ', 'x="1" '])
      expect(await named(`filename="a.txt"; ${between}filename*=UTF-8''b.txt`)).toBe('a.txt');
  });

  it('takes `filename` beside a `filename*` in another charset, which Java ignores too', async () => {
    expect(await named(`filename="a.txt"; filename*=ISO-8859-1''b.txt`)).toBe('a.txt');
  });

  it('reads a quote escaped by a backslash as Java does, the file name running on past it', async () => {
    // ParameterParser: the escaped quote does not close the value, and the
    // outer quotes go (MultipartProbe; it was undici's `a\` before T024's third review).
    expect(await named(`filename="a\\"; filename*=UTF-8''e.txt; z="q"`)).toBe(
      `"; filename*=UTF-8''e.txt; z="q`
    );
  });
});

describe("T024's third review: a form read as commons-fileupload 1.4 reads it, on a worker", () => {
  const content = readFileSync(new URL('tuple-header.txt', CORPUS));
  const FORM = { 'content-type': 'multipart/form-data; boundary=XB' };
  const MIXED_PART =
    '--XB\r\nContent-Disposition: form-data; name="f"\r\nContent-Type: multipart/mixed';
  /** Java's 500 of `message`, as beta's Java service answered each body below. */
  const java500 = (message: string) =>
    `{"code":500,"reason":"INTERNAL_SERVER_ERROR","url":"http://127.0.0.1:8080/ContentService/interactors/upload/tuple/form","messages":[${JSON.stringify(message)}],"targets":null}`;
  const nested = (exception: string) =>
    java500(`Failed to parse multipart servlet request; nested exception is ${exception}`);
  const answers: [label: string, type: Record<string, string>, body: Buffer, answer: string][] = [
    [
      'a file part not ended',
      FORM,
      Buffer.from(
        '--XB\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\nP1\tP2\n'
      ),
      nested(
        'org.apache.commons.fileupload.FileUploadBase$IOFileUploadException: Processing of multipart/form-data request failed. Stream ended unexpectedly'
      ),
    ],
    [
      'no boundary',
      { 'content-type': 'multipart/form-data' },
      Buffer.from(
        '--XB\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\nP1\tP2\n'
      ),
      nested(
        'org.apache.commons.fileupload.FileUploadException: the request was rejected because no multipart boundary was found'
      ),
    ],
    [
      'a boundary of 4,092 bytes',
      { 'content-type': `multipart/form-data; boundary=${'b'.repeat(4092)}` },
      Buffer.from('--XB--'),
      nested(
        'org.apache.commons.fileupload.FileUploadBase$InvalidContentTypeException: The boundary specified in the Content-type header is too long'
      ),
    ],
    [
      'a mixed part with a boundary of another length',
      FORM,
      Buffer.from(`${MIXED_PART}; boundary=YYY\r\n\r\nx\r\n--XB--\r\n`),
      nested(
        'org.apache.commons.fileupload.FileUploadException: The length of a boundary token cannot be changed'
      ),
    ],
    [
      'a mixed part with no boundary (a NullPointerException)',
      FORM,
      Buffer.from(`${MIXED_PART}\r\n\r\nx\r\n--XB--\r\n`),
      java500('Something unexpected happened and the error has been reported.'),
    ],
    [
      'a mixed part whose delimiter ends the body',
      FORM,
      Buffer.from(`${MIXED_PART}; boundary=YB\r\n\r\n--YB`),
      java500('arraycopy: length -1 is negative'),
    ],
    [
      'a name field in a charset Java does not have',
      FORM,
      Buffer.from(
        '--XB\r\nContent-Disposition: form-data; name="name"\r\nContent-Type: text/plain; charset=bogus\r\n\r\nx\r\n--XB--\r\n'
      ),
      java500(`Invalid mime type "text/plain; charset=bogus": unsupported charset 'bogus'`),
    ],
    [
      'another multipart type, a field of a type MediaType refuses',
      { 'content-type': 'multipart/mixed; boundary=XB' },
      Buffer.from(
        '--XB\r\nContent-Disposition: form-data; name="a"\r\nContent-Type: nope\r\n\r\nhello\r\n--XB--\r\n'
      ),
      java500(`Invalid mime type "nope": does not contain '/'`),
    ],
    [
      'a NUL in the file name',
      FORM,
      Buffer.concat([
        Buffer.from(
          '--XB\r\nContent-Disposition: form-data; name="file"; filename="a\0b.txt"\r\n\r\n',
          'latin1'
        ),
        content,
        Buffer.from('\r\n--XB--\r\n'),
      ]),
      java500('Invalid file name: a\\0b.txt'),
    ],
  ];

  it.each(answers)('answers %s as beta’s Java service did', async (_, type, body, answer) => {
    const sent = await post('tuple/form?name=t024-exc', body, type);
    expect(sent).toMatchObject({ status: 500, body: answer });
  });

  it('hands a large body’s own bytes to the worker, and only a copy of a small one', () => {
    // A small body may share Node's pool with other buffers: handing its
    // buffer over would empty theirs.
    const small = Buffer.from('--XB--');
    const neighbour = Buffer.from('kept');
    expect(small.buffer).toBe(neighbour.buffer);
    const copied = handedOver(small);
    expect(copied.buffer).not.toBe(small.buffer);
    expect(Buffer.from(copied).toString()).toBe('--XB--');
    // Past half the pool's size, Buffer.concat allocates apart.
    const large = Buffer.concat([Buffer.alloc(Buffer.poolSize, 'a'), Buffer.from('b')]);
    expect(handedOver(large).buffer).toBe(large.buffer);
  });

  it('leaves the service’s thread free while it reads a crafted form of 50 MB', async () => {
    // 4.7 million empty parts: seconds of reading, on the worker.
    const unit = Buffer.from('\r\n--B\r\n\r\n\r\n');
    const count = Math.floor((50 * 1024 * 1024 - 8) / unit.length);
    const body = Buffer.concat([Buffer.alloc(unit.length * count, unit), Buffer.from('\r\n--B--')]);
    let last = performance.now();
    let longest = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
    }, 20);
    try {
      // Read whole, with no `name`: Spring's 400.
      const sent = await post('tuple/form', body, {
        'content-type': 'multipart/form-data; boundary=B',
      });
      expect(sent.status).toBe(400);
    } finally {
      clearInterval(timer);
    }
    expect(longest).toBeLessThan(1_000);
  }, 120_000);
});

describe("T024's third review: every recorded multipart case, through the service", () => {
  const recorded = JSON.parse(
    readFileSync(new URL('fixtures/multipart-java.json', import.meta.url), 'utf8')
  ) as {
    cases: {
      label: string;
      type: string;
      query: string | null;
      body: string;
      java: {
        multipart: boolean;
        resolved: 'ok' | { class: string };
        name?: string | null;
        file?: { size: number } | null;
      };
    }[];
  };
  /**
   * Spring's status for the probe's verdict: the resolver's exception the
   * 500 (for a type DispatcherServlet takes as multipart: another is never
   * read); then the mapping's 415 for a type it does not take (as
   * consumesProblem reads it: another multipart type, or one MediaType cannot parse); no `name` the
   * 400; no `file` the 500; and every recorded file Tika refuses (none is a
   * tuple file), the 415. A charset node cannot read as Java does is node's
   * own 415, after the mapping's.
   */
  const status = (c: (typeof recorded.cases)[number]) => {
    if (c.java.multipart && c.java.resolved !== 'ok') return 500;
    if (consumesProblem(c.type, [['multipart', 'form-data']]) !== undefined) return 415;
    if (c.label.startsWith('node refuses: ')) return 415;
    if (c.java.name == null) return 400;
    return c.java.file ? 415 : 500;
  };

  // Each case starts a worker of its own, one after another: a few seconds
  // each on a busy machine, so its time is generous (it measures no time).
  it('answers each with the status Java’s verdict gives', async () => {
    const statuses: [string, number][] = [];
    for (const c of recorded.cases) {
      const sent = await post(
        `tuple/form${c.query === null ? '' : `?${c.query}`}`,
        Buffer.from(c.body, 'base64'),
        { 'content-type': c.type }
      );
      statuses.push([c.label, sent.status]);
    }
    expect(statuses).toEqual(recorded.cases.map((c) => [c.label, status(c)]));
  }, 600_000);
});

describe("T024's fourth review: text decoded as the JDK decodes it, and the Content-Type as sent", () => {
  const FORM = { 'content-type': 'multipart/form-data; boundary=XB' };
  const tuple = readFileSync(new URL('tuple-header.txt', CORPUS));
  /** A body of these parts (each its raw header lines and content, as bytes), then the end delimiter. */
  const multipart = (...parts: [headers: string, content: Buffer | string][]) =>
    Buffer.concat([
      ...parts.flatMap(([headers, content]) => [
        Buffer.from(`--XB\r\n${headers}\r\n\r\n`, 'latin1'),
        Buffer.isBuffer(content) ? content : Buffer.from(content, 'latin1'),
        Buffer.from('\r\n'),
      ]),
      Buffer.from('--XB--\r\n'),
    ]);
  const filePart = (disposition: string, content: Buffer = tuple): [string, Buffer] => [
    `Content-Disposition: form-data; name="file"; ${disposition}`,
    content,
  ];
  const namePart = (type: string, content: Buffer | string): [string, Buffer | string] => [
    `Content-Disposition: form-data; name="name"\r\nContent-Type: ${type}`,
    content,
  ];
  /** The review's file: an encoded surrogate pair in its last line, one U+FFFD each in Java. */
  const SURROGATES = Buffer.concat([
    Buffer.from('P04637\tQ14204\nP04637\tX'),
    Buffer.from('eda0bdedb880', 'hex'),
    Buffer.from('\n'),
  ]);
  /** Node's own 415 for a charset it cannot read as Java does. */
  const unreadable = (route: string, what: string, charset: string) =>
    envelope(
      route,
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      `This service cannot read a ${what} in ${charset}`
    );

  it('reads a file of malformed UTF-8 as the JDK does: a form, the body, an address', async () => {
    const form = await post(
      'tuple/form?name=t024-m1-form-surrogates',
      multipart(filePart('filename="m1.txt"', SURROGATES)),
      FORM
    );
    expect(form).toMatchObject({
      status: 200,
      body: '{"summary":{"token":"b1d86cc6c566a12cc58987e1cc3683ed","interactors":3,"interactions":2,"fileName":"m1.txt","name":"t024-m1-form-surrogates"},"warningMessages":["Missing header. Using a default one."]}',
    });
    const content = await post('tuple/content?name=t024-m1-content-surrogates', SURROGATES);
    expect(content).toMatchObject({
      status: 200,
      body: '{"summary":{"token":"b9bc15fa08eafb07f4d0729d78767678","interactors":3,"interactions":2,"name":"t024-m1-content-surrogates"},"warningMessages":["Missing header. Using a default one."]}',
    });
    served.set('/m1-surrogates.txt', SURROGATES);
    const address = await post(
      'tuple/url?name=t024-m1-url-surrogates',
      `${stubBase}/m1-surrogates.txt`
    );
    expect(address).toMatchObject({
      status: 200,
      body: '{"summary":{"token":"c252011cf7af1904dc352cb7083adc9b","interactors":3,"interactions":2,"fileName":"m1-surrogates.txt","name":"t024-m1-url-surrogates"},"warningMessages":["Missing header. Using a default one."]}',
    });
  });

  it('reads UTF-16 as the JDK does: a high surrogate and the unit after it are one U+FFFD', async () => {
    const field = await post(
      'tuple/form',
      multipart(
        namePart('text/plain; charset=UTF-16', Buffer.from('0074003000320034d8e099d3', 'hex')),
        filePart('filename="a.txt"')
      ),
      FORM
    );
    expect(field).toMatchObject({
      status: 200,
      body: '{"summary":{"token":"6d57e5c0f80dabf67b69b93a9fefa702","interactors":3,"interactions":3,"fileName":"a.txt","name":"t024\ufffd"}}',
    });
    const body = await post(
      'tuple/content?name=t024-m2-utf16',
      Buffer.concat([
        Buffer.from('#ID_A\tID_B\nP04637\tQ14204\nP04637\t', 'utf16le').swap16(),
        Buffer.from('d8e099d3000a', 'hex'),
      ]),
      { 'content-type': 'text/plain; charset=UTF-16' }
    );
    expect(body).toMatchObject({
      status: 200,
      body: '{"summary":{"token":"c094398012c9b25c7128b99842b0e248","interactors":3,"interactions":2,"name":"t024-m2-utf16"}}',
    });
  });

  it('reads a UTF-16 body as a stream does: what is left at the end read afresh, big-endian', async () => {
    // FF FE (little-endian), then 00 D8 left at the end: U+00D8 (as `new
    // String` would not: U+FFFD), in the last line, so in the token's MD5.
    const sent = await post(
      'tuple/content?name=t024-m2-utf16-tail2',
      Buffer.concat([
        Buffer.from('fffe', 'hex'),
        Buffer.from('#ID_A\tID_B\nP04637\tQ14204\nP04637\tQ13409', 'utf16le'),
        Buffer.from('00d8', 'hex'),
      ]),
      { 'content-type': 'text/plain; charset=UTF-16' }
    );
    expect(sent).toMatchObject({
      status: 200,
      body: '{"summary":{"token":"f1b53f134281c5a269e44012a7a5926b","interactors":3,"interactions":2,"name":"t024-m2-utf16-tail2"}}',
    });
  });

  it('reads a field in a quoted charset, as MediaType unquotes it', async () => {
    const sent = await post(
      'tuple/form',
      multipart(
        namePart('text/plain; charset="utf-16"', Buffer.from('t024-quoted', 'utf16le').swap16()),
        filePart('filename="a.txt"')
      ),
      FORM
    );
    expect(sent).toMatchObject({
      status: 200,
      body: '{"summary":{"token":"35100d8ab1cbba807e36237f7e8c3058","interactors":3,"interactions":3,"fileName":"a.txt","name":"t024-quoted"}}',
    });
  });

  it('refuses in a multi-byte charset what it cannot read as the JDK does: node’s own 415', async () => {
    // Java: the file name "k\ufffd", the name "t024-\ufffd", and a stored upload each.
    const fileName = await post(
      'tuple/form?name=t024-m2-euckr',
      multipart(filePart('filename="=?euc-kr?Q?=6B=94?="')),
      FORM
    );
    expect(fileName).toMatchObject({
      status: 415,
      body: unreadable('tuple/form', 'form field', 'EUC-KR'),
    });
    const field = await post(
      'tuple/form',
      multipart(
        namePart('text/plain; charset=GBK', Buffer.from('t024-\x80', 'latin1')),
        filePart('filename="a.txt"')
      ),
      FORM
    );
    expect(field).toMatchObject({
      status: 415,
      body: unreadable('tuple/form', 'form field', 'GBK'),
    });
    const body = await post(
      'tuple/content?name=t024-m2-gbk',
      Buffer.from('P04637\tQ14204\nP04637\t\x80\n', 'latin1'),
      { 'content-type': 'text/plain; charset=GBK' }
    );
    expect(body).toMatchObject({ status: 415, body: unreadable('tuple/content', 'body', 'GBK') });
  });

  it('reads a multi-byte charset where TextDecoder reads as the JDK does', async () => {
    // The token is the MD5 of the name and the content, both in UTF-8 (research R11).
    const field = await post(
      'tuple/form',
      multipart(
        namePart('text/plain; charset=GBK', Buffer.from('t024-\xd6\xd0', 'latin1')),
        filePart('filename="a.txt"')
      ),
      FORM
    );
    expect(field).toMatchObject({
      status: 200,
      body: '{"summary":{"token":"7d29c375b8a7d1e37caea8def03c62c1","interactors":3,"interactions":3,"fileName":"a.txt","name":"t024-\u4e2d"}}',
    });
  });

  it('reads ASCII in such a charset as Java does', async () => {
    const sent = await post(
      'tuple/form',
      multipart(
        namePart('text/plain; charset=GBK', 't024-gbk-ascii'),
        filePart('filename="a.txt"')
      ),
      FORM
    );
    expect(sent).toMatchObject({
      status: 200,
      body: '{"summary":{"token":"89b975dd9272449d03bbe151ef85f7e6","interactors":3,"interactions":3,"fileName":"a.txt","name":"t024-gbk-ascii"}}',
    });
  });

  it.each([
    [
      'a type starting with U+00A0, no boundary',
      '\xa0multipart/form-data',
      '--B\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\nP1\tP2\r\n--B--\r\n',
      '{"code":415,"reason":"UNSUPPORTED_MEDIA_TYPE","url":"http://127.0.0.1:8080/ContentService/interactors/upload/tuple/form","messages":["Invalid mime type \\"\u00a0multipart/form-data\\": Invalid token character \'\u00a0\' in token \\"\u00a0multipart\\""],"targets":null}',
    ],
    [
      'a boundary ending in U+00A0, a part of B never ended',
      'multipart/form-data; boundary=B\xa0',
      '--B\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\nP1\tP2',
      '{"code":415,"reason":"UNSUPPORTED_MEDIA_TYPE","url":"http://127.0.0.1:8080/ContentService/interactors/upload/tuple/form","messages":["Invalid mime type \\"multipart/form-data; boundary=B\u00a0\\": Invalid token character \'\u00a0\' in token \\"B\u00a0\\""],"targets":null}',
    ],
    [
      'a type starting with U+00A0',
      '\xa0multipart/form-data; boundary=B',
      `--B\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\n${tuple.toString('latin1')}\r\n--B--\r\n`,
      '{"code":415,"reason":"UNSUPPORTED_MEDIA_TYPE","url":"http://127.0.0.1:8080/ContentService/interactors/upload/tuple/form","messages":["Invalid mime type \\"\u00a0multipart/form-data; boundary=B\\": Invalid token character \'\u00a0\' in token \\"\u00a0multipart\\""],"targets":null}',
    ],
    [
      'a boundary ending in U+00A0',
      'multipart/form-data; boundary=B\xa0',
      `--B\xa0\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\n${tuple.toString('latin1')}\r\n--B\xa0--\r\n`,
      '{"code":415,"reason":"UNSUPPORTED_MEDIA_TYPE","url":"http://127.0.0.1:8080/ContentService/interactors/upload/tuple/form","messages":["Invalid mime type \\"multipart/form-data; boundary=B\u00a0\\": Invalid token character \'\u00a0\' in token \\"B\u00a0\\""],"targets":null}',
    ],
  ])('keeps U+00A0 in the Content-Type, as Tomcat does: %s', async (_, type, body, answer) => {
    const sent = await post('tuple/form?name=t024-m4', Buffer.from(body, 'latin1'), {
      'content-type': type,
    });
    expect(sent).toMatchObject({ status: 415, body: answer });
  });

  it('takes a lone quote as the file name, and a lower-case q encoding as sent', async () => {
    const quote = await post(
      'tuple/form?name=t024-l4-quote',
      multipart(filePart('filename="')),
      FORM
    );
    expect(quote).toMatchObject({
      status: 200,
      body: '{"summary":{"token":"3a6c1073d057c95ae363fa8cd97a5e21","interactors":3,"interactions":3,"fileName":"\\"","name":"t024-l4-quote"}}',
    });
    const q = await post(
      'tuple/form?name=t024-l4-q',
      multipart(filePart('filename="=?UTF-8?q?ab?=.txt"')),
      FORM
    );
    expect(q).toMatchObject({
      status: 200,
      body: '{"summary":{"token":"74f75bfaaca87a3f5212a2a2d76d45b0","interactors":3,"interactions":3,"fileName":"=?UTF-8?q?ab?=.txt","name":"t024-l4-q"}}',
    });
  });

  it('answers the mapping’s 415 before its own for a charset it cannot read', async () => {
    const sent = await post(
      'tuple/form?name=t024-l4-order',
      multipart(
        namePart('text/plain; charset=GBK', Buffer.from('\xd6\xd0', 'latin1')),
        filePart('filename="a.txt"')
      ),
      { 'content-type': 'multipart/mixed; boundary=XB' }
    );
    expect(sent).toMatchObject({
      status: 415,
      body: '{"code":415,"reason":"UNSUPPORTED_MEDIA_TYPE","url":"http://127.0.0.1:8080/ContentService/interactors/upload/tuple/form","messages":["Content type \'multipart/mixed;boundary=XB\' not supported"],"targets":null}',
    });
  });

  it('sniffs the file before it checks its name: a NUL in the name of a file Tika refuses is the 415', async () => {
    const sent = await post(
      'tuple/form?name=t024-l4-nul',
      multipart(
        filePart('filename="a\0b.png"', Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'))
      ),
      FORM
    );
    expect(sent).toMatchObject({
      status: 415,
      body: '{"code":415,"reason":"UNSUPPORTED_MEDIA_TYPE","url":"http://127.0.0.1:8080/ContentService/interactors/upload/tuple/form","messages":[null],"targets":null}',
    });
  });

  it('transfers a large form’s bytes to its worker, leaving none behind', async () => {
    const body = handedOver(Buffer.concat([Buffer.alloc(Buffer.poolSize, 'a'), Buffer.from('b')]));
    const { buffer } = body;
    const length = buffer.byteLength;
    expect(length).toBeGreaterThan(Buffer.poolSize);
    // Read whole, with no `name`: the form's 400, after the worker has the bytes.
    await expect(
      storeUploadApart({
        form: {
          body,
          contentType: 'multipart/form-data; boundary=B',
          consumes: true,
          queryNames: [],
        },
      })
    ).rejects.toThrow('name');
    // Transferred: detached here. A copy would leave all of it.
    expect(buffer.byteLength).toBe(0);
  });
});
