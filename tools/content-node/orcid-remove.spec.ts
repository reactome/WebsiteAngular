/**
 * POST /orcid/remove (spec 031 T030): signed in through the stub ORCID, the
 * works first claimed for the T007 fixture's researcher, the graph a
 * stand-in as in orcid-claim.spec. C41, C42.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrcidJob } from '../../projects/contract/orcid.ts';
import type { SimpleEvent } from '../../projects/contract/person.ts';
import type * as Graph from './graph.ts';
import { startStubOrcid } from '../orcid-stub/stub.ts';
import { PLACEHOLDER_RESEARCHER } from '../orcid-stub/placeholders.ts';
import {
  CALLBACK,
  SETTING_NAMES,
  SITE,
  listen,
  signInCookie,
  stubSettings,
  type Send,
  type Served,
} from '../orcid-stub/harness.ts';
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

const stub = await startStubOrcid({ redirectUris: [CALLBACK], workOrigin: SITE });
/** The claim log, in a test folder (checks.md). */
const folder = mkdtempSync(join(tmpdir(), 'orcid-remove-log-'));
const CLAIM_LOG = join(folder, 'orcid-claims.jsonl');
const SETTINGS = stubSettings(stub, { ORCID_CLAIM_LOG: CLAIM_LOG });

let served: Served | undefined;
let base = '';
const send: Send = (path, init = {}) => fetch(`${base}${path}`, { redirect: 'manual', ...init });

async function serve(more: Record<string, string> = {}) {
  Object.assign(process.env, SETTINGS, more);
  served = await listen(app());
  base = served.base;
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
  for (const name of SETTING_NAMES) delete process.env[name];
  await served?.close();
  served = undefined;
});
afterAll(() => {
  stub.close();
  rmSync(folder, { recursive: true, force: true });
});

/** A whole sign-in through the stub, in a browser holding `session` (or none). */
function signIn(account = PLACEHOLDER_RESEARCHER, session = ''): Promise<string> {
  stub.approveAs(account);
  return signInCookie(send, session);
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

const remove = (cookie: string, origin = SITE) =>
  fetch(`${base}/orcid/remove`, {
    method: 'POST',
    headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
  });

interface LogLine {
  stId: string;
  orcid: string;
  putCode: number;
  action: string;
}

/** The claim log's lines; none before the first is written. */
function logLines(): LogLine[] {
  if (!existsSync(CLAIM_LOG)) return [];
  return readFileSync(CLAIM_LOG, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as LogLine);
}

/** Signs in and claims the researcher's works; answers the cookie. */
async function claimed(): Promise<string> {
  const cookie = await signIn();
  expect((await claim(cookie, { person: RESEARCHER, lists: ALL })).status).toBe(202);
  expect(await ended(cookie)).toMatchObject({ state: 'finished' });
  return cookie;
}

/** Reactome's works left in the researcher's record. */
const reactomes = () =>
  stub.record(PLACEHOLDER_RESEARCHER.orcid).filter((one) => one.clientId === stub.clientId);

beforeEach(() => {
  // Each test starts from an empty record: the stub's own array, emptied.
  (stub.record(PLACEHOLDER_RESEARCHER.orcid) as unknown[]).length = 0;
});

describe('POST /orcid/remove', () => {
  it("deletes only Reactome's works, counting a 404 as already gone (C41)", async () => {
    const cookie = await claimed();
    const total = researcherStIds().length;
    stub.holdOthers(PLACEHOLDER_RESEARCHER.orcid, 'R-HSA-0000001');
    stub.holdOthers(PLACEHOLDER_RESEARCHER.orcid, researcherStIds()[0] ?? '');
    const others = stub
      .record(PLACEHOLDER_RESEARCHER.orcid)
      .filter((one) => one.clientId !== stub.clientId)
      .map((one) => one.putCode);
    expect(others).toHaveLength(2);
    const deletes = stub.tallies.delete;
    rmSync(CLAIM_LOG, { force: true });
    // The list answers as its own; the first delete meets ORCID's 404.
    stub.fail({ status: 404, after: 1 });
    const response = await remove(cookie);
    expect(response.status).toBe(202);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ kind: 'remove', state: 'running', total });
    const done = await ended(cookie);
    expect(done).toMatchObject({
      kind: 'remove',
      state: 'finished',
      total,
      done: total,
      removed: total - 1,
      alreadyGone: 1,
      failed: 0,
    });
    // One delete a Reactome work, none of another source's.
    expect(stub.tallies.delete - deletes).toBe(total);
    expect(done.removed + done.alreadyGone + done.failed).toBe(stub.tallies.delete - deletes);
    expect(
      stub
        .record(PLACEHOLDER_RESEARCHER.orcid)
        .filter((one) => one.clientId !== stub.clientId)
        .map((one) => one.putCode)
    ).toEqual(others);
    // The work the 404 met is the one Reactome's work left; the log has the rest.
    expect(reactomes()).toHaveLength(1);
    const lines = logLines();
    expect(lines).toHaveLength(total - 1);
    expect(lines.every((line) => line.action === 'removed')).toBe(true);
    expect(lines.every((line) => line.orcid === PLACEHOLDER_RESEARCHER.orcid)).toBe(true);
    expect(lines.map((line) => line.putCode)).not.toContain(reactomes()[0]?.putCode);
  });

  it('a removal stopped part-way counts, and logs, each work it removed (C42)', async () => {
    const cookie = await claimed();
    const total = researcherStIds().length;
    rmSync(CLAIM_LOG, { force: true });
    // The list, and the first few deletes, answer; the next fails.
    stub.fail({ status: 500, after: 5 });
    expect((await remove(cookie)).status).toBe(202);
    const done = await ended(cookie);
    expect(done).toMatchObject({
      kind: 'remove',
      state: 'stopped',
      stoppedBecause: 'orcid.unavailable',
    });
    const left = reactomes().length;
    expect(done.removed).toBe(total - left);
    expect(done.removed).toBeGreaterThanOrEqual(4);
    expect(done.removed).toBeLessThan(total);
    const lines = logLines();
    expect(lines).toHaveLength(done.removed);
    expect(lines.every((line) => line.action === 'removed')).toBe(true);
    expect(new Set(lines.map((line) => line.putCode)).size).toBe(done.removed);
    expect(lines.map((line) => line.putCode)).not.toEqual(
      expect.arrayContaining(reactomes().map((one) => one.putCode))
    );
  });

  it("ORCID's 401 mid-removal ends the session; the job still reads its count", async () => {
    const cookie = await claimed();
    stub.fail({ status: 401, after: 5 });
    expect((await remove(cookie)).status).toBe(202);
    const done = await ended(cookie);
    expect(done).toMatchObject({ state: 'stopped', stoppedBecause: 'orcid.signed-out' });
    expect(done.removed).toBeGreaterThanOrEqual(4);
    expect(await code(await remove(cookie))).toBe('orcid.signed-out');
  });

  it('answers 404 orcid.nothing-to-remove with no Reactome work, deleting nothing', async () => {
    const cookie = await signIn();
    stub.holdOthers(PLACEHOLDER_RESEARCHER.orcid, 'R-HSA-0000002');
    const deletes = stub.tallies.delete;
    const response = await remove(cookie);
    expect(response.status).toBe(404);
    expect(await code(response)).toBe('orcid.nothing-to-remove');
    expect(stub.tallies.delete).toBe(deletes);
  });

  it('checks the origin, then the session, then a running job, before reading the record', async () => {
    const lists = stub.tallies.list;
    expect(await code(await remove(''))).toBe('orcid.signed-out');
    const cookie = await signIn();
    const foreign = await remove(cookie, 'https://elsewhere.invalid');
    expect(foreign.status).toBe(403);
    expect(await code(foreign)).toBe('orcid.origin');
    expect(stub.tallies.list).toBe(lists);
    // A claim whose add ORCID answers late is a running job.
    stub.fail({ delayMs: 400 });
    expect((await claim(cookie, { person: RESEARCHER, lists: ALL })).status).toBe(202);
    const busy = await remove(cookie);
    expect(busy.status).toBe(409);
    expect(await code(busy)).toBe('orcid.job-running');
    expect(stub.tallies.list).toBe(lists);
    expect(await ended(cookie)).toMatchObject({ kind: 'claim', state: 'finished' });
  });

  it('answers orcid.disabled with the feature off', async () => {
    await served?.close();
    for (const name of SETTING_NAMES) delete process.env[name];
    served = await listen(app());
    base = served.base;
    const response = await remove('');
    expect(response.status).toBe(404);
    expect(await code(response)).toBe('orcid.disabled');
  });
});
