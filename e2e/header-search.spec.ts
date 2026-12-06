import { test, expect } from './support/backend';
import type { Locator, Page } from '@playwright/test';
import { DESKTOP, PHONES, expectNoOverflow } from './support/phone';

// The search bar in the header on a phone (spec 034, Story 3, FR-010): between
// the logo and the menu button on every page but Home and the search page,
// which have a search bar of their own. A search from it opens the search page.
// At desktop width the header is as it was.

const LOAD = 90_000;

const CONTENT = '/about/what-is-reactome';
const DETAIL = '/content/detail/R-HSA-1640170';
const HOME = '/';
const SEARCH = '/content/query?q=TP53';

const header = (page: Page) => page.locator('header.navbar-header');
const headerBar = (page: Page) => header(page).locator('app-search-bar');

/** An element's box, which a visible element has. */
async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error('no box: the element is not laid out');
  return found;
}

/** The search page's results for `query`, reached from the header's bar. */
async function expectResults(page: Page, query: string) {
  await expect(page).toHaveURL(new RegExp(`/content/query\\?q=${query}(&|$)`));
  await expect(page.locator('.result-count')).toContainText('results found', { timeout: LOAD });
  await expect(page.locator('.entry-name').first()).toBeVisible();
}

/** The page's search boxes, wherever they are. */
const searchBoxes = (page: Page) => page.getByRole('textbox', { name: 'Search query' });

for (const { name, use } of PHONES) {
  test.describe(`On ${name}`, () => {
    test.use(use);

    test('from a content page, a search in the header opens the results', async ({ page }) => {
      await page.goto(CONTENT);
      const box = headerBar(page).getByRole('textbox', { name: 'Search query' });
      await expect(box).toBeVisible({ timeout: LOAD });
      await box.tap();
      await box.fill('apoptosis');
      await box.press('Enter');
      await expectResults(page, 'apoptosis');
      // On the search page the header's bar gives way to the page's own.
      await expect(searchBoxes(page)).toHaveCount(1);
      await expect(headerBar(page)).toHaveCount(0);
    });

    test("from a detail page, the header's search button opens the results", async ({ page }) => {
      await page.goto(DETAIL);
      const box = headerBar(page).getByRole('textbox', { name: 'Search query' });
      await expect(box).toBeVisible({ timeout: LOAD });
      await box.tap();
      await box.fill('TP53');
      await headerBar(page).getByRole('button', { name: 'Search', exact: true }).tap();
      await expectResults(page, 'TP53');
    });

    test('Home and the search page each have one search box, not one in the header', async ({
      page,
    }) => {
      for (const url of [HOME, SEARCH]) {
        await page.goto(url);
        await expect(searchBoxes(page).first(), url).toBeVisible({ timeout: LOAD });
        await expect(searchBoxes(page), url).toHaveCount(1);
        await expect(headerBar(page), url).toHaveCount(0);
        // Home's answers finish before the next page, so each is recorded whole.
        await page.waitForLoadState('networkidle');
      }
    });

    test('a long query stays one line in the header, the bar inside it', async ({ page }) => {
      await page.goto(DETAIL);
      const area = headerBar(page).getByRole('textbox', { name: 'Search query' });
      await expect(area).toBeVisible({ timeout: LOAD });
      const long = 'apoptosis AND (autophagy OR mitochondrial membrane permeabilization)';
      await area.tap();
      await area.fill(long);
      // The box grows to what it holds on a page; in the header's row it
      // grew over the top of the screen and down over the page.
      const row = await box(header(page));
      const bar = await box(area);
      expect(bar.y, 'the box top').toBeGreaterThanOrEqual(row.y);
      expect(bar.y + bar.height, 'the box bottom').toBeLessThanOrEqual(row.y + row.height);
      await expect(area).toHaveValue(long);
    });

    test('the logo, the search bar and the menu button fit, each a 40 px target', async ({
      page,
    }) => {
      const width = use.viewport.width;
      for (const url of [CONTENT, DETAIL]) {
        await page.goto(url);
        const logo = header(page).locator('.logo-link');
        const bar = headerBar(page);
        const menu = header(page).getByRole('button', { name: 'Open the menu' });
        await expect(bar.getByRole('textbox')).toBeVisible({ timeout: LOAD });
        await expect(menu).toBeVisible();
        const [l, b, m] = await Promise.all([box(logo), box(bar), box(menu)]);
        for (const [what, found] of [
          ['the logo', l],
          ['the menu button', m],
        ] as const) {
          expect(found.width, `${url}: ${what}'s width`).toBeGreaterThanOrEqual(40);
          expect(found.height, `${url}: ${what}'s height`).toBeGreaterThanOrEqual(40);
        }
        for (const control of await bar.getByRole('button').all()) {
          const c = await box(control);
          expect(c.width, `${url}: a button in the bar`).toBeGreaterThanOrEqual(40);
          expect(c.height, `${url}: a button in the bar`).toBeGreaterThanOrEqual(40);
        }
        // The logo drawn inside its link (the whole logo, cut to the link's
        // width, would be a target that looks like something else).
        const drawn = await box(logo.locator('img:visible'));
        expect(drawn.x, `${url}: the logo's left`).toBeGreaterThanOrEqual(l.x);
        expect(drawn.x + drawn.width, `${url}: the logo's right`).toBeLessThanOrEqual(
          l.x + l.width
        );
        // In order, apart, and on the screen.
        expect(l.x, url).toBeGreaterThanOrEqual(0);
        expect(l.x + l.width, url).toBeLessThanOrEqual(b.x);
        expect(b.x + b.width, url).toBeLessThanOrEqual(m.x);
        expect(m.x + m.width, url).toBeLessThanOrEqual(width);
        // The hint the box shows fits it whole (see PLACEHOLDERS in the bar).
        const fits = await bar.getByRole('textbox').evaluate((area) => {
          if (!(area instanceof HTMLTextAreaElement)) return false;
          const style = getComputedStyle(area);
          const room =
            area.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          const measure = document.createElement('canvas').getContext('2d');
          if (!measure) return false;
          measure.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          return measure.measureText(area.placeholder).width <= room;
        });
        expect(fits, `${url}: the hint fits the box`).toBe(true);
        await expectNoOverflow(page, `${url} scrolls sideways`);
      }
    });
  });
}

test.describe('On a desktop', () => {
  test.use(DESKTOP);

  test('the header is as it was: the whole logo, the menus, no search bar', async ({ page }) => {
    for (const url of [HOME, CONTENT, DETAIL, SEARCH]) {
      await page.goto(url);
      await expect(header(page).locator('.nav-list'), url).toBeVisible({ timeout: LOAD });
      const logo = header(page).locator('img.logo-image.light-only');
      await expect(logo, url).toBeVisible();
      expect(Math.round((await box(logo)).height), url).toBe(45);
      await expect(header(page).locator('.logo-mark'), url).toHaveCount(0);
      await expect(headerBar(page), url).toHaveCount(0);
      await expect(header(page).getByRole('button', { name: 'Open the menu' }), url).toHaveCount(0);
    }
  });
});
