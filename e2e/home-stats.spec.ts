import type { Page } from '@playwright/test';
import { test, expect } from './support/backend';

/**
 * The home page's release counters (pathways, reactions, proteins, ...).
 *
 * They are filled in when the statistics file arrives, after the page has
 * drawn. In this zoneless app a plain field written then was not drawn: the
 * counters showed 0 unless something else on the page happened to redraw it,
 * and in development a reply landing mid-check threw NG0100.
 */
test('the release counters show the numbers once they arrive, however late', async ({ page }) => {
  // Held back until the page has settled, so nothing else redraws it -- and
  // answered here, not fetched: the service gives up after 10 seconds, and a
  // slow fetch on top of the wait failed this for reasons of its own. The
  // file's own shape, from download.reactome.org.
  await page.route('**/stats/summary_stats.json', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify([
        { name: 'pathway', value: '2883' },
        { name: 'rxn', value: '16423' },
        { name: 'netProt', value: '11469' },
        { name: 'chemicals', value: '2188' },
        { name: 'chemDrug', value: '1000' },
        { name: 'protDrug', value: '102' },
        { name: 'litRef', value: '43308' },
      ]),
    });
  });
  await page.goto('/');
  const pathways = page.locator('app-home-stats .stat-count').first();
  await expect(pathways).toBeVisible({ timeout: 60_000 });
  await expect
    .poll(async () => Number((await pathways.textContent())?.replace(/[^0-9]/g, '') || 0), {
      timeout: 30_000,
    })
    .toBe(2883);
});

// A failed statistics file was shown as a release of nothing: "0 Human
// Pathways, 0 Reactions ..." (#321). The counters also read 0 while it loaded.
test('the release counters say so when the numbers cannot be loaded', async ({ page }) => {
  let answer!: () => void;
  const asked = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/stats/summary_stats.json', async (route) => {
    await asked;
    await route.fulfill({ status: 500, contentType: 'text/plain', body: 'stats failed' });
  });
  await page.goto('/');
  const stats = page.locator('app-home-stats');
  await expect(stats.getByText('Human Pathways')).toBeVisible({ timeout: 60_000 });
  // Not yet known is not zero.
  await expect(stats.locator('.stat-item span').first()).toHaveText('–');

  answer();
  await expect(stats.getByRole('alert')).toContainText(
    "The release statistics couldn't be loaded",
    {
      timeout: 30_000,
    }
  );
  await expect(stats).not.toContainText('Human Pathways');
});

// The statistics file is named by release, so a release number that cannot be
// had means no statistics either -- and reading the failed number threw on
// every redraw, which left the message an icon with no words. Whether the words
// made it depended on timing, so the throw itself is what is checked.
async function failTheRelease(page: Page) {
  const thrown: string[] = [];
  // Anything Angular reports ("ERROR <error>"), not just ResourceValueError by
  // name: a production build minifies that class away. And anything uncaught.
  page.on('console', (message) => {
    if (message.type() === 'error' && /^ERROR\b/.test(message.text())) thrown.push(message.text());
  });
  page.on('pageerror', (error) => thrown.push(String(error)));
  await page.route(/\/data\/database\/version/, (route) =>
    route.fulfill({ status: 500, contentType: 'text/plain', body: 'version failed' })
  );
  return thrown;
}

test('the release counters say so when the release cannot be had', async ({ page }) => {
  const thrown = await failTheRelease(page);
  await page.goto('/');
  const stats = page.locator('app-home-stats');
  await expect(stats.getByRole('alert')).toContainText(
    "The release statistics couldn't be loaded",
    {
      timeout: 60_000,
    }
  );
  expect(thrown).toEqual([]);
});

test('the pathway browser header draws without the release', async ({ page }) => {
  const thrown = await failTheRelease(page);
  // No pathway: a diagram cannot be had without the release either (its files
  // are named by it), and that is a separate failure from the header's.
  await page.goto('/PathwayBrowser');
  // The top bar's right end, where the version would be: the header drew.
  await expect(page.getByRole('button', { name: 'Cite us' })).toBeVisible({ timeout: 60_000 });
  // Long enough for redraws after the version has failed.
  await page.waitForTimeout(3000);
  expect(thrown).toEqual([]);
  // No version is shown rather than a "v" with nothing after it.
  await expect(page.locator('.version-container .version')).toHaveCount(0);
});

// The heading's date was a constant in the bundle, so it said V98 was released on
// the day V96 was (1 April 2026). It is the database's own release date now,
// read with the version from the same database.
test("the release's date is the database's own", async ({ page }) => {
  // The database's real answers, recorded: release 98, dated 18 September 2026.
  await page.goto('/');
  await expect(page.locator('app-home-stats .stat-header')).toHaveText(
    /^\s*Release 98\s+·\s+September 18, 2026\s+What's new\s+→\s*$/,
    { timeout: 60_000 }
  );
});

// Without the database's date, no date: never one from anywhere else.
test("without the database's date, the heading states no date", async ({ page }) => {
  await page.route(/\/data\/database\/version$/, (route) =>
    route.fulfill({ contentType: 'application/json', body: '98' })
  );
  await page.route(/\/data\/database\/info$/, (route) =>
    route.fulfill({ status: 500, contentType: 'text/plain', body: 'info failed' })
  );
  await page.goto('/');
  const heading = page.locator('app-home-stats .stat-header');
  await expect(heading).toContainText('Release 98', { timeout: 60_000 });
  await expect(heading).not.toContainText('·');
  await expect(heading).not.toContainText('2026');
});

/** The six numbers, each with the row it is on and its drawn extent (icon to text). */
async function band(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/stats/summary_stats.json', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify([
        { name: 'pathway', value: '2883' },
        { name: 'rxn', value: '16423' },
        { name: 'netProt', value: '11469' },
        { name: 'chemicals', value: '2188' },
        { name: 'chemDrug', value: '1000' },
        { name: 'protDrug', value: '102' },
        { name: 'litRef', value: '43308' },
      ]),
    })
  );
  await page.goto('/');
  const counts = page.locator('app-home-stats .stat-count');
  await expect(counts.last()).toHaveText(/\d/, { timeout: 60_000 });
  return page.locator('app-home-stats .stat-item').evaluateAll((items) =>
    items.map((item) => {
      const label = item.querySelector('.stat-label') as HTMLElement;
      const parts = [...item.children].map((child) => child.getBoundingClientRect());
      return {
        row: Math.round(item.getBoundingClientRect().top),
        left: Math.min(...parts.map((r) => r.left)),
        right: Math.max(...parts.map((r) => r.right)),
        lines: Math.round(
          label.getBoundingClientRect().height / parseFloat(getComputedStyle(label).lineHeight)
        ),
      };
    })
  );
}

/** The white between neighbours on a row, or between columns. */
const gaps = (lefts: number[], rights: number[]) =>
  lefts.slice(1).map((left, i) => left - (rights[i] ?? 0));

// A curator: the numbers sat at the starts of equal columns, so the white
// between them was uneven, from 26 to 101 px at 1280 px, and "Literature
// References" was squeezed onto two lines; at 1024 px it was alone on a
// second row.
for (const width of [1440, 1280]) {
  test(`at ${String(width)} px the numbers are one row, evenly spaced, each on one line`, async ({
    page,
  }) => {
    const items = await band(page, width);
    expect(new Set(items.map((item) => item.row)).size).toBe(1);
    expect(items.map((item) => item.lines)).toEqual([1, 1, 1, 1, 1, 1]);
    const between = gaps(
      items.map((item) => item.left),
      items.map((item) => item.right)
    );
    expect(Math.max(...between) - Math.min(...between)).toBeLessThanOrEqual(2);
  });
}

for (const width of [1024, 820]) {
  test(`at ${String(width)} px the numbers are three by two, the columns evenly spaced`, async ({
    page,
  }) => {
    const items = await band(page, width);
    expect(new Set(items.map((item) => item.row)).size).toBe(2);
    expect(items.map((item) => item.lines)).toEqual([1, 1, 1, 1, 1, 1]);
    // Each column from its leftmost start to its rightmost end.
    const columns = [0, 1, 2].map((c) => [items[c], items[c + 3]]);
    const between = gaps(
      columns.map((pair) => Math.min(...pair.map((item) => item?.left ?? 0))),
      columns.map((pair) => Math.max(...pair.map((item) => item?.right ?? 0)))
    );
    expect(Math.max(...between) - Math.min(...between)).toBeLessThanOrEqual(2);
  });
}
