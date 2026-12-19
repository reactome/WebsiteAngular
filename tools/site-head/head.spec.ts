// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Pathway } from '../../projects/contract/graph-core.ts';
import {
  CONTENT_LIMIT_MS,
  LEGACY_REDIRECTS,
  LruCache,
  ROUTE_TITLES,
  UNTITLED_ROUTES,
  headSource,
  objectRecord,
  readPageIndex,
  renderHead,
  resolveLegacy,
  type FetchContent,
  type HeadOptions,
} from './head.ts';
import {
  dataCatalogLd,
  datasetLd,
} from '../../projects/website-angular/src/utils/structured-data.ts';
import {
  SITE_DESCRIPTION,
  cutAtWord,
  pageTitle,
  plainText,
} from '../../projects/website-angular/src/utils/site-text.ts';

const ROOT = path.join(import.meta.dirname, '..', '..');
const ORIGIN = 'https://test.example.org';
const CONTENT = 'http://content.invalid';
const CARD = `${ORIGIN}/assets/share/reactome-card.png`;

/** A page index as generate-index.ts writes it, cut down. */
const INDEX = [
  {
    url: '/about/what-is-reactome',
    title: 'What is Reactome?',
    body: 'Reactome is a database. It has pathways.',
    description: 'Reactome is a database.',
  },
  {
    url: '/about/news/42-a-story',
    title: 'A story',
    body: 'Something happened.',
    description: 'Something happened.',
    date: '2026-12-01',
    author: 'Test Person',
  },
  {
    url: '/content/reactome-research-spotlight/7-a-finding',
    title: 'A finding',
    body: 'Found.',
    description: 'Found.',
  },
  { url: '/documentation/userguide/pathway-browser', title: 'Pathway Browser', body: 'Old index.' },
  { url: '/about/logo', title: 'Logo from the content', body: 'The route titles this.' },
];

/** A summation long enough to be cut, with the markup summations carry. */
const SUMMATION =
  'Apoptosis is a <i>distinct</i> form of cell death that is functionally and morphologically ' +
  'different from necrosis.<br>Nuclear chromatin condensation &amp; cytoplasmic shrinking, ' +
  'dilated endoplasmic reticulum, and membrane blebbing characterize apoptosis in general.';

/** The content service's /data/query/{id} for a pathway, as findById writes one. */
const PATHWAY: Pathway<number> = {
  dbId: 109581,
  stId: 'R-HSA-109581',
  displayName: 'Apoptosis',
  className: 'Pathway',
  schemaClass: 'Pathway',
  speciesName: 'Homo sapiens',
  hasDiagram: true,
  summation: [
    {
      dbId: 1,
      displayName: 's',
      className: 'Summation',
      schemaClass: 'Summation',
      text: SUMMATION,
    },
  ],
  literatureReference: [
    {
      dbId: 2,
      displayName: 'a',
      className: 'LiteratureReference',
      schemaClass: 'LiteratureReference',
      title: 'a',
      year: 2000,
      pubMedIdentifier: 123,
    },
    {
      dbId: 3,
      displayName: 'b',
      className: 'LiteratureReference',
      schemaClass: 'LiteratureReference',
      title: 'b',
      year: 2001,
      url: 'https://doi.org/10.1000/xyz',
    },
    {
      dbId: 4,
      displayName: 'c',
      className: 'URL',
      schemaClass: 'URL',
      title: 'c',
      uniformResourceLocator: 'https://example.org/c',
    },
    {
      dbId: 5,
      displayName: 'd',
      className: 'LiteratureReference',
      schemaClass: 'LiteratureReference',
      title: 'd',
      year: 2002,
      pubMedIdentifier: 123,
    },
    6,
  ],
};

interface Stub {
  fetchContent: FetchContent;
  /** The objects asked for, by the id each was asked by. */
  asked: string[];
  /** How many times the release's number was asked for. */
  releases?: () => number;
}

/** The release the stub content service names. */
const RELEASE = '98';

/** A content service that knows the given objects by each of their ids, and its release. */
function contentService(
  objects: Record<string, unknown>,
  {
    delayMs = 0,
    status,
    release = () => new Response(RELEASE, { status: 200 }),
  }: { delayMs?: number; status?: () => number; release?: () => Response | Promise<Response> } = {}
): Stub {
  const asked: string[] = [];
  let releases = 0;
  const fetchContent: FetchContent = async (url) => {
    if (url === `${CONTENT}/ContentService/data/database/version`) {
      releases++;
      return release();
    }
    const id = decodeURIComponent(url.slice(`${CONTENT}/ContentService/data/query/`.length));
    asked.push(id);
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    const forced = status?.();
    if (forced) return new Response('{"code":500}', { status: forced });
    const object = objects[id];
    return object
      ? new Response(JSON.stringify(object), { status: 200 })
      : new Response('{"code":404,"reason":"Not Found"}', { status: 404 });
  };
  return { fetchContent, asked, releases: () => releases };
}

function source(stub: Stub, more: Partial<HeadOptions> = {}) {
  return headSource({
    origin: ORIGIN + '/',
    pageIndex: INDEX,
    contentService: CONTENT,
    fetchContent: stub.fetchContent,
    ...more,
  });
}

const PATHWAYS = { 'R-HSA-109581': PATHWAY, '109581': PATHWAY, 'R-HSA-109581.3': PATHWAY };

describe('the head, by kind of address (contracts/head.md)', () => {
  it('names the home page and describes the site', async () => {
    const head = await source(contentService({})).headFor('/');
    expect(head).toEqual({
      kind: 'home',
      title: 'Reactome Pathway Knowledgebase',
      description:
        'Reactome is a free, open-source, curated and peer-reviewed pathway database, with tools to visualise, interpret and analyse pathway knowledge.',
      canonical: `${ORIGIN}/`,
      image: { url: CARD, width: 1200, height: 630, alt: 'The Reactome logo' },
      jsonLd: dataCatalogLd(ORIGIN, SITE_DESCRIPTION),
      status: 200,
      noindex: false,
    });
  });

  it('titles a content page as the tab does, and describes it from the index', async () => {
    const { headFor } = source(contentService({}));
    const page = await headFor('/about/what-is-reactome/?utm=x');
    expect(page.title).toBe('What is Reactome? · Reactome');
    expect(page.description).toBe('Reactome is a database.');
    expect(page.canonical).toBe(`${ORIGIN}/about/what-is-reactome`);
    expect(page.image?.url).toBe(CARD);
    // An article names its section after it, as article.component.ts does.
    expect((await headFor('/about/news/42-a-story')).title).toBe('A story · News · Reactome');
    expect((await headFor('/content/reactome-research-spotlight/7-a-finding')).title).toBe(
      'A finding · Research Spotlight · Reactome'
    );
    // An index from before descriptions: the text from its start.
    expect((await headFor('/documentation/userguide/pathway-browser')).description).toBe(
      'Old index.'
    );
  });

  it('gives an old address the canonical address of its new home', async () => {
    const { headFor } = source(contentService({}));
    const old = await headFor('/what-is-reactome');
    expect(old.canonical).toBe(`${ORIGIN}/about/what-is-reactome`);
    expect(old.title).toBe('What is Reactome? · Reactome');
    expect((await headFor('/userguide/pathway-browser')).canonical).toBe(
      `${ORIGIN}/documentation/userguide/pathway-browser`
    );
    expect(resolveLegacy('/gsa')).toBe('/PathwayBrowser');
    expect(resolveLegacy('/gsa/home')).toBe('/PathwayBrowser');
    expect(resolveLegacy('/dev/a/b')).toBe('/documentation/dev/a/b');
    expect(resolveLegacy('/tag/release')).toBe('/about/news');
    expect(resolveLegacy('/tag/release/page/2')).toBe('/about/news');
    expect(resolveLegacy('/about/license')).toBe('/about/license');
  });

  it('titles a route with a fixed title by it, ahead of a content file at the same address', async () => {
    const { headFor } = source(contentService({}));
    const download = await headFor('/download-data');
    expect(download.title).toBe('Download Data · Reactome');
    expect(download.description).toBe(SITE_DESCRIPTION);
    expect(download.canonical).toBe(`${ORIGIN}/download-data`);
    expect((await headFor('/about/logo')).title).toBe('Our Logo · Reactome');
    // The query is not part of the canonical address.
    const search = await headFor('/content/query?q=TP53');
    expect(search.title).toBe('Search · Reactome');
    expect(search.canonical).toBe(`${ORIGIN}/content/query`);
    const browser = await headFor('/PathwayBrowser?analysis=x');
    expect(browser.title).toBe('Pathway Browser · Reactome');
    expect(browser.canonical).toBe(`${ORIGIN}/PathwayBrowser`);
  });

  it("titles an object's detail page by its name and stable id, and describes it by its summation", async () => {
    const head = await source(contentService(PATHWAYS)).headFor('/content/detail/R-HSA-109581');
    expect(head.kind).toBe('detail');
    expect(head.title).toBe(pageTitle('Apoptosis (R-HSA-109581)'));
    expect(head.title).toBe('Apoptosis (R-HSA-109581) · Reactome');
    expect(head.canonical).toBe(`${ORIGIN}/content/detail/R-HSA-109581`);
    expect(head.description).toBe(
      'Apoptosis is a distinct form of cell death that is functionally and morphologically ' +
        'different from necrosis. Nuclear chromatin condensation & cytoplasmic…'
    );
    expect(head.image?.url).toBe(`${ORIGIN}/RenderService/render/R-HSA-109581.png?maxSize=1200`);
    expect(head.status).toBe(200);
  });

  it("gives a dbId's or a versioned id's page the stable id's canonical address", async () => {
    const { headFor } = source(contentService(PATHWAYS));
    for (const address of ['/content/detail/109581', '/content/detail/R-HSA-109581.3/']) {
      const head = await headFor(address);
      expect(head.canonical, address).toBe(`${ORIGIN}/content/detail/R-HSA-109581`);
      expect(head.title, address).toBe('Apoptosis (R-HSA-109581) · Reactome');
    }
  });

  it('titles a pathway in the Pathway Browser as its viewport does, and ignores the query', async () => {
    const head = await source(contentService(PATHWAYS)).headFor(
      '/PathwayBrowser/109581?analysis=abc&flg=TP53'
    );
    expect(head.kind).toBe('pathway-browser');
    expect(head.title).toBe('Apoptosis · Pathway Browser · Reactome');
    expect(head.canonical).toBe(`${ORIGIN}/PathwayBrowser/R-HSA-109581`);
    expect(head.description).toMatch(/^Apoptosis is a distinct form/);
    // The old preview's address is the Pathway Browser's.
    const old = await source(contentService(PATHWAYS)).headFor('/beta/PathwayBrowser/R-HSA-109581');
    expect(old.canonical).toBe(`${ORIGIN}/PathwayBrowser/R-HSA-109581`);
  });

  it('reads a path that starts with two slashes as a path, as the one with one', async () => {
    const heads = source(contentService(PATHWAYS));
    const pairs: [string, string][] = [
      ['//PathwayBrowser/R-HSA-109581', '/PathwayBrowser/R-HSA-109581'],
      ['//about/what-is-reactome?x=1', '/about/what-is-reactome?x=1'],
      ['///about/news/42-a-story', '/about/news/42-a-story'],
      ['//no-such-page', '/no-such-page'],
    ];
    for (const [doubled, single] of pairs) {
      expect(await heads.headFor(doubled)).toEqual(await heads.headFor(single));
    }
    expect((await heads.headFor('//PathwayBrowser/R-HSA-109581')).status).toBe(200);
    // A request in absolute form names its host and path.
    expect((await heads.headFor('http://other.example/about/what-is-reactome')).title).toBe(
      'What is Reactome? · Reactome'
    );
  });

  it('describes an object with no summation by the site', async () => {
    const entity = {
      dbId: 9,
      stId: 'R-HSA-9',
      displayName: 'TP53 [nucleoplasm]',
      className: 'Protein',
      schemaClass: 'EntityWithAccessionedSequence',
    };
    const head = await source(contentService({ 'R-HSA-9': entity })).headFor(
      '/content/detail/R-HSA-9'
    );
    expect(head.title).toBe('TP53 [nucleoplasm] (R-HSA-9) · Reactome');
    expect(head.description).toBe(SITE_DESCRIPTION);
  });

  it("gives the site's title to a page that names itself in the browser", async () => {
    const { headFor } = source(contentService({}));
    for (const address of ['/dataSchema/Pathway', '/content/detail/interactor/P04637']) {
      const head = await headFor(address);
      expect(head.title, address).toBe('Reactome');
      expect(head.status, address).toBe(200);
      expect(head.canonical, address).toBe(ORIGIN + address);
    }
  });

  it('says an address that is no page is not found: no description, no card, noindex', async () => {
    const { headFor } = source(contentService(PATHWAYS));
    const notFound = {
      kind: 'not-found',
      title: 'Page not found · Reactome',
      status: 404,
      noindex: true,
    };
    expect(await headFor('/no-such-page')).toEqual(notFound);
    expect(await headFor('/about/news/999-no-such-story')).toEqual(notFound);
    expect(await headFor('/content/detail/R-HSA-0000000')).toEqual(notFound);
    expect(await headFor('/PathwayBrowser/R-HSA-0000000')).toEqual(notFound);
    expect(await headFor('/404')).toEqual(notFound);
  });

  it("names the request's origin where it is given, and the deployment's where not", async () => {
    const { headFor } = source(contentService(PATHWAYS));
    const asked = await headFor('/content/detail/109581', 'http://beta.test.example/');
    expect(asked.canonical).toBe('http://beta.test.example/content/detail/R-HSA-109581');
    expect(asked.image?.url).toBe(
      'http://beta.test.example/RenderService/render/R-HSA-109581.png?maxSize=1200'
    );
    expect((await headFor('/about/what-is-reactome')).canonical).toBe(
      `${ORIGIN}/about/what-is-reactome`
    );
  });

  it('reads the current page index again when it is another', async () => {
    let index: unknown = INDEX;
    const { headFor } = source(contentService({}), { currentPageIndex: () => index });
    expect((await headFor('/about/news/43-new')).status).toBe(404);
    index = [...INDEX, { url: '/about/news/43-new', title: 'New', body: 'Just added.' }];
    const added = await headFor('/about/news/43-new');
    expect([added.status, added.title]).toEqual([200, 'New · News · Reactome']);
    // An index that cannot be read again: no content page is called missing.
    index = undefined;
    expect((await headFor('/about/news/44-unread')).status).toBe(200);
  });

  it('calls no content page missing when the index cannot be read', async () => {
    for (const pageIndex of [undefined, [], [{ title: 'no address' }]]) {
      const head = await source(contentService({}), { pageIndex }).headFor('/about/anything');
      expect(head.status).toBe(200);
      expect(head.title).toBe('Reactome');
    }
  });
});

describe('the content service, waited on and remembered', () => {
  it('waits 1.5 s at most', () => {
    expect(CONTENT_LIMIT_MS).toBe(1500);
  });

  it('sends the default head past the limit, and keeps the answer for the next request', async () => {
    const stub = contentService(PATHWAYS, { delayMs: 60 });
    const { headFor } = source(stub, { limitMs: 10 });
    const first = await headFor('/content/detail/R-HSA-109581');
    expect(first).toMatchObject({
      kind: 'detail',
      title: 'Reactome',
      description: SITE_DESCRIPTION,
      canonical: `${ORIGIN}/content/detail/R-HSA-109581`,
      status: 200,
    });
    // A dbId's canonical address is not known until the answer comes.
    expect((await headFor('/content/detail/109581')).canonical).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 120));
    const later = await headFor('/content/detail/R-HSA-109581');
    expect(later.title).toBe('Apoptosis (R-HSA-109581) · Reactome');
    expect(stub.asked).toEqual(['R-HSA-109581', '109581']);
  });

  it('asks once per object, by any of its ids, and once for requests at the same time', async () => {
    const stub = contentService(PATHWAYS, { delayMs: 5 });
    const { headFor } = source(stub);
    await Promise.all([headFor('/content/detail/109581'), headFor('/content/detail/109581')]);
    await headFor('/content/detail/R-HSA-109581');
    await headFor('/PathwayBrowser/R-HSA-109581');
    await headFor('/content/detail/109581');
    expect(stub.asked).toEqual(['109581']);
  });

  it('sends the default head when the content service fails, and remembers the failure a minute', async () => {
    let failing = true;
    let now = 0;
    const stub = contentService(PATHWAYS, { status: () => (failing ? 500 : 0) });
    const { headFor } = source(stub, { now: () => now });
    const failed = await headFor('/content/detail/R-HSA-109581');
    expect(failed.title).toBe('Reactome');
    expect(failed.status).toBe(200);
    failing = false;
    // Within the minute the failure is remembered: the default head, unasked.
    now = 59_999;
    expect((await headFor('/content/detail/R-HSA-109581')).title).toBe('Reactome');
    expect(stub.asked).toHaveLength(1);
    now = 60_000;
    expect((await headFor('/content/detail/R-HSA-109581')).title).toBe(
      'Apoptosis (R-HSA-109581) · Reactome'
    );
    expect(stub.asked).toHaveLength(2);

    const unreachable = headSource({
      origin: ORIGIN,
      pageIndex: INDEX,
      contentService: CONTENT,
      fetchContent: () => Promise.reject(new Error('connection refused')),
    });
    expect((await unreachable.headFor('/PathwayBrowser/R-HSA-1')).title).toBe(
      'Pathway Browser · Reactome'
    );
  });

  it("calls an object missing only on the content service's own not-found answer", async () => {
    // A 404 from anything else in the way (a proxy, a server that is not the
    // content service) says nothing of the object: the page is sent, with the
    // default head.
    for (const answer of [
      new Response('<html>Not Found</html>', { status: 404 }),
      new Response('{"status":404}', { status: 404 }),
      new Response('', { status: 404 }),
    ]) {
      const { headFor } = source({
        fetchContent: () => Promise.resolve(answer.clone()),
        asked: [],
      });
      const head = await headFor('/content/detail/R-HSA-109581');
      expect([head.status, head.title]).toEqual([200, 'Reactome']);
    }
    const { headFor } = source(contentService({}));
    expect((await headFor('/content/detail/R-HSA-109581')).status).toBe(404);
  });

  it("remembers the content service's not found for five minutes", async () => {
    let now = 0;
    const stub = contentService({});
    const { headFor } = source(stub, { now: () => now });
    for (const at of [0, 1000, 299_999]) {
      now = at;
      expect((await headFor('/content/detail/R-HSA-99999999')).status).toBe(404);
    }
    expect(stub.asked).toEqual(['R-HSA-99999999']);
    now = 300_000;
    expect((await headFor('/content/detail/R-HSA-99999999')).status).toBe(404);
    expect(stub.asked).toEqual(['R-HSA-99999999', 'R-HSA-99999999']);
  });

  it('asks the content service for 16 objects at once at most, and sends the rest the default head', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const asked: string[] = [];
    const fetchContent: FetchContent = async (url) => {
      if (url.endsWith('/database/version')) return new Response(RELEASE);
      asked.push(url);
      await held;
      return new Response('{"code":404,"reason":"Not Found"}', { status: 404 });
    };
    const { headFor } = source({ fetchContent, asked: [] }, { limitMs: 20 });
    const ids = Array.from({ length: 20 }, (_, i) => `R-HSA-${9_000_000 + i}`);
    const heads = await Promise.all(ids.map((id) => headFor(`/content/detail/${id}`)));
    expect(asked).toHaveLength(16);
    // Past the cap: a page, with the default head, never a 404 or an error.
    expect(heads.slice(16).map((h) => [h.status, h.title])).toEqual(
      Array.from({ length: 4 }, () => [200, 'Reactome'])
    );
    release();
    await new Promise((resolve) => setTimeout(resolve, 10));
    // Once they are answered, an id past the cap is asked for.
    expect((await headFor(`/content/detail/${ids[19]}`)).status).toBe(404);
    expect(asked).toHaveLength(17);
  });

  it('keeps a bounded number of objects, least recently used out first, each for a time', () => {
    let now = 0;
    const cache = new LruCache<number>(2, 1000, () => now);
    cache.set('a', 1);
    cache.set('b', 2);
    expect(cache.get('a')).toBe(1);
    cache.set('c', 3);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe(1);
    expect(cache.count).toBe(2);
    now = 1000;
    expect(cache.get('a')).toBeUndefined();
  });

  it('asks again for an object the cache let go', async () => {
    const objects = {
      'R-HSA-1': { ...PATHWAY, dbId: 1, stId: 'R-HSA-1' },
      'R-HSA-2': { ...PATHWAY, dbId: 2, stId: 'R-HSA-2' },
    };
    const stub = contentService(objects);
    const { headFor } = source(stub, { cacheSize: 1 });
    await headFor('/content/detail/R-HSA-1');
    await headFor('/content/detail/R-HSA-2');
    await headFor('/content/detail/R-HSA-1');
    expect(stub.asked).toEqual(['R-HSA-1', 'R-HSA-2', 'R-HSA-1']);
  });
});

describe("a pathway's own card (FR-011, T020)", () => {
  const card = async (object: Record<string, unknown>) => {
    const stub = contentService({ [String(object['stId'])]: { ...PATHWAY, ...object } });
    const head = await source(stub).headFor(`/content/detail/${String(object['stId'])}`);
    return { image: head.image, tags: renderHead(head) };
  };

  it('is its illustration as a JPEG, 1200 × 750, where it has one', async () => {
    const { image, tags } = await card({ stId: 'R-HSA-1', hasEHLD: true });
    expect(image).toEqual({
      url: `${ORIGIN}/RenderService/render/R-HSA-1.jpeg?maxSize=1200`,
      width: 1200,
      height: 750,
      alt: 'The illustration of Apoptosis',
    });
    expect(tags).toContain('<meta property="og:image:height" content="750" />');
  });

  it('is its diagram as a PNG, without a size it cannot know, where it has no illustration', async () => {
    const { image, tags } = await card({ stId: 'R-HSA-2', hasEHLD: false });
    expect(image).toEqual({
      url: `${ORIGIN}/RenderService/render/R-HSA-2.png?maxSize=1200`,
      alt: 'The diagram of Apoptosis',
    });
    expect(tags).toContain(`<meta property="og:image" content="${image?.url ?? ''}" />`);
    expect(tags).not.toContain('og:image:width');
  });

  it('is the default card for an object with neither', async () => {
    expect((await card({ stId: 'R-HSA-3', hasDiagram: false })).image?.url).toBe(CARD);
    const reaction = { stId: 'R-HSA-4', schemaClass: 'Reaction', className: 'Reaction' };
    expect((await card({ ...reaction, hasDiagram: undefined })).image?.url).toBe(CARD);
  });
});

describe('an object, as the head reads it', () => {
  it("takes its name, species, diagram and literature from the content service's answer", () => {
    expect(objectRecord(PATHWAY)).toEqual({
      dbId: 109581,
      stId: 'R-HSA-109581',
      displayName: 'Apoptosis',
      schemaClass: 'Pathway',
      speciesName: 'Homo sapiens',
      summary: plainText(SUMMATION),
      hasDiagram: true,
      hasEHLD: false,
      citations: [
        'https://pubmed.ncbi.nlm.nih.gov/123/',
        'https://doi.org/10.1000/xyz',
        'https://example.org/c',
      ],
    });
  });
});

describe('plain text, cut at a word', () => {
  it('drops markup, reads entities, and keeps words apart where a tag broke the line', () => {
    expect(plainText('A<br/>B <b>bold</b> &amp; &lt;x&gt; &#946; &#x3b1;<p>C</p>')).toBe(
      'A B bold & <x> β α C'
    );
    expect(plainText('a<!-- note -->b <script>x()</script>c')).toBe('a b c');
  });

  it('cuts at the last word that fits, and says there is more', () => {
    const text = 'word '.repeat(50).trim();
    const cut = cutAtWord(text);
    expect(cut.length).toBeLessThanOrEqual(160);
    expect(cut).toMatch(/^(word )+word…$/);
    expect(cutAtWord('short text')).toBe('short text');
    expect(cutAtWord('one, two, three', 10)).toBe('one, two…');
    expect(cutAtWord('x'.repeat(200)).length).toBe(160);
  });

  it("reads a page index's descriptions, cut", () => {
    const pages = readPageIndex([{ url: '/a', title: 'A', body: 'b '.repeat(200) }]);
    expect(pages?.get('/a')?.description?.length).toBeLessThanOrEqual(160);
  });
});

describe('the structured description (T019, contracts/head.md)', () => {
  /** A protein, as the flat query writes one. */
  const PROTEIN = {
    dbId: 7,
    stId: 'R-HSA-7',
    displayName: 'TP53 [nucleoplasm]',
    className: 'Protein',
    schemaClass: 'EntityWithAccessionedSequence',
    speciesName: 'Homo sapiens',
  };
  const REACTION = { ...PROTEIN, stId: 'R-HSA-8', className: 'Reaction', schemaClass: 'Reaction' };

  it("describes a pathway's page, and its Pathway Browser address, as a dataset of the release", async () => {
    const stub = contentService(PATHWAYS);
    const { headFor } = source(stub);
    const detail = await headFor('/content/detail/R-HSA-109581');
    const expected = datasetLd(ORIGIN, objectRecord(PATHWAY), RELEASE);
    expect(detail.jsonLd).toEqual(expected);
    expect(detail.jsonLd).toMatchObject({
      '@type': 'Dataset',
      identifier: 'R-HSA-109581',
      version: '98',
      url: `${ORIGIN}/content/detail/R-HSA-109581`,
      creator: { '@type': 'Organization', name: 'Reactome' },
      citation: [
        'https://pubmed.ncbi.nlm.nih.gov/123/',
        'https://doi.org/10.1000/xyz',
        'https://example.org/c',
      ],
    });
    expect((await headFor('/PathwayBrowser/R-HSA-109581?flg=TP53')).jsonLd).toEqual(expected);
    // The release is read once, and kept.
    expect(stub.releases?.()).toBe(1);
  });

  it("leaves the version out when the release's number is slow or cannot be read, and asks again", async () => {
    let answer = () => new Response('{"code":500}', { status: 500 });
    const stub = contentService(PATHWAYS, { release: () => answer() });
    const { headFor } = source(stub);
    const failed = await headFor('/content/detail/R-HSA-109581');
    expect(failed.title).toBe('Apoptosis (R-HSA-109581) · Reactome');
    expect(failed.jsonLd).toBeDefined();
    expect(failed.jsonLd).not.toHaveProperty('version');
    answer = () => new Response(RELEASE, { status: 200 });
    expect((await headFor('/content/detail/R-HSA-109581')).jsonLd).toHaveProperty('version', '98');

    const slow = contentService(PATHWAYS, {
      release: () =>
        new Promise((resolve) => setTimeout(() => resolve(new Response(RELEASE)), 1000)),
    });
    const asked = performance.now();
    const late = await source(slow, { limitMs: 20 }).headFor('/content/detail/R-HSA-109581');
    // Within the limit, not when the release comes.
    expect(performance.now() - asked).toBeLessThan(500);
    expect(late.title).toBe('Apoptosis (R-HSA-109581) · Reactome');
    expect(late.jsonLd).not.toHaveProperty('version');
  });

  it("describes the entity pages as their own kinds, Reactome's, and nothing else of the graph", async () => {
    const { headFor } = source(
      contentService({ 'R-HSA-7': PROTEIN, 'R-HSA-8': REACTION, 'R-HSA-9': PATHWAY })
    );
    expect((await headFor('/content/detail/R-HSA-7')).jsonLd).toMatchObject({
      '@type': 'Protein',
      identifier: 'R-HSA-7',
      name: 'TP53 [nucleoplasm]',
      taxonomicRange: 'Homo sapiens',
      subjectOf: { '@type': 'DataCatalog', '@id': `${ORIGIN}/` },
    });
    expect((await headFor('/content/detail/R-HSA-7')).jsonLd).not.toHaveProperty('creator');
    expect((await headFor('/content/detail/R-HSA-8')).jsonLd).toBeUndefined();
    expect(renderHead(await headFor('/content/detail/R-HSA-8'))).not.toContain('ld+json');
  });

  it("describes a news story by its byline, and an article with none as Reactome's", async () => {
    const { headFor } = source(contentService({}));
    expect((await headFor('/about/news/42-a-story')).jsonLd).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Article',
      '@id': `${ORIGIN}/about/news/42-a-story`,
      headline: 'A story',
      url: `${ORIGIN}/about/news/42-a-story`,
      mainEntityOfPage: `${ORIGIN}/about/news/42-a-story`,
      image: CARD,
      description: 'Something happened.',
      datePublished: '2026-12-01',
      author: { '@type': 'Person', name: 'Test Person' },
      publisher: { '@type': 'Organization', name: 'Reactome', url: `${ORIGIN}/` },
    });
    expect(
      (await headFor('/content/reactome-research-spotlight/7-a-finding')).jsonLd
    ).toMatchObject({ author: { '@type': 'Organization', name: 'Reactome' } });
    // A page that is no article has none.
    expect((await headFor('/about/what-is-reactome')).jsonLd).toBeUndefined();
    expect((await headFor('/about/news')).jsonLd).toBeUndefined();
  });

  it('names no description on a page that is not found', async () => {
    const { headFor } = source(contentService({}));
    const missing = await headFor('/content/detail/R-HSA-404');
    expect(missing.status).toBe(404);
    expect(renderHead({ ...missing, jsonLd: { name: 'x' } })).not.toContain('ld+json');
  });

  it("names a pathway's curators where the answer writes them whole, and Reactome where not", () => {
    // Placeholder people: never a real one in a fixture.
    const person = {
      dbId: 11,
      displayName: 'Person, T',
      className: 'Person',
      schemaClass: 'Person' as const,
      surname: 'Person',
      firstname: 'Test',
      initial: 'T',
      orcidId: '0000-0000-0000-0000',
    };
    const edit = (dbId: number, author?: (typeof person)[]) => ({
      dbId,
      displayName: 'an edit',
      className: 'InstanceEdit',
      schemaClass: 'InstanceEdit' as const,
      dateTime: '2026-01-01',
      ...(author && { author }),
    });
    const curated = objectRecord({ ...PATHWAY, authored: [edit(12, [person])] });
    expect(curated.curators?.creators).toEqual([
      {
        '@type': 'Person',
        name: 'Test Person',
        givenName: 'Test',
        familyName: 'Person',
        '@id': 'https://orcid.org/0000-0000-0000-0000',
        identifier: 'https://orcid.org/0000-0000-0000-0000',
      },
    ]);
    // As the flat query writes them: edits without their authors, or bare dbIds.
    const flat = objectRecord({ ...PATHWAY, authored: [edit(12), 13], reviewed: [14] });
    expect(flat.curators).toBeUndefined();
    expect(datasetLd(ORIGIN, flat)).toMatchObject({
      creator: { '@type': 'Organization', name: 'Reactome' },
    });
  });
});

describe('the tags', () => {
  it('writes every tag contracts/head.md lists, escaped', async () => {
    const head = await source(contentService({})).headFor('/');
    head.title = 'A "quoted" <title> & more · Reactome';
    expect(renderHead(head).split('\n')).toEqual([
      '<title>A &quot;quoted&quot; &lt;title&gt; &amp; more · Reactome</title>',
      `<meta name="description" content="${SITE_DESCRIPTION}" />`,
      `<link rel="canonical" href="${ORIGIN}/" />`,
      '<meta property="og:type" content="website" />',
      '<meta property="og:site_name" content="Reactome" />',
      '<meta property="og:title" content="A &quot;quoted&quot; &lt;title&gt; &amp; more" />',
      `<meta property="og:description" content="${SITE_DESCRIPTION}" />`,
      `<meta property="og:url" content="${ORIGIN}/" />`,
      `<meta property="og:image" content="${CARD}" />`,
      '<meta property="og:image:width" content="1200" />',
      '<meta property="og:image:height" content="630" />',
      '<meta property="og:image:alt" content="The Reactome logo" />',
      '<meta name="twitter:card" content="summary_large_image" />',
      `<script type="application/ld+json" id="structured-data">${JSON.stringify(
        dataCatalogLd(ORIGIN, SITE_DESCRIPTION)
      )}</script>`,
    ]);
  });

  it('writes a page that is not found as its title and noindex alone', async () => {
    const head = await source(contentService({})).headFor('/no-such-page');
    expect(renderHead(head)).toBe(
      '<title>Page not found · Reactome</title>\n<meta name="robots" content="noindex" />'
    );
  });

  it('writes structured data that cannot close its element', () => {
    const tags = renderHead({
      kind: 'home',
      title: 'Reactome',
      status: 200,
      noindex: false,
      jsonLd: { name: '</script><script>alert(1)</script>' },
    });
    expect(tags).toContain(
      '<script type="application/ld+json" id="structured-data">{"name":"\\u003c/script\\u003e\\u003cscript\\u003ealert(1)\\u003c/script\\u003e"}</script>'
    );
    expect(tags.match(/<\/script>/g)).toHaveLength(1);
  });
});

/**
 * A routes file's routes, read as text as pages-sitemap.spec.ts reads them:
 * each route's path (under its parent's, for `children`), its literal title,
 * and its literal redirect.
 */
function routesOf(file: string, parentPath = '') {
  const text = readFileSync(path.join(ROOT, file), 'utf8');
  let parent = parentPath;
  return text
    .split(/(?=\bpath:\s*')/)
    .slice(1)
    .map((part) => {
      const own = /^path:\s*'([^']*)'/.exec(part)?.[1] ?? '';
      const title = /\btitle:\s*(?:'([^']*)'|(HOME_TITLE))/.exec(part);
      const redirect = /\bredirectTo:\s*(?:'([^']*)'|(\(\)))/.exec(part);
      const route = {
        path: '/' + [parent, own].filter(Boolean).join('/'),
        title: title ? (title[1] ?? title[2]) : undefined,
        redirect: redirect ? (redirect[1] ?? 'computed') : undefined,
        children: /\b(children|loadChildren):/.test(part),
      };
      parent = /\bchildren:/.test(part) ? own : parentPath;
      return route;
    });
}

const SITE_ROUTES = routesOf('projects/website-angular/src/app/app.routes.ts');
// The top-level file's: the Pathway Browser and its old addresses. Its ''
// route is the site's, whose routes are the file above.
const TOP_ROUTES = routesOf('src/app/app.routes.ts').filter((r) => r.path !== '/');
const ALL_ROUTES = [...TOP_ROUTES, ...SITE_ROUTES];

describe("the head's routes, held to the site's", () => {
  it('titles every route with a fixed title as the site does', () => {
    const titled = Object.fromEntries(
      ALL_ROUTES.filter((r) => r.title && !r.redirect && !['/', '/404'].includes(r.path)).map(
        (r) => [r.path, r.title]
      )
    );
    expect(Object.keys(titled).length).toBeGreaterThan(15);
    expect(titled).toEqual(ROUTE_TITLES);
    // The two the head knows apart, as the site titles them.
    expect(SITE_ROUTES.find((r) => r.path === '/')?.title).toBe('HOME_TITLE');
    expect(SITE_ROUTES.find((r) => r.path === '/404')?.title).toBe('Page not found');
  });

  it('knows every route with no title, and the Pathway Browser with an id', () => {
    const untitled = ALL_ROUTES.filter(
      (r) => !r.title && !r.redirect && !r.children && r.path !== '/**'
    ).map((r) => r.path);
    expect([...untitled, '/PathwayBrowser/:id'].sort()).toEqual([...UNTITLED_ROUTES].sort());
  });

  // T021: an address the server answers 404 is one the site has no page for,
  // so a route the server does not know would be a real page sent as missing.
  it('answers every route of the site as a page', async () => {
    const pages = ALL_ROUTES.filter(
      (r) => !r.redirect && !r.children && !['/**', '/404'].includes(r.path)
    );
    expect(pages.length).toBeGreaterThan(30);
    // Each route's parameters as an address would fill them: an article's slug
    // from the index, an object's id the content service knows.
    const sample = (route: string) =>
      route
        .replace('/about/news/:slug', '/about/news/42-a-story')
        .replace('/content/reactome-research-spotlight/:slug', INDEX[2]?.url ?? '')
        .replace(/:(id|dbId)$/, (_, name: string) => (name === 'id' ? 'R-HSA-109581' : '109581'))
        .replace(/:[A-Za-z]+/g, 'Pathway');
    const { headFor } = source(contentService(PATHWAYS));
    const answers = await Promise.all(
      [...pages.map((r) => sample(r.path)), '/PathwayBrowser/R-HSA-109581'].map(
        async (address) => [address, (await headFor(address)).status] as const
      )
    );
    expect(answers.filter(([, status]) => status !== 200)).toEqual([]);
  });

  it("answers the Pathway Browser's own routes as pages", async () => {
    // Its routes file: the render page, then the viewport, which takes the
    // whole path and reads its first segment as the id.
    const text = readFileSync(
      path.join(ROOT, 'projects/pathway-browser/src/app/app-routing.module.ts'),
      'utf8'
    );
    const routes = text.slice(text.indexOf('export const routes'));
    expect([...routes.matchAll(/\bpath: '([^']*)'/g)].map((m) => m[1])).toEqual([
      'render',
      '',
      ':pathwayId',
    ]);
    expect(routes).toContain('consumed: segments, posParams: { pathwayId }');
    const { headFor } = source(contentService(PATHWAYS));
    for (const address of [
      '/PathwayBrowser/render',
      '/PathwayBrowser/render/R-HSA-109581',
      '/PathwayBrowser/render/R-HSA-0000000',
    ])
      expect((await headFor(address)).status, address).toBe(200);
    const deeper = await headFor('/PathwayBrowser/R-HSA-109581/more');
    expect([deeper.status, deeper.canonical]).toEqual([
      200,
      `${ORIGIN}/PathwayBrowser/R-HSA-109581`,
    ]);
    expect((await headFor('/PathwayBrowser/R-HSA-0000000/more')).status).toBe(404);
  });

  it('resolves every old address the site redirects, to where it redirects it', () => {
    const redirects = ALL_ROUTES.filter((r) => r.redirect && r.redirect !== 'computed').map((r) => [
      r.path,
      '/' + r.redirect,
    ]);
    const computed = ALL_ROUTES.filter((r) => r.redirect === 'computed').map((r) => r.path);
    expect(computed.sort()).toEqual(['/community/training', '/gsa/**', '/tag/**']);
    expect(redirects.length).toBeGreaterThan(15);
    expect(LEGACY_REDIRECTS.filter(([from]) => !computed.includes(from))).toEqual(redirects);
  });
});
