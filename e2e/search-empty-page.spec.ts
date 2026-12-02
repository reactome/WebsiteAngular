/**
 * The search page with nothing searched has the same shape as a results page:
 * the filters in their sidebar on the left, and the results column on the
 * right holding a prompt instead of results.
 *
 * It used to put the filters inside the search bar instead, a column the full
 * width of the box under the centred title, which matched nothing else on the
 * site (user, 2 Dec 2026).
 */
import type { Page } from '@playwright/test';
import { test, expect } from './support/backend';

const LOAD = 90_000;
const sidebar = (page: Page) => page.locator('aside.facet-sidebar');

async function sidebarWidth(page: Page): Promise<number> {
  await expect(sidebar(page).locator('.facet-section').first()).toBeVisible({ timeout: LOAD });
  return sidebar(page).evaluate((el) => el.getBoundingClientRect().width);
}

test.describe('Search page with nothing searched', () => {
  test('keeps the filters in the results page’s sidebar, beside a prompt', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/content/query?q=apoptosis');
    const resultsWidth = await sidebarWidth(page);

    await page.goto('/content/query');
    const emptyWidth = await sidebarWidth(page);
    expect(Math.abs(emptyWidth - resultsWidth), 'the same sidebar width').toBeLessThanOrEqual(3);

    // Beside it, not under it: the prompt is in the results column, on the right.
    const prompt = page.locator('.results-area .empty-state');
    await expect(prompt).toContainText('Enter a search term');
    const [aside, column] = await Promise.all([sidebar(page).boundingBox(), prompt.boundingBox()]);
    expect(column?.x ?? 0).toBeGreaterThan((aside?.x ?? 0) + (aside?.width ?? 0));
    // And no second copy of the filters inside the search bar.
    await expect(page.locator('app-search-bar .facet-option')).toHaveCount(0);
  });

  test('a filter picked first applies to the search that follows', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/content/query');
    await expect(sidebar(page).locator('.facet-section').first()).toBeVisible({ timeout: LOAD });

    await sidebar(page)
      .getByRole('checkbox', { name: /Homo sapiens/ })
      .check();
    // Nothing is searched for without a term.
    await expect(page.locator('.result-count')).toHaveCount(0);

    const box = page.getByRole('textbox', { name: 'Search query' });
    await box.fill('apoptosis');
    await box.press('Enter');
    await expect(page).toHaveURL(/q=apoptosis/);
    await expect(page).toHaveURL(/species=Homo(\+|%20)sapiens/);
    await expect(page.locator('.result-count')).toBeVisible({ timeout: LOAD });
  });

  test('Back from a search that found nothing shows the empty page whole', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/content/query');
    await expect(sidebar(page).locator('.facet-section').first()).toBeVisible({ timeout: LOAD });

    const box = page.getByRole('textbox', { name: 'Search query' });
    await box.fill('xyzzy_no_match_99999');
    await box.press('Enter');
    await expect(page.getByRole('heading', { name: /No results found/ })).toBeVisible({
      timeout: LOAD,
    });

    await page.goBack();
    // The same page, reused: nothing of the search it left may stay.
    await expect(page.locator('.results-area .empty-state')).toBeVisible({ timeout: LOAD });
    await expect(sidebar(page).locator('.facet-section').first()).toBeVisible();
    await expect(page.locator('.results-area .no-results')).toHaveCount(0);
    await expect(page.locator('.result-count')).toHaveCount(0);
  });
});
