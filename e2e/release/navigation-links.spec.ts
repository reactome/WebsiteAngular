import { test, expect } from '../support/release-guard';
import { brokenLinks, navigationLinks } from '../support/navigation-crawl';

// Every link in the site navigation, visited on the site being released, with
// its real content service behind it (support/navigation-crawl.ts says why).
// The code suite's nav-links.spec.ts visits them on a locally served site,
// whose answers are recorded: pointed at a deployed site it misread nine of its
// pages as empty (15 Dec 2026), which is why the release has its own.
test.describe('Release: site navigation', () => {
  test('every link in the navigation reaches a real page on the deployed site', async ({
    page,
  }) => {
    test.setTimeout(20 * 60 * 1000);

    await page.goto('/');
    await expect(page.locator('app-navigation-bar')).toBeVisible({ timeout: 60_000 });
    const hrefs = await navigationLinks(page);
    expect(hrefs.length, 'links found in the navigation').toBeGreaterThan(50);

    expect(await brokenLinks(page, hrefs), 'navigation links that do not render a page').toEqual(
      []
    );
  });
});
