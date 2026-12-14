import { describe, expect, it } from 'vitest';
import { SITEMAP_PATH, lastmod, sitemapEntries, sitemapXml } from './sitemap.ts';

// The sitemap against the repository's own content and routes is checked
// beside the content (projects/website-angular/src/scripts/pages-sitemap.spec.ts).
describe('the sitemap, piece by piece', () => {
  it('takes a date or a date and time as <lastmod>, and nothing else', () => {
    expect(lastmod('2026-12-14')).toBe('2026-12-14');
    expect(lastmod('2018-03-26T16:00:21-04:00')).toBe('2018-03-26T16:00:21-04:00');
    expect(lastmod('2026-02-30')).toBeUndefined();
    expect(lastmod('12/14/2026')).toBeUndefined();
    expect(lastmod('')).toBeUndefined();
    expect(lastmod(undefined)).toBeUndefined();
  });

  it('is served as XML at the address robots.txt names', () => {
    // serve-prod.js serves it here and names it in production's robots file;
    // contracts/head.md gives this address.
    expect(SITEMAP_PATH).toBe('/sitemap-pages.xml');
  });

  it('escapes what XML must not carry bare', () => {
    expect(sitemapXml([{ path: "/a&b'c" }], 'https://example.org')).toContain(
      '<loc>https://example.org/a&amp;b&apos;c</loc>'
    );
  });

  it('lists a page that is also a route once, with its date', () => {
    const entries = sitemapEntries(
      [{ url: '/about/logo', date: '2026-01-02' }, { url: '/about/what-is-reactome' }],
      ['/', '/about/logo']
    );
    expect(entries).toEqual([
      { path: '/' },
      { path: '/about/logo', lastmod: '2026-01-02' },
      { path: '/about/what-is-reactome' },
    ]);
  });

  it('refuses an index that is not one, rather than serving a short sitemap', () => {
    expect(() => sitemapEntries(undefined)).toThrow();
    expect(() => sitemapEntries([])).toThrow();
    expect(() => sitemapEntries([{ title: 'no address' }])).toThrow();
  });
});
