import { type Page } from '@playwright/test';
import { test, expect } from './support/backend';
import { bodyOf } from './support/json';

/**
 * A search request that fails is not an answer of "nothing".
 *
 * Each of these used to turn a failure into less: a protein list short of the
 * batches that failed, a page of a group that stayed on the last one while its
 * number moved on, the website's pages missing from the results, and a contact
 * message thanked for although it was never sent.
 */

const LOAD = 60_000;

/** Anything Angular reports ("ERROR <error>"), and anything uncaught. */
function collectThrown(page: Page) {
  const thrown: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && /^ERROR\b/.test(message.text())) thrown.push(message.text());
  });
  page.on('pageerror', (error) => thrown.push(String(error)));
  return thrown;
}

/** Fails the search requests asking for this many rows: 500 is a protein batch, 10 a group's page. */
function failSearchesOf(page: Page, rows: number) {
  return page.route(
    (url) =>
      url.pathname.endsWith('/ContentService/search/query') &&
      url.searchParams.get('rows') === String(rows),
    (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
  );
}

test.describe('Search', () => {
  test.describe.configure({ timeout: 3 * 60_000 });

  test('says so when the protein list could not all be loaded', async ({ page }) => {
    const thrown = collectThrown(page);
    await failSearchesOf(page, 500);
    await page.goto('/content/query?q=TP53');
    const proteins = page
      .locator('.result-group')
      .filter({ has: page.getByRole('heading', { name: /^Protein\b/ }) });
    await expect(proteins.getByRole('alert')).toContainText(
      "Some proteins couldn't be loaded, so this list is incomplete.",
      { timeout: LOAD }
    );
    expect(thrown).toEqual([]);
  });

  test('stays on the page it shows when another page of a group fails', async ({ page }) => {
    const thrown = collectThrown(page);
    await page.goto('/content/query?q=apoptosis');
    const group = page
      .locator('.result-group')
      .filter({ has: page.locator('nav.group-pagination') })
      .filter({ hasNot: page.getByRole('heading', { name: /^Protein\b/ }) })
      .first();
    const pager = group.locator('nav.group-pagination');
    await expect(pager).toBeVisible({ timeout: LOAD });
    const shown = await group.locator('.search-entry').allTextContents();

    await failSearchesOf(page, 10);
    await pager.getByRole('button', { name: '2', exact: true }).click();
    await expect(group.getByRole('alert')).toContainText("Couldn't load that page of results.", {
      timeout: LOAD,
    });
    // The number says what is on screen: still the first page.
    await expect(pager.locator('.page-btn.active')).toHaveText('1');
    expect(await group.locator('.search-entry').allTextContents()).toEqual(shown);
    expect(thrown).toEqual([]);
  });

  test("says so when the website's pages could not be searched", async ({ page }) => {
    const thrown = collectThrown(page);
    await page.route('**/site-search-index.json', (route) =>
      route.fulfill({ status: 500, contentType: 'text/plain', body: 'failed' })
    );
    await page.goto('/content/query?q=apoptosis');
    await expect(page.getByRole('alert')).toContainText(
      "Couldn't search the website's pages, so only Reactome data is shown.",
      { timeout: LOAD }
    );
    // The data results are still there.
    await expect(page.locator('.result-group').first()).toBeVisible();
    expect(thrown).toEqual([]);
  });

  test("says so when the website's pages could not be searched and the data has nothing", async ({
    page,
  }) => {
    await page.route('**/site-search-index.json', (route) =>
      route.fulfill({ status: 500, contentType: 'text/plain', body: 'failed' })
    );
    await page.goto('/content/query?q=xyzzy_no_match_99999');
    // The pages are the half that might have had something.
    await expect(
      page.getByRole('alert').filter({ hasText: "Couldn't search the website's pages" })
    ).toContainText("Couldn't search the website's pages, so only Reactome data is shown.", {
      timeout: LOAD,
    });
  });

  test('says only that the search failed when it all failed', async ({ page }) => {
    await page.route('**/site-search-index.json', (route) =>
      route.fulfill({ status: 500, contentType: 'text/plain', body: 'failed' })
    );
    await failSearchesOf(page, 30);
    await page.goto('/content/query?q=apoptosis');
    // The service's own fault (500): said once, with Try again, and no report form.
    await expect(
      page.getByRole('alert').getByRole('heading', {
        name: 'Something went wrong loading the search results',
      })
    ).toBeVisible({ timeout: LOAD });
    await expect(page.locator('div.no-results form')).toHaveCount(0);
    // Not also that "only Reactome data is shown", when none is.
    await expect(page.getByText("Couldn't search the website's pages")).toHaveCount(0);
  });

  test("pages through the website's pages without asking the search service", async ({ page }) => {
    const thrown = collectThrown(page);
    await page.goto('/content/query?q=pathway');
    const group = page
      .locator('.result-group')
      .filter({ has: page.getByRole('heading', { name: /^Pages\b/ }) });
    const pager = group.locator('nav.group-pagination');
    await expect(pager).toBeVisible({ timeout: LOAD });
    const first = await group.locator('.search-entry').allTextContents();
    // What the title promises, asked for directly: paging the Pages group
    // sends nothing to the search service.
    const asked: string[] = [];
    page.on('request', (request) => {
      if (/\/ContentService\/search\//.test(request.url())) asked.push(request.url());
    });
    await pager.getByRole('button', { name: '2', exact: true }).click();
    await expect(pager.locator('.page-btn.active')).toHaveText('2');
    await page.waitForTimeout(500);
    expect(asked).toEqual([]);
    await expect(group.getByRole('alert')).toHaveCount(0);
    const second = await group.locator('.search-entry').allTextContents();
    expect(second.length).toBeGreaterThan(0);
    expect(second).not.toEqual(first);
    // Pages, every one: not whatever the search service had for "Pages".
    await expect(group.locator('.search-entry .page-icon')).toHaveCount(second.length);
    expect(thrown).toEqual([]);
  });
});

test('search results ask only for icons that exist', async ({ page }) => {
  const thrown = collectThrown(page);
  const missing: string[] = [];
  page.on('response', (response) => {
    // A missing asset comes back as the site's own page, not an image.
    if (
      /\/assets\/icons\/.+\.svg$/.test(response.url()) &&
      (!response.ok() || !/svg/.test(response.headers()['content-type'] ?? ''))
    )
      missing.push(response.url());
  });
  const asked: string[] = [];
  page.on('request', (request) => asked.push(request.url()));
  // Its results include Reactome's icon library, a type of its own.
  await page.goto('/content/query?q=apoptosis');
  await expect(page.locator('.result-group').first()).toBeVisible({ timeout: LOAD });
  await page.waitForLoadState('networkidle');
  expect(missing).toEqual([]);
  // Not vacuous: the icon library's own icon was drawn.
  expect(asked.some((url) => url.endsWith('/assets/icons/general/icon.svg'))).toBe(true);
  expect(thrown).toEqual([]);
});

test.describe('The help form shown when nothing is found', () => {
  test.describe.configure({ timeout: 3 * 60_000 });

  const isContact = (url: URL) => url.pathname === '/contact';

  /**
   * Stands in for Cloudflare's challenge, solved as soon as it is drawn, and
   * for our /contact route, whose GET gives the sitekey: nothing is ever sent.
   */
  async function standIn(
    page: Page,
    { sitekeyStatus = 200, postStatus = 200, postDelayMs = 0 } = {}
  ) {
    const posts: Record<string, unknown>[] = [];
    const elsewhere: string[] = [];
    page.on('request', (request) => {
      if (/hcaptcha\.com|\/ContentService\/contact/.test(request.url()))
        elsewhere.push(request.url());
    });
    await page.route('https://challenges.cloudflare.com/**', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: `window.__renders = 0;
        window.__resets = 0;
        window.turnstile = {
          render(el, options) {
            window.__renders++;
            setTimeout(() => options.callback('test-token-' + window.__renders));
            return 'widget-' + window.__renders;
          },
          reset() { window.__resets++; },
          remove() {},
        };`,
      })
    );
    await page.route(isContact, async (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({
          status: sitekeyStatus,
          contentType: 'application/json',
          body: JSON.stringify(sitekeyStatus === 200 ? { sitekey: 'test-sitekey' } : {}),
        });
      }
      posts.push(bodyOf(route.request()) ?? {});
      await new Promise((resolve) => setTimeout(resolve, postDelayMs));
      return route.fulfill({ status: postStatus, contentType: 'application/json', body: '{}' });
    });
    return { posts, elsewhere };
  }

  async function openForm(page: Page, postStatus: number, postDelayMs = 0) {
    const { posts, elsewhere } = await standIn(page, { postStatus, postDelayMs });
    await page.goto('/content/query?q=xyzzy_no_match_99999');
    const form = page.locator('#contact-form');
    await form.locator('input[name="mailAddress"]').fill('reader@example.org', { timeout: LOAD });
    await expect(form.getByRole('button', { name: 'Send' })).toBeEnabled();
    return { form, posts, elsewhere };
  }

  test('sends the message once, to our own route, with its Cloudflare token', async ({ page }) => {
    const { form, posts, elsewhere } = await openForm(page, 200);
    await form.locator('input[name="contactName"]').fill('Ada Lovelace');
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByText('Thank you for contacting us.')).toBeVisible();
    await page.waitForTimeout(1000);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      contactName: 'Ada Lovelace',
      mailAddress: 'reader@example.org',
      subject: 'No results found for xyzzy_no_match_99999',
      token: 'test-token-1',
    });
    expect(String(posts[0]['message'])).toContain('xyzzy_no_match_99999');
    // No copy to the reader, and nothing to hCaptcha or ContentService.
    expect(Object.keys(posts[0]).sort()).toEqual(
      ['contactName', 'mailAddress', 'message', 'subject', 'token'].sort()
    );
    expect(elsewhere).toEqual([]);
  });

  test('sends once when Send is clicked twice', async ({ page }) => {
    const { form, posts } = await openForm(page, 200, 1500);
    await form.getByRole('button', { name: 'Send' }).dblclick();
    await expect(page.getByText('Thank you for contacting us.')).toBeVisible({ timeout: LOAD });
    expect(posts).toHaveLength(1);
  });

  test('does not thank the reader for a message that was not sent', async ({ page }) => {
    const thrown = collectThrown(page);
    const { form } = await openForm(page, 500);
    const message = await form.locator('textarea#message').inputValue();
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(form.getByRole('alert')).toContainText(
      "Your message couldn't be sent. Please try again later, or email help@reactome.org.",
      { timeout: LOAD }
    );
    await expect(page.getByText('Thank you for contacting us.')).toHaveCount(0);
    // What they wrote is still there to send again, with a fresh challenge:
    // a token is good for one try.
    await expect(form.locator('textarea#message')).toHaveValue(message);
    expect(await page.evaluate(() => (window as unknown as { __resets: number }).__resets)).toBe(1);
    expect(thrown).toEqual([]);
  });

  test('starts afresh for the next search that finds nothing', async ({ page }) => {
    const { form, posts } = await openForm(page, 500);
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(form.getByRole('alert')).toBeVisible({ timeout: LOAD });

    const box = page.locator('textarea.search-input');
    await box.fill('xyzzy_no_match_88888');
    await box.press('Enter');
    const next = page.locator('#contact-form');
    await expect(next.locator('input[name="subject"]')).toHaveValue(/xyzzy_no_match_88888/, {
      timeout: LOAD,
    });
    // Nothing of the last form carries over: not its failure, nor its being
    // ready to send while this one's email is empty.
    await expect(next.getByRole('alert')).toHaveCount(0);
    await expect(next.locator('input[name="mailAddress"]')).toHaveValue('');
    await expect(next.getByRole('button', { name: 'Send' })).toBeDisabled();
    // And it has a challenge of its own, so it can be sent.
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __renders: number }).__renders))
      .toBe(2);
    await next.locator('input[name="mailAddress"]').fill('reader@example.org');
    await expect(next.getByRole('button', { name: 'Send' })).toBeEnabled();
    expect(posts).toHaveLength(1);
  });

  for (const [why, setUp] of [
    [
      'the challenge cannot be loaded',
      (page: Page) =>
        standIn(page).then(() =>
          page.route('https://challenges.cloudflare.com/**', (route) => route.abort())
        ),
    ],
    ['this deployment cannot send', (page: Page) => standIn(page, { sitekeyStatus: 503 })],
  ] as const) {
    test(`says where to write instead when ${why}`, async ({ page }) => {
      await setUp(page);
      await page.goto('/content/query?q=xyzzy_no_match_99999');
      const form = page.locator('#contact-form');
      await expect(form.getByRole('alert')).toContainText("This form can't be sent right now.", {
        timeout: LOAD,
      });
      await expect(form.getByRole('link', { name: 'help@reactome.org' })).toHaveAttribute(
        'href',
        'mailto:help@reactome.org'
      );
      await form.locator('input[name="mailAddress"]').fill('reader@example.org');
      await expect(form.getByRole('button', { name: 'Send' })).toBeDisabled();
    });
  }
});
