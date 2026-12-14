import { test, expect } from './support/backend';
import type { Page } from '@playwright/test';
import { DESKTOP, PHONES } from './support/phone';
import { isRecord } from './support/json';

// Spec 034, User Story 8, T037 (FR-032): "Recent analyses on this phone". Each
// analysis a phone shows is kept, its token, its sample's name and the day and
// nothing else, in one key of this browser's storage; the analysis form lists
// them, newest first, each opening its result, and Clear forgets them. A
// browser whose storage throws still analyses, the list holding for the page.
// A desktop keeps none.

const LOAD = 120_000;
const KEY = 'reactome-recent-analyses';

// Each test runs an analysis and waits for its result.
test.describe.configure({ timeout: 4 * 60 * 1000 });

const form = (page: Page) => page.locator('cr-analysis-form');
const recent = (page: Page) => form(page).locator('cr-recent-analyses');
const toggle = (page: Page) => recent(page).locator('summary');
const kept = (page: Page) => page.evaluate((key) => localStorage.getItem(key), KEY);
const opened = (page: Page) => page.locator('.dropdown:has(cr-analysis-form)');

/** The answer's token and sample name, as the service sent them. */
interface Ran {
  token: string;
  name: string;
}

/**
 * Qualitative's Gene Name example, run through the form's steps to its result:
 * the token and the sample's name the service answered with.
 */
async function runExample(page: Page): Promise<Ran> {
  const hierarchy = hierarchyOf(page);
  await page.goto('/PathwayBrowser/?analysisTab=qualitative');
  const answer = page.waitForResponse(
    (response) =>
      /\/AnalysisService\/identifiers\//.test(response.url()) &&
      response.request().method() === 'POST',
    { timeout: LOAD }
  );
  // The example's button: under the table on a phone, among the examples on a desktop.
  await form(page).getByRole('button', { name: 'Gene Name' }).first().click({ timeout: LOAD });
  // Options, then Analysis: each step shown before its Next is pressed.
  const next = form(page).getByRole('button', { name: /^Next$/ });
  await next.click();
  await expect(form(page).getByRole('tab', { name: 'Options' })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  await page.waitForTimeout(1000);
  await next.click();
  const body: unknown = await (await answer).json();
  const summary = isRecord(body) && isRecord(body['summary']) ? body['summary'] : {};
  await expect(page).toHaveURL(/[?&]analysis=/, { timeout: LOAD });
  // The result's hierarchy, read to its end, so the recording holds it whole.
  await hierarchy;
  return { token: String(summary['token']), name: String(summary['sampleName']) };
}

const HIERARCHY = /\/data\/eventsHierarchy\/[^?]*\?.*token=/;

/**
 * Settles once the pathways' hierarchy with a result's counts has been asked
 * for from now on and none of its requests is still arriving: a test that
 * moves on while one is records it cut off.
 */
function hierarchyOf(page: Page): Promise<void> {
  let asked = 0;
  const pending = new Set<unknown>();
  page.on('request', (request) => {
    if (!HIERARCHY.test(request.url())) return;
    asked++;
    pending.add(request);
  });
  const done = (request: { url(): string }) => pending.delete(request);
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  const settled = () =>
    expect
      .poll(() => asked > 0 && pending.size === 0, {
        timeout: LOAD,
        message: 'the hierarchy arrived',
      })
      .toBe(true);
  // Twice, a moment apart: the page may ask again once the first has come.
  return settled()
    .then(() => page.waitForTimeout(1500))
    .then(settled);
}

/** The analysis form, opened by the address as a link to it opens it. */
async function openForm(page: Page, address = '/PathwayBrowser/?analysisTab=qualitative') {
  await page.goto(address);
  await expect(opened(page)).toHaveClass(/\bopen\b/, { timeout: LOAD });
}

for (const { name: screen, use } of PHONES) {
  test.describe(screen, () => {
    test.use(use);

    test('an analysis run is listed, opens again from the list, and Clear forgets it', async ({
      page,
    }) => {
      const ran = await runExample(page);
      expect(ran.name).not.toBe('');
      await expect.poll(() => kept(page)).not.toBeNull();
      const list: unknown = JSON.parse((await kept(page)) ?? '[]');
      // Its three fields and nothing else.
      expect(list).toEqual([
        { token: ran.token, name: ran.name, date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) },
      ]);

      // A fresh page with no analysis: the form lists it, closed to one line.
      await openForm(page);
      await expect(toggle(page)).toHaveText(/Recent analyses on this phone \(1\)/);
      const entry = recent(page).getByRole('button', { name: new RegExp(ran.name) });
      await expect(entry).toBeHidden();
      await toggle(page).tap();
      await expect(entry).toBeVisible();
      // Whole on the screen, a finger's target.
      const box = await entry.boundingBox();
      expect(box && box.height >= 44).toBe(true);
      expect(box && box.x >= 0 && box.x + box.width <= (page.viewportSize()?.width ?? 0)).toBe(
        true
      );

      const reopened = hierarchyOf(page);
      await entry.tap();
      await expect(opened(page)).not.toHaveClass(/\bopen\b/);
      await expect
        .poll(() => decodeURIComponent(new URL(page.url()).searchParams.get('analysis') ?? ''))
        .toBe(decodeURIComponent(ran.token));
      await reopened;

      // Clear: gone from the form and from storage.
      await openForm(page);
      await toggle(page).tap();
      await recent(page).getByRole('button', { name: 'Clear' }).tap();
      await expect(toggle(page)).toHaveCount(0);
      expect(await kept(page)).toBeNull();
    });
  });
}

test.describe(PHONES[0].name, () => {
  test.use(PHONES[0].use);

  test('a browser whose storage throws still analyses, the list holding for the page', async ({
    page,
  }) => {
    // As a browser with site data blocked: touching localStorage throws.
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new DOMException('The operation is insecure.', 'SecurityError');
        },
      });
    });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));

    const ran = await runExample(page);
    // The form, opened again on this page from the top bar's ⋮ menu: the analysis is listed.
    await page.locator('.phone-bar').getByRole('button', { name: 'More actions' }).tap();
    await page.getByRole('menu').getByRole('menuitem', { name: 'Analyse' }).tap();
    await expect(opened(page)).toHaveClass(/\bopen\b/, { timeout: LOAD });
    await expect(toggle(page)).toHaveText(/\(1\)/);
    await toggle(page).tap();
    await expect(recent(page).getByRole('button', { name: new RegExp(ran.name) })).toBeVisible();
    expect(errors.filter((message) => /insecure/.test(message))).toEqual([]);
  });
});

test.describe('desktop', () => {
  test.use(DESKTOP);

  test('a desktop keeps no list, and its form shows none', async ({ page }) => {
    await runExample(page);
    await openForm(page);
    await expect(recent(page)).toHaveCount(0);
    expect(await kept(page)).toBeNull();
  });
});
