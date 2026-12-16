import { test, expect } from '../support/release-guard';
import {
  crawl,
  deadInternalLinks,
  navigationLinks,
  releasePages,
} from '../support/navigation-crawl';

// Every link in the site navigation, visited on the site being released, with
// its real content service behind it (support/navigation-crawl.ts says why).
// The code suite's nav-links.spec.ts visits them on a locally served site,
// whose answers are recorded: pointed at a deployed site it misread nine of its
// pages as empty (15 Dec 2026), which is why the release has its own.
//
// Beyond the menus, every page the router has that takes no parameter and
// every content page but the news and spotlight articles; and on each, every
// link it draws to the site itself must lead to a page, and every link to a
// section of itself must name one. The curators found what this did not check
// by walking every page (#1412, #1422).
test.describe('Release: site navigation', () => {
  test('every link in the navigation reaches a real page on the deployed site', async ({
    page,
  }) => {
    test.setTimeout(20 * 60 * 1000);

    await page.goto('/');
    await expect(page.locator('app-navigation-bar')).toBeVisible({ timeout: 60_000 });
    const hrefs = await navigationLinks(page);
    expect(hrefs.length, 'links found in the navigation').toBeGreaterThan(50);

    const { broken } = await crawl(page, hrefs);
    expect(broken, 'navigation links that do not render a page').toEqual([]);
  });

  test("every page's own links lead to a page, and its section links to a section", async ({
    page,
    baseURL,
  }) => {
    // About 150 pages, each read once it has settled.
    test.setTimeout(60 * 60 * 1000);

    await page.goto('/');
    await expect(page.locator('app-navigation-bar')).toBeVisible({ timeout: 60_000 });
    const pages = await releasePages(page);
    expect(pages.length, 'pages to open').toBeGreaterThan(90);

    const found = await crawl(page, pages, { links: true });
    expect(found.broken, 'pages that do not render').toEqual([]);
    expect(
      deadInternalLinks(found.links, new URL(baseURL ?? '').origin),
      "links to the site's own pages that lead nowhere"
    ).toEqual([]);
    expect(found.deadSections, 'links to a section of their page that is not there').toEqual([]);
  });
});
