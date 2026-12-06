import { test, expect } from './support/backend';
import type { Locator, Page } from '@playwright/test';
import { DESKTOP, PHONES, expectNoOverflow, phone } from './support/phone';

// The sidebar's way in on a phone (spec 034, T045). Closed, the drawer was a
// tab on the screen's left edge, 32 x 44 px half way down, over the start of
// the content's lines: TP53's summary at 390 px, its stable id at 320 px. On a
// phone it is now a button in the page's flow, under the breadcrumb and above
// the content, named for what the drawer holds; above phone width the tab is
// as it was.

const LOAD = 45_000;

/** The page layout's card, which holds the page's content. */
const CARD = 'app-page-layout .page-main > .page-content';

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const PAGES: { name: string; url: string; label: string; ready: (page: Page) => Promise<void> }[] =
  [
    {
      name: 'a detail page (TP53)',
      url: '/content/detail/R-HSA-69488',
      label: 'On this page',
      ready: async (page) => {
        await expect(page.locator(CARD).getByText('R-HSA-69488').first()).toBeVisible({
          timeout: LOAD,
        });
      },
    },
    {
      name: 'an about page',
      url: '/about/license',
      label: 'About',
      ready: async (page) => {
        await expect(page.locator(CARD).locator('h1, h2').first()).toBeVisible({
          timeout: LOAD,
        });
        await expect(page.locator('app-sidebar')).toBeAttached({ timeout: LOAD });
      },
    },
  ];

/** The element's box; it fails the test if it has none. */
async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${locator.toString()} has no box`);
  return box;
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/**
 * The boxes of the content's text, in page px (not the viewport's): every
 * line of every text node in the card, at the page's top and scrolled.
 */
function textBoxes(page: Page): Promise<Box[]> {
  return page.locator(CARD).evaluate((card) => {
    const boxes: Box[] = [];
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim()) continue;
      range.selectNodeContents(node);
      for (const r of Array.from(range.getClientRects())) {
        if (r.width > 0 && r.height > 0) {
          boxes.push({ x: r.left, y: r.top + window.scrollY, width: r.width, height: r.height });
        }
      }
    }
    return boxes;
  });
}

/** Every drawn way into the sidebar, closed: the phone's button or the tab. */
function waysIn(page: Page): Locator {
  return page.locator('app-sidebar button[aria-expanded="false"]').filter({ visible: true });
}

for (const { name: screen, use } of PHONES) {
  test.describe(`${screen}`, () => {
    test.use(use);

    for (const { name, url, label, ready } of PAGES) {
      test(`${name}: the way into the sidebar covers none of the content`, async ({ page }) => {
        await page.goto(url);
        await ready(page);
        const button = page.getByRole('button', { name: label, exact: true });
        await expect(button).toBeVisible({ timeout: LOAD });
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        await expect(waysIn(page)).toHaveCount(1);

        // Over no line of the card's text, wherever the page is scrolled: a
        // fixed tab moves with the screen, so it is measured at each place.
        const text = await textBoxes(page);
        expect(text.length, 'the card has text').toBeGreaterThan(0);
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        const step = (use.viewport.height * 2) / 3;
        for (let y = 0; y < Math.min(height, 4_000); y += step) {
          await page.evaluate((top) => window.scrollTo(0, top), y);
          const scrollY = await page.evaluate(() => window.scrollY);
          const box = await boxOf(waysIn(page).first());
          const onPage = { ...box, y: box.y + scrollY };
          const covered = text.filter((t) => overlaps(onPage, t));
          expect(covered, `the way in, scrolled to ${scrollY}, covers text`).toEqual([]);
        }
        await page.evaluate(() => window.scrollTo(0, 0));

        // In the flow, under the breadcrumb and above the card, a touch target.
        const box = await boxOf(button);
        const card = await boxOf(page.locator(CARD));
        const crumbs = await boxOf(page.locator('app-breadcrumb'));
        expect(box.y, 'under the breadcrumb').toBeGreaterThanOrEqual(crumbs.y + crumbs.height);
        expect(box.y + box.height, 'above the card').toBeLessThanOrEqual(card.y);
        expect(box.height, 'a touch target').toBeGreaterThanOrEqual(44);
        await expectNoOverflow(page);
      });

      test(`${name}: a tap on it opens the sidebar`, async ({ page }) => {
        await page.goto(url);
        await ready(page);
        const button = page.getByRole('button', { name: label, exact: true });
        await button.tap({ timeout: LOAD });
        const nav = page.locator('app-sidebar nav[aria-label="Section navigation"]');
        await expect(nav).toBeVisible();
        await expect(nav).toBeInViewport();
        await expect(button).toHaveAttribute('aria-expanded', 'true');
        await expectNoOverflow(page);
        // Escape, from inside the drawer, gives focus back to the button (not
        // to the tab, which is not drawn on a phone).
        await nav.locator('a, button').first().focus();
        await page.keyboard.press('Escape');
        await expect(nav).toBeHidden();
        await expect(button).toBeFocused();

        // So does the drawer's own button: the tab it is drawn on is not drawn
        // on a phone once the drawer is closed, and the focus fell to the page.
        await button.tap();
        await expect(nav).toBeVisible();
        await page.getByRole('button', { name: 'Collapse sidebar' }).tap();
        await expect(nav).toBeHidden();
        await expect(button).toBeFocused();
      });
    }
  });
}

// Above phone width, the tab on the screen's edge is the way in, as it was.
test.describe('a 768 px tablet', () => {
  test.use(phone({ width: 768, height: 1024 }));

  for (const { name, url, label, ready } of PAGES) {
    test(`${name}: the tab opens the sidebar, with no phone button`, async ({ page }) => {
      await page.goto(url);
      await ready(page);
      const tab = page.getByRole('button', { name: 'Expand sidebar' });
      await expect(tab).toBeVisible({ timeout: LOAD });
      await expect(page.getByRole('button', { name: label, exact: true })).toBeHidden();
      const box = await boxOf(tab);
      expect(box.x, "on the screen's left edge").toBe(0);
      expect(box.width, 'a narrow tab').toBeLessThanOrEqual(32);
      await tab.tap();
      await expect(page.locator('app-sidebar nav[aria-label="Section navigation"]')).toBeVisible();
    });
  }
});

test.describe('the desktop', () => {
  test.use(DESKTOP);

  for (const { name, url, label, ready } of PAGES) {
    test(`${name}: the sidebar is its column, with no phone button`, async ({ page }) => {
      await page.goto(url);
      await ready(page);
      await expect(page.locator('app-sidebar nav[aria-label="Section navigation"]')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible();
      await expect(page.getByRole('button', { name: label, exact: true })).toBeHidden();
    });
  }
});
