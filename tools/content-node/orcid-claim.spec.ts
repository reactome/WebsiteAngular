/**
 * POST /orcid/claim and GET /orcid/job (spec 031 T015, second part): signed
 * in through the stub ORCID, the Persons and their lists the T007 fixture's,
 * served through a stand-in for the graph. C9, C10, C12, C13, C14, C44, C45.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrcidJob } from '../../projects/contract/orcid.ts';
import type { SimpleEvent } from '../../projects/contract/person.ts';
import type * as Graph from './graph.ts';
import { startStubOrcid } from '../orcid-stub/stub.ts';
import { PLACEHOLDERS, PLACEHOLDER_RESEARCHER } from '../orcid-stub/placeholders.ts';
import fixture from './fixtures/orcid-persons.json' with { type: 'json' };

interface FixturePerson {
  dbId: number;
  orcidId?: string;
  authoredPathways: SimpleEvent[];
  reviewedPathways: SimpleEvent[];
  authoredReactions: SimpleEvent[];
  reviewedReactions: SimpleEvent[];
}
const persons = fixture.persons as FixturePerson[];
const RESEARCHER = 9000001;
const OTHER = 9000002;
const THIRD = 9000003;
const WITHOUT_ORCID = 9000004;
/** A Person invented here, with 250 authored pathways: three requests. */
const MANY = 9000099;

/** What the graph was asked, and a Person whose lists a test sets. */
const graph = vi.hoisted(() => ({
  asked: [] as string[],
  extra: new Map<number, { orcidId?: string; authoredPathways?: unknown[] }>(),
  /** When set, the lists' reads wait for it: a claim held mid-read. */
  gate: undefined as Promise<void> | undefined,
  /** When set, every read fails, as the graph down would. */
  down: false,
}));
// The real module but its reads: the settings come through its envSetting.
vi.mock('./graph.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Graph>()),
  read: async (cypher: string, params: { id?: string }) => {
    graph.asked.push(cypher);
    if (graph.down) throw new Error('placeholder: the graph is down');
    const dbId = Number(params.id);
    const person =
      persons.find((one) => one.dbId === dbId) ??
      (graph.extra.has(dbId) ? { dbId, ...graph.extra.get(dbId) } : undefined);
    // Only a Person: the query must say so.
    if (cypher.includes('RETURN n.orcidId AS orcid'))
      return person && cypher.includes('n:Person') ? [{ orcid: person.orcidId ?? null }] : [];
    const list = /-\[:(authored|reviewed)\]->\(event:(Pathway|ReactionLikeEvent)\)/.exec(cypher);
    if (list && graph.gate) await graph.gate;
    if (list && person) {
      const key = `${list[1] ?? ''}${list[2] === 'Pathway' ? 'Pathways' : 'Reactions'}`;
      return ((person as Record<string, unknown>)[key] as unknown[] | undefined) ?? [];
    }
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
const stub = await startStubOrcid({ redirectUris: [CALLBACK], workOrigin: SITE });
/** The claim log, in a test folder (checks.md). */
const folder = mkdtempSync(join(tmpdir(), 'orcid-claim-log-'));
const CLAIM_LOG = join(folder, 'orcid-claims.jsonl');
const SETTINGS: Record<string, string> = {
  ORCID_CLIENT_ID: stub.clientId,
  ORCID_CLIENT_SECRET: stub.clientSecret,
  ORCID_AUTH_BASE: stub.base,
  ORCID_API_BASE: stub.base,
  ORCID_REDIRECT_URI: CALLBACK,
  SITE_ORIGIN: SITE,
  WORK_SITE_ORIGIN: SITE,
  ORCID_CLAIM_LOG: CLAIM_LOG,
  ORCID_STUB: '1',
  ORCID_TIMEOUT_MS: '2000',
};

let server: ReturnType<ReturnType<typeof app>['listen']> | undefined;
let base = '';

async function serve(more: Record<string, string> = {}) {
  Object.assign(process.env, SETTINGS, more);
  const listening = app().listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => listening.once('listening', () => resolve()));
  server = listening;
  base = `http://127.0.0.1:${String((listening.address() as AddressInfo).port)}`;
}

beforeEach(async () => {
  graph.asked = [];
  graph.extra.clear();
  graph.gate = undefined;
  graph.down = false;
  rmSync(CLAIM_LOG, { force: true });
  stub.approveAs();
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
  stub.close();
  rmSync(folder, { recursive: true, force: true });
});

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

const claim = (cookie: string, body: unknown, raw?: string) =>
  fetch(`${base}/orcid/claim`, {
    method: 'POST',
    headers: {
      Origin: SITE,
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: raw ?? JSON.stringify(body),
  });
const job = (cookie: string) =>
  fetch(`${base}/orcid/job`, { headers: cookie ? { Cookie: cookie } : {} });
const code = async (response: Response) => ((await response.json()) as { code: string }).code;
const ALL = ['authored-pathways', 'reviewed-pathways', 'authored-reactions', 'reviewed-reactions'];

/** The job once it has ended, read as the page reads it. */
async function ended(cookie: string): Promise<OrcidJob> {
  for (let i = 0; i < 500; i++) {
    const response = await job(cookie);
    if (response.status === 200) {
      const body = (await response.json()) as OrcidJob;
      if (body.state !== 'running') return body;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('the job did not end');
}

/** The researcher's works: each event of the four lists once. */
function researcherStIds(): string[] {
  const person = persons.find((one) => one.dbId === RESEARCHER);
  if (!person) throw new Error('no researcher');
  return [
    ...new Set(
      [
        person.authoredPathways,
        person.reviewedPathways,
        person.authoredReactions,
        person.reviewedReactions,
      ]
        .flat()
        .map((event) => event.stId)
    ),
  ];
}

describe('POST /orcid/claim', () => {
  it("claims the researcher's own works: 202, then the job counts what the stub added (C12)", async () => {
    const cookie = await signIn();
    const adds = stub.tallies.add;
    const response = await claim(cookie, { person: RESEARCHER, lists: ALL });
    expect(response.status).toBe(202);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const started = (await response.json()) as OrcidJob;
    const total = researcherStIds().length;
    expect(started).toMatchObject({ kind: 'claim', state: 'running', total });
    expect(await ended(cookie)).toMatchObject({
      state: 'finished',
      total,
      done: total,
      added: total,
      alreadyPresent: 0,
      failed: 0,
    });
    expect(stub.tallies.add - adds).toBe(1);
    expect(
      stub
        .record(PLACEHOLDER_RESEARCHER.orcid)
        .map((one) => one.stId)
        .sort()
    ).toEqual(expect.arrayContaining(researcherStIds()));
    // Again: every work already present, counted as such.
    expect((await claim(cookie, { person: RESEARCHER, lists: ALL })).status).toBe(202);
    expect(await ended(cookie)).toMatchObject({
      state: 'finished',
      added: 0,
      alreadyPresent: total,
      failed: 0,
    });
  });

  it('sends an event both authored and reviewed once, as both (C10)', async () => {
    const person = persons.find((one) => one.dbId === RESEARCHER);
    const authored = new Set(
      [...(person?.authoredPathways ?? []), ...(person?.authoredReactions ?? [])].map((e) => e.stId)
    );
    const both = [...(person?.reviewedPathways ?? []), ...(person?.reviewedReactions ?? [])]
      .map((e) => e.stId)
      .filter((stId) => authored.has(stId));
    expect(both.length).toBeGreaterThan(0);
    const cookie = await signIn();
    await claim(cookie, { person: RESEARCHER, lists: ALL });
    await ended(cookie);
    for (const stId of both) {
      const held = stub.record(PLACEHOLDER_RESEARCHER.orcid).filter((one) => one.stId === stId);
      expect(held).toHaveLength(1);
      expect(
        (held[0]?.work['contributors'] as { contributor: unknown[] }).contributor
      ).toHaveLength(2);
    }
  });

  it('makes three requests of 250 works (C10)', async () => {
    const events = Array.from({ length: 250 }, (_, i) => ({
      dbId: 9200000 + i,
      stId: `R-HSA-${String(9200000 + i)}`,
      displayName: `Placeholder pathway ${String(i)}`,
      schemaClass: 'Pathway',
      dateTime: '2019-06-06 10:20:30',
      authorDbId: MANY,
      labels: ['Pathway', 'Event', 'DatabaseObject'],
    }));
    graph.extra.set(MANY, { orcidId: PLACEHOLDER_RESEARCHER.orcid, authoredPathways: events });
    const cookie = await signIn();
    const adds = stub.tallies.add;
    expect((await claim(cookie, { person: MANY, lists: ['authored-pathways'] })).status).toBe(202);
    expect(await ended(cookie)).toMatchObject({ state: 'finished', total: 250, added: 250 });
    expect(stub.tallies.add - adds).toBe(3);
  });

  it("refuses another Person's works, and a Person without an iD, sending nothing (C9)", async () => {
    const cookie = await signIn();
    const adds = stub.tallies.add;
    const other = await claim(cookie, { person: OTHER, lists: ALL });
    expect(other.status).toBe(403);
    expect(await code(other)).toBe('orcid.person-mismatch');
    const none = await claim(cookie, { person: WITHOUT_ORCID, lists: ALL });
    expect(none.status).toBe(403);
    expect(await code(none)).toBe('orcid.person-without-orcid');
    const missing = await claim(cookie, { person: 12345, lists: ALL });
    expect(missing.status).toBe(404);
    expect(await code(missing)).toBe('orcid.person-not-found');
    expect(stub.tallies.add).toBe(adds);
    expect(graph.asked.some((cypher) => cypher.includes('-[:authored]->'))).toBe(false);
  });

  it("compares the Person's iD with the session's, ignoring case", async () => {
    const account = PLACEHOLDERS.find((one) => one.orcid.endsWith('X'));
    if (!account) throw new Error('no placeholder ending in X');
    graph.extra.set(MANY, { orcidId: account.orcid.toLowerCase(), authoredPathways: [] });
    const cookie = await signIn(account);
    expect((await claim(cookie, { person: MANY, lists: ['authored-pathways'] })).status).toBe(202);
  });

  it("honours ORCID_TEST_PERSON's mapping for that Person and that iD only (C44)", async () => {
    const plain = await signIn();
    expect(await code(await claim(plain, { person: THIRD, lists: ['authored-pathways'] }))).toBe(
      'orcid.person-mismatch'
    );
    await new Promise((resolve) => server?.close(resolve));
    await serve({ ORCID_TEST_PERSON: `${PLACEHOLDER_RESEARCHER.orcid}:${String(THIRD)}` });
    const mapped = await signIn();
    expect((await claim(mapped, { person: THIRD, lists: ['authored-pathways'] })).status).toBe(202);
    await ended(mapped);
    // Written to the session's record, never the Person's own iD.
    const third = persons.find((one) => one.dbId === THIRD);
    const thirdStIds = (third?.authoredPathways ?? []).map((event) => event.stId);
    expect(stub.record(PLACEHOLDER_RESEARCHER.orcid).map((one) => one.stId)).toEqual(
      expect.arrayContaining(thirdStIds)
    );
    expect(stub.record(third?.orcidId ?? '')).toEqual([]);
    // The mapping is the researcher's iD's alone: another iD claiming that Person is refused.
    const account = PLACEHOLDERS.find(
      (one) => one.orcid !== PLACEHOLDER_RESEARCHER.orcid && one.orcid !== third?.orcidId
    );
    if (!account) throw new Error('no other placeholder');
    const stranger = await signIn(account);
    expect(await code(await claim(stranger, { person: THIRD, lists: ['authored-pathways'] }))).toBe(
      'orcid.person-mismatch'
    );
    expect(await code(await claim(mapped, { person: OTHER, lists: ALL }))).toBe(
      'orcid.person-mismatch'
    );
  });

  describe('checks, in the contract’s order', () => {
    it('is 401 without a session, before the body is read', async () => {
      for (const raw of [
        JSON.stringify({ person: RESEARCHER, lists: ALL }),
        '{"person":',
        `{"x":"${'y'.repeat(2000)}"}`,
      ]) {
        const response = await claim('', undefined, raw);
        expect(response.status).toBe(401);
        expect(await code(response)).toBe('orcid.signed-out');
      }
    });

    it('is 413 over 1 KB and 400 for malformed JSON, signed in (C47)', async () => {
      const cookie = await signIn();
      const large = await claim(cookie, undefined, `{"x":"${'y'.repeat(2000)}"}`);
      expect(large.status).toBe(413);
      expect(await code(large)).toBe('orcid.too-large');
      const malformed = await claim(cookie, undefined, '{"person":');
      expect(malformed.status).toBe(400);
      expect(await code(malformed)).toBe('orcid.bad-request');
    });

    for (const [label, body] of [
      ['no lists', { person: RESEARCHER, lists: [] }],
      ['an unknown list', { person: RESEARCHER, lists: ['authored-everything'] }],
      ['a list twice', { person: RESEARCHER, lists: ['authored-pathways', 'authored-pathways'] }],
      ['a person as text', { person: String(RESEARCHER), lists: ALL }],
      ['a person not a whole number', { person: 1.5, lists: ALL }],
      ['an iD instead of a person', { orcid: PLACEHOLDER_RESEARCHER.orcid, lists: ALL }],
      ['another field', { person: RESEARCHER, lists: ALL, orcid: PLACEHOLDER_RESEARCHER.orcid }],
      ['an array', [RESEARCHER]],
    ] as const)
      it(`is 400 for ${label}`, async () => {
        const cookie = await signIn();
        const response = await claim(cookie, body);
        expect(response.status).toBe(400);
        expect(await code(response)).toBe('orcid.bad-request');
      });

    it('is 400 for a bad body even while a job runs: the body before the job', async () => {
      const cookie = await signIn();
      stub.fail({ delayMs: 300 });
      expect((await claim(cookie, { person: RESEARCHER, lists: ALL })).status).toBe(202);
      const bad = await claim(cookie, { person: RESEARCHER, lists: [] });
      expect(bad.status).toBe(400);
      await ended(cookie);
    });

    it('is 500 orcid.failed when the graph cannot be read (C47)', async () => {
      const cookie = await signIn();
      graph.down = true;
      const response = await claim(cookie, { person: RESEARCHER, lists: ALL });
      expect(response.status).toBe(500);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await code(response)).toBe('orcid.failed');
    });

    it('sends nothing when the session ends while the lists are read (FR-016)', async () => {
      const cookie = await signIn();
      let open = () => {};
      graph.gate = new Promise<void>((resolve) => (open = resolve));
      const adds = stub.tallies.add;
      const claiming = claim(cookie, { person: RESEARCHER, lists: ALL });
      // Held mid-read: disconnect in another tab.
      for (
        let i = 0;
        i < 100 && !graph.asked.some((cypher) => cypher.includes('-[:authored]->'));
        i++
      )
        await new Promise((resolve) => setTimeout(resolve, 10));
      const disconnect = await fetch(`${base}/orcid/disconnect`, {
        method: 'POST',
        headers: { Origin: SITE, Cookie: cookie },
      });
      expect(disconnect.status).toBe(204);
      open();
      const response = await claiming;
      expect(response.status).toBe(401);
      expect(await code(response)).toBe('orcid.signed-out');
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(stub.tallies.add).toBe(adds);
    });

    it('is 409 while a job runs, before the Person is looked up (C14)', async () => {
      const cookie = await signIn();
      stub.fail({ delayMs: 300 });
      expect((await claim(cookie, { person: RESEARCHER, lists: ALL })).status).toBe(202);
      graph.asked = [];
      const again = await claim(cookie, { person: OTHER, lists: ALL });
      expect(again.status).toBe(409);
      expect(await code(again)).toBe('orcid.job-running');
      expect(graph.asked).toEqual([]);
      const disconnect = await fetch(`${base}/orcid/disconnect`, {
        method: 'POST',
        headers: { Origin: SITE, Cookie: cookie },
      });
      expect(disconnect.status).toBe(409);
      await ended(cookie);
    });
  });
});

describe('GET /orcid/job', () => {
  it('is 401 with neither a session nor a job, and 404 orcid.no-job signed in without one', async () => {
    const none = await job('');
    expect(none.status).toBe(401);
    expect(await code(none)).toBe('orcid.signed-out');
    const cookie = await signIn();
    const nothing = await job(cookie);
    expect(nothing.status).toBe(404);
    expect(await code(nothing)).toBe('orcid.no-job');
  });

  it("still answers a job ORCID's 401 stopped, though its session ended (C13, C45)", async () => {
    const cookie = await signIn();
    stub.fail({ status: 401 });
    expect((await claim(cookie, { person: RESEARCHER, lists: ALL })).status).toBe(202);
    const stopped = await ended(cookie);
    expect(stopped).toMatchObject({
      state: 'stopped',
      stoppedBecause: 'orcid.signed-out',
      added: 0,
    });
    expect(stopped.message).toMatch(/^0 of \d+ works were added;/);
    const status = (await (
      await fetch(`${base}/orcid/status`, { headers: { Cookie: cookie } })
    ).json()) as {
      signedIn: boolean;
    };
    expect(status.signedIn).toBe(false);
    expect((await job(cookie)).status).toBe(200);
  });

  it('keeps a stopped job for a same-iD sign-in after the 401, until the next starts (endpoints.md §7)', async () => {
    const cookie = await signIn();
    stub.fail({ status: 401 });
    await claim(cookie, { person: RESEARCHER, lists: ALL });
    const stopped = await ended(cookie);
    const again = await signIn(PLACEHOLDER_RESEARCHER, cookie);
    const read = await job(again);
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual(stopped);
    // Not running: claiming again starts the next job, which replaces it.
    expect((await claim(again, { person: RESEARCHER, lists: ALL })).status).toBe(202);
    expect((await ended(again)).state).toBe('finished');
    // Another iD signing in in that browser does not see it.
    const anotherId = PLACEHOLDERS.find((one) => one.orcid !== PLACEHOLDER_RESEARCHER.orcid);
    if (!anotherId) throw new Error('no second placeholder');
    const other = await signIn(anotherId, again);
    expect((await job(other)).status).toBe(404);
  });

  it('revokes the token of a session the job moved to, when that session ends first (FR-016)', async () => {
    const lastToken = () => stub.issued().tokens.at(-1) ?? '';
    const first = await signIn();
    const firstToken = lastToken();
    stub.fail({ delayMs: 300, times: 2 });
    expect((await claim(first, { person: RESEARCHER, lists: ALL })).status).toBe(202);
    // The job moves to a same-iD sign-in in that browser, and on to the next.
    const second = await signIn(PLACEHOLDER_RESEARCHER, first);
    const secondToken = lastToken();
    const third = await signIn(PLACEHOLDER_RESEARCHER, second);
    const thirdToken = lastToken();
    // The second session ended while the job ran, holding a token no job holds.
    await vi.waitFor(() => expect(stub.live(secondToken)).toBe(false));
    expect(((await (await job(third)).json()) as OrcidJob).state).toBe('running');
    expect(stub.live(firstToken)).toBe(true);
    // The job's own token goes when the job ends; the live session's stays.
    expect(await ended(third)).toMatchObject({ state: 'finished' });
    await vi.waitFor(() => expect(stub.live(firstToken)).toBe(false));
    expect(stub.live(thirdToken)).toBe(true);
  });

  it('follows the job to a same-iD sign-in in the same browser; a second session of that iD is refused (C45)', async () => {
    const first = await signIn();
    stub.fail({ delayMs: 300 });
    expect((await claim(first, { person: RESEARCHER, lists: ALL })).status).toBe(202);
    const second = await signIn(PLACEHOLDER_RESEARCHER, first);
    const moved = await job(second);
    expect(moved.status).toBe(200);
    expect(((await moved.json()) as OrcidJob).state).toBe('running');
    // Another browser, the same iD: one job per iD.
    const elsewhere = await signIn();
    const refused = await claim(elsewhere, { person: RESEARCHER, lists: ALL });
    expect(refused.status).toBe(409);
    expect(await code(refused)).toBe('orcid.job-running');
    expect(await ended(second)).toMatchObject({ state: 'finished' });
  });
});

/** `count` pathways of MANY's, none claimed before: stIds from `from` up. */
function pathways(count: number, from: number) {
  return Array.from({ length: count }, (_, i) => ({
    dbId: from + i,
    stId: `R-HSA-${String(from + i)}`,
    displayName: `Placeholder pathway ${String(from + i)}`,
    schemaClass: 'Pathway',
    dateTime: '2019-06-06 10:20:30',
    authorDbId: MANY,
    labels: ['Pathway', 'Event', 'DatabaseObject'],
  }));
}
/** The claim log's lines, parsed; none when it was never written. */
function claimLog(path = CLAIM_LOG): Record<string, unknown>[] {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return [];
  }
  expect(text.endsWith('\n')).toBe(true);
  return text
    .slice(0, -1)
    .split('\n')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe('the claim log (C19, C34)', () => {
  it("appends a line per work ORCID added, with the record's fields only, and none for one already there (C19)", async () => {
    const events = pathways(3, 9300000);
    graph.extra.set(MANY, { orcidId: PLACEHOLDER_RESEARCHER.orcid, authoredPathways: events });
    const cookie = await signIn();
    const started = Date.now();
    expect((await claim(cookie, { person: MANY, lists: ['authored-pathways'] })).status).toBe(202);
    expect(await ended(cookie)).toMatchObject({ state: 'finished', added: 3 });

    const lines = claimLog();
    expect(lines.map((line) => line['stId'])).toEqual(events.map((event) => event.stId));
    const held = stub.record(PLACEHOLDER_RESEARCHER.orcid);
    for (const line of lines) {
      expect(Object.keys(line)).toEqual([
        'stId',
        'orcid',
        'putCode',
        'created',
        'lastModified',
        'action',
        'at',
      ]);
      const work = held.find((one) => one.stId === line['stId']);
      expect(line).toMatchObject({
        orcid: PLACEHOLDER_RESEARCHER.orcid,
        putCode: work?.putCode,
        action: 'claimed',
      });
      expect(line['created']).toMatch(/^\d{4}-\d\d-\d\dT/);
      expect(line['lastModified']).toMatch(/^\d{4}-\d\d-\d\dT/);
      expect(Date.parse(String(line['at']))).toBeGreaterThanOrEqual(started - 1000);
      expect(String(line['at'])).toMatch(/Z$/);
    }
    // No token, name or session id.
    const text = readFileSync(CLAIM_LOG, 'utf8');
    for (const secret of [
      ...stub.issued().tokens,
      PLACEHOLDER_RESEARCHER.name,
      cookie.split('=').slice(1).join('='),
    ])
      expect(text).not.toContain(secret);

    // Claimed again: ORCID has them all, so nothing more is written.
    expect((await claim(cookie, { person: MANY, lists: ['authored-pathways'] })).status).toBe(202);
    expect(await ended(cookie)).toMatchObject({ state: 'finished', alreadyPresent: 3 });
    expect(claimLog()).toHaveLength(3);
  });

  it('records the batches done before ORCID failed the third of five (C34)', async () => {
    const events = pathways(500, 9400000);
    graph.extra.set(MANY, { orcidId: PLACEHOLDER_RESEARCHER.orcid, authoredPathways: events });
    const cookie = await signIn();
    stub.fail({ status: 500, after: 2 });
    expect((await claim(cookie, { person: MANY, lists: ['authored-pathways'] })).status).toBe(202);
    const stopped = await ended(cookie);
    expect(stopped).toMatchObject({
      state: 'stopped',
      stoppedBecause: 'orcid.unavailable',
      total: 500,
      added: 200,
    });
    expect(stopped.message).toMatch(/^200 of 500 works were added;/);
    expect(claimLog().map((line) => line['stId'])).toEqual(
      events.slice(0, 200).map((event) => event.stId)
    );
  });

  it('leaves the answer and the job unchanged when the log cannot be written, logging only the code (C19)', async () => {
    const events = pathways(2, 9500000);
    graph.extra.set(MANY, { orcidId: PLACEHOLDER_RESEARCHER.orcid, authoredPathways: events });
    await new Promise((resolve) => server?.close(resolve));
    const unwritable = join(folder, 'missing', 'orcid-claims.jsonl');
    await serve({ ORCID_CLAIM_LOG: unwritable });
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });
    try {
      const cookie = await signIn();
      const response = await claim(cookie, { person: MANY, lists: ['authored-pathways'] });
      expect(response.status).toBe(202);
      expect(await ended(cookie)).toMatchObject({ state: 'finished', total: 2, added: 2 });
      expect(errors).toEqual(['[ORCID] claim log not written: ENOENT']);
      expect(claimLog(unwritable)).toEqual([]);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
