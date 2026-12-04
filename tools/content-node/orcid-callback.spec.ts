/**
 * The ORCID callback (spec 031 T012), the whole sign-in against the stub
 * ORCID: the sign-in, the stub's authorise page, and the callback. C2, C3,
 * C4, C5, C15, C38.
 */
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Sessions from './sessions.ts';
import { startStubOrcid } from '../orcid-stub/stub.ts';
import { PLACEHOLDER_RESEARCHER } from '../orcid-stub/placeholders.ts';

/**
 * The router's store, and a clock the test can move: the store takes its
 * time when it is made, so the ten minutes are passed by moving this.
 */
const held = vi.hoisted(() => ({
  store: undefined as ReturnType<typeof Sessions.createSessionStore> | undefined,
  offset: 0,
  /** Every token a session was created with, for C4's scan. */
  tokens: [] as string[],
}));
vi.mock('./sessions.ts', async (importOriginal) => {
  const original = await importOriginal<typeof Sessions>();
  return {
    ...original,
    createSessionStore: (options: Sessions.StoreOptions) => {
      const store = original.createSessionStore({
        ...options,
        now: () => Date.now() + held.offset,
      });
      const create = store.create.bind(store);
      store.create = (signedIn, replacing) => {
        held.tokens.push(signedIn.token);
        return create(signedIn, replacing);
      };
      return (held.store = store);
    },
  };
});

const { app } = await import('./server.ts');
const { returnWith } = await import('./orcid-endpoints.ts');

const SITE = 'https://site.example';
const CALLBACK = `${SITE}/content/orcid/callback`;
const stub = await startStubOrcid({ redirectUris: [CALLBACK], workOrigin: SITE });

let server: ReturnType<ReturnType<typeof app>['listen']> | undefined;
let base = '';
/** Every answer the service gave in the suite, and every code ORCID sent back, for C4's scan. */
const answers: { location: string; cookies: string[]; body: string }[] = [];
const codes: string[] = [];

beforeAll(() => {
  Object.assign(process.env, {
    ORCID_CLIENT_ID: stub.clientId,
    ORCID_CLIENT_SECRET: stub.clientSecret,
    ORCID_AUTH_BASE: stub.base,
    ORCID_API_BASE: stub.base,
    ORCID_REDIRECT_URI: CALLBACK,
    SITE_ORIGIN: SITE,
    WORK_SITE_ORIGIN: SITE,
    ORCID_CLAIM_LOG: '/var/placeholder/orcid-claims.jsonl',
    ORCID_STUB: '1',
    ORCID_TIMEOUT_MS: '2000',
  });
});
afterAll(() => {
  for (const name of [
    'ORCID_CLIENT_ID',
    'ORCID_CLIENT_SECRET',
    'ORCID_AUTH_BASE',
    'ORCID_API_BASE',
    'ORCID_REDIRECT_URI',
    'SITE_ORIGIN',
    'WORK_SITE_ORIGIN',
    'ORCID_CLAIM_LOG',
    'ORCID_STUB',
    'ORCID_TIMEOUT_MS',
  ])
    delete process.env[name];
});

beforeEach(async () => {
  held.offset = 0;
  stub.approveAs();
  stub.grant('/activities/update');
  const listening = app().listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => listening.once('listening', () => resolve()));
  server = listening;
  base = `http://127.0.0.1:${String((listening.address() as AddressInfo).port)}`;
});
afterEach(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server?.close(resolve));
    server = undefined;
  }
  vi.restoreAllMocks();
});

/** A request to the service, its answer kept for C4. */
async function service(path: string, cookie = '') {
  const response = await fetch(`${base}${path}`, {
    redirect: 'manual',
    headers: cookie ? { Cookie: cookie } : {},
  });
  const body = await response.text();
  answers.push({
    location: response.headers.get('location') ?? '',
    cookies: response.headers.getSetCookie(),
    body,
  });
  return response;
}

/** `name=value` of a Set-Cookie by its name, or undefined. */
function cookieOf(response: Response, name: string): string | undefined {
  return response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0] ?? '')
    .find((pair) => pair.startsWith(`${name}=`));
}

const PENDING = '__Host-reactome_orcid_pending';
const SESSION = '__Host-reactome_orcid';

/**
 * The sign-in up to ORCID's return: the callback's path and query as the
 * stub sends the browser back, and the pending cookie.
 */
async function toCallback(returnTo = '/content/detail/R-HSA-1', cookie = '') {
  const signIn = await service(`/orcid/sign-in?return=${encodeURIComponent(returnTo)}`, cookie);
  const pending = cookieOf(signIn, PENDING) ?? '';
  const authorize = await fetch(signIn.headers.get('location') ?? '', { redirect: 'manual' });
  const back = new URL(authorize.headers.get('location') ?? '');
  const code = back.searchParams.get('code');
  if (code) codes.push(code);
  expect(`${back.origin}${back.pathname}`).toBe(CALLBACK);
  return { callback: back.pathname + back.search, pending, query: back.searchParams };
}

/** A whole sign-in: the callback's answer, and the cookies the browser holds after it. */
async function signIn(returnTo?: string, session = '') {
  const { callback, pending, query } = await toCallback(returnTo, session);
  const response = await service(callback, [pending, session].filter(Boolean).join('; '));
  return { response, query, session: cookieOf(response, SESSION) };
}

/** Waits for the revoke the store's onEnd sends without waiting. */
async function revokes(count: number) {
  for (let i = 0; i < 100 && stub.tallies.revoke < count; i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  return stub.tallies.revoke;
}

describe('a sign-in that ORCID approves', () => {
  it('signs in, and returns to the page it started on', async () => {
    const tokens = stub.tallies.token;
    const { response, session } = await signIn('/content/detail/R-HSA-1');
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/content/detail/R-HSA-1?orcid=signed-in');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(stub.tallies.token).toBe(tokens + 1);

    expect(session).toMatch(/^__Host-reactome_orcid=[A-Za-z0-9_-]{43}$/);
    const cookies = response.headers.getSetCookie();
    expect(cookies).toContain(`${session ?? ''}; Path=/; HttpOnly; SameSite=Lax; Secure`);
    expect(cookies).toContain(`${PENDING}=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0`);

    const id = session?.split('=')[1];
    expect(held.store?.peek(id ?? '')).toMatchObject({
      orcid: PLACEHOLDER_RESEARCHER.orcid,
      name: PLACEHOLDER_RESEARCHER.name,
    });
  });

  it('changes the identifier: the session is not the pending sign-in (C3)', async () => {
    const { callback, pending } = await toCallback();
    const response = await service(callback, pending);
    const session = cookieOf(response, SESSION)?.split('=')[1];
    expect(session).toBeDefined();
    expect(session).not.toBe(pending.split('=')[1]);
  });

  for (const name of ['Placeholder', ''])
    it(`accepts ORCID's name ${JSON.stringify(name)} (C38)`, async () => {
      stub.approveAs({ orcid: PLACEHOLDER_RESEARCHER.orcid, name });
      const { response, session } = await signIn();
      expect(response.headers.get('location')).toBe('/content/detail/R-HSA-1?orcid=signed-in');
      expect(held.store?.peek(session?.split('=')[1] ?? '')?.name).toBe(name);
    });

  it("ends the browser's session before it, revoking its token, under a new identifier (C15, C3)", async () => {
    const first = await signIn();
    const firstId = first.session?.split('=')[1] ?? '';
    const token = held.store?.peek(firstId)?.token;
    expect(token).toBeDefined();
    const before = stub.tallies.revoke;

    const second = await signIn(undefined, first.session);
    const secondId = second.session?.split('=')[1] ?? '';
    expect(secondId).not.toBe(firstId);
    expect(held.store?.peek(firstId)).toBeUndefined();
    expect(held.store?.peek(secondId)).toBeDefined();
    expect(await revokes(before + 1)).toBe(before + 1);
    // The first token, not the second.
    expect(stub.live(token ?? '')).toBe(false);
    expect(stub.live(held.store?.peek(secondId)?.token ?? '')).toBe(true);
  });

  it("leaves no session behind when two tabs' sign-ins race (FR-016)", async () => {
    const start = await signIn();
    const signedIn = start.session ?? '';
    // Two tabs of the signed-in browser start sign-ins: one pending cookie.
    const one = await toCallback('/one', signedIn);
    const two = await toCallback('/two', [one.pending, signedIn].join('; '));
    expect(two.pending).toBe(one.pending);
    // Both come back carrying the session cookie the browser had.
    const cookie = [one.pending, signedIn].join('; ');
    const first = await service(one.callback, cookie);
    const second = await service(two.callback, cookie);
    const firstId = cookieOf(first, SESSION)?.split('=')[1] ?? '';
    const secondId = cookieOf(second, SESSION)?.split('=')[1] ?? '';
    const firstToken = held.tokens.at(-2) ?? '';
    expect(held.store?.peek(firstId)).toBeUndefined();
    expect(held.store?.peek(secondId)).toBeDefined();
    expect(held.store?.size.sessions).toBe(1);
    for (let i = 0; i < 100 && stub.live(firstToken); i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    expect(stub.live(firstToken)).toBe(false);
  });
});

describe('a sign-in that fails', () => {
  it('is declined when the researcher declines', async () => {
    stub.decline();
    const tokens = stub.tallies.token;
    const { response, session } = await signIn('/content/detail/R-HSA-1');
    expect(response.headers.get('location')).toBe('/content/detail/R-HSA-1?orcid=declined');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(session).toBeUndefined();
    expect(stub.tallies.token).toBe(tokens);
  });

  it('is failed: scope when ORCID grants less than asked', async () => {
    stub.grant('/read-limited');
    const { response, session } = await signIn('/x');
    expect(response.headers.get('location')).toBe('/x?orcid=failed&reason=scope');
    expect(session).toBeUndefined();
    expect(held.store?.size.sessions).toBe(0);
  });

  it('is failed: exchange when ORCID refuses the code, or none is given', async () => {
    const { callback, pending, query } = await toCallback('/x');
    // The code used once already: the stub refuses it.
    await fetch(`${stub.base}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: stub.clientId,
        client_secret: stub.clientSecret,
        grant_type: 'authorization_code',
        code: query.get('code') ?? '',
        redirect_uri: CALLBACK,
      }),
    });
    const refused = await service(callback, pending);
    expect(refused.headers.get('location')).toBe('/x?orcid=failed&reason=exchange');
    expect(cookieOf(refused, SESSION)).toBeUndefined();

    const again = await toCallback('/y');
    const noCode = await service(
      `/content/orcid/callback?state=${again.query.get('state') ?? ''}`,
      again.pending
    );
    expect(noCode.headers.get('location')).toBe('/y?orcid=failed&reason=exchange');
  });

  it("never passes on ORCID's error_description", async () => {
    const { pending, query } = await toCallback('/x');
    const response = await service(
      `/content/orcid/callback?error=server_error&error_description=placeholder-words&state=${query.get('state') ?? ''}`,
      pending
    );
    expect(response.headers.get('location')).toBe('/x?orcid=failed&reason=exchange');
  });
});

describe('the state (C2)', () => {
  /** The callback's answer exchanged nothing and created no session. */
  async function refused(path: string, cookie: string) {
    const tokens = stub.tallies.token;
    const sessions = held.store?.size.sessions ?? 0;
    const response = await service(path, cookie);
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/?orcid=failed&reason=state');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(cookieOf(response, SESSION)).toBeUndefined();
    expect(stub.tallies.token).toBe(tokens);
    expect(held.store?.size.sessions).toBe(sessions);
  }

  it('refuses a callback without one', async () => {
    const { callback, pending } = await toCallback();
    await refused(callback.replace(/([?&])state=[^&]*/, '$1'), pending);
  });

  it('refuses an unknown one', async () => {
    const { callback, pending } = await toCallback();
    await refused(callback.replace(/state=[^&]*/, `state=${'A'.repeat(43)}`), pending);
  });

  it('refuses one without the browser that started it', async () => {
    const { callback } = await toCallback();
    await refused(callback, '');
    const other = await toCallback();
    const mine = await toCallback();
    await refused(mine.callback, other.pending);
  });

  it('refuses one used already', async () => {
    const { callback, pending } = await toCallback();
    expect((await service(callback, pending)).headers.get('location')).toMatch(/signed-in$/);
    await refused(callback, pending);
  });

  it('refuses one older than ten minutes', async () => {
    const { callback, pending } = await toCallback();
    held.offset = 10 * 60 * 1000;
    await refused(callback, pending);
  });

  it('refuses a decline without the state: never `declined` before the check', async () => {
    const { pending } = await toCallback();
    await refused('/content/orcid/callback?error=access_denied', pending);
    await refused(`/content/orcid/callback?error=access_denied&state=${'A'.repeat(43)}`, pending);
  });

  it('refuses a repeated one', async () => {
    const { callback, pending, query } = await toCallback();
    await refused(`${callback}&state=${query.get('state') ?? ''}`, pending);
  });
});

describe('the return (C5)', () => {
  it('sets orcid in a query, replacing an old one and its reason, before the fragment', async () => {
    const { response } = await signIn('/x?a=1&orcid=old&reason=old&b=2#claim');
    expect(response.headers.get('location')).toBe('/x?a=1&b=2&orcid=signed-in#claim');
  });

  it('returns home when the sign-in was given another site', async () => {
    const { response } = await signIn('//evil.example/x');
    expect(response.headers.get('location')).toBe('/?orcid=signed-in');
  });

  for (const [returnTo, outcome, expected] of [
    ['/', { orcid: 'signed-in' }, '/?orcid=signed-in'],
    ['/x#a?orcid=old', { orcid: 'declined' }, '/x?orcid=declined#a?orcid=old'],
    ['/x?orcid=a&orcid=b', { orcid: 'failed', reason: 'scope' }, '/x?orcid=failed&reason=scope'],
    ['/x?q=a%26orcid%3Dold', { orcid: 'signed-in' }, '/x?q=a%26orcid%3Dold&orcid=signed-in'],
  ] as const)
    it(`${returnTo} becomes ${expected}`, () => {
      expect(returnWith(returnTo, SITE, outcome)).toBe(expected);
    });
});

describe('the token and the code (C4)', () => {
  it('sign in twice, so the scan below has codes and tokens to look for', async () => {
    const first = await signIn('/content/detail/R-HSA-1');
    await signIn('/x?y=1', first.session);
    expect(codes.length).toBeGreaterThanOrEqual(2);
    expect(held.tokens.length).toBeGreaterThanOrEqual(2);
  });
});

// Every answer in the suite: the approved, declined, refused and failed ones.
afterAll(() => {
  const secrets = [...codes, ...held.tokens, stub.clientSecret];
  expect(answers.length).toBeGreaterThan(20);
  for (const answer of answers)
    for (const secret of secrets) {
      expect(answer.location).not.toContain(secret);
      expect(answer.body).not.toContain(secret);
      for (const cookie of answer.cookies) expect(cookie).not.toContain(secret);
    }
});

describe('with the feature off', () => {
  it('is 404 orcid.disabled', async () => {
    const saved = process.env['ORCID_CLIENT_ID'];
    delete process.env['ORCID_CLIENT_ID'];
    try {
      const off = app().listen(0, '127.0.0.1');
      await new Promise<void>((resolve) => off.once('listening', () => resolve()));
      const port = String((off.address() as AddressInfo).port);
      const response = await fetch(
        `http://127.0.0.1:${port}/content/orcid/callback?code=x&state=y`,
        {
          redirect: 'manual',
        }
      );
      expect(response.status).toBe(404);
      expect(((await response.json()) as { code: string }).code).toBe('orcid.disabled');
      off.closeAllConnections();
      await new Promise((resolve) => off.close(resolve));
    } finally {
      process.env['ORCID_CLIENT_ID'] = saved;
    }
  });
});
