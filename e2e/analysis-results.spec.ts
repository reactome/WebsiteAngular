import { type Page, type Download, type Locator } from '@playwright/test';
import { test, expect } from './support/backend';
import { bodyOf } from './support/json';
import { readFileSync } from 'node:fs';

// What an analysis is *for*: the numbers beside the pathways, the table you sort
// and filter, and the files you take away. The existing analysis spec drives the
// wizards up to the last step and stops, so everything after "Analyse" was
// unverified -- including the two overlays that have no wizard of their own.
//
// One analysis is created per test rather than shared: a token is server-side
// state, and a test that depends on another test's token fails in isolation and
// passes in a suite, which is the worst way round.

const READY = 120_000;

/** A hierarchy badge: "12 / 117" beside a pathway name. */
const BADGE = '.tree-node .analysis';

/** Run the gene-list analysis over the built-in gene-name example. */
async function runGeneList(page: Page) {
  await page.goto('/PathwayBrowser?analysisTab=qualitative');
  await page.getByRole('button', { name: 'Gene Name' }).click({ timeout: READY });
  // Options, then Analysis: the wizard's own two steps.
  for (const wait of [2000, 0]) {
    await page.getByRole('button', { name: /^Next$/ }).click();
    if (wait) await page.waitForTimeout(wait);
  }
  await expect(page).toHaveURL(/[?&]analysis=/, { timeout: READY });
  await expect(page.locator(BADGE).first()).toBeVisible({ timeout: READY });
}

async function openTab(page: Page, name: string) {
  await page.getByText(name, { exact: true }).first().click();
}

test.describe('Analysis results', () => {
  test.describe.configure({ timeout: 6 * 60 * 1000 });

  test('hit counts sit beside pathway names, and the table carries FDR', async ({ page }) => {
    await runGeneList(page);

    // Every badge is "found / total", and found is never more than total.
    const badges = await page.locator(BADGE).allInnerTexts();
    expect(badges.length, 'pathways with a hit count').toBeGreaterThan(5);
    for (const badge of badges.slice(0, 10)) {
      const [found, total] = badge.split('/').map((part) => Number(part.trim()));
      expect(Number.isFinite(found) && Number.isFinite(total), `badge "${badge}"`).toBe(true);
      expect(found, `badge "${badge}"`).toBeLessThanOrEqual(total);
    }

    await openTab(page, 'Results');
    await expect(page.getByRole('columnheader', { name: /Entities FDR/i })).toBeVisible({
      timeout: 60_000,
    });
    // A column of numbers, not a column of blanks.
    const fdr = await page.locator('td:has(cr-expression-tag)').first().innerText();
    expect(fdr.trim(), 'an FDR value').toMatch(/\d/);
  });

  test('a filter changes the result set', async ({ page }) => {
    await runGeneList(page);
    await openTab(page, 'Results');

    // The paginator's total, "1 – 20 of N", not the rows on screen: the table
    // shows 20 a page, and each pathway also has a hidden row of its found
    // entities, so a row count tops out and does not count pathways. The
    // results table's own paginator: the not-found identifiers below have one
    // too.
    await expect(page.locator('cr-result-tab tr.pathway-row').first()).toBeVisible({
      timeout: 60_000,
    });
    const label = page.locator(
      'cr-result-tab .controls.mat-elevation-z2 .mat-mdc-paginator-range-label'
    );
    const pathways = async () =>
      Number(/of\s+([\d,]+)/.exec(await label.innerText())?.[1]?.replace(/,/g, '') ?? NaN);
    const before = await pathways();
    expect(before, 'pathways before filtering').toBeGreaterThan(20);

    // The FDR slider rather than the Diseases toggle or a species facet: the
    // toggle changes a total the page does not show, and the species facet is
    // disabled for a human gene list because there is nothing to choose between.
    await page.locator('cr-result-tab button:has(mat-icon:text("filter_alt"))').first().click();
    const fdr = page.locator('.mat-mdc-menu-panel input[type="range"]').first();
    await fdr.focus();
    // Arrow keys, because a mat-slider thumb is not filled like an input.
    for (let step = 0; step < 6; step++) await page.keyboard.press('ArrowLeft');
    await expect(fdr, 'the strictest FDR').toHaveValue('0');
    await page.keyboard.press('Escape');

    // Waited for rather than counted after a fixed pause, which a slow
    // re-render could outrun (#321).
    await expect
      .poll(pathways, { message: 'a stricter FDR keeps fewer pathways' })
      .toBeLessThan(before);
    await expect.poll(pathways, { message: 'but not none of them' }).toBeGreaterThan(0);
  });

  test('the result files download', async ({ page }) => {
    await runGeneList(page);
    await openTab(page, 'Download');

    for (const [label, looksRight] of [
      ['CSV Result', (bytes: Buffer) => bytes.toString('utf8', 0, 200).includes(',')],
      // Served gzipped, so check the gzip magic rather than the JSON.
      ['JSON Result', (bytes: Buffer) => bytes[0] === 0x1f && bytes[1] === 0x8b],
    ] as const) {
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 120_000 }),
        page.getByText(label, { exact: true }).click(),
      ]);
      const bytes = readFileSync(await (download as Download).path());
      expect(bytes.length, `${label} size`).toBeGreaterThan(100);
      expect(looksRight(bytes), `${label} content`).toBe(true);
    }
  });

  test('the PDF report is made and followed on the page, then downloads (spec 031)', async ({
    page,
    context,
  }) => {
    // Made in the background by pdf-export (its spec 002): it used to open in a tab of its
    // own that asked again every 10 s and said nothing. Stubbed here, in pdf-export's
    // answers: queued, then being made, then the PDF.
    const answers = [
      { state: 'queued', place: 2 },
      { state: 'making', stage: 'figures', done: 12, total: 40, estimate: 150 },
    ];
    const asked: { accept: string | undefined; prefer: string | undefined }[] = [];
    await context.route('**/AnalysisService/report/**', (route) => {
      const headers = route.request().headers();
      asked.push({ accept: headers['accept'], prefer: headers['prefer'] });
      const status = answers.shift();
      if (status) {
        return route.fulfill({
          status: 202,
          headers: { 'Retry-After': '10', 'Cache-Control': 'no-store' },
          contentType: 'application/json;charset=UTF-8',
          body: JSON.stringify({ code: 202, reason: 'Accepted', messages: [], status }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: { 'Content-Disposition': 'attachment; filename="report.pdf"' },
        body: Buffer.from('%PDF-1.7\n%%EOF\n'),
      });
    });
    await runGeneList(page);
    await openTab(page, 'Download');
    // every request the page makes from here, for where the token goes (SC-006)
    const token = new URL(page.url()).searchParams.get('analysis') ?? '';
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    let tabs = 0;
    context.on('page', () => tabs++);

    const line = page.locator('cr-report-download [role="status"]');
    const clicked = Date.now();
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60_000 }),
      (async () => {
        await page.getByText('PDF Result', { exact: true }).click();
        // the first status within a second (SC-002)
        await expect(line).not.toBeEmpty({ timeout: 1_000 });
        expect(Date.now() - clicked).toBeLessThan(1_500);
      })(),
    ]);
    expect((download as Download).suggestedFilename()).toBe('report.pdf');
    await expect(line).toContainText('Report downloaded');
    // no new tab (SC-001); each request asked for JSON as well as the PDF, held 5 s at most
    expect(tabs).toBe(0);
    expect(asked).toHaveLength(3);
    for (const a of asked) {
      expect(a.accept).toBe('application/pdf, application/json');
      expect(a.prefer).toBe('wait=5');
    }
    // the token went to the site's own origin only (SC-006)
    const origin = new URL(page.url()).origin;
    expect(token).not.toBe('');
    for (const url of requests.filter((u) => u.includes(token))) {
      expect(new URL(url).origin, url).toBe(origin);
    }
  });

  test("the report's statuses are said as they come, and an expired result plainly (spec 031)", async ({
    page,
    context,
  }) => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    await context.route('**/AnalysisService/report/**', async (route) => {
      calls++;
      if (calls === 1) {
        return route.fulfill({
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 202,
            reason: 'Accepted',
            messages: [],
            status: { state: 'making', stage: 'figures', done: 3, total: 10, estimate: 40 },
          }),
        });
      }
      await held;
      return route.fulfill({ status: 410, contentType: 'application/json', body: '{}' });
    });
    await runGeneList(page);
    await openTab(page, 'Download');
    const line = page.locator('cr-report-download [role="status"]');
    await page.getByText('PDF Result', { exact: true }).click();
    await expect(line).toContainText('drawing figures 3 of 10 · about 40 seconds left');
    release();
    await expect(line).toContainText('no longer available');
    await expect(line.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  });

  test("the report's failures are said plainly, with Try again where it helps (spec 031)", async ({
    page,
    context,
  }) => {
    // pdf-export's refusals (its contracts/service.md), one per click: busy, then failed,
    // then the result gone. None is asked again by itself: the reader decides.
    const refusals = [
      { status: 503, headers: { 'Retry-After': '30' } },
      { status: 500, headers: {} },
      { status: 404, headers: {} },
    ];
    let calls = 0;
    await context.route('**/AnalysisService/report/**', (route) => {
      const refusal = refusals[calls++] ?? { status: 410, headers: {} };
      return route.fulfill({
        status: refusal.status,
        headers: refusal.headers,
        contentType: 'application/json;charset=UTF-8',
        body: JSON.stringify({ code: refusal.status, reason: '', messages: [] }),
      });
    });
    await runGeneList(page);
    await openTab(page, 'Download');
    const line = page.locator('cr-report-download [role="status"]');
    const tryAgain = line.getByRole('button', { name: 'Try again' });

    await page.getByText('PDF Result', { exact: true }).click();
    await expect(line).toContainText('The report service is busy. Try again in 30 seconds.');
    await page.waitForTimeout(1_000);
    expect(calls).toBe(1);

    await tryAgain.click();
    await expect(line).toContainText('The report could not be made. Try again, or tell us');
    await page.waitForTimeout(1_000);
    expect(calls).toBe(2);

    await tryAgain.click();
    await expect(line).toContainText("This analysis's results are no longer available.");
    await expect(tryAgain).toHaveCount(0);
    expect(calls).toBe(3);
  });

  test('a report being followed can be cancelled, and one downloaded saved again (spec 031)', async ({
    page,
    context,
  }) => {
    let ready = false;
    let calls = 0;
    await context.route('**/AnalysisService/report/**', async (route) => {
      calls++;
      if (!ready) {
        // pdf-export holds a poll up to its wait; a short hold here keeps the asking slow
        await new Promise((resolve) => setTimeout(resolve, 200));
        return route.fulfill({
          status: 202,
          contentType: 'application/json;charset=UTF-8',
          body: JSON.stringify({
            code: 202,
            reason: 'Accepted',
            messages: [],
            status: { state: 'queued', place: 3 },
          }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: { 'Content-Disposition': 'attachment; filename="report.pdf"' },
        body: Buffer.from('%PDF-1.7\n%%EOF\n'),
      });
    });
    await runGeneList(page);
    await openTab(page, 'Download');
    const line = page.locator('cr-report-download [role="status"]');

    // Cancel: the line empties and the page stops asking (pdf-export keeps making it)
    await page.getByText('PDF Result', { exact: true }).click();
    await expect(line).toContainText('Queued: number 3 in line');
    await line.getByRole('button', { name: 'Cancel' }).click();
    await expect(line).toBeEmpty();
    await page.waitForTimeout(500);
    const atCancel = calls;
    await page.waitForTimeout(1_500);
    expect(calls).toBe(atCancel);

    // Asked again, it is ready; then Download again saves the file kept, without asking
    ready = true;
    const first = page.waitForEvent('download');
    await page.getByText('PDF Result', { exact: true }).click();
    expect((await first).suggestedFilename()).toBe('report.pdf');
    await expect(line).toContainText('Report downloaded');
    const asked = calls;
    const second = page.waitForEvent('download');
    await line.getByRole('button', { name: 'Download again' }).click();
    expect((await second).suggestedFilename()).toBe('report.pdf');
    expect(calls).toBe(asked);
  });

  test('a report asks for the human check first, then is made (spec 031, User Story 4)', async ({
    page,
    context,
  }) => {
    // Without the site's human pass the gateway answers 401 with the check to make; the
    // line shows it (Cloudflare's widget stubbed, solving at once), the token goes to the
    // site's route for a pass, and the report is asked for again.
    const passes: string[] = [];
    let reports = 0;
    await context.route('**/AnalysisService/report/**', (route) => {
      reports += 1;
      if (reports === 1) {
        return route.fulfill({
          status: 401,
          contentType: 'application/json;charset=UTF-8',
          body: JSON.stringify({
            code: 401,
            reason: 'Unauthorized',
            messages: [],
            verify: '/search-answer/verify',
            sitekey: '1x00000000000000000000AA',
          }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: { 'Content-Disposition': 'attachment; filename="report.pdf"' },
        body: Buffer.from('%PDF-1.7\n%%EOF\n'),
      });
    });
    await context.route('**/search-answer/verify', (route) => {
      passes.push(route.request().postData() ?? '');
      return route.fulfill({ status: 204 });
    });
    await page.addInitScript(() => {
      (window as unknown as { turnstile: unknown }).turnstile = {
        render: (el: HTMLElement, options: { callback: (token: string) => void }) => {
          el.textContent = 'stub widget';
          setTimeout(() => options.callback('stub-token'), 300);
          return 'stub';
        },
        reset: () => undefined,
      };
    });
    await runGeneList(page);
    await openTab(page, 'Download');
    const line = page.locator('cr-report-download [role="status"]');
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60_000 }),
      (async () => {
        await page.getByText('PDF Result', { exact: true }).click();
        await expect(line).toContainText('check that you are a person', { timeout: 5_000 });
        await expect(page.locator('cr-report-download .report__check')).toBeVisible();
      })(),
    ]);
    expect((download as Download).suggestedFilename()).toBe('report.pdf');
    await expect(line).toContainText('Report downloaded');
    expect(passes).toEqual([JSON.stringify({ captchaToken: 'stub-token' })]);
    expect(reports).toBe(2);
  });

  test('species comparison overlays the pathways', async ({ page }) => {
    await page.goto('/PathwayBrowser?analysisTab=species');
    await page.getByText('M. musculus').first().click({ timeout: READY });
    await page.getByRole('button', { name: /^Next$/ }).click();

    await expect(page).toHaveURL(/[?&]analysis=/, { timeout: READY });
    await expect(page.locator(BADGE).first()).toBeVisible({ timeout: READY });
    expect((await page.locator(BADGE).count()) > 5, 'pathways carrying a comparison').toBe(true);
  });

  test('tissue distribution overlays the pathways', async ({ page }) => {
    await page.goto('/PathwayBrowser?analysisTab=tissue');
    // One tissue, so the analysis is the same request every run. This used to
    // press "add all" as well, which moves the tissues across on a timer, and
    // Next went while it was still going -- a different request each time.
    await page.getByText('Colon', { exact: true }).click({ timeout: READY });
    const next = page.getByRole('button', { name: /^Next$/ });
    await expect(next).toBeEnabled();
    await next.click();

    await expect(page.locator(BADGE).first()).toBeVisible({ timeout: READY });
    // Held open until the result has finished arriving. Ending the moment the
    // badge showed closed the page mid-response, so the recording stored the
    // result and the hierarchy as failed requests, and a replay served them as
    // failures -- the test then passed or failed on timing alone.
    await page.waitForLoadState('networkidle');
  });

  // The form kept two @angular/animations bindings after that package was
  // removed. Production builds ignore them; development builds -- which this
  // suite runs -- threw NG05105 each time a tissue arrived in the selection and
  // stopped updating the view, so it arrived but Next never enabled.
  test('choosing tissues raises no errors, in either direction', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.goto('/PathwayBrowser?analysisTab=tissue');
    const [available, selected] = [
      page.locator('.tissue-list').nth(0),
      page.locator('.tissue-list').nth(1),
    ];
    await available.getByText('Colon', { exact: true }).click({ timeout: READY });
    await expect(selected.getByText('Colon', { exact: true })).toBeVisible();
    await available.getByText('Liver', { exact: true }).click();
    // And one back.
    await selected.getByText('Colon', { exact: true }).click();
    await expect(available.getByText('Colon', { exact: true })).toBeVisible();
    await expect(selected.getByText('Liver', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Next$/ })).toBeEnabled();
    expect(errors.filter((e) => /NG0|synthetic/i.test(e))).toEqual([]);
  });

  // Dropping a tissue moved it in the page without telling the form: the
  // arrays changed in place, so the selection never counted as made, and the
  // stepper would not move on to the analysis.
  test('a dragged tissue counts as chosen', async ({ page }) => {
    // Reaching the last step submits the analysis. Held unanswered: this is
    // about the stepper, and an answered submission moves the form past the
    // step this looks for.
    await page.route('**/AnalysisService/identifiers/url**', () => {});
    await page.goto('/PathwayBrowser?analysisTab=tissue');
    const [available, selected] = [
      page.locator('.tissue-list').nth(0),
      page.locator('.tissue-list').nth(1),
    ];
    const colon = available.getByText('Colon', { exact: true });
    await colon.waitFor({ timeout: READY });
    // The drag follows what the page shows, not the clock. The panel can still
    // be opening when the drag begins, moving the lists down under the
    // pointer: a target measured once, before the drag, was then the heading
    // above the selected list, and the drop went nowhere (CI, Nov 2026).
    const centre = async (target: Locator) => {
      const box = await target.boundingBox();
      if (!box) throw new Error('not on screen');
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    // CDK starts a drag once the pointer has moved a few pixels, which its
    // preview shows. Pressed again, on Colon as it is now, until it has.
    const preview = page.locator('.cdk-drag-preview');
    await expect(async () => {
      await page.mouse.up();
      // The list scrolls, and Colon starts below its fold.
      await colon.scrollIntoViewIfNeeded();
      const start = await centre(colon);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(start.x + 10, start.y + 10, { steps: 5 });
      await expect(preview).toHaveText('Colon', { timeout: 500 });
    }).toPass({ timeout: READY });
    // Over the selected list as it is now; measured again until CDK places the
    // tissue in it, which its placeholder shows.
    await expect(async () => {
      const over = await centre(selected);
      await page.mouse.move(over.x, over.y, { steps: 10 });
      await expect(selected.locator('.cdk-drag-placeholder')).toBeAttached({ timeout: 500 });
    }).toPass({ timeout: READY });
    await page.mouse.up();
    await expect(preview).toHaveCount(0);
    await expect(selected.getByText('Colon', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: /^Next$/ }).click();
    await expect(page.getByRole('button', { name: 'See results' })).toBeVisible();
  });
});

test.describe('Analysis summary', () => {
  test.describe.configure({ timeout: 6 * 60 * 1000 });

  /** Answers every summary request with text naming which request it was, in Markdown. */
  async function stubSummaries(page: Page) {
    let asked = 0;
    await page.route('**/analysis-summary', async (route) => {
      asked += 1;
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body:
          'event: start\ndata: {"release": "98", "analysis_type": "OVERREPRESENTATION", "disclosure": "aggregate"}\n\n' +
          `event: token\ndata: {"text": "Summary number ${asked}. It is **in bold**."}\n\n` +
          'event: done\ndata: {"state": "summarised"}\n\n',
      });
    });
  }

  // The service holding a summary is a singleton; the panel showing it is
  // destroyed whenever the analysis form opens. The first fix compared tokens
  // inside the panel, so the fresh panel under the second result had nothing to
  // compare with and showed the first result's summary above it.
  test('a summary never appears above a different result, and can be closed', async ({ page }) => {
    await stubSummaries(page);
    await runGeneList(page);
    await openTab(page, 'Results');
    await page.getByRole('button', { name: 'Summarise this result' }).click({ timeout: 60_000 });
    await expect(page.getByText('Summary number 1.')).toBeVisible({ timeout: 30_000 });
    // The model writes Markdown; shown as text, its bold arrived as stars (#1358).
    const prose = page.locator('cr-analysis-summary .prose');
    await expect(prose.locator('strong')).toHaveText('in bold');
    await expect(prose).toHaveText('Summary number 1. It is in bold.');
    const first = new URL(page.url()).searchParams.get('analysis');

    // A second analysis, in the same page, through the form.
    await page.getByRole('button', { name: 'Analyze' }).click();
    // The form reopens on its last step; the data is two steps back.
    await page.getByRole('tab', { name: /Data/ }).click({ timeout: READY });
    await page.getByRole('button', { name: 'UniProt IDs' }).click({ timeout: READY });
    await page.getByRole('button', { name: /^Next$/ }).click();
    // With interactors, so the request differs from the first by URL: the
    // recordings keep no request bodies, and two submissions to one URL would
    // replay as the same result.
    const interactors = page.locator('.card-checkbox', { hasText: 'IntAct interactors' });
    await interactors.click();
    await expect(interactors).toHaveClass(/\bchecked\b/);
    await page.getByRole('button', { name: /^Next$/ }).click();
    await expect
      .poll(() => new URL(page.url()).searchParams.get('analysis'), { timeout: READY })
      .not.toBe(first);
    await expect(page.locator(BADGE).first()).toBeVisible({ timeout: READY });
    await openTab(page, 'Results');

    await expect(page.locator('cr-result-tab')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Summary number 1.')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Summarise this result' })).toBeVisible();

    await page.getByRole('button', { name: 'Summarise this result' }).click();
    await expect(page.getByText('Summary number 2.')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Close summary' }).click();
    await expect(page.getByText('Summary number 2.')).toHaveCount(0);
    // Closing leaves the results where they were, and the offer to summarise.
    await expect(page.getByRole('columnheader', { name: /Entities FDR/i })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Summarise this result' })).toBeVisible();
  });
});

/**
 * A summary service that cannot find the result (#1484). It looks a token up in
 * an Analysis Service of its own, which need not be this site's; only this
 * site's can say the result has expired, and re-running it is offered only then.
 */
test.describe('A summary of a result the summary service cannot find', () => {
  test.describe.configure({ timeout: 6 * 60 * 1000 });

  async function summaryEnds(page: Page, state: string, holds: number) {
    await page.route('**/analysis-summary', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: `event: done\ndata: {"state": "${state}"}\n\n`,
      })
    );
    // This site's own Analysis Service, asked whether it holds the result:
    // slow on purpose, so whatever the panel shows while it waits is seen.
    await page.route('**/AnalysisService/token/*/resources', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await route.fulfill({ status: holds, contentType: 'application/json', body: '[]' });
    });
  }

  test('is not called expired while this site holds it', async ({ page }) => {
    await summaryEnds(page, 'gone', 200);
    await runGeneList(page);
    await openTab(page, 'Results');
    // Watched from before the click: "removed" must never be shown, not even
    // while the check is out, rather than be gone by the time it is looked for.
    const summarise = page.getByRole('button', { name: 'Summarise this result' });
    await summarise.waitFor({ timeout: 60_000 });
    await page.evaluate(() => {
      const seen = window as { sawExpired?: boolean };
      seen.sawExpired = false;
      new MutationObserver(() => {
        if (/earlier release|Run the analysis again/.test(document.body.innerText))
          seen.sawExpired = true;
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await summarise.click();
    const panel = page.locator('cr-analysis-summary');
    await expect(panel.getByText(/summary service cannot read it/)).toBeVisible({
      timeout: 30_000,
    });
    expect(await page.evaluate(() => (window as { sawExpired?: boolean }).sawExpired)).toBe(false);
  });

  test('that has expired opens the analysis form where the reader is', async ({ page }) => {
    await summaryEnds(page, 'gone', 410);
    await runGeneList(page);
    await openTab(page, 'Results');
    const before = new URL(page.url());
    await page.getByRole('button', { name: 'Summarise this result' }).click({ timeout: 60_000 });
    // By its text: it was a link, and what it does is what is under test.
    await page.getByText('Run the analysis again').click({ timeout: 30_000 });
    // The form, in this page: it was a link to the old browser's address,
    // which opened the pathway browser's front page and no form.
    await expect(page.getByRole('button', { name: 'Analyze' })).toHaveAttribute(
      'aria-expanded',
      'true',
      { timeout: READY }
    );
    await expect(page.getByRole('tab', { name: 'Qualitative Pathway Enrichment' })).toBeVisible();
    const after = new URL(page.url());
    expect(after.pathname).toBe(before.pathname);
    expect(after.hash).toBe('');
    expect(after.searchParams.get('analysisTab')).toBe('qualitative');
  });
});

test.describe('Continuing a summary in the chat', () => {
  test.describe.configure({ timeout: 6 * 60 * 1000 });

  // The chat opens on the summary the reader saw, at the tier they saw it, in a
  // new tab -- so the results stay put and a follow-up question has context.
  test('opens the chat on this summary, in a new tab', async ({ page, context }) => {
    let summarised: unknown = null;
    await page.route('**/analysis-summary', (route) => {
      summarised = bodyOf(route.request())?.['token'];
      return route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body:
          'event: start\ndata: {"release": "98", "analysis_type": "OVERREPRESENTATION", "disclosure": "aggregate"}\n\n' +
          'event: token\ndata: {"text": "A summary to continue."}\n\n' +
          'event: done\ndata: {"state": "summarised"}\n\n',
      });
    });
    let minted: Record<string, unknown> | null = null;
    await page.route('**/chat-handoff', async (route) => {
      minted = bodyOf(route.request());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ path: '/chat/guest/#handoff=sum456', expires_in: 900 }),
      });
    });
    await context.route('**/chat/guest/**', (route) =>
      route.fulfill({ status: 200, body: 'chat' })
    );

    await runGeneList(page);
    await openTab(page, 'Results');
    await page.getByRole('button', { name: 'Summarise this result' }).click({ timeout: 60_000 });
    const continueButton = page.getByRole('button', { name: 'Continue in chat' });
    await expect(continueButton).toBeVisible({ timeout: 30_000 });

    const [tab] = await Promise.all([context.waitForEvent('page'), continueButton.click()]);
    await expect.poll(() => tab.url()).toMatch(/\/chat\/guest\/#handoff=sum456$/);
    // The chat finds the summary by its token, so the handoff must name the
    // analysis exactly as the summary request did.
    expect(summarised).toBeTruthy();
    expect(minted).toEqual({ kind: 'analysis', token: summarised, disclosure: 'aggregate' });
  });
});

test.describe('Continuing a summary after the person-check lapsed', () => {
  test.describe.configure({ timeout: 6 * 60 * 1000 });

  // The check lasts thirty minutes. Past that the handoff is refused, and
  // summarising again from this page's cache would not bring the check back --
  // so the reader looped. The challenge has to come up where they are.
  test('brings up the check instead of a dead end', async ({ page, context }) => {
    let summaries = 0;
    await page.route('**/analysis-summary', (route) => {
      summaries += 1;
      return summaries === 1
        ? route.fulfill({
            status: 200,
            contentType: 'text/event-stream',
            body:
              'event: start\ndata: {"release": "98", "analysis_type": "OVERREPRESENTATION", "disclosure": "aggregate"}\n\n' +
              'event: token\ndata: {"text": "A summary to continue."}\n\n' +
              'event: done\ndata: {"state": "summarised"}\n\n',
          })
        : route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify({
              sitekey: '1x00000000000000000000AA',
              verify: '/search-answer/verify',
            }),
          });
    });
    await page.route('**/chat-handoff', (route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: '{"reason": "stale_human"}',
      })
    );
    // Cloudflare's widget is stubbed, never loaded: this is about our loop, and
    // a request to them has no recording, so replay would refuse it.
    await page.addInitScript(() => {
      (window as unknown as { turnstile: unknown }).turnstile = {
        render: (el: HTMLElement) => {
          el.textContent = 'stub widget';
          return 'stub';
        },
      };
    });

    await runGeneList(page);
    await openTab(page, 'Results');
    await page.getByRole('button', { name: 'Summarise this result' }).click({ timeout: 60_000 });
    const continueButton = page.getByRole('button', { name: 'Continue in chat' });
    await expect(continueButton).toBeVisible({ timeout: 30_000 });
    await Promise.all([context.waitForEvent('page'), continueButton.click()]);

    // The check itself, where the reader is -- it replaces the summary while
    // the summary is asked for again.
    await expect(page.locator('cr-analysis-summary .challenge')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/One quick check that you are a person/)).toBeVisible();
    expect(summaries).toBe(2);
  });
});

test.describe('A result that cannot be loaded', () => {
  test.describe.configure({ timeout: 3 * 60 * 1000 });

  // It used to vanish: the token was dropped from the address and nothing was
  // said. Beta's quantitative analyses ended there, because ReactomeGSA writes
  // them to a different Analysis Service from the one beta reads.
  test('says so, instead of showing nothing', async ({ page }) => {
    await page.route('**/AnalysisService/token/**', (route) =>
      route.fulfill({ status: 410, contentType: 'application/json', body: '{"code":410}' })
    );
    await page.goto('/PathwayBrowser/R-HSA-109582?analysis=MjAyNjA5MjUxMjAwMDBfMQ%3D%3D');
    await expect(page.getByText(/analysis result is not available on this server/)).toBeVisible({
      timeout: READY,
    });
    await expect(page).not.toHaveURL(/[?&]analysis=/);
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await expect(page.getByText(/analysis result is not available on this server/)).toHaveCount(0);
  });
});
