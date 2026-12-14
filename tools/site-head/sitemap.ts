/**
 * The site's own pages as a sitemap (specs/038 T022, contracts/head.md): every
 * content page and every route with a fixed title, at its address on the
 * public site. The release's sitemaps -- every human stable id's page -- are
 * the search indexer's, served by nginx (T033); this one is the rest.
 *
 * Made from the build, never kept by hand: the content pages come from the
 * build's page index (`site-search-index.json`, which generate-index.ts writes
 * from the content files), so a news story or research spotlight added to the
 * content is listed once a build with it is served, and nobody edits a list.
 * Each page's `date` becomes its `<lastmod>`, which is how a search engine
 * notices a new or changed article without fetching every page; a page with
 * no date has none, rather than one made up.
 *
 * serve-prod.js loads this (Node strips the types) and serves the result at
 * /sitemap-pages.xml on the production profile only.
 */

/** The public site's address, which the sitemap and robots file name. */
export const PRODUCTION_ORIGIN = 'https://reactome.org';

/** Where the sitemap is served. */
export const SITEMAP_PATH = '/sitemap-pages.xml';

/**
 * The routes in app.routes.ts with a fixed title and no parameter: pages that
 * are not content files (or are, and also have a component). Held to
 * app.routes.ts by sitemap.spec.ts: a route added there with a title fails it
 * until it is listed here or in ROUTES_LEFT_OUT.
 */
export const FIXED_TITLE_ROUTES: readonly string[] = [
  '/',
  '/idg',
  '/about/news',
  '/about/logo',
  '/about/release-calendar',
  '/about/editorial-calendar',
  '/community/partners',
  '/community/resources',
  '/community/collaboration',
  '/community/icon-lib',
  '/community/contributors',
  '/documentation/faq',
  '/download-data',
  '/content/reactome-research-spotlight',
  '/content/toc',
  '/content/doi',
  '/dataSchema',
  '/ContentService',
  '/AnalysisService',
];

/** Routes with a fixed title that are not listed, and why. */
export const ROUTES_LEFT_OUT: Readonly<Record<string, string>> = {
  '/404': 'the not-found page',
  '/content/query': 'search results; robots.txt refuses it',
  '/content/schema': 'the old schema address; robots.txt refuses it, /dataSchema is listed',
};

export interface SitemapEntry {
  /** The page's path on the site, starting with `/`. */
  path: string;
  /** When it was published or last changed, as the content file says. */
  lastmod?: string;
}

/**
 * A W3C datetime, as a sitemap's `<lastmod>` takes it: a date, or a date and
 * time with its zone. The content's dates are both (the imported articles
 * carry the old site's time and zone).
 */
const W3C_DATETIME =
  /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

/** A content file's date as a `<lastmod>`, or undefined when it is not a real one. */
export function lastmod(date: unknown): string | undefined {
  if (typeof date !== 'string') return undefined;
  const match = W3C_DATETIME.exec(date.trim());
  if (!match) return undefined;
  const [, year, month, day] = match.map(Number);
  // A real calendar day: 2024-02-30 matches the pattern and is not one.
  const calendar = new Date(Date.UTC(year ?? 0, (month ?? 0) - 1, day ?? 0));
  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() + 1 !== month ||
    calendar.getUTCDate() !== day
  )
    return undefined;
  return date.trim();
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The sitemap's entries: the fixed-title routes and every page in the page
 * index, once each, sorted by path. Refuses an index that is not the list
 * generate-index.ts writes, rather than serving a sitemap short of its pages.
 */
export function sitemapEntries(
  pageIndex: unknown,
  routes: readonly string[] = FIXED_TITLE_ROUTES
): SitemapEntry[] {
  if (!Array.isArray(pageIndex) || pageIndex.length === 0)
    throw new Error('the page index is not a list of pages');
  const byPath = new Map<string, SitemapEntry>();
  for (const route of routes) byPath.set(route, { path: route });
  for (const page of pageIndex) {
    const url = isRecord(page) ? page['url'] : undefined;
    if (typeof url !== 'string' || !url.startsWith('/'))
      throw new Error(`the page index has an entry with no address: ${JSON.stringify(page)}`);
    const when = isRecord(page) ? lastmod(page['date']) : undefined;
    // A content page that is also a route (/about/logo) is one address.
    byPath.set(url, when ? { path: url, lastmod: when } : { path: url });
  }
  return [...byPath.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

const escapeXml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos' }[c]};`
  );

/** The entries as a sitemap (sitemaps.org 0.9), each address on `origin`. */
export function sitemapXml(entries: readonly SitemapEntry[], origin = PRODUCTION_ORIGIN): string {
  const urls = entries.map((entry) => {
    // The home page is the origin with its slash; every other page without
    // one, as its canonical address is (contracts/head.md).
    const loc = escapeXml(origin + encodeURI(entry.path));
    const when = entry.lastmod ? `<lastmod>${escapeXml(entry.lastmod)}</lastmod>` : '';
    return `  <url><loc>${loc}</loc>${when}</url>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');
}

/** The sitemap for a build's page index, as serve-prod.js serves it. */
export function pagesSitemap(pageIndex: unknown, origin = PRODUCTION_ORIGIN): string {
  return sitemapXml(sitemapEntries(pageIndex), origin);
}
