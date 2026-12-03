/**
 * The ORCID router (spec 031 T011): mounted beside /ContentService and
 * outside its CORS, its own error handler, the Origin check for POSTs, and
 * the sign-in with FR-011's return rule. C1, C5, C8, C22, C47.
 */
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Sessions from './sessions.ts';

/** Set by a test to make the sign-in throw, as a mistake of ours would. */
const broken = vi.hoisted(() => ({ signIn: false }));
/** Every pending sign-in the router starts: what it keeps for the callback. */
const started = vi.hoisted(() => [] as { verifier: string | undefined; returnTo: string }[]);
vi.mock('./sessions.ts', async (importOriginal) => {
  const original = await importOriginal<typeof Sessions>();
  return {
    ...original,
    createSessionStore: (...args: Parameters<typeof original.createSessionStore>) => {
      const store = original.createSessionStore(...args);
      const startPending = store.startPending.bind(store);
      store.startPending = (browser, sign) => {
        started.push(sign);
        return startPending(browser, sign);
      };
      return store;
    },
    pendingCookie: (...args: Parameters<typeof original.pendingCookie>) => {
      if (broken.signIn) throw new Error('placeholder failure');
      return original.pendingCookie(...args);
    },
  };
});

const { app } = await import('./server.ts');
const { isOrcidPath, safeReturn } = await import('./orcid-endpoints.ts');

const SITE = 'https://site.example';
const AUTH = 'http://127.0.0.1:9';
const SETTINGS: Record<string, string> = {
  ORCID_CLIENT_ID: 'APP-PLACEHOLDER',
  ORCID_CLIENT_SECRET: 'placeholder-secret',
  ORCID_AUTH_BASE: AUTH,
  ORCID_API_BASE: AUTH,
  ORCID_REDIRECT_URI: `${SITE}/content/orcid/callback`,
  SITE_ORIGIN: SITE,
  WORK_SITE_ORIGIN: 'https://public.example',
  ORCID_CLAIM_LOG: '/var/placeholder/orcid-claims.jsonl',
  ORCID_STUB: '1',
};

let server: ReturnType<ReturnType<typeof app>['listen']> | undefined;
let base = '';
let logged: string[] = [];

/** Serves app() under the given settings, or none: the feature off. */
async function serve(settings: Record<string, string> | undefined) {
  Object.assign(process.env, settings ?? {});
  const listening = app().listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => listening.once('listening', () => resolve()));
  server = listening;
  base = `http://127.0.0.1:${String((listening.address() as AddressInfo).port)}`;
}

const get = (path: string, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, { redirect: 'manual', headers });
const post = (path: string, body: string, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/json', ...headers },
    body,
  });

/** An `OrcidError`'s fields, and that it is not to be kept. */
async function orcidError(response: Response) {
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('access-control-allow-origin')).toBeNull();
  expect(response.headers.get('content-type')).toMatch(/^application\/json/);
  const body = (await response.json()) as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(['code', 'message', 'status']);
  expect(body['status']).toBe(response.status);
  expect(body['message']).toEqual(expect.any(String));
  expect(body['message']).not.toBe('');
  return body;
}

beforeEach(() => {
  logged = [];
  started.length = 0;
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    logged.push(args.map(String).join(' '));
  });
});
afterEach(async () => {
  broken.signIn = false;
  for (const name of Object.keys(SETTINGS)) delete process.env[name];
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server?.close(resolve));
    server = undefined;
  }
  vi.restoreAllMocks();
});

describe('the sign-in (C1)', () => {
  beforeEach(() => serve(SETTINGS));

  it("redirects to ORCID's authorize page with a fresh state and an S256 challenge", async () => {
    const response = await get('/orcid/sign-in?return=/content/detail/R-HSA-1');
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('location') ?? '');
    expect(`${location.origin}${location.pathname}`).toBe(`${AUTH}/oauth/authorize`);
    const query = Object.fromEntries(location.searchParams);
    const { state, code_challenge: challenge, ...rest } = query;
    expect(rest).toEqual({
      client_id: 'APP-PLACEHOLDER',
      response_type: 'code',
      scope: '/activities/update',
      redirect_uri: `${SITE}/content/orcid/callback`,
      code_challenge_method: 'S256',
    });
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Never the secret.
    expect(location.href).not.toContain('placeholder-secret');

    const again = new URL((await get('/orcid/sign-in')).headers.get('location') ?? '');
    expect(again.searchParams.get('state')).not.toBe(state);
    expect(again.searchParams.get('code_challenge')).not.toBe(challenge);
  });

  it("sets the pending sign-in's cookie, and never the session's", async () => {
    const response = await get('/orcid/sign-in');
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(
      /^__Host-reactome_orcid_pending=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Secure; Max-Age=600$/
    );
  });

  it("keeps the browser's pending cookie when it sends one the store knows", async () => {
    const first = (await get('/orcid/sign-in')).headers.getSetCookie()[0] ?? '';
    const pending = first.split(';')[0] ?? '';
    const second = (await get('/orcid/sign-in', { Cookie: pending })).headers.getSetCookie()[0];
    expect(second?.split(';')[0]).toBe(pending);
  });

  it('answers with a trailing slash too', async () => {
    expect((await get('/orcid/sign-in/')).status).toBe(302);
  });

  it('is 404 orcid.disabled with the feature off', async () => {
    await new Promise((resolve) => server?.close(resolve));
    for (const name of Object.keys(SETTINGS)) delete process.env[name];
    await serve(undefined);
    const response = await get('/orcid/sign-in');
    expect(response.status).toBe(404);
    expect((await orcidError(response))['code']).toBe('orcid.disabled');
    expect(response.headers.getSetCookie()).toEqual([]);
  });
});

describe("the sign-in's return (C5, FR-011)", () => {
  const cases: [raw: string | undefined, expected: string][] = [
    [undefined, '/'],
    ['', '/'],
    ['/content/detail/R-HSA-1', '/content/detail/R-HSA-1'],
    ['/content/detail/R-HSA-1?tab=works#claim', '/content/detail/R-HSA-1?tab=works#claim'],
    ['content/detail/R-HSA-1', '/content/detail/R-HSA-1'],
    [`${SITE}/content/detail/R-HSA-1`, '/content/detail/R-HSA-1'],
    ['//evil.example/x', '/'],
    ['/\\evil.example/x', '/'],
    ['\\\\evil.example/x', '/'],
    ['/\t/evil.example/x', '/'],
    ['/%09/evil.example', '/%09/evil.example'],
    ['/.//evil.example/x', '/'],
    ['/x/..//evil.example', '/'],
    ['https://evil.example/', '/'],
    ['http://site.example/x', '/'],
    ['https://site.example:8443/x', '/'],
    ['javascript:alert(1)', '/'],
    [' javascript:alert(1)', '/'],
    ['data:text/html,x', '/'],
    ['/orcid/sign-in', '/'],
    ['/orcid', '/'],
    ['/orcid/', '/'],
    ['/ORCID/sign-in', '/'],
    ['/%6Frcid/sign-in', '/'],
    ['/orcid%2Fsign-in', '/'],
    ['/x/../orcid/sign-in', '/'],
    ['/%2e%2e/orcid/sign-in', '/'],
    ['/content/orcid/callback', '/'],
    ['/content/orcid/callback/?code=x', '/'],
    ['/content/%6Frcid/callback', '/'],
    ['/orcidx', '/orcidx'],
    ['/content//orcid/callback?code=x', '/'],
    ['/content/orcid//callback', '/'],
    ['/orcid//sign-in', '/'],
    [`/${'x'.repeat(2047)}`, `/${'x'.repeat(2047)}`],
    [`/${'x'.repeat(2048)}`, '/'],
    ['/%E0%A4%A', '/'],
  ];
  for (const [raw, expected] of cases)
    it(`${JSON.stringify(raw)} returns to ${expected}`, () => {
      expect(safeReturn(raw, SITE)).toBe(expected);
    });

  it('keeps the checked return for the callback, never the raw one', async () => {
    await serve(SETTINGS);
    for (const raw of ['/content/detail/R-HSA-1?x=1#y', '//evil.example/x', '/orcid/sign-in'])
      expect((await get(`/orcid/sign-in?return=${encodeURIComponent(raw)}`)).status).toBe(302);
    // Repeated, the return is none.
    expect((await get('/orcid/sign-in?return=/a&return=/b')).status).toBe(302);
    expect(started.map((sign) => sign.returnTo)).toEqual([
      '/content/detail/R-HSA-1?x=1#y',
      '/',
      '/',
      '/',
    ]);
    // A verifier for every sign-in: the challenge sent is its S256.
    expect(started.every((sign) => /^[A-Za-z0-9_-]{43}$/.test(sign.verifier ?? ''))).toBe(true);
  });
});

describe('the Origin check (C8)', () => {
  beforeEach(() => serve(SETTINGS));

  for (const [label, headers] of [
    ['without an Origin', {}],
    ['from another origin', { Origin: 'https://evil.example' }],
    ['from the http site', { Origin: 'http://site.example' }],
    ['from the null origin', { Origin: 'null' }],
  ] as const)
    it(`refuses a POST ${label}, before its body is read`, async () => {
      // Malformed and over 1 KB: the origin is refused first.
      const response = await post('/orcid/claim', `{${'x'.repeat(2000)}`, headers);
      expect(response.status).toBe(403);
      expect((await orcidError(response))['code']).toBe('orcid.origin');
    });

  it("lets the site's own POST through to routing", async () => {
    const response = await post('/orcid/nothing-here', '{}', { Origin: SITE });
    expect(response.status).toBe(404);
    expect((await orcidError(response))['code']).toBe('orcid.not-found');
  });

  for (const method of ['PUT', 'PATCH', 'DELETE'])
    it(`refuses a ${method} from another origin too`, async () => {
      const response = await fetch(`${base}/orcid/claim`, {
        method,
        headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
        body: `{${'x'.repeat(2000)}`,
      });
      expect(response.status).toBe(403);
      expect((await orcidError(response))['code']).toBe('orcid.origin');
    });

  it("leaves a POST to the routes with the feature off: never 'not from the site' (C16)", async () => {
    await new Promise((resolve) => server?.close(resolve));
    for (const name of Object.keys(SETTINGS)) delete process.env[name];
    await serve(undefined);
    const response = await post('/orcid/claim', '{}', { Origin: SITE });
    expect(response.status).toBe(404);
    expect((await orcidError(response))['code']).not.toBe('orcid.origin');
  });
});

describe('every answer (C22)', () => {
  beforeEach(() => serve(SETTINGS));

  it('is no-store, and readable by no other origin', async () => {
    for (const response of [
      await get('/orcid/sign-in', { Origin: 'https://evil.example' }),
      await get('/orcid/nothing-here'),
      await get('/content/orcid/callback'),
      await fetch(`${base}/orcid/sign-in`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
      }),
    ]) {
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
      expect(response.headers.get('access-control-allow-methods')).toBeNull();
    }
  });

  it("leaves the ContentService's own CORS as it was", async () => {
    const response = await get('/ContentService/nothing-here');
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
  });
});

describe("the router's errors (C47)", () => {
  beforeEach(() => serve(SETTINGS));
  const site = { Origin: SITE };

  it('answers a body over 1 KB as 413 orcid.too-large', async () => {
    const response = await post('/orcid/claim', JSON.stringify({ x: 'y'.repeat(1100) }), site);
    expect(response.status).toBe(413);
    expect((await orcidError(response))['code']).toBe('orcid.too-large');
  });

  it('answers malformed JSON as 400 orcid.bad-request', async () => {
    const response = await post('/orcid/claim', '{"person":', site);
    expect(response.status).toBe(400);
    expect((await orcidError(response))['code']).toBe('orcid.bad-request');
  });

  it('answers a thrown handler as 500 orcid.failed, logging the path only', async () => {
    broken.signIn = true;
    const response = await get('/orcid/sign-in?return=/placeholder-query');
    expect(response.status).toBe(500);
    const body = await orcidError(response);
    expect(body['code']).toBe('orcid.failed');
    expect(JSON.stringify(body)).not.toContain('placeholder failure');
    expect(logged).toEqual(['[ORCID] GET /orcid/sign-in failed']);
  });

  it("answers a path of its own that no route answers as 404 orcid.not-found, not Spring's", async () => {
    for (const path of ['/orcid', '/orcid/', '/orcid/nothing-here', '/content/orcid/callback/']) {
      const response = await get(path);
      expect(response.status, path).toBe(404);
      expect((await orcidError(response))['code']).toBe('orcid.not-found');
    }
  });

  it('answers by case, as the service routes', async () => {
    const response = await get('/orcid/SIGN-IN');
    expect(response.status).toBe(404);
    expect((await orcidError(response))['code']).toBe('orcid.not-found');
  });
});

describe('the paths the server gives the router', () => {
  it('are /orcid, under /orcid/, and the callback', () => {
    for (const path of ['/orcid', '/orcid/', '/orcid/sign-in', '/content/orcid/callback'])
      expect(isOrcidPath(path), path).toBe(true);
    expect(isOrcidPath('/content/orcid/callback/')).toBe(true);
    for (const path of [
      '/orcidx',
      '/ORCID/sign-in',
      '/content/orcid',
      '/content/orcid/callbackx',
      '/ContentService/orcid',
    ])
      expect(isOrcidPath(path), path).toBe(false);
  });
});
