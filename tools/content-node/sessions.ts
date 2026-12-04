/**
 * The ORCID sign-in's sessions and pending sign-ins (spec 031 T009, research
 * R3, FR-006, FR-008, FR-009, FR-016), and their cookies.
 *
 * In memory, in this process: a restart signs everyone out (FR-008). A
 * session holds the ORCID token on the server; the browser holds only an
 * opaque 256-bit identifier in an HttpOnly cookie. Pending sign-ins (the
 * `state` and PKCE verifier between /orcid/sign-in and the callback) are
 * kept apart, under a cookie of their own, so an abandoned sign-in never
 * touches a session.
 *
 * Every session that ends -- disconnect, ORCID's 401, the idle or the
 * absolute limit, the cap, a new sign-in in the same browser -- goes to the
 * `onEnd` the router supplies, which revokes its token unless a running
 * job holds it (the job revokes it when it ends). This module imports no ORCID
 * client: a leaf.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';

/** What the router keeps of a signed-in researcher. */
export interface Session {
  readonly id: string;
  readonly orcid: string;
  readonly name: string;
  readonly token: string;
  readonly signedInAt: number;
  lastSeenAt: number;
  /** Set while the session's job runs: the idle limit is suspended (FR-008). */
  jobRunning: boolean;
  /** The browser (its pending cookie) that signed in, if it had one. */
  readonly browser: string | undefined;
}

/** Between the sign-in and the callback. */
export interface Pending {
  readonly state: string;
  /** The PKCE verifier, when a challenge was sent (R4). */
  readonly verifier: string | undefined;
  /** Where the callback returns to (FR-011, already checked). */
  readonly returnTo: string;
  readonly startedAt: number;
}

export type EndReason = 'disconnect' | 'signed-out' | 'idle' | 'absolute' | 'cap' | 'new-sign-in';

export const IDLE_MS = 30 * 60 * 1000;
export const ABSOLUTE_MS = 8 * 60 * 60 * 1000;
export const PENDING_MS = 10 * 60 * 1000;
export const SWEEP_MS = 60 * 1000;
const MAX_SESSIONS = 10_000;
const MAX_PENDING = 10_000;
const PENDING_PER_BROWSER = 5;

/** A new identifier or `state`: 32 random bytes, base64url (256 bits). */
function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Equal strings, compared in constant time for their length. */
function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export interface StoreOptions {
  /** Called once for every session that ends, after it has left the store. */
  onEnd: (session: Session, reason: EndReason) => void;
  now?: () => number;
  maxSessions?: number;
  maxPending?: number;
}

export function createSessionStore(options: StoreOptions) {
  const now = options.now ?? Date.now;
  const maxSessions = options.maxSessions ?? MAX_SESSIONS;
  const maxPending = options.maxPending ?? MAX_PENDING;
  /** In order of last use, the least recent first. */
  const sessions = new Map<string, Session>();
  /** By the pending cookie's identifier: that browser's sign-ins, the oldest first. */
  const pendings = new Map<string, Pending[]>();
  let pendingCount = 0;

  function end(id: string, reason: EndReason) {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    // A failure here must not stop a sweep, a sign-in or the process: the
    // session is gone either way, and the log names no session or iD.
    try {
      options.onEnd(session, reason);
    } catch {
      console.error(`[ORCID] ending a session (${reason}) failed`);
    }
  }

  /** Why a session is over now, if it is. */
  function expired(session: Session): EndReason | undefined {
    const at = now();
    if (at - session.signedInAt >= ABSOLUTE_MS) return 'absolute';
    if (!session.jobRunning && at - session.lastSeenAt >= IDLE_MS) return 'idle';
    return undefined;
  }

  /** Drops the oldest pending sign-in of all, past the cap. */
  function dropOldestPending() {
    let oldest: { browser: string; startedAt: number } | undefined;
    for (const [browser, list] of pendings) {
      const first = list[0];
      if (first && (!oldest || first.startedAt < oldest.startedAt))
        oldest = { browser, startedAt: first.startedAt };
    }
    if (!oldest) return;
    const list = pendings.get(oldest.browser) ?? [];
    list.shift();
    pendingCount--;
    if (list.length === 0) pendings.delete(oldest.browser);
  }

  /** Ends every session past a limit, though its browser never returns (FR-016). */
  function sweep() {
    for (const session of [...sessions.values()]) {
      const reason = expired(session);
      if (reason) end(session.id, reason);
    }
    const cutoff = now() - PENDING_MS;
    for (const [browser, list] of pendings) {
      const live = list.filter((one) => one.startedAt > cutoff);
      pendingCount -= list.length - live.length;
      if (live.length === 0) pendings.delete(browser);
      else pendings.set(browser, live);
    }
  }

  return {
    /**
     * A new pending sign-in for the browser whose pending cookie names
     * `browser` (a new identifier when it has none or an unknown one): at
     * most five a browser, the oldest dropped, and at most `maxPending` in
     * all. Returns the browser's pending identifier and the new `state`.
     */
    startPending(
      browser: string | undefined,
      sign: { verifier: string | undefined; returnTo: string }
    ): { browser: string; state: string } {
      const id = browser && pendings.has(browser) ? browser : randomToken();
      const list = pendings.get(id) ?? [];
      const cutoff = now() - PENDING_MS;
      const live = list.filter((one) => one.startedAt > cutoff);
      pendingCount -= list.length - live.length;
      if (live.length >= PENDING_PER_BROWSER) {
        live.shift();
        pendingCount--;
      }
      const state = randomToken();
      live.push({ state, verifier: sign.verifier, returnTo: sign.returnTo, startedAt: now() });
      pendingCount++;
      pendings.set(id, live);
      while (pendingCount > maxPending) dropOldestPending();
      return { browser: id, state };
    },

    /**
     * The pending sign-in this browser started with this `state`, once:
     * removed whether or not it is still within its ten minutes.
     */
    takePending(browser: string | undefined, state: string | undefined): Pending | undefined {
      if (!browser || !state) return undefined;
      const list = pendings.get(browser);
      if (!list) return undefined;
      const at = list.findIndex((one) => same(one.state, state));
      if (at < 0) return undefined;
      const [found] = list.splice(at, 1);
      pendingCount--;
      if (list.length === 0) pendings.delete(browser);
      return found && now() - found.startedAt < PENDING_MS ? found : undefined;
    },

    /** Whether the browser still has a pending sign-in (another tab's). */
    hasPending(browser: string | undefined): boolean {
      return browser !== undefined && pendings.has(browser);
    },

    /**
     * A new session under a new identifier (no fixation). The browser's
     * session before it, if any, ends first (`new-sign-in`), so its onEnd
     * runs before this one exists: a callback that moves a running job to
     * the new session (same iD, FR-008) does so after this returns, and sets
     * the new session's job flag. Past the cap, the least recently used
     * ends (`cap`).
     */
    create(
      signedIn: { orcid: string; name: string; token: string; browser?: string | undefined },
      replacing: string | undefined
    ): Session {
      if (replacing) end(replacing, 'new-sign-in');
      const at = now();
      const session: Session = {
        id: randomToken(),
        orcid: signedIn.orcid,
        name: signedIn.name,
        token: signedIn.token,
        signedInAt: at,
        lastSeenAt: at,
        jobRunning: false,
        browser: signedIn.browser,
      };
      sessions.set(session.id, session);
      while (sessions.size > maxSessions) {
        const [oldest] = sessions.keys();
        if (oldest === undefined) break;
        end(oldest, 'cap');
      }
      return session;
    },

    /** The live session by its identifier, its use noted; an expired one ends here. */
    use(id: string | undefined): Session | undefined {
      const session = id ? sessions.get(id) : undefined;
      if (!session) return undefined;
      const reason = expired(session);
      if (reason) {
        end(session.id, reason);
        return undefined;
      }
      session.lastSeenAt = now();
      sessions.delete(session.id);
      sessions.set(session.id, session);
      return session;
    },

    /** Ends a session (disconnect, ORCID's 401), if it is still there. */
    end,

    /**
     * Whether the session is still in the store and holds this token,
     * without noting a use or ending it: for a job or a request that waited
     * on ORCID or the graph, asking whether the token it started with is
     * still the session's (FR-008, FR-016).
     */
    holds(id: string, token: string): boolean {
      return sessions.get(id)?.token === token;
    },

    /** The session, if it is still in the store, without noting a use or ending it. */
    peek(id: string): Session | undefined {
      return sessions.get(id);
    },

    /**
     * Marks whether the session's job runs (FR-008). The job's end is not a
     * use: a page that watches the job polls it, and each poll is one. A
     * session past its idle limit with no polling ends at the next sweep,
     * its token revoked then (C45).
     */
    setJobRunning(id: string, running: boolean) {
      const session = sessions.get(id);
      if (session) session.jobRunning = running;
    },

    sweep,

    /** Sweeps once a minute until the returned function is called. */
    startSweeping(): () => void {
      const timer = setInterval(sweep, SWEEP_MS);
      timer.unref();
      return () => clearInterval(timer);
    },

    get size() {
      return { sessions: sessions.size, pending: pendingCount };
    },
  };
}

/**
 * The two cookies' names and whether they are Secure, from the site's
 * origin (FR-009): behind nginx every connection is from loopback, so the
 * connection cannot decide. An http development site drops `__Host-`,
 * which browsers accept only with Secure.
 */
export function cookieNames(siteOrigin: string) {
  const secure = URL.canParse(siteOrigin) && new URL(siteOrigin).protocol === 'https:';
  const prefix = secure ? '__Host-' : '';
  return {
    session: `${prefix}reactome_orcid`,
    pending: `${prefix}reactome_orcid_pending`,
    secure,
  };
}

function cookie(name: string, value: string, secure: boolean, maxAge?: number): string {
  return [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
    ...(maxAge === undefined ? [] : [`Max-Age=${String(maxAge)}`]),
  ].join('; ');
}

/** Set-Cookie for a session: the identifier only, for the browser's session. */
export function sessionCookie(siteOrigin: string, id: string): string {
  const names = cookieNames(siteOrigin);
  return cookie(names.session, id, names.secure);
}

/** Set-Cookie for the browser's pending sign-ins: ten minutes. */
export function pendingCookie(siteOrigin: string, id: string): string {
  const names = cookieNames(siteOrigin);
  return cookie(names.pending, id, names.secure, PENDING_MS / 1000);
}

/** Set-Cookie that clears the session's or the pending sign-ins' cookie. */
export function clearCookie(siteOrigin: string, which: 'session' | 'pending'): string {
  const names = cookieNames(siteOrigin);
  return cookie(names[which], '', names.secure, 0);
}

/** One cookie's value from a Cookie header, or undefined. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

/** Every ORCID answer is the caller's own: never kept by a cache (C22). */
export function noStore(response: { setHeader(name: string, value: string): unknown }) {
  response.setHeader('Cache-Control', 'no-store');
}
