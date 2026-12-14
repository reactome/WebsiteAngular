import { test, expect } from './support/backend';
import type { Browser, Locator, Page } from '@playwright/test';
import { RESULT_KEPT } from '../projects/pathway-browser/src/app/shared/share-sheet/share-address';
import {
  DESKTOP,
  PHONES,
  SMALL_PHONE,
  expectNoOverflow,
  phone,
  type Screen,
} from './support/phone';

// Spec 034, User Story 8, T036 (FR-031, SC-007): on a phone the results'
// "Share link" opens a sheet with the result's address (the Pathway Browser
// with `?analysis=<token>`, the pathway open by its stable id), Copy link,
// Share… (the phone's share sheet, or a copy where there is none), Download
// results (CSV) at the Download tab's address, and how long Reactome keeps
// the result. The address, opened in another browser, shows the same result.
// At 1280 px nothing is added.

const LOAD = 90_000;
/**
 * A 20-gene analysis, made on beta for analysis-results-layout.spec.ts (and
 * phone-results.spec.ts's): 564 pathways matched, every one of the 20 genes
 * found. As the service gives it, percent-encoded.
 */
const ANALYSIS = 'MjAyNjExMjQwMzQzMDRfMTM%3D';
const RESULTS = `/PathwayBrowser/?analysis=${ANALYSIS}`;
/** The pathway the shared result opens on: Transcriptional Regulation by TP53. */
const PATHWAY = 'R-HSA-3700989';
/** How long a result is kept, as the sheet must say it: the app's one copy of the sentence. */
const KEPT = RESULT_KEPT;

test.describe.configure({ timeout: 3 * 60 * 1000 });

const tab = (page: Page) => page.locator('cr-result-tab');
const rows = (page: Page) => tab(page).locator('.phone-row');
const shareLink = (page: Page) => tab(page).getByRole('button', { name: 'Share link' });
const sheet = (page: Page) => page.locator('cr-share-sheet');
const address = (page: Page) => sheet(page).getByRole('textbox', { name: "The result's address" });
const status = (page: Page) => sheet(page).locator('[aria-live="polite"]');

/** The results, opened on a phone at `path`, the list drawn. */
async function openResults(page: Page, path = RESULTS) {
  await page.goto(path);
  await expect(rows(page).first()).toBeVisible({ timeout: LOAD });
}

/** The sheet, opened from the results' "Share link". */
async function openSheet(page: Page) {
  await shareLink(page).tap();
  await expect(sheet(page)).toBeVisible();
  // Come to rest: measured while it slides up, its parts are measured at
  // different places.
  await expect
    .poll(() =>
      sheet(page).evaluate(
        (element) =>
          element
            .closest('mat-bottom-sheet-container')
            ?.getAnimations()
            .filter((animation) => animation.playState === 'running').length ?? -1
      )
    )
    .toBe(0);
}

/** The address the sheet should give for the results at the page's origin. */
function expected(page: Page, pathway?: string) {
  const origin = new URL(page.url()).origin;
  return `${origin}/PathwayBrowser/${pathway ?? ''}?analysis=${ANALYSIS}`;
}

/**
 * Another browser: a context of its own, sharing nothing with the page's,
 * whose backend requests are answered through the page's context, so from
 * the test's recording (or, recording, from the backend it records). Nothing
 * else leaves this host.
 */
async function anotherBrowser(browser: Browser, page: Page, screen: Screen) {
  const origin = new URL(page.url()).origin;
  const fresh = await browser.newContext({ ...screen, baseURL: origin });
  await fresh.route(
    (url) => url.origin !== origin && !/^(localhost|127\.0\.0\.1)$/.test(url.hostname),
    (route) => route.abort()
  );
  await fresh.route(
    /\/(ContentService|AnalysisService|ExperimentDigester|GSAServer)\//,
    async (route) => {
      const request = route.request();
      const answer = await page.evaluate(
        async ({ url, method, body, type }) => {
          const response = await fetch(url, {
            method,
            ...(body === null ? {} : { body }),
            ...(type ? { headers: { 'content-type': type } } : {}),
          });
          const bytes = new Uint8Array(await response.arrayBuffer());
          let text = '';
          for (const byte of bytes) text += String.fromCharCode(byte);
          return {
            status: response.status,
            headers: [...response.headers.entries()],
            body: btoa(text),
          };
        },
        {
          url: request.url(),
          method: request.method(),
          body: request.postData(),
          type: (await request.allHeaders())['content-type'],
        }
      );
      await route.fulfill({
        status: answer.status,
        headers: Object.fromEntries(
          answer.headers.filter(
            ([name]) => !/^(content-encoding|content-length|transfer-encoding)$/i.test(name)
          )
        ),
        body: Buffer.from(answer.body, 'base64'),
      });
    }
  );
  return fresh;
}

/** The summary line and the first rows' names: what a result shows first. */
async function firstScreen(page: Page) {
  await expect(tab(page).locator('.phone-found')).toBeVisible({ timeout: LOAD });
  return {
    summary: await tab(page).locator('.phone-summary').innerText(),
    rows: await rows(page).locator('.phone-name').allInnerTexts(),
  };
}

for (const { name, use } of PHONES) {
  test.describe(name, () => {
    test.use(use);

    test('the sheet gives the address, its buttons and how long the result is kept', async ({
      page,
    }) => {
      await openResults(page);
      // Measured before the sheet opens: the sheet hides the page from
      // assistive technology, and so from a search by role.
      const link = await shareLink(page).boundingBox();
      expect(link?.height ?? 0, 'Share link for a finger').toBeGreaterThanOrEqual(44);
      await openSheet(page);
      await expect(address(page)).toHaveValue(expected(page));
      await expect(sheet(page).getByRole('button', { name: 'Copy link' })).toBeVisible();
      await expect(sheet(page).getByRole('button', { name: 'Share…' })).toBeVisible();
      await expect(sheet(page).getByRole('link', { name: 'Download results (CSV)' })).toBeVisible();
      await expect(sheet(page)).toContainText(KEPT);

      // Each control big enough for a finger, and the sheet in the screen.
      for (const control of [
        sheet(page).getByRole('button', { name: 'Close' }),
        sheet(page).getByRole('button', { name: 'Copy link' }),
        sheet(page).getByRole('button', { name: 'Share…' }),
        sheet(page).getByRole('link', { name: 'Download results (CSV)' }),
      ]) {
        const box = await control.boundingBox();
        expect(box?.height ?? 0, `${control.toString()} for a finger`).toBeGreaterThanOrEqual(44);
      }
      const box = await sheet(page).boundingBox();
      const viewport = page.viewportSize();
      expect(box && viewport && box.y + box.height <= viewport.height + 0.5).toBe(true);
      await expectNoOverflow(page);

      await sheet(page).getByRole('button', { name: 'Close' }).tap();
      await expect(sheet(page)).toHaveCount(0);
    });

    test('the copied address opens the same result in another browser', async ({
      page,
      context,
      browser,
    }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await openResults(page, `/PathwayBrowser/${PATHWAY}?analysis=${ANALYSIS}`);
      const shown = await firstScreen(page);
      await page.evaluate(() => navigator.clipboard.writeText(''));
      await openSheet(page);
      await sheet(page).getByRole('button', { name: 'Copy link' }).tap();
      await expect(status(page)).toHaveText('Link copied');
      await expect(sheet(page).getByRole('button', { name: 'Copied' })).toBeVisible();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      // The pathway open, by its stable id, and the token encoded once.
      expect(copied).toBe(expected(page, PATHWAY));

      const fresh = await anotherBrowser(browser, page, use);
      try {
        const other = await fresh.newPage();
        await openResults(other, copied);
        await expect(other).toHaveURL(
          new RegExp(`/PathwayBrowser/${PATHWAY}\\?.*analysis=${ANALYSIS}`)
        );
        expect(await firstScreen(other)).toEqual(shown);
      } finally {
        await fresh.unrouteAll({ behavior: 'ignoreErrors' });
        await fresh.close();
      }
    });

    test('Share… copies the address where the browser has no share sheet', async ({
      page,
      context,
    }) => {
      // Desktop Chromium on Linux has no share sheet; made certain.
      await page.addInitScript(() => {
        Reflect.deleteProperty(Navigator.prototype, 'share');
      });
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await openResults(page);
      await page.evaluate(() => navigator.clipboard.writeText(''));
      await openSheet(page);
      await sheet(page).getByRole('button', { name: 'Share…' }).tap();
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toBe(expected(page));
      await expect(status(page)).toHaveText('Link copied');
      // Said for a while, then not.
      await expect(status(page)).toHaveText('', { timeout: 5_000 });
    });

    test('a refused copy leaves the address selected, for the reader to copy', async ({ page }) => {
      // A browser that refuses to copy, and has no share sheet.
      await page.addInitScript(() => {
        Reflect.deleteProperty(Navigator.prototype, 'share');
        // The CDK copies through the document's copy command; it refuses here.
        Object.defineProperty(Document.prototype, 'execCommand', {
          configurable: true,
          value: () => false,
        });
      });
      await openResults(page);
      await openSheet(page);
      await sheet(page).getByRole('button', { name: 'Copy link' }).tap();
      await expect(status(page)).toHaveText('Could not copy the link');
      await expect(address(page)).toBeFocused();
      const selected = await address(page).evaluate((input) =>
        input instanceof HTMLInputElement
          ? input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0)
          : ''
      );
      expect(selected).toBe(expected(page));
    });

    test("Share… opens the phone's share sheet where there is one", async ({ page, context }) => {
      // A share sheet that notes what it was given, on the page's root.
      await page.addInitScript(() => {
        const shared: ShareData[] = [];
        Object.defineProperty(Navigator.prototype, 'share', {
          configurable: true,
          value: (data: ShareData) => {
            shared.push(data);
            document.documentElement.dataset['shared'] = JSON.stringify(shared);
            return Promise.resolve();
          },
        });
      });
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await openResults(page);
      await page.evaluate(() => navigator.clipboard.writeText(''));
      await openSheet(page);
      await sheet(page).getByRole('button', { name: 'Share…' }).tap();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.dataset['shared']))
        .toBe(
          JSON.stringify([
            { title: 'Reactome: Overrepresentation analysis results', url: expected(page) },
          ])
        );
      // Shared, not copied.
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('');
    });

    test("Download results (CSV) is the Download tab's pathway CSV", async ({ page }) => {
      await openResults(page);
      await openSheet(page);
      const link = sheet(page).getByRole('link', { name: 'Download results (CSV)' });
      const sheetCsv = await link.getAttribute('href');
      expect(sheetCsv).toBe(
        `${new URL(page.url()).origin}/AnalysisService/download/${ANALYSIS}/pathways/TOTAL/result.csv`
      );
      const download = page.waitForEvent('download', { timeout: LOAD });
      await link.tap();
      const file = await download;
      expect(file.suggestedFilename()).toMatch(/\.csv$/);
      // The file the address serves: read through the page, so from the
      // recording. (Not the saved copy: in CI the browser cancelled it, its
      // answer replayed by a route, before it reached the disk.)
      const csv = await page.evaluate(async (url) => (await fetch(url)).text(), sheetCsv ?? '');
      expect(csv.split('\n')[0]).toContain('Pathway identifier');

      // The Download tab's "CSV Result" links the same file.
      await sheet(page).getByRole('button', { name: 'Close' }).tap();
      await expect(sheet(page)).toHaveCount(0);
      await page
        .locator('#bottom-panel')
        .getByRole('tab', { name: /Download/ })
        .tap();
      await expect(
        page.locator('cr-download-tab a', { hasText: 'CSV Result' }).first()
      ).toHaveAttribute('href', sheetCsv ?? '');
    });
  });
}

/**
 * At 320 px, the parts that must not overlap: the summary and Share link, and
 * the sheet's title, Close, address, buttons and sentence. Each pair that
 * overlaps, and any part off the screen's sides.
 */
async function laidOut(page: Page, parts: [string, Locator][]) {
  const measured: { name: string; box: { x: number; y: number; width: number; height: number } }[] =
    [];
  for (const [name, locator] of parts) {
    const box = await locator.boundingBox();
    if (!box) throw new Error(`${name} has no box`);
    measured.push({ name, box });
  }
  const overlapping: string[] = [];
  for (const [i, a] of measured.entries()) {
    for (const b of measured.slice(i + 1)) {
      const across =
        Math.min(a.box.x + a.box.width, b.box.x + b.box.width) - Math.max(a.box.x, b.box.x);
      const down =
        Math.min(a.box.y + a.box.height, b.box.y + b.box.height) - Math.max(a.box.y, b.box.y);
      if (across > 0.5 && down > 0.5) overlapping.push(`${a.name} and ${b.name}`);
    }
  }
  const width = page.viewportSize()?.width ?? 0;
  const sideways = measured
    .filter(({ box }) => box.x < -0.5 || box.x + box.width > width + 0.5)
    .map(({ name }) => name);
  return { overlapping, sideways };
}

test.describe('a 320 px phone: nothing overlaps', () => {
  test.use(phone(SMALL_PHONE));

  test('the summary and Share link, and the sheet', async ({ page }) => {
    await openResults(page);
    await expect(tab(page).locator('.phone-found')).toBeVisible({ timeout: LOAD });
    expect(
      await laidOut(page, [
        ['summary', tab(page).locator('.phone-summary')],
        ['Share link', shareLink(page)],
      ])
    ).toEqual({ overlapping: [], sideways: [] });

    await openSheet(page);
    expect(
      await laidOut(page, [
        ['title', sheet(page).getByRole('heading', { name: 'Share this result' })],
        ['Close', sheet(page).getByRole('button', { name: 'Close' })],
        ['address', address(page)],
        ['Copy link', sheet(page).getByRole('button', { name: 'Copy link' })],
        ['Share…', sheet(page).getByRole('button', { name: 'Share…' })],
        ['CSV', sheet(page).getByRole('link', { name: 'Download results (CSV)' })],
        ['sentence', sheet(page).getByText(KEPT)],
      ])
    ).toEqual({ overlapping: [], sideways: [] });
    await expectNoOverflow(page);
  });
});

test.describe('a desktop', () => {
  test.use(DESKTOP);

  test('the results have no Share link: the desktop is as it was', async ({ page }) => {
    await page.goto(RESULTS);
    await expect(tab(page).locator('table#result-table')).toBeVisible({ timeout: LOAD });
    await expect(tab(page).locator('.phone-share')).toHaveCount(0);
    await expect(page.locator('cr-share-sheet')).toHaveCount(0);
  });
});
