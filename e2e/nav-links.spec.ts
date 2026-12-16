import { test, expect } from './support/backend';
import { crawl, navigationLinks } from './support/navigation-crawl';

// Every link in the site navigation, visited, on the site this suite serves
// (support/navigation-crawl.ts says why; release/navigation-links.spec.ts
// visits them on the deployed site).
test.describe('Site navigation', () => {
  test('every link in the navigation reaches a real page', async ({ page }) => {
    // 70-odd navigations. Slow, and the alternative is a person doing it.
    // Up to 15s a page if every page stalled, so it still ends with the list of
    // what broke rather than a timeout; a healthy run is a few minutes.
    test.setTimeout(20 * 60 * 1000);

    await page.goto('/');
    await expect(page.locator('app-navigation-bar')).toBeVisible();
    const hrefs = await navigationLinks(page);

    // A floor rather than an exact count: editors add pages, and a test that
    // fails when the site grows teaches people to ignore it. Far fewer than this
    // means the navigation failed to render, which is worth failing over.
    expect(hrefs.length, 'links found in the navigation').toBeGreaterThan(50);

    const { broken } = await crawl(page, hrefs);
    expect(broken, 'navigation links that do not render a page').toEqual([]);
  });
});
