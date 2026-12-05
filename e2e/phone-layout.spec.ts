import { test, expect } from './support/backend';
import type { Locator, Page } from '@playwright/test';

// The site on a phone: 375px wide, as a phone lays it out (`isMobile` gives the
// mobile viewport, where content wider than the screen widens the page rather
// than scrolling inside it) and with touch.
//
// Each page here was wider than the screen: the Pathway Browser 572px (the
// release read out in a visually hidden span escaped the top bar's sideways
// scroll), the search results 430px (a group's pagination did not wrap) and
// every page with the footer 399px at 320 (its icons did not wrap).
test.use({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true });

const LOAD = 45_000;

/** How far the page is wider than the screen, in px; 0 when it fits. */
async function overflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const root = document.documentElement;
    return Math.max(0, root.scrollWidth - root.clientWidth);
  });
}

/** The element's box; it fails the test if it has none. */
async function boxOf(
  locator: Locator
): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${locator.toString()} has no box`);
  return box;
}

const PAGES: { name: string; url: string; ready: (page: Page) => Promise<void> }[] = [
  {
    name: 'the homepage',
    url: '/',
    ready: async (page) => {
      await expect(page.locator('app-copyright-footer .socials')).toBeVisible({ timeout: LOAD });
    },
  },
  {
    name: 'the search results',
    url: '/content/query?q=apoptosis',
    ready: async (page) => {
      await expect(page.locator('.group-pagination').first()).toBeVisible({ timeout: LOAD });
    },
  },
  {
    name: 'a detail page',
    url: '/content/detail/R-HSA-109581',
    ready: async (page) => {
      await expect(page.getByRole('img', { name: 'Apoptosis diagram' })).toBeVisible({
        timeout: LOAD,
      });
      await expect(page.locator('app-copyright-footer .socials')).toBeVisible({ timeout: LOAD });
    },
  },
  {
    name: 'the User Guide',
    url: '/documentation/userguide/analysis',
    ready: async (page) => {
      await expect(page.locator('app-sidebar .sidebar-toggle')).toBeAttached({ timeout: LOAD });
      await expect(page.locator('app-copyright-footer .socials')).toBeVisible({ timeout: LOAD });
    },
  },
  {
    name: 'the Pathway Browser',
    url: '/PathwayBrowser/R-HSA-109581',
    ready: async (page) => {
      // The release, in the top bar, is what widened it.
      await expect(page.locator('.version-container .version')).toBeAttached({ timeout: LOAD });
    },
  },
];

test.describe('On a phone', () => {
  for (const { name, url, ready } of PAGES) {
    test(`${name} is no wider than the screen`, async ({ page }) => {
      await page.goto(url);
      await ready(page);
      // Measured after the page settles: late content (the release, a group's
      // pages) is what widened them.
      await expect.poll(() => overflow(page), { timeout: 5_000 }).toBe(0);
      await page.waitForTimeout(1_000);
      expect(await overflow(page), `${url} scrolls sideways`).toBeLessThanOrEqual(1);
      // And on the narrowest phones in use, 320px wide: search's results once
      // sized to their content there and laid the page out 358px wide.
      await page.setViewportSize({ width: 320, height: 640 });
      await expect.poll(() => overflow(page), { timeout: 5_000 }).toBe(0);
    });
  }

  test('the User Guide sidebar opens from its toggle', async ({ page }) => {
    await page.goto('/documentation/userguide/analysis');
    const toggle = page.getByRole('button', { name: 'Expand sidebar' });
    await expect(toggle).toBeVisible({ timeout: LOAD });
    // On the screen, not only drawn: it was at x = -260.
    const box = await boxOf(toggle);
    expect(box.x, 'the toggle starts on the screen').toBeGreaterThanOrEqual(0);
    expect(box.height, 'the toggle is a touch target').toBeGreaterThanOrEqual(44);
    // Narrow, to hide as little of the text beside it as it can.
    expect(box.width, 'the toggle is a narrow tab').toBeLessThanOrEqual(32);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await toggle.click();
    const nav = page.locator('app-sidebar nav[aria-label="Section navigation"]');
    await expect(nav).toBeVisible();
    await expect(nav).toBeInViewport();
    const collapse = page.getByRole('button', { name: 'Collapse sidebar' });
    await expect(collapse).toBeInViewport();
    await expect(collapse).toHaveAttribute('aria-expanded', 'true');
  });

  test('the User Guide drawer closes on choosing a page', async ({ page }) => {
    await page.goto('/documentation/userguide/analysis');
    await page.getByRole('button', { name: 'Expand sidebar' }).click({ timeout: LOAD });
    const nav = page.locator('app-sidebar nav[aria-label="Section navigation"]');
    await nav.getByRole('link', { name: 'Pathway Browser' }).click();
    await expect(page).toHaveURL(/\/documentation\/userguide\/pathway-browser$/);
    await expect(nav).toBeHidden();
    await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  });

  test('the User Guide drawer closes with Escape and from a tap beside it', async ({ page }) => {
    await page.goto('/documentation/userguide/analysis');
    const expand = page.getByRole('button', { name: 'Expand sidebar' });
    const nav = page.locator('app-sidebar nav[aria-label="Section navigation"]');

    // Escape, with focus back on the toggle.
    await expand.click({ timeout: LOAD });
    await expect(nav).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(nav).toBeHidden();
    await expect(expand).toBeFocused();

    // A tap on the page beside the open drawer (260px wide).
    await expand.click();
    await expect(nav).toBeVisible();
    await page.touchscreen.tap(340, 400);
    await expect(nav).toBeHidden();
  });

  test('a detail page drawer closes on choosing a section', async ({ page }) => {
    await page.goto('/content/detail/R-HSA-109581');
    await page.getByRole('button', { name: 'Expand sidebar' }).click({ timeout: LOAD });
    const nav = page.locator('app-sidebar nav[aria-label="Section navigation"]');
    await expect(nav).toBeVisible();
    await nav.getByRole('button').first().click();
    await expect(nav).toBeHidden();
  });

  test('the open menu is over the sidebar tab', async ({ page }) => {
    await page.goto('/documentation/userguide/analysis');
    const tab = page.getByRole('button', { name: 'Expand sidebar' });
    await expect(tab).toBeVisible({ timeout: LOAD });
    await page.getByRole('button', { name: 'Open the menu' }).click();
    await expect(page.locator('.nav-list')).toBeVisible();
    // The tab took taps meant for a menu row.
    const onTop = await tab.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && hit.closest('.nav-list') !== null;
    });
    expect(onTop, 'the menu, not the tab, is under a tap there').toBe(true);
  });

  test('the search filters drawer closes from its own button and with Escape', async ({ page }) => {
    await page.goto('/content/query?q=apoptosis');
    const show = page.getByRole('button', { name: /show filters/i });
    await expect(show).toBeVisible({ timeout: LOAD });
    const drawer = page.locator('#search-filters');
    await expect(show).toHaveAttribute('aria-controls', 'search-filters');
    await expect(show).toHaveAttribute('aria-expanded', 'false');
    // Page buttons are touch targets too.
    const pageButton = page.locator('.group-pagination .page-btn').first();
    expect(
      (await boxOf(pageButton)).height,
      'a page button is a touch target'
    ).toBeGreaterThanOrEqual(44);

    // Its own close button, labelled, a touch target, and not under the header.
    await show.click();
    await expect(drawer).toBeVisible();
    await expect(page.getByRole('button', { name: /hide filters/i })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    const close = drawer.getByRole('button', { name: 'Close filters' });
    await expect(close).toBeVisible();
    await expect(close).toBeInViewport();
    const box = await boxOf(close);
    expect(box.height, 'the close button is a touch target').toBeGreaterThanOrEqual(44);
    const onTop = await close.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && el.contains(hit);
    });
    expect(onTop, 'nothing covers the close button').toBe(true);
    const row = drawer.locator('.facet-option').first();
    expect((await boxOf(row)).height, 'a filter row is a touch target').toBeGreaterThanOrEqual(44);

    await close.click();
    await expect(drawer).toBeHidden();
    await expect(show).toBeFocused();

    // Escape in the search box is the box's, not the drawer's.
    await show.click();
    await expect(drawer).toBeVisible();
    const searchBox = page.getByRole('textbox', { name: 'Search query' });
    await searchBox.focus();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeVisible();
    await expect(searchBox).toBeFocused();

    // Elsewhere, Escape closes it too, and gives focus back to the button that opened it.
    await drawer.getByRole('button', { name: 'Close filters' }).focus();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(page.getByRole('button', { name: /show filters/i })).toBeFocused();
  });

  test('the menu fits the screen and names the dark-mode switch', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('app-copyright-footer .socials')).toBeVisible({ timeout: LOAD });
    await page.getByRole('button', { name: 'Open the menu' }).click();
    const rows = page.locator('.nav-list > .nav-item');
    await expect(rows.first()).toBeVisible();
    const right = await rows.evaluateAll((els) =>
      Math.max(...els.map((e) => e.getBoundingClientRect().right))
    );
    expect(right, 'every row ends on the screen').toBeLessThanOrEqual(375);
    await expect(page.getByRole('switch', { name: 'Dark mode' })).toBeVisible();
  });

  test('no results: no filters to show', async ({ page }) => {
    await page.goto('/content/query?q=xyzzy_no_match_99999');
    await expect(page.getByRole('heading', { name: /No results found/ })).toBeVisible({
      timeout: LOAD,
    });
    await expect(page.getByRole('button', { name: /filters/i })).toHaveCount(0);
  });

  test('the API page title does not overlap itself', async ({ page }) => {
    await page.goto('/ContentService');
    const title = page.locator('.swagger-ui .info .title');
    await expect(title).toBeVisible({ timeout: LOAD });
    const { lineHeight, fontSize } = await title.evaluate((el) => {
      const style = getComputedStyle(el);
      return { lineHeight: parseFloat(style.lineHeight), fontSize: parseFloat(style.fontSize) };
    });
    // `normal` parses as NaN: that is fine too, it never overlaps.
    if (!Number.isNaN(lineHeight)) {
      expect(lineHeight, 'lines at least as tall as the letters').toBeGreaterThanOrEqual(fontSize);
    }
  });
});

test.describe('On a desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test('the dark-mode switch is named', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('switch', { name: 'Dark mode' })).toBeVisible({ timeout: LOAD });
  });
});
