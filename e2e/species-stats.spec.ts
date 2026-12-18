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
import { expectNoOverflow, PHONES } from './support/phone';

const LOAD = 90_000;
const STATS = path.join(__dirname, 'release-files', '98', 'stats', 'ordered_release_stats.tsv');
const TSV = readFileSync(STATS, 'utf8');

/** The recorded file's rows: the species and its counts, as written. */
const RECORDED = TSV.trim()
  .split('\n')
  .slice(1)
  .map((line) => line.split('\t'));
const counts = new Intl.NumberFormat('en-US');
/**
 * The rows as the page draws them: the tree's order (the file's: the R script
 * sorted it by the same tree), rotated so human, the reference, comes first.
 */
const DRAWN = [
  ...RECORDED.filter(([species]) => species === 'Homo sapiens'),
  ...RECORDED.filter(([species]) => species !== 'Homo sapiens'),
];

/** The inferred-events page's rows: human is stated above the chart, not drawn in it. */
const INFERRED = 14;

const stats = (page: Page) => page.locator('app-page reactome-species-stats');

/** The inferred-events page's summary of human, the reference: each figure's words and number. */
const reference = (page: Page) => stats(page).locator('.reference');

/** Nothing in the component is wider than its box: no sideways scroll inside it. */
async function expectNothingScrolls(page: Page) {
  const boxes = stats(page).locator('.chart-scroll, .table-scroll');
  await expect(boxes).toHaveCount(2);
  for (const box of await boxes.all()) {
    const { scroll, client } = await box.evaluate((el) => ({
      scroll: el.scrollWidth,
      client: el.clientWidth,
    }));
    expect(scroll, 'scrolls sideways inside its box').toBeLessThanOrEqual(client);
  }
}

test.describe('the statistics page', () => {
  test("draws the release's species, in its tree's order, with their numbers", async ({ page }) => {
    await page.goto('/about/statistics');
    const rows = stats(page).locator('.species-table tbody tr');
    await expect(rows).toHaveCount(15, { timeout: LOAD });
    expect(RECORDED).toHaveLength(15);

    // Every number of every species, in the tree's order, human first.
    for (const [index, [species, ...numbers]] of DRAWN.entries()) {
      // As shown: a phone's labels are in the cells too, hidden on a desktop.
      await expect(rows.nth(index).locator('th, td')).toHaveText(
        [species ?? '', ...numbers.map((n) => counts.format(Number(n)))],
        { useInnerText: true }
      );
    }
    await expect(rows.first().locator('th i')).toHaveText('Homo sapiens');
    await expect(rows.nth(1).locator('th i')).toHaveText('Mus musculus');

    // The chart: a row a species, the tree drawn over them, and a bar per count.
    const chart = stats(page).getByRole('img', {
      name: /proteins, complexes, reactions and pathways/i,
    });
    await expect(chart).toBeVisible();
    await expect(chart).toHaveAccessibleName(/evolutionary tree.*table that follows/);
    await expect(chart.locator('.row')).toHaveCount(15);
    await expect(chart.locator('.row .bar')).toHaveCount(60);
    expect(await chart.locator('svg.tree line').count()).toBeGreaterThan(15);
    await expect(chart.locator('.row').first()).toContainText('11,496');

    // The frames are gone.
    await expect(page.locator('app-page iframe')).toHaveCount(0);
  });

  // At 390 px only Proteins showed; Complexes was cut at the edge and the
  // other two, and the table's last columns, sat behind a sideways scroll in
  // the chart's box that a reader might never find.
  for (const { name, use } of PHONES) {
    test.describe(`on ${name}`, () => {
      test.use(use);

      test('shows one count at a time, chosen above the chart, and the table in full', async ({
        page,
      }) => {
        await page.goto('/about/statistics');
        const rows = stats(page).locator('.species-table tbody tr');
        await expect(rows).toHaveCount(15, { timeout: LOAD });
        await expectNoOverflow(page);
        await expectNothingScrolls(page);

        const control = stats(page).getByRole('group', { name: 'Count shown' });
        const proteins = control.getByRole('button', { name: 'Proteins' });
        const reactions = control.getByRole('button', { name: 'Reactions' });
        await expect(proteins).toHaveAttribute('aria-pressed', 'true');
        await expect(reactions).toHaveAttribute('aria-pressed', 'false');
        const human = stats(page).locator('.chart .row').first();
        await expect(human.locator('.short')).toHaveText('H. sapiens');
        await expect(human.locator('.value')).toHaveText(['11,496']);

        // By the keyboard: the focus moves to the button, and Enter presses it.
        await reactions.focus();
        await page.keyboard.press('Enter');
        await expect(reactions).toHaveAttribute('aria-pressed', 'true');
        await expect(proteins).toHaveAttribute('aria-pressed', 'false');
        await expect(human.locator('.value')).toHaveText(['16,503']);
        await expect(human.locator('.value')).toBeVisible();
        await expectNothingScrolls(page);

        // Every value in the table is on the screen without scrolling it.
        const width = page.viewportSize()?.width ?? 0;
        const cells = stats(page).locator('.species-table tbody :is(th, td)');
        await expect(cells).toHaveCount(15 * 6);
        for (const cell of await cells.all()) {
          await expect(cell).toBeVisible();
          const box = await cell.boundingBox();
          expect(box && box.x >= 0 && box.x + box.width <= width, 'on the screen').toBe(true);
        }
        await expect(rows.first()).toContainText('Homo sapiens');
        await expect(rows.first()).toContainText('16,503');
      });

      test('fits the inferred-events chart with nothing scrolling sideways', async ({ page }) => {
        await page.goto('/documentation/inferred-events');
        await expect(stats(page).locator('.species-table tbody tr')).toHaveCount(INFERRED, {
          timeout: LOAD,
        });
        await expect(reference(page)).toBeVisible();
        await expectNoOverflow(page);
        await expectNothingScrolls(page);
      });
    });
  }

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
  // Human was the first row of the chart, the tree and the table, each with
  // figures of its own kind; it is stated above the chart now (18 Dec 2026),
  // and every row shows the same sort of thing.
  test('states human above the chart, and leaves it out of the chart, the tree and the table', async ({
    page,
  }) => {
    await page.goto('/documentation/inferred-events');
    const rows = stats(page).locator('.species-table tbody th');
    await expect(rows).toHaveCount(INFERRED, { timeout: LOAD });
    expect(RECORDED.filter(([species]) => species !== 'Homo sapiens')).toHaveLength(INFERRED);
    await expect(rows).not.toContainText(['Homo sapiens']);
    const chart = stats(page).locator('.chart');
    await expect(chart.locator('.row')).toHaveCount(INFERRED);
    await expect(chart.locator('.row .name .full')).toHaveText(await rows.allInnerTexts());
    await expect(chart).not.toContainText('sapiens');
    // The tree's tips are the rows: no line reaches below the last.
    const bottom = await stats(page)
      .locator('svg.tree line')
      .evaluateAll((lines) => Math.max(...lines.map((line) => Number(line.getAttribute('y2')))));
    expect(bottom).toBe(INFERRED - 1);
    await expect(reference(page)).toContainText('Homo sapiens, the reference');
    await expect(reference(page).locator('dt')).toHaveText(['All human reactions']);
    await expect(reference(page).locator('dd')).toHaveText(['16,503']);
    // The older file has no inferred/curated counts: today's chart, and the
    // inference report is never asked for.
    await expect(stats(page).locator('.explanation')).toHaveCount(0);
  });
  test('draws each species’ reactions as a percentage of human reactions', async ({ page }) => {
    await page.goto('/documentation/inferred-events');
    const chart = stats(page).getByRole('img', {
      name: /percentage of human reactions inferred for each of 14 species other than human/i,
    });
    await expect(chart).toBeVisible({ timeout: LOAD });
    await expect(chart.locator('.row')).toHaveCount(INFERRED);
    // 100 × reactions ÷ the most (human's 16,503, though human is not a row),
    // as the R chart's pct_rxns.
    const human = Number(RECORDED.find(([species]) => species === 'Homo sapiens')?.[4]);
    const mouse = Number(RECORDED.find(([species]) => species === 'Mus musculus')?.[4]);
    const rows = stats(page).locator('.species-table tbody tr');
    await expect(rows.filter({ hasText: 'Homo sapiens' })).toHaveCount(0);
    await expect(rows.filter({ hasText: 'Mus musculus' })).toContainText(
      `${((100 * mouse) / human).toFixed(1)}%`
    );
    await expect(page.locator('app-page img[src*="reaction_release_stats"]')).toHaveCount(0);
  });

  // The sentence above the table named the range by hand, 81.1% to 8.8%, and
  // outlived the release it was true of (#1384): it reads the table's ends now.
  test("names the table's highest and lowest species in its sentence", async ({ page }) => {
    await page.goto('/documentation/inferred-events');
    const rows = stats(page).locator('.species-table tbody tr');
    await expect(rows).toHaveCount(INFERRED, { timeout: LOAD });
    // The table as shown: species and percentage.
    const shown = (await rows.all()).map(async (row) => ({
      species: (await row.locator('th').innerText()).trim(),
      percent: (await row.locator('td').nth(1).innerText()).trim(),
    }));
    const others = await Promise.all(shown);
    const byPercent = [...others].sort((a, b) => parseFloat(b.percent) - parseFloat(a.percent));
    const [highest] = byPercent;
    const lowest = byPercent.at(-1);
    const sentence = page.locator('app-page reactome-species-range');
    await expect(sentence).toHaveText(
      `${highest?.percent} for ${highest?.species} to ${lowest?.percent} for ${lowest?.species}`,
      { timeout: LOAD }
    );
    await expect(sentence.locator('i')).toHaveText([highest?.species ?? '', lowest?.species ?? '']);
    // And the recorded file's ends, so the table is not merely agreeing with itself.
    expect([highest?.species, lowest?.species]).toEqual(['Mus musculus', 'Plasmodium falciparum']);
  });
});

/**
 * The statistics file the statistics generator writes after release 99, with
 * INFERRED_REACTIONS and CURATED_REACTIONS at the end, and the orthoinference
 * step's report. FIXTURE data: the recorded release 98 file with the columns
 * added (the 98 graph's counts for human, mouse, chicken and fly; every other
 * species' reactions all counted as inferred), and a report with the 98
 * example line for mouse only.
 */
const BREAKDOWN: Readonly<Record<string, readonly [number, number]>> = {
  'Homo sapiens': [2477, 13710],
  'Mus musculus': [8939, 0],
  'Gallus gallus': [7201, 153],
  'Drosophila melanogaster': [4809, 224],
};
const SPLIT_TSV = [
  `${TSV.trim().split('\n')[0]}\tINFERRED_REACTIONS\tCURATED_REACTIONS`,
  ...RECORDED.map((cells) => {
    const [inferred, curated] = BREAKDOWN[cells[0] ?? ''] ?? [Number(cells[4]), 0];
    return [...cells, inferred, curated].join('\t');
  }),
].join('\n');
const REPORT = [
  '#Inferred reactions report for v98',
  'hsap to mmus:\t8939 out of 11170 eligible reactions (80.03%)',
  'not a line the page can read',
].join('\n');

async function serveSplit(page: Page, report: boolean) {
  await page.route('**/stats/ordered_release_stats.tsv', (route) =>
    route.fulfill({ contentType: 'text/tab-separated-values', body: SPLIT_TSV })
  );
  await page.route('**/stats/report_ortho_inference.txt', (route) =>
    report
      ? route.fulfill({ contentType: 'text/plain', body: REPORT })
      : route.fulfill({ status: 403, contentType: 'application/xml', body: '<Error/>' })
  );
}

test.describe('the inferred-events page, with inferred and curated counts', () => {
  test('stacks inferred and curated reactions, with the percentage of eligible ones', async ({
    page,
  }) => {
    await serveSplit(page, true);
    await page.goto('/documentation/inferred-events');
    const chart = stats(page).getByRole('img', {
      name: /stacked bar chart: the reactions curated in each of 14 species other than human, followed by those inferred from human/i,
    });
    await expect(chart).toBeVisible({ timeout: LOAD });
    await expect(chart).toHaveAccessibleName(
      /Beside each, the percentage of its eligible human reactions that were inferred/
    );
    await expect(chart.locator('.row .stack')).toHaveCount(INFERRED);
    await expect(chart).not.toContainText('sapiens');
    await expect(stats(page).locator('.legend li')).toHaveText([
      'Curated in this species',
      'Inferred from human',
    ]);
    // Human, above the chart: all its reactions, those eligible for inference,
    // and those inferred, from other species.
    await expect(reference(page).locator('dt')).toHaveText([
      'All human reactions',
      'Eligible for inference',
      'Inferred from other species',
    ]);
    await expect(reference(page).locator('dd')).toHaveText(['16,503', '11,170', '2,477']);

    const table = stats(page).locator('.species-table');
    await expect(table.locator('thead th')).toHaveText([
      'Species',
      'Inferred from human',
      'Curated in this species',
      '% of eligible human reactions inferred',
    ]);
    const rows = table.locator('tbody tr');
    await expect(rows).toHaveCount(INFERRED);
    await expect(rows.filter({ hasText: 'Homo sapiens' })).toHaveCount(0);
    // 8,939 ÷ mouse's own 11,170 eligible; a species the report does not name has none.
    await expect(rows.filter({ hasText: 'Mus musculus' }).locator('td')).toHaveText([
      '8,939',
      '0',
      '80.0%',
    ]);
    await expect(rows.filter({ hasText: 'Gallus gallus' }).locator('td')).toHaveText([
      '7,201',
      '153',
      /–/,
    ]);
    await expect(stats(page).locator('.explanation li')).toHaveCount(3);
    await expect(stats(page).locator('.explanation')).toContainText(
      '11,170 in release 98, from the release'
    );
    await expect(stats(page).locator('.explanation')).toContainText(
      'so it is not a row of the chart or the table: its figures are above the chart'
    );
    // The sentence above counts the same way, over the species the report names.
    await expect(page.locator('app-page reactome-species-range')).toHaveText(
      '80.0% for Mus musculus to 80.0% for Mus musculus'
    );
  });

  test('leaves the percentages out without the inference report', async ({ page }) => {
    await serveSplit(page, false);
    await page.goto('/documentation/inferred-events');
    const table = stats(page).locator('.species-table');
    await expect(table.locator('thead th')).toHaveText(
      ['Species', 'Inferred from human', 'Curated in this species'],
      { timeout: LOAD }
    );
    await expect(reference(page).locator('dd')).toHaveText(['16,503', '2,477']);
    await expect(reference(page)).not.toContainText('eligible');
    await expect(stats(page).locator('.explanation li')).toHaveCount(2);
    await expect(stats(page).locator('.explanation')).not.toContainText('%');
    await expect(stats(page).getByRole('alert')).toHaveCount(0);
  });
});
