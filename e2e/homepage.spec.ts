import { test, expect } from './support/backend';

// Smoke coverage for the public homepage.
//
// Every section here is backed by either a content file or a live backend call,
// so "the page rendered all of its tiles" is a meaningful signal that nothing
// upstream broke.

// Each shortcut card and the route it must point at. Several of these have been
// silently mis-wired in the past (pointing at dead routes, or at the wrong
// analysis tab), which is invisible until someone clicks them.
const SHORTCUTS = [
  { name: 'Pathway Browser', href: '/PathwayBrowser' },
  { name: 'Analysis Tools', href: '/PathwayBrowser?analysisTab=qualitative' },
  // Trailing slash: nginx proxies /chat/ to the React-to-Me container and
  // redirects bare /chat to it, so this link leaves the Angular app on
  // purpose rather than resolving as a route.
  { name: 'React-to-Me', href: '/chat/' },
  { name: 'ReactomeFIViz', href: '/documentation/userguide/reactome-fiviz' },
  { name: 'IDG', href: '/idg' },
  { name: 'Documentation', href: '/documentation' },
];

test.describe('Homepage', () => {
  test('renders all of its sections', async ({ page }) => {
    await page.goto('/');

    await expect(
      page.getByRole('heading', { name: 'Find Reactions, Proteins, and Pathways' })
    ).toBeVisible();
    await expect(page.locator('app-search-bar')).toBeVisible();

    // These come from separate components; if one throws during render, Angular
    // drops just that subtree and the rest of the page still looks fine.
    for (const heading of [
      'Reactome Research Spotlight',
      'Why Reactome?',
      'Latest News',
      'API and Data Access',
    ]) {
      await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    }
  });

  test('the tools section spans the full content width', async ({ page }) => {
    // Regression guard: curator's homepage and main's homepage both use the
    // class .home-shortcut-tile -- for a compact logo/warning box and for this
    // full-width carousel respectively. A curator-only `max-width: 1040px`
    // leaked onto main and squeezed the carousel, clipping the last card.
    // See the :host(.curator) scoping in home-page.component.scss.
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');

    const tile = page.locator('.home-shortcut-tile');
    await expect(tile).toBeVisible();

    const box = await tile.boundingBox();
    expect(box).not.toBeNull();
    // Full width at this viewport is ~1368 (1400 less page padding); the
    // regression capped it at 1040.
    expect(box?.width).toBeGreaterThan(1200);
  });

  test('every shortcut card points at its real route', async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');

    const shortcuts = page.locator('app-home-shortcuts');
    await expect(shortcuts).toBeVisible();
    // Cards since the redesign: a grid, each tool named and described
    await expect(shortcuts.locator('a.shortcut-card')).toHaveCount(SHORTCUTS.length);

    for (const { name, href } of SHORTCUTS) {
      // mat-icon is aria-hidden, so the link's accessible name is just the label.
      await expect(shortcuts.getByRole('link', { name })).toHaveAttribute('href', href);
    }
  });

  test('Analysis Tools shortcut actually opens the analysis form', async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');

    await page.locator('app-home-shortcuts').getByRole('link', { name: 'Analysis Tools' }).click();

    await expect(page).toHaveURL(/PathwayBrowser/);
    await expect(page).toHaveURL(/analysisTab=qualitative/);
    // The panel should genuinely open, not just put a param in the URL.
    await expect(page.getByText('Qualitative Entity Enrichment Analysis')).toBeVisible({
      timeout: 30_000,
    });
  });

  // The participating institutes, which are the one set of homepage links that
  // leave the site. Their hrefs come from the nav config, so an empty or
  // mistyped entry renders a logo that goes nowhere and looks fine.
  test('every participating institute logo links out', async ({ page, request }) => {
    await page.goto('/');
    const logos = page.locator('app-home-why-reactome a:has(img.sponsor-logo)');
    await expect(logos.first()).toBeVisible({ timeout: 60_000 });
    // The public site's set: OHSU, OICR and St. John's.
    expect(
      await logos.evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
      'institute logos'
    ).toEqual(['http://www.ohsu.edu/', 'https://oicr.on.ca/', 'https://www.stjohns.edu/']);

    for (const logo of await logos.all()) {
      const href = await logo.getAttribute('href');
      expect(href, 'an institute logo with no destination').toMatch(/^https?:\/\//);

      // And the destination answers -- but not in CI, where reaching the
      // institutes' websites would make this suite depend on their uptime and on
      // the runner's egress. The href assertion above is the part that catches
      // the failure we own: an empty or mistyped entry in the nav config.
      // GET rather than HEAD: several university sites refuse HEAD outright.
      if (!process.env['CI'] && href) {
        const response = await request.get(href, { maxRedirects: 5 }).catch(() => null);
        expect(response?.status() ?? 0, `${href} answered`).toBeLessThan(400);
      }

      // The logo itself is drawn, not a broken asset with alt text.
      const drawn = await logo
        .locator('img')
        .evaluate(
          (i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0
        );
      expect(drawn, `${href} logo drew`).toBe(true);

      // Large enough to read (#1396): drawn 50px high, the institutes' names
      // in their logos could not be made out on a desktop screen.
      const height = (await logo.locator('img').boundingBox())?.height ?? 0;
      expect(height, `${href} logo height`).toBeGreaterThanOrEqual(80);
    }
  });
});
