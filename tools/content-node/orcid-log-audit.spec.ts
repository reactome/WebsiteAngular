/**
 * The log audit (spec 031 T016, C18): every ORCID path the service has, run
 * against the stub ORCID with everything the service writes to its log
 * captured, and the capture scanned for the actual strings that must never
 * be in it: the stub's client secret, every code, token and refresh token it
 * issued, every `state` and PKCE challenge the sign-ins carried, every
 * session and pending cookie the service set, and the accounts' iDs and
 * names. The strings themselves, not words like "token": a line that says
 * "the exchange failed" is what the log is for.
 *
 * One suite that drives every path the service logs on, rather than a
 * capture across the other ORCID suites: their own console spies and
 * restoreAllMocks would undo a shared one. Where a failure is thrown
 * inside (ending a session), the error carries the secrets, so a log line
 * that printed the error would carry them too. The claim log's path is in
 * a folder that does not exist, so every claim's write fails and is logged
 * (T017). Not reached: the job's own `finish` failing, and its catch after
 * a batch, which nothing can make throw: the claim log's writer never does.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { format } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrcidJob } from '../../projects/contract/orcid.ts';
import type * as Graph from './graph.ts';
import type * as Sessions from './sessions.ts';
import { startStubOrcid } from '../orcid-stub/stub.ts';
import { PLACEHOLDERS, PLACEHOLDER_RESEARCHER } from '../orcid-stub/placeholders.ts';
import fixture from './fixtures/orcid-persons.json' with { type: 'json' };

const RESEARCHER = 9000001;

/** The router's session store's clock, moved to expire a session. */
const held = vi.hoisted(() => ({ offset: 0, endThrows: false }));
vi.mock('./sessions.ts', async (importOriginal) => {
  const original = await importOriginal<typeof Sessions>();
  return {
    ...original,
    createSessionStore: (options: Sessions.StoreOptions) =>
      original.createSessionStore({
        ...options,
        now: () => Date.now() + held.offset,
        // When set, ending a session fails with its secrets in the error:
        // a log line that carried the error would carry them.
        onEnd: (session, reason) => {
          if (held.endThrows) throw new Error(`${session.id} ${session.token} ${session.orcid}`);
          options.onEnd(session, reason);
        },
      }),
  };
});

/** The graph: the fixture's Persons and lists, or down. */
const graph = vi.hoisted(() => ({ down: false }));
vi.mock('./graph.ts', async (importOriginal) => {
  const persons = (await import('./fixtures/orcid-persons.json', { with: { type: 'json' } }))
    .default.persons as unknown as Record<string, unknown>[];
  return {
    ...(await importOriginal<typeof Graph>()),
    read: async (cypher: string, params: { id?: string }) => {
      if (graph.down) throw new Error('placeholder: the graph is down');
      const person = persons.find((one) => one['dbId'] === Number(params.id));
      if (cypher.includes('RETURN n.orcidId AS orcid'))
        return person ? [{ orcid: person['orcidId'] ?? null }] : [];
      const list = /-\[:(authored|reviewed)\]->\(event:(Pathway|ReactionLikeEvent)\)/.exec(cypher);
      if (!list || !person) return [];
      const key = `${list[1] ?? ''}${list[2] === 'Pathway' ? 'Pathways' : 'Reactions'}`;
      return (person[key] as unknown[] | undefined) ?? [];
    },
    configured: () => true,
    close: async () => {},
  };
});

const { app } = await import('./server.ts');

const SITE = 'https://site.example';
const CALLBACK = `${SITE}/content/orcid/callback`;
const SESSION = '__Host-reactome_orcid';
const PENDING = '__Host-reactome_orcid_pending';
const stub = await startStubOrcid({ redirectUris: [CALLBACK], workOrigin: SITE });
/** A folder that exists, and the claim log in one inside it that does not. */
const folder = mkdtempSync(join(tmpdir(), 'orcid-log-audit-'));
const SETTINGS: Record<string, string> = {
  ORCID_CLIENT_ID: stub.clientId,
  ORCID_CLIENT_SECRET: stub.clientSecret,
  ORCID_AUTH_BASE: stub.base,
  ORCID_API_BASE: stub.base,
  ORCID_REDIRECT_URI: CALLBACK,
  SITE_ORIGIN: SITE,
  WORK_SITE_ORIGIN: SITE,
  ORCID_CLAIM_LOG: join(folder, 'missing', 'orcid-claims.jsonl'),
  ORCID_STUB: '1',
  ORCID_TIMEOUT_MS: '2000',
};
const ALL = ['authored-pathways', 'reviewed-pathways', 'authored-reactions', 'reviewed-reactions'];

/** Everything the service wrote to its log in the suite, a line per call. */
const log: string[] = [];
/** The secrets the service saw in the suite, beyond what the stub issued. */
const seen = new Set<string>();

beforeAll(() => {
  for (const method of ['log', 'error', 'warn', 'info', 'debug'] as const)
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      log.push(format(...args));
    });
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream);
    vi.spyOn(stream, 'write').mockImplementation(((chunk: unknown, ...rest: never[]) => {
      log.push(String(chunk));
      return write(chunk as string, ...rest);
    }) as typeof stream.write);
  }
});

let server: ReturnType<ReturnType<typeof app>['listen']> | undefined;
let base = '';

async function serve() {
  Object.assign(process.env, SETTINGS);
  const listening = app().listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => listening.once('listening', () => resolve()));
  server = listening;
  base = `http://127.0.0.1:${String((listening.address() as AddressInfo).port)}`;
}

beforeEach(async () => {
  held.offset = 0;
  held.endThrows = false;
  graph.down = false;
  stub.approveAs();
  stub.grant('/activities/update');
  stub.fail({ times: 0 });
  await serve();
});
afterEach(async () => {
  for (const name of [...Object.keys(SETTINGS), 'ORCID_TEST_PERSON']) delete process.env[name];
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server?.close(resolve));
    server = undefined;
  }
});
afterAll(() => {
  vi.restoreAllMocks();
  stub.close();
  rmSync(folder, { recursive: true, force: true });
});

/** A request to the service, every cookie it sets kept as a secret. */
async function service(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(path.startsWith('http') ? path : `${base}${path}`, {
    redirect: 'manual',
    ...init,
  });
  for (const line of response.headers.getSetCookie()) {
    const value = (line.split(';')[0] ?? '').split('=').slice(1).join('=');
    if (value) seen.add(value);
  }
  return response;
}
const cookieOf = (response: Response, name: string) =>
  response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0] ?? '')
    .find((pair) => pair.startsWith(`${name}=`) && pair.length > name.length + 1);

/**
 * A sign-in up to ORCID's answer: the pending cookie, and the callback's
 * address as ORCID sent the browser back. Its `state` and challenge are kept.
 */
async function toCallback(
  account: typeof PLACEHOLDER_RESEARCHER | 'decline' = PLACEHOLDER_RESEARCHER,
  session = ''
) {
  if (account === 'decline') stub.decline();
  else stub.approveAs(account);
  const start = await service('/orcid/sign-in', { headers: session ? { Cookie: session } : {} });
  const authorize = new URL(start.headers.get('location') ?? '');
  for (const name of ['state', 'code_challenge']) {
    const value = authorize.searchParams.get(name);
    if (value) seen.add(value);
  }
  const answer = await fetch(authorize, { redirect: 'manual' });
  const back = new URL(answer.headers.get('location') ?? '');
  return { pending: cookieOf(start, PENDING) ?? '', back };
}
async function signIn(account = PLACEHOLDER_RESEARCHER, session = ''): Promise<string> {
  const { pending, back } = await toCallback(account, session);
  const done = await service(`${back.pathname}${back.search}`, {
    headers: { Cookie: [pending, session].filter(Boolean).join('; ') },
  });
  const cookie = cookieOf(done, SESSION);
  if (!cookie) throw new Error('no session');
  return cookie;
}
const post = (path: string, cookie: string, body?: unknown) =>
  service(path, {
    method: 'POST',
    headers: {
      Origin: SITE,
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
async function ended(cookie: string): Promise<OrcidJob> {
  for (let i = 0; i < 500; i++) {
    const response = await service('/orcid/job', { headers: { Cookie: cookie } });
    if (response.status === 200) {
      const body = (await response.json()) as OrcidJob;
      if (body.state !== 'running') return body;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('the job did not end');
}
/** Waits for the stub to have answered `count` revocations. */
async function revoked(count: number) {
  for (let i = 0; i < 200 && stub.tallies.revoke < count; i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  expect(stub.tallies.revoke).toBeGreaterThanOrEqual(count);
}

describe('every ORCID path, its log captured (C18)', () => {
  it("claims the fixture's researcher, who is the stub's account", () => {
    const researcher = (fixture.persons as { dbId: number; orcidId?: string }[]).find(
      (one) => one.dbId === RESEARCHER
    );
    expect(researcher?.orcidId).toBe(PLACEHOLDER_RESEARCHER.orcid);
  });

  it('signs in, reads the status and the works, and disconnects', async () => {
    const cookie = await signIn();
    expect((await service('/orcid/status', { headers: { Cookie: cookie } })).status).toBe(200);
    expect((await service('/orcid/works', { headers: { Cookie: cookie } })).status).toBe(200);
    const revokes = stub.tallies.revoke;
    expect((await post('/orcid/disconnect', cookie)).status).toBe(204);
    await revoked(revokes + 1);
  });

  it('a declined sign-in, a wrong state, a reused code and a short scope', async () => {
    const declined = await toCallback('decline');
    const back = await service(`${declined.back.pathname}${declined.back.search}`, {
      headers: { Cookie: declined.pending },
    });
    expect(back.headers.get('location')).toContain('orcid=declined');

    const first = await toCallback();
    const wrong = new URL(first.back);
    wrong.searchParams.set('state', 'placeholder-state');
    expect(
      (
        await service(`${wrong.pathname}${wrong.search}`, { headers: { Cookie: first.pending } })
      ).headers.get('location')
    ).toContain('reason=state');

    // The first code, used once here and then again under a second sign-in's state.
    await service(`${first.back.pathname}${first.back.search}`, {
      headers: { Cookie: first.pending },
    });
    const second = await toCallback();
    const reused = new URL(second.back);
    reused.searchParams.set('code', first.back.searchParams.get('code') ?? '');
    expect(
      (
        await service(`${reused.pathname}${reused.search}`, { headers: { Cookie: second.pending } })
      ).headers.get('location')
    ).toContain('reason=exchange');

    stub.grant('/read-limited');
    const short = await toCallback();
    expect(
      (
        await service(`${short.back.pathname}${short.back.search}`, {
          headers: { Cookie: short.pending },
        })
      ).headers.get('location')
    ).toContain('reason=scope');
  });

  it('a second sign-in in the same browser, and a session that expires', async () => {
    const cookie = await signIn();
    const again = await signIn(PLACEHOLDERS[1] ?? PLACEHOLDER_RESEARCHER, cookie);
    held.offset = 24 * 60 * 60 * 1000;
    const revokes = stub.tallies.revoke;
    const status = await service('/orcid/status', { headers: { Cookie: again } });
    expect(((await status.json()) as { signedIn: boolean }).signedIn).toBe(false);
    await revoked(revokes + 1);
  });

  it('a claim that finishes, one ORCID signs out of, one ORCID fails, and the graph down', async () => {
    let cookie = await signIn();
    expect((await post('/orcid/claim', cookie, { person: RESEARCHER, lists: ALL })).status).toBe(
      202
    );
    expect((await ended(cookie)).state).toBe('finished');

    stub.fail({ status: 401 });
    expect((await post('/orcid/claim', cookie, { person: RESEARCHER, lists: ALL })).status).toBe(
      202
    );
    expect((await ended(cookie)).stoppedBecause).toBe('orcid.signed-out');

    cookie = await signIn();
    stub.fail({ status: 500, times: 10 });
    expect((await post('/orcid/claim', cookie, { person: RESEARCHER, lists: ALL })).status).toBe(
      202
    );
    expect((await ended(cookie)).stoppedBecause).toBe('orcid.unavailable');
    stub.fail({ times: 0 });

    graph.down = true;
    const failed = await post('/orcid/claim', cookie, { person: RESEARCHER, lists: ALL });
    expect(failed.status).toBe(500);
  });

  it('requests the router refuses: another origin, a bad body, no session', async () => {
    const cookie = await signIn();
    const other = await service('/orcid/claim', {
      method: 'POST',
      headers: { Origin: 'https://elsewhere.example', Cookie: cookie },
    });
    expect(other.status).toBe(403);
    const bad = await service('/orcid/claim', {
      method: 'POST',
      headers: { Origin: SITE, Cookie: cookie, 'Content-Type': 'application/json' },
      body: '{"person":',
    });
    expect(bad.status).toBe(400);
    expect((await post('/orcid/claim', '', { person: RESEARCHER, lists: ALL })).status).toBe(401);
    expect((await service('/orcid/nothing')).status).toBe(404);
  });

  it('revocations ORCID refuses or never receives', async () => {
    const refused = await signIn();
    process.env['ORCID_CLIENT_SECRET'] = 'placeholder-wrong-secret';
    expect((await post('/orcid/disconnect', refused)).status).toBe(204);
    process.env['ORCID_CLIENT_SECRET'] = stub.clientSecret;

    const unsent = await signIn();
    process.env['ORCID_AUTH_BASE'] = 'http://127.0.0.1:9';
    expect((await post('/orcid/disconnect', unsent)).status).toBe(204);
    await vi.waitFor(() => expect(log.join('\n')).toMatch(/\[ORCID\] revoke: /), {
      timeout: 3000,
    });
  });

  it('failures thrown inside: the exchange, a claim, ending a session, a body too large', async () => {
    // The client refuses to run without its secret: the exchange throws.
    const thrown = await toCallback();
    delete process.env['ORCID_CLIENT_SECRET'];
    const exchange = await service(`${thrown.back.pathname}${thrown.back.search}`, {
      headers: { Cookie: thrown.pending },
    });
    expect(exchange.headers.get('location')).toContain('reason=exchange');
    process.env['ORCID_CLIENT_SECRET'] = stub.clientSecret;

    // And a claim's run rejects.
    const cookie = await signIn();
    delete process.env['ORCID_CLIENT_SECRET'];
    expect((await post('/orcid/claim', cookie, { person: RESEARCHER, lists: ALL })).status).toBe(
      202
    );
    expect((await ended(cookie)).stoppedBecause).toBe('orcid.unavailable');
    process.env['ORCID_CLIENT_SECRET'] = stub.clientSecret;

    held.endThrows = true;
    expect((await post('/orcid/disconnect', cookie)).status).toBe(204);
    held.endThrows = false;

    const large = await service('/orcid/claim', {
      method: 'POST',
      headers: { Origin: SITE, Cookie: await signIn(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ person: RESEARCHER, lists: ALL, padding: 'x'.repeat(4096) }),
    });
    expect(large.status).toBe(413);
  });

  it('the log holds none of the secrets, and holds the lines the paths write', () => {
    const issued = stub.issued();
    const secrets = new Map<string, string>([
      [stub.clientSecret, 'the client secret'],
      ...issued.codes.map((one): [string, string] => [one, 'a code']),
      ...issued.tokens.map((one): [string, string] => [one, 'a token']),
      ...issued.refreshTokens.map((one): [string, string] => [one, 'a refresh token']),
      ...issued.verifiers.map((one): [string, string] => [one, 'a PKCE verifier']),
      ...[...seen].map((one): [string, string] => [one, 'a state, challenge or cookie']),
      ...PLACEHOLDERS.flatMap((account): [string, string][] => [
        [account.orcid, 'an iD'],
        [account.name, 'a name'],
      ]),
    ]);
    // The scan is only as good as what it looked for and where.
    expect(issued.codes.length).toBeGreaterThanOrEqual(8);
    expect(issued.tokens.length).toBeGreaterThanOrEqual(7);
    expect(issued.refreshTokens.length).toBe(issued.tokens.length);
    expect(issued.verifiers.length).toBeGreaterThanOrEqual(issued.tokens.length);
    const joined = log.join('\n');
    for (const line of [
      '[ORCID] revoke answered 401',
      '[ORCID] revoke: ',
      '[ORCID] POST /orcid/claim failed',
      '/orcid/callback: the exchange failed',
      '[ORCID] a claim failed',
      '[ORCID] ending a session (disconnect) failed',
      '[ORCID] claim log not written: ENOENT',
    ])
      expect(joined).toContain(line);

    const found = [...secrets].filter(([secret]) => joined.includes(secret));
    expect(found.map(([, what]) => what)).toEqual([]);
  });
});
