// @vitest-environment node
/**
 * The ORCID client (spec 031 T008, check C17), against a loopback server
 * that records what it is sent and answers what each case says. The stub
 * ORCID (T006) checks the works themselves; this checks the calls. The iD is
 * ORCID's documented example; the client, secret, token and code are
 * placeholders.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addWorks,
  BULK_LIMIT,
  deleteWork,
  exchangeCode,
  listWorks,
  revokeToken,
  type Work,
} from './orcid-client.ts';

const ID = '0000-0002-1825-0097';
const TOKEN = 'placeholder-token-0001';
const SECRET = 'placeholder-secret';
const CLIENT = 'APP-PLACEHOLDER0000';

interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}
let seen: Seen[] = [];
/** What the server answers: after delayMs, or with its headers at once and its body after stallMs. */
let answer: (request: Seen) => {
  status: number;
  body?: unknown;
  delayMs?: number;
  stallMs?: number;
} = () => ({
  status: 500,
});
let server: Server;
let base = '';

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      const one = {
        method: request.method ?? '',
        url: request.url ?? '',
        headers: request.headers,
        body,
      };
      seen.push(one);
      const { status, body: out, delayMs = 0, stallMs } = answer(one);
      if (stallMs !== undefined) {
        response.writeHead(status, { 'Content-Type': 'application/json' });
        response.write('{');
        setTimeout(() => response.destroyed || response.end('}'), stallMs);
        return;
      }
      setTimeout(() => {
        if (response.destroyed) return;
        response.writeHead(status, { 'Content-Type': 'application/json' });
        response.end(out === undefined ? '' : JSON.stringify(out));
      }, delayMs);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const SETTINGS = (): Record<string, string> => ({
  ORCID_CLIENT_ID: CLIENT,
  ORCID_CLIENT_SECRET: SECRET,
  ORCID_AUTH_BASE: base,
  ORCID_API_BASE: base,
  ORCID_REDIRECT_URI: 'https://site.example/content/orcid/callback',
  SITE_ORIGIN: 'https://site.example',
  WORK_SITE_ORIGIN: 'https://public.example',
  ORCID_CLAIM_LOG: '/var/placeholder/orcid-claims.jsonl',
  ORCID_STUB: '1',
  ORCID_TIMEOUT_MS: '2000',
});
const given = (values: Record<string, string>) => Object.assign(process.env, values);
let logged: string[] = [];

beforeEach(() => {
  seen = [];
  logged = [];
  given(SETTINGS());
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    logged.push(args.map(String).join(' '));
  });
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    logged.push(args.map(String).join(' '));
  });
});
afterEach(() => {
  for (const name of [...Object.keys(SETTINGS()), 'ORCID_PRODUCTION']) delete process.env[name];
  // Nothing sent or answered is logged: never the secret, the token or the code.
  for (const line of logged)
    for (const value of [SECRET, TOKEN, 'placeholder-code']) expect(line).not.toContain(value);
  vi.restoreAllMocks();
});

const work = (stId: string): Work => ({
  title: { title: { value: `Event ${stId}` } },
  'short-description': 'Pathway',
  type: 'data-set',
  url: { value: `https://public.example/content/detail/${stId}` },
  'external-ids': {
    'external-id': [
      {
        'external-id-type': 'other-id',
        'external-id-value': stId,
        'external-id-url': { value: `https://public.example/PathwayBrowser/#/${stId}` },
        'external-id-relationship': 'self',
      },
    ],
  },
  contributors: {
    contributor: [
      {
        'contributor-attributes': { 'contributor-sequence': 'first', 'contributor-role': 'author' },
      },
    ],
  },
});

describe('the client reaches only the configured, allowed ORCID (C17)', () => {
  it.each([
    [
      'the sandbox',
      {
        ORCID_AUTH_BASE: 'https://sandbox.orcid.org',
        ORCID_API_BASE: 'https://api.sandbox.orcid.org',
      },
    ],
    [
      'production',
      {
        ORCID_AUTH_BASE: 'https://orcid.org',
        ORCID_API_BASE: 'https://api.orcid.org',
        ORCID_PRODUCTION: '1',
      },
    ],
  ])('refuses %s under the specs, without a request', async (_, hosts) => {
    given(hosts);
    const fetching = vi.spyOn(globalThis, 'fetch');
    await expect(exchangeCode('placeholder-code')).rejects.toThrow(/loopback stub/);
    await expect(addWorks(ID, TOKEN, [work('R-HSA-1')])).rejects.toThrow(/loopback stub/);
    await expect(listWorks(ID, TOKEN)).rejects.toThrow(/loopback stub/);
    await expect(deleteWork(ID, TOKEN, 5)).rejects.toThrow(/loopback stub/);
    await revokeToken(TOKEN);
    expect(fetching).not.toHaveBeenCalled();
  });

  it('refuses every call while the feature is off, without a request', async () => {
    delete process.env['ORCID_STUB'];
    const fetching = vi.spyOn(globalThis, 'fetch');
    await expect(listWorks(ID, TOKEN)).rejects.toThrow(/feature is off/);
    await expect(exchangeCode('placeholder-code')).rejects.toThrow(/feature is off/);
    await revokeToken(TOKEN);
    expect(fetching).not.toHaveBeenCalled();
    expect(seen).toEqual([]);
  });

  it('puts only an iD in a record path', async () => {
    await expect(listWorks('../../oauth/token', TOKEN)).rejects.toThrow(/not an ORCID iD/);
    await expect(deleteWork(ID, TOKEN, 1.5)).rejects.toThrow(/not a put-code/);
    expect(seen).toEqual([]);
  });
});

describe('exchangeCode', () => {
  const granted = {
    access_token: TOKEN,
    refresh_token: 'placeholder-refresh',
    orcid: ID,
    name: 'Placeholder Researcher',
    scope: '/activities/update /read-limited',
  };

  it('posts the code, the client and the redirect address, and reads the token', async () => {
    answer = () => ({ status: 200, body: granted });
    expect(await exchangeCode('placeholder-code', 'placeholder-verifier')).toEqual({
      token: TOKEN,
      orcid: ID,
      name: 'Placeholder Researcher',
    });
    const [request] = seen;
    expect(request).toMatchObject({ method: 'POST', url: '/oauth/token' });
    expect(request?.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(Object.fromEntries(new URLSearchParams(request?.body))).toEqual({
      client_id: CLIENT,
      client_secret: SECRET,
      grant_type: 'authorization_code',
      code: 'placeholder-code',
      redirect_uri: 'https://site.example/content/orcid/callback',
      code_verifier: 'placeholder-verifier',
    });
  });

  it('sends no verifier when the sign-in sent no challenge', async () => {
    answer = () => ({ status: 200, body: granted });
    await exchangeCode('placeholder-code');
    expect(new URLSearchParams(seen[0]?.body).has('code_verifier')).toBe(false);
  });

  it('accepts a record without a name', async () => {
    answer = () => ({ status: 200, body: { ...granted, name: null } });
    expect(await exchangeCode('placeholder-code')).toMatchObject({ name: '' });
  });

  /** The revocations of the token ORCID gave, once `count` have come (FR-016). */
  const revoked = (count: number) =>
    vi.waitFor(() =>
      expect(
        seen.filter(
          (one) =>
            one.url === '/oauth/revoke' && new URLSearchParams(one.body).get('token') === TOKEN
        )
      ).toHaveLength(count)
    );

  // A token that came with an answer refused for its iD is revoked.
  it.each([
    ['a refusal', { status: 400, body: { error: 'invalid_grant' } }, 0],
    ['no token', { status: 200, body: { ...granted, access_token: '' } }, 0],
    ['no iD', { status: 200, body: { ...granted, orcid: 'someone' } }, 1],
    ['no JSON', { status: 200 }, 0],
    ['a server error', { status: 500 }, 0],
    ['a 201', { status: 201, body: granted }, 0],
  ])('is `exchange` on %s', async (_, reply, revocations) => {
    answer = (one) => (one.url === '/oauth/revoke' ? { status: 200 } : reply);
    expect(await exchangeCode('placeholder-code')).toEqual({ refused: 'exchange' });
    await revoked(revocations);
  });

  it('is `exchange` when ORCID does not answer in time', async () => {
    given({ ORCID_TIMEOUT_MS: '100' });
    answer = () => ({ status: 200, body: granted, delayMs: 1000 });
    expect(await exchangeCode('placeholder-code')).toEqual({ refused: 'exchange' });
  });

  it.each([['/read-limited'], ['/activities/updates'], ['']])(
    'is `scope` when granted %j, the token revoked',
    async (scope) => {
      answer = (one) =>
        one.url === '/oauth/revoke'
          ? { status: 200 }
          : { status: 200, body: { ...granted, scope } };
      expect(await exchangeCode('placeholder-code')).toEqual({ refused: 'scope' });
      await revoked(1);
    }
  );
});

describe('revokeToken', () => {
  it('posts the client and the token', async () => {
    answer = () => ({ status: 200 });
    await revokeToken(TOKEN);
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/oauth/revoke' });
    expect(Object.fromEntries(new URLSearchParams(seen[0]?.body))).toEqual({
      client_id: CLIENT,
      client_secret: SECRET,
      token: TOKEN,
    });
  });

  it('never rejects, and logs a failure by status only', async () => {
    answer = () => ({ status: 500, body: { error: TOKEN } });
    await expect(revokeToken(TOKEN)).resolves.toBeUndefined();
    expect(logged).toEqual(['[ORCID] revoke answered 500']);
  });
});

describe('addWorks', () => {
  it("posts the works in one bulk body, with the token and ORCID's media type", async () => {
    answer = () => ({
      status: 200,
      body: {
        bulk: [
          {
            work: {
              'put-code': 11,
              'created-date': { value: 1_560_000_000_000 },
              'last-modified-date': { value: 1_560_000_001_000 },
            },
          },
          { error: { 'response-code': 409, 'developer-message': 'conflict' } },
          { error: { 'response-code': 400 } },
        ],
      },
    });
    const works = [work('R-HSA-1'), work('R-HSA-2'), work('R-HSA-3')];
    expect(await addWorks(ID, TOKEN, works)).toEqual([
      {
        outcome: 'added',
        putCode: 11,
        createdDate: '2019-06-08T13:20:00.000Z',
        lastModifiedDate: '2019-06-08T13:20:01.000Z',
      },
      { outcome: 'already-present' },
      { outcome: 'failed' },
    ]);
    const [request] = seen;
    expect(request).toMatchObject({ method: 'POST', url: `/v3.0/${ID}/works` });
    expect(request?.headers['authorization']).toBe(`Bearer ${TOKEN}`);
    expect(request?.headers['content-type']).toBe('application/vnd.orcid+json');
    expect(request?.headers['accept']).toBe('application/json');
    expect(JSON.parse(request?.body ?? '')).toEqual({ bulk: works.map((one) => ({ work: one })) });
  });

  it('takes at most the bulk limit', async () => {
    const many = Array.from({ length: BULK_LIMIT + 1 }, (_, n) => work(`R-HSA-${n}`));
    await expect(addWorks(ID, TOKEN, many)).rejects.toThrow(/1 to 100/);
    await expect(addWorks(ID, TOKEN, [])).rejects.toThrow(/1 to 100/);
    expect(seen).toEqual([]);
  });

  it.each([
    ['401', { status: 401 }, 'signed-out'],
    ['500', { status: 503 }, 'unavailable'],
    ['429', { status: 429 }, 'unavailable'],
    ['400', { status: 400 }, 'unavailable'],
    ['a short answer', { status: 200, body: { bulk: [] } }, 'unavailable'],
    ['no JSON', { status: 200 }, 'unavailable'],
  ])('stops on %s', async (_, reply, failure) => {
    answer = () => reply;
    expect(await addWorks(ID, TOKEN, [work('R-HSA-1')])).toEqual({ failure });
  });

  it('is `too-long` when ORCID does not answer in time', async () => {
    given({ ORCID_TIMEOUT_MS: '100' });
    answer = () => ({ status: 200, body: { bulk: [] }, delayMs: 1000 });
    expect(await addWorks(ID, TOKEN, [work('R-HSA-1')])).toEqual({ failure: 'too-long' });
  });

  it('is `too-long` when the answer stalls after its headers', async () => {
    given({ ORCID_TIMEOUT_MS: '100' });
    answer = () => ({ status: 200, stallMs: 1000 });
    expect(await addWorks(ID, TOKEN, [work('R-HSA-1')])).toEqual({ failure: 'too-long' });
  });

  it.each([
    ['a string', '11'],
    ['a fraction', 1.5],
    ['none', undefined],
  ])('counts a work as failed when its put-code is %s', async (_, putCode) => {
    answer = () => ({ status: 200, body: { bulk: [{ work: { 'put-code': putCode } }] } });
    expect(await addWorks(ID, TOKEN, [work('R-HSA-1')])).toEqual([{ outcome: 'failed' }]);
  });
});

describe('listWorks', () => {
  const summary = (putCode: number, stId: string | undefined, client: string) => ({
    'put-code': putCode,
    type: 'data-set',
    title: { title: { value: `Event ${stId}` } },
    url: { value: `https://public.example/content/detail/${stId}` },
    'created-date': { value: 0 },
    'last-modified-date': { value: 1000 },
    source: { 'source-client-id': { path: client } },
    'external-ids': {
      'external-id': stId
        ? [
            { 'external-id-type': 'doi', 'external-id-value': '10.3180/x' },
            { 'external-id-type': 'other-id', 'external-id-value': stId },
          ]
        : [],
    },
  });

  it("reads the record and keeps Reactome's works, by stable id", async () => {
    answer = () => ({
      status: 200,
      body: {
        group: [
          {
            'work-summary': [
              summary(3, 'R-HSA-3', CLIENT),
              summary(4, 'R-HSA-0', 'APP-SOMEONEELSE00'),
            ],
          },
          { 'work-summary': [summary(1, 'R-HSA-1', CLIENT)] },
          { 'work-summary': [summary(9, undefined, CLIENT)] },
        ],
      },
    });
    expect(await listWorks(ID, TOKEN)).toEqual([
      {
        putCode: 1,
        stId: 'R-HSA-1',
        title: 'Event R-HSA-1',
        type: 'data-set',
        url: 'https://public.example/content/detail/R-HSA-1',
        createdDate: '1970-01-01T00:00:00.000Z',
        lastModifiedDate: '1970-01-01T00:00:01.000Z',
      },
      {
        putCode: 3,
        stId: 'R-HSA-3',
        title: 'Event R-HSA-3',
        type: 'data-set',
        url: 'https://public.example/content/detail/R-HSA-3',
        createdDate: '1970-01-01T00:00:00.000Z',
        lastModifiedDate: '1970-01-01T00:00:01.000Z',
      },
    ]);
    expect(seen[0]).toMatchObject({ method: 'GET', url: `/v3.0/${ID}/works` });
    expect(seen[0]?.headers['authorization']).toBe(`Bearer ${TOKEN}`);
  });

  it.each([
    [{ status: 401 }, 'signed-out'],
    [{ status: 500 }, 'unavailable'],
    [{ status: 429 }, 'unavailable'],
    [{ status: 200, body: { group: 'none' } }, 'unavailable'],
    [{ status: 200, delayMs: 1000 }, 'too-long'],
    [{ status: 200, stallMs: 1000 }, 'too-long'],
  ])('fails on %j', async (reply, failure) => {
    given({ ORCID_TIMEOUT_MS: '100' });
    answer = () => reply;
    expect(await listWorks(ID, TOKEN)).toEqual({ failure });
  });

  it('leaves out a url ORCID does not give', async () => {
    const { url: _, ...withoutUrl } = summary(5, 'R-HSA-5', CLIENT);
    answer = () => ({ status: 200, body: { group: [{ 'work-summary': [withoutUrl] }] } });
    const works = await listWorks(ID, TOKEN);
    expect(Array.isArray(works) && works[0]).not.toHaveProperty('url');
    expect(works).toMatchObject([{ putCode: 5 }]);
  });
});

describe('deleteWork', () => {
  it.each([
    [204, 'removed'],
    [404, 'gone'],
    [403, 'failed'],
    [401, { failure: 'signed-out' }],
    [502, { failure: 'unavailable' }],
    [429, { failure: 'unavailable' }],
  ])('deletes one work: %i is %j', async (status, outcome) => {
    answer = () => ({ status });
    expect(await deleteWork(ID, TOKEN, 42)).toEqual(outcome);
    expect(seen[0]).toMatchObject({ method: 'DELETE', url: `/v3.0/${ID}/work/42` });
    expect(seen[0]?.headers['authorization']).toBe(`Bearer ${TOKEN}`);
  });

  it('is `too-long` when ORCID does not answer in time', async () => {
    given({ ORCID_TIMEOUT_MS: '100' });
    answer = () => ({ status: 204, delayMs: 1000 });
    expect(await deleteWork(ID, TOKEN, 42)).toEqual({ failure: 'too-long' });
  });
});
