/**
 * The ORCID status and disconnect, and revocation when a session expires
 * (spec 031 T013), signed in through the stub ORCID. C14, C15, C44.
 */
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Sessions from './sessions.ts';
import { startStubOrcid } from '../orcid-stub/stub.ts';
import { PLACEHOLDERS, PLACEHOLDER_RESEARCHER } from '../orcid-stub/placeholders.ts';

/** The router's store, and a clock the test can move. */
const held = vi.hoisted(() => ({
  store: undefined as ReturnType<typeof Sessions.createSessionStore> | undefined,
  offset: 0,
}));
vi.mock('./sessions.ts', async (importOriginal) => {
  const original = await importOriginal<typeof Sessions>();
  return {
    ...original,
    createSessionStore: (options: Sessions.StoreOptions) =>
      (held.store = original.createSessionStore({
        ...options,
        now: () => Date.now() + held.offset,
      })),
  };
});

const { app } = await import('./server.ts');

const SITE = 'https://site.example';
const CALLBACK = `${SITE}/content/orcid/callback`;
const SESSION = '__Host-reactome_orcid';
const PENDING = '__Host-reactome_orcid_pending';
const MINUTE = 60 * 1000;
const stub = await startStubOrcid({ redirectUris: [CALLBACK], workOrigin: SITE });
const SETTINGS: Record<string, string> = {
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
};

let server: ReturnType<ReturnType<typeof app>['listen']> | undefined;
let base = '';

/** Serves app() under the settings, and any more (or, `off`, none at all). */
async function serve(more: Record<string, string> | 'off' = {}) {
  if (more !== 'off') Object.assign(process.env, SETTINGS, more);
  const listening = app().listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => listening.once('listening', () => resolve()));
  server = listening;
  base = `http://127.0.0.1:${String((listening.address() as AddressInfo).port)}`;
}

beforeEach(() => {
  held.offset = 0;
  stub.approveAs();
});
afterEach(async () => {
  for (const name of [...Object.keys(SETTINGS), 'ORCID_TEST_PERSON']) delete process.env[name];
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server?.close(resolve));
    server = undefined;
  }
});
afterAll(() => stub.close());

const request = (path: string, init: RequestInit = {}) =>
  fetch(`${base}${path}`, { redirect: 'manual', ...init });
const status = async (cookie = '') => {
  const response = await request('/orcid/status', { headers: cookie ? { Cookie: cookie } : {} });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return (await response.json()) as Record<string, unknown>;
};
const disconnect = (cookie = '', origin: string | undefined = SITE) =>
  request('/orcid/disconnect', {
    method: 'POST',
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(origin ? { Origin: origin } : {}) },
  });

/** A whole sign-in through the stub: the session cookie, its id and its token. */
async function signIn() {
  const start = await request('/orcid/sign-in');
  const pending = start.headers
    .getSetCookie()
    .map((line) => line.split(';')[0] ?? '')
    .find((pair) => pair.startsWith(`${PENDING}=`));
  const authorize = await fetch(start.headers.get('location') ?? '', { redirect: 'manual' });
  const back = new URL(authorize.headers.get('location') ?? '');
  const done = await request(back.pathname + back.search, { headers: { Cookie: pending ?? '' } });
  const cookie =
    done.headers
      .getSetCookie()
      .map((line) => line.split(';')[0] ?? '')
      .find((pair) => pair.startsWith(`${SESSION}=`)) ?? '';
  const id = cookie.split('=')[1] ?? '';
  const token = held.store?.peek(id)?.token ?? '';
  expect(id).not.toBe('');
  expect(stub.live(token)).toBe(true);
  return { cookie, id, token };
}

/** Waits until the stub has the token revoked, as the store's onEnd does without waiting. */
async function revoked(token: string) {
  for (let i = 0; i < 100 && stub.live(token); i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  return !stub.live(token);
}

describe('GET /orcid/status', () => {
  it('says the feature is off, and nothing else, without settings', async () => {
    await serve('off');
    expect(await status()).toEqual({ enabled: false, signedIn: false });
  });

  it('says signed out without a session, or with one the store does not know', async () => {
    await serve();
    expect(await status()).toEqual({ enabled: true, signedIn: false });
    expect(await status(`${SESSION}=${'A'.repeat(43)}`)).toEqual({
      enabled: true,
      signedIn: false,
    });
  });

  it("says who is signed in: the iD and ORCID's name, never the token", async () => {
    await serve();
    const { cookie, token } = await signIn();
    const body = await status(cookie);
    expect(body).toEqual({
      enabled: true,
      signedIn: true,
      orcid: PLACEHOLDER_RESEARCHER.orcid,
      name: PLACEHOLDER_RESEARCHER.name,
    });
    expect(JSON.stringify(body)).not.toContain(token);
  });

  it("reports ORCID's empty name as it is (C38)", async () => {
    await serve();
    stub.approveAs({ orcid: PLACEHOLDER_RESEARCHER.orcid, name: '' });
    const { cookie } = await signIn();
    expect(await status(cookie)).toMatchObject({ signedIn: true, name: '' });
  });

  it('carries testPerson to the mapped iD only (C44, FR-022)', async () => {
    await serve({ ORCID_TEST_PERSON: `${PLACEHOLDER_RESEARCHER.orcid}:9876543` });
    const mapped = await signIn();
    expect(await status(mapped.cookie)).toMatchObject({ signedIn: true, testPerson: 9876543 });

    const other = PLACEHOLDERS.find((one) => one.orcid !== PLACEHOLDER_RESEARCHER.orcid);
    if (!other) throw new Error('no second placeholder');
    stub.approveAs(other);
    const unmapped = await signIn();
    const body = await status(unmapped.cookie);
    expect(body).toMatchObject({ signedIn: true, orcid: other.orcid });
    expect(body).not.toHaveProperty('testPerson');
  });

  it('is a use of the session: asking keeps it from going idle', async () => {
    await serve();
    const { cookie } = await signIn();
    held.offset = 29 * MINUTE;
    expect(await status(cookie)).toMatchObject({ signedIn: true });
    held.offset = 58 * MINUTE;
    expect(await status(cookie)).toMatchObject({ signedIn: true });
  });

  it('ends an idle session when asked, revoking its token (FR-016)', async () => {
    await serve();
    const { cookie, token } = await signIn();
    held.offset = 30 * MINUTE;
    expect(await status(cookie)).toEqual({ enabled: true, signedIn: false });
    expect(await revoked(token)).toBe(true);
  });
});

describe('POST /orcid/disconnect (C15)', () => {
  it('ends the session, clears its cookie and revokes the token', async () => {
    await serve();
    const { cookie, id, token } = await signIn();
    const response = await disconnect(cookie);
    expect(response.status).toBe(204);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.getSetCookie()).toEqual([
      `${SESSION}=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0`,
    ]);
    expect(held.store?.peek(id)).toBeUndefined();
    expect(await revoked(token)).toBe(true);
    expect(await status(cookie)).toEqual({ enabled: true, signedIn: false });
  });

  it('is 204 without a session too', async () => {
    await serve();
    const revokes = stub.tallies.revoke;
    expect((await disconnect()).status).toBe(204);
    expect((await disconnect(`${SESSION}=${'A'.repeat(43)}`)).status).toBe(204);
    expect(stub.tallies.revoke).toBe(revokes);
  });

  it('is POST only: a GET ends nothing', async () => {
    await serve();
    const { cookie, id, token } = await signIn();
    const response = await request('/orcid/disconnect', { headers: { Cookie: cookie } });
    expect(response.status).toBe(404);
    expect(held.store?.peek(id)).toBeDefined();
    expect(stub.live(token)).toBe(true);
  });

  it('is refused from another origin before the session is looked at (C8)', async () => {
    await serve();
    const { cookie, id } = await signIn();
    const seen = held.store?.peek(id)?.lastSeenAt;
    held.offset = MINUTE;
    const response = await disconnect(cookie, 'https://evil.example');
    expect(response.status).toBe(403);
    expect(((await response.json()) as { code: string }).code).toBe('orcid.origin');
    // Never looked at: not even its last use noted.
    expect(held.store?.peek(id)?.lastSeenAt).toBe(seen);
  });

  it('is 409 orcid.job-running while its job runs, ending nothing (C14)', async () => {
    await serve();
    const { cookie, id, token } = await signIn();
    held.store?.setJobRunning(id, true);
    const response = await disconnect(cookie);
    expect(response.status).toBe(409);
    expect(((await response.json()) as { code: string }).code).toBe('orcid.job-running');
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(held.store?.peek(id)).toBeDefined();
    expect(stub.live(token)).toBe(true);
  });

  it('is 404 orcid.disabled with the feature off', async () => {
    await serve('off');
    const response = await disconnect();
    expect(response.status).toBe(404);
    expect(((await response.json()) as { code: string }).code).toBe('orcid.disabled');
  });
});

describe('a session that expires (C15, FR-016)', () => {
  it('is ended by the sweep, the browser gone, and its token revoked', async () => {
    await serve();
    const { id, token } = await signIn();
    held.offset = 30 * MINUTE;
    held.store?.sweep();
    expect(held.store?.peek(id)).toBeUndefined();
    expect(await revoked(token)).toBe(true);
  });

  it('ends at eight hours however recently used', async () => {
    await serve();
    const { cookie, token } = await signIn();
    for (let at = 25; at < 8 * 60; at += 25) {
      held.offset = at * MINUTE;
      expect(await status(cookie)).toMatchObject({ signedIn: true });
    }
    held.offset = 8 * 60 * MINUTE;
    expect(await status(cookie)).toMatchObject({ signedIn: false });
    expect(await revoked(token)).toBe(true);
  });

  it("revokes the token at expiry unless a running job holds it: the session's flag alone does not keep it (FR-016)", async () => {
    // A job holding the token keeps it until the job ends (orcid-claim.spec.ts);
    // a flag with no job holding the token is no reason to keep it.
    await serve();
    const { id, token } = await signIn();
    held.store?.setJobRunning(id, true);
    held.offset = 8 * 60 * MINUTE;
    held.store?.sweep();
    expect(held.store?.peek(id)).toBeUndefined();
    await vi.waitFor(() => expect(stub.live(token)).toBe(false));
  });
});
