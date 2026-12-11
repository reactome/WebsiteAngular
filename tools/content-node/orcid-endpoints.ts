/**
 * The ORCID endpoints (spec 031, contracts/endpoints.md): the site's own,
 * not the ContentService's, so an Express router of their own rather than a
 * list in the registry. The server mounts it, through the registry, beside
 * `/ContentService` and outside its CORS, for `/orcid` and the callback at
 * `/content/orcid/callback` (T011).
 *
 * Every answer is `Cache-Control: no-store` (C22). Every POST whose `Origin`
 * is not the site's is refused before anything else is looked at (C8). And
 * every error, the router's own or Express's (a body over 1 KB, malformed
 * JSON), is answered here as an `OrcidError`: none reaches the service's
 * ContentService envelope (C47).
 */
import express from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { orcidSettings } from './settings.ts';
import {
  clearCookie,
  cookieNames,
  createSessionStore,
  noStore,
  pendingCookie,
  readCookie,
  sessionCookie,
} from './sessions.ts';
import type { Session } from './sessions.ts';
import { exchangeCode, listWorks, revokeToken } from './orcid-client.ts';
import { read } from './graph.ts';
import { personEvents, personWhere } from './person-lists.ts';
import type { PersonEventLabel, PersonRole } from './person-lists.ts';
import { createJobStore } from './orcid-jobs.ts';
import { claimedEvents, toWork } from './orcid-works.ts';
import { recordClaimed, recordRemoved } from './orcid-claim-log.ts';
import type {
  OrcidClaimRequest,
  OrcidError,
  OrcidErrorCode,
  OrcidList,
  OrcidStatus,
  OrcidWork,
} from '../../projects/contract/orcid.ts';

/** The callback's path: the address ORCID's clients have registered. */
const CALLBACK = '/content/orcid/callback';

/** What each error says: fit to show, never ORCID's words or a stack. */
const MESSAGES: Record<OrcidErrorCode, string> = {
  'orcid.disabled': 'Claiming works with ORCID is not available on this site.',
  'orcid.signed-out': 'Your ORCID sign-in has ended; please sign in again.',
  'orcid.origin': 'This request did not come from the Reactome site.',
  'orcid.bad-request': 'The request was not understood.',
  'orcid.too-large': 'The request is too large.',
  'orcid.not-found': 'There is no such ORCID address.',
  'orcid.person-not-found': 'There is no such Person in Reactome.',
  'orcid.person-without-orcid': 'This Person page has no ORCID iD recorded.',
  'orcid.person-mismatch': 'You can claim works only on your own Person page.',
  'orcid.job-running': 'A claim or removal is already running for your ORCID record.',
  'orcid.no-job': 'Nothing has been claimed or removed in this sign-in.',
  'orcid.nothing-to-remove': 'Your ORCID record has no works that Reactome added.',
  'orcid.unavailable': 'ORCID did not answer; please try again later.',
  'orcid.too-long': 'ORCID took too long to answer; please try again later.',
  'orcid.failed': 'Something went wrong; please try again.',
};

/** The longest return the sign-in keeps: a longer one is the home page. */
const RETURN_LIMIT = 2048;

/** Methods that change nothing, and so need no Origin check. */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Whether a path is the router's: `/orcid`, anything under `/orcid/`, or
 * the callback, with or without its trailing slash. By case, as the
 * service routes.
 */
export function isOrcidPath(path: string): boolean {
  return (
    path === '/orcid' || path.startsWith('/orcid/') || path === CALLBACK || path === `${CALLBACK}/`
  );
}

/**
 * Where the callback may send the visitor back to (FR-011, C5): `raw`
 * resolved as a URL against the site's origin, used only when it has that
 * origin and is not an ORCID path, as its path, query and fragment;
 * otherwise the home page. The URL parser, not the string's first
 * characters, decides: `//x`, `/\x`, a tab, a scheme or `/./` before a
 * second slash cannot make it another site. The ORCID paths are compared
 * decoded and in any case, so `/%6Frcid/sign-in` and `/ORCID/` are refused
 * too.
 */
export function safeReturn(raw: string | undefined, siteOrigin: string): string {
  if (!raw || raw.length > RETURN_LIMIT) return '/';
  let url: URL;
  try {
    url = new URL(raw, `${siteOrigin}/`);
  } catch {
    return '/';
  }
  if (url.origin !== siteOrigin) return '/';
  // A path that starts `//` is another host as a Location, whatever origin
  // it was resolved under (`/.//x` resolves to the pathname `//x`).
  if (url.pathname.startsWith('//')) return '/';
  let decoded: string;
  try {
    // Repeated slashes merged, as nginx merges them before it matches a
    // location: `/content//orcid/callback` is the callback there.
    decoded = decodeURIComponent(url.pathname)
      .toLowerCase()
      .replace(/\/{2,}/g, '/');
  } catch {
    return '/';
  }
  if (decoded === '/orcid' || decoded.startsWith('/orcid/') || decoded.startsWith(CALLBACK))
    return '/';
  return url.pathname + url.search + url.hash;
}

/** How a sign-in ended, as the callback tells the page (endpoints.md §3). */
type Outcome =
  { orcid: 'signed-in' | 'declined' } | { orcid: 'failed'; reason: 'state' | 'exchange' | 'scope' };

/**
 * The callback's Location: the sign-in's return, already checked, with
 * `orcid` (and `reason`) set in its query by the URL parser, replacing any
 * already there, before its fragment (FR-011, C5). A path, so the browser
 * stays on the site it is on.
 */
export function returnWith(returnTo: string, siteOrigin: string, outcome: Outcome): string {
  const url = new URL(returnTo, `${siteOrigin}/`);
  url.searchParams.delete('orcid');
  url.searchParams.delete('reason');
  url.searchParams.set('orcid', outcome.orcid);
  if ('reason' in outcome) url.searchParams.set('reason', outcome.reason);
  return url.pathname + url.search + url.hash;
}

/** One query parameter, when it was given once: a repeated one is none. */
function single(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

/** Each list a claim may name: the Person page's query for it (FR-012). */
const LISTS: Record<OrcidList, readonly [PersonRole, PersonEventLabel]> = {
  'authored-pathways': ['authored', 'Pathway'],
  'reviewed-pathways': ['reviewed', 'Pathway'],
  'authored-reactions': ['authored', 'ReactionLikeEvent'],
  'reviewed-reactions': ['reviewed', 'ReactionLikeEvent'],
};
const isList = (value: unknown): value is OrcidList =>
  typeof value === 'string' && Object.hasOwn(LISTS, value);

/**
 * A claim's body, when it is one (endpoints.md §5): exactly `person`, a
 * dbId, and `lists`, a non-empty subset of the four, each once.
 */
function claimRequest(body: unknown): OrcidClaimRequest | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  const { person, lists, ...rest } = body as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return undefined;
  if (typeof person !== 'number' || !Number.isSafeInteger(person) || person < 1) return undefined;
  if (!Array.isArray(lists) || lists.length === 0 || !lists.every(isList)) return undefined;
  if (new Set(lists).size !== lists.length) return undefined;
  return { person, lists };
}

/**
 * The Person by dbId, and their ORCID iD if they have one; undefined when
 * there is no such Person. Only what the claim's checks need, not the
 * Person's whole graph.
 */
async function claimedPerson(dbId: number): Promise<{ orcid: string | undefined } | undefined> {
  // The Person matched by dbId as every person lookup matches them.
  const match = personWhere(String(dbId));
  if (!match) return undefined;
  const [row] = await read<{ orcid: string | null }>(
    `MATCH (${match.anchor}) WHERE ${match.where} RETURN n.orcidId AS orcid`,
    match.params
  );
  if (!row) return undefined;
  return {
    orcid: typeof row.orcid === 'string' && row.orcid.trim() ? row.orcid.trim() : undefined,
  };
}

/** The session identifier the request's cookie names, if any. */
function sessionIdOf(request: express.Request, siteOrigin: string): string | undefined {
  return readCookie(request.get('Cookie'), cookieNames(siteOrigin).session);
}

/** Answers an `OrcidError`. */
function fail(response: express.Response, status: number, code: OrcidErrorCode) {
  const body: OrcidError = { status, code, message: MESSAGES[code] };
  noStore(response);
  response.status(status).json(body);
}

/** A PKCE verifier and its S256 challenge (R4). */
function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

/** A failure Express's body reader raised: its `type` and status. */
function bodyFailure(failure: unknown): { type: string; status: number } | undefined {
  if (typeof failure !== 'object' || failure === null) return undefined;
  const { type, status } = failure as { type?: unknown; status?: unknown };
  return typeof type === 'string' && typeof status === 'number' ? { type, status } : undefined;
}

/**
 * The router. Settings are read once, when it is made: the feature is on or
 * off for the life of the process, as the start-up line says.
 */
export function orcidRouter() {
  const orcid = orcidSettings();
  const router = express.Router({ caseSensitive: true });
  const store = createSessionStore({
    // A session's token is revoked when it ends, unless a running job
    // holds that token: the job revokes it when it ends (FR-008, FR-016).
    onEnd: (session) => {
      if (session.browser !== undefined && signedInBy.get(session.browser) === session.id)
        signedInBy.delete(session.browser);
      if (!jobs.holdsToken(session.token)) void revokeToken(session.token);
    },
  });
  /**
   * The session each browser's pending cookie last signed in (the session
   * records its browser too, for its end to drop the entry), so
   * a callback can end it. Two tabs' sign-ins race: each callback reads the
   * session cookie before its exchange, so the second never sees the
   * session the first created, which would be left in no browser with a
   * live token until the idle sweep. An entry goes when its session ends.
   */
  const signedInBy = new Map<string, string>();
  const jobs = createJobStore({ sessions: store, revoke: (token) => void revokeToken(token) });
  if (orcid.enabled) {
    store.startSweeping();
    jobs.startSweeping();
  }

  router.use((_request, response, next) => {
    noStore(response);
    next();
  });

  // First, before any session or body is looked at (C8): every POST, and
  // any other method that is not GET, HEAD or OPTIONS, so a route added
  // later cannot miss it. With the feature off there is no site origin to
  // match and nothing to protect: the routes answer orcid.disabled (C16).
  router.use((request, response, next) => {
    if (!orcid.enabled || SAFE_METHODS.has(request.method)) return next();
    if (request.get('Origin') !== orcid.siteOrigin) return fail(response, 403, 'orcid.origin');
    next();
  });

  // Whether the feature is on, and who is signed in (endpoints.md §1): a
  // use of the session, so an expired one ends here. Never an error but 500.
  router.get('/orcid/status', (request, response) => {
    if (!orcid.enabled) {
      const off: OrcidStatus = { enabled: false, signedIn: false };
      response.json(off);
      return;
    }
    const session = store.use(sessionIdOf(request, orcid.siteOrigin));
    if (!session) {
      const out: OrcidStatus = { enabled: true, signedIn: false };
      response.json(out);
      return;
    }
    const status: OrcidStatus = {
      enabled: true,
      signedIn: true,
      orcid: session.orcid,
      // At the ORCID signed in with: the sandbox's record on a test site (T032).
      record: `${orcid.authBase}/${session.orcid}`,
      name: session.name,
      // Only to the mapped iD's own session (FR-022, C44); never beside
      // production, which orcidSettings refuses.
      ...(orcid.testPerson?.orcid === session.orcid ? { testPerson: orcid.testPerson.dbId } : {}),
    };
    response.json(status);
  });

  // Ends the session and revokes Reactome's access at ORCID (endpoints.md
  // §4, FR-016): the store's onEnd revokes, not waited on. 204 also with no
  // session; 409 while its job runs (C14), which revokes when it ends.
  router.post('/orcid/disconnect', (request, response) => {
    if (!orcid.enabled) return fail(response, 404, 'orcid.disabled');
    const session = store.use(sessionIdOf(request, orcid.siteOrigin));
    if (session?.jobRunning) return fail(response, 409, 'orcid.job-running');
    if (session) store.end(session.id, 'disconnect');
    response.setHeader('Set-Cookie', clearCookie(orcid.siteOrigin, 'session'));
    response.status(204).end();
  });

  // A claim (endpoints.md §5). The checks in the contract's order: the
  // origin (the module's, first), the session, the body -- read only
  // after the session, so a stranger's body is never parsed -- a job
  // already running, then the Person.
  router.post(
    '/orcid/claim',
    (request, response, next) => {
      if (!orcid.enabled) return fail(response, 404, 'orcid.disabled');
      const session = store.use(sessionIdOf(request, orcid.siteOrigin));
      if (!session) return fail(response, 401, 'orcid.signed-out');
      response.locals['session'] = session;
      next();
    },
    express.json({ limit: '1kb' }),
    async (request, response) => {
      // The first handler answered orcid.disabled: the feature is on here,
      // and this only narrows the settings' type.
      if (!orcid.enabled) return fail(response, 404, 'orcid.disabled');
      const session = response.locals['session'] as Session;
      const claim = claimRequest(request.body);
      if (!claim) return fail(response, 400, 'orcid.bad-request');
      if (jobs.running(session)) return fail(response, 409, 'orcid.job-running');
      const person = await claimedPerson(claim.person);
      if (!person) return fail(response, 404, 'orcid.person-not-found');
      if (!person.orcid) return fail(response, 403, 'orcid.person-without-orcid');
      // The iD a claim writes to is always the session's (FR-013); the
      // test mapping is honoured only beside the sandbox or the stub.
      const mapped =
        orcid.testPerson?.orcid === session.orcid && orcid.testPerson.dbId === claim.person;
      if (!mapped && person.orcid.toUpperCase() !== session.orcid.toUpperCase())
        return fail(response, 403, 'orcid.person-mismatch');

      // The chosen lists in the page's order, whatever order they came in.
      const chosen = (Object.keys(LISTS) as OrcidList[]).filter((list) =>
        claim.lists.includes(list)
      );
      const lists = await Promise.all(
        chosen.map(async (list) => {
          const [role, label] = LISTS[list];
          return { list, events: await personEvents(String(claim.person), role, label) };
        })
      );
      const works = claimedEvents(lists).map((one) => toWork(one, orcid.workSiteOrigin));
      // The lists took a while. The session may have ended meanwhile
      // (disconnected in another tab, a new sign-in): nothing is sent on a
      // token whose revocation is already on its way (FR-016). And another
      // request may have started a job.
      if (!store.holds(session.id, session.token)) return fail(response, 401, 'orcid.signed-out');
      // Each batch's added works go to the claim log as it is answered
      // (FR-023, FR-036); the iD is the session's, read now, not later.
      const orcidId = session.orcid;
      const job = jobs.startClaim(session, works, (added) =>
        recordClaimed(orcid.claimLog, orcidId, added)
      );
      if (!job) return fail(response, 409, 'orcid.job-running');
      response.status(202).json(job);
    }
  );

  // The browser's running or last job (endpoints.md §7), kept apart from
  // its session: after ORCID's 401 ended the session, the page still reads
  // the count.
  router.get('/orcid/job', (request, response) => {
    if (!orcid.enabled) return fail(response, 404, 'orcid.disabled');
    const id = sessionIdOf(request, orcid.siteOrigin);
    const session = store.use(id);
    const job = id === undefined ? undefined : jobs.get(id);
    if (job) {
      response.json(job);
      return;
    }
    if (session) return fail(response, 404, 'orcid.no-job');
    fail(response, 401, 'orcid.signed-out');
  });

  // The works Reactome added to the signed-in record (endpoints.md §8,
  // C21): ORCID's list narrowed to Reactome's client and to OrcidWork, never
  // passed through, and only ever the session's own record. The old module
  // took an iD in the path and answered ORCID's whole list.
  router.get('/orcid/works', async (request, response) => {
    if (!orcid.enabled) return fail(response, 404, 'orcid.disabled');
    const session = store.use(sessionIdOf(request, orcid.siteOrigin));
    if (!session) return fail(response, 401, 'orcid.signed-out');
    const works = await listWorks(session.orcid, session.token);
    if (!Array.isArray(works)) {
      if (works.failure === 'signed-out') {
        // ORCID no longer takes the token: this session ends (FR-008). If
        // it ended meanwhile, nothing does: a sign-in that replaced it in
        // the browser has an identifier of its own.
        store.end(session.id, 'signed-out');
        return fail(response, 401, 'orcid.signed-out');
      }
      return works.failure === 'too-long'
        ? fail(response, 504, 'orcid.too-long')
        : fail(response, 502, 'orcid.unavailable');
    }
    response.json(works satisfies OrcidWork[]);
  });

  // Removes the works Reactome added (endpoints.md §6, FR-042): the works
  // are the ones `works` lists, read now from the session's own record, so
  // what the page counted is what is removed. Each removed work goes to the
  // claim log as it is removed (C42).
  router.post('/orcid/remove', async (request, response) => {
    if (!orcid.enabled) return fail(response, 404, 'orcid.disabled');
    const session = store.use(sessionIdOf(request, orcid.siteOrigin));
    if (!session) return fail(response, 401, 'orcid.signed-out');
    if (jobs.running(session)) return fail(response, 409, 'orcid.job-running');
    const works = await listWorks(session.orcid, session.token);
    if (!Array.isArray(works)) {
      if (works.failure === 'signed-out') {
        store.end(session.id, 'signed-out');
        return fail(response, 401, 'orcid.signed-out');
      }
      return works.failure === 'too-long'
        ? fail(response, 504, 'orcid.too-long')
        : fail(response, 502, 'orcid.unavailable');
    }
    if (works.length === 0) return fail(response, 404, 'orcid.nothing-to-remove');
    // As a claim's lists: the session may have ended while ORCID answered.
    if (!store.holds(session.id, session.token)) return fail(response, 401, 'orcid.signed-out');
    const orcidId = session.orcid;
    const job = jobs.startRemove(session, works, (removed) =>
      recordRemoved(orcid.claimLog, orcidId, removed)
    );
    if (!job) return fail(response, 409, 'orcid.job-running');
    response.status(202).json(job);
  });

  router.get('/orcid/sign-in', (request, response) => {
    if (!orcid.enabled) return fail(response, 404, 'orcid.disabled');
    const raw = request.query['return'];
    const returnTo = safeReturn(typeof raw === 'string' ? raw : undefined, orcid.siteOrigin);
    const { verifier, challenge } = pkce();
    const names = cookieNames(orcid.siteOrigin);
    const { browser, state } = store.startPending(
      readCookie(request.get('Cookie'), names.pending),
      { verifier, returnTo }
    );
    const authorize = new URL(`${orcid.authBase}/oauth/authorize`);
    authorize.search = new URLSearchParams({
      client_id: orcid.clientId,
      response_type: 'code',
      scope: '/activities/update',
      redirect_uri: orcid.redirectUri,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    }).toString();
    response.setHeader('Set-Cookie', pendingCookie(orcid.siteOrigin, browser));
    response.status(302).location(authorize.href).end();
  });

  // ORCID's return (endpoints.md §3): always a 302 back to the site, never
  // ORCID's words or the code, and no Referer for the code to leak through.
  router.get(CALLBACK, async (request, response) => {
    if (!orcid.enabled) return fail(response, 404, 'orcid.disabled');
    response.setHeader('Referrer-Policy', 'no-referrer');
    const names = cookieNames(orcid.siteOrigin);
    const cookies = request.get('Cookie');
    const back = (returnTo: string, outcome: Outcome) =>
      response
        .status(302)
        .location(returnWith(returnTo, orcid.siteOrigin, outcome))
        .end();

    // Single use whatever follows: the pending sign-in is gone once looked up.
    const browser = readCookie(cookies, names.pending);
    const pending = store.takePending(browser, single(request.query['state']));
    if (!pending) return back('/', { orcid: 'failed', reason: 'state' });
    const error = single(request.query['error']);
    if (error)
      return back(
        pending.returnTo,
        error === 'access_denied' ? { orcid: 'declined' } : { orcid: 'failed', reason: 'exchange' }
      );
    const code = single(request.query['code']);
    if (!code) return back(pending.returnTo, { orcid: 'failed', reason: 'exchange' });

    let exchanged: Awaited<ReturnType<typeof exchangeCode>>;
    try {
      exchanged = await exchangeCode(code, pending.verifier);
    } catch {
      console.error(`[ORCID] GET ${CALLBACK}: the exchange failed`);
      exchanged = { refused: 'exchange' };
    }
    if ('refused' in exchanged)
      return back(pending.returnTo, { orcid: 'failed', reason: exchanged.refused });

    // A new identifier (C3); the browser's session before it ends first,
    // its token revoked (C15). ORCID's name is taken as it comes, one word
    // or none (C38).
    const previous = readCookie(cookies, names.session);
    const earlier = browser === undefined ? undefined : signedInBy.get(browser);
    if (earlier !== undefined && earlier !== previous) store.end(earlier, 'new-sign-in');
    const session = store.create(
      { orcid: exchanged.orcid, name: exchanged.name, token: exchanged.token, browser },
      previous
    );
    if (browser !== undefined) signedInBy.set(browser, session.id);
    // A job running under the browser's session before moves to this one
    // when the iD is the same, so the page still shows it (FR-008).
    for (const before of [previous, earlier]) if (before !== undefined) jobs.move(before, session);
    // The pending cookie is cleared once no other tab's sign-in waits on it.
    response.setHeader('Set-Cookie', [
      sessionCookie(orcid.siteOrigin, session.id),
      ...(store.hasPending(browser) ? [] : [clearCookie(orcid.siteOrigin, 'pending')]),
    ]);
    back(pending.returnTo, { orcid: 'signed-in' });
  });

  // A path of the router's that no route answers.
  router.use((_request, response) => fail(response, 404, 'orcid.not-found'));

  router.use(
    (
      failure: unknown,
      request: express.Request,
      response: express.Response,
      // Express knows an error handler by its four parameters.
      _next: express.NextFunction
    ) => {
      if (response.headersSent) {
        response.end();
        return;
      }
      const body = bodyFailure(failure);
      if (body?.type === 'entity.too.large') return fail(response, 413, 'orcid.too-large');
      if (body && body.status >= 400 && body.status < 500)
        return fail(response, 400, 'orcid.bad-request');
      // The path only: the callback's query holds ORCID's code.
      console.error(`[ORCID] ${request.method} ${request.path} failed`);
      fail(response, 500, 'orcid.failed');
    }
  );

  /**
   * The iD of the request's live session, for the contact endpoint (FR-039):
   * only when the feature is on and the request's Origin is the site's own,
   * since the cookie also reaches the service from a sibling subdomain. A
   * use of the session, as any of its requests is.
   */
  const signedInOrcid = (request: express.Request): string | undefined => {
    if (!orcid.enabled || request.get('Origin') !== orcid.siteOrigin) return undefined;
    return store.use(sessionIdOf(request, orcid.siteOrigin))?.orcid;
  };

  return Object.assign(router, { signedInOrcid });
}
