/**
 * The site footer: columns that line up, and a copyright line nothing covers.
 *
 * Reported on 5 Dec 2026 at 1280px: the footer's columns were a centred flex
 * row each as wide as its longest link, so the gaps between them were uneven,
 * and "Download", with no links under it, sat against the right edge. The round
 * cite button, fixed in the bottom-left corner, covered the start of the
 * copyright line, which read "26 Reactome". Spec 034 (phone layout), T040.
 */
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './support/backend';

const LOAD = 45_000;
const PAGE = '/about';

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The element's box; it fails the test if it has none. */
async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${locator.toString()} has no box`);
  return box;
}

/** The footer's columns, each one menu, once they have rendered. */
async function footerColumns(page: Page): Promise<Locator[]> {
  const columns = page.locator('app-info-footer .info-footer-list');
  await expect(columns.first()).toBeVisible({ timeout: LOAD });
  return columns.all();
}

/** The columns' boxes, grouped into the rows they are laid out in. */
async function rowsOf(columns: Locator[]): Promise<Box[][]> {
  const rows = new Map<number, Box[]>();
  for (const column of columns) {
    const box = await boxOf(column);
    const top = Math.round(box.y);
    rows.set(top, [...(rows.get(top) ?? []), box]);
  }
  return [...rows.entries()].sort(([a], [b]) => a - b).map(([, row]) => row);
}

test.describe('The site footer', () => {
  for (const { width, perRow } of [
    { width: 1280, perRow: 6 },
    { width: 768, perRow: 3 },
    { width: 320, perRow: 2 },
  ]) {
    test(`lays its columns out evenly at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(PAGE);
      const columns = await footerColumns(page);
      const rows = await rowsOf(columns);
      const [first] = rows;
      if (!first) throw new Error('the footer has no columns');
      expect(first.length, 'columns in the first row').toBe(perRow);

      const widths = rows.flat().map((box) => box.width);
      expect(Math.max(...widths) - Math.min(...widths), 'columns of one width').toBeLessThanOrEqual(
        1
      );
      // Even spacing: each column starts one step after the one before it.
      const step = (first[1]?.x ?? 0) - (first[0]?.x ?? 0);
      first.forEach((box, i) =>
        expect(
          Math.abs(box.x - (first[0]?.x ?? 0) - i * step),
          `column ${i} starts in step`
        ).toBeLessThanOrEqual(1)
      );
      // A later row's columns sit under the first row's.
      for (const row of rows.slice(1))
        row.forEach((box, i) =>
          expect(
            Math.abs(box.x - (first[i]?.x ?? -999)),
            `a second-row column under the first`
          ).toBeLessThanOrEqual(1)
        );

      // Each heading's icon starts where the links under it start. The glyph is
      // drawn centred in the icon's box, so the box must be no wider than the
      // glyph for its edge to be the glyph's: it was a 14px glyph in a 24px box,
      // 5px in from the links.
      for (const column of columns) {
        const iconLocator = column.locator('.info-option-icon');
        const icon = await boxOf(iconLocator);
        const glyph = await iconLocator.evaluate((element) =>
          parseFloat(getComputedStyle(element).fontSize)
        );
        expect(icon.width - glyph, 'the icon box wider than its glyph').toBeLessThanOrEqual(1);
        const links = column.locator('.info-suboption-item a');
        if ((await links.count()) === 0) continue;
        const link = await boxOf(links.first());
        expect(Math.abs(icon.x - link.x), 'the heading icon over its links').toBeLessThanOrEqual(1);
      }

      // Nothing wider than the screen: every column ends on it. (The whole
      // page is measured only on a phone, where the header's menus are folded
      // away; on a wide screen they are not the footer's to answer for.)
      for (const box of rows.flat())
        expect(box.x + box.width, 'a column off the screen').toBeLessThanOrEqual(width);
      if (width <= 700) {
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        expect(overflow, 'the page scrolls sideways').toBeLessThanOrEqual(0);
      }
    });
  }

  test('heads its download column "Downloads", where the header says "Download"', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(PAGE);
    const footer = page.locator('app-info-footer');
    await expect(footer.getByRole('link', { name: 'Downloads', exact: true })).toBeVisible({
      timeout: LOAD,
    });
    await expect(footer.getByRole('link', { name: 'Download', exact: true })).toHaveCount(0);
    await expect(
      page.locator('app-navigation-bar').getByRole('link', { name: 'Download', exact: true })
    ).toBeVisible();
  });

  for (const width of [1280, 390, 320]) {
    test(`keeps the cite button off the copyright line at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(PAGE);
      await footerColumns(page);
      const cite = page.locator('app-cite-us .cite-button');
      // At the bottom of the page, then a little way back up: on a phone the
      // button is tucked away while the reader scrolls down, and back on the way up.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(300);
      await page.evaluate(() => window.scrollBy(0, -20));
      await expect(cite).toHaveCSS('opacity', '1');
      await expect(cite).toBeInViewport();

      // The copyright text's own box, not its container's.
      const text = await page.locator('app-copyright-footer .copyright').evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const { x, y, width, height } = range.getBoundingClientRect();
        return { x, y, width, height };
      });
      // The button is fixed and the line scrolls past it, so where they meet
      // depends on how far down the reader is (at the very bottom, at 1280px,
      // they share a height). What keeps them apart at every scroll position
      // is the line starting to the right of the button.
      const button = await boxOf(cite);
      expect(
        text.x,
        `the copyright line ${JSON.stringify(text)} starts under the cite button ${JSON.stringify(button)}`
      ).toBeGreaterThanOrEqual(button.x + button.width);
    });
  }
});
