/**
 * The release's species statistics, drawn on the page (spec 038, T035).
 *
 * The statistics page framed two HTML documents the statistics generator's R
 * script makes, and the inferred-events page showed its PNG: fixed-size,
 * light only, the PNG a picture a screen reader cannot read, the frames
 * scrolling inside themselves on a phone. Both now draw the release's own
 * `ordered_release_stats.tsv` and `species_tree.nwk`, served here from the
 * saved copies in e2e/release-files.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './support/backend';
import { expectNoOverflow, phone } from './support/phone';

const LOAD = 90_000;
const STATS = path.join(__dirname, 'release-files', '98', 'stats', 'ordered_release_stats.tsv');
const TSV = readFileSync(STATS, 'utf8');

/** The recorded file's rows: the species and its counts, as written. */
const RECORDED = TSV.trim()
  .split('\n')
  .slice(1)
  .map((line) => line.split('\t'));
const counts = new Intl.NumberFormat('en-US');

const stats = (page: Page) => page.locator('app-page reactome-species-stats');

test.describe('the statistics page', () => {
  test("draws the release's species, in its tree's order, with their numbers", async ({ page }) => {
    await page.goto('/about/statistics');
    const rows = stats(page).locator('.species-table tbody tr');
    await expect(rows).toHaveCount(15, { timeout: LOAD });
    expect(RECORDED).toHaveLength(15);

    // Every number of every species, in the file's order (the tree's: the R
    // script sorted the file by it, and the page sorts by the same tree).
    for (const [index, [species, ...numbers]] of RECORDED.entries()) {
      await expect(rows.nth(index).locator('th, td')).toHaveText([
        species ?? '',
        ...numbers.map((n) => counts.format(Number(n))),
      ]);
    }
    await expect(rows.first().locator('th i')).toHaveText('Mus musculus');

    // The chart: a row a species, the tree drawn over them, and a bar per count.
    const chart = stats(page).getByRole('img', {
      name: /proteins, complexes, reactions and pathways/i,
    });
    await expect(chart).toBeVisible();
    await expect(chart).toHaveAccessibleName(/evolutionary tree.*table that follows/);
    await expect(chart.locator('.row')).toHaveCount(15);
    await expect(chart.locator('.row .bar')).toHaveCount(60);
    expect(await chart.locator('svg.tree line').count()).toBeGreaterThan(15);
    await expect(chart.locator('.row').nth(2)).toContainText('11,496');

    // The frames are gone.
    await expect(page.locator('app-page iframe')).toHaveCount(0);
  });

  test.describe('on a phone', () => {
    test.use(phone());

    test('fits the screen: the chart scrolls in its own box, which the keyboard can reach', async ({
      page,
    }) => {
      await page.goto('/about/statistics');
      const box = stats(page).locator('.chart-scroll');
      await expect(stats(page).locator('.species-table tbody tr')).toHaveCount(15, {
        timeout: LOAD,
      });
      await expectNoOverflow(page);
      const sideways = await box.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(sideways, 'the panels scroll in their box').toBeGreaterThan(0);
      await expect(box).toHaveAttribute('tabindex', '0');
      // Shortened names on a phone ("M. musculus"), the full ones in the table.
      const name = box.locator('.row .name').first();
      await expect(name.locator('.short')).toHaveText('M. musculus');
      await expect(name.locator('.short')).toBeVisible();
      await expect(name.locator('.full')).toBeHidden();
    });
  });

  // A release before 98 published no tree: the bundled copy stands in.
  test("uses the site's copy of the tree when the release has none", async ({ page }) => {
    // The release's file only: the site's own copy is under /assets/stats/.
    await page.route(/download\.reactome\.org\/\d+\/stats\/species_tree\.nwk$/, (route) =>
      route.fulfill({ status: 403, contentType: 'application/xml', body: '<Error/>' })
    );
    await page.goto('/about/statistics');
    await expect(stats(page).locator('.species-table tbody tr')).toHaveCount(15, {
      timeout: LOAD,
    });
    expect(await stats(page).locator('svg.tree line').count()).toBeGreaterThan(15);
  });

  test("shows a species the tree does not name in the file's order, without the tree", async ({
    page,
  }) => {
    await page.route('**/stats/ordered_release_stats.tsv', (route) =>
      route.fulfill({
        contentType: 'text/tab-separated-values',
        body: TSV.replace('Gallus gallus', 'Felis catus'),
      })
    );
    await page.goto('/about/statistics');
    const rows = stats(page).locator('.species-table tbody th');
    await expect(rows).toHaveCount(15, { timeout: LOAD });
    await expect(rows).toHaveText(
      RECORDED.map(([species]) => (species === 'Gallus gallus' ? 'Felis catus' : (species ?? '')))
    );
    await expect(stats(page).locator('svg.tree')).toHaveCount(0);
    await expect(stats(page).locator('.row .bar')).toHaveCount(60);
    await expect(stats(page).getByRole('alert')).toHaveCount(0);
  });

  test('says so when the statistics cannot be had, and asks again', async ({ page }) => {
    let fail = true;
    await page.route('**/stats/ordered_release_stats.tsv', (route) =>
      fail ? route.fulfill({ status: 503, body: 'down' }) : route.fallback()
    );
    await page.goto('/about/statistics');
    const alert = stats(page).getByRole('alert');
    await expect(alert).toContainText("The release statistics aren't available just now", {
      timeout: LOAD,
    });
    fail = false;
    await alert.getByRole('button', { name: 'Try again' }).click();
    await expect(stats(page).locator('.species-table tbody tr')).toHaveCount(15, {
      timeout: LOAD,
    });
  });
});

test.describe('the inferred-events page', () => {
  test('draws each species’ reactions as a percentage of human reactions', async ({ page }) => {
    await page.goto('/documentation/inferred-events');
    const chart = stats(page).getByRole('img', { name: /percentage of human reactions/i });
    await expect(chart).toBeVisible({ timeout: LOAD });
    await expect(chart.locator('.row')).toHaveCount(15);
    // 100 × reactions ÷ the most (human's 16,503), as the R chart's pct_rxns.
    const human = Number(RECORDED.find(([species]) => species === 'Homo sapiens')?.[4]);
    const mouse = Number(RECORDED.find(([species]) => species === 'Mus musculus')?.[4]);
    const rows = stats(page).locator('.species-table tbody tr');
    await expect(rows.filter({ hasText: 'Homo sapiens' })).toContainText('100.0%');
    await expect(rows.filter({ hasText: 'Mus musculus' })).toContainText(
      `${((100 * mouse) / human).toFixed(1)}%`
    );
    await expect(page.locator('app-page img[src*="reaction_release_stats"]')).toHaveCount(0);
  });
});
