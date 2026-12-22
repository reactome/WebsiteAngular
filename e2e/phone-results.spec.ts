import { test, expect } from './support/backend';
import type { Locator, Page, Response } from '@playwright/test';
import { DESKTOP, PHONES, SMALL_PHONE, expectNoOverflow, phone } from './support/phone';
import { isArray, isRecord } from './support/json';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

// Spec 034, User Story 8, T035 (FR-030): on a phone an analysis's results are
// a ranked list under a line saying what was run and what it found: each row
// its rank, the pathway's name, the FDR and "N of M found", in the table's
// order. The overview picture is behind a List / Overview switch, an
// "FDR ≤ 0.05" chip filters the list, and the paginator is under the last
// row, not over the rows. A row's tap selects the pathway, as the table row's
// click does, and shows it in the overview; a second tap, or "Open the
// pathway", opens it, as the row's double-click does. At 1280 px the table is
// as it was.
//
// T035a: the summary's "N of M identifiers found" is the analysis gateway's
// count, asked for once; the phone never downloads the identifier mapping it
// is counted from, and the desktop asks for neither.

const LOAD = 90_000;
/**
 * A 20-gene analysis, made on beta for analysis-results-layout.spec.ts: 564
 * pathways matched, every one of the 20 genes found.
 */
const ANALYSIS = 'MjAyNjExMjQwMzQzMDRfMTM%3D';
const RESULTS = `/PathwayBrowser/?analysis=${ANALYSIS}`;

// Each test boots the Pathway Browser and waits for the overview to draw.
test.describe.configure({ timeout: 3 * 60 * 1000 });

interface Answered {
  name: string;
  stId: string;
  fdr: number;
  found: number;
  total: number;
}

/** The analysis's answer, as the page got it: its pathways in the order given. */
async function answered(response: Response): Promise<Answered[]> {
  const body: unknown = await response.json();
  const pathways = isRecord(body) && isArray(body['pathways']) ? body['pathways'] : [];
  return pathways.filter(isRecord).map((pathway) => {
    const entities = isRecord(pathway['entities']) ? pathway['entities'] : {};
    return {
      name: String(pathway['name']),
      stId: String(pathway['stId']),
      fdr: Number(entities['fdr']),
      found: Number(entities['found']),
      total: Number(entities['total']),
    };
  });
}

/** The analysis gateway's count of the identifiers found (spec 034, T035a). */
const COUNTS = /\/AnalysisService\/token\/[^/?]+\/counts\/TOTAL(\?|$)/;
/** The identifier mapping, which the phone once downloaded to count. */
const MAPPING = /\/mapping\.csv(\?|$)/;

/** Every request the page makes from now on, by URL. */
function requested(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (request) => urls.push(request.url()));
  return urls;
}

const HAR_DIR = path.join(__dirname, 'har');
const ANSWER = /\/AnalysisService\/token\/[^/?]+(\?|$)/;

/** The analysis's answer as these tests recorded it. */
function recordedAnswer(): Record<string, unknown> {
  for (const name of readdirSync(HAR_DIR)) {
    if (!name.startsWith('phone-results--') || !name.endsWith('.har')) continue;
    const har: unknown = JSON.parse(readFileSync(path.join(HAR_DIR, name), 'utf8'));
    const log = isRecord(har) && isRecord(har['log']) ? har['log'] : {};
    for (const entry of isArray(log['entries']) ? log['entries'].filter(isRecord) : []) {
      const request = isRecord(entry['request']) ? entry['request'] : {};
      const response = isRecord(entry['response']) ? entry['response'] : {};
      const content = isRecord(response['content']) ? response['content'] : {};
      const file = content['_file'];
      if (!ANSWER.test(String(request['url'])) || typeof file !== 'string') continue;
      const body: unknown = JSON.parse(readFileSync(path.join(HAR_DIR, file), 'utf8'));
      if (isRecord(body)) return body;
    }
  }
  throw new Error("no recorded copy of the analysis's answer");
}

/**
 * The analysis's answer with its pathways the other way round: the service
 * sends them in FDR order already, so a list that kept the answer's order
 * would pass for one sorted.
 */
async function answerReversed(page: Page) {
  const body = recordedAnswer();
  const pathways = isArray(body['pathways']) ? body['pathways'] : [];
  await page.route(ANSWER, (route) =>
    route.fulfill({ json: { ...body, pathways: [...pathways].reverse() } })
  );
}

/** The results, opened on a phone, and the analysis's answer they were made from. */
async function openResults(page: Page): Promise<Answered[]> {
  const answer = page.waitForResponse((response) => ANSWER.test(response.url()), { timeout: LOAD });
  await page.goto(RESULTS);
  const pathways = await answered(await answer);
  await expect(rows(page).first()).toBeVisible({ timeout: LOAD });
  return pathways;
}

const tab = (page: Page) => page.locator('cr-result-tab');
const rows = (page: Page) => tab(page).locator('.phone-row');
const summary = (page: Page) => tab(page).locator('.phone-summary');
const chip = (page: Page) => tab(page).getByRole('button', { name: 'FDR ≤ 0.05' });
const paginator = (page: Page) => tab(page).locator('mat-paginator');
const range = (page: Page) => paginator(page).locator('.mat-mdc-paginator-range-label');
const detailsPanel = (page: Page) => page.locator('#bottom-panel');
const overview = (page: Page) => page.locator('cr-reacfoam');

/** The box of a part on the screen; it fails the test if it has none. */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${locator.toString()} has no box`);
  return box;
}

type Box = { x: number; y: number; width: number; height: number };

/** Where two parts overlap, by more than rounding. */
function overlapping(parts: { name: string; box: Box }[]): string[] {
  const found: string[] = [];
  for (const [i, a] of parts.entries()) {
    for (const b of parts.slice(i + 1)) {
      const across =
        Math.min(a.box.x + a.box.width, b.box.x + b.box.width) - Math.max(a.box.x, b.box.x);
      const down =
        Math.min(a.box.y + a.box.height, b.box.y + b.box.height) - Math.max(a.box.y, b.box.y);
      if (across > 0.5 && down > 0.5) found.push(`${a.name} and ${b.name}`);
    }
  }
  return found;
}

/** Each part of the list a locator finds, named, with its box. */
async function boxes(locator: Locator, name: string) {
  const found: { name: string; box: Box }[] = [];
  for (const [i, part] of (await locator.all()).entries()) {
    const box = await part.boundingBox();
    if (box && box.width > 0 && box.height > 0) found.push({ name: `${name} ${i + 1}`, box });
  }
  return found;
}

/** The share of the split under the top bar the details panel has, 0 to 1. */
function panelShare(page: Page): Promise<number> {
  return detailsPanel(page).evaluate((panel) => {
    const split = panel.parentElement?.getBoundingClientRect().height ?? 0;
    return split ? panel.getBoundingClientRect().height / split : 0;
  });
}

/** The pathways' count the paginator gives: "1 – 20 of 564" is 564. */
async function listed(page: Page): Promise<number> {
  const label = await range(page).innerText();
  return Number(/of\s+([\d,]+)/.exec(label)?.[1]?.replace(/,/g, '') ?? NaN);
}

for (const { name, use } of PHONES) {
  test.describe(name, () => {
    test.use(use);

    test('the results are a ranked list under a line of what was run', async ({ page }) => {
      await answerReversed(page);
      const urls = requested(page);
      const pathways = await openResults(page);

      // What was run and what it found, before the rows: the gateway's count,
      // asked once, and no identifier mapping downloaded to count.
      await expect(summary(page)).toContainText('Overrepresentation analysis');
      await expect(tab(page).locator('.phone-found')).toHaveText('20 of 20 identifiers found');
      expect(urls.filter((url) => COUNTS.test(url))).toHaveLength(1);
      expect(urls.filter((url) => MAPPING.test(url))).toEqual([]);
      await expect(summary(page)).toContainText(`${pathways.length} pathways matched`);
      expect((await boxOf(summary(page))).y).toBeLessThan((await boxOf(rows(page).first())).y);

      // The rows: rank, name, FDR and found of total, in the table's order
      // (sort-rows.ts: FDR ascending, ties in the answer's order).
      const ranked = [...pathways].sort((a, b) => a.fdr - b.fdr).slice(0, 20);
      expect(pathways[0]?.stId, 'the answer in another order').not.toBe(ranked[0]?.stId);
      await expect(rows(page)).toHaveCount(20);
      for (const [i, pathway] of ranked.entries()) {
        const row = rows(page).nth(i);
        await expect(row.locator('.phone-rank')).toHaveText(String(i + 1));
        await expect(row.locator('.phone-name')).toHaveText(pathway.name);
        await expect(row.locator('.phone-fdr')).toContainText('FDR');
        await expect(row.locator('.phone-found-of')).toHaveText(
          `${pathway.found} of ${pathway.total} found`
        );
      }

      // Rows, and every control, at least 44 px tall for a finger.
      const targets = [
        ...(await rows(page).locator('.phone-row-main').all()),
        ...(await rows(page).locator('.expand-button').all()),
        ...(await tab(page).locator('.phone-controls').getByRole('radio').all()),
        chip(page),
        tab(page).getByRole('button', { name: 'Filters' }),
        ...(await paginator(page).getByRole('button').all()),
      ];
      for (const target of targets) {
        const box = await boxOf(target);
        expect(box.height, `${target.toString()} for a finger`).toBeGreaterThanOrEqual(44);
      }
      await expectNoOverflow(page);
    });

    test('none found says what to check', async ({ page }) => {
      // The recorded analysis found every identifier; an answer of none found
      // is the gateway's for a list of the wrong identifier type.
      await page.route(COUNTS, (route) => route.fulfill({ json: { found: 0, notFound: 20 } }));
      await openResults(page);
      await expect(tab(page).locator('.phone-found')).toHaveText(
        '0 of 20 identifiers found. Check the identifier type'
      );
      await expectNoOverflow(page);
    });

    test('a failed count leaves the count out, and the rest of the line', async ({ page }) => {
      await page.route(COUNTS, (route) =>
        route.fulfill({ status: 502, json: { code: 502, reason: 'Bad Gateway', messages: [] } })
      );
      const pathways = await openResults(page);
      await expect(summary(page)).toContainText(`${pathways.length} pathways matched`);
      await expect(tab(page).locator('.phone-found')).toHaveCount(0);
    });

    test('the switch shows the overview, and the list again', async ({ page }) => {
      await openResults(page);
      // The list first, filling the screen under the top bar.
      await expect(tab(page).getByRole('radio', { name: 'List' })).toHaveAttribute(
        'aria-checked',
        'true'
      );
      await expect.poll(() => panelShare(page)).toBeGreaterThan(0.95);

      await tab(page).getByRole('radio', { name: 'Overview' }).tap();
      await expect(tab(page).getByRole('radio', { name: 'Overview' })).toHaveAttribute(
        'aria-checked',
        'true'
      );
      await expect.poll(() => panelShare(page)).toBeLessThan(0.6);
      await expect
        .poll(async () => (await overview(page).boundingBox())?.height ?? 0)
        .toBeGreaterThan(150);
      // And drawn: the overview was made while the list left it no height,
      // which FoamTree refuses, so it stayed blank.
      await expect(overview(page).locator('.container canvas').first()).toBeVisible();

      await tab(page).getByRole('radio', { name: 'List' }).tap();
      await expect.poll(() => panelShare(page)).toBeGreaterThan(0.95);
    });

    test('the FDR chip leaves the significant pathways, and the paginator follows the rows', async ({
      page,
    }) => {
      const pathways = await openResults(page);
      await expect.poll(() => listed(page)).toBe(pathways.length);

      await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
      await chip(page).tap();
      await expect(chip(page)).toHaveAttribute('aria-pressed', 'true');
      // The desktop's FDR filter at 0.05: the same address, the same rows.
      await expect(page).toHaveURL(/[?&]fdrFilter=0\.05(&|$)/);
      const significant = pathways.filter((pathway) => pathway.fdr <= 0.05).length;
      expect(significant, 'the chip leaves fewer').toBeLessThan(pathways.length);
      await expect.poll(() => listed(page)).toBe(significant);

      // In the list's flow: under the last row, over none of them.
      const last = await boxOf(rows(page).last());
      const under = await boxOf(paginator(page));
      expect(under.y, 'the paginator under the last row').toBeGreaterThanOrEqual(
        last.y + last.height - 0.5
      );
      expect(
        overlapping([...(await boxes(rows(page), 'row')), { name: 'paginator', box: under }])
      ).toEqual([]);

      // The next page goes on counting.
      await paginator(page).getByRole('button', { name: 'Next page' }).tap();
      await expect(rows(page).first().locator('.phone-rank')).toHaveText('21');

      await chip(page).tap();
      await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
      await expect.poll(() => listed(page)).toBe(pathways.length);
    });

    test("a row's tap selects its pathway, and a second opens it", async ({ page }) => {
      const pathways = await openResults(page);
      // The first: Transcriptional Regulation by TP53, an illustration.
      const first = [...pathways].sort((a, b) => a.fdr - b.fdr)[0];
      if (!first) throw new Error('no pathways');
      const row = rows(page).first();

      // The table row's click: the pathway selected, in the address too; and
      // the overview, where it is shown.
      await row.locator('.phone-row-main').tap();
      await expect(page).toHaveURL(new RegExp(`[?&]select=${first.stId}(&|$)`));
      await expect(row).toHaveClass(/selected/);
      await expect(row.locator('.phone-row-main')).toHaveAttribute('aria-current', 'true');
      await expect.poll(() => panelShare(page)).toBeLessThan(0.6);
      await expect(page).toHaveURL(/\/PathwayBrowser\/?\?/);

      // The row's double-click: the pathway opened, the analysis kept.
      await expect(row.getByRole('button', { name: 'Open the pathway' })).toBeVisible();
      await row.locator('.phone-row-main').tap();
      await expect(page).toHaveURL(
        new RegExp(`/PathwayBrowser/${first.stId}\\?.*analysis=${ANALYSIS}`)
      );
    });

    test('"Open the pathway" from the list shows the pathway, not the list over it', async ({
      page,
    }) => {
      await openResults(page);
      const row = rows(page).first();
      await row.locator('.phone-row-main').tap();
      await tab(page).getByRole('radio', { name: 'List' }).tap();
      await expect.poll(() => panelShare(page)).toBeGreaterThan(0.95);
      await row.getByRole('button', { name: 'Open the pathway' }).tap();
      await expect(page).toHaveURL(/\/PathwayBrowser\/R-HSA-\d+\?/);
      await expect.poll(() => panelShare(page)).toBeLessThan(0.6);
    });

    test("a row's matches open under it", async ({ page }) => {
      await openResults(page);
      const row = rows(page).first();
      const expand = row.locator('.expand-button');
      await expect(expand).toHaveAttribute('aria-expanded', 'false');
      await expand.tap();
      await expect(expand).toHaveAttribute('aria-expanded', 'true');
      const found = row.locator('.phone-found li');
      await expect(found.first()).toBeVisible({ timeout: LOAD });
      await expect(found.first().locator('.phone-found-id')).not.toBeEmpty();
      // A list the screen's width, not a table wider than it.
      await expect(row.locator('table')).toHaveCount(0);
      await expectNoOverflow(page);
    });
  });
}

/**
 * At 320 px, the groups of parts that must not overlap: the summary and the
 * controls; each row's rank, name, FDR, found of total, matches button and
 * identifiers; the paginator's range and buttons. All measured at one moment.
 * Each group's overlaps, and any part off the screen's sides.
 */
function laidOut(page: Page): Promise<{ overlapping: string[]; sideways: string[] }> {
  return tab(page).evaluate((root) => {
    const named = (scope: Element, selector: string, name: string) =>
      [...scope.querySelectorAll(selector)]
        .map((element, i) => ({ name: `${name} ${i + 1}`, box: element.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && box.height > 0);
    const groups = [
      [
        ...named(root, '.phone-summary', 'summary'),
        ...named(root, '.phone-controls mat-button-toggle', 'view'),
        ...named(root, '.phone-chip', 'FDR chip'),
        ...named(root, '.phone-filters', 'filters'),
      ],
      ...[...root.querySelectorAll('.phone-row')].map((row, i) => [
        ...named(row, '.phone-rank', `row ${i + 1} rank`),
        ...named(row, '.phone-name', `row ${i + 1} name`),
        ...named(row, '.phone-fdr', `row ${i + 1} FDR`),
        ...named(row, '.phone-found-of', `row ${i + 1} found of`),
        ...named(row, '.expand-button', `row ${i + 1} matches`),
        ...named(row, '.phone-found li', `row ${i + 1} identifier`),
      ]),
      [
        ...named(root, '.mat-mdc-paginator-range-label', 'range'),
        ...named(root, 'mat-paginator button', 'page button'),
      ],
    ];
    const overlapping: string[] = [];
    for (const parts of groups) {
      for (const [i, a] of parts.entries()) {
        for (const b of parts.slice(i + 1)) {
          const across = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
          const down = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
          if (across > 0.5 && down > 0.5) overlapping.push(`${a.name} and ${b.name}`);
        }
      }
    }
    const width = document.documentElement.clientWidth;
    const sideways = groups
      .flat()
      .filter(({ box }) => box.left < -0.5 || box.right > width + 0.5)
      .map(({ name }) => name);
    return { overlapping, sideways };
  });
}

test.describe('a 320 px phone: nothing overlaps', () => {
  test.use(phone(SMALL_PHONE));

  test('the summary, the controls, the rows and the paginator', async ({ page }) => {
    await openResults(page);
    await expect(summary(page)).toContainText('20 of 20 identifiers found');
    await rows(page).first().locator('.expand-button').tap();
    await expect(rows(page).first().locator('.phone-found li').first()).toBeVisible({
      timeout: LOAD,
    });
    // Measured at one moment, and polled: a row's matches scroll it into view
    // smoothly as they arrive, and parts measured one by one meanwhile were
    // measured at different scrolls.
    await expect
      .poll(() => laidOut(page), { message: "parts that overlap or are off the screen's sides" })
      .toEqual({ overlapping: [], sideways: [] });
    await expectNoOverflow(page);
  });

  test('the longer line of none found', async ({ page }) => {
    await page.route(COUNTS, (route) => route.fulfill({ json: { found: 0, notFound: 20 } }));
    await openResults(page);
    await expect(summary(page)).toContainText('Check the identifier type');
    await expect
      .poll(() => laidOut(page), { message: "parts that overlap or are off the screen's sides" })
      .toEqual({ overlapping: [], sideways: [] });
    await expectNoOverflow(page);
  });
});

test.describe('a desktop', () => {
  test.use(DESKTOP);

  test('the results are the table, as they were', async ({ page }) => {
    const urls = requested(page);
    await page.goto(RESULTS);
    const table = tab(page).locator('table#result-table');
    await expect(table).toBeVisible({ timeout: LOAD });
    await expect(table.getByRole('columnheader', { name: /Entities FDR/ })).toBeVisible();
    await expect(tab(page).locator('.header')).toContainText('Overrepresentation analysis results');
    await expect(tab(page).locator('.controls mat-paginator')).toBeVisible();
    await expect(tab(page).locator('.phone-head, .phone-rows')).toHaveCount(0);
    // The panel at an analysis's share, under the overview: not the phone's list.
    await expect(overview(page)).toBeVisible();
    await expect.poll(() => panelShare(page)).toBeLessThan(0.6);
    // The summary's count is the phone's alone.
    expect(urls.filter((url) => COUNTS.test(url) || MAPPING.test(url))).toEqual([]);
  });
});
