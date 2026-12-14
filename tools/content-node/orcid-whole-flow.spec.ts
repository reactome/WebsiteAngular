/**
 * The whole flow (spec 031 T026): the real server and the stub ORCID, and a
 * client that keeps cookies as a browser does and follows every redirect,
 * from GET /orcid/sign-in through the stub's authorise page and the
 * callback back to the site; then a claim followed to its end, a second
 * claim (all conflicts), a removal, a claim again, and disconnecting, after
 * which the stub no longer honours the token. The graph is a stand-in as in
 * orcid-claim.spec, reading the T007 fixture's researcher.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { OrcidJob, OrcidStatus } from '../../projects/contract/orcid.ts';
import type { SimpleEvent } from '../../projects/contract/person.ts';
import type * as Graph from './graph.ts';
import { startStubOrcid } from '../orcid-stub/stub.ts';
import { PLACEHOLDER_RESEARCHER } from '../orcid-stub/placeholders.ts';
import {
  CALLBACK,
  SETTING_NAMES,
  SITE,
  listen,
  stubSettings,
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

// The real module but its reads: the Person's iD and its four lists.
vi.mock('./graph.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Graph>()),
  read: async (cypher: string, params: { id?: string }) => {
    const person = persons.find((one) => one.dbId === Number(params.id));
    if (cypher.includes('RETURN n.orcidId AS orcid'))
      return person && cypher.includes('n:Person') ? [{ orcid: person.orcidId ?? null }] : [];
    const list = /-\[:(authored|reviewed)\]->\(event:(Pathway|ReactionLikeEvent)\)/.exec(cypher);
    if (list && person) {
      const key = `${list[1] ?? ''}${list[2] === 'Pathway' ? 'Pathways' : 'Reactions'}`;
      return ((person as unknown as Record<string, unknown>)[key] as unknown[] | undefined) ?? [];
    }
    return [];
  },
  configured: () => true,
  close: async () => {},
}));

const { app } = await import('./server.ts');

const stub = await startStubOrcid({ redirectUris: [CALLBACK], workOrigin: SITE });
const folder = mkdtempSync(join(tmpdir(), 'orcid-whole-flow-'));
let served: Served | undefined;

beforeAll(async () => {
  Object.assign(
    process.env,
    stubSettings(stub, { ORCID_CLAIM_LOG: join(folder, 'orcid-claims.jsonl') })
  );
  stub.approveAs(PLACEHOLDER_RESEARCHER);
  served = await listen(app());
});
afterAll(async () => {
  for (const name of SETTING_NAMES) delete process.env[name];
  await served?.close();
  stub.close();
  rmSync(folder, { recursive: true, force: true });
});

/**
 * A browser, as far as the flow needs one: it keeps the site's cookies
 * (the service stands at the site's origin, so the site's addresses are
 * sent to it) and follows each redirect, wherever it leads, until a page
 * answers.
 */
class Browser {
  readonly cookies = new Map<string, string>();
  /** Every address the browser was sent to, in order. */
  readonly visited: string[] = [];

  /** The address a request is sent to: the site's go to the service. */
  private where(url: URL): string {
    if (url.origin !== SITE) return url.href;
    return `${served?.base ?? ''}${url.pathname}${url.search}`;
  }

  private keep(url: URL, response: Response): void {
    if (url.origin !== SITE) return;
    for (const line of response.headers.getSetCookie()) {
      const [pair = '', ...attributes] = line.split(';').map((part) => part.trim());
      const at = pair.indexOf('=');
      const name = pair.slice(0, at);
      const value = pair.slice(at + 1);
      const gone = attributes.some(
        (one) => /^max-age=0$/i.test(one) || /^expires=.*1970/i.test(one)
      );
      if (gone || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async request(path: string, init: RequestInit = {}): Promise<{ url: URL; response: Response }> {
    let url = new URL(path, SITE);
    let request = init;
    for (let hops = 0; hops < 10; hops++) {
      this.visited.push(url.href);
      const headers = new Headers(request.headers);
      if (url.origin === SITE && this.cookies.size > 0)
        headers.set(
          'Cookie',
          [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ')
        );
      const response = await fetch(this.where(url), { ...request, headers, redirect: 'manual' });
      this.keep(url, response);
      const location = response.headers.get('location');
      if (response.status < 300 || response.status >= 400 || !location) return { url, response };
      url = new URL(location, url);
      // A redirect is followed with a GET, as browsers do after a 302.
      request = {};
    }
    throw new Error('too many redirects');
  }

  async json<T>(path: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
    const { response } = await this.request(path, init);
    return { status: response.status, body: (await response.json()) as T };
  }

  /** A POST from the site's own page. */
  post(path: string, body?: unknown) {
    return this.request(path, {
      method: 'POST',
      headers: {
        Origin: SITE,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  /** The job once it has ended, read as the page reads it. */
  async ended(): Promise<OrcidJob> {
    for (let i = 0; i < 500; i++) {
      const { status, body } = await this.json<OrcidJob>('/orcid/job');
      if (status === 200 && body.state !== 'running') return body;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('the job did not end');
  }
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

const ALL = ['authored-pathways', 'reviewed-pathways', 'authored-reactions', 'reviewed-reactions'];
/** Reactome's works in the researcher's record. */
const reactomes = () =>
  stub.record(PLACEHOLDER_RESEARCHER.orcid).filter((one) => one.clientId === stub.clientId);

describe('the whole flow, through the stub ORCID', () => {
  it('signs in, claims, claims again, removes, claims again and disconnects', async () => {
    const browser = new Browser();
    const page = `/content/detail/person/${String(RESEARCHER)}`;
    const total = researcherStIds().length;

    // Signed out, the feature on.
    expect((await browser.json<OrcidStatus>('/orcid/status')).body).toEqual({
      enabled: true,
      signedIn: false,
    });

    // The sign-in: the service, the stub's authorise page, the callback, the page.
    const tokensBefore = new Set(stub.issued().tokens);
    const from = browser.visited.length;
    const landed = await browser.request(`/orcid/sign-in?return=${encodeURIComponent(page)}`);
    expect(landed.url.origin).toBe(SITE);
    expect(landed.url.pathname).toBe(page);
    expect(landed.url.searchParams.get('orcid')).toBe('signed-in');
    expect(browser.visited.slice(from).map((one) => new URL(one).pathname)).toEqual([
      '/orcid/sign-in',
      '/oauth/authorize',
      '/content/orcid/callback',
      page,
    ]);
    // The code and the state stay out of the page's address.
    expect(landed.url.searchParams.has('code')).toBe(false);
    expect(landed.url.searchParams.has('state')).toBe(false);
    const token = stub.issued().tokens.find((one) => !tokensBefore.has(one));
    expect(token).toBeDefined();
    expect(stub.live(token ?? '')).toBe(true);
    expect((await browser.json<OrcidStatus>('/orcid/status')).body).toMatchObject({
      enabled: true,
      signedIn: true,
      orcid: PLACEHOLDER_RESEARCHER.orcid,
    });

    // A claim, followed to its end.
    expect(
      (await browser.post('/orcid/claim', { person: RESEARCHER, lists: ALL })).response.status
    ).toBe(202);
    expect(await browser.ended()).toMatchObject({
      kind: 'claim',
      state: 'finished',
      total,
      added: total,
      alreadyPresent: 0,
      failed: 0,
    });
    expect(reactomes()).toHaveLength(total);

    // Again: every work is already there.
    expect(
      (await browser.post('/orcid/claim', { person: RESEARCHER, lists: ALL })).response.status
    ).toBe(202);
    expect(await browser.ended()).toMatchObject({
      kind: 'claim',
      state: 'finished',
      added: 0,
      alreadyPresent: total,
      failed: 0,
    });
    expect(reactomes()).toHaveLength(total);

    // Removed: none of Reactome's works is left.
    expect((await browser.post('/orcid/remove')).response.status).toBe(202);
    expect(await browser.ended()).toMatchObject({
      kind: 'remove',
      state: 'finished',
      removed: total,
      failed: 0,
    });
    expect(reactomes()).toHaveLength(0);

    // Claimed again: every work added afresh.
    expect(
      (await browser.post('/orcid/claim', { person: RESEARCHER, lists: ALL })).response.status
    ).toBe(202);
    expect(await browser.ended()).toMatchObject({ kind: 'claim', state: 'finished', added: total });
    expect(reactomes()).toHaveLength(total);

    // Disconnected: the session ends, and the stub sees the token revoked.
    const disconnected = await browser.post('/orcid/disconnect');
    expect(disconnected.response.status).toBe(204);
    expect(browser.cookies.size).toBe(0);
    expect((await browser.json<OrcidStatus>('/orcid/status')).body).toEqual({
      enabled: true,
      signedIn: false,
    });
    // The revocation is not waited on: it lands shortly after.
    for (let i = 0; i < 200 && stub.live(token ?? ''); i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    expect(stub.live(token ?? '')).toBe(false);
    expect(stub.tallies.revoke).toBe(1);
  });
});
