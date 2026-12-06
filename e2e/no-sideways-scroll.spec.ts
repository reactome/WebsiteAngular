/**
 * No page scrolls sideways, and the header's submenus open on the screen.
 *
 * Found on 5 Dec 2026 while the footer was fixed (#1210): at 1280px /about was
 * 128px wider than the screen. Community's submenu, hidden but still laid out,
 * sat to the right of its menu past the screen's edge on every page until the
 * reader happened to open it. Measuring the other pages found three more: the
 * homepage's carousel at 1024px (its picture as wide as the search card's
 * height made it), the homepage's numbers at 390px (a label kept on one line)
 * and the FAQ's tabs at 390px and 320px (a row that could not wrap). Spec 034
 * (phone layout), T043.
 */
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './support/backend';
import { PHONE, overflow } from './support/phone';

const LOAD = 90_000;
const WIDTHS = [1920, 1280, 1024, 768, 390, 320];

/**
 * Each page, and what shows once its content (the part that could be too wide)
 * is in; `phone`, what a page's content needs opened first at phone width.
 */
const PAGES: {
  path: string;
  ready: (page: Page) => Locator;
  phone?: (page: Page) => Promise<void>;
}[] = [
  {
    path: '/',
    ready: (page) => page.locator('.home-carousel-slide--current .home-hero-picture img'),
  },
  { path: '/about', ready: (page) => page.locator('app-info-footer li').first() },
  // A result rather than the count, which a phone leaves to the type chips.
  { path: '/content/query?q=TP53', ready: (page) => page.locator('.entry-name').first() },
  {
    path: '/content/detail/R-HSA-109581',
    // The locations tree's button, in its section; on a phone every section is
    // a closed header (spec 034, T019), opened here so their content is measured.
    ready: (page) => page.getByRole('button', { name: 'Expand all' }).first(),
    phone: openEverySection,
  },
  { path: '/download-data', ready: (page) => page.locator('.dl-desc').first() },
  { path: '/documentation/faq', ready: (page) => page.locator('.faq-tab').first() },
];

/** A detail page with each of its closed phone sections opened, in order. */
async function openEverySection(page: Page) {
  const toggles = page.locator('cr-description-tab .phone-section-toggle');
  await expect(toggles.first()).toBeVisible({ timeout: LOAD });
  const count = await toggles.count();
  for (let i = 0; i < count; i++) {
    const toggle = toggles.nth(i);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  }
  expect(count, 'sections opened').toBeGreaterThan(1);
}

/**
 * The homepage's pictures as 16 x 10 stubs, as e2e/home-outreach.spec.ts has
 * them: the carousel's box is what is measured, not the picture in it, and the
 * real ones were 850 KB of recording.
 */
const STUB_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAKCAIAAAAy3EnLAAAAFElEQVR4nGOYf+MZSYhhVMPQ1AAAy1F6MMAAfK4AAAAASUVORK5CYII=',
  'base64'
);
const STUB_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="10"/>';
async function stubPictures(page: Page) {
  await page.route('**/ContentService/exporter/diagram/*.png*', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: STUB_PNG })
  );
  await page.route('**/ContentService/exporter/diagram/*.svg', (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: STUB_SVG })
  );
}

test.describe('No page scrolls sideways', () => {
  for (const { path, ready, phone } of PAGES) {
    test(`${path} fits the screen at every width`, async ({ page }) => {
      // One load per width, each allowed its own LOAD: the run's 60s would end
      // the test before its waits could.
      test.setTimeout(WIDTHS.length * LOAD);
      await stubPictures(page);
      const over: string[] = [];
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(path);
        // The phone widths (390 and 320): the site lays them out as a phone's.
        if (phone && width <= PHONE.width) await phone(page);
        await expect(ready(page)).toBeVisible({ timeout: LOAD });
        await expect(page.locator('app-info-footer li').first()).toBeVisible({ timeout: LOAD });
        const by = await overflow(page);
        if (by > 0) over.push(`${width}px: ${by}px too wide`);
      }
      expect(over, `${path} wider than the screen`).toEqual([]);
    });
  }
});

test.describe('The header at 1280px', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  test('every submenu opens on the screen, and the page still fits', async ({ page }) => {
    await page.goto('/about');
    for (const name of ['Docs', 'Community']) {
      const top = page.locator('.nav-list > .nav-item').filter({ hasText: name }).first();
      await expect(top).toBeVisible({ timeout: LOAD });
      await top.hover();
      await expect(top.locator(':scope > .dropdown-menu')).toHaveClass(/show/);
      const rows = top.locator(
        ':scope > .dropdown-menu > .dropdown-list > .dropdown-item.has-submenu'
      );
      const count = await rows.count();
      expect(count, `${name}'s rows with a submenu`).toBeGreaterThan(0);
      for (let i = 0; i < count; i++) {
        const row = rows.nth(i);
        await row.hover();
        const submenu = row.locator(':scope > .nested-dropdown-menu');
        await expect(submenu).toBeVisible();
        // Polled: a submenu slides 4px into place as it fades in.
        await expect
          .poll(() =>
            submenu.evaluate((menu) => {
              const box = menu.getBoundingClientRect();
              return (
                getComputedStyle(menu).opacity === '1' &&
                box.left >= 0 &&
                box.top >= 0 &&
                box.right <= window.innerWidth &&
                box.bottom <= window.innerHeight
              );
            })
          )
          .toBe(true);
        expect(await overflow(page), `the page with ${name}'s submenu ${i} open`).toBe(0);
      }
    }
  });
});
