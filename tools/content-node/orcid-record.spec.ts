/**
 * GET /orcid/works (spec 031 T019, endpoints.md §8, C21): the works Reactome
 * added to the signed-in record, narrowed to OrcidWork, signed in through
 * the stub ORCID. The record's works are put there by a real claim through
 * the service, beside works another source added.
 */
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { OrcidJob, OrcidWork } from '../../projects/contract/orcid.ts';
import type * as Graph from './graph.ts';
import { startStubOrcid } from '../orcid-stub/stub.ts';
import { PLACEHOLDERS, PLACEHOLDER_RESEARCHER } from '../orcid-stub/placeholders.ts';

/** A Person whose authored pathways a test sets, read as the claim reads them. */
const graph = vi.hoisted(() => ({
  person: undefined as { orcidId: string; authoredPathways: unknown[] } | undefined,
}));
vi.mock('./graph.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Graph>()),
  read: async (cypher: string) => {
    if (cypher.includes('RETURN n.orcidId AS orcid'))
      return graph.person ? [{ orcid: graph.person.orcidId }] : [];
    if (cypher.includes('-[:authored]->(event:Pathway)')) return graph.person?.authoredPathways;
    return [];
  },
  configured: () => true,
  close: async () => {},
}));

const { app } = await import('./server.ts');

const SITE = 'https://site.example';
const CALLBACK = `${SITE}/content/orcid/callback`;
const SESSION = '__Host-reactome_orcid';
const PENDING = '__Host-reactome_orcid_pending';
const PERSON = 9600000;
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
afterEach(async () => {
  for (const name of Object.keys(SETTINGS)) delete process.env[name];
  graph.person = undefined;
  stub.approveAs();
  stub.fail({ times: 0 });
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server?.close(resolve));
    server = undefined;
  }
});
afterAll(() => stub.close());

const cookieOf = (response: Response, name: string) =>
  response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0] ?? '')
    .find((pair) => pair.startsWith(`${name}=`));

/** A whole sign-in through the stub, in a browser holding `session` (or none). */
async function signIn(account = PLACEHOLDER_RESEARCHER, session = ''): Promise<string> {
  stub.approveAs(account);
  const start = await fetch(`${base}/orcid/sign-in`, {
    redirect: 'manual',
    headers: session ? { Cookie: session } : {},
  });
  const pending = cookieOf(start, PENDING) ?? '';
  const authorize = await fetch(start.headers.get('location') ?? '', { redirect: 'manual' });
  const back = new URL(authorize.headers.get('location') ?? '');
  const done = await fetch(`${base}${back.pathname}${back.search}`, {
    redirect: 'manual',
    headers: { Cookie: [pending, session].filter(Boolean).join('; ') },
  });
  const cookie = cookieOf(done, SESSION);
  if (!cookie) throw new Error('no session');
  return cookie;
}

const works = (cookie = '', path = '/orcid/works') =>
  fetch(`${base}${path}`, { headers: cookie ? { Cookie: cookie } : {} });
const code = async (response: Response) => ((await response.json()) as { code: string }).code;
const signedIn = async (cookie: string) =>
  (
    (await (await fetch(`${base}/orcid/status`, { headers: { Cookie: cookie } })).json()) as {
      signedIn: boolean;
    }
  ).signedIn;

/** Claims `stIds` as the Person of `account`, through the service, to the end. */
async function claim(cookie: string, account: { orcid: string }, stIds: string[]) {
  graph.person = {
    orcidId: account.orcid,
    authoredPathways: stIds.map((stId, i) => ({
      dbId: PERSON + 100 + i,
      stId,
      displayName: `Placeholder pathway ${stId}`,
      schemaClass: 'Pathway',
      dateTime: '2019-06-06 10:20:30',
      authorDbId: PERSON,
      labels: ['Pathway', 'Event', 'DatabaseObject'],
    })),
  };
  const started = await fetch(`${base}/orcid/claim`, {
    method: 'POST',
    headers: { Origin: SITE, 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ person: PERSON, lists: ['authored-pathways'] }),
  });
  expect(started.status).toBe(202);
  for (let i = 0; i < 500; i++) {
    const job = (await (
      await fetch(`${base}/orcid/job`, { headers: { Cookie: cookie } })
    ).json()) as OrcidJob;
    if (job.state !== 'running') return expect(job.state).toBe('finished');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('the claim did not end');
}

describe('GET /orcid/works', () => {
  it("answers the record's Reactome works only, as OrcidWork, sorted by stable id (C21)", async () => {
    await serve();
    const account = PLACEHOLDERS[1] ?? PLACEHOLDER_RESEARCHER;
    const cookie = await signIn(account);
    // Another source's works, one of them under a stable id Reactome also adds.
    stub.holdOthers(account.orcid, 'R-HSA-9600002');
    stub.holdOthers(account.orcid, 'R-HSA-9600009');
    await claim(cookie, account, ['R-HSA-9600003', 'R-HSA-9600001', 'R-HSA-9600002']);

    const response = await works(cookie);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const answer = (await response.json()) as OrcidWork[];
    const held = stub.record(account.orcid).filter((one) => one.clientId === stub.clientId);
    expect(held).toHaveLength(3);
    expect(answer.map((one) => one.stId)).toEqual([
      'R-HSA-9600001',
      'R-HSA-9600002',
      'R-HSA-9600003',
    ]);
    for (const work of answer) {
      expect(Object.keys(work).sort()).toEqual(
        ['createdDate', 'lastModifiedDate', 'putCode', 'stId', 'title', 'type', 'url'].sort()
      );
      const mine = held.find((one) => one.stId === work.stId);
      expect(work).toMatchObject({
        putCode: mine?.putCode,
        title: `Placeholder pathway ${work.stId}`,
        type: 'data-set',
        url: `${SITE}/content/detail/${work.stId}`,
      });
      expect(new Date(work.createdDate).toISOString()).toBe(work.createdDate);
      expect(new Date(work.lastModifiedDate).toISOString()).toBe(work.lastModifiedDate);
    }
    // Answered with a trailing slash too, as the service's other routes are.
    expect(await (await works(cookie, '/orcid/works/')).json()).toEqual(answer);
  });

  it("answers only the session's own record, and an empty list for one with none", async () => {
    await serve();
    const other = PLACEHOLDERS[2] ?? PLACEHOLDER_RESEARCHER;
    const theirs = await signIn(other);
    await claim(theirs, other, ['R-HSA-9600011']);
    const curator = PLACEHOLDERS[3] ?? PLACEHOLDER_RESEARCHER;
    const mine = await signIn(curator);
    stub.holdOthers(curator.orcid, 'R-HSA-9600012');
    const response = await works(mine);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
  });

  it('is 401 orcid.signed-out without a session, or with one the store does not know', async () => {
    await serve();
    const lists = stub.tallies.list;
    for (const cookie of ['', `${SESSION}=${'A'.repeat(43)}`]) {
      const response = await works(cookie);
      expect(response.status).toBe(401);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await code(response)).toBe('orcid.signed-out');
    }
    expect(stub.tallies.list).toBe(lists);
  });

  it("ends the session at ORCID's 401, revoking its token", async () => {
    await serve();
    const cookie = await signIn();
    const revokes = stub.tallies.revoke;
    stub.fail({ status: 401 });
    const response = await works(cookie);
    expect(response.status).toBe(401);
    expect(await code(response)).toBe('orcid.signed-out');
    expect(await signedIn(cookie)).toBe(false);
    await vi.waitFor(() => expect(stub.tallies.revoke).toBe(revokes + 1));
  });

  it("leaves a newer sign-in alone when ORCID's 401 comes for the session it replaced", async () => {
    await serve();
    const first = await signIn();
    // ORCID's 401 is held until well after the second sign-in; if it came
    // first, the test would prove nothing, so that fails here instead.
    stub.fail({ status: 401, delayMs: 1000 });
    let answered = false;
    const pending = works(first).then((response) => {
      answered = true;
      return response;
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const second = await signIn(PLACEHOLDER_RESEARCHER, first);
    expect(answered).toBe(false);
    expect((await pending).status).toBe(401);
    expect(await signedIn(second)).toBe(true);
  });

  it('is 502 orcid.unavailable when ORCID fails, and 504 orcid.too-long when it is slow', async () => {
    await serve({ ORCID_TIMEOUT_MS: '200' });
    const cookie = await signIn();
    stub.fail({ status: 500 });
    const failed = await works(cookie);
    expect(failed.status).toBe(502);
    expect(await code(failed)).toBe('orcid.unavailable');
    stub.fail({ delayMs: 600 });
    const slow = await works(cookie);
    expect(slow.status).toBe(504);
    expect(await code(slow)).toBe('orcid.too-long');
    // Neither ends the session.
    expect(await signedIn(cookie)).toBe(true);
  });

  it('is 404 orcid.disabled with the feature off', async () => {
    await serve('off');
    const response = await works();
    expect(response.status).toBe(404);
    expect(await code(response)).toBe('orcid.disabled');
  });
});
