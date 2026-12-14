/**
 * The sitemap of the site's pages, made from the repository's content and
 * routes as serve-prod.js makes it on production (specs/038 T022): every page
 * listed once, articles dated, nothing the site only redirects, and no
 * database id. Here rather than beside the module: it reads the content.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  FIXED_TITLE_ROUTES,
  PRODUCTION_ORIGIN,
  ROUTES_LEFT_OUT,
  pagesSitemap,
  sitemapXml,
} from '../../../../tools/site-head/sitemap.ts';
import { siteSearchItems } from './site-search-items';

const SITE = 'projects/website-angular';
const CONTENT = path.join(SITE, 'content');
const ROUTES = readFileSync(path.join(SITE, 'src', 'app', 'app.routes.ts'), 'utf8');

/**
 * app.routes.ts's routes, read as text as check-links.ts reads them. A route
 * with `children` (/gsa) has one child, whose path is under its parent's.
 */
function routes(): { path: string; title: boolean; redirect: boolean }[] {
  let parent = '';
  return ROUTES.split(/(?=\bpath:\s*')/)
    .slice(1)
    .map((part) => {
      const own = /^path:\s*'([^']*)'/.exec(part)?.[1] ?? '';
      const route = {
        path: '/' + [parent, own].filter(Boolean).join('/'),
        title: /\btitle:\s*('[^']*'|HOME_TITLE)/.test(part),
        redirect: /\bredirectTo\b/.test(part),
      };
      parent = /\bchildren:/.test(part) ? own : '';
      return route;
    });
}

/** An address as a pattern over paths, `:param` and `**` as the router reads them. */
const pattern = (route: string) =>
  new RegExp(
    '^' +
      route
        .split('/')
        .map((seg) =>
          seg === '**'
            ? '.*'
            : seg.startsWith(':')
              ? '[^/]+'
              : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        )
        .join('/') +
      '$'
  );

/**
 * The page index generate-index.ts writes, for the repository's content or,
 * with `extra`, for a copy of it with files added.
 */
function pageIndex(extra?: (dir: string) => void): unknown {
  if (!extra) return siteSearchItems(CONTENT);
  const work = mkdtempSync(path.join(tmpdir(), 'sitemap-'));
  try {
    cpSync(CONTENT, work, { recursive: true });
    extra(work);
    return siteSearchItems(work);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The sitemap's addresses, as paths. */
const locs = (xml: string) =>
  [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) =>
    (m[1] ?? '').slice(PRODUCTION_ORIGIN.length)
  );

describe('the pages sitemap', () => {
  let index: unknown;
  let xml = '';
  beforeAll(() => {
    index = pageIndex();
    xml = pagesSitemap(index);
  });

  it('lists every route with a fixed title, or says why not', () => {
    const titled = routes()
      .filter((r) => r.title && !r.redirect && !/[:*]/.test(r.path))
      .map((r) => r.path);
    expect(titled.length).toBeGreaterThan(15);
    expect([...titled].sort()).toEqual(
      [...FIXED_TITLE_ROUTES, ...Object.keys(ROUTES_LEFT_OUT)].sort()
    );
  });

  it('lists every content page and every listed route, once each', () => {
    const pages = locs(xml);
    expect(new Set(pages).size).toBe(pages.length);
    if (!Array.isArray(index)) throw new Error('no index');
    const content = index.map((page: { url: string }) => page.url);
    expect(content.length).toBeGreaterThan(200);
    for (const address of [...content, ...FIXED_TITLE_ROUTES]) expect(pages).toContain(address);
    expect(pages.length).toBe(new Set([...content, ...FIXED_TITLE_ROUTES]).size);
  });

  it('lists a news story as soon as its file is in the content, with its date', () => {
    const withStory = pageIndex((content) => {
      writeFileSync(
        path.join(content, 'about', 'news', '999-a-new-story.mdx'),
        '---\ntitle: A new story\ndate: 2027-01-05\nauthor: A. Writer\n---\n\nIt happened.\n'
      );
      writeFileSync(
        path.join(content, 'content', 'reactome-research-spotlight', '999-a-new-spotlight.mdx'),
        '---\ntitle: A new spotlight\ndate: 2027-01-06T09:00:00-05:00\n---\n\nFound.\n'
      );
    });
    const after = pagesSitemap(withStory);
    expect(after).toContain(
      `<url><loc>${PRODUCTION_ORIGIN}/about/news/999-a-new-story</loc><lastmod>2027-01-05</lastmod></url>`
    );
    expect(after).toContain(
      `<url><loc>${PRODUCTION_ORIGIN}/content/reactome-research-spotlight/999-a-new-spotlight</loc>` +
        '<lastmod>2027-01-06T09:00:00-05:00</lastmod></url>'
    );
    expect(locs(after).length).toBe(locs(xml).length + 2);
  });

  it('dates each article, and leaves a page without a date undated', () => {
    const news = /<url><loc>[^<]*\/about\/news\/[^<]+<\/loc>(<lastmod>[^<]+<\/lastmod>)?<\/url>/g;
    const stories = [...xml.matchAll(news)];
    expect(stories.length).toBeGreaterThan(50);
    expect(stories.filter((m) => !m[1])).toEqual([]);
    // A page with no date has no <lastmod>, rather than one made up.
    expect(xml).toContain(`<url><loc>${PRODUCTION_ORIGIN}/about/what-is-reactome</loc></url>`);
  });

  it('names no database id', () => {
    // Stable ids only (constitution IV): no detail page, no schema instance,
    // and no address with a segment that is only a number.
    const ids = locs(xml).filter(
      (address) =>
        address.startsWith('/content/detail/') ||
        /^\/(dataSchema|content\/schema)\/[^/]+\/\d+/.test(address) ||
        address.split('/').some((segment) => /^\d+$/.test(segment))
    );
    expect(ids).toEqual([]);
    // And the check catches one.
    expect(locs(sitemapXml([{ path: '/content/detail/109581' }]))).toEqual([
      '/content/detail/109581',
    ]);
  });

  it('names no address the site only redirects, nor one the router does not have', () => {
    const all = routes();
    const redirects = all.filter((r) => r.redirect).map((r) => pattern(r.path));
    const pages = all.filter((r) => !r.redirect && r.path !== '/**').map((r) => pattern(r.path));
    for (const address of locs(xml)) {
      expect(
        redirects.filter((p) => p.test(address)),
        address
      ).toEqual([]);
      // A content page is the router's catch-all; anything else must be a route.
      const isContent =
        Array.isArray(index) && index.some((p: { url: string }) => p.url === address);
      if (!isContent)
        expect(
          pages.some((p) => p.test(address)),
          address
        ).toBe(true);
    }
  });

  it('is a sitemap a search engine reads', () => {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(doc.documentElement.namespaceURI).toBe('http://www.sitemaps.org/schemas/sitemap/0.9');
    expect(doc.getElementsByTagName('url').length).toBe(locs(xml).length);
    // Under the 50,000 addresses and 50 MB a sitemap may hold.
    expect(locs(xml).length).toBeLessThan(50_000);
    expect(locs(xml)[0]).toBe('/');
  });
});
