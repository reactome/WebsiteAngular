import { type Locator, type Page } from '@playwright/test';
import { test, expect } from './support/backend';

/**
 * Every error and empty state of research R6 (specs/038-site-quality), each
 * opened with its failure simulated here, read against the words of
 * contracts/messages.md.
 *
 * The same outage read "Entity not found" on a detail page, an endless spinner
 * in the Pathway Browser and "Please report to us" on the search page. A state
 * whose words are already right is an ordinary test. One whose words change is
 * marked `test.fail` until the task that changes them lands, and that task
 * removes the mark: a mark left on a state that has been fixed fails the run,
 * so none outlives its task.
 *
 * A marked test waits for the failure to reach the page (LOAD), then gives the
 * message STATE to appear: long enough for a page that answers at once, short
 * enough that today's pages fail in seconds rather than minutes.
 */

const LOAD = 90_000;
const STATE = 10_000;
// The contract's "still working" comes at 10 s.
const STILL = 15_000;

// Cell Cycle Checkpoints: a pathway with a diagram, used throughout the suite.
const PATHWAY = 'R-HSA-69620';
// Not an object: the content service answers 404.
const MISSING = 'R-HSA-0000001';
// An illustrated pathway (EHLD).
const ILLUSTRATED = 'R-HSA-1640170';
// Apoptosis, whose genes have expression data.
const EXPRESSED = 'R-HSA-109606';
// A contributor (placeholder person in the recordings), an interactor and an icon.
const PERSON = '141896';
const INTERACTOR = 'P38398';
const UNKNOWN_INTERACTOR = 'ZZZ999';
const ICON = 'R-ICO-012449';
const MISSING_ICON = 'R-ICO-000000';
// An analysis result in which none of the identifiers submitted was found
// (two made-up ones), and one with results, both read only.
const NOTHING_FOUND = 'MjAyNjEyMTMwNDA0MDlfOA==';
const TOKEN = 'MjAyNjExMDIxNDQwMTVfOQ==';
const NO_MATCH = 'xyzzy_no_match_99999';

type Failure = number | 'no answer' | 'held';

const CONTENT = /\/ContentService\//;
const ANALYSIS = /\/AnalysisService\//;
const SHEETS = /^https:\/\/docs\.google\.com\//;
// The site's own files: the lists of news and spotlights, the FAQ's index, an
// article; and the release statistics, from the download site.
const NEWS = /\/content\/about\/news\/index\.json/;
const SPOTLIGHTS = /\/content\/content\/reactome-research-spotlight\/index\.json/;
const FAQ = /\/content\/documentation\/faq\/index\.json/;
const ARTICLE = '/about/news/98-version-63-released';
const ARTICLE_FILE = /\/content\/about\/news\/98-version-63-released\.json/;
const STATS = /\/stats\/summary_stats\.json/;
const VERSION = /\/data\/database\/version/;
const enhanced = (id: string) => new RegExp(`/data/query/enhanced/v2/${id}(\\?|$)`);

/**
 * Answers every request matching `url` with `failure`: a status, no answer at
 * all, or none ever (held, as a slow service holds it). Resolves once the
 * first such request has reached the page.
 */
async function fail(page: Page, url: RegExp, failure: Failure): Promise<() => Promise<void>> {
  let reached: () => void = () => {};
  const first = new Promise<void>((resolve) => (reached = resolve));
  await page.route(url, async (route) => {
    if (failure === 'held') {
      reached();
      return;
    }
    if (failure === 'no answer') await route.abort('connectionrefused');
    else
      await route.fulfill({
        status: failure,
        contentType: 'application/json',
        body: JSON.stringify({ code: failure, reason: '', messages: [] }),
      });
    reached();
  });
  return async () => {
    await Promise.race([
      first,
      new Promise<void>((_, reject) =>
        setTimeout(() => reject(new Error(`nothing asked for ${url}`)), LOAD)
      ),
    ]);
  };
}

/** The `unavailable` message: announced, offering to try again in place. */
async function expectUnavailable(scope: Locator) {
  const message = scope
    .getByRole('alert')
    .filter({ hasText: /(isn't|aren't) available just now/ })
    .first();
  await expect(message).toBeVisible({ timeout: STATE });
  await expect(message).toContainText('The service that provides it is not answering.');
  await expect(message.getByRole('button', { name: 'Try again' })).toBeVisible();
  return message;
}

/** The `slow` message. */
async function expectSlow(scope: Locator) {
  const message = scope
    .getByRole('alert')
    .filter({ hasText: /(is|are) taking too long/ })
    .first();
  await expect(message).toBeVisible({ timeout: STATE });
  await expect(message.getByRole('button', { name: 'Try again' })).toBeVisible();
}

/** "Still working…", announced as a status while the page waits. */
async function expectStillWorking(scope: Locator) {
  const message = scope.getByRole('status').filter({ hasText: 'Still working…' }).first();
  await expect(message).toBeVisible({ timeout: STILL });
  await expect(message).toContainText('taking longer than usual');
}

/** A not-found that names the kind and the id, and offers to search for the id. */
async function expectNoSuch(scope: Locator, kind: RegExp, id: string) {
  const message = scope.getByRole('status').filter({ hasText: `Reactome has no` }).first();
  await expect(message.getByRole('heading')).toHaveText(
    new RegExp(`^Reactome has no ${kind.source} ${id}$`),
    { timeout: STATE }
  );
  await expect(message.getByRole('link', { name: `Search for ${id}` })).toBeVisible();
}

const main = (page: Page) => page.locator('body');

test.describe('The not-found page', () => {
  test('says an address is not a page, with the way on and the previous site’s copy', async ({
    page,
  }) => {
    await page.goto('/no-such-page');
    await expect(page.getByRole('heading', { name: "We can't find that page" })).toBeVisible({
      timeout: LOAD,
    });
    await expect(page.getByText("There's nothing at /no-such-page on this site.")).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Open /no-such-page on reactome.org' })
    ).toBeVisible();
    for (const name of ['Home', 'Table of contents', 'Pathway Browser'])
      await expect(page.locator('.not-found').getByRole('link', { name })).toBeVisible();
  });

  test('offers a search filled from the path, and invents no page name', async ({ page }) => {
    await page.goto('/no-such-page');
    const notFound = page.locator('.not-found');
    await expect(notFound).toBeVisible({ timeout: LOAD });
    await expect(notFound.getByRole('searchbox')).toHaveValue('no such page', { timeout: STATE });
    await expect(page.locator('app-breadcrumb')).not.toContainText('No Such Page');
  });

  test('is what the /404 route shows', async ({ page }) => {
    await page.goto('/404');
    await expect(page.locator('app-page-not-found, app-page').first()).toBeAttached({
      timeout: LOAD,
    });
    await expect(page.getByRole('heading', { name: "We can't find that page" })).toBeVisible({
      timeout: STATE,
    });
  });
});

test.describe('A detail page', () => {
  test.describe.configure({ timeout: 3 * 60_000 });

  test('names the kind and the id of an object that does not exist', async ({ page }) => {
    const answered = page.waitForResponse(enhanced(MISSING), { timeout: LOAD });
    await page.goto(`/content/detail/${MISSING}`);
    await answered;
    await expectNoSuch(main(page), /\w+/, MISSING);
  });

  for (const [failure, expected] of [
    [503, 'unavailable'],
    [504, 'slow'],
    ['no answer', 'unavailable'],
  ] as const) {
    test(`says the content service is ${expected} when it answers ${failure}, not "not found"`, async ({
      page,
    }) => {
      const reached = await fail(page, enhanced(PATHWAY), failure);
      await page.goto(`/content/detail/${PATHWAY}`);
      await reached();
      if (expected === 'slow') await expectSlow(main(page));
      else await expectUnavailable(main(page));
      await expect(main(page)).not.toContainText(/not found/i);
    });
  }

  test('says it is still working when the content service is slow', async ({ page }) => {
    test.fail(true, 'T029 removes this mark');
    const reached = await fail(page, enhanced(PATHWAY), 'held');
    await page.goto(`/content/detail/${PATHWAY}`);
    await reached();
    await expectStillWorking(main(page));
  });

  test('names a contributor that does not exist', async ({ page }) => {
    const reached = await fail(page, new RegExp(`/data/person/${PERSON}(\\?|$)`), 404);
    await page.goto(`/content/detail/person/${PERSON}`);
    await reached();
    await expectNoSuch(main(page), /person/, PERSON);
  });

  test('says the service is unavailable when a contributor cannot be loaded', async ({ page }) => {
    const reached = await fail(page, new RegExp(`/data/person/${PERSON}(\\?|$)`), 503);
    await page.goto(`/content/detail/person/${PERSON}`);
    await reached();
    await expectUnavailable(main(page));
  });

  test('names an interactor that does not exist', async ({ page }) => {
    const answered = page.waitForResponse(new RegExp(`/molecule/${UNKNOWN_INTERACTOR}/`), {
      timeout: LOAD,
    });
    await page.goto(`/content/detail/interactor/${UNKNOWN_INTERACTOR}`);
    await answered;
    await expectNoSuch(main(page), /interactor/, UNKNOWN_INTERACTOR);
  });

  test('says the service is unavailable when an interactor cannot be loaded', async ({ page }) => {
    // UniProt, asked only for synonyms, never answers: not the failure here.
    await page.route(/rest\.uniprot\.org/, () => {});
    const reached = await fail(page, new RegExp(`/molecule/${INTERACTOR}/`), 503);
    await page.goto(`/content/detail/interactor/${INTERACTOR}`);
    await reached();
    await expectUnavailable(main(page));
  });

  test('names an icon that does not exist', async ({ page }) => {
    const answered = page.waitForResponse(new RegExp(`/search/icon/${MISSING_ICON}(\\?|$)`), {
      timeout: LOAD,
    });
    await page.goto(`/content/detail/icon/${MISSING_ICON}`);
    await answered;
    await expectNoSuch(main(page), /icon/, MISSING_ICON);
  });

  test('says the service is unavailable when an icon cannot be loaded, not "not found"', async ({
    page,
  }) => {
    const reached = await fail(page, new RegExp(`/search/icon/${ICON}(\\?|$)`), 503);
    await page.goto(`/content/detail/icon/${ICON}`);
    await reached();
    await expectUnavailable(main(page));
    await expect(main(page)).not.toContainText(/not found/i);
  });

  test('asks again in place when Try again is pressed', async ({ page }) => {
    // The first request fails; the second, the one Try again makes, is answered.
    let failed = false;
    await page.route(new RegExp(`/search/icon/${ICON}(\\?|$)`), async (route) => {
      if (failed) return route.fallback();
      failed = true;
      await route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
    });
    await page.goto(`/content/detail/icon/${ICON}`);
    const message = await expectUnavailable(main(page));
    // A reload would lose this.
    await page.evaluate(() => Object.assign(window, { stayed: true }));
    await message.getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('.icon-summary h1')).toBeVisible({ timeout: LOAD });
    await expect(main(page).getByRole('alert')).toHaveCount(0);
    expect(await page.evaluate(() => 'stayed' in window)).toBe(true);
  });
});

test.describe('The Pathway Browser', () => {
  test.describe.configure({ timeout: 3 * 60_000 });
  const view = (page: Page) => page.locator('#view');

  test('names a pathway that does not exist, and offers to search for it', async ({ page }) => {
    await page.goto(`/PathwayBrowser/${MISSING}`);
    // Today's words, which name the id: the page has its answer.
    await expect(view(page).locator('.no-diagram')).toBeVisible({ timeout: LOAD });
    await expectNoSuch(view(page), /pathway/, MISSING);
  });

  test('says the content service is unavailable, never an endless spinner', async ({ page }) => {
    const reached = await fail(page, CONTENT, 503);
    await page.goto(`/PathwayBrowser/${PATHWAY}`);
    await reached();
    await expectUnavailable(view(page));
  });

  test('says it is still working when the content service is slow', async ({ page }) => {
    test.fail(true, 'T029 removes this mark');
    const reached = await fail(page, enhanced(PATHWAY), 'held');
    await page.goto(`/PathwayBrowser/${PATHWAY}`);
    await reached();
    await expectStillWorking(view(page));
  });

  for (const failure of [503, 'no answer'] as const) {
    test(`keeps saying the analysis result is unavailable when the service answers ${failure}`, async ({
      page,
    }) => {
      const reached = await fail(page, ANALYSIS, failure);
      await page.goto(`/PathwayBrowser/${PATHWAY}?analysis=${encodeURIComponent(TOKEN)}`);
      await reached();
      const message = await expectUnavailable(page.locator('body'));
      // Not a notice that passes: it stays until the reader acts on it.
      await page.waitForTimeout(8_000);
      await expect(message).toBeVisible();
    });
  }

  test('says none of the identifiers were recognised, and which kinds it accepts', async ({
    page,
  }) => {
    const answered = page.waitForResponse(/\/AnalysisService\/token\//, { timeout: LOAD });
    await page.goto(`/PathwayBrowser/?analysis=${encodeURIComponent(NOTHING_FOUND)}`);
    await answered;
    const message = page
      .getByRole('status')
      .filter({ hasText: 'None of your identifiers were recognised' })
      .first();
    await expect(message).toBeVisible({ timeout: STATE });
    await expect(message).toContainText('Reactome accepts UniProt, Ensembl, NCBI Gene, ChEBI');
  });

  /** Submits the gene-name example from the analysis form, its submission answered `failure`. */
  async function submitAnswered(page: Page, failure: number) {
    const reached = await fail(page, /\/AnalysisService\/identifiers\//, failure);
    await page.goto('/PathwayBrowser?analysisTab=qualitative');
    await page.getByRole('button', { name: 'Gene Name' }).click({ timeout: LOAD });
    for (const wait of [2000, 0]) {
      await page.getByRole('button', { name: /^Next$/ }).click();
      if (wait) await page.waitForTimeout(wait);
    }
    await reached();
    return page.locator('.analysis-error [role="alert"]');
  }

  test('keeps the specific reason the analysis service refused the data', async ({ page }) => {
    const error = await submitAnswered(page, 400);
    await expect(error).toContainText(
      'The analysis service could not read the submitted data. Check that the table has at least one column of identifiers.',
      { timeout: LOAD }
    );
  });

  test('says the analysis service is unavailable when it answers 502, with no status number', async ({
    page,
  }) => {
    await submitAnswered(page, 502);
    const message = await expectUnavailable(page.locator('body'));
    await expect(message).not.toContainText('502');
  });

  test('says the analysis could not read data it refused as too large (413)', async ({ page }) => {
    await submitAnswered(page, 413);
    await expect(
      page.getByRole('alert').getByRole('heading', { name: "The analysis couldn't read your data" })
    ).toBeVisible({ timeout: STATE });
  });

  test('says in the shared words when a diagram could not be loaded', async ({ page }) => {
    const reached = await fail(page, new RegExp(`/diagram/${PATHWAY}\\.json(\\?|$)`), 'no answer');
    await page.goto(`/PathwayBrowser/${PATHWAY}`);
    await reached();
    await expect(page.locator('cr-diagram [role="alert"]')).toHaveText(
      /couldn't be loaded, so this is incomplete\. Try again later\.$/,
      { timeout: STATE }
    );
  });

  test('says in the shared words when an illustration could not be loaded', async ({ page }) => {
    const reached = await fail(page, /\/data\/database\/version(\?|$)/, 'no answer');
    await page.goto(`/PathwayBrowser/${ILLUSTRATED}`);
    await reached();
    await expect(page.locator('cr-ehld [role="alert"]')).toHaveText(
      /couldn't be loaded, so this is incomplete\. Try again later\.$/,
      { timeout: STATE }
    );
  });

  test('says expression data could not be loaded, not that there is none', async ({ page }) => {
    await fail(page, new RegExp(`/ContentService/expression/${EXPRESSED}(\\?|$)`), 503);
    await page.goto(`/PathwayBrowser/${EXPRESSED}?tab=expression`);
    await expect(page.locator('cr-expression-tab')).toContainText(
      'Expression data could not be loaded, so there is no heatmap to show.',
      { timeout: LOAD }
    );
  });
});

test.describe('Search', () => {
  test.describe.configure({ timeout: 3 * 60_000 });
  const search = /\/ContentService\/search\//;

  test('says nothing matched, suggests what to try, and keeps the report form', async ({
    page,
  }) => {
    await page.goto(`/content/query?q=${NO_MATCH}`);
    await expect(page.locator('div.no-results')).toBeVisible({ timeout: LOAD });
    const message = page.getByRole('status').filter({ hasText: `No results for "${NO_MATCH}"` });
    await expect(message).toBeVisible({ timeout: STATE });
    await expect(message).toContainText('Check the spelling, try fewer or more general words');
    await expect(page.locator('div.no-results form')).toBeVisible();
  });

  for (const failure of [503, 502, 'no answer'] as const) {
    test(`says the search service is unavailable when it answers ${failure}, and asks for no report`, async ({
      page,
    }) => {
      const reached = await fail(page, search, failure);
      await page.goto('/content/query?q=apoptosis');
      await reached();
      await expectUnavailable(main(page));
      // A report of an outage helps nobody: the form is for what Reactome lacks.
      await expect(page.locator('div.no-results form')).toHaveCount(0);
      await expect(page.getByText('Results below are ready now.')).toHaveCount(0);
    });
  }

  test('says the search service is slow when it answers 504', async ({ page }) => {
    const reached = await fail(page, search, 504);
    await page.goto('/content/query?q=apoptosis');
    await reached();
    await expectSlow(main(page));
  });

  test('says it is still working when the search service is slow', async ({ page }) => {
    test.fail(true, 'T029 removes this mark');
    const reached = await fail(page, search, 'held');
    await page.goto('/content/query?q=apoptosis');
    await reached();
    await expectStillWorking(main(page));
  });
});

test.describe('The home page', () => {
  test('shows as usual when the content service is down', async ({ page }) => {
    await fail(page, CONTENT, 503);
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'Find Reactions, Proteins, and Pathways' })
    ).toBeVisible({ timeout: LOAD });
    await expect(page.locator('app-search-bar')).toBeVisible();
    await expect(page.getByText(/not found/i)).toHaveCount(0);
  });

  // Each panel says so in a line of its own, with no heading to rival the
  // panel's: a part of the home page, not the page.
  for (const [name, url, panel, part] of [
    ['the latest news', NEWS, 'app-home-latest-news', 'The latest news'],
    ['the research spotlight', SPOTLIGHTS, 'app-home-spotlight', 'The research spotlight'],
    ['the release statistics', STATS, 'app-home-stats', 'The release statistics'],
  ] as const) {
    test(`says in its panel that ${name} could not be loaded, and the rest still works`, async ({
      page,
    }) => {
      const reached = await fail(page, url, 503);
      await page.goto('/');
      await reached();
      const message = page.locator(panel).getByRole('alert');
      await expect(message).toContainText(`${part} couldn't be loaded`, { timeout: STATE });
      await expect(message.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expect(message.getByRole('heading')).toHaveCount(0);
      await expect(main(page)).not.toContainText('Please try again later.');
      // The only alert on the page, which is otherwise as usual.
      await expect(main(page).getByRole('alert')).toHaveCount(1);
      await expect(
        page.getByRole('heading', { name: 'Find Reactions, Proteins, and Pathways' })
      ).toBeVisible();
    });
  }

  test('asks for the release and its statistics again in place when Try again is pressed', async ({
    page,
  }) => {
    // The release fails, then answers 98; both answered here, as is the
    // statistics file it names, so the test depends on no recording of them.
    let failing = true;
    await page.route(VERSION, (route) =>
      failing
        ? route.fulfill({ status: 503, body: '' })
        : route.fulfill({ contentType: 'application/json', body: '98' })
    );
    await page.route(STATS, (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify([{ name: 'pathway', value: '2883' }]),
      })
    );
    await page.goto('/');
    const stats = page.locator('app-home-stats');
    const message = stats.getByRole('alert');
    await expect(message).toContainText("The release statistics couldn't be loaded", {
      timeout: LOAD,
    });
    failing = false;
    await page.evaluate(() => Object.assign(window, { stayed: true }));
    await message.getByRole('button', { name: 'Try again' }).click();
    await expect(stats.locator('.stat-count').first()).toHaveText('2,883', { timeout: STATE });
    await expect(stats.locator('.stat-header')).toContainText('Release 98');
    await expect(stats.getByRole('alert')).toHaveCount(0);
    expect(await page.evaluate(() => 'stayed' in window)).toBe(true);
  });
});

test.describe('A list page', () => {
  test.describe.configure({ timeout: 3 * 60_000 });

  // Each reads the content service, a published sheet, or both: both fail.
  for (const [name, path] of [
    ['the release calendar', '/about/release-calendar'],
    ['the editorial calendar', '/about/editorial-calendar'],
    ['the table of contents', '/content/toc'],
    ['the DOIs', '/content/doi'],
    ['the contributors', '/community/contributors'],
    ['the icon library', '/community/icon-lib'],
    ['the resources', '/community/resources'],
    ['the collaborations', '/community/collaboration'],
    ['the data schema', '/content/schema'],
  ] as const) {
    test(`says ${name} is unavailable, with Try again`, async ({ page }) => {
      const content = await fail(page, CONTENT, 503);
      const sheets = await fail(page, SHEETS, 503);
      await page.goto(path);
      await Promise.any([content(), sheets()]);
      await expectUnavailable(main(page));
      await expect(main(page)).not.toContainText('Please try again later');
    });
  }

  test('asks the sheet again in place when Try again is pressed', async ({ page }) => {
    // The content service stays down (the calendar does without its release
    // announcements); the sheet fails once, then answers. Answered here rather
    // than by Google, so the test is the same every run.
    await fail(page, CONTENT, 503);
    let failed = false;
    await page.route(SHEETS, async (route) => {
      if (failed) {
        await route.fulfill({
          contentType: 'text/csv',
          body: 'Version,Date\n97,9/2026\n98,12/2026\n',
        });
        return;
      }
      failed = true;
      await route.fulfill({ status: 503, body: '' });
    });
    await page.goto('/about/release-calendar');
    const message = await expectUnavailable(main(page));
    await expect(message.getByRole('heading')).toHaveText(
      "The release calendar isn't available just now"
    );
    // A reload would lose this.
    await page.evaluate(() => Object.assign(window, { stayed: true }));
    await message.getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('.release-card')).toHaveCount(2, { timeout: STATE });
    await expect(main(page).getByRole('alert')).toHaveCount(0);
    expect(await page.evaluate(() => 'stayed' in window)).toBe(true);
  });
});

test.describe('News, the FAQ and an article', () => {
  test.describe.configure({ timeout: 3 * 60_000 });

  for (const [name, path, url, heading] of [
    ['the news', '/about/news', NEWS, "The news isn't available just now"],
    [
      'the research spotlights',
      '/content/reactome-research-spotlight',
      SPOTLIGHTS,
      "The research spotlights aren't available just now",
    ],
    ['the FAQ', '/documentation/faq', FAQ, "The FAQ isn't available just now"],
    ['an article', ARTICLE, ARTICLE_FILE, "This article isn't available just now"],
  ] as const) {
    test(`says when ${name} cannot be loaded, with Try again`, async ({ page }) => {
      const reached = await fail(page, url, 503);
      await page.goto(path);
      await reached();
      const message = await expectUnavailable(main(page));
      await expect(message.getByRole('heading')).toHaveText(heading);
      await expect(main(page)).not.toContainText('Please try again later');
    });
  }

  test('says an article is taking too long when its file answers 504', async ({ page }) => {
    const reached = await fail(page, ARTICLE_FILE, 504);
    await page.goto(ARTICLE);
    await reached();
    await expectSlow(main(page));
  });

  test('says the FAQ went wrong, not that it does not exist, when its index is missing', async ({
    page,
  }) => {
    // The index always ships with the site: missing, the content did not.
    const reached = await fail(page, FAQ, 404);
    await page.goto('/documentation/faq');
    await reached();
    await expect(main(page).getByRole('alert').getByRole('heading')).toHaveText(
      'Something went wrong loading the FAQ',
      { timeout: STATE }
    );
  });

  test('asks for the news again in place when Try again is pressed', async ({ page }) => {
    let failed = false;
    await page.route(NEWS, async (route) => {
      if (failed) {
        await route.fallback();
        return;
      }
      failed = true;
      await route.fulfill({ status: 503, body: '' });
    });
    await page.goto('/about/news');
    const message = await expectUnavailable(main(page));
    // A reload would lose this.
    await page.evaluate(() => Object.assign(window, { stayed: true }));
    await message.getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('.news-card').first()).toBeVisible({ timeout: STATE });
    await expect(main(page).getByRole('alert')).toHaveCount(0);
    expect(await page.evaluate(() => 'stayed' in window)).toBe(true);
  });
});
