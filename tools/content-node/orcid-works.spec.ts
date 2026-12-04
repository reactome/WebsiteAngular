/**
 * The works a claim sends (spec 031 T014): each as contracts/orcid-works.md
 * has it, checked by the stub ORCID's own rule and sent to it in bulk (C11);
 * the authored-and-reviewed intersection; batches of 100; and the counts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SimpleEvent } from '../../projects/contract/person.ts';
import { startStubOrcid, workProblem } from '../orcid-stub/stub.ts';
import { PLACEHOLDER_RESEARCHER } from '../orcid-stub/placeholders.ts';
import { addWorks, BULK_LIMIT } from './orcid-client.ts';
import type { BulkItem } from './orcid-client.ts';
import { batches, claimedEvents, countBulk, toWork } from './orcid-works.ts';

const SITE = 'https://public.example';

/** A placeholder event of the person lists. */
let nextDbId = 9000;
/** A placeholder event of the person lists: its dbId unrelated to its stable id. */
function event(stId: string, more: Partial<SimpleEvent> = {}): SimpleEvent {
  return {
    dbId: nextDbId++,
    stId,
    displayName: `Placeholder event ${stId}`,
    dateTime: '2019-06-06 10:20:30',
    authorDbId: 1,
    labels: ['Event', 'Pathway'],
    ...more,
  };
}

/** One of each kind of work. */
const cases: [string, Parameters<typeof toWork>[0]][] = [
  [
    'an authored pathway with a DOI',
    { event: event('R-HSA-1', { doi: '10.3180/R-HSA-1.1' }), author: true, reviewer: false },
  ],
  ['a reviewed pathway', { event: event('R-HSA-2'), author: false, reviewer: true }],
  ['a pathway authored and reviewed', { event: event('R-HSA-3'), author: true, reviewer: true }],
  [
    'a reaction, whose DOI is left out',
    {
      event: event('R-HSA-4', {
        labels: ['Event', 'ReactionLikeEvent', 'Reaction'],
        doi: '10.3180/R-HSA-4.1',
      }),
      author: true,
      reviewer: false,
    },
  ],
  [
    'an event without a date',
    { event: event('R-MMU-5', { dateTime: '' }), author: true, reviewer: false },
  ],
  ['a blank DOI', { event: event('R-HSA-6', { doi: '  ' }), author: false, reviewer: true }],
];

/**
 * An event as the person lists give one the graph has no name, date or DOI
 * for: compact (answers.ts) leaves those fields out.
 */
function unnamed(): SimpleEvent {
  const {
    displayName: _name,
    dateTime: _date,
    ...rest
  } = event('R-HSA-77', {
    labels: ['Event', 'ReactionLikeEvent'],
  });
  return rest as SimpleEvent;
}

describe('one work (C11)', () => {
  it("is the contract's example, field for field", () => {
    const work = toWork(
      {
        event: event('R-HSA-0000000', { doi: '10.3180/R-HSA-0000000.1' }),
        author: true,
        reviewer: false,
      },
      SITE
    );
    expect(work).toEqual({
      title: { title: { value: 'Placeholder event R-HSA-0000000' } },
      'short-description': 'Pathway',
      type: 'data-set',
      'publication-date': { year: { value: '2019' }, month: { value: '06' }, day: { value: '06' } },
      url: { value: `${SITE}/content/detail/R-HSA-0000000` },
      'external-ids': {
        'external-id': [
          {
            'external-id-type': 'other-id',
            'external-id-value': 'R-HSA-0000000',
            'external-id-url': { value: `${SITE}/PathwayBrowser/#/R-HSA-0000000` },
            'external-id-relationship': 'self',
          },
          {
            'external-id-type': 'doi',
            'external-id-value': '10.3180/R-HSA-0000000.1',
            'external-id-url': { value: 'https://doi.org/10.3180/R-HSA-0000000.1' },
            'external-id-relationship': 'self',
          },
        ],
      },
      contributors: {
        contributor: [
          {
            'contributor-attributes': {
              'contributor-sequence': 'first',
              'contributor-role': 'author',
            },
          },
        ],
      },
    });
  });

  for (const [label, claimed] of cases)
    it(`is what the stub accepts: ${label}`, () => {
      expect(workProblem(toWork(claimed, SITE), SITE)).toBeUndefined();
    });

  it('is a Reaction, without a DOI, unless the event is a Pathway', () => {
    const work = toWork(cases[3]?.[1] as Parameters<typeof toWork>[0], SITE);
    expect(work['short-description']).toBe('Reaction');
    expect(work['external-ids']['external-id'].map((id) => id['external-id-type'])).toEqual([
      'other-id',
    ]);
  });

  it('leaves the date out when the edit has none, or one not in the graph’s form', () => {
    for (const dateTime of [
      '',
      'yesterday',
      '06/06/2019',
      '12019-06-06 10:20:30',
      '2019-13-01',
      '2019-06-32',
      '2019-06-0610',
    ])
      expect(
        toWork({ event: event('R-HSA-7', { dateTime }), author: true, reviewer: false }, SITE)
      ).not.toHaveProperty('publication-date');
  });

  it('is titled by its stable id, undated, when the graph gives no name or date', () => {
    const work = toWork({ event: unnamed(), author: true, reviewer: false }, SITE);
    expect(work.title.title.value).toBe('R-HSA-77');
    expect(work).not.toHaveProperty('publication-date');
    expect(workProblem(work, SITE)).toBeUndefined();
  });

  it('leaves out a day the month does not have', () => {
    for (const dateTime of ['2019-02-29', '2019-02-31 00:00:00', '2019-04-31'])
      expect(
        toWork({ event: event('R-HSA-7', { dateTime }), author: true, reviewer: false }, SITE)
      ).not.toHaveProperty('publication-date');
    expect(
      toWork(
        { event: event('R-HSA-7', { dateTime: '2020-02-29' }), author: true, reviewer: false },
        SITE
      )['publication-date']
    ).toEqual({ year: { value: '2020' }, month: { value: '02' }, day: { value: '29' } });
  });

  it('names an author first, then a reviewer as assignee', () => {
    const roles = (author: boolean, reviewer: boolean) =>
      toWork({ event: event('R-HSA-8'), author, reviewer }, SITE).contributors.contributor.map(
        (one) =>
          `${one['contributor-attributes']['contributor-sequence']} ${one['contributor-attributes']['contributor-role']}`
      );
    expect(roles(true, false)).toEqual(['first author']);
    expect(roles(false, true)).toEqual(['additional assignee']);
    expect(roles(true, true)).toEqual(['first author', 'additional assignee']);
  });
});

describe('the lists (the authored-and-reviewed intersection)', () => {
  it('sends an event in an authored and a reviewed list once, as both', () => {
    const claimed = claimedEvents([
      { list: 'authored-pathways', events: [event('R-HSA-1'), event('R-HSA-2')] },
      { list: 'reviewed-pathways', events: [event('R-HSA-2'), event('R-HSA-3')] },
      { list: 'authored-reactions', events: [event('R-HSA-4')] },
      { list: 'reviewed-reactions', events: [event('R-HSA-4'), event('R-HSA-5')] },
    ]);
    expect(claimed.map((one) => [one.event.stId, one.author, one.reviewer])).toEqual([
      ['R-HSA-1', true, false],
      ['R-HSA-2', true, true],
      ['R-HSA-3', false, true],
      ['R-HSA-4', true, true],
      ['R-HSA-5', false, true],
    ]);
  });

  it('sends an event twice in one list once', () => {
    expect(
      claimedEvents([{ list: 'authored-pathways', events: [event('R-HSA-1'), event('R-HSA-1')] }])
    ).toHaveLength(1);
  });

  it('keys by stable id, not by dbId', () => {
    const claimed = claimedEvents([
      { list: 'authored-pathways', events: [event('R-HSA-1', { dbId: 5 })] },
      {
        list: 'reviewed-pathways',
        events: [event('R-HSA-1', { dbId: 6 }), event('R-HSA-2', { dbId: 5 })],
      },
    ]);
    expect(claimed.map((one) => [one.event.stId, one.author, one.reviewer])).toEqual([
      ['R-HSA-1', true, true],
      ['R-HSA-2', false, true],
    ]);
  });

  it('leaves out an event without a stable id', () => {
    const { stId: _stId, ...rest } = event('R-HSA-1');
    const claimed = claimedEvents([
      {
        list: 'authored-pathways',
        events: [rest as SimpleEvent, rest as SimpleEvent, event('R-HSA-2')],
      },
    ]);
    expect(claimed.map((one) => one.event.stId)).toEqual(['R-HSA-2']);
  });

  it('gives no role a list was not chosen for', () => {
    const one = event('R-HSA-9');
    const claimed = claimedEvents([{ list: 'reviewed-reactions', events: [one] }]);
    expect(claimed).toEqual([{ event: one, author: false, reviewer: true }]);
  });
});

describe('batches', () => {
  it('are at most 100, in order, every work once', () => {
    const works = Array.from({ length: 250 }, (_, i) => i);
    const sent = batches(works);
    expect(BULK_LIMIT).toBe(100);
    expect(sent.map((one) => one.length)).toEqual([100, 100, 50]);
    expect(sent.flat()).toEqual(works);
    expect(batches(works.slice(0, 100)).map((one) => one.length)).toEqual([100]);
    expect(batches([])).toEqual([]);
  });
});

describe('the counts', () => {
  it('count every work sent as done, and each by what ORCID answered', () => {
    const items: BulkItem[] = [
      { outcome: 'added', putCode: 1, createdDate: '', lastModifiedDate: '' },
      { outcome: 'already-present' },
      { outcome: 'failed' },
      { outcome: 'added', putCode: 2, createdDate: '', lastModifiedDate: '' },
    ];
    expect(countBulk(items)).toEqual({ done: 4, added: 2, alreadyPresent: 1, failed: 1 });
    expect(countBulk([])).toEqual({ done: 0, added: 0, alreadyPresent: 0, failed: 0 });
  });
});

describe('sent to the stub ORCID in bulk (C11)', () => {
  let stub: Awaited<ReturnType<typeof startStubOrcid>>;
  const env: Record<string, string> = {};
  beforeAll(async () => {
    stub = await startStubOrcid({
      redirectUris: [`${SITE}/content/orcid/callback`],
      workOrigin: SITE,
    });
    Object.assign(env, {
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
    });
    Object.assign(process.env, env);
  });
  afterAll(async () => {
    for (const name of Object.keys(env)) delete process.env[name];
    await stub.close();
  });

  /** A token for the placeholder account, through the stub's own sign-in. */
  async function token() {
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

  it('is accepted, added once, and already present the second time', async () => {
    const works = claimedEvents([
      {
        list: 'authored-pathways',
        events: cases.map(([, one]) => one.event).filter((one) => one.labels.includes('Pathway')),
      },
      { list: 'reviewed-pathways', events: [cases[0]?.[1].event as SimpleEvent] },
      { list: 'reviewed-reactions', events: [cases[3]?.[1].event as SimpleEvent, unnamed()] },
    ]).map((one) => toWork(one, SITE));
    // One work with both roles, and one titled by its stable id.
    expect(works.filter((work) => work.contributors.contributor.length === 2)).toHaveLength(1);
    expect(works.some((work) => work.title.title.value === 'R-HSA-77')).toBe(true);
    const bearer = await token();
    const refused = stub.tallies.refused;

    const first = await addWorks(PLACEHOLDER_RESEARCHER.orcid, bearer, works);
    expect(stub.tallies.refused).toBe(refused);
    expect(Array.isArray(first) && countBulk(first)).toEqual({
      done: works.length,
      added: works.length,
      alreadyPresent: 0,
      failed: 0,
    });
    const second = await addWorks(PLACEHOLDER_RESEARCHER.orcid, bearer, works);
    expect(Array.isArray(second) && countBulk(second)).toEqual({
      done: works.length,
      added: 0,
      alreadyPresent: works.length,
      failed: 0,
    });
    expect(stub.record(PLACEHOLDER_RESEARCHER.orcid)).toHaveLength(works.length);
  });
});
