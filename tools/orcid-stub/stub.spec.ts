// @vitest-environment node
/**
 * The stub ORCID (spec 031 T006), driven through the service's own client
 * where it can be: a sign-in, works added, listed and deleted, a token
 * revoked, failures on demand; and a malformed work refused.
 */
import { createHash } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addWorks,
  deleteWork,
  exchangeCode,
  listWorks,
  revokeToken,
  type Work,
} from '../content-node/orcid-client.ts';
import { startStubOrcid, workProblem } from './stub.ts';

const CALLBACK = 'https://site.example/content/orcid/callback';
const WORK_ORIGIN = 'https://public.example';
const ID = '0000-0002-1825-0097';
let stub: Awaited<ReturnType<typeof startStubOrcid>>;
const NAMES: string[] = [];

/** The nth of a list, which the case has put there. */
function nth<T>(list: readonly T[], n: number): T {
  const one = list[n];
  if (one === undefined) throw new Error(`no item ${n}`);
  return one;
}

beforeAll(async () => {
  stub = await startStubOrcid({ redirectUris: [CALLBACK], workOrigin: WORK_ORIGIN });
});
afterAll(() => stub.close());

beforeEach(() => {
  const settings = {
    ORCID_CLIENT_ID: stub.clientId,
    ORCID_CLIENT_SECRET: stub.clientSecret,
    ORCID_AUTH_BASE: stub.base,
    ORCID_API_BASE: stub.base,
    ORCID_REDIRECT_URI: CALLBACK,
    SITE_ORIGIN: 'https://site.example',
    WORK_SITE_ORIGIN: 'https://public.example',
    ORCID_CLAIM_LOG: '/var/placeholder/orcid-claims.jsonl',
    ORCID_STUB: '1',
    ORCID_TIMEOUT_MS: '2000',
  };
  NAMES.push(...Object.keys(settings));
  Object.assign(process.env, settings);
  stub.approveAs();
  stub.grant('/activities/update');
});
afterEach(() => {
  for (const name of NAMES) delete process.env[name];
});

const work = (stId: string, kind: 'Pathway' | 'Reaction' = 'Pathway'): Work => ({
  title: { title: { value: `Event ${stId}` } },
  'short-description': kind,
  type: 'data-set',
  'publication-date': { year: { value: '2019' }, month: { value: '06' }, day: { value: '06' } },
  url: { value: `https://public.example/content/detail/${stId}` },
  'external-ids': {
    'external-id': [
      {
        'external-id-type': 'other-id',
        'external-id-value': stId,
        'external-id-url': { value: `https://public.example/PathwayBrowser/#/${stId}` },
        'external-id-relationship': 'self',
      },
      ...(kind === 'Pathway'
        ? [
            {
              'external-id-type': 'doi' as const,
              'external-id-value': `10.3180/${stId}.1`,
              'external-id-url': { value: `https://doi.org/10.3180/${stId}.1` },
              'external-id-relationship': 'self' as const,
            },
          ]
        : []),
    ],
  },
  contributors: {
    contributor: [
      {
        'contributor-attributes': { 'contributor-sequence': 'first', 'contributor-role': 'author' },
      },
      {
        'contributor-attributes': {
          'contributor-sequence': 'additional',
          'contributor-role': 'assignee',
        },
      },
    ],
  },
});

/** The authorise page's redirect, as a browser would follow it to the callback. */
async function authorise(extra: Record<string, string> = {}) {
  const url = new URL(`${stub.base}/oauth/authorize`);
  for (const [name, value] of Object.entries({
    client_id: stub.clientId,
    response_type: 'code',
    scope: '/activities/update',
    redirect_uri: CALLBACK,
    state: 'placeholder-state',
    ...extra,
  }))
    url.searchParams.set(name, value);
  const response = await fetch(url, { redirect: 'manual' });
  return { status: response.status, location: new URL(response.headers.get('location') ?? 'x:') };
}

/** A token for the placeholder account, through the client. */
async function signIn() {
  const verifier = 'placeholder-verifier-'.padEnd(48, 'v');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const { location } = await authorise({
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  const answer = await exchangeCode(location.searchParams.get('code') ?? '', verifier);
  if (!('token' in answer)) throw new Error('no token');
  return answer.token;
}

describe('the stub listens on loopback only', () => {
  it('has a loopback address', () => {
    expect(stub.base).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });
});

describe('sign-in', () => {
  it('approves, redirecting to the callback with a code and the state', async () => {
    const { status, location } = await authorise();
    expect(status).toBe(302);
    expect(location.origin + location.pathname).toBe(CALLBACK);
    expect(location.searchParams.get('state')).toBe('placeholder-state');
    expect(location.searchParams.get('code')).toBeTruthy();
  });

  it('declines on demand', async () => {
    stub.decline();
    const { location } = await authorise();
    expect(location.searchParams.get('error')).toBe('access_denied');
    expect(location.searchParams.has('code')).toBe(false);
  });

  it.each([
    ['client_id', { client_id: 'APP-SOMEONEELSE00' }],
    ['redirect_uri', { redirect_uri: 'https://elsewhere.example/callback' }],
    ['scope', { scope: '/read-limited' }],
    ['state', { state: '' }],
    ['code_challenge_method', { code_challenge: 'x', code_challenge_method: 'plain' }],
  ])('refuses an authorise request with a wrong %s', async (_, extra) => {
    expect((await authorise(extra)).status).toBe(400);
  });

  it('exchanges the code once, for the account, checking the PKCE verifier', async () => {
    const verifier = 'placeholder-verifier-'.padEnd(48, 'v');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const { location } = await authorise({
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    const code = location.searchParams.get('code') ?? '';
    expect(await exchangeCode(code, 'a-different-verifier')).toEqual({ refused: 'exchange' });

    const again = await authorise({ code_challenge: challenge, code_challenge_method: 'S256' });
    const second = again.location.searchParams.get('code') ?? '';
    expect(await exchangeCode(second, verifier)).toMatchObject({
      orcid: ID,
      name: 'Placeholder Researcher',
    });
    expect(await exchangeCode(second, verifier)).toEqual({ refused: 'exchange' });
  });

  it('refuses a code sent with another redirect address', async () => {
    const { location } = await authorise();
    process.env['ORCID_REDIRECT_URI'] = 'https://other.example/content/orcid/callback';
    process.env['SITE_ORIGIN'] = 'https://other.example';
    expect(await exchangeCode(location.searchParams.get('code') ?? '')).toEqual({
      refused: 'exchange',
    });
  });

  it('grants a narrower scope on demand, which the client refuses', async () => {
    stub.grant('/read-limited');
    const { location } = await authorise();
    expect(await exchangeCode(location.searchParams.get('code') ?? '')).toEqual({
      refused: 'scope',
    });
  });
});

describe('works', () => {
  it('adds works, answers a conflict for one already held, lists and deletes them', async () => {
    const token = await signIn();
    const orcid = ID;
    const first = await addWorks(orcid, token, [work('R-HSA-11'), work('R-HSA-12', 'Reaction')]);
    expect(first).toMatchObject([{ outcome: 'added' }, { outcome: 'added' }]);
    expect(await addWorks(orcid, token, [work('R-HSA-11'), work('R-HSA-13')])).toMatchObject([
      { outcome: 'already-present' },
      { outcome: 'added' },
    ]);

    stub.holdOthers(orcid, 'R-HSA-99');
    const listed = await listWorks(orcid, token);
    expect(Array.isArray(listed) && listed.map((one) => one.stId)).toEqual([
      'R-HSA-11',
      'R-HSA-12',
      'R-HSA-13',
    ]);

    const putCode = Array.isArray(listed) ? nth(listed, 0).putCode : 0;
    expect(await deleteWork(orcid, token, putCode)).toBe('removed');
    expect(await deleteWork(orcid, token, putCode)).toBe('gone');
    const other = nth(
      stub.record(orcid).filter((one) => one.stId === 'R-HSA-99'),
      0
    ).putCode;
    expect(await deleteWork(orcid, token, other)).toBe('failed');
  });

  it("answers 401 for a revoked token, or another account's record", async () => {
    const token = await signIn();
    expect(await listWorks('0000-0000-0000-001X', token)).toEqual({ failure: 'signed-out' });
    await revokeToken(token);
    expect(stub.live(token)).toBe(false);
    expect(await listWorks(ID, token)).toEqual({ failure: 'signed-out' });
  });

  it('fails on demand: a status, then a slow answer', async () => {
    const token = await signIn();
    stub.fail({ status: 500 });
    expect(await addWorks(ID, token, [work('R-HSA-21')])).toEqual({ failure: 'unavailable' });
    stub.fail({ status: 401 });
    expect(await listWorks(ID, token)).toEqual({ failure: 'signed-out' });
    process.env['ORCID_TIMEOUT_MS'] = '100';
    stub.fail({ delayMs: 500 });
    expect(await listWorks(ID, token)).toEqual({ failure: 'too-long' });
    process.env['ORCID_TIMEOUT_MS'] = '2000';
    expect(await listWorks(ID, token)).not.toHaveProperty('failure');
  });

  it('fails a later call: the third, after two answered as their own', async () => {
    const token = await signIn();
    stub.fail({ status: 500, after: 2 });
    expect(await addWorks(ID, token, [work('R-HSA-31')])).toMatchObject([{ outcome: 'added' }]);
    expect(await addWorks(ID, token, [work('R-HSA-32')])).toMatchObject([{ outcome: 'added' }]);
    expect(await addWorks(ID, token, [work('R-HSA-33')])).toEqual({ failure: 'unavailable' });
    expect(await addWorks(ID, token, [work('R-HSA-33')])).toMatchObject([{ outcome: 'added' }]);
  });
});

describe('a malformed work is refused', () => {
  const broken: [string, (one: Work & Record<string, unknown>) => void][] = [
    ['an extra field', (one) => (one['extra'] = 1)],
    ['no title', (one) => delete (one as Partial<Work>).title],
    ['another type', (one) => (one.type = 'journal-article' as 'data-set')],
    ['another kind', (one) => (one['short-description'] = 'Complex' as 'Pathway')],
    [
      'a month of one digit',
      (one) => ((one['publication-date'] ?? { month: { value: '' } }).month.value = '6'),
    ],
    ['the stable id second', (one) => one['external-ids']['external-id'].reverse()],
    ['no stable id', (one) => (one['external-ids']['external-id'] = [])],
    [
      'a stable id that is not one',
      (one) => (nth(one['external-ids']['external-id'], 0)['external-id-value'] = '12345'),
    ],
    [
      'a doi elsewhere',
      (one) =>
        (nth(one['external-ids']['external-id'], 1)['external-id-url'].value =
          'http://dx.doi.org/10.3180/x'),
    ],
    [
      'a url to another page',
      (one) => (one.url.value = 'https://public.example/content/detail/R-HSA-2'),
    ],
    [
      'a reviewer as reviewer',
      (one) =>
        (nth(one.contributors.contributor, 1)['contributor-attributes']['contributor-role'] =
          'reviewer' as 'assignee'),
    ],
    ['no contributor', (one) => (one.contributors.contributor = [])],
    [
      'links on the site it was claimed from',
      (one) => {
        one.url.value = 'https://site.example/content/detail/R-HSA-1';
        nth(one['external-ids']['external-id'], 0)['external-id-url'].value =
          'https://site.example/PathwayBrowser/#/R-HSA-1';
      },
    ],
    [
      'a stable id address without a scheme',
      (one) =>
        (nth(one['external-ids']['external-id'], 0)['external-id-url'].value =
          'public.example/PathwayBrowser/#/R-HSA-1'),
    ],
    [
      'a year that is a number',
      (one) =>
        ((one['publication-date'] ?? { year: { value: '' } }).year.value =
          2019 as unknown as string),
    ],
    [
      'a thirteenth month',
      (one) => ((one['publication-date'] ?? { month: { value: '' } }).month.value = '13'),
    ],
    [
      'a sequence that is a list',
      (one) =>
        (nth(one.contributors.contributor, 0)['contributor-attributes']['contributor-sequence'] = [
          'first',
        ] as unknown as 'first'),
    ],
    ['the reviewer first', (one) => one.contributors.contributor.reverse()],
  ];

  it("accepts the contract's work", () => {
    expect(workProblem(work('R-HSA-1'), WORK_ORIGIN)).toBeUndefined();
    expect(workProblem(work('R-HSA-1', 'Reaction'), WORK_ORIGIN)).toBeUndefined();
  });

  it('refuses a reaction with a doi', () => {
    const one = work('R-HSA-1');
    one['short-description'] = 'Reaction';
    expect(workProblem(one, WORK_ORIGIN)).toBe('only a pathway has a doi');
  });

  it.each(broken)('refuses %s', async (_, breakIt) => {
    const one = structuredClone(work('R-HSA-1')) as Work & Record<string, unknown>;
    breakIt(one);
    expect(workProblem(one, WORK_ORIGIN)).toBeTruthy();
    const token = await signIn();
    const refusedBefore = stub.tallies.refused;
    expect(await addWorks(ID, token, [one])).toEqual({ failure: 'unavailable' });
    expect(stub.tallies.refused).toBe(refusedBefore + 1);
    expect(stub.record(ID).some((held) => held.stId === 'R-HSA-1')).toBe(false);
  });

  it('refuses a bulk body with anything else in it', async () => {
    const token = await signIn();
    const response = await fetch(`${stub.base}/v3.0/${ID}/works`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/vnd.orcid+json',
      },
      body: JSON.stringify({ bulk: [{ work: work('R-HSA-1') }], extra: true }),
    });
    expect(response.status).toBe(400);
  });
});

/** A token for the placeholder account by the stub's own token call, with whatever scope it grants. */
async function rawToken() {
  const { location } = await authorise();
  const response = await fetch(`${stub.base}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: stub.clientId,
      client_secret: stub.clientSecret,
      grant_type: 'authorization_code',
      code: location.searchParams.get('code') ?? '',
      redirect_uri: CALLBACK,
    }),
  });
  return ((await response.json()) as { access_token: string }).access_token;
}

/** A raw bulk add, headers and body as given. */
function post(token: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${stub.base}/v3.0/${ID}/works`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'application/vnd.orcid+json',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

describe('the stub holds the requests to what ORCID accepts', () => {
  it('refuses works calls with a token granted less than /activities/update', async () => {
    stub.grant('/read-limited');
    const token = await rawToken();
    expect((await post(token, { bulk: [{ work: work('R-HSA-31') }] })).status).toBe(403);
    expect(await listWorks(ID, token)).toEqual({ failure: 'unavailable' });
  });

  it('refuses a verifier sent without a challenge, and a challenge not of S256', async () => {
    const { location } = await authorise();
    expect(await exchangeCode(location.searchParams.get('code') ?? '', 'a-verifier')).toEqual({
      refused: 'exchange',
    });
    expect((await authorise({ code_challenge: 'abc', code_challenge_method: 'S256' })).status).toBe(
      400
    );
  });

  it('refuses a token call that is not a form', async () => {
    const response = await fetch(`${stub.base}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: stub.clientId }),
    });
    expect(response.status).toBe(415);
  });

  it("refuses a bulk add in another media type, accepting another, or over ORCID's limit", async () => {
    const token = await signIn();
    const one = { bulk: [{ work: work('R-HSA-32') }] };
    expect((await post(token, one, { 'Content-Type': 'application/json' })).status).toBe(415);
    expect((await post(token, one, { Accept: 'application/xml' })).status).toBe(406);
    const many = Array.from({ length: 101 }, (_, n) => ({ work: work(`R-HSA-${400 + n}`) }));
    expect((await post(token, { bulk: many })).status).toBe(400);
    expect((await post(token, { bulk: many.slice(0, 100) })).status).toBe(200);
  });
});

describe('the stub answers as ORCID does', () => {
  it("adds a work another source holds, and groups the two, Reactome's not first", async () => {
    const token = await signIn();
    stub.holdOthers(ID, 'R-HSA-41');
    expect(await addWorks(ID, token, [work('R-HSA-41')])).toMatchObject([{ outcome: 'added' }]);
    const listed = await listWorks(ID, token);
    expect(Array.isArray(listed) && listed.filter((one) => one.stId === 'R-HSA-41')).toHaveLength(
      1
    );
    const raw = await fetch(`${stub.base}/v3.0/${ID}/works`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    const { group } = (await raw.json()) as {
      group: { 'work-summary': { source: { 'source-client-id': { path: string } } }[] }[];
    };
    const shared = group.filter((one) => one['work-summary'].length > 1);
    expect(
      shared.map((one) => one['work-summary'].map((w) => w.source['source-client-id'].path))
    ).toEqual([['APP-OTHERSOURCE000', stub.clientId]]);
  });

  it('answers a conflict for a work sharing any identifier with one already added', async () => {
    const token = await signIn();
    const first = work('R-HSA-51');
    const second = work('R-HSA-52');
    nth(second['external-ids']['external-id'], 1)['external-id-value'] = nth(
      first['external-ids']['external-id'],
      1
    )['external-id-value'];
    nth(second['external-ids']['external-id'], 1)['external-id-url'].value = nth(
      first['external-ids']['external-id'],
      1
    )['external-id-url'].value;
    await addWorks(ID, token, [first]);
    expect(await addWorks(ID, token, [second])).toEqual([{ outcome: 'already-present' }]);
  });

  it('counts a call it fails, and fails none when told to fail none', async () => {
    const token = await signIn();
    const before = { ...stub.tallies };
    stub.fail({ status: 500 });
    await addWorks(ID, token, [work('R-HSA-61')]);
    expect(stub.tallies.add).toBe(before.add + 1);
    stub.fail({ status: 500, times: 0 });
    expect(await addWorks(ID, token, [work('R-HSA-61')])).toMatchObject([{ outcome: 'added' }]);
  });
});
