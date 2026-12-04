/**
 * A stand-in for ORCID (spec 031 T006): its authorise page, token, revoke,
 * and the Member API's works (bulk add, list, single delete), on the
 * loopback interface only. The service's specs and the whole-flow test run
 * against it, so that no test reaches ORCID (FR-021).
 *
 * It accepts exactly what contracts/orcid-works.md says the service sends,
 * and refuses anything else (400, with which rule failed): a test that
 * passes against it has sent what that page says. It answers as ORCID does
 * where the service depends on it: a 409 for a work already in the record
 * (matched by its `other-id`), a 404 for a work already gone, a 401 for a
 * token it does not know or has revoked. Its accounts are placeholders;
 * nothing here is a real person's.
 *
 * Loading it does nothing: startStubOrcid() starts one.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type PlaceholderAccount, PLACEHOLDER_RESEARCHER } from './placeholders.ts';

/** A placeholder account (placeholders.ts). */
export type StubAccount = PlaceholderAccount;

/** One work in a record, as the stub keeps it. */
interface Held {
  putCode: number;
  clientId: string;
  stId: string;
  work: Record<string, unknown>;
  created: number;
  lastModified: number;
}

/** A failure the next API calls (works, not OAuth) answer instead of their own. */
export interface StubFailure {
  /** 401, 500 or any status; with `delayMs` alone, the call's own answer, late. */
  status?: number;
  delayMs?: number;
  /** How many calls it applies to; one unless given. */
  times?: number;
  /** How many calls answer as their own first; none unless given. */
  after?: number;
}

export interface StubOptions {
  clientId?: string;
  clientSecret?: string;
  /** The redirect URIs registered with the client; the service's callback. */
  redirectUris?: string[];
  /** The service's WORK_SITE_ORIGIN, which every link in a work must start with. */
  workOrigin?: string;
}

const PLACEHOLDER: StubAccount = PLACEHOLDER_RESEARCHER;
const SCOPE = '/activities/update';
const MEDIA = 'application/vnd.orcid+json';
const STABLE_ID = /^R-[A-Z]{3}-\d+$/;

/**
 * Why a work is not the one contracts/orcid-works.md describes, with its
 * links on the public site's origin (WORK_SITE_ORIGIN), or undefined.
 */
export function workProblem(work: unknown, workOrigin: string): string | undefined {
  const at = (value: unknown): Record<string, unknown> | undefined =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  const keys = (value: Record<string, unknown>, allowed: string[], required = allowed) =>
    Object.keys(value).every((key) => allowed.includes(key)) &&
    required.every((key) => key in value);
  const text = (value: unknown) => typeof value === 'string' && value !== '';
  const matches = (value: unknown, form: RegExp) => typeof value === 'string' && form.test(value);
  const valueOf = (value: unknown) => {
    const one = at(value);
    return one && keys(one, ['value']) ? one['value'] : undefined;
  };

  const w = at(work);
  if (!w) return 'a work is an object';
  const fields = ['title', 'short-description', 'type', 'url', 'external-ids', 'contributors'];
  if (!keys(w, [...fields, 'publication-date'], fields)) return 'a work has exactly its fields';

  const title = at(w['title']);
  if (!title || !keys(title, ['title']) || !text(valueOf(title['title'])))
    return 'title.title.value is text';
  const kind = w['short-description'];
  if (kind !== 'Pathway' && kind !== 'Reaction') return 'short-description is Pathway or Reaction';
  if (w['type'] !== 'data-set') return 'type is data-set';

  if ('publication-date' in w) {
    const date = at(w['publication-date']);
    if (
      !date ||
      !keys(date, ['year', 'month', 'day']) ||
      !matches(valueOf(date['year']), /^\d{4}$/) ||
      !matches(valueOf(date['month']), /^(?:0[1-9]|1[0-2])$/) ||
      !matches(valueOf(date['day']), /^(?:0[1-9]|[12]\d|3[01])$/)
    )
      return 'publication-date has a year, a month and a day';
  }

  const ids = at(w['external-ids']);
  const list = ids && keys(ids, ['external-id']) ? ids['external-id'] : undefined;
  if (!Array.isArray(list) || list.length < 1 || list.length > 2)
    return 'external-ids has one or two identifiers';
  const identifier = (value: unknown, type: string) => {
    const one = at(value);
    const fieldsOfId = [
      'external-id-type',
      'external-id-value',
      'external-id-url',
      'external-id-relationship',
    ];
    return one &&
      keys(one, fieldsOfId) &&
      one['external-id-type'] === type &&
      one['external-id-relationship'] === 'self' &&
      text(one['external-id-value']) &&
      text(valueOf(one['external-id-url']))
      ? {
          value: one['external-id-value'] as string,
          url: valueOf(one['external-id-url']) as string,
        }
      : undefined;
  };
  const own = identifier(list[0], 'other-id');
  if (!own || !STABLE_ID.test(own.value)) return 'the first identifier is the stable id, other-id';
  if (own.url !== `${workOrigin}/PathwayBrowser/#/${own.value}`)
    return "the stable id's address is the Pathway Browser's";
  if (list.length === 2) {
    const doi = identifier(list[1], 'doi');
    if (doi?.url !== `https://doi.org/${doi?.value ?? ''}`)
      return 'the second identifier is a doi, at doi.org';
    if (kind !== 'Pathway') return 'only a pathway has a doi';
  }
  const url = valueOf(w['url']);
  if (typeof url !== 'string' || url !== `${workOrigin}/content/detail/${own.value}`)
    return "url is the event's detail page";

  const contributors = at(w['contributors']);
  const people =
    contributors && keys(contributors, ['contributor']) ? contributors['contributor'] : undefined;
  const roles = (Array.isArray(people) ? (people as unknown[]) : []).map((entry) => {
    const person = at(entry);
    const attributes = at(person?.['contributor-attributes']);
    if (!person || !keys(person, ['contributor-attributes'])) return 'malformed';
    if (!attributes || !keys(attributes, ['contributor-sequence', 'contributor-role']))
      return 'malformed';
    const sequence = attributes['contributor-sequence'];
    const role = attributes['contributor-role'];
    return typeof sequence === 'string' && typeof role === 'string'
      ? `${sequence} ${role}`
      : 'malformed';
  });
  const allowed = ['first author', 'additional assignee', 'first author,additional assignee'];
  if (!allowed.includes(roles.join(',')))
    return 'contributors are an author, a reviewer (assignee), or both, in that order';
  return undefined;
}

/** A work's identifiers' values, the stable id first. */
function identifiers(work: Record<string, unknown>): string[] {
  const ids = work['external-ids'] as { 'external-id': { 'external-id-value': string }[] };
  return ids['external-id'].map((id) => id['external-id-value']);
}

/** Starts a stub ORCID on a loopback port of its own. */
export async function startStubOrcid(options: StubOptions = {}) {
  const clientId = options.clientId ?? 'APP-STUBCLIENT0000';
  const clientSecret = options.clientSecret ?? 'stub-secret';
  const redirectUris = options.redirectUris ?? [];
  const workOrigin = options.workOrigin ?? 'https://reactome.org';

  /** What the next sign-ins decide: approve as an account, or decline. */
  let decision: { approve: StubAccount } | { decline: true } = { approve: PLACEHOLDER };
  /** The scope the next token is granted; ORCID's own unless a test narrows it. */
  let grantScope = SCOPE;
  let failure: (StubFailure & { left: number; skip: number }) | undefined;
  let nextPutCode = 1000;
  const codes = new Map<
    string,
    { account: StubAccount; redirectUri: string; challenge: string | undefined; used: boolean }
  >();
  const tokens = new Map<string, { account: StubAccount; scope: string; revoked: boolean }>();
  /** Every refresh token issued: none is ever used, but the log audit (C18) looks for them. */
  const refreshTokens: string[] = [];
  /** Every PKCE verifier a token request carried: the log audit looks for them too. */
  const verifiers: string[] = [];
  const records = new Map<string, Held[]>();
  const tallies = { authorize: 0, token: 0, revoke: 0, add: 0, list: 0, delete: 0, refused: 0 };

  const json = (
    response: ServerResponse,
    status: number,
    body?: unknown,
    type = 'application/json'
  ) => {
    response.writeHead(status, { 'Content-Type': type });
    response.end(body === undefined ? '' : JSON.stringify(body));
  };
  const refuse = (response: ServerResponse, status: number, rule: string) => {
    tallies.refused++;
    json(response, status, { error: 'stub-refused', rule });
  };
  const read = (request: IncomingMessage) =>
    new Promise<string>((done, fail) => {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => (body += chunk));
      request.on('end', () => done(body));
      request.on('error', fail);
    });
  const recordOf = (orcid: string) => {
    let held = records.get(orcid);
    if (!held) records.set(orcid, (held = []));
    return held;
  };

  async function oauth(request: IncomingMessage, response: ServerResponse, url: URL) {
    if (request.method === 'GET' && url.pathname === '/oauth/authorize') {
      tallies.authorize++;
      const q = url.searchParams;
      if (q.get('client_id') !== clientId) return refuse(response, 400, 'client_id');
      if (q.get('response_type') !== 'code') return refuse(response, 400, 'response_type');
      if (q.get('scope') !== SCOPE) return refuse(response, 400, 'scope');
      const redirectUri = q.get('redirect_uri') ?? '';
      if (!redirectUris.includes(redirectUri)) return refuse(response, 400, 'redirect_uri');
      const state = q.get('state');
      if (!state) return refuse(response, 400, 'state');
      const challenge = q.get('code_challenge') ?? undefined;
      if (
        challenge !== undefined &&
        (q.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(challenge))
      )
        return refuse(response, 400, 'code_challenge (S256, 43 base64url characters)');
      const back = new URL(redirectUri);
      if ('decline' in decision) {
        back.searchParams.set('error', 'access_denied');
        back.searchParams.set('error_description', 'User denied access');
      } else {
        const code = randomBytes(6).toString('base64url');
        codes.set(code, { account: decision.approve, redirectUri, challenge, used: false });
        back.searchParams.set('code', code);
      }
      back.searchParams.set('state', state);
      response.writeHead(302, { Location: back.href });
      return response.end();
    }
    if (request.method !== 'POST') return refuse(response, 405, 'method');
    if (request.headers['content-type'] !== 'application/x-www-form-urlencoded')
      return refuse(response, 415, 'form');
    const form = new URLSearchParams(await read(request));
    if (form.get('client_id') !== clientId || form.get('client_secret') !== clientSecret)
      return json(response, 401, { error: 'invalid_client' });

    if (url.pathname === '/oauth/token') {
      tallies.token++;
      if (form.get('grant_type') !== 'authorization_code')
        return refuse(response, 400, 'grant_type');
      const found = codes.get(form.get('code') ?? '');
      if (!found || found.used) return json(response, 400, { error: 'invalid_grant' });
      found.used = true;
      if (form.get('redirect_uri') !== found.redirectUri)
        return json(response, 400, { error: 'invalid_grant' });
      const verifier = form.get('code_verifier');
      if (verifier) verifiers.push(verifier);
      if (found.challenge !== undefined) {
        const hashed = verifier ? createHash('sha256').update(verifier).digest('base64url') : '';
        if (hashed !== found.challenge) return json(response, 400, { error: 'invalid_grant' });
      } else if (verifier !== null)
        return refuse(response, 400, 'code_verifier without a challenge');
      const token = randomBytes(9).toString('base64url');
      tokens.set(token, { account: found.account, scope: grantScope, revoked: false });
      const refreshToken = randomBytes(9).toString('base64url');
      refreshTokens.push(refreshToken);
      return json(response, 200, {
        access_token: token,
        token_type: 'bearer',
        refresh_token: refreshToken,
        expires_in: 631_138_518,
        scope: grantScope,
        name: found.account.name,
        orcid: found.account.orcid,
      });
    }
    if (url.pathname === '/oauth/revoke') {
      tallies.revoke++;
      const held = tokens.get(form.get('token') ?? '');
      if (held) held.revoked = true;
      return json(response, 200);
    }
    return refuse(response, 404, 'path');
  }

  async function api(request: IncomingMessage, response: ServerResponse, url: URL) {
    const match = /^\/v3\.0\/(\d{4}-\d{4}-\d{4}-\d{3}[\dX])\/(works|work\/(\d+))$/.exec(
      url.pathname
    );
    if (!match) return refuse(response, 404, 'path');
    // Every call is counted, a failed one too, so a test can tell what was sent after it.
    const call =
      match[2] === 'works'
        ? request.method === 'POST'
          ? 'add'
          : request.method === 'GET'
            ? 'list'
            : undefined
        : request.method === 'DELETE'
          ? 'delete'
          : undefined;
    if (!call) return refuse(response, 405, 'method');
    tallies[call]++;
    if (failure && failure.skip > 0) failure.skip--;
    else if (failure) {
      const now = failure;
      if (--now.left <= 0) failure = undefined;
      if (now.delayMs) await new Promise((done) => setTimeout(done, now.delayMs));
      if (now.status !== undefined)
        return json(response, now.status, { 'response-code': now.status });
    }
    const bearer = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1] ?? '';
    const held = tokens.get(bearer);
    const orcid = match[1] ?? '';
    if (!held || held.revoked || held.account.orcid !== orcid)
      return json(response, 401, { error: 'invalid_token' });
    if (!held.scope.split(' ').includes(SCOPE))
      return json(response, 403, { error: 'insufficient_scope' });
    if (request.headers.accept !== 'application/json') return refuse(response, 406, 'accept');
    const record = recordOf(orcid);

    if (call === 'add') {
      if (request.headers['content-type'] !== MEDIA) return refuse(response, 415, 'media type');
      let body: unknown;
      try {
        body = JSON.parse(await read(request));
      } catch {
        return refuse(response, 400, 'JSON');
      }
      const parsed =
        body && typeof body === 'object' && !Array.isArray(body)
          ? (body as Record<string, unknown>)
          : {};
      const bulk = parsed['bulk'];
      if (Object.keys(parsed).length !== 1 || !Array.isArray(bulk))
        return refuse(response, 400, 'a body of {"bulk":[…]}');
      if (bulk.length < 1 || bulk.length > 100) return refuse(response, 400, '1 to 100 works');
      const items = bulk as unknown[];
      for (const item of items) {
        const entry =
          item && typeof item === 'object' ? (item as Record<string, unknown>) : undefined;
        const problem =
          entry && Object.keys(entry).length === 1 && 'work' in entry
            ? workProblem(entry['work'], workOrigin)
            : 'an item is {"work":…}';
        if (problem) return refuse(response, 400, problem);
      }
      const answers = items.map((item) => {
        const work = (item as { work: Record<string, unknown> }).work;
        const stId = identifiers(work)[0] ?? '';
        // ORCID matches a work to one its source already added by any of its identifiers.
        const sent = new Set(identifiers(work));
        const mine = record.filter((one) => one.clientId === clientId);
        if (mine.some((one) => identifiers(one.work).some((value) => sent.has(value))))
          return { error: { 'response-code': 409, 'developer-message': 'stub: already present' } };
        const now = Date.now();
        const one: Held = {
          putCode: nextPutCode++,
          clientId,
          stId,
          work,
          created: now,
          lastModified: now,
        };
        record.push(one);
        return {
          work: {
            ...work,
            'put-code': one.putCode,
            'created-date': { value: now },
            'last-modified-date': { value: now },
          },
        };
      });
      return json(response, 200, { bulk: answers }, MEDIA);
    }
    if (call === 'list') {
      // ORCID groups the works that share an identifier, from every source.
      const groups = new Map<string, Held[]>();
      for (const one of record) groups.set(one.stId, [...(groups.get(one.stId) ?? []), one]);
      return json(response, 200, {
        group: [...groups.values()].map((works) => ({
          'work-summary': works.map((one) => ({
            'put-code': one.putCode,
            type: one.work['type'],
            title: one.work['title'],
            url: one.work['url'],
            'external-ids': one.work['external-ids'],
            'created-date': { value: one.created },
            'last-modified-date': { value: one.lastModified },
            source: { 'source-client-id': { path: one.clientId } },
          })),
        })),
      });
    }
    // The one call left: a delete.
    const putCode = Number(match[3]);
    const at = record.findIndex((one) => one.putCode === putCode);
    const found = record[at];
    if (!found) return json(response, 404, { 'response-code': 404 });
    if (found.clientId !== clientId) return json(response, 403, { 'response-code': 403 });
    record.splice(at, 1);
    response.writeHead(204);
    return response.end();
  }

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://stub.invalid');
    const handle = url.pathname.startsWith('/oauth/') ? oauth : api;
    handle(request, response, url).catch(() => {
      if (!response.headersSent) json(response, 500, { error: 'stub' });
      else response.destroy();
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    /** The address to give as both ORCID_AUTH_BASE and ORCID_API_BASE. */
    base,
    clientId,
    clientSecret,
    tallies,
    /** The next sign-ins approve as this account (the placeholder unless given). */
    approveAs(account: StubAccount = PLACEHOLDER) {
      decision = { approve: account };
    },
    /** The next sign-ins are declined. */
    decline() {
      decision = { decline: true };
    },
    /** The next tokens are granted this scope instead of `/activities/update`. */
    grant(scope: string) {
      grantScope = scope;
    },
    /**
     * Every code, token and refresh token the stub has issued, used or not,
     * and every PKCE verifier it was sent:
     * the strings the log audit (C18) and the answers' scan (C4) look for.
     */
    issued() {
      return {
        codes: [...codes.keys()],
        tokens: [...tokens.keys()],
        refreshTokens: [...refreshTokens],
        verifiers: [...verifiers],
      };
    },
    /** The next API calls (after `after` of them) fail as given. */
    fail(next: StubFailure) {
      const left = next.times ?? 1;
      failure = left > 0 ? { ...next, left, skip: next.after ?? 0 } : undefined;
    },
    /** Puts a work from another source in a record, as ORCID records hold them. */
    holdOthers(orcid: string, stId: string, otherClient = 'APP-OTHERSOURCE000') {
      const now = Date.now();
      recordOf(orcid).push({
        putCode: nextPutCode++,
        clientId: otherClient,
        stId,
        work: {
          type: 'journal-article',
          title: { title: { value: 'Another source' } },
          'external-ids': {
            'external-id': [
              {
                'external-id-type': 'other-id',
                'external-id-value': stId,
                'external-id-relationship': 'self',
              },
            ],
          },
        },
        created: now,
        lastModified: now,
      });
    },
    /** The record's works, as the stub holds them. */
    record(orcid: string): readonly Held[] {
      return records.get(orcid) ?? [];
    },
    /** Whether a token is known and not revoked. */
    live(token: string) {
      const held = tokens.get(token);
      return Boolean(held && !held.revoked);
    },
    close() {
      server.closeAllConnections();
      return new Promise<void>((done) => server.close(() => done()));
    },
  };
}
