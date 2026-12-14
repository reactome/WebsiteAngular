/**
 * Every address in the pages sitemap answers, on the build this suite serves
 * (spec 038 T022).
 *
 * The sitemap is served on the production profile only, so it is made here
 * the way serve-prod.js makes it there: from the served build's page index,
 * with the same module. Every address answers 200; the server sends the site's
 * page for any path, so a content page is also checked for the page's own
 * content file, which is what decides between the page and "Page not found".
 */
import { expect, test } from '@playwright/test';
import { FIXED_TITLE_ROUTES, sitemapEntries } from '../tools/site-head/sitemap.ts';

test.describe.configure({ timeout: 4 * 60 * 1000 });

/** The content file a content page reads, as PageComponent and ArticleComponent ask for it. */
function contentFile(address: string): string {
  const [section, ...rest] = address.slice(1).split('/');
  return `/content/${section}/${rest.length ? rest.join('/') : 'index'}.json`;
}

test('every address in the pages sitemap answers', async ({ request }) => {
  const indexAnswer = await request.get('/site-search-index.json');
  expect(indexAnswer.status()).toBe(200);
  const index: unknown = await indexAnswer.json();
  const entries = sitemapEntries(index);
  const content = new Set(
    Array.isArray(index)
      ? index.map((page: unknown) =>
          typeof page === 'object' && page !== null && 'url' in page ? String(page.url) : ''
        )
      : []
  );
  expect(entries.length).toBeGreaterThan(200);

  const failures: string[] = [];
  for (const { path } of entries) {
    const page = await request.get(path, { maxRedirects: 0 });
    if (page.status() !== 200) failures.push(`${path}: ${page.status()}`);
    if (!content.has(path)) {
      // Not a content page: then one of the routes app.routes.ts names with
      // a title (held there by pages-sitemap.spec.ts), or nothing the site has.
      if (!FIXED_TITLE_ROUTES.includes(path)) failures.push(`${path}: not a page the site has`);
      continue;
    }
    const file = await request.get(contentFile(path));
    const type = file.headers()['content-type'] ?? '';
    if (file.status() !== 200 || !type.includes('json')) {
      failures.push(`${path}: its content ${contentFile(path)} answered ${file.status()} ${type}`);
      continue;
    }
    const body: unknown = await file.json();
    if (typeof body !== 'object' || body === null || !('body' in body))
      failures.push(`${path}: its content file is not a page`);
  }
  expect(failures).toEqual([]);
});
