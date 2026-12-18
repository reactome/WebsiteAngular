/**
 * The search bar's "Ask AI" sparkle (`answer/ask-ai.ts`).
 *
 * The answer stream is stubbed, never fetched: a real call costs a model call
 * and ten seconds, and the outcomes worth asserting here -- in progress, the
 * human check -- are ours, not the chatbot's. The guest chat is stubbed too:
 * it is another application, and all that matters here is that we arrive.
 *
 * As in `search-answer.spec.ts`, the deployment is chosen with `__APP_ENV`,
 * because the sparkle is only shown where the profile offers the answer, and a
 * test that leaves the profile alone proves nothing either way.
 */
import type { Page, Route } from '@playwright/test';
import { test, expect } from './support/backend';
import { bodyOf } from './support/json';

const ENDPOINT = '**/search-answer';
// Queries the recordings carry (see `search-answer.spec.ts`).
const QUERY = 'apoptosis';
const OTHER_QUERY = 'TP53';
// A query that finds nothing, as `search.spec.ts` recorded it.
const NO_MATCH = 'xyzzy_no_match_99999';
const BOOT = 45_000;

const ANSWERED = [
  'event: start\ndata: {"release": 98, "answered": true}',
  'event: token\ndata: {"text": "CDK5 bound to p25 phosphorylates tau."}',
  'event: citation\ndata: {"st_id": "R-HSA-8862803", "display_name": "Deregulated CDK5 triggers tau hyperphosphorylation"}',
  'event: done\ndata: {"state": "answered", "seconds": 8.4}',
]
  .map((frame) => `${frame}\n\n`)
  .join('');

async function asProfile(page: Page, profile: 'development' | 'production') {
  await page.addInitScript((name) => {
    (window as Window & { __APP_ENV?: string }).__APP_ENV = name;
  }, profile);
}

/**
 * An answer that takes its time, as the real one does (~10s to the first
 * word), so the in-progress state can be seen. Counts the calls.
 */
async function slowAnswer(page: Page, delay = 4_000) {
  const calls = { count: 0 };
  await page.route(ENDPOINT, async (route: Route) => {
    calls.count += 1;
    await new Promise((resolve) => setTimeout(resolve, delay));
    await route
      .fulfill({ status: 200, contentType: 'text/event-stream', body: ANSWERED })
      .catch(() => undefined);
  });
  return calls;
}

const sparkle = (page: Page) => page.getByRole('button', { name: 'Ask AI about this' });
const box = (page: Page) => page.getByRole('textbox', { name: 'Search query' });
const askButton = (page: Page) => page.getByRole('button', { name: /Ask React-to-Me/ });
const waiting = (page: Page) => page.locator('.search-answer__waiting');
const results = (page: Page) => page.locator('.result-count');
/** A result: on a phone the count is left to the type chips (spec 034, FR-011). */
const firstResult = (page: Page) => page.locator('.entry-name').first();
const panel = (page: Page) => page.locator('.search-answer__panel');
const noResults = (page: Page) => page.getByRole('heading', { name: /No results for/ });

async function openHome(page: Page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(box(page)).toBeVisible({ timeout: BOOT });
}

test.describe('Ask AI sparkle', () => {
  test('with text, opens the search and starts the answer without a second click', async ({
    page,
  }) => {
    await asProfile(page, 'development');
    const calls = await slowAnswer(page);
    await openHome(page);

    await box(page).fill(QUERY);
    await sparkle(page).click();

    // The search page's own address, and nothing added to it: an address
    // alone must never start an answer.
    await expect(page).toHaveURL(/\/content\/query\?q=apoptosis$/);
    // Started: the in-progress state, not the invitation to ask.
    await expect(waiting(page)).toBeVisible({ timeout: BOOT });
    await expect(waiting(page)).toContainText('Reading Reactome');
    await expect(askButton(page)).toHaveCount(0);
    // The results do not wait for it.
    await expect(results(page)).toBeVisible({ timeout: BOOT });
    await expect(waiting(page)).toBeVisible();
    expect(calls.count, 'asked once, by the sparkle').toBe(1);

    // And it arrives.
    await expect(page.locator('.search-answer__panel')).toContainText('CDK5 bound to p25', {
      timeout: 20_000,
    });

    // A reload is a fresh visit: the invitation again, and no second paid call.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(results(page)).toBeVisible({ timeout: BOOT });
    await expect(askButton(page)).toBeVisible();
    await expect(waiting(page)).toHaveCount(0);
    expect(calls.count, 'the reload asked nothing').toBe(1);
  });

  test('starts the human check when the server asks for one, then answers', async ({ page }) => {
    await asProfile(page, 'development');
    // Cloudflare's widget is stubbed, as in `search-answer.spec.ts`.
    await page.addInitScript(() => {
      (window as unknown as { turnstile: unknown }).turnstile = {
        render: (el: HTMLElement, options: { callback: (token: string) => void }) => {
          el.textContent = 'stub widget';
          setTimeout(() => options.callback('solved-token'), 1_500);
          return 'stub';
        },
      };
    });
    let verified = false;
    let answerCalls = 0;
    await page.route('**/search-answer/verify', async (route) => {
      verified = bodyOf(route.request())?.['captchaToken'] === 'solved-token';
      await route.fulfill({ status: verified ? 204 : 400, body: '' });
    });
    await page.route(ENDPOINT, (route) => {
      answerCalls += 1;
      return verified
        ? route.fulfill({ status: 200, contentType: 'text/event-stream', body: ANSWERED })
        : route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify({
              detail: 'Verification required',
              verify: '/search-answer/verify',
              sitekey: '1x00000000000000000000AA',
            }),
          });
    });

    // From the search page's own bar, about a different query than the one on
    // show.
    await page.goto(`/content/query?q=${OTHER_QUERY}`, { waitUntil: 'domcontentloaded' });
    await expect(results(page)).toBeVisible({ timeout: BOOT });
    expect(answerCalls, 'nothing asked on arrival').toBe(0);
    await box(page).fill(QUERY);
    await sparkle(page).click();

    await expect(page).toHaveURL(/\/content\/query\?q=apoptosis$/);
    await expect(page.locator('.search-answer__challenge')).toBeVisible({ timeout: BOOT });
    await expect(askButton(page)).toHaveCount(0);
    await expect(page.locator('.search-answer__panel')).toContainText('CDK5 bound to p25', {
      timeout: 20_000,
    });
    expect(answerCalls, 'once before the check and once after').toBe(2);
  });

  test('is reached by Tab and works from the keyboard on the query already shown', async ({
    page,
  }) => {
    await asProfile(page, 'development');
    const calls = await slowAnswer(page);
    await page.goto(`/content/query?q=${QUERY}`, { waitUntil: 'domcontentloaded' });
    await expect(results(page)).toBeVisible({ timeout: BOOT });
    await expect(askButton(page)).toBeVisible();

    // The box, then the syntax help, then the sparkle.
    await box(page).focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(sparkle(page)).toBeFocused();
    // The same address, so nothing navigates: the panel still has to start.
    await page.keyboard.press('Space');

    await expect(waiting(page)).toBeVisible({ timeout: BOOT });
    await expect(askButton(page)).toHaveCount(0);
    expect(calls.count).toBe(1);
  });

  test('shows the answer it asked for even when the search finds nothing', async ({ page }) => {
    await asProfile(page, 'development');
    const calls = await slowAnswer(page, 1_000);
    await openHome(page);

    await box(page).fill(NO_MATCH);
    await sparkle(page).click();

    await expect(noResults(page)).toBeVisible({ timeout: BOOT });
    // The reader asked the AI: the panel stays through the empty search, and
    // the answer they paid for is shown.
    await expect(panel(page)).toContainText('CDK5 bound to p25', { timeout: 20_000 });
    expect(calls.count, 'one answer call').toBe(1);
  });

  test('asks once, not twice, when clicked again while the answer is on its way', async ({
    page,
  }) => {
    await asProfile(page, 'development');
    const calls = await slowAnswer(page, 6_000);
    await page.goto(`/content/query?q=${QUERY}`, { waitUntil: 'domcontentloaded' });
    await expect(results(page)).toBeVisible({ timeout: BOOT });

    await sparkle(page).click();
    await expect(waiting(page)).toBeVisible({ timeout: BOOT });
    await sparkle(page).click();
    // Long enough for a second call to have been made, short of the answer.
    await page.waitForTimeout(1_500);
    await expect(waiting(page)).toBeVisible();
    expect(calls.count, 'the second click restarted nothing').toBe(1);
  });

  test('is spent once used: Back then Forward asks nothing', async ({ page }) => {
    await asProfile(page, 'development');
    const calls = await slowAnswer(page, 0);
    await page.goto(`/content/query?q=${OTHER_QUERY}`, { waitUntil: 'domcontentloaded' });
    await expect(results(page)).toBeVisible({ timeout: BOOT });
    // A plain search that finds nothing, then the sparkle about it, on the same
    // address, so nothing navigates.
    await box(page).fill(NO_MATCH);
    await box(page).press('Enter');
    await expect(noResults(page)).toBeVisible({ timeout: BOOT });
    await expect(panel(page)).toHaveCount(0);
    await sparkle(page).click();
    await expect(panel(page)).toContainText('CDK5 bound to p25', { timeout: 20_000 });
    expect(calls.count).toBe(1);

    await page.goBack();
    await expect(page).toHaveURL(/q=TP53/);
    await expect(results(page)).toBeVisible({ timeout: BOOT });
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`q=${NO_MATCH}`));
    await expect(noResults(page)).toBeVisible({ timeout: BOOT });
    // A plain arrival: the empty search as before, and no second answer.
    await page.waitForTimeout(1_000);
    await expect(panel(page)).toHaveCount(0);
    await expect(waiting(page)).toHaveCount(0);
    // Not even the invitation: a plain search that finds nothing has no panel.
    await expect(askButton(page)).toHaveCount(0);
    expect(calls.count, 'Back and Forward asked nothing').toBe(1);
  });

  test('Enter on the search already shown changes nothing, and the sparkle still works', async ({
    page,
  }) => {
    await asProfile(page, 'development');
    const calls = await slowAnswer(page);
    await page.goto(`/content/query?q=${QUERY}`, { waitUntil: 'domcontentloaded' });
    await expect(results(page)).toBeVisible({ timeout: BOOT });
    const facets = page.locator('aside.facet-sidebar .facet-section');
    await expect(facets.first()).toBeVisible({ timeout: BOOT });
    const before = await facets.count();

    await box(page).press('Enter');
    await page.waitForTimeout(1_000);
    expect(await facets.count(), 'the sidebar keeps its facets').toBe(before);
    await expect(page.locator('.results-area .empty-state')).toHaveCount(0);
    await expect(results(page)).toBeVisible();

    await sparkle(page).click();
    await expect(waiting(page)).toBeVisible({ timeout: BOOT });
    expect(calls.count).toBe(1);
  });

  test('with an empty box, opens the guest chat', async ({ page }) => {
    await asProfile(page, 'development');
    await page.route('**/chat/guest/', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Guest chat</title>' })
    );
    await openHome(page);

    const empty = page.getByRole('button', { name: 'Ask AI in a new chat' });
    await expect(empty).toBeVisible();
    await empty.click();

    await expect(page).toHaveURL(/\/chat\/guest\/$/);
  });

  test('Enter in the box still searches, and starts no answer', async ({ page }) => {
    await asProfile(page, 'development');
    const calls = await slowAnswer(page, 0);
    await openHome(page);

    await box(page).fill(QUERY);
    await box(page).press('Enter');

    await expect(page).toHaveURL(/\/content\/query\?q=apoptosis$/);
    await expect(results(page)).toBeVisible({ timeout: BOOT });
    await expect(askButton(page)).toBeVisible();
    await expect(waiting(page)).toHaveCount(0);
    expect(calls.count, 'a plain search asks nothing').toBe(0);
  });

  test('on a phone, leaves the box one line high around a one-word query', async ({ page }) => {
    await asProfile(page, 'development');
    await page.setViewportSize({ width: 375, height: 760 });
    // The icon font, late, as on a slow connection: the bar is measured before
    // it arrives.
    await page.route('https://fonts.gstatic.com/**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      await route.fallback();
    });
    await page.goto(`/content/query?q=${QUERY}`, { waitUntil: 'domcontentloaded' });
    await expect(firstResult(page)).toBeVisible({ timeout: BOOT });
    await expect(sparkle(page)).toBeVisible();

    // Measured before the icon font had loaded, the box wrapped the query onto
    // a second line and kept that height once the font came. One line is the
    // box's own minimum, 2.1em of 20px; and the box keeps most of the bar.
    await expect
      .poll(
        () =>
          box(page).evaluate((el) => {
            const { height, width } = el.getBoundingClientRect();
            return height < 50 && width > 150;
          }),
        { timeout: 15_000 }
      )
      .toBe(true);

    // And at the narrowest phones, where the box had 120px, 88px of it for
    // text, and a longer word wrapped. The controls' padding gives way there:
    // at least 100px for the words, and still one line for this one.
    await page.setViewportSize({ width: 320, height: 640 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(firstResult(page)).toBeVisible({ timeout: BOOT });
    const room = await box(page).evaluate((el) => {
      const style = getComputedStyle(el);
      return el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    });
    expect(room, 'room for the words at 320px').toBeGreaterThanOrEqual(100);
    await expect
      .poll(() => box(page).evaluate((el) => el.getBoundingClientRect().height), {
        timeout: 15_000,
      })
      .toBeLessThan(50);
  });

  test('is offered on the public site, beside the search button', async ({ page }) => {
    // Production, by name, as the public site's page names it at run time:
    // its profile offers the answer (18 Dec 2026). A deployment whose profile
    // offers none shows no sparkle (offersAskAi, ask-ai.spec.ts).
    await asProfile(page, 'production');
    await openHome(page);
    await box(page).fill(QUERY);

    await expect(page.locator('.ask-ai-button')).toBeVisible();
    await expect(page.locator('.search-button')).toBeVisible();
    // The search button is the magnifying glass, named for what it does
    // (2 Dec 2026), not the old "Go!".
    const search = page.getByRole('button', { name: 'Search', exact: true });
    await expect(search).toBeVisible();
    await expect(search.locator('.material-symbols-rounded')).toHaveText('search');
    await expect(search).not.toContainText('Go');
  });
});
