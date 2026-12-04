/**
 * The ORCID jobs (spec 031 T015): a claim run against the stub ORCID with
 * the real session store and a clock the test moves. C10, C12, C13, C14,
 * C34, C45, C46, C48.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SimpleEvent } from '../../projects/contract/person.ts';
import { startStubOrcid } from '../orcid-stub/stub.ts';
import { PLACEHOLDERS, PLACEHOLDER_RESEARCHER } from '../orcid-stub/placeholders.ts';
import { createSessionStore } from './sessions.ts';
import type { Session } from './sessions.ts';
import { claimedEvents, toWork } from './orcid-works.ts';
import type { Work } from './orcid-client.ts';
import { createJobStore, JOB_LIMIT_MS, KEEP_MS, stoppedMessage } from './orcid-jobs.ts';

const SITE = 'https://public.example';
const MINUTE = 60 * 1000;
const stub = await startStubOrcid({
  redirectUris: [`${SITE}/content/orcid/callback`],
  workOrigin: SITE,
});
const ENV: Record<string, string> = {
  ORCID_CLIENT_ID: stub.clientId,
  ORCID_CLIENT_SECRET: stub.clientSecret,
  ORCID_AUTH_BASE: stub.base,
  ORCID_API_BASE: stub.base,
  ORCID_REDIRECT_URI: `${SITE}/content/orcid/callback`,
  SITE_ORIGIN: SITE,
  WORK_SITE_ORIGIN: SITE,
  ORCID_CLAIM_LOG: '/var/placeholder/orcid-claims.jsonl',
  ORCID_STUB: '1',
  ORCID_TIMEOUT_MS: '2000',
};
beforeAll(() => Object.assign(process.env, ENV));
afterAll(async () => {
  for (const name of Object.keys(ENV)) delete process.env[name];
  await stub.close();
});

let offset = 0;
const now = () => Date.now() + offset;
let revoked: string[] = [];
let sessions: ReturnType<typeof createSessionStore>;
let jobs: ReturnType<typeof createJobStore>;
let nextStId = 1;

beforeEach(() => {
  offset = 0;
  revoked = [];
  stub.approveAs();
  stub.fail({ times: 0 });
  // As the router makes them: a session's token is revoked when it ends,
  // unless a running job holds it; the job revokes it then.
  sessions = createSessionStore({
    onEnd: (session) => {
      if (!jobs.holdsToken(session.token)) revoked.push(session.token);
    },
    now,
  });
  jobs = createJobStore({ sessions, revoke: (token) => revoked.push(token), now });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

/** A token for an account, through the stub's own sign-in. */
async function token(account = PLACEHOLDER_RESEARCHER) {
  stub.approveAs(account);
  const authorize = new URL(`${stub.base}/oauth/authorize`);
  authorize.search = new URLSearchParams({
    client_id: stub.clientId,
    response_type: 'code',
    scope: '/activities/update',
    redirect_uri: `${SITE}/content/orcid/callback`,
    state: 'placeholder-state',
  }).toString();
  const back = new URL(
    (await fetch(authorize, { redirect: 'manual' })).headers.get('location') ?? ''
  );
  const answer = await fetch(`${stub.base}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: stub.clientId,
      client_secret: stub.clientSecret,
      grant_type: 'authorization_code',
      code: back.searchParams.get('code') ?? '',
      redirect_uri: `${SITE}/content/orcid/callback`,
    }),
  });
  return ((await answer.json()) as { access_token: string }).access_token;
}

/** A signed-in session for an account. */
async function signIn(account = PLACEHOLDER_RESEARCHER, replacing?: string): Promise<Session> {
  return sessions.create(
    { orcid: account.orcid, name: account.name, token: await token(account) },
    replacing
  );
}

/** `count` new works, each a placeholder pathway nobody has claimed. */
function works(count: number): Work[] {
  const events: SimpleEvent[] = Array.from({ length: count }, () => {
    const stId = `R-HSA-${String(nextStId++)}`;
    return {
      dbId: nextStId,
      stId,
      displayName: `Placeholder ${stId}`,
      dateTime: '2019-06-06 10:20:30',
      authorDbId: 1,
      labels: ['Pathway'],
    };
  });
  return claimedEvents([{ list: 'authored-pathways', events }]).map((one) => toWork(one, SITE));
}

/** The job once it has ended. */
async function ended(id: string) {
  for (let i = 0; i < 500; i++) {
    const job = jobs.get(id);
    if (job && job.state !== 'running') return job;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('the job did not end');
}

describe('a claim', () => {
  it('sends 250 works in 3 requests, counts them, and keeps the live session’s token (C10, C12)', async () => {
    const session = await signIn();
    const adds = stub.tallies.add;
    const started = jobs.startClaim(session, works(250));
    expect(started).toMatchObject({ kind: 'claim', state: 'running', total: 250, done: 0 });
    expect(sessions.peek(session.id)?.jobRunning).toBe(true);
    const job = await ended(session.id);
    expect(stub.tallies.add - adds).toBe(3);
    expect(job).toEqual({
      kind: 'claim',
      state: 'finished',
      total: 250,
      done: 250,
      added: 250,
      alreadyPresent: 0,
      removed: 0,
      alreadyGone: 0,
      failed: 0,
    });
    expect(sessions.peek(session.id)?.jobRunning).toBe(false);
    expect(revoked).toEqual([]);
  });

  it('updates its counts batch by batch (C12)', async () => {
    const session = await signIn();
    const seen: number[] = [];
    jobs.startClaim(session, works(250), () => {
      seen.push(jobs.get(session.id)?.done ?? -1);
    });
    await ended(session.id);
    expect(seen).toEqual([100, 200, 250]);
  });

  it('counts a work already in the record as already present, not failed (C12)', async () => {
    const session = await signIn();
    const sent = works(30);
    jobs.startClaim(session, sent);
    await ended(session.id);
    jobs.startClaim(session, sent);
    expect(await ended(session.id)).toMatchObject({
      state: 'finished',
      done: 30,
      added: 0,
      alreadyPresent: 30,
      failed: 0,
    });
  });

  it('tells afterBatch each work ORCID added, with its put-code', async () => {
    const session = await signIn();
    const batches: { stId: string; putCode: number }[][] = [];
    jobs.startClaim(session, works(150), (added) => {
      batches.push(
        added.map((one) => ({
          stId: one.work['external-ids']['external-id'][0]?.['external-id-value'] ?? '',
          putCode: one.putCode,
        }))
      );
    });
    await ended(session.id);
    expect(batches.map((one) => one.length)).toEqual([100, 50]);
    expect(
      batches.flat().every((one) => /^R-HSA-\d+$/.test(one.stId) && Number.isInteger(one.putCode))
    ).toBe(true);
  });
});

describe('a claim that stops', () => {
  it("at ORCID's 401: signed out, the session ended, the job still readable with its count (C13, C45)", async () => {
    const session = await signIn();
    jobs.startClaim(session, works(250), () => stub.fail({ status: 401 }));
    const job = await ended(session.id);
    expect(job).toMatchObject({
      state: 'stopped',
      stoppedBecause: 'orcid.signed-out',
      done: 100,
      added: 100,
    });
    expect(job.message).toBe(
      '100 of 250 works were added; claiming again adds the rest without duplicating them.'
    );
    expect(sessions.peek(session.id)).toBeUndefined();
    // Revoked once, by the job: the session's end left it to the job.
    expect(revoked).toEqual([session.token]);
  });

  it('at a 500: unavailable, with the same count, the session kept (C13)', async () => {
    const session = await signIn();
    jobs.startClaim(session, works(250), () => stub.fail({ status: 500 }));
    const job = await ended(session.id);
    expect(job).toMatchObject({
      state: 'stopped',
      stoppedBecause: 'orcid.unavailable',
      done: 100,
      added: 100,
    });
    expect(job.message).toMatch(/^100 of 250 works were added;/);
    expect(sessions.peek(session.id)?.jobRunning).toBe(false);
    expect(revoked).toEqual([]);
  });

  it('at a timeout: unavailable, with the same count (C13)', async () => {
    process.env['ORCID_TIMEOUT_MS'] = '200';
    try {
      const session = await signIn();
      jobs.startClaim(session, works(250), () => stub.fail({ delayMs: 1000 }));
      expect(await ended(session.id)).toMatchObject({
        state: 'stopped',
        stoppedBecause: 'orcid.unavailable',
        done: 100,
      });
    } finally {
      process.env['ORCID_TIMEOUT_MS'] = '2000';
    }
  });

  it('when the third of five batches fails: counted, and the first two told to afterBatch (C34)', async () => {
    const session = await signIn();
    const told: number[] = [];
    let batch = 0;
    jobs.startClaim(session, works(500), (added) => {
      told.push(added.length);
      if (++batch === 2) stub.fail({ status: 500 });
    });
    const job = await ended(session.id);
    expect(job).toMatchObject({
      state: 'stopped',
      stoppedBecause: 'orcid.unavailable',
      done: 200,
      added: 200,
      total: 500,
    });
    expect(job.message).toMatch(/^200 of 500 works were added;/);
    expect(told).toEqual([100, 100]);
  });

  it('after 30 minutes: too long, saying how far it got (C46)', async () => {
    const session = await signIn();
    jobs.startClaim(session, works(250), () => {
      offset = JOB_LIMIT_MS;
    });
    const job = await ended(session.id);
    expect(job).toMatchObject({ state: 'stopped', stoppedBecause: 'orcid.too-long', done: 100 });
    expect(job.message).toMatch(/^100 of 250 works were added;/);
  });

  it("at the session's eight hours, which end the session too; the token revoked by the job (C45, C48)", async () => {
    const session = await signIn();
    stub.fail({ delayMs: 200, times: 3 });
    jobs.startClaim(session, works(250));
    offset = 8 * 60 * MINUTE;
    sessions.sweep();
    expect(sessions.peek(session.id)).toBeUndefined();
    expect(revoked).toEqual([]);
    const job = await ended(session.id);
    expect(job).toMatchObject({ state: 'stopped', stoppedBecause: 'orcid.too-long' });
    expect(revoked).toEqual([session.token]);
  });

  it("at the token's eight hours, though the job itself is minutes old (C45)", async () => {
    // Signed in 7 h 55 min before the job, the session kept alive meanwhile.
    offset = -(7 * 60 + 55) * MINUTE;
    const session = await signIn();
    for (let at = offset + 25 * MINUTE; at < 0; at += 25 * MINUTE) {
      offset = at;
      expect(sessions.use(session.id)).toBeDefined();
    }
    offset = 0;
    expect(sessions.use(session.id)).toBeDefined();
    // Six minutes into the job: well within its 30, past the token's 8 hours.
    jobs.startClaim(session, works(250), () => {
      offset = 6 * MINUTE;
    });
    const job = await ended(session.id);
    expect(job).toMatchObject({ state: 'stopped', stoppedBecause: 'orcid.too-long', done: 100 });
  });

  it('words its message as data-model.md does, one work or many', () => {
    const view = (total: number, added: number, alreadyPresent = 0) => ({
      kind: 'claim' as const,
      state: 'stopped' as const,
      total,
      done: added + alreadyPresent,
      added,
      alreadyPresent,
      removed: 0,
      alreadyGone: 0,
      failed: 0,
    });
    expect(stoppedMessage(view(640, 200))).toBe(
      '200 of 640 works were added; claiming again adds the rest without duplicating them.'
    );
    expect(stoppedMessage(view(10, 4, 2))).toBe(
      '4 of 10 works were added (2 were already in your record); claiming again adds the rest without duplicating them.'
    );
    expect(stoppedMessage(view(1, 0))).toBe(
      '0 of 1 work were added; claiming again adds the rest without duplicating them.'
    );
    expect(stoppedMessage(view(5, 1, 1))).toBe(
      '1 of 5 works was added (1 was already in your record); claiming again adds the rest without duplicating them.'
    );
  });

  it('never sends a request that could hold the token past its eight hours (FR-008)', async () => {
    // Signed in 8 hours less one second before the job: still within the
    // hours, but a request may take ORCID_TIMEOUT_MS (2 s here), which would
    // hold the token past them. Nothing is sent.
    offset = -(8 * 60 * MINUTE - 1000);
    const session = await signIn();
    offset = 0;
    const adds = stub.tallies.add;
    jobs.startClaim(session, works(5));
    expect(await ended(session.id)).toMatchObject({
      state: 'stopped',
      stoppedBecause: 'orcid.too-long',
      done: 0,
    });
    expect(stub.tallies.add).toBe(adds);
  });

  it("counts the claim log's own time in the eight hours (FR-008, FR-023)", async () => {
    // Twenty seconds left: more than a request's 2 s, less than those and the
    // 30 s the claim log's write may take after it. Nothing is sent.
    offset = -(8 * 60 * MINUTE - 20_000);
    const session = await signIn();
    offset = 0;
    const adds = stub.tallies.add;
    jobs.startClaim(session, works(5));
    expect(await ended(session.id)).toMatchObject({ state: 'stopped', done: 0 });
    expect(stub.tallies.add).toBe(adds);
  });

  it('is unchanged by an afterBatch that throws or rejects (FR-023)', async () => {
    for (const failing of [
      () => {
        throw new Error('placeholder');
      },
      () => Promise.reject(new Error('placeholder')),
    ]) {
      const session = await signIn();
      jobs.startClaim(session, works(150), failing);
      expect(await ended(session.id)).toMatchObject({ state: 'finished', done: 150, added: 150 });
    }
  });

  it('goes on past an afterBatch that never settles, and ends (FR-023)', async () => {
    jobs = createJobStore({
      sessions,
      revoke: (token) => revoked.push(token),
      now,
      afterBatchMs: 50,
    });
    const session = await signIn();
    const told: number[] = [];
    jobs.startClaim(session, works(150), (added) => {
      told.push(added.length);
      return new Promise<void>(() => {});
    });
    expect(await ended(session.id)).toMatchObject({ state: 'finished', done: 150, added: 150 });
    expect(told).toEqual([100, 50]);
  });
});

describe('one job at a time (C14, C45)', () => {
  it('per session, and per iD across sessions', async () => {
    const session = await signIn();
    stub.fail({ delayMs: 200, times: 2 });
    expect(jobs.startClaim(session, works(150))).toBeDefined();
    expect(jobs.running(session)).toBe(true);
    expect(jobs.startClaim(session, works(1))).toBeUndefined();
    const other = await signIn();
    expect(jobs.running(other)).toBe(true);
    expect(jobs.startClaim(other, works(1))).toBeUndefined();
    const anotherId = PLACEHOLDERS.find((one) => one.orcid !== PLACEHOLDER_RESEARCHER.orcid);
    if (!anotherId) throw new Error('no second placeholder');
    const elsewhere = await signIn(anotherId);
    expect(jobs.running(elsewhere)).toBe(false);
    await ended(session.id);
    expect(jobs.running(other)).toBe(false);
  });
});

describe('a job and its session', () => {
  it('keeps the session past the idle limit while it runs; the sweep revokes only after (C45, C48)', async () => {
    const session = await signIn();
    stub.fail({ delayMs: 200, times: 2 });
    jobs.startClaim(session, works(150));
    offset = 31 * MINUTE;
    sessions.sweep();
    expect(sessions.peek(session.id)).toBeDefined();
    expect(revoked).toEqual([]);
    await ended(session.id);
    expect(revoked).toEqual([]);
    // The job's end is not a use: with no polling, the next sweep ends it and revokes.
    sessions.sweep();
    expect(sessions.peek(session.id)).toBeUndefined();
    expect(revoked).toEqual([session.token]);
  });

  it('moves to a same-iD sign-in, whose token is kept; the old one revoked at the end (C45)', async () => {
    const first = await signIn();
    stub.fail({ delayMs: 200, times: 2 });
    jobs.startClaim(first, works(150));
    const second = await signIn(PLACEHOLDER_RESEARCHER, first.id);
    expect(revoked).toEqual([]);
    jobs.move(first.id, second);
    expect(jobs.get(first.id)).toBeUndefined();
    expect(jobs.get(second.id)?.state).toBe('running');
    expect(sessions.peek(second.id)?.jobRunning).toBe(true);
    expect(jobs.running(second)).toBe(true);
    expect(await ended(second.id)).toMatchObject({ state: 'finished', done: 150 });
    expect(revoked).toEqual([first.token]);
    expect(sessions.peek(second.id)?.jobRunning).toBe(false);
  });

  it('stays with its own session when another iD signs in, and revokes at its end (FR-008)', async () => {
    const first = await signIn();
    stub.fail({ delayMs: 200, times: 2 });
    jobs.startClaim(first, works(150));
    const anotherId = PLACEHOLDERS.find((one) => one.orcid !== PLACEHOLDER_RESEARCHER.orcid);
    if (!anotherId) throw new Error('no second placeholder');
    const second = await signIn(anotherId, first.id);
    jobs.move(first.id, second);
    expect(jobs.get(second.id)).toBeUndefined();
    expect(await ended(first.id)).toMatchObject({ state: 'finished' });
    expect(revoked).toEqual([first.token]);
  });

  it("ends no session at a 401 for a moved job's old token, and revokes that token alone (FR-016)", async () => {
    const first = await signIn();
    let batch = 0;
    jobs.startClaim(first, works(250), () => {
      if (++batch === 1) stub.fail({ status: 401 });
    });
    const second = await signIn(PLACEHOLDER_RESEARCHER, first.id);
    jobs.move(first.id, second);
    expect(await ended(second.id)).toMatchObject({
      state: 'stopped',
      stoppedBecause: 'orcid.signed-out',
    });
    expect(sessions.peek(second.id)).toBeDefined();
    expect(sessions.peek(second.id)?.jobRunning).toBe(false);
    expect(revoked).toEqual([first.token]);
  });

  it('revokes once, at its end, when the session cap drops its session (C48)', async () => {
    sessions = createSessionStore({
      onEnd: (session) => {
        if (!jobs.holdsToken(session.token)) revoked.push(session.token);
      },
      now,
      maxSessions: 1,
    });
    jobs = createJobStore({ sessions, revoke: (token) => revoked.push(token), now });
    const session = await signIn();
    stub.fail({ delayMs: 200, times: 2 });
    jobs.startClaim(session, works(150));
    const anotherId = PLACEHOLDERS.find((one) => one.orcid !== PLACEHOLDER_RESEARCHER.orcid);
    if (!anotherId) throw new Error('no second placeholder');
    await signIn(anotherId);
    expect(sessions.peek(session.id)).toBeUndefined();
    expect(revoked).toEqual([]);
    await ended(session.id);
    expect(revoked).toEqual([session.token]);
  });

  it('is kept an hour after it ends, then dropped', async () => {
    const session = await signIn();
    jobs.startClaim(session, works(1));
    await ended(session.id);
    offset = KEEP_MS - MINUTE;
    expect(jobs.get(session.id)?.state).toBe('finished');
    offset = KEEP_MS;
    expect(jobs.get(session.id)).toBeUndefined();
  });
});
