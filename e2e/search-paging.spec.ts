import { test, expect } from './support/backend';
import type { Page } from '@playwright/test';

// The search's results, grouped by type, page within each type (#1273). The
// search service pages a grouped search within each group, so a second page
// of the whole search held only the larger types' remaining entries: a type
// showed again on page 2 under the same heading and count, as if listed
// twice. Each type now appears once, with its own pager.

const LOAD = 90_000;
/** A search the recordings carry whose larger types (reactions, pathways) pass 30. */
const APOPTOSIS = '/content/query?q=apoptosis';

const headings = (page: Page) => page.locator('.result-group .group-header h2');

test('each type appears once, paged on its own, with no pager for the whole search', async ({
  page,
}) => {
  await page.goto(APOPTOSIS);
  await expect(headings(page).first()).toBeVisible({ timeout: LOAD });
  const names = (await headings(page).allTextContents()).map((text) =>
    text.replace(/\s*\(.*$/, '')
  );
  expect(names.length).toBeGreaterThan(1);
  expect(new Set(names).size).toBe(names.length);
  // The reactions, more than one page of them, page under their own heading.
  const reactions = page
    .locator('.result-group')
    .filter({ has: page.locator('h2', { hasText: /^\s*Reaction \(/ }) });
  await expect(reactions.locator('nav.group-pagination')).toBeVisible();
  await expect(page.locator('nav.pagination')).toHaveCount(0);
});

test('an address with a page of the whole search shows the first', async ({ page }) => {
  await page.goto(APOPTOSIS);
  await expect(headings(page).first()).toBeVisible({ timeout: LOAD });
  const first = await headings(page).allTextContents();
  await page.goto(`${APOPTOSIS}&page=2`);
  await expect(headings(page).first()).toBeVisible({ timeout: LOAD });
  expect(await headings(page).allTextContents()).toEqual(first);
});
