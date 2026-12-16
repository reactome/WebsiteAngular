// The external-link report: every link the site makes to another site, asked
// whether it still leads somewhere, once per release.
//
// Two kinds of link are gathered. The links written into the site's content
// (the pages, the templates, the navigation -- read as check-links reads them,
// which checks only the internal ones), and the links the site builds from the
// database: a ReferenceDatabase's accessUrl with an identifier put in its
// ###ID###, one real example per database, taken from the release's own graph
// through the content service of the site under test.
//
// Outside sites go down, move and turn automated visitors away, none of which
// is a fault in the release, so a broken link here fails nothing. The report
// is the product: a person reads it before the release (RELEASE-TESTING.md) and
// fixes what is worth fixing. What fails is the collection itself -- no links
// found means the check checked nothing.
//
// Politely: one request at a time, a pause between two to the same host, HEAD
// first and GET only where HEAD is not answered (without reading the body), a
// timeout, and a User-Agent that says what it is and names no one. A page that
// answers as HTML is asked once more, for the first 32 KB of its text: a page
// can answer 200 and still say it is not there (#1410: a private citation
// collection answered every reader "You cannot view or change the references
// of this document" with a 200). The public
// site itself (reactome.org, www.reactome.org) and the site under test are
// never asked: their links are listed as the site's own.
//
// Pure where it can be (external-links.spec.ts); what talks to the network
// takes its fetch as an argument.

/** A link and the places it was found, as `file:line` or a description. */
export interface Found {
  url: string;
  where: string[];
}

/** What became of one link. */
export type Outcome = 'ok' | 'moved' | 'suspect' | 'broken' | 'blocked';

export interface Checked extends Found {
  outcome: Outcome;
  /** The final status, or 0 where none came (a timeout, a refused connection). */
  status: number;
  /** Where the link ended up, when it was redirected. */
  finalUrl?: string;
  /** In words, for anything but ok. */
  detail?: string;
}

export interface Report {
  generated: string;
  site: string;
  counts: Record<Outcome | 'own', number> & { checked: number; people: number };
  /** Links to the site itself or to a local address: listed, never requested. */
  own: Found[];
  results: Checked[];
  /** Databases for which the graph gave no identifier to make an example of. */
  databasesWithoutExample: string[];
}

export const USER_AGENT =
  'Reactome release link check (+https://github.com/reactome/WebsiteAngular)';

/** Hosts never asked: the public site, whatever the run is pointed at. */
export const OWN_HOSTS = ['reactome.org', 'www.reactome.org'];

/** The absolute http(s) URL a written link is, or null for anything else. */
export function absolute(url: string): URL | null {
  const written = url.trim();
  const full = written.startsWith('//') ? `https:${written}` : written;
  if (!/^https?:\/\//i.test(full)) return null;
  try {
    return new URL(full);
  } catch {
    return null;
  }
}

/** A URL's host as it is compared: lower case, without the trailing dot a fully qualified name may carry. */
function hostOf(url: URL): string {
  return url.hostname.toLowerCase().replace(/\.+$/, '');
}

/**
 * Pages about a person: ORCID records, and profiles on research and
 * professional networks. The content links to hundreds (each author of a
 * release note, say); asking for them, and listing which answered, would be
 * this check handling people's records, which it has no business with. They
 * are counted, never asked and never listed.
 */
function isPersonPage(url: URL): boolean {
  const host = hostOf(url).replace(/^www\./, '');
  const path = url.pathname.toLowerCase();
  return (
    host === 'orcid.org' ||
    host.endsWith('.orcid.org') ||
    (host === 'researchgate.net' && path.startsWith('/profile/')) ||
    (host.endsWith('linkedin.com') && path.startsWith('/in/')) ||
    (/^scholar\.google\./.test(host) && path.startsWith('/citations'))
  );
}

/**
 * The outside links among `links`, each once with everywhere it was found;
 * apart from them the links to the site's own hosts and local addresses,
 * listed and not asked; and the number of links to people's pages, neither
 * asked nor listed.
 */
export function gather(
  links: { url: string; where: string }[],
  ownHosts: string[]
): { outside: Found[]; own: Found[]; people: number } {
  const own = new Set(ownHosts.map((host) => host.toLowerCase().replace(/\.+$/, '')));
  const outside = new Map<string, Found>();
  const ours = new Map<string, Found>();
  const people = new Set<string>();
  for (const link of links) {
    const url = absolute(link.url);
    if (!url) continue;
    // The fragment is the page's business, not the server's.
    url.hash = '';
    const key = url.href;
    if (isPersonPage(url)) {
      people.add(key);
      continue;
    }
    const into = own.has(hostOf(url)) || isLocal(url.hostname) ? ours : outside;
    const found = into.get(key) ?? { url: key, where: [] };
    if (!found.where.includes(link.where)) found.where.push(link.where);
    into.set(key, found);
  }
  const sorted = (map: Map<string, Found>) =>
    [...map.values()].sort((a, b) => a.url.localeCompare(b.url));
  return { outside: sorted(outside), own: sorted(ours), people: people.size };
}

/** A ReferenceDatabase as the content service writes it. */
export interface Database {
  displayName: string;
  accessUrl?: string;
  name?: string[];
}

/**
 * One example link per database template: its accessUrl with a real
 * identifier, for each database that has a template and an identifier.
 * `identifiers` is by database name, as the graph's references name it.
 */
export function databaseExamples(
  databases: Database[],
  identifiers: Map<string, string>
): { examples: { url: string; where: string }[]; without: string[] } {
  const examples: { url: string; where: string }[] = [];
  const without: string[] = [];
  for (const database of databases) {
    const template = database.accessUrl;
    if (!template?.includes('###ID###') || NOT_EXAMPLED.includes(database.displayName)) continue;
    const names = [database.displayName, ...(database.name ?? [])];
    const identifier = names.map((name) => identifiers.get(name)).find((id) => id !== undefined);
    if (identifier === undefined) {
      without.push(database.displayName);
      continue;
    }
    examples.push({
      url: template.split('###ID###').join(identifier),
      where: `database ${database.displayName} (accessUrl, with ${identifier})`,
    });
  }
  return { examples, without: without.sort() };
}

/**
 * The classes whose objects carry an identifier in some database: every kind of
 * reference entity, and the outside ontologies. A cross-reference (a
 * DatabaseIdentifier) is not sampled by class -- its pages are sorted by name,
 * each a slow question of the graph -- but read off the objects that carry
 * them (identifiersByDatabase).
 */
const REFERENCE_CLASSES = [
  'ReferenceGeneProduct',
  'ReferenceIsoform',
  'ReferenceDNASequence',
  'ReferenceRNASequence',
  'ReferenceMolecule',
  'ReferenceTherapeutic',
  'ReferenceGroup',
  'Anatomy',
  'CellType',
  'Disease',
  'EvidenceType',
  'PsiMod',
  'SequenceOntology',
];

/**
 * Databases no example is made for. ORCID's identifiers are people's: an
 * example would be a person's record, and this check has no business with one.
 */
const NOT_EXAMPLED = ['ORCID'];

/** `samples` page numbers (from 1) spread evenly over `count` objects in pages of `size`. */
export function samplePages(count: number, size: number, samples: number): number[] {
  const pages = Math.ceil(count / size);
  if (pages <= samples) return Array.from({ length: pages }, (_, i) => i + 1);
  if (samples <= 1) return [1];
  return [
    ...new Set(
      Array.from({ length: samples }, (_, i) => 1 + Math.round((i * (pages - 1)) / (samples - 1)))
    ),
  ];
}

/** Reads a path of the site's content service, as JSON. */
export type Get = (path: string) => Promise<unknown>;

const rowsOf = (answer: unknown): Row[] => (Array.isArray(answer) ? (answer as Row[]) : []);

/** Every page of the release's ReferenceDatabases. */
export async function databases(get: Get): Promise<Database[]> {
  const all: Database[] = [];
  for (let page = 1; page < 100; page++) {
    const rows = (await get(
      `/ContentService/data/schema/ReferenceDatabase?page=${page}&offset=25`
    )) as Database[] | unknown;
    if (!Array.isArray(rows) || rows.length === 0) break;
    all.push(...(rows as Database[]));
    if (rows.length < 25) break;
  }
  return all;
}

type Row = { dbId?: unknown; identifier?: unknown; databaseName?: unknown; schemaClass?: unknown };

/** The attributes of a reference object that hold other databases' references to the same thing. */
const LINKED = ['crossReference', 'referenceGene', 'referenceTranscript'];

/**
 * A real identifier for as many databases as a bounded reading of the graph
 * gives. Bounded, so the shared graph behind the site is asked a hundred or so
 * small questions, not for every reference it holds:
 *
 * - a few pages of each reference class, spread over it;
 * - the reference entities taking part in the first few top-level pathways,
 *   and of those, up to `objects` read whole for the databases they link to
 *   (a protein links to a dozen: its gene in Ensembl, OMIM, GeneCards...),
 *   one of each database and class first.
 *
 * A database the reading misses is reported as such.
 */
export async function identifiersByDatabase(
  get: Get,
  { samples = 8, size = 100, pathways = 4, objects = 60 } = {}
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const take = (rows: Row[]) => {
    for (const row of rows) {
      if (typeof row.databaseName !== 'string' || typeof row.identifier !== 'string') continue;
      if (!row.identifier || found.has(row.databaseName)) continue;
      if (NOT_EXAMPLED.includes(row.databaseName)) continue;
      found.set(row.databaseName, row.identifier);
    }
  };
  for (const className of REFERENCE_CLASSES) {
    const count = Number(await get(`/ContentService/data/schema/${className}/count`));
    if (!Number.isFinite(count) || count <= 0) continue;
    for (const page of samplePages(count, size, samples)) {
      take(
        rowsOf(
          await get(
            `/ContentService/data/schema/${className}/reference?page=${page}&offset=${size}`
          )
        )
      );
    }
  }

  const top = rowsOf(await get('/ContentService/data/pathways/top/9606')) as { stId?: unknown }[];
  const participants: Row[] = [];
  for (const pathway of top.slice(0, pathways)) {
    if (typeof pathway.stId !== 'string') continue;
    participants.push(
      ...(rowsOf(
        await get(`/ContentService/data/participants/${pathway.stId}/referenceEntities`)
      ) as Row[])
    );
  }
  take(participants);
  for (const object of chooseObjects(participants, objects)) {
    const whole = await get(`/ContentService/data/query/${object}`);
    if (!whole || typeof whole !== 'object') continue;
    for (const attribute of LINKED) {
      take(rowsOf((whole as Record<string, unknown>)[attribute]));
    }
  }
  return found;
}

/**
 * Up to `limit` objects to read whole: one of each database and class first,
 * so the reading reaches as many kinds as it can, then the rest in turn.
 */
export function chooseObjects(rows: Row[], limit: number): number[] {
  const groups = new Map<string, number[]>();
  for (const row of rows) {
    if (typeof row.dbId !== 'number') continue;
    const key = `${String(row.databaseName)}|${String(row.schemaClass)}`;
    const group = groups.get(key) ?? [];
    if (!group.includes(row.dbId)) group.push(row.dbId);
    groups.set(key, group);
  }
  const chosen: number[] = [];
  const queues = [...groups.values()];
  for (let round = 0; chosen.length < limit && queues.some((q) => q.length > round); round++) {
    for (const queue of queues) {
      const next = queue[round];
      if (next !== undefined && chosen.length < limit) chosen.push(next);
    }
  }
  return chosen;
}

/** Whether `to` is another site or another page than `from`: a link that has moved. */
export function movedTo(from: string, to: string): boolean {
  const a = new URL(from);
  const b = new URL(to);
  // http to https, www. added or dropped, and a trailing slash are the same
  // page asked for properly, not a page that has moved.
  const host = (url: URL) => url.hostname.toLowerCase().replace(/^www\./, '');
  const path = (url: URL) => url.pathname.replace(/\/+$/, '') || '/';
  return host(a) !== host(b) || path(a) !== path(b);
}

/** A sign-in page's path: where a site sends a reader the page is not public to. */
const SIGN_IN = /(^|\/)(log-?in|sign-?in|sign_in|auth|sso)(\/|$)/i;

/**
 * What is wrong with where a redirect ended, if it ended on a site's home page
 * from a deeper page (the page linked is gone, and the site sends everyone
 * home), or on a sign-in page (the page is not public); else undefined.
 */
function suspectLanding(from: string, to: string): string | undefined {
  const a = new URL(from);
  const b = new URL(to);
  const home = (url: URL) => url.pathname.replace(/\/+$/, '') === '';
  if (home(b) && !home(a)) return `sent to the home page, ${b.origin}/, not the page linked`;
  if (SIGN_IN.test(b.pathname) || /^(accounts|login|signin|auth|sso)\./i.test(b.hostname)) {
    return `sent to a sign-in page, ${to}`;
  }
  return undefined;
}

/** What an error page's title or first heading says, and a working page's does not. */
const ERROR_WORDS = [
  /\b404\b/,
  /\bnot found\b/i,
  /\bcannot (?:view|access|be found)\b/i,
  /\bcan['’]t be found\b/i,
  /\baccess denied\b/i,
  /\bno longer (?:available|exists)\b/i,
  /\b(?:does not|doesn['’]t) exist\b/i,
  /\bpage (?:is )?unavailable\b/i,
  /^(?:sign|log) ?in\b/i,
  /^error\b/i,
];

/** The words of a page's title or first heading that read as an error or a refusal; else undefined. */
function errorPageWords(html: string): string | undefined {
  const words = (pattern: RegExp) =>
    (pattern.exec(html)?.[1] ?? '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  return [words(/<title[^>]*>([\s\S]*?)<\/title>/i), words(/<h1[^>]*>([\s\S]*?)<\/h1>/i)].find(
    (text) => text !== '' && ERROR_WORDS.some((pattern) => pattern.test(text))
  );
}

/** At most `limit` bytes of a response's body, as text; the rest is never read. */
async function bodyStart(response: Response, limit = 32 * 1024): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, limit));
}

/** Statuses by which a site turns an automated visitor away; 999 is LinkedIn's. */
const REFUSALS = [401, 403, 429, 999];

/** What a final status says about a link. */
export function outcomeOf(status: number): Outcome {
  if (status >= 200 && status < 400) return 'ok';
  // Refusals of an automated visitor, which say nothing of whether a reader
  // would get the page: 999 is LinkedIn's.
  if (REFUSALS.includes(status)) return 'blocked';
  return 'broken';
}

export interface Asker {
  fetch: typeof fetch;
  timeoutMs: number;
  userAgent: string;
  /** Hosts never asked, redirected to or not: the site's own. */
  refused?: (hostname: string) => boolean;
}

/**
 * Hosts whose links are meant to redirect: a DOI resolves to its publisher, a
 * persistent identifier to wherever it lives now. Their redirects are not moves.
 */
const RESOLVERS = ['doi.org', 'dx.doi.org', 'identifiers.org', 'purl.org', 'youtu.be'];

/** Whether a host is the machine's own or its network's: never an outside site, never asked. */
export function isLocal(hostname: string): boolean {
  let host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  // An IPv4 address written as IPv6 (::ffff:7f00:1 is 127.0.0.1) is judged as IPv4.
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (mapped) {
    const high = parseInt(mapped[1] ?? '0', 16);
    const low = parseInt(mapped[2] ?? '0', 16);
    host = [high >> 8, high & 255, low >> 8, low & 255].join('.');
  }
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    (!host.includes('.') && !host.includes(':')) ||
    host === '::1' ||
    host === '::' ||
    /^(127|10|0)\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
    /^f[cd][0-9a-f]{2}:/.test(host) ||
    /^fe[89a-f][0-9a-f]:/.test(host)
  );
  // A name that resolves to a local address is not caught here: that would take
  // a lookup of every host. The names in the content are public sites'.
}

/** The most redirects followed for one link. */
const HOPS = 10;

/**
 * Asks for one link: HEAD, then GET where HEAD was not answered. The body is
 * never read. Redirects are followed one by one, so that none is followed to
 * a host that is never asked (`refused`): the site itself, or a local address.
 */
export async function check(found: Found, asker: Asker): Promise<Checked> {
  const refused = (url: URL) =>
    isLocal(url.hostname) || isPersonPage(url) || asker.refused?.(hostOf(url)) === true;
  // One deadline for the link, however many redirects and whichever method.
  const deadline = AbortSignal.timeout(asker.timeoutMs);
  const ask = async (method: 'HEAD' | 'GET') => {
    let url = new URL(found.url);
    for (let hop = 0; ; hop++) {
      const response = await asker.fetch(url.href, {
        method,
        redirect: 'manual',
        headers: { 'user-agent': asker.userAgent, accept: '*/*' },
        signal: deadline,
      });
      // Only the answer's head is wanted; a GET of a large file is not read.
      await response.body?.cancel().catch(() => {});
      const location = response.headers.get('location');
      if (response.status < 300 || response.status >= 400 || !location) {
        const html = /^text\/html\b/i.test(response.headers.get('content-type') ?? '');
        return { status: response.status, url: url.href, stopped: '', html };
      }
      const next = new URL(location, url);
      if (refused(next)) {
        return { status: response.status, url: next.href, stopped: 'refused', html: false };
      }
      if (hop + 1 >= HOPS) {
        return { status: response.status, url: next.href, stopped: 'loop', html: false };
      }
      url = next;
    }
  };
  // Why a link that answered is still probably not the page meant: where it
  // was sent, or what the page says of itself.
  const suspicion = async (url: string, html: boolean): Promise<string | undefined> => {
    if (url !== found.url) {
      const landing = suspectLanding(found.url, url);
      if (landing) return landing;
    }
    if (!html) return undefined;
    try {
      const response = await asker.fetch(url, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'user-agent': asker.userAgent, accept: 'text/html' },
        signal: deadline,
      });
      if (response.status < 200 || response.status >= 300) {
        await response.body?.cancel().catch(() => {});
        return undefined;
      }
      const words = errorPageWords(await bodyStart(response));
      return words === undefined ? undefined : `answered, but the page says "${words}"`;
    } catch {
      // The link answered; a page that will not give its text again is not a suspect for that.
      return undefined;
    }
  };
  // Never the first address either, whatever the caller gathered.
  if (refused(new URL(found.url))) {
    return {
      ...found,
      outcome: 'broken',
      status: 0,
      detail: 'not asked: the site itself, a local address or a person',
    };
  }
  try {
    let answer = await ask('HEAD');
    // Again as a GET where the server may not answer HEAD honestly; not where
    // it refused the check or asked it to slow down, which a GET would only repeat.
    if (!answer.stopped && answer.status >= 400 && !REFUSALS.includes(answer.status)) {
      answer = await ask('GET');
    }
    const finalUrl = answer.url !== found.url ? answer.url : undefined;
    if (answer.stopped === 'loop') {
      return {
        ...found,
        outcome: 'broken',
        status: answer.status,
        detail: `more than ${HOPS} redirects`,
      };
    }
    if (answer.stopped) {
      return {
        ...found,
        outcome: 'moved',
        status: answer.status,
        ...(finalUrl ? { finalUrl } : {}),
        detail: `redirected to ${answer.url}, not followed`,
      };
    }
    const outcome = outcomeOf(answer.status);
    if (outcome === 'ok') {
      const suspect = await suspicion(answer.url, answer.html);
      if (suspect) {
        return {
          ...found,
          outcome: 'suspect',
          status: answer.status,
          ...(finalUrl ? { finalUrl } : {}),
          detail: suspect,
        };
      }
    }
    const resolver = RESOLVERS.includes(new URL(found.url).hostname.toLowerCase());
    if (outcome === 'ok' && finalUrl && !resolver && movedTo(found.url, finalUrl)) {
      return {
        ...found,
        outcome: 'moved',
        status: answer.status,
        finalUrl,
        detail: `now ${finalUrl}`,
      };
    }
    return {
      ...found,
      outcome,
      status: answer.status,
      ...(finalUrl ? { finalUrl } : {}),
      ...(outcome === 'ok' ? {} : { detail: `answered ${answer.status}` }),
    };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : '';
    const message = error instanceof Error ? error.message : String(error);
    return {
      ...found,
      outcome: 'broken',
      status: 0,
      detail: timedOut ? `no answer in ${asker.timeoutMs / 1000} s` : cause || message,
    };
  }
}

/**
 * The order to ask in: hosts taken in turn, so the pause one host is owed is
 * spent asking the others rather than waiting.
 */
export function interleave(links: Found[]): Found[] {
  const byHost = new Map<string, Found[]>();
  for (const link of links) {
    const host = new URL(link.url).hostname;
    byHost.set(host, [...(byHost.get(host) ?? []), link]);
  }
  const queues = [...byHost.values()];
  const order: Found[] = [];
  for (let round = 0; order.length < links.length; round++) {
    for (const queue of queues) {
      const next = queue[round];
      if (next) order.push(next);
    }
  }
  return order;
}

/**
 * Asks for each link, one at a time, at least `pauseMs` between two requests
 * to the same host. `progress` hears of each as it is done.
 */
export async function checkAll(
  links: Found[],
  asker: Asker & { pauseMs: number; sleep?: (ms: number) => Promise<void>; now?: () => number },
  progress?: (done: number, of: number, checked: Checked) => void
): Promise<Checked[]> {
  const sleep = asker.sleep ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));
  const now = asker.now ?? Date.now;
  const last = new Map<string, number>();
  const results: Checked[] = [];
  const order = interleave(links);
  for (const link of order) {
    const host = new URL(link.url).hostname;
    const previous = last.get(host);
    if (previous !== undefined) {
      const wait = previous + asker.pauseMs - now();
      if (wait > 0) await sleep(wait);
    }
    const checked = await check(link, asker);
    last.set(host, now());
    results.push(checked);
    progress?.(results.length, order.length, checked);
  }
  return results.sort((a, b) => a.url.localeCompare(b.url));
}

export function report(
  site: string,
  own: Found[],
  results: Checked[],
  databasesWithoutExample: string[],
  people = 0,
  generated = new Date().toISOString()
): Report {
  const count = (outcome: Outcome) => results.filter((r) => r.outcome === outcome).length;
  return {
    generated,
    site,
    counts: {
      checked: results.length,
      ok: count('ok'),
      moved: count('moved'),
      suspect: count('suspect'),
      broken: count('broken'),
      blocked: count('blocked'),
      own: own.length,
      people,
    },
    own,
    results,
    databasesWithoutExample,
  };
}

/**
 * Moves by where from and where to, most first: a few hundred links moved by
 * one site's reorganisation are one change to make, not a few hundred.
 */
function movedSummary(moved: Checked[]): string[] {
  const by = new Map<string, number>();
  for (const row of moved) {
    const to = row.finalUrl ? new URL(row.finalUrl).hostname : '?';
    const key = `${new URL(row.url).hostname} → ${to}`;
    by.set(key, (by.get(key) ?? 0) + 1);
  }
  if (by.size === 0) return [];
  return [
    '## Moved, by site',
    '',
    '| From → to | Links |',
    '| --------- | ----- |',
    ...[...by]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([key, n]) => `| ${key} | ${n} |`),
    '',
  ];
}

/** Markdown's table cell: no pipes, no line breaks. */
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ');

/** The report for a person: what is broken, what has moved, and where each was found. */
export function markdown(r: Report): string {
  const c = r.counts;
  const section = (title: string, rows: Checked[], why: string) =>
    rows.length
      ? [
          `## ${title} (${rows.length})`,
          '',
          why,
          '',
          '| Link | What happened | Found in |',
          '| ---- | ------------ | -------- |',
          ...rows.map(
            (row) =>
              `| <${cell(row.url)}> | ${cell(row.detail ?? String(row.status))} | ${cell(row.where.join('; '))} |`
          ),
          '',
        ]
      : [`## ${title} (0)`, ''];
  return [
    '# External links',
    '',
    `Checked ${r.generated} for ${r.site}: ${c.checked} outside links; ` +
      `${c.ok} ok, ${c.broken} broken, ${c.suspect} suspect, ${c.moved} moved, ` +
      `${c.blocked} refused the check; ` +
      `${c.own} to the site itself or a local address, not asked; ` +
      `${c.people} to a person's page (ORCID, profiles), neither asked nor listed.`,
    '',
    'Outside sites flake and turn automated visitors away, so nothing here fails the release ' +
      'checks. A broken link is worth a look in a browser before it is changed.',
    '',
    ...section(
      'Broken',
      r.results.filter((x) => x.outcome === 'broken'),
      'An error status, no answer in time, or no connection.'
    ),
    ...section(
      'Suspect',
      r.results.filter((x) => x.outcome === 'suspect'),
      'Answered, but probably not the page meant: sent to a home page or a sign-in page, or a ' +
        'page whose title or heading says it is not there or cannot be viewed.'
    ),
    ...movedSummary(r.results.filter((x) => x.outcome === 'moved')),
    ...section(
      'Moved',
      r.results.filter((x) => x.outcome === 'moved'),
      'Redirected to another site or another page; the link could name where it ends up.'
    ),
    ...section(
      'Refused the check',
      r.results.filter((x) => x.outcome === 'blocked'),
      'Answered 401, 403, 429 or 999: the site turns automated visitors away, so these say ' +
        'nothing either way. Open them in a browser if they matter.'
    ),
    ...(r.databasesWithoutExample.length
      ? [
          `## Databases with no example (${r.databasesWithoutExample.length})`,
          '',
          'The graph gave no identifier to make an example link of, in what was read of it: ' +
            r.databasesWithoutExample.map(cell).join(', ') +
            '.',
          '',
        ]
      : []),
  ].join('\n');
}
