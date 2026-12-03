// @vitest-environment node
/**
 * The ORCID sessions (spec 031 T009): checks C6 (the cookies), C7 (the
 * limits, on an injected clock), C15 and C48 (every ending reaches onEnd,
 * the sweep's and the cap's too; a running job holds off the idle limit),
 * and C22's no-store helper. The iD is ORCID's documented example; tokens
 * are placeholders.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ABSOLUTE_MS,
  clearCookie,
  cookieNames,
  createSessionStore,
  type EndReason,
  IDLE_MS,
  noStore,
  PENDING_MS,
  pendingCookie,
  readCookie,
  type Session,
  sessionCookie,
  SWEEP_MS,
} from './sessions.ts';

const ID = '0000-0002-1825-0097';
const SIGNED_IN = { orcid: ID, name: 'Placeholder Researcher', token: 'placeholder-token' };

function store(options: { maxSessions?: number; maxPending?: number } = {}) {
  let clock = 1_000_000;
  const ended: [Session, EndReason][] = [];
  const sessions = createSessionStore({
    ...options,
    now: () => clock,
    onEnd: (session, reason) => ended.push([session, reason]),
  });
  return {
    sessions,
    ended,
    reasons: () => ended.map(([, reason]) => reason),
    advance: (ms: number) => (clock += ms),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('the cookies (C6)', () => {
  it('are __Host-, Secure, HttpOnly, Lax, at / and with no domain on an https site', () => {
    expect(sessionCookie('https://site.example', 'abc')).toBe(
      '__Host-reactome_orcid=abc; Path=/; HttpOnly; SameSite=Lax; Secure'
    );
    expect(pendingCookie('https://site.example', 'def')).toBe(
      '__Host-reactome_orcid_pending=def; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=600'
    );
    expect(clearCookie('https://site.example', 'session')).toBe(
      '__Host-reactome_orcid=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0'
    );
  });

  it('drop __Host- and Secure on an http development site, decided by the origin', () => {
    expect(cookieNames('http://127.0.0.1:4200')).toEqual({
      session: 'reactome_orcid',
      pending: 'reactome_orcid_pending',
      secure: false,
    });
    expect(sessionCookie('http://127.0.0.1:4200', 'abc')).toBe(
      'reactome_orcid=abc; Path=/; HttpOnly; SameSite=Lax'
    );
    expect(clearCookie('http://127.0.0.1:4200', 'pending')).not.toContain('Secure');
  });

  it('are read by name from a Cookie header', () => {
    const header = 'a=1; __Host-reactome_orcid_pending=p; __Host-reactome_orcid=s';
    expect(readCookie(header, '__Host-reactome_orcid')).toBe('s');
    expect(readCookie(header, '__Host-reactome_orcid_pending')).toBe('p');
    expect(readCookie(header, 'reactome_orcid')).toBeUndefined();
    expect(readCookie(undefined, 'a')).toBeUndefined();
  });
});

describe('no-store (C22)', () => {
  it('sets Cache-Control: no-store', () => {
    const headers: Record<string, string> = {};
    noStore({ setHeader: (name, value) => (headers[name] = value) });
    expect(headers).toEqual({ 'Cache-Control': 'no-store' });
  });
});

describe('pending sign-ins, apart from sessions', () => {
  it('are taken once, by the browser that started them and its state', () => {
    const { sessions } = store();
    const { browser, state } = sessions.startPending(undefined, {
      verifier: 'v',
      returnTo: '/content/detail/person/1',
    });
    expect(state).toMatch(/^[\w-]{43}$/);
    expect(sessions.takePending('another-browser', state)).toBeUndefined();
    expect(sessions.takePending(browser, 'another-state')).toBeUndefined();
    expect(sessions.takePending(browser, state)).toMatchObject({
      verifier: 'v',
      returnTo: '/content/detail/person/1',
    });
    expect(sessions.takePending(browser, state)).toBeUndefined();
  });

  it('last ten minutes', () => {
    const { sessions, advance } = store();
    const first = sessions.startPending(undefined, { verifier: undefined, returnTo: '/' });
    advance(PENDING_MS);
    expect(sessions.takePending(first.browser, first.state)).toBeUndefined();
    const second = sessions.startPending(undefined, { verifier: undefined, returnTo: '/' });
    advance(PENDING_MS - 1);
    expect(sessions.takePending(second.browser, second.state)).toBeDefined();
  });

  it('are at most five a browser, the oldest dropped', () => {
    const { sessions, advance } = store();
    const first = sessions.startPending(undefined, { verifier: undefined, returnTo: '/' });
    const states = [first.state];
    for (let n = 0; n < 5; n++) {
      advance(1);
      states.push(
        sessions.startPending(first.browser, { verifier: undefined, returnTo: '/' }).state
      );
    }
    expect(sessions.size.pending).toBe(5);
    expect(sessions.takePending(first.browser, states[0])).toBeUndefined();
    expect(sessions.takePending(first.browser, states[5])).toBeDefined();
  });

  it('are at most the cap in all, the oldest dropped', () => {
    const { sessions, advance } = store({ maxPending: 3 });
    const started = [1, 2, 3, 4].map(() => {
      advance(1);
      return sessions.startPending(undefined, { verifier: undefined, returnTo: '/' });
    });
    expect(sessions.size.pending).toBe(3);
    expect(sessions.takePending(started[0]?.browser, started[0]?.state)).toBeUndefined();
    expect(sessions.takePending(started[3]?.browser, started[3]?.state)).toBeDefined();
  });

  it('leave sessions untouched: an abandoned sign-in ends nothing', () => {
    const { sessions, ended } = store();
    const session = sessions.create(SIGNED_IN, undefined);
    sessions.startPending(undefined, { verifier: undefined, returnTo: '/' });
    expect(sessions.use(session.id)).toBe(session);
    expect(ended).toEqual([]);
  });
});

describe('sessions: their limits (C7)', () => {
  it('end 30 minutes after their last use', () => {
    const { sessions, advance, reasons } = store();
    const session = sessions.create(SIGNED_IN, undefined);
    advance(IDLE_MS - 1);
    expect(sessions.use(session.id)).toBe(session);
    advance(IDLE_MS - 1);
    expect(sessions.use(session.id)).toBe(session);
    advance(IDLE_MS);
    expect(sessions.use(session.id)).toBeUndefined();
    expect(reasons()).toEqual(['idle']);
  });

  it('end 8 hours after sign-in, however recently used', () => {
    const { sessions, advance, reasons } = store();
    const session = sessions.create(SIGNED_IN, undefined);
    for (let used = 0; used < ABSOLUTE_MS - IDLE_MS; used += IDLE_MS / 2) {
      advance(IDLE_MS / 2);
      expect(sessions.use(session.id)).toBe(session);
    }
    advance(IDLE_MS);
    expect(sessions.use(session.id)).toBeUndefined();
    expect(reasons()).toEqual(['absolute']);
  });

  it('are not ended by the idle limit while their job runs, but are by the 8 hours', () => {
    const { sessions, advance, reasons } = store();
    const session = sessions.create(SIGNED_IN, undefined);
    sessions.setJobRunning(session.id, true);
    advance(IDLE_MS * 3);
    sessions.sweep();
    expect(sessions.use(session.id)).toBe(session);
    advance(ABSOLUTE_MS);
    sessions.sweep();
    expect(reasons()).toEqual(['absolute']);
    expect(sessions.use(session.id)).toBeUndefined();
  });
});

describe('sessions: every ending reaches onEnd (C15, C48)', () => {
  it('a new identifier at each sign-in, the browser’s old session ended', () => {
    const { sessions, ended } = store();
    const old = sessions.create(SIGNED_IN, undefined);
    const next = sessions.create({ ...SIGNED_IN, token: 'placeholder-token-2' }, old.id);
    expect(next.id).not.toBe(old.id);
    expect(next.id).toMatch(/^[\w-]{43}$/);
    expect(ended).toEqual([[old, 'new-sign-in']]);
    expect(sessions.use(old.id)).toBeUndefined();
  });

  it('disconnect and ORCID’s 401, once each', () => {
    const { sessions, reasons } = store();
    const one = sessions.create(SIGNED_IN, undefined);
    const two = sessions.create(SIGNED_IN, undefined);
    sessions.end(one.id, 'disconnect');
    sessions.end(one.id, 'disconnect');
    sessions.end(two.id, 'signed-out');
    expect(reasons()).toEqual(['disconnect', 'signed-out']);
    expect(sessions.size.sessions).toBe(0);
  });

  it('the sweep, though the browser never returns, once a minute', () => {
    vi.useFakeTimers();
    let clock = 0;
    const ended: EndReason[] = [];
    const sessions = createSessionStore({
      now: () => clock,
      onEnd: (_, reason) => ended.push(reason),
    });
    sessions.create(SIGNED_IN, undefined);
    const stop = sessions.startSweeping();
    clock = IDLE_MS;
    vi.advanceTimersByTime(SWEEP_MS);
    expect(ended).toEqual(['idle']);
    stop();
  });

  it('the cap: the least recently used ends', () => {
    const { sessions, ended, advance } = store({ maxSessions: 2 });
    const first = sessions.create(SIGNED_IN, undefined);
    advance(1);
    const second = sessions.create(SIGNED_IN, undefined);
    advance(1);
    sessions.use(first.id);
    advance(1);
    sessions.create(SIGNED_IN, undefined);
    expect(ended).toEqual([[second, 'cap']]);
    expect(sessions.use(first.id)).toBe(first);
  });

  it('the sweep clears expired pending sign-ins too', () => {
    const { sessions, advance } = store();
    sessions.startPending(undefined, { verifier: undefined, returnTo: '/' });
    advance(PENDING_MS);
    sessions.sweep();
    expect(sessions.size.pending).toBe(0);
  });
});
