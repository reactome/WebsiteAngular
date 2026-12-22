/**
 * Every call the content service makes to ORCID (spec 031,
 * contracts/orcid-works.md): the token exchange, revoking a token, adding
 * works in bulk, listing the record's works and deleting one.
 *
 * Each call reads the settings when made, and is refused before anything is
 * sent unless the feature is on (orcidSettings: FR-020's allowlist); every
 * address is built from the two configured hosts. Under the unit specs it is
 * refused too unless the host is the loopback stub's (FR-021, C17), so a spec
 * pointed at ORCID fails without a request. Certificates are verified by
 * name, fetch's default; each call has ORCID_TIMEOUT_MS (30 s). Nothing ORCID
 * sends or is sent is logged: only a status, by code.
 */
import type { OrcidWork } from '../../projects/contract/orcid.ts';
import { ORCID_ID, orcidSettings, settings } from './settings.ts';
import { isTimeoutError } from './timeout-error.ts';

/** One work as sent to ORCID (contracts/orcid-works.md, "One work"). */
export interface Work {
  title: { title: { value: string } };
  'short-description': 'Pathway' | 'Reaction';
  type: 'data-set';
  'publication-date'?: {
    year: { value: string };
    month: { value: string };
    day: { value: string };
  };
  url: { value: string };
  'external-ids': {
    'external-id': {
      'external-id-type': 'other-id' | 'doi';
      'external-id-value': string;
      'external-id-url': { value: string };
      'external-id-relationship': 'self';
    }[];
  };
  contributors: {
    contributor: {
      'contributor-attributes': {
        'contributor-sequence': 'first' | 'additional';
        'contributor-role': 'author' | 'assignee';
      };
    }[];
  };
}

/** What ended a call before an answer could be used: a job's `stoppedBecause`, unprefixed. */
export interface Failure {
  failure: 'signed-out' | 'unavailable' | 'too-long';
}

/** One work's outcome in a bulk add, in the order sent. */
export type BulkItem =
  | { outcome: 'added'; putCode: number; createdDate: string; lastModifiedDate: string }
  | { outcome: 'already-present' }
  | { outcome: 'failed' };

/** At most this many works in one bulk add (ORCID's limit). */
export const BULK_LIMIT = 100;

const MEDIA = 'application/vnd.orcid+json';
const LOOPBACK_HOST = /^(?:127\.0\.0\.1|\[::1\])$/;

/** The settings, or the refusal: the client never calls an ORCID the rule has not allowed. */
function configured() {
  const orcid = orcidSettings();
  if (!orcid.enabled) throw new Error(`ORCID client: the feature is off (${orcid.problem})`);
  return orcid;
}

/**
 * fetch, with the time limit. Every address is built from the configured
 * bases (configured(), record()), so no call names another host. A timeout
 * is `too-long`; no answer at all, `unavailable`.
 */
async function call(url: URL, init: RequestInit): Promise<Response | Failure> {
  if (process.env['VITEST'] && !LOOPBACK_HOST.test(url.hostname))
    throw new Error('ORCID client: a spec may reach only the loopback stub (FR-021)');
  try {
    return await fetch(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(settings.orcidTimeoutMs()),
    });
  } catch (error) {
    return { failure: isTimeoutError(error) ? 'too-long' : 'unavailable' };
  }
}

/** An answer's status as a failure, when it is one a job stops at. */
function stopping(response: Response): Failure | undefined {
  if (response.status === 401) return { failure: 'signed-out' };
  if (response.status >= 500 || response.status === 429) return { failure: 'unavailable' };
  return undefined;
}

/** Lets go of a body nothing reads, so it does not hold the connection. */
async function discard(response: Response) {
  await response.body?.cancel().catch(() => {});
}

/**
 * The body as JSON: undefined when it is not JSON, and `too-long` when the
 * time limit, which covers the body too, runs out while it is read.
 */
async function json(response: Response): Promise<{ value: unknown } | Failure> {
  try {
    return { value: await response.json() };
  } catch (error) {
    return isTimeoutError(error) ? { failure: 'too-long' } : { value: undefined };
  }
}

/** The path of a record's iD, refused unless it is one: nothing else is put in a path. */
function record(apiBase: string, iD: string, rest: string): URL {
  if (!ORCID_ID.test(iD)) throw new Error('ORCID client: not an ORCID iD');
  return new URL(`${apiBase}/v3.0/${iD}/${rest}`);
}

const bearer = (token: string) => ({
  Authorization: `Bearer ${token}`,
  Accept: 'application/json',
});

/** ORCID's dates are milliseconds since the epoch: ISO 8601, or empty. */
function isoDate(value: unknown): string {
  const date = new Date(typeof value === 'number' ? value : Number.NaN);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
const field = (value: unknown, ...names: string[]): unknown =>
  names.reduce((at: unknown, name) => object(at)[name], value);

/**
 * The token exchange (endpoints.md §3): the code for a token, with the PKCE
 * verifier when the sign-in sent a challenge. `exchange` when ORCID refuses
 * or does not answer as it should; `scope` when it granted less than
 * `/activities/update`. A refresh token is discarded on receipt (R5).
 */
export async function exchangeCode(
  code: string,
  verifier?: string
): Promise<{ token: string; orcid: string; name: string } | { refused: 'exchange' | 'scope' }> {
  const orcid = configured();
  const form = new URLSearchParams({
    client_id: orcid.clientId,
    client_secret: orcid.clientSecret,
    grant_type: 'authorization_code',
    code,
    redirect_uri: orcid.redirectUri,
  });
  if (verifier) form.set('code_verifier', verifier);
  const response = await call(new URL(`${orcid.authBase}/oauth/token`), {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  if ('failure' in response) return { refused: 'exchange' };
  if (response.status !== 200) {
    await discard(response);
    return { refused: 'exchange' };
  }
  const read = await json(response);
  if ('failure' in read) return { refused: 'exchange' };
  const body = read.value;
  const token = field(body, 'access_token');
  const iD = field(body, 'orcid');
  const scope = field(body, 'scope');
  const name = field(body, 'name');
  if (typeof token !== 'string' || !token) return { refused: 'exchange' };
  // A token refused for what came with it is revoked, not waited on: no
  // grant outlives the sign-in (FR-016), and ORCID lists Reactome among the
  // record's trusted organisations until every token is revoked.
  if (typeof iD !== 'string' || !ORCID_ID.test(iD)) {
    void revokeToken(token);
    return { refused: 'exchange' };
  }
  if (typeof scope !== 'string' || !scope.split(/\s+/).includes('/activities/update')) {
    void revokeToken(token);
    return { refused: 'scope' };
  }
  return { token, orcid: iD, name: typeof name === 'string' ? name : '' };
}

/**
 * Revokes a token (R5, FR-016): best effort, never rejecting; a failure is
 * logged by status only.
 */
export async function revokeToken(token: string): Promise<void> {
  try {
    const orcid = configured();
    const response = await call(new URL(`${orcid.authBase}/oauth/revoke`), {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: orcid.clientId,
        client_secret: orcid.clientSecret,
        token,
      }),
    });
    if ('failure' in response) console.error(`[ORCID] revoke: ${response.failure}`);
    else {
      if (!response.ok) console.error(`[ORCID] revoke answered ${response.status}`);
      await discard(response);
    }
  } catch {
    console.error('[ORCID] revoke: not sent');
  }
}

/**
 * Adds up to BULK_LIMIT works to the record (contracts/orcid-works.md, "The
 * bulk add"): one outcome per work, in order, or what stopped the request as
 * a whole. An answer that does not give one item per work is `unavailable`.
 */
export async function addWorks(
  iD: string,
  token: string,
  works: readonly Work[]
): Promise<BulkItem[] | Failure> {
  if (works.length === 0 || works.length > BULK_LIMIT)
    throw new Error(`ORCID client: a bulk add takes 1 to ${BULK_LIMIT} works`);
  const orcid = configured();
  const response = await call(record(orcid.apiBase, iD, 'works'), {
    method: 'POST',
    headers: { ...bearer(token), 'Content-Type': MEDIA },
    body: JSON.stringify({ bulk: works.map((work) => ({ work })) }),
  });
  if ('failure' in response) return response;
  const stopped = stopping(response);
  if (stopped || !response.ok) {
    await discard(response);
    return stopped ?? { failure: 'unavailable' };
  }
  const read = await json(response);
  if ('failure' in read) return read;
  const items = field(read.value, 'bulk');
  if (!Array.isArray(items) || items.length !== works.length) return { failure: 'unavailable' };
  return items.map((item): BulkItem => {
    const putCode = field(item, 'work', 'put-code');
    if (typeof putCode === 'number' && Number.isInteger(putCode))
      return {
        outcome: 'added',
        putCode,
        createdDate: isoDate(field(item, 'work', 'created-date', 'value')),
        lastModifiedDate: isoDate(field(item, 'work', 'last-modified-date', 'value')),
      };
    return field(item, 'error', 'response-code') === 409
      ? { outcome: 'already-present' }
      : { outcome: 'failed' };
  });
}

/**
 * The record's works that Reactome's client added (R7), sorted by stable id:
 * a work without an `other-id` is not one of Reactome's and is left out.
 */
export async function listWorks(iD: string, token: string): Promise<OrcidWork[] | Failure> {
  const orcid = configured();
  const response = await call(record(orcid.apiBase, iD, 'works'), {
    method: 'GET',
    headers: bearer(token),
  });
  if ('failure' in response) return response;
  const stopped = stopping(response);
  if (stopped || !response.ok) {
    await discard(response);
    return stopped ?? { failure: 'unavailable' };
  }
  const read = await json(response);
  if ('failure' in read) return read;
  const groups = field(read.value, 'group');
  if (!Array.isArray(groups)) return { failure: 'unavailable' };
  const works: OrcidWork[] = [];
  for (const group of groups) {
    const summaries = field(group, 'work-summary');
    for (const summary of Array.isArray(summaries) ? summaries : []) {
      if (field(summary, 'source', 'source-client-id', 'path') !== orcid.clientId) continue;
      const ids = field(summary, 'external-ids', 'external-id');
      const stId = (Array.isArray(ids) ? ids : [])
        .filter((id) => field(id, 'external-id-type') === 'other-id')
        .map((id) => field(id, 'external-id-value'))
        .find((value): value is string => typeof value === 'string' && value !== '');
      const putCode = field(summary, 'put-code');
      if (!stId || typeof putCode !== 'number' || !Number.isInteger(putCode)) continue;
      const title = field(summary, 'title', 'title', 'value');
      const type = field(summary, 'type');
      const url = field(summary, 'url', 'value');
      works.push({
        putCode,
        stId,
        title: typeof title === 'string' ? title : '',
        type: typeof type === 'string' ? type : '',
        ...(typeof url === 'string' ? { url } : {}),
        createdDate: isoDate(field(summary, 'created-date', 'value')),
        lastModifiedDate: isoDate(field(summary, 'last-modified-date', 'value')),
      });
    }
  }
  return works.sort((a, b) => (a.stId < b.stId ? -1 : a.stId > b.stId ? 1 : a.putCode - b.putCode));
}

/**
 * Deletes one work (R15): `removed`, or `gone` when ORCID answers 404 (it
 * was already), `failed` for any other refusal of the one work, or what
 * stops the job.
 */
export async function deleteWork(
  iD: string,
  token: string,
  putCode: number
): Promise<'removed' | 'gone' | 'failed' | Failure> {
  if (!Number.isSafeInteger(putCode) || putCode < 1)
    throw new Error('ORCID client: not a put-code');
  const orcid = configured();
  const response = await call(record(orcid.apiBase, iD, `work/${putCode}`), {
    method: 'DELETE',
    headers: bearer(token),
  });
  if ('failure' in response) return response;
  await discard(response);
  const stopped = stopping(response);
  if (stopped) return stopped;
  if (response.ok) return 'removed';
  return response.status === 404 ? 'gone' : 'failed';
}
