import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './support/backend';
import type { Locator, Page } from '@playwright/test';
import { DESKTOP, PHONES, SMALL_PHONE, expectNoOverflow, phone } from './support/phone';

// Spec 034, User Story 7, T031 (FR-028): on a phone the analysis form's four
// types are a strip across the top, in place of a column of pictures that took
// a third of the screen; each type's description is one sentence and "More
// about this", in place of two columns of text a word or two wide. The form
// opens so from the top bar's Analyse (T023). At 1280 px nothing changes.
// The data step (T032): the table the screen's width under one toolbar
// (Import, Paste, Clear, Export), a long list's first rows and "N more rows",
// the examples as chips under it; the species as chips, the tissue lists one
// above the other. The options and the footer are T033's; the GSA form T034's.

const LOAD = 90_000;
/** Cell Cycle Checkpoints: a diagram. */
const DIAGRAM = 'R-HSA-69620';

/** The four types: the strip's name, the address's, the title, and the text. */
const TYPES = [
  {
    tab: 'Qualitative',
    param: 'qualitative',
    title: 'Qualitative Entity Enrichment Analysis',
    summary:
      'Enrichment analysis is a statistical test that determines whether certain Reactome ' +
      'pathways are over-represented (enriched) in the submitted data.',
    /** From the text that "More about this" shows. */
    more: 'numerical data associated to those names',
  },
  {
    tab: 'Quantitative',
    param: 'quantitative',
    title: 'Quantitative Entity Enrichment Analysis (Reactome GSA)',
    summary:
      'Quantitative enrichment analysis (ReactomeGSA) identifies pathways whose overall ' +
      'activity changes significantly between experimental conditions or sample groups.',
    more: 'transcriptomics, proteomics, or single-cell experiments',
  },
  {
    tab: 'Species',
    param: 'species',
    title: 'Species comparison analysis',
    summary:
      'Species comparison analysis helps identify conserved pathway patterns across species.',
    more: 'projected onto human pathways',
  },
  {
    tab: 'Tissue',
    param: 'tissue',
    title: 'Tissue expression overview',
    summary:
      'The tissue expression overview displays baseline expression levels of pathway-related ' +
      'proteins across a range of healthy human tissues, based on data from the Human Protein ' +
      'Atlas (HPA).',
    more: 'In which tissues is this pathway typically active',
  },
] as const;

type Type = (typeof TYPES)[number];

// Each test boots the Pathway Browser.
test.describe.configure({ timeout: 3 * 60 * 1000 });

const form = (page: Page) => page.locator('cr-analysis-form');
/** The types' tab header: its tabs, not the steppers' (also tabs) under it. */
const header = (page: Page) => form(page).locator('.container > mat-tab-group > mat-tab-header');
const strip = (page: Page) => header(page).locator('.mat-mdc-tab-label-container');
const tabs = (page: Page) => header(page).getByRole('tab');
const tab = (page: Page, name: string) =>
  header(page).getByRole('tab', { name: new RegExp(`^${name}\\b`) });
/** The shown type's panel, and its header (the GSA form has headers of its own). */
const panel = (page: Page) => form(page).locator('.mat-mdc-tab-body-active');
const typeHeader = (page: Page) => panel(page).locator('.mat-mdc-tab-body-content > * > .header');
const summary = (page: Page) => typeHeader(page).locator('.summary');
const description = (page: Page) => typeHeader(page).locator('.description');
const more = (page: Page) => typeHeader(page).getByRole('button', { name: 'More about this' });

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The box of a part on the screen; it fails the test if it has none. */
async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${locator.toString()} has no box`);
  return box;
}

/** The form, opened on a type by the address, as a link to it opens it. */
async function openForm(page: Page, type: Type) {
  await page.goto(`/PathwayBrowser/${DIAGRAM}?analysisTab=${type.param}`);
  await expect(page.locator('.dropdown:has(cr-analysis-form)')).toHaveClass(/\bopen\b/, {
    timeout: LOAD,
  });
  await expect(panel(page).getByText(type.title, { exact: true })).toBeVisible({ timeout: LOAD });
}

/** A tab lies whole inside the strip's visible part. */
async function expectInStrip(page: Page, name: string) {
  await expect
    .poll(async () => {
      const shown = await boxOf(strip(page));
      const box = await boxOf(tab(page, name));
      return box.x >= shown.x - 0.5 && box.x + box.width <= shown.x + shown.width + 0.5;
    }, `${name} in the strip's visible part`)
    .toBe(true);
}

/**
 * The parts of the form a reader sees, by name: the strip's tabs, and the shown
 * type's title, its sentence or its full text, "More about this", and its
 * steps. None of them contains another.
 */
async function parts(page: Page): Promise<{ name: string; box: Box }[]> {
  const found: { name: string; box: Box }[] = [];
  const add = async (name: string, locator: Locator) => {
    for (const [i, one] of (await locator.all()).entries()) {
      if (await one.isVisible()) found.push({ name: `${name} ${i + 1}`, box: await boxOf(one) });
    }
  };
  await add('tab', tabs(page));
  await add('title', typeHeader(page).locator('.title'));
  await add('sentence', summary(page));
  await add('paragraph', description(page).locator('> div'));
  await add('More about this', more(page));
  const step = panel(page).locator('.mat-horizontal-stepper-content-current');
  if ((await panel(page).locator('.stepper').count()) === 0) {
    // The GSA form, T034's: its steps one box.
    await add('the steps', panel(page).locator('.form-wrapper').first());
    return found;
  }
  // The data step's own parts (T032), each a box of its own.
  await add('step header', panel(page).locator('.mat-horizontal-stepper-header-container'));
  await add('toolbar button', step.locator('.phone-toolbar button'));
  await add('table', step.locator('reactome-table'));
  await add('more rows', step.locator('button.more-rows'));
  await add('paste hint', step.locator('.paste-hint'));
  await add('examples title', step.locator('.example-chips .title'));
  await add('examples hint', step.locator('.example-chips .example-hint'));
  await add('example chip', step.locator('.example-chips .chip'));
  await add('comparison', step.locator('.center-grid'));
  await add('species', step.locator('.species-button:not(.center-grid)'));
  await add('list caption', step.locator('.list-caption'));
  await add('tissue', step.locator('.tissue-box'));
  await add('tissue control', step.locator('.phone-controls button'));
  await add('step button', step.locator('.stepper-controls button'));
  return found;
}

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

/**
 * Nothing overlaps, nothing is off the screen's sides, the page does not scroll
 * sideways. Polled: a newly picked type's panel slides in from the side.
 */
async function expectLaidOut(page: Page, what: string) {
  const width = page.viewportSize()?.width ?? 0;
  await expect
    .poll(
      async () => {
        const found = await parts(page);
        return {
          enough: found.length > 5,
          overlapping: overlapping(found),
          sideways: found
            .filter(({ name }) => !name.startsWith('tab'))
            .filter(({ box }) => box.x < -0.5 || box.x + box.width > width + 0.5)
            .map(({ name }) => name),
        };
      },
      { message: `${what}: parts that overlap or are off the screen's sides` }
    )
    .toEqual({ enough: true, overlapping: [], sideways: [] });
  const shown = await boxOf(strip(page));
  expect(shown.x, `${what}: the strip on the screen`).toBeGreaterThanOrEqual(0);
  expect(shown.x + shown.width, `${what}: the strip on the screen`).toBeLessThanOrEqual(width);
  await expectNoOverflow(page, `${what}: the page scrolls sideways`);
}

/** The top bar's ⋮ menu's Analyse, which opens the form and closes it again. */
async function analyse(page: Page) {
  await page.locator('.phone-bar').getByRole('button', { name: 'More actions' }).tap();
  await page.getByRole('menu').getByRole('menuitem', { name: 'Analyse' }).tap();
}

for (const { name: screen, use } of PHONES) {
  test.describe(screen, () => {
    test.use(use);

    test('the types are a strip of four, each a touch target, each selectable', async ({
      page,
    }) => {
      // Tissue, last, asked for by the address: scrolled into the strip.
      await openForm(page, TYPES[3]);
      const all = tabs(page);
      await expect(all).toHaveCount(4);
      await expect(header(page).getByRole('tablist')).toBeVisible();
      await expect(tab(page, 'Tissue')).toHaveAttribute('aria-selected', 'true');
      await expectInStrip(page, 'Tissue');

      // One row across the top, under the top bar's height, each a finger's target.
      const first = await boxOf(all.first());
      for (const [i, one] of (await all.all()).entries()) {
        const box = await boxOf(one);
        expect(box.y, `tab ${i + 1} in the strip's row`).toBe(first.y);
        expect(box.height, `tab ${i + 1}, a touch target`).toBeGreaterThanOrEqual(44);
        expect(box.width, `tab ${i + 1}, a touch target`).toBeGreaterThanOrEqual(44);
      }
      const title = await boxOf(typeHeader(page).locator('.title'));
      expect(title.y, 'the type under the strip').toBeGreaterThanOrEqual(first.y + first.height);

      // Each type, tapped: selected, in view in the strip, and its form shown.
      for (const type of TYPES) {
        await tab(page, type.tab).tap();
        await expect(tab(page, type.tab)).toHaveAttribute('aria-selected', 'true');
        await expectInStrip(page, type.tab);
        await expect(panel(page).getByText(type.title, { exact: true })).toBeVisible();
        await expectNoOverflow(page);
      }
    });

    test('the strip from the keyboard: arrows move along it, Enter picks', async ({ page }) => {
      await openForm(page, TYPES[0]);
      await tab(page, 'Qualitative').focus();
      for (const type of TYPES.slice(1)) {
        await page.keyboard.press('ArrowRight');
        await expect(tab(page, type.tab)).toBeFocused();
        await expectInStrip(page, type.tab);
      }
      await page.keyboard.press('Enter');
      await expect(tab(page, 'Tissue')).toHaveAttribute('aria-selected', 'true');
      await expect(panel(page).getByText(TYPES[3].title, { exact: true })).toBeVisible();
    });

    test('closed and opened again, the strip shows the selected type', async ({ page }) => {
      await openForm(page, TYPES[0]);
      // The keyboard on Tissue, Qualitative still selected, then the form closed.
      await tab(page, 'Qualitative').focus();
      for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
      await expect(tab(page, 'Tissue')).toBeFocused();
      await expectInStrip(page, 'Tissue');
      const dropdown = page.locator('.dropdown:has(cr-analysis-form)');
      await analyse(page);
      await expect(dropdown).not.toHaveClass(/\bopen\b/);
      await analyse(page);
      await expect(dropdown).toHaveClass(/\bopen\b/);
      await expect(tab(page, 'Qualitative')).toHaveAttribute('aria-selected', 'true');
      await expectInStrip(page, 'Qualitative');
    });

    test('each type is one sentence, and More about this shows its full text', async ({ page }) => {
      await openForm(page, TYPES[0]);
      for (const type of TYPES) {
        await tab(page, type.tab).tap();
        await expect(panel(page).getByText(type.title, { exact: true })).toBeVisible();
        await expect(summary(page)).toHaveText(type.summary);
        // The full text closed: neither its later sentences nor its two columns shown.
        await expect(panel(page).getByText(type.more)).toBeHidden();
        const button = more(page);
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        const controls = await button.getAttribute('aria-controls');
        expect(controls, 'the button names the text it shows').toBeTruthy();
        expect((await boxOf(button)).height, 'a touch target').toBeGreaterThanOrEqual(44);

        await button.tap();
        await expect(button).toHaveAttribute('aria-expanded', 'true');
        await expect(panel(page).getByText(type.more)).toBeVisible();
        await expect(panel(page).locator(`[id="${controls ?? ''}"]`)).toContainText(type.more);
        // In its place, not beside it: the sentence goes, the text is one column.
        await expect(summary(page)).toHaveCount(0);
        await expect(description(page)).toHaveCSS('column-count', '1');
        await expectNoOverflow(page);

        await button.tap();
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        await expect(panel(page).getByText(type.more)).toBeHidden();
      }
    });

    test("the form opens from the top bar's Analyse, the strip under the bar", async ({ page }) => {
      await page.goto(`/PathwayBrowser/${DIAGRAM}`);
      const bar = page.locator('.phone-bar');
      await expect(bar).toBeVisible({ timeout: LOAD });
      await analyse(page);
      await expect(page.locator('.dropdown:has(cr-analysis-form)')).toHaveClass(/\bopen\b/);

      await expect(tab(page, 'Qualitative')).toHaveAttribute('aria-selected', 'true');
      await expect(summary(page)).toHaveText(TYPES[0].summary);
      await expect(more(page)).toBeVisible();
      // The strip below the bar, the whole width, with nothing over it.
      const barHeight = (await boxOf(bar)).height;
      await expect
        .poll(
          async () => Math.abs((await boxOf(strip(page))).y - barHeight),
          'the strip under the bar'
        )
        .toBeLessThan(1);
      const id = await tab(page, 'Qualitative').getAttribute('id');
      await expect
        .poll(async () => {
          const box = await boxOf(tab(page, 'Qualitative'));
          return page.evaluate(
            ({ x, y }) => document.elementFromPoint(x, y)?.closest('[role="tab"]')?.id ?? null,
            { x: box.x + box.width / 2, y: box.y + box.height / 2 }
          );
        }, 'the tab, not something over it')
        .toBe(id);
      await expectNoOverflow(page);
    });
  });
}

/** The shown type's data step, its first. */
const dataStep = (page: Page) => panel(page).locator('.mat-horizontal-stepper-content-current');
const toolbar = (page: Page) => dataStep(page).getByRole('toolbar', { name: 'Table' });
const table = (page: Page) => dataStep(page).locator('reactome-table');
/** A cell of the table, by column and row, as the table numbers them. */
const cell = (page: Page, x: number, y: number) => table(page).locator(`td[x="${x}"][y="${y}"]`);
const moreRows = (page: Page) => dataStep(page).locator('button.more-rows');

/** An example list's rows of data, as the table reads them: up to the first empty one. */
function exampleRows(id: string): string[] {
  const text = readFileSync(
    join(
      __dirname,
      '..',
      'projects/pathway-browser/src/assets/data/analysis-examples',
      `${id}.tsv`
    ),
    'utf8'
  );
  const lines = text.split(/\r?\n/).slice(1);
  const empty = lines.findIndex((line) => (line.split('\t')[0] ?? '').trim() === '');
  return (empty === -1 ? lines : lines.slice(0, empty)).map((line) => line.split('\t')[0] ?? '');
}

/** Thirty identifiers, a line each, as a list copied from elsewhere ends. */
const THIRTY = Array.from({ length: 30 }, (_, i) => `GENE${i + 1}`);
const PASTED = THIRTY.join('\n') + '\n';

/** The table holds the list, its first cells in order. */
async function expectFirstCells(page: Page, values: readonly string[]) {
  for (const [i, value] of values.slice(0, 5).entries()) {
    await expect(cell(page, 1, i + 1)).toHaveText(value);
  }
}

for (const { name: screen, use } of PHONES) {
  test.describe(`${screen}: the data step`, () => {
    test.use(use);

    test('the table the full width under one toolbar, the examples as chips under it', async ({
      page,
    }) => {
      await openForm(page, TYPES[0]);
      const buttons = toolbar(page).getByRole('button');
      await expect(buttons).toHaveText([/Import/, /Paste/, /Clear/, /Export/]);
      const step = await boxOf(dataStep(page).locator('.data-input'));
      const first = await boxOf(buttons.first());
      for (const [i, one] of (await buttons.all()).entries()) {
        const box = await boxOf(one);
        expect(box.y, `toolbar button ${i + 1} in the toolbar's row`).toBe(first.y);
        expect(box.height, `toolbar button ${i + 1}, a touch target`).toBeGreaterThanOrEqual(44);
        expect(box.width, `toolbar button ${i + 1}, a touch target`).toBeGreaterThanOrEqual(44);
      }
      // The table the step's width, under the toolbar.
      const shown = await boxOf(table(page));
      expect(shown.width, 'the table the width of the step').toBeGreaterThanOrEqual(step.width - 2);
      expect(shown.y, 'the table under the toolbar').toBeGreaterThanOrEqual(first.y + first.height);

      // The examples as chips under the table, each label whole, each a finger's target.
      const chips = dataStep(page).locator('.example-chips').getByRole('button');
      await expect(chips).toHaveText([
        'UniProt IDs',
        'Gene Name',
        'Gene NCBI/Entrez',
        'ChEBI IDs',
        'KEGG IDs',
        'Microarray',
        'Metabolomics',
        'Cancer Gene Census',
        'Tissue Expression',
      ]);
      for (const [i, chip] of (await chips.all()).entries()) {
        const box = await boxOf(chip);
        expect(box.y, `chip ${i + 1} under the table`).toBeGreaterThanOrEqual(
          shown.y + shown.height
        );
        expect(box.height, `chip ${i + 1}, a touch target`).toBeGreaterThanOrEqual(44);
        expect(
          await chip.evaluate((e) => e.scrollWidth <= e.clientWidth),
          `chip ${i + 1}'s label whole`
        ).toBe(true);
      }
      // The desktop's column of examples and row of controls are not drawn.
      await expect(dataStep(page).locator('.data-example-column, .table-controls')).toHaveCount(0);
      await expectNoOverflow(page);
    });

    test('an example chip loads its list, shown as its first rows and "N more rows"', async ({
      page,
    }) => {
      await openForm(page, TYPES[0]);
      const rows = exampleRows('gene-name');
      await expect(moreRows(page)).toHaveCount(0);
      await dataStep(page)
        .locator('.example-chips')
        .getByRole('button', { name: 'Gene Name' })
        .tap();
      await expectFirstCells(page, rows);
      const button = moreRows(page);
      await expect(button).toHaveText(`${rows.length - 5} more rows`);
      await expect(button).toHaveAttribute('aria-expanded', 'false');
      const controls = await button.getAttribute('aria-controls');
      await expect(page.locator(`[id="${controls ?? ''}"]`)).toHaveCount(1);
      expect((await boxOf(button)).height, 'a touch target').toBeGreaterThanOrEqual(44);

      // The first five rows shown, and the sixth under the table's edge.
      const closed = await boxOf(table(page));
      const fifth = await boxOf(cell(page, 1, 5));
      expect(fifth.y + fifth.height, 'the fifth row shown whole').toBeLessThanOrEqual(
        closed.y + closed.height + 0.5
      );
      const sixth = await cell(page, 1, 6).boundingBox();
      if (sixth)
        expect(sixth.y, 'the sixth row not shown').toBeGreaterThanOrEqual(
          closed.y + closed.height - 0.5
        );

      // Tapped: the rest, the page scrolling rather than the table -- up to
      // 200 rows, past which a list this long scrolls inside the table.
      await button.tap();
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      await expect(button).toHaveText('Show the first 5 rows');
      const opened = await boxOf(table(page));
      expect(opened.height, 'the table as high as the list, to 200 rows').toBeGreaterThanOrEqual(
        (Math.min(rows.length + 1, 200) + 1) * 25
      );
      // Each row drawn to the last shown, not only those near the top.
      const shownRows = Math.min(rows.length, 200);
      const last = cell(page, 1, shownRows);
      await expect(last).toHaveText(rows[shownRows - 1] ?? '');
      const row = await boxOf(last);
      expect(row.y + row.height, 'the last shown row inside the table').toBeLessThanOrEqual(
        opened.y + opened.height
      );
      await button.tap();
      await expect(button).toHaveText(`${rows.length - 5} more rows`);
      expect((await boxOf(table(page))).height).toBe(closed.height);
      await expectNoOverflow(page);
    });

    test('Import, Paste, Clear and Export do what the desktop does', async ({ page, context }) => {
      await openForm(page, TYPES[0]);
      const next = dataStep(page).getByRole('button', { name: 'Next' });
      await expect(next).toBeDisabled();

      // Import: a file into the table, its first line the column's name.
      await toolbar(page)
        .locator('input[type="file"]')
        .setInputFiles({
          name: 'list.tsv',
          mimeType: 'text/tab-separated-values',
          buffer: Buffer.from(['#Mine', 'TP53', 'BAX', 'EGFR'].join('\n')),
        });
      await expectFirstCells(page, ['TP53', 'BAX', 'EGFR']);
      await expect(table(page).locator('th[x="1"][y="0"]')).toHaveText('#Mine');
      await expect(next).toBeEnabled();
      await expect(moreRows(page)).toHaveCount(0);

      // Export: the table as a file, as the desktop's Export table gives it.
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        toolbar(page).getByRole('button', { name: 'Export' }).tap(),
      ]);
      expect(download.suggestedFilename()).toBe('reactome-analysis-data.tsv');
      expect(readFileSync(await download.path(), 'utf8')).toBe('#Mine\nTP53\nBAX\nEGFR');

      // Clear: an empty table, nothing to go on with.
      await toolbar(page).getByRole('button', { name: 'Clear' }).tap();
      await expect(cell(page, 1, 1)).toHaveText('');
      await expect(next).toBeDisabled();

      // Paste: the clipboard's lines from the first cell down, the count right.
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      const older = Array.from({ length: 32 }, (_, i) => `OLD${i + 1}`);
      await page.evaluate((text) => navigator.clipboard.writeText(text), older.join('\n'));
      await toolbar(page).getByRole('button', { name: 'Paste' }).tap();
      await expectFirstCells(page, older);
      await expect(moreRows(page)).toHaveText('27 more rows');
      await expect(next).toBeEnabled();
      // Again, at the selection the first paste left: the thirty over the first
      // thirty, and the line break that ends them blanking nothing under them.
      await page.evaluate((text) => navigator.clipboard.writeText(text), PASTED);
      await toolbar(page).getByRole('button', { name: 'Paste' }).tap();
      await expectFirstCells(page, THIRTY);
      await expect(dataStep(page).locator('.paste-hint')).toBeEmpty();
      await moreRows(page).tap();
      await expect(cell(page, 1, 30)).toHaveText('GENE30');
      await expect(cell(page, 1, 31)).toHaveText('OLD31');
      await expect(moreRows(page)).toHaveText('Show the first 5 rows');
      await moreRows(page).tap();
      await expect(moreRows(page)).toHaveText('27 more rows');

      // An empty clipboard pastes nothing, and says so.
      await page.evaluate(() => navigator.clipboard.writeText(''));
      await toolbar(page).getByRole('button', { name: 'Paste' }).tap();
      await expect(dataStep(page).locator('.paste-hint')).toHaveText(/no text/);
      await expect(cell(page, 1, 1)).toHaveText('GENE1');
      await expect(moreRows(page)).toHaveText('27 more rows');
      await expectNoOverflow(page);
    });

    test("Paste, where the clipboard cannot be read: the table's own paste", async ({ page }) => {
      // As a browser that refuses the page the clipboard does.
      await page.addInitScript(() => {
        navigator.clipboard.readText = () =>
          Promise.reject(new DOMException('Read permission denied.', 'NotAllowedError'));
      });
      await openForm(page, TYPES[0]);
      await toolbar(page).getByRole('button', { name: 'Paste' }).tap();
      await expect(dataStep(page).locator('.paste-hint')).toContainText('choose Paste');
      // The first cell selected, its input focused: where the phone's menu pastes.
      const input = table(page).locator('input.flying-rename');
      await expect(input).toBeFocused();
      await input.evaluate((element, text) => {
        const data = new DataTransfer();
        data.setData('text', text);
        element.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
        );
      }, PASTED);
      await expectFirstCells(page, THIRTY);
      await expect(moreRows(page)).toHaveText('25 more rows');
    });

    test('the species as chips, a tap choosing one as a click does', async ({ page }) => {
      await openForm(page, TYPES[2]);
      const chips = dataStep(page).locator('.species-button:not(.center-grid)');
      await expect(chips.first()).toBeVisible({ timeout: LOAD });
      const banner = await boxOf(dataStep(page).locator('.center-grid'));
      for (const [i, chip] of (await chips.all()).entries()) {
        const box = await boxOf(chip);
        expect(box.y, `species ${i + 1} under the comparison`).toBeGreaterThanOrEqual(
          banner.y + banner.height
        );
        expect(box.height, `species ${i + 1}, a touch target`).toBeGreaterThanOrEqual(44);
        const name = chip.locator('.species-name');
        expect(
          // The lines its text is laid out on, not the boxes of its element.
          await name.evaluate((e) => {
            const range = document.createRange();
            range.selectNodeContents(e);
            return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
          }),
          `species ${i + 1}'s name on one line`
        ).toBe(1);
        expect(
          await chip.evaluate((e) => e.scrollWidth <= e.clientWidth),
          `species ${i + 1}'s name inside its chip`
        ).toBe(true);
        const named = await boxOf(name);
        expect(
          named.x + named.width,
          `species ${i + 1}'s name inside its chip`
        ).toBeLessThanOrEqual(box.x + box.width);
      }
      const next = dataStep(page).getByRole('button', { name: 'Next' });
      await expect(next).toBeDisabled();
      const chosen = chips.nth(1);
      const name = (await chosen.locator('.species-name').textContent())?.trim() ?? '';
      await chosen.tap();
      await expect(chosen).toHaveClass(/\bselected\b/);
      await expect(dataStep(page).locator('.center-grid')).toContainText(name);
      await expect(next).toBeEnabled();
      await chosen.tap();
      await expect(chosen).not.toHaveClass(/\bselected\b/);
      await expectNoOverflow(page);
    });

    test('the tissue lists one above the other, each its first rows and "N more rows"', async ({
      page,
    }) => {
      await openForm(page, TYPES[3]);
      const available = dataStep(page).locator('#available-tissues');
      const selected = dataStep(page).locator('#selected-tissues');
      const caption = dataStep(page).locator('#available-tissues-caption');
      await expect(caption).toBeVisible({ timeout: LOAD });
      const total = Number(/\((\d+)\)/.exec((await caption.textContent()) ?? '')?.[1]);
      expect(total, 'tissues to choose from').toBeGreaterThan(5);
      await expect(available).toHaveAccessibleName(`Available tissues (${total})`);

      // The first five, and how many more, the second list under the first.
      await expect(available.locator('.tissue-box')).toHaveCount(5);
      const more = moreRows(page).first();
      await expect(more).toHaveText(`${total - 5} more rows`);
      expect((await boxOf(selected)).y, 'the chosen under the rest').toBeGreaterThan(
        (await boxOf(available)).y + (await boxOf(available)).height
      );
      await more.tap();
      await expect(available.locator('.tissue-box')).toHaveCount(total);
      await more.tap();
      await expect(available.locator('.tissue-box')).toHaveCount(5);

      // A tap moves a tissue, as a click does; Select all and Unselect all move them all.
      const first = (await available.locator('.tissue-box').first().textContent())?.trim() ?? '';
      await available.locator('.tissue-box').first().tap();
      await expect(selected.locator('.tissue-box')).toHaveText([first]);
      await expect(dataStep(page).getByRole('button', { name: 'Next' })).toBeEnabled();
      await dataStep(page).getByRole('button', { name: 'Select all', exact: true }).tap();
      await expect(dataStep(page).locator('#selected-tissues-caption')).toHaveText(
        `Selected tissues (${total})`
      );
      await expect(selected.locator('.tissue-box')).toHaveCount(5);
      await expect(moreRows(page)).toHaveText([`${total - 5} more rows`]);
      await dataStep(page).getByRole('button', { name: 'Unselect all', exact: true }).tap();
      await expect(caption).toHaveText(`Available tissues (${total})`);
      await expectNoOverflow(page);
    });
  });
}

test.describe('a 320 px phone: nothing overlaps', () => {
  test.use(phone(SMALL_PHONE));

  test('the strip, each type, closed and opened', async ({ page }) => {
    await openForm(page, TYPES[0]);
    for (const type of TYPES) {
      await tab(page, type.tab).tap();
      await expect(panel(page).getByText(type.title, { exact: true })).toBeVisible();
      await expectLaidOut(page, `${type.tab}, closed`);
      await more(page).tap();
      await expect(panel(page).getByText(type.more)).toBeVisible();
      await expectLaidOut(page, `${type.tab}, opened`);
    }
  });
});

test.describe('1280 px: unchanged', () => {
  test.use(DESKTOP);

  test('the data steps as they were: the examples beside the table, the lists side by side', async ({
    page,
  }) => {
    await openForm(page, TYPES[0]);
    await expect(
      dataStep(page).locator('.phone-toolbar, .example-chips, button.more-rows')
    ).toHaveCount(0);
    await expect(dataStep(page).locator('.table-controls').getByRole('button')).toHaveText([
      /Import table/,
      /Clear/,
      /Export table/,
    ]);
    const column = await boxOf(dataStep(page).locator('.data-example-column'));
    const tableBox = await boxOf(table(page));
    expect(column.x, 'the examples beside the table').toBeGreaterThanOrEqual(
      tableBox.x + tableBox.width
    );
    // A long list scrolls inside the table, as before: no "N more rows".
    await dataStep(page)
      .locator('.data-example-column')
      .getByRole('button', { name: 'Gene Name' })
      .click();
    await expect(cell(page, 1, 1)).toHaveText(exampleRows('gene-name')[0] ?? '');
    await expect(moreRows(page)).toHaveCount(0);

    await tab(page, 'Tissue').click();
    // Read by class, as main's build has them, not by the ids a phone's lists added.
    const available = dataStep(page).locator('.tissue-list').first();
    await expect(available.locator('.tissue-box').first()).toBeVisible({ timeout: LOAD });
    await expect(
      dataStep(page).locator('.list-caption, .phone-controls, button.more-rows')
    ).toHaveCount(0);
    const right = await boxOf(dataStep(page).locator('.tissue-list').last());
    expect(right.x, 'the lists side by side').toBeGreaterThan((await boxOf(available)).x);
    expect(await available.locator('.tissue-box').count()).toBeGreaterThan(5);
  });

  test('the types a column of pictures, each description in full', async ({ page }) => {
    await openForm(page, TYPES[0]);
    const all = tabs(page);
    await expect(all).toHaveCount(4);
    // One above another down the side, each with its picture and its caption.
    let below = -1;
    const first = await boxOf(all.first());
    for (const [i, one] of (await all.all()).entries()) {
      const box = await boxOf(one);
      expect(box.x, `tab ${i + 1} in the column`).toBe(first.x);
      expect(box.y, `tab ${i + 1} under the one before`).toBeGreaterThan(below);
      below = box.y;
      await expect(one.locator('.analysis-type-icon svg')).toBeVisible();
      await expect(one.getByText('Pathway Enrichment')).toBeVisible();
    }
    for (const type of TYPES) {
      await tab(page, type.tab).click();
      await expect(panel(page).getByText(type.title, { exact: true })).toBeVisible();
      await expect(panel(page).getByText(type.more)).toBeVisible();
      await expect(description(page)).toHaveCSS('column-count', '2');
      await expect(summary(page)).toHaveCount(0);
      await expect(more(page)).toHaveCount(0);
    }
  });
});
