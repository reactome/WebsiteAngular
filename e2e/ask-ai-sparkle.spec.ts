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
    await expect(results(page)).toBeVisible({ timeout: BOOT });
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
  });

  test('is absent on a deployment that does not offer answers', async ({ page }) => {
    // Production, by name: a run with no override would pass whenever the
    // sparkle is missing for any reason.
    await asProfile(page, 'production');
    await openHome(page);
    await box(page).fill(QUERY);

    await expect(page.locator('.ask-ai-button')).toHaveCount(0);
    await expect(page.locator('.search-button')).toBeVisible();
  });
});
