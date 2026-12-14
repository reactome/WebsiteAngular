import type { Page } from '@playwright/test';
import { test, expect } from './support/backend';

/**
 * The home page's two sections of link cards: Guides and Support (six) and
 * API and Data Access (four).
 *
 * A curator found the API section oddly spaced once the release numbers above
 * it were even: the cards filled as many columns of 260 px as fitted, so at
 * 1440 px the four took four of five columns and left a blank fifth on the
 * right, and at 1024 px the fourth sat alone on a second row. Guides and
 * Support had the same at 1440 px, five and one.
 */
async function cards(page: Page, section: string) {
  const all = page.locator(`${section} .link-card`);
  await expect(all.first()).toBeVisible({ timeout: 60_000 });
  return all.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      const grid = (el.parentElement as HTMLElement).getBoundingClientRect();
      return {
        top: Math.round(r.top),
        height: Math.round(r.height),
        // White between the card's right edge and the grid's.
        short: Math.round(grid.right - r.right),
      };
    })
  );
}

type Card = Awaited<ReturnType<typeof cards>>[number];

/** The cards on each row, top to bottom. */
function rows(found: Card[]): Card[][] {
  const byTop = new Map<number, Card[]>();
  for (const card of found) byTop.set(card.top, [...(byTop.get(card.top) ?? []), card]);
  return [...byTop.values()];
}

const SECTIONS = [
  { name: 'API and Data Access', selector: 'app-home-api-data', count: 4 },
  { name: 'Guides and Support', selector: 'app-home-help', count: 6 },
];

for (const width of [1440, 1280, 1024, 820, 390]) {
  test(`at ${String(width)} px every row of link cards is full, and the cards one height`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    for (const { name, selector, count } of SECTIONS) {
      const found = await cards(page, selector);
      expect(found, name).toHaveLength(count);
      const perRow = rows(found).map((row) => row.length);
      // As many on each row: nothing alone on a last row, no blank slot.
      expect(new Set(perRow).size, `${name}: cards per row ${perRow.join(', ')}`).toBe(1);
      // The last card on each row reaches the grid's right edge.
      const ends = rows(found).map((row) => Math.min(...row.map((card) => card.short)));
      expect(
        Math.max(...ends),
        `${name}: white after each row ${ends.join(', ')}`
      ).toBeLessThanOrEqual(1);
      const heights = found.map((card) => card.height);
      expect(Math.max(...heights) - Math.min(...heights), `${name}: heights`).toBeLessThanOrEqual(
        1
      );
    }
  });
}

// Wide enough, the four API cards are one row: never two rows of two where
// one row of four fits.
test('at 1280 px the four API cards are one row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  const found = await cards(page, 'app-home-api-data');
  expect(new Set(found.map((card) => card.top)).size).toBe(1);
});
