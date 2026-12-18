/**
 * A page's head for an address (specs/038 T016, contracts/head.md): its
 * title, description, canonical address and link-card tags, as the server
 * sends them before any script runs. The site renders in the browser only
 * (research R1), so without this every address was the same page titled
 * "Reactome", and a link-card reader or a crawler that runs no script saw
 * nothing of the page (research R4).
 *
 * Made from three sources:
 *
 * - the build's page index (`site-search-index.json`), for the content pages'
 *   titles and descriptions;
 * - the routes' titles, held to the site's routes by head.spec.ts, with the
 *   title's words shared with the site (`site-text.ts`), so the tab and the
 *   served head never disagree;
 * - the content service, for an object's name, summation, species, diagram and
 *   literature, read once per object and kept in a bounded cache.
 *
 * With it, the page's structured description (T019, `structured-data.ts`, which
 * the site's head service shares): Reactome as a catalogue on the home page, a
 * pathway as a dataset of the release (the content service's database version,
 * read every few minutes), an entity as its kind, and an article.
 *
 * The content service is never waited on for more than 1.5 s: past that the
 * page goes with the site's default head for its kind of address, and the
 * answer, when it comes, is kept for the next request.
 *
 * serve-prod.js loads this (Node strips the types) and fills each page's head
 * with it (T017), answering 404 where `headFor` says an address is not a page
 * (`status: 404`, T021). An address is a page unless something says it is not:
 * the build's page index, which a content-shaped path must be in, or the
 * content service's own "not found" for an object's id. A slow or failing
 * content service, or an index that cannot be read, gives the default head and
 * a 200, never a 404.
 */
import type { Routes } from '../../projects/contract/routes.ts';
import {
  HOME_TITLE,
  SITE_DESCRIPTION,
  STRUCTURED_DATA_ID,
  cutAtWord,
  defaultCard,
  headTags,
  objectCard,
  pageTitle,
  summaryOf,
  type Card,
} from '../../projects/website-angular/src/utils/site-text.ts';
import {
  articleLd,
  citationsOf,
  curatorsOf,
  dataCatalogLd,
  describesVersion,
  objectLd,
  type DescribedObject,
  type JsonLd,
} from '../../projects/website-angular/src/utils/structured-data.ts';

/** The content service's answer for one object, as the contract describes it. */
type QueryAnswer = Routes['GET /ContentService/data/query/{id}'];

/** What kind of page an address is (contracts/head.md, by row). */
type HeadKind = 'home' | 'content' | 'route' | 'detail' | 'pathway-browser' | 'other' | 'not-found';

/** A page's head, before it is written as tags. */
export interface Head {
  kind: HeadKind;
  title: string;
  description?: string;
  canonical?: string;
  image?: Card;
  /** The structured description (T019): the home page's, a pathway's, an article's, an entity's. */
  jsonLd?: JsonLd;
  status: 200 | 404;
  noindex: boolean;
}

/** What the head needs of an object of the graph, read from the content service. */
export interface ObjectRecord extends DescribedObject {
  dbId: number;
  hasDiagram: boolean;
  hasEHLD: boolean;
  citations: string[];
}

/** How long a page waits for the content service before going with the default head. */
export const CONTENT_LIMIT_MS = 1500;

/**
 * The routes with a fixed title, as app.routes.ts (and the top-level routes
 * file, for the Pathway Browser) title them; held to both by head.spec.ts.
 * `/` is the home page and `/404` the not-found page, so neither is here.
 */
export const ROUTE_TITLES: Readonly<Record<string, string>> = {
  '/idg': 'IDG',
  '/about/news': 'News',
  '/about/logo': 'Our Logo',
  '/about/release-calendar': 'Release Calendar',
  '/about/editorial-calendar': 'Editorial Calendar',
  '/community/partners': 'Partners',
  '/community/resources': 'Resources',
  '/community/collaboration': 'Collaboration',
  '/community/icon-lib': 'Icon Library',
  '/community/icon-lib/:id': 'Icon Library',
  '/community/contributors': 'Contributors',
  '/documentation/faq': 'FAQ',
  '/download-data': 'Download Data',
  '/content/reactome-research-spotlight': 'Research Spotlight',
  '/content/toc': 'Table of Contents',
  '/content/doi': 'DOIs',
  '/content/schema': 'Data Schema',
  '/dataSchema': 'Data Schema',
  '/content/query': 'Search',
  '/ContentService': 'Content Service API',
  '/AnalysisService': 'Analysis Service API',
  '/PathwayBrowser': 'Pathway Browser',
};

/**
 * The routes with no title of their own: pages that name themselves once
 * their data arrives. An article's is its content file's; the rest get the
 * site's title from the server. Held to the routes files by head.spec.ts.
 */
export const UNTITLED_ROUTES: readonly string[] = [
  '/about/news/:slug',
  '/content/reactome-research-spotlight/:slug',
  '/content/schema/:className',
  '/dataSchema/:className',
  '/dataSchema/:className/:dbId',
  '/content/detail/interactor/:acc',
  '/content/detail/icon/:id',
  '/content/detail/person/:id',
  '/content/detail/:id',
  '/PathwayBrowser/:id',
];

/** The article sections, whose articles' titles name the section after them. */
const ARTICLE_SECTIONS: Readonly<Record<string, string>> = {
  '/about/news/': 'News',
  '/content/reactome-research-spotlight/': 'Research Spotlight',
};

/**
 * Old addresses the site redirects to their new home, as the routes files'
 * `redirectTo` has them (held to them by head.spec.ts); a page's canonical
 * address is the new one. `**` is the rest of the path.
 */
export const LEGACY_REDIRECTS: readonly (readonly [string, string])[] = [
  ['/pathwaybrowser', '/PathwayBrowser'],
  ['/beta/PathwayBrowser', '/PathwayBrowser'],
  ['/beta/PathwayBrowser/:id', '/PathwayBrowser/:id'],
  ['/reacfoam', '/PathwayBrowser'],
  ['/content/schema/:className/instance/:dbId', '/dataSchema/:className/:dbId'],
  ['/content/schema/:className/instance', '/dataSchema/:className'],
  ['/dataSchema/:className/instance/:dbId', '/dataSchema/:className/:dbId'],
  ['/dataSchema/:className/instance', '/dataSchema/:className'],
  ['/what-is-reactome', '/about/what-is-reactome'],
  ['/license', '/about/license'],
  ['/icon-lib', '/community/icon-lib'],
  ['/icon-lib/:id', '/community/icon-lib/:id'],
  ['/icon-info', '/documentation/icon-info'],
  ['/content/contributors', '/community/contributors'],
  ['/userguide', '/documentation/userguide'],
  ['/userguide/:page', '/documentation/userguide/:page'],
  ['/user/guide/:page', '/documentation/userguide/:page'],
  ['/dev', '/documentation/dev'],
  ['/dev/:page', '/documentation/dev/:page'],
  ['/dev/:section/:page', '/documentation/dev/:section/:page'],
  // The ones the routes compute: the query and fragment two of them add are
  // not part of a canonical address.
  ['/gsa/**', '/PathwayBrowser'],
  ['/tag/**', '/about/news'],
  ['/community/training', '/documentation'],
];

/** A route's path as a pattern: `:name` one segment, `**` the rest. */
function routePattern(route: string): RegExp {
  const rest = route.endsWith('/**');
  const segments = (rest ? route.slice(0, -3) : route)
    .split('/')
    .map((segment) =>
      segment.startsWith(':')
        ? `(?<${segment.slice(1)}>[^/]+)`
        : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    );
  return new RegExp(`^${segments.join('/')}${rest ? '(?:/.*)?' : ''}$`);
}

const LEGACY = LEGACY_REDIRECTS.map(([from, to]) => ({ from: routePattern(from), to }));
const TITLED = Object.entries(ROUTE_TITLES).map(([route, title]) => ({
  pattern: routePattern(route),
  title,
}));
const UNTITLED = UNTITLED_ROUTES.map(routePattern);

/** An address's path with its old form replaced by the new, as the site redirects it. */
export function resolveLegacy(path: string): string {
  for (const { from, to } of LEGACY) {
    const match = from.exec(path);
    if (match)
      return to.replace(/:([A-Za-z]+)/g, (whole, name: string) => match.groups?.[name] ?? whole);
  }
  return path;
}

/** A stable id as the site writes it in addresses, without its version. */
const STABLE_ID = /^R-[A-Z]{3}-\d+$/;

/**
 * The Pathway Browser's render page, `render` and `render/:pathwayId` in its
 * routes (projects/pathway-browser/src/app/app-routing.module.ts), declared
 * before the viewport that would otherwise read "render" as an id.
 */
const PATHWAY_BROWSER_RENDER = /^\/PathwayBrowser\/render(?:\/[^/]+)?$/;

/** What the detail pages and the Pathway Browser accept as an object's id. */
const OBJECT_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;

/** An object's card: a pathway's picture of its own where it has one (T020), else the default. */
function cardFor(origin: string, object?: ObjectRecord): Card {
  return object ? objectCard(origin, object) : defaultCard(origin);
}

interface IndexedPage {
  title: string;
  description?: string;
  /** An article's `date` and byline, as written. */
  date?: string;
  author?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The page index generate-index.ts writes, by address; undefined when it is
 * not one, so that a build whose index cannot be read sends every content
 * page the default head rather than calling each one missing.
 */
export function readPageIndex(pageIndex: unknown): Map<string, IndexedPage> | undefined {
  if (!Array.isArray(pageIndex) || pageIndex.length === 0) return undefined;
  const pages = new Map<string, IndexedPage>();
  for (const page of pageIndex) {
    if (!isRecord(page)) return undefined;
    const { url, title, description, body, date, author } = page;
    if (typeof url !== 'string' || !url.startsWith('/') || typeof title !== 'string')
      return undefined;
    // An index from before the description was added: its text, from the start.
    const text =
      typeof description === 'string' && description.trim()
        ? description
        : typeof body === 'string' && body.trim()
          ? body
          : undefined;
    const indexed: IndexedPage = text ? { title, description: cutAtWord(text) } : { title };
    if (typeof date === 'string' && date.trim()) indexed.date = date;
    if (typeof author === 'string' && author.trim()) indexed.author = author;
    pages.set(url, indexed);
  }
  return pages;
}

/** A bounded cache, least recently used out first, each entry kept for `ttlMs`. */
export class LruCache<V> {
  private readonly entries = new Map<string, { value: V; expires: number }>();
  private readonly size: number;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(size: number, ttlMs: number, now: () => number = Date.now) {
    this.size = size;
    this.ttlMs = ttlMs;
    this.now = now;
  }

  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    if (entry.expires <= this.now()) return undefined;
    this.entries.set(key, entry);
    return entry.value;
  }

  /** Keeps `value` for the cache's time, or for `ttlMs` where given. */
  set(key: string, value: V, ttlMs: number = this.ttlMs): void {
    this.entries.delete(key);
    this.entries.set(key, { value, expires: this.now() + ttlMs });
    while (this.entries.size > this.size) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }

  get count(): number {
    return this.entries.size;
  }
}

/** Whether a content-service answer is an object, checked as far as the head reads it. */
function isQueryAnswer(value: unknown): value is QueryAnswer {
  return (
    isRecord(value) &&
    typeof value['dbId'] === 'number' &&
    typeof value['displayName'] === 'string' &&
    typeof value['schemaClass'] === 'string'
  );
}

/** What the head needs of an object, from the content service's answer for it. */
export function objectRecord(answer: QueryAnswer): ObjectRecord {
  const record: ObjectRecord = {
    dbId: answer.dbId,
    displayName: answer.displayName,
    schemaClass: answer.schemaClass,
    hasDiagram: 'hasDiagram' in answer && answer.hasDiagram === true,
    hasEHLD: 'hasEHLD' in answer && answer.hasEHLD === true,
    citations: [],
  };
  if ('stId' in answer && typeof answer.stId === 'string') record.stId = answer.stId;
  if ('speciesName' in answer && typeof answer.speciesName === 'string')
    record.speciesName = answer.speciesName;
  const summary = summaryOf('summation' in answer ? answer.summation : undefined);
  if (summary) record.summary = summary;
  record.citations = citationsOf(
    'literatureReference' in answer ? answer.literatureReference : undefined
  );
  // Whoever the answer names whole: the flat query writes each edit without
  // its authors, so for now every pathway is Reactome's (contracts/head.md).
  const curators = curatorsOf(answer);
  if (curators.creators.length || curators.contributors.length) record.curators = curators;
  return record;
}

/** The content service's answer: an object, none (404), or a failure (thrown). */
export type FetchContent = (url: string, init: { signal: AbortSignal }) => Promise<Response>;

export interface HeadOptions {
  /**
   * The deployment's own public origin, which canonical addresses name, where
   * `headFor` is not given the request's.
   */
  origin: string;
  /** The build's page index, as read from `site-search-index.json`. */
  pageIndex: unknown;
  /**
   * The current page index, in place of `pageIndex`, for a server whose build
   * is rewritten under it: read for each address, and its pages read again
   * whenever it gives another value.
   */
  currentPageIndex?: () => unknown;
  /** Where the content service answers, without a trailing slash. */
  contentService: string;
  /** Fetch, replaceable in tests. */
  fetchContent?: FetchContent;
  /** How long a page waits for the content service. */
  limitMs?: number;
  /** How long a request to the content service may run on, filling the cache. */
  requestMs?: number;
  /** How many objects are kept, and for how long. */
  cacheSize?: number;
  cacheTtlMs?: number;
  /**
   * How long the content service's "not found" for an id is kept, and its
   * failure: briefly, so a crawler asking for made-up ids asks it once a while
   * per id, and a content service that is back is soon heard.
   */
  notFoundTtlMs?: number;
  failureTtlMs?: number;
  /**
   * How many requests to the content service may run at once. Past it, a page
   * is sent with the default head (a 200), and nothing is asked.
   */
  maxInFlight?: number;
  now?: () => number;
}

/** What the head remembers of an id the content service gave no object for. */
type Miss = 'not-found' | 'failed';

const TIMED_OUT = Symbol('timed out');

/** How long the release's number is kept before it is read again. */
const RELEASE_TTL_MS = 10 * 60 * 1000;

/** The site's own head for a kind of address, when nothing more is known. */
function siteHead(origin: string, kind: HeadKind, title: string, canonical?: string): Head {
  const head: Head = {
    kind,
    title,
    description: SITE_DESCRIPTION,
    image: cardFor(origin),
    status: 200,
    noindex: false,
  };
  if (canonical) head.canonical = canonical;
  return head;
}

/** The head of an address that is not a page: its title and noindex, nothing else. */
function notFoundHead(): Head {
  return { kind: 'not-found', title: pageTitle('Page not found'), status: 404, noindex: true };
}

/** A path as the site matches it: decoded, without a trailing slash. */
function sitePath(pathname: string): string {
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    // A malformed escape: matched as it is, and so found nowhere.
  }
  return path.length > 1 ? path.replace(/\/+$/, '') || '/' : path;
}

/**
 * The head source for a deployment: `headFor(address)` gives an address's head
 * (contracts/head.md), reading objects from the content service through one
 * bounded cache. `address` is the path and query the request named.
 */
export function headSource(options: HeadOptions) {
  const defaultOrigin = options.origin.replace(/\/+$/, '');
  let indexRead: unknown = undefined;
  let pages: Map<string, IndexedPage> | undefined;
  let indexKnown = false;
  /** The page index's pages, read again when the index given is another. */
  function currentPages(): Map<string, IndexedPage> | undefined {
    const index = options.currentPageIndex ? options.currentPageIndex() : options.pageIndex;
    if (!indexKnown || index !== indexRead) {
      indexRead = index;
      pages = readPageIndex(index);
      indexKnown = true;
    }
    return pages;
  }
  const fetchContent: FetchContent = options.fetchContent ?? ((url, init) => fetch(url, init));
  const limitMs = options.limitMs ?? CONTENT_LIMIT_MS;
  const requestMs = options.requestMs ?? 10_000;
  const cache = new LruCache<ObjectRecord>(
    options.cacheSize ?? 2000,
    options.cacheTtlMs ?? 24 * 60 * 60 * 1000,
    options.now
  );
  const misses = new LruCache<Miss>(
    options.cacheSize ?? 2000,
    options.notFoundTtlMs ?? 5 * 60 * 1000,
    options.now
  );
  const failureTtlMs = options.failureTtlMs ?? 60 * 1000;
  const maxInFlight = options.maxInFlight ?? 16;
  const pending = new Map<string, Promise<ObjectRecord | null>>();
  const clock = options.now ?? Date.now;

  /** An object by the id an address names: null when the content service has none. */
  async function readObject(id: string): Promise<ObjectRecord | null> {
    const url = `${options.contentService}/ContentService/data/query/${encodeURIComponent(id)}`;
    const response = await fetchContent(url, { signal: AbortSignal.timeout(requestMs) });
    // Not found only when the content service says so in its own envelope: a
    // 404 from anything else in the way (a proxy, a server that is not the
    // content service) says nothing of the object, and is a failure.
    if (response.status === 404) {
      const body: unknown = await response.json().catch(() => undefined);
      if (isRecord(body) && body['code'] === 404) {
        misses.set(id, 'not-found');
        return null;
      }
      throw new Error("a 404 that is not the content service's");
    }
    if (!response.ok) throw new Error(`the content service answered ${response.status}`);
    const answer: unknown = await response.json();
    if (!isQueryAnswer(answer)) throw new Error('the content service answered no object');
    const record = objectRecord(answer);
    // Kept by the id asked for and by its stable id: an old form and the
    // stable id are one object, read once.
    cache.set(id, record);
    if (record.stId && record.stId !== id) cache.set(record.stId, record);
    return record;
  }

  /** An object, from the cache or the content service, one request at a time per id. */
  function objectFor(id: string): Promise<ObjectRecord | null> {
    const cached = cache.get(id);
    if (cached) return Promise.resolve(cached);
    const missed = misses.get(id);
    if (missed === 'not-found') return Promise.resolve(null);
    if (missed === 'failed') return Promise.reject(new Error('the content service failed lately'));
    let request = pending.get(id);
    if (!request) {
      if (pending.size >= maxInFlight)
        return Promise.reject(new Error('the content service is asked for enough at once'));
      request = readObject(id)
        .catch((error: unknown) => {
          misses.set(id, 'failed', failureTtlMs);
          throw error;
        })
        .finally(() => pending.delete(id));
      pending.set(id, request);
    }
    return request;
  }

  /**
   * The release's number, which a pathway's description names as its version
   * (T019): the content service's database version, read once in a while.
   * Undefined where it cannot say (a curation graph has none), never thrown.
   */
  let release: { value: string; expires: number } | undefined;
  let releasePending: Promise<string | undefined> | undefined;
  async function readRelease(): Promise<string | undefined> {
    const url = `${options.contentService}/ContentService/data/database/version`;
    const response = await fetchContent(url, { signal: AbortSignal.timeout(requestMs) });
    if (!response.ok) return undefined;
    const text = (await response.text()).trim();
    return /^\d{1,6}$/.test(text) ? text : undefined;
  }
  function releaseVersion(): Promise<string | undefined> {
    if (release && release.expires > clock()) return Promise.resolve(release.value);
    releasePending ??= readRelease()
      .then(
        (value) => {
          if (value) release = { value, expires: clock() + RELEASE_TTL_MS };
          return value;
        },
        () => undefined
      )
      .finally(() => {
        releasePending = undefined;
      });
    return releasePending;
  }

  /** What `request` gives, or TIMED_OUT past `ms` (the request goes on, and fills its cache). */
  async function within<T>(request: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(() => resolve(TIMED_OUT), Math.max(0, ms));
    });
    // A failure after the limit is nobody's to hear, but is kept a while.
    request.catch(() => undefined);
    try {
      return await Promise.race([request, limit]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The head of a detail page or a Pathway Browser address for an object's id. */
  async function objectHead(
    origin: string,
    kind: 'detail' | 'pathway-browser',
    id: string
  ): Promise<Head> {
    const route = kind === 'detail' ? '/content/detail/' : '/PathwayBrowser/';
    const fallback = () =>
      siteHead(
        origin,
        kind,
        kind === 'detail' ? pageTitle() : pageTitle(ROUTE_TITLES['/PathwayBrowser']),
        STABLE_ID.test(id) ? origin + route + id : undefined
      );
    const started = clock();
    // Asked beside the object, so a pathway's waits no longer than the object.
    const version = releaseVersion();
    let object: ObjectRecord | null | typeof TIMED_OUT;
    try {
      object = await within(objectFor(id), limitMs);
    } catch {
      return fallback();
    }
    if (object === TIMED_OUT) return fallback();
    if (object === null) return notFoundHead();
    const name = object.displayName;
    const title =
      kind === 'detail'
        ? pageTitle(object.stId ? `${name} (${object.stId})` : name)
        : pageTitle(name, ROUTE_TITLES['/PathwayBrowser']);
    const head = siteHead(
      origin,
      kind,
      title,
      origin + route + encodeURIComponent(object.stId ?? id)
    );
    if (object.summary) head.description = cutAtWord(object.summary);
    head.image = cardFor(origin, object);
    let release: string | undefined;
    if (describesVersion(object.schemaClass)) {
      const known = await within(version, limitMs - (clock() - started));
      if (known !== TIMED_OUT) release = known;
    }
    const jsonLd = objectLd(origin, object, release);
    if (jsonLd) head.jsonLd = jsonLd;
    return head;
  }

  /**
   * An address's head. `requestOrigin` is the origin the request was made to,
   * which canonical addresses then name; without it, the deployment's.
   */
  async function headFor(address: string, requestOrigin?: string): Promise<Head> {
    const origin = requestOrigin?.replace(/\/+$/, '') ?? defaultOrigin;
    const pages = currentPages();
    // A path and query, read after a fixed base: a path that starts `//` is a
    // path, not another host, and reads as the path with one slash. (A request
    // in absolute form names its whole address, which is read as it is.)
    let url: URL;
    try {
      url = new URL(address.startsWith('/') ? 'http://site.invalid' + address : address);
    } catch {
      return notFoundHead();
    }
    const path = resolveLegacy(sitePath(url.pathname.replace(/^\/{2,}/, '/')));
    const canonical = origin + encodeURI(path);

    if (path === '/') {
      const home = siteHead(origin, 'home', HOME_TITLE, origin + '/');
      home.jsonLd = dataCatalogLd(origin, SITE_DESCRIPTION);
      return home;
    }
    if (path === '/404') return notFoundHead();

    const detail = /^\/content\/detail\/([^/]+)$/.exec(path)?.[1];
    if (detail && !['interactor', 'icon', 'person'].includes(detail))
      return OBJECT_ID.test(detail) ? objectHead(origin, 'detail', detail) : notFoundHead();
    // The headless render page, which the render service draws figures with.
    if (PATHWAY_BROWSER_RENDER.test(path))
      return siteHead(origin, 'other', pageTitle(ROUTE_TITLES['/PathwayBrowser']), canonical);
    // The Pathway Browser's viewport takes the whole rest of the path, and
    // reads its first segment as the object's id.
    const browsed = /^\/PathwayBrowser\/([^/]+)(?:\/.*)?$/.exec(path)?.[1];
    if (browsed)
      return OBJECT_ID.test(browsed)
        ? objectHead(origin, 'pathway-browser', browsed)
        : notFoundHead();

    const titled = TITLED.find(({ pattern }) => pattern.test(path));
    if (titled) return siteHead(origin, 'route', pageTitle(titled.title), canonical);

    const page = pages?.get(path);
    const section = Object.entries(ARTICLE_SECTIONS).find(([prefix]) =>
      path.startsWith(prefix)
    )?.[1];
    if (page) {
      const head = siteHead(origin, 'content', pageTitle(page.title, section), canonical);
      if (page.description) head.description = page.description;
      // A news story or research spotlight: an article, by its byline or Reactome.
      if (section)
        head.jsonLd = articleLd(origin, {
          ...page,
          url: canonical,
          image: cardFor(origin).url,
        });
      return head;
    }
    // An article the index does not have is no page; the other untitled
    // routes are pages that name themselves in the browser.
    if (!section && UNTITLED.some((pattern) => pattern.test(path)))
      return siteHead(origin, 'other', pageTitle(), canonical);
    if (!pages) return siteHead(origin, 'other', pageTitle(), canonical);
    return notFoundHead();
  }

  return { headFor, cache };
}

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": '#39' }[c]};`
  );

/** JSON inside a script element: nothing in it can close the element or open a comment. */
const scriptJson = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/[\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`);

/** The head as the tags contracts/head.md lists (site-text.ts's headTags), each value HTML-escaped. */
export function renderHead(head: Head): string {
  const tags = headTags({
    title: head.title,
    description: head.description,
    canonical: head.canonical,
    image: head.image,
    jsonLd: head.jsonLd,
    noindex: head.noindex,
    notFound: head.status === 404,
  }).map((tag) => {
    switch (tag.kind) {
      case 'title':
        return `<title>${escapeHtml(tag.text)}</title>`;
      case 'meta':
        return `<meta ${tag.attribute}="${tag.key}" content="${escapeHtml(tag.content)}" />`;
      case 'canonical':
        return `<link rel="canonical" href="${escapeHtml(tag.href)}" />`;
      case 'json-ld':
        return `<script type="application/ld+json" id="${STRUCTURED_DATA_ID}">${scriptJson(tag.data)}</script>`;
    }
  });
  return tags.join('\n');
}
