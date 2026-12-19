import { test, expect, servedRelease } from '../support/release-guard';
import type { APIRequestContext, Page } from '@playwright/test';
import { shownReleaseDate } from '../../projects/website-angular/src/utils/release-date';

// Pages that have to say what release the site is serving. These are the rows a
// curator checks by eye every release, and the answer comes from three different
// places: the database (the homepage), the release's statistics files
// (statistics, inferred events) and the news items someone writes.
//
// Both were stale when these were written. The statistics page embedded a
// release number typed into the markdown, which the renderer now substitutes;
// the news announcement for the current release had not been imported, and
// `npm run import:news` brings it over verbatim from the current site.

/**
 * The release's date as the site's pages write it: the day the release went live
 * on this deployment where the page says it for the release served, else the
 * database's own date (utils/release-date.ts, specs/035 T084); the day itself,
 * wherever the reader is. Read from the page once it is open.
 *
 * Whether the page must carry the day is not judged here: this suite runs against
 * the release server too, which no switch moves, and is not told which server it
 * is. The smoke test (tools/release-check/smoke.ts, `--target`) is: after every
 * switch it requires the day, for the release served, on dev, and only warns
 * without it on production, where a failure would roll the release back.
 */
async function writtenReleaseDate(
  request: APIRequestContext,
  page: Page,
  release: string
): Promise<string> {
  const info = (await (await request.get('/ContentService/data/database/info')).json()) as {
    releaseDate?: string;
  };
  const live = await page.evaluate(
    () => (window as Window & { __RELEASE_LIVE?: unknown }).__RELEASE_LIVE
  );
  const date = shownReleaseDate(info.releaseDate, release, live);
  expect(date, "the release's date").toBeDefined();
  return (
    date?.toLocaleDateString('en-us', { year: 'numeric', month: 'long', day: 'numeric' }) ?? ''
  );
}

test.describe('Release currency', () => {
  test.describe.configure({ timeout: 4 * 60 * 1000 });

  test('the homepage names the release the database serves', async ({ page, request }) => {
    const release = await servedRelease(request);
    await page.goto('/');

    // Version and date together: the date is the part a reader uses to tell
    // whether they are looking at something current.
    //
    // By the number and a date, not the words around them. This looked for
    // "V98" and "Released on", and when the header was reworded to "Release 98
    // · September 18, 2026" it failed on a homepage that was right. The number
    // stands alone, so 98 is not found inside 980 or 1998.
    const header = page.locator('.stat-header');
    await expect(header).toContainText(new RegExp(`(^|\\D)${release}(\\D|$)`), { timeout: 60_000 });
    // The database's own date, not only something shaped like one.
    await expect(header).toContainText(await writtenReleaseDate(request, page, release));
  });

  test('the Pathway Browser names the release the database serves', async ({ page, request }) => {
    const release = await servedRelease(request);
    await page.goto('/PathwayBrowser/');

    // The label beside the way home: "v98" to the eye, "Reactome release 98"
    // to a screen reader and in its tooltip. The browser asks the database for
    // the number itself, so a release that reached the database but not the
    // browser (a cached or stale answer) shows here.
    const label = page.locator('.version-container .version');
    await expect(label).toHaveAttribute('title', `Reactome release ${release}`, {
      timeout: 60_000,
    });
    await expect(label).toContainText(new RegExp(`v${release}(\\D|$)`));
  });

  // The two listings of the database's pathways name its release and date, as
  // the old site's did (research R2): what a curator compared by eye. The line
  // comes from the database's own information, as the homepage's does, so this
  // checks the pages carry the release the database serves and its date; which
  // pathways the listings mark NEW and UPDATED stays a curator's check
  // (#check-toc-flags, #check-doi-flags).
  for (const [name, path] of [
    ['Table of Contents', '/content/toc'],
    ['DOI listing', '/content/doi'],
  ] as const) {
    test(
      `the ${name} names the release the database serves`,
      { tag: '@middle' },
      async ({ page, request }) => {
        const release = await servedRelease(request);
        await page.goto(path);
        const written = await writtenReleaseDate(request, page, release);

        const line = page.locator('app-release-line');
        await expect(line).toContainText(new RegExp(`Release ${release}(\\D|$)`), {
          timeout: 60_000,
        });
        await expect(line).toContainText(written);
      }
    );
  }

  test('the computationally-inferred-events page shows its figure', async ({ page, request }) => {
    const release = await servedRelease(request);
    const asked = page.waitForRequest(/\/stats\/ordered_release_stats\.tsv$/, { timeout: 60_000 });
    await page.goto('/documentation/inferred-events');

    // By what it shows, not its file name. The page showed the R script's PNG
    // (once a saved copy of release 95's); it now draws the release's own
    // statistics file, so a file missing from the release is the failure mode.
    // The figure is named by its caption; its chart is the image inside it.
    const figure = page.getByRole('figure', { name: /human reactions inferred/i });
    const chart = figure.getByRole('img', { name: /bar chart/i });
    await expect(chart).toBeVisible({ timeout: 60_000 });
    const statsFile = await asked;
    expect(statsFile.url(), "the release's own statistics").toContain(`/${release}/stats/`);
    // A bar a species the file names, human aside: its figures are stated
    // above the chart, not drawn as a row of it.
    const file = (await (await statsFile.response())?.text()) ?? '';
    // The species column by its heading, as the page's parser finds it.
    const [heading = '', ...lines] = file.split(/\r?\n/);
    const column = heading.split('\t').findIndex((name) => name.trim().toUpperCase() === 'SPECIES');
    expect(column, 'the statistics file has a SPECIES column').toBeGreaterThanOrEqual(0);
    const species = lines.map((line) => line.split('\t')[column]?.trim()).filter((name) => name);
    expect(species, 'the statistics file names human').toContain('Homo sapiens');
    await expect(chart.locator('.row'), 'a bar a species but human').toHaveCount(
      species.length - 1
    );
    await expect(chart).not.toContainText('Homo sapiens');
    const human = figure.locator('.reference');
    await expect(human).toContainText('Homo sapiens, the reference');
    await expect(human.locator('dt').first()).toHaveText('All human reactions');
    await expect(human.locator('dd').first()).toHaveText(/^\d{1,3}(,\d{3})*$/);
  });

  test('the news page lists releases and the latest item opens', async ({ page }) => {
    await page.goto('/about/news');

    // Filtered containers rather than getByText: the version and the word
    // "Released" sit in separate elements, so a regex over one element matches
    // nothing.
    const releaseItems = page.locator('a').filter({ hasText: /V\d+/ });
    // The body of a content page arrives by HTTP after navigation settles, so
    // there is nothing to count until the first item is attached.
    await expect(releaseItems.first()).toBeVisible({ timeout: 60_000 });
    expect(await releaseItems.count(), 'release announcements').toBeGreaterThan(2);

    await releaseItems.first().click();
    await expect(page).toHaveURL(/\/about\/news\/.+/, { timeout: 60_000 });
    // The item itself, not an empty shell.
    await expect(page.locator('app-page-layout')).toContainText(/Reactome/, { timeout: 60_000 });
  });

  test(
    'the statistics page names the current release',
    { tag: '@middle' },
    async ({ page, request }) => {
      const release = await servedRelease(request);
      const asked = page.waitForRequest(/\/stats\/ordered_release_stats\.tsv$/, {
        timeout: 60_000,
      });
      await page.goto('/about/statistics');

      // The statistics are the release's own files, drawn on the page: asked
      // for by the release the database serves, and captioned with it.
      const stats = page.locator('reactome-species-stats');
      await expect(stats.locator('.species-table tbody tr')).toHaveCount(15, { timeout: 60_000 });
      expect((await asked).url()).toContain(`/${release}/stats/`);
      await expect(stats.locator('figcaption')).toContainText(
        new RegExp(`Release ${release}(\\D|$)`)
      );
    }
  );

  // The R script's charts were frames that scrolled inside themselves; drawn
  // on the page, the chart is never wider than the page, whatever the screen.
  test('the statistics charts fit the page', async ({ page }) => {
    await page.goto('/about/statistics');
    const stats = page.locator('reactome-species-stats');
    await expect(stats.locator('.species-table tbody tr')).toHaveCount(15, { timeout: 60_000 });
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(sideways, 'the page does not scroll sideways').toBeLessThanOrEqual(0);
  });

  test(
    'the latest news item is for the current release',
    { tag: '@middle' },
    async ({ page, request }) => {
      const release = await servedRelease(request);
      await page.goto('/about/news');

      // Announcements are imported verbatim from the current site by
      // `npm run import:news`; nothing generates their prose. This asserts the
      // import has been run for the release being served.
      const newest = page
        .locator('a')
        .filter({ hasText: /V\d+ Released/ })
        .first();
      await expect(newest).toBeVisible({ timeout: 60_000 });
      await expect(newest).toContainText(`V${release} Released`);
    }
  );
});
