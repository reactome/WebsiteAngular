import { type Locator, type Page } from '@playwright/test';
import { test, expect } from './support/backend';
import { contrast } from './support/contrast';

// Dark mode, page by page (24 Nov 2026): the home page's new link cards fell
// back to white under pale words, and the table of contents kept fixed colours,
// its pathway names near-black on the dark page. The DOI list and the
// contributors kept the same fixed colours until 14 Dec 2026, and the release
// calendar's latest card lost its fill (spec 038, T013): axe left them
// undecided, the dark page's picture behind them.
const LOAD = 90_000;

async function goDark(page: Page) {
  await page.locator('#dark-toggle button').click();
  await expect(page.locator('body')).toHaveClass(/dark/);
}

/**
 * Holds an element's contrast to at least `ratio` once its colours have
 * settled. Some parts fade between themes (the table of contents' status chip
 * has `transition: all 0.15s`), and a ratio read mid-fade is neither theme's:
 * read straight after the switch it measured 1.8 on one try and 3.5 on the next.
 */
async function expectReadable(locator: Locator, what: string, ratio = 4.5) {
  await expect
    .poll(() => contrast(locator), { message: what, timeout: 5_000 })
    .toBeGreaterThanOrEqual(ratio);
}

test("the home page's link cards are dark, and their words readable, in dark mode", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const card = page.locator('app-home-help .link-card').first();
  await expect(card).toBeVisible({ timeout: LOAD });
  await goDark(page);
  await expectReadable(card.locator('.link-card-name'), 'link card name');
  await expectReadable(card.locator('.link-card-what'), 'link card words');
  const api = page.locator('app-home-api-data .link-card').first();
  await expectReadable(api.locator('.link-card-what'), 'API card words');
});

test('the table of contents is readable in dark mode', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/content/toc');
  const row = page.locator('.pathway-row').first();
  await expect(row.locator('.pathway-name')).toBeVisible({ timeout: LOAD });
  await goDark(page);
  for (const part of ['.pathway-name', '.species-name', '.person-link']) {
    await expectReadable(row.locator(part).first(), part);
  }
  await expectReadable(page.locator('.status-chip.updated'), 'updated chip');
});

test('the DOI list is readable in dark mode', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/content/doi');
  const row = page.locator('.doi-table tbody tr').first();
  await expect(row.locator('.pathway-name')).toBeVisible({ timeout: LOAD });
  await goDark(page);
  for (const part of ['.pathway-name', '.doi-link', '.person-link']) {
    await expectReadable(row.locator(part).first(), part);
  }
  await expectReadable(page.locator('.results-info'), 'the count of pathways');
});

test('the contributors are readable in dark mode', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/community/contributors');
  const name = page.locator('.person-link').first();
  await expect(name).toBeVisible({ timeout: LOAD });
  await goDark(page);
  await expectReadable(name, 'a name');
  await expectReadable(page.locator('.orcid-link').first(), 'an ORCID id');
  await expectReadable(page.locator('.results-info'), 'the count of contributors');
});

test("the release calendar's latest release and dates are readable in dark mode", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/about/release-calendar');
  const latest = page.locator('.release-card.latest');
  await expect(latest.locator('.version')).toBeVisible({ timeout: LOAD });
  await goDark(page);
  await expectReadable(latest.locator('.version'), 'the latest version');
  await expectReadable(latest.locator('.date'), "the latest release's date");
  await expectReadable(
    page.locator('.release-card:not(.latest) .date').first(),
    "an earlier release's date"
  );
});

test("the logo page's download links read on their cards in dark mode", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/about/logo');
  const white = page.locator('.logo-item:not(.negative) .png-trigger').first();
  await expect(white).toBeVisible({ timeout: LOAD });
  await goDark(page);
  await expectReadable(white, 'a download link on a white card');
  await expectReadable(
    page.locator('.logo-item.negative .png-trigger').first(),
    'a download link on a dark card'
  );
});

test("the search results' current page number is readable in dark mode", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/content/query?q=apoptosis');
  const current = page.locator('.page-btn.active').first();
  await expect(current).toBeAttached({ timeout: LOAD });
  await goDark(page);
  await expectReadable(current, 'the current page number');
});

test("the icon library's download buttons are readable in dark mode", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/community/icon-lib/R-ICO-012449');
  const download = page.locator('.download-btn').first();
  await expect(download).toBeVisible({ timeout: LOAD });
  await goDark(page);
  await expectReadable(download, 'a download button');
});
