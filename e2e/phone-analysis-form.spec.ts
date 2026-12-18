import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './support/backend';
import type { Locator, Page } from '@playwright/test';
import {
  DESKTOP,
  PHONE,
  PHONES,
  SMALL_PHONE,
  bottomEdge,
  expectBottomInView,
  expectNoOverflow,
  phone,
} from './support/phone';
import { answerGsaExample } from './support/gsa';

// Spec 034, User Story 7, T031 (FR-028): on a phone the analysis form's four
// types are a strip across the top, in place of a column of pictures that took
// a third of the screen; each type's description is one sentence and "More
// about this", in place of two columns of text a word or two wide. The form
// opens so from the top bar's Analyse (T023). At 1280 px nothing changes.
// The data step (T032): the table the screen's width under one toolbar
// (Import, Paste, Clear, Export), a long list's first rows and "N more rows",
// the examples as chips under it; the species as chips, the tissue lists one
// above the other. The options step (T033): a note on what will be analysed and
// the options as cards one above the other, each a switch, its sentence and its
// explanation behind "Explanation"; Previous, Close and Next stuck to the
// visible bottom on every step, and each step's name whole in the steps'
// header. The GSA form (T034): its steps the screen's width, the same footer,
// the steps' names under their numbers, and its guided tour back on a phone.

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
    more: 'numerical data associated with those names',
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
/** The shown type's form: on a phone, what scrolls (T031). */
const scroller = (page: Page) => panel(page).locator('.mat-mdc-tab-body-content > *');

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
  await add('tour button', typeHeader(page).locator('.title-row button'));
  const step = panel(page).locator('.mat-horizontal-stepper-content-current');
  if ((await panel(page).locator('.stepper').count()) === 0) {
    // The GSA form's own (T034): its steps' header, each step's parts, and
    // its footer.
    await add('step header', panel(page).locator('.mat-horizontal-stepper-header-container'));
    await add('step heading', step.locator('h1'));
    await add('method', step.locator('gsa-method'));
    await add('dataset', step.locator('gsa-dataset-form'));
    await add('add dataset', step.getByRole('button', { name: 'Add Dataset' }));
    await add('options', step.locator('gsa-options'));
    await add('analysis', step.locator('gsa-analysis'));
    // In the footer, over what scrolls under it, as its buttons are.
    await add(`${FOOTER}'s note`, step.locator('.footer-note'));
    await add(FOOTER, step.locator('.stepper-controls button'));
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
  // The options step's own (T033).
  await add('analysed note', step.locator('.analysed-note'));
  await add('option switch', step.locator('.option-switch'));
  await add('option sentence', step.locator('.option-sentence'));
  await add('explanation button', step.locator('.explanation-toggle'));
  await add('explanation', step.locator('.option-card .explanation'));
  await add(FOOTER, step.locator('.stepper-controls button'));
  return found;
}

/** The step's Previous, Close and Next, in `parts`: stuck over what scrolls under them. */
const FOOTER = 'step button';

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
        // Measured from the form's top: what has scrolled up out of it is
        // under the strip, cut off, not over it.
        await scroller(page).evaluate((form) => form.scrollTo(0, 0));
        const found = await parts(page);
        // The footer stays at the visible bottom (T033) and the form scrolls
        // under it: its buttons are held apart from each other here, and from
        // the rest below, with the form scrolled to its end.
        const footer = found.filter(({ name }) => name.startsWith(FOOTER));
        const rest = found.filter(({ name }) => !name.startsWith(FOOTER));
        return {
          enough: found.length > 5,
          overlapping: [...overlapping(rest), ...overlapping(footer)],
          sideways: found
            .filter(({ name }) => !name.startsWith('tab'))
            .filter(({ box }) => box.x < -0.5 || box.x + box.width > width + 0.5)
            .map(({ name }) => name),
        };
      },
      { message: `${what}: parts that overlap or are off the screen's sides` }
    )
    .toEqual({ enough: true, overlapping: [], sideways: [] });
  await expect
    .poll(
      async () => {
        await scroller(page).evaluate((form) => form.scrollTo(0, form.scrollHeight));
        const found = await parts(page);
        const footer = found.filter(({ name }) => name.startsWith(FOOTER));
        return found
          .filter(({ name }) => !name.startsWith(FOOTER))
          .flatMap((part) => footer.flatMap((button) => overlapping([part, button])));
      },
      { message: `${what}: scrolled to the end, parts still under the footer` }
    )
    .toEqual([]);
  await scroller(page).evaluate((form) => form.scrollTo(0, 0));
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

/** Qualitative's two options: the switch's name, on or off at first, the sentence and the explanation. */
const OPTIONS = [
  {
    name: 'Project to Human',
    on: true,
    sentence: 'All non-human identifiers are converted to their human equivalents',
    explanation: [
      'Every species has its own set of identifiers (genes, proteins, chemicals, mRNA, etc.).',
      'Reactome curates human pathways and infers their existence in other species using ' +
        'orthology information from the PANTHER knowledge base.',
      'When this option is selected, all non-human identifiers in your sample are mapped to ' +
        'their human equivalents before the analysis is performed.',
    ],
  },
  {
    name: 'Include Interactors',
    on: false,
    sentence: 'IntAct interactors are used to increase the analysis background',
    explanation: [
      'Selecting this option will take interactors into account when performing the analysis.',
      'Only gene symbols, chemical names and UniProt or ChEBI identifiers can be used to ' +
        'identify interactors.',
      'Curated entities and interactor backgrounds may overlap (e.g. entities can interact ' +
        'with themselves (dimers) or with other entities in the diagram).',
      'The analysis result uses the union of both backgrounds. Entities in the overlapping ' +
        'area are only counted once.',
    ],
  },
] as const;

/** The shown step's Previous, Close and Next. */
const footer = (page: Page) => dataStep(page).locator('.stepper-controls');
/** The shown type's step header, by its name. */
const stepHeader = (page: Page, name: string) =>
  panel(page).getByRole('tab', { name: new RegExp(`\\b${name}\\b`) });

/**
 * Taps a control in the form as a finger does: the form scrolled to bring it to
 * its middle, then a tap at the control's centre, which must be the control's
 * and not something over it. Not `locator.tap()`: that scrolls the control
 * into view through every ancestor first, the Pathway Browser's own
 * `overflow: hidden` ones too, which a finger cannot do, and which moves the
 * whole form up the screen.
 */
async function tapInForm(control: Locator) {
  await tapWhereItIs(control, true);
}

/**
 * Taps a control at its centre, where it is on the screen (the footer's
 * buttons, the strip's tabs), or, `inForm`, with the form scrolled first to
 * bring it to the form's middle.
 */
async function tapWhereItIs(control: Locator, inForm = false) {
  await expect(control).toBeVisible();
  // A step slides in from the side: its finite animations finished first (a
  // spinner's endless one is not waited for), then the control polled until it
  // is under the finger and in the same place twice running, so the tap does
  // not land where it was a frame ago (review of 17 Dec 2026).
  await control.evaluate((element) =>
    Promise.all(
      element.ownerDocument
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined))
    )
  );
  let point = { x: 0, y: 0 };
  let before = '';
  await expect
    .poll(async () => {
      if (inForm)
        await control.evaluate((element) => {
          const form = element.closest('.mat-mdc-tab-body-content > *');
          if (!form) throw new Error('not in a form');
          const at = element.getBoundingClientRect();
          const shown = form.getBoundingClientRect();
          form.scrollTop += at.top + at.height / 2 - (shown.top + shown.height / 2);
        });
      const box = await boxOf(control);
      point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const here = JSON.stringify(box);
      const still = here === before;
      before = here;
      const under = await control.evaluate(
        (element, { x, y }) => element.contains(document.elementFromPoint(x, y)),
        point
      );
      return still && under;
    }, `${control.toString()} under the finger, still, nothing over it`)
    .toBe(true);
  await control.page().touchscreen.tap(point.x, point.y);
}

/** Qualitative's options step, the Gene Name example its data. */
async function openOptions(page: Page, chips = '.example-chips') {
  await openForm(page, TYPES[0]);
  await dataStep(page).locator(chips).getByRole('button', { name: 'Gene Name' }).click();
  await expectFirstCells(page, exampleRows('gene-name'));
  const next = footer(page).getByRole('button', { name: 'Next' });
  await expect(next).toBeEnabled();
  await next.click();
  await expect(stepHeader(page, 'Options')).toHaveAttribute('aria-selected', 'true');
}

/**
 * The shown step's footer at the bottom of what is visible: its bottom edge in
 * view and at the visible bottom (not above it), with the form at its top, half
 * way and at its end. `scrolls`: the form is longer than the screen, so the
 * three are three places (a step that fits is checked where it is).
 */
async function expectFooterAtBottom(page: Page, what: string, scrolls = true) {
  const extent = () => scroller(page).evaluate((form) => form.scrollHeight - form.clientHeight);
  // Polled: an opened list's rows are laid out after the tap that opens it.
  if (scrolls)
    await expect.poll(extent, `${what}: the form longer than the screen`).toBeGreaterThan(100);
  const end = await extent();
  for (const [where, y] of [
    ['top', 0],
    ['middle', end / 2],
    ['end', end],
  ] as const) {
    await scroller(page).evaluate((form, to) => form.scrollTo(0, to), y);
    const message = `${what}, the form scrolled to its ${where}`;
    await expectBottomInView(footer(page), `${message}: the footer's bottom edge in view`);
    await expect
      .poll(async () => {
        const { bottom, limit } = await bottomEdge(footer(page));
        return Math.round(limit - bottom);
      }, `${message}: the footer at the visible bottom`)
      .toBe(0);
  }
  await scroller(page).evaluate((form) => form.scrollTo(0, 0));
  // Each button's words whole: three share a 320 px screen. Read from its
  // words' own lines (the button's box holds Material's wider touch target).
  for (const button of await footer(page).getByRole('button').all()) {
    const name = (await button.textContent())?.trim() ?? '';
    const words = await button.locator('.mdc-button__label').evaluate((label) => {
      const range = document.createRange();
      range.selectNodeContents(label);
      const lines = [...range.getClientRects()];
      const box = label.closest('button')?.getBoundingClientRect();
      return {
        lines: new Set(lines.map((r) => Math.round(r.top))).size,
        inside:
          box !== undefined &&
          lines.every((r) => r.left >= box.left - 0.5 && r.right <= box.right + 0.5),
      };
    });
    expect(words, `${what}: "${name}" whole in its button, on one line`).toEqual({
      lines: 1,
      inside: true,
    });
  }
}

/** The steps' header: each step's name whole, none over another or a line between them. */
async function expectStepNamesWhole(page: Page, what: string) {
  const labels = panel(page).locator('.mat-step-text-label');
  expect(await labels.count(), `${what}: steps`).toBeGreaterThan(1);
  const width = page.viewportSize()?.width ?? 0;
  // A type's form slides in from the side when its tab is chosen: measured
  // before it stops, its last step's name was still off the screen's edge.
  // Waited for, not assumed: a name that stays off the screen still fails.
  await expect
    .poll(
      () =>
        labels.evaluateAll(
          (all, width) =>
            all.every((label) => {
              const box = label.getBoundingClientRect();
              return box.left >= 0 && box.right <= width;
            }),
          width
        ),
      { message: `${what}: the step names settled on the screen` }
    )
    .toBe(true);
  const boxes: { name: string; box: Box }[] = [];
  for (const label of await labels.all()) {
    const name = (await label.textContent())?.trim() ?? '';
    expect(
      await label.evaluate((e) => e.scrollWidth <= e.clientWidth),
      `${what}: "${name}" whole, not cut short`
    ).toBe(true);
    const box = await boxOf(label);
    expect(box.x, `${what}: "${name}" on the screen`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${what}: "${name}" on the screen`).toBeLessThanOrEqual(width);
    boxes.push({ name, box });
  }
  expect(overlapping(boxes), `${what}: step names over each other`).toEqual([]);
  // A line between the steps (Material's, beside the name) running into a name.
  for (const line of await panel(page).locator('.mat-stepper-horizontal-line').all()) {
    const at = await line.boundingBox();
    if (!at || !(await line.isVisible())) continue;
    for (const { name, box } of boxes) {
      const across = Math.min(at.x + at.width, box.x + box.width) - Math.max(at.x, box.x);
      const level = at.y >= box.y && at.y <= box.y + box.height;
      expect(across > 0.5 && level, `${what}: a line into "${name}"`).toBe(false);
    }
  }
}

/**
 * Whether a style rule for the footer pads its bottom by the safe area: the
 * types' shared one (`_phone-steps.scss`), or, `gsa`, the GSA form's own, which
 * its phone class scopes.
 */
function footerClearsSafeArea(page: Page, gsa = false): Promise<boolean> {
  const footerRule = gsa
    ? '^\\.phone\\[_nghost-[\\w-]+\\] \\.stepper-controls\\b'
    : '^\\.stepper-controls';
  return page.evaluate((pattern) => {
    const footer = new RegExp(pattern);
    const padded = (rules: CSSRuleList): boolean =>
      Array.from(rules).some((rule) =>
        rule instanceof CSSStyleRule
          ? footer.test(rule.selectorText) &&
            rule.style.getPropertyValue('padding-bottom').includes('safe-area-inset-bottom')
          : rule instanceof CSSGroupingRule && padded(rule.cssRules)
      );
    return Array.from(document.styleSheets).some((sheet) => {
      try {
        return padded(sheet.cssRules);
      } catch {
        return false; // another origin's (the fonts'), which it cannot read
      }
    });
  }, footerRule);
}

for (const { name: screen, use } of PHONES) {
  test.describe(`${screen}: the options step and the footer`, () => {
    test.use(use);

    test('the options as cards, each a switch, a sentence and its explanation behind "Explanation"', async ({
      page,
    }) => {
      await openOptions(page);
      const step = await boxOf(dataStep(page));
      const cards = dataStep(page).locator('.option-card');
      await expect(cards).toHaveCount(OPTIONS.length);
      // Under the note, one above the other, each the step's width.
      const note = await boxOf(dataStep(page).locator('.analysed-note'));
      let below = note.y + note.height;
      for (const [i, option] of OPTIONS.entries()) {
        const box = await boxOf(cards.nth(i));
        expect(box.y, `${option.name} under what is above it`).toBeGreaterThanOrEqual(below);
        below = box.y + box.height;
        expect(box.width, `${option.name} the step's width`).toBeGreaterThanOrEqual(step.width - 2);
      }
      for (const [i, option] of OPTIONS.entries()) {
        const card = cards.nth(i);

        // A switch, named by the option and described by its sentence.
        const toggle = card.getByRole('switch', { name: option.name });
        await expect(toggle).toHaveAttribute('aria-checked', String(option.on));
        await expect(toggle).toHaveAccessibleDescription(option.sentence);
        await expect(card.locator('.option-sentence')).toHaveText(option.sentence);
        expect(
          (await boxOf(card.locator('.option-switch'))).height,
          `${option.name}'s switch, a touch target`
        ).toBeGreaterThanOrEqual(44);
        await tapInForm(toggle);
        await expect(toggle).toHaveAttribute('aria-checked', String(!option.on));
        await tapInForm(card.getByText(option.name, { exact: true }));
        await expect(toggle).toHaveAttribute('aria-checked', String(option.on));

        // The explanation, closed, then opened under the card's sentence.
        const button = card.getByRole('button', { name: 'Explanation' });
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        expect((await boxOf(button)).height, 'Explanation, a touch target').toBeGreaterThanOrEqual(
          44
        );
        const controls = await button.getAttribute('aria-controls');
        const explanation = page.locator(`[id="${controls ?? ''}"]`);
        await expect(explanation).toHaveCount(1);
        await expect(explanation).toBeHidden();
        await tapInForm(button);
        await expect(button).toHaveAttribute('aria-expanded', 'true');
        await expect(explanation).toBeVisible();
        await expect(explanation.locator('p')).toHaveText([...option.explanation]);
        await expectNoOverflow(page);
        await tapInForm(button);
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        await expect(explanation).toBeHidden();
      }
      // The desktop's cards are not drawn.
      await expect(dataStep(page).locator('.card-checkbox')).toHaveCount(0);
    });

    test('a note says what will be analysed, and Next asks for what the switches say', async ({
      page,
    }) => {
      await openOptions(page);
      const count = exampleRows('gene-name').length;
      const note = dataStep(page).locator('.analysed-note');
      await expect(note).toHaveText(
        `Will be analysed: ${count} identifiers from your list, any non-human ones converted ` +
          "to their human equivalents, against Reactome's pathways, without interactors."
      );
      // Each tap seen to land before the next.
      const project = dataStep(page).getByRole('switch', { name: 'Project to Human' });
      await tapInForm(project);
      await expect(project).toHaveAttribute('aria-checked', 'false');
      const interactors = dataStep(page).getByRole('switch', { name: 'Include Interactors' });
      await tapInForm(interactors);
      await expect(interactors).toHaveAttribute('aria-checked', 'true');
      await expect(note).toHaveText(
        `Will be analysed: ${count} identifiers from your list, kept in their own species, ` +
          "against Reactome's pathways and IntAct interactors."
      );

      // Next submits the list as the switches have it. The request is answered
      // here, refused: no analysis is run.
      const asked: string[] = [];
      await page.route(/\/AnalysisService\/identifiers\//, (route) => {
        asked.push(route.request().url());
        return route.fulfill({ status: 400, contentType: 'application/json', body: '{}' });
      });
      await tapWhereItIs(footer(page).getByRole('button', { name: 'Next' }));
      await expect.poll(() => asked.length, 'one analysis asked for').toBe(1);
      const url = new URL(asked[0] ?? '');
      expect(url.pathname, 'not projected to human').toMatch(/\/identifiers\/$/);
      expect(url.searchParams.get('interactors'), 'with interactors').toBe('true');

      // The analysis step, its error shown: its footer at the bottom too.
      await expect(stepHeader(page, 'Analysis')).toHaveAttribute('aria-selected', 'true');
      await expect(dataStep(page).getByRole('alert')).toBeVisible();
      await expectFooterAtBottom(page, 'the analysis step', false);
    });

    test('Previous, Close and Next stay at the visible bottom on every step, scrolled or not', async ({
      page,
    }) => {
      await openForm(page, TYPES[0]);
      await expectFooterAtBottom(page, 'the data step, empty');
      await expectStepNamesWhole(page, 'Qualitative');
      await tapInForm(
        dataStep(page).locator('.example-chips').getByRole('button', { name: 'Gene Name' })
      );
      await tapInForm(moreRows(page));
      await expect(moreRows(page)).toHaveAttribute('aria-expanded', 'true');
      await expectFooterAtBottom(page, 'the data step, a long list opened');

      await tapWhereItIs(footer(page).getByRole('button', { name: 'Next' }));
      await expect(stepHeader(page, 'Options')).toHaveAttribute('aria-selected', 'true');
      await expectFooterAtBottom(page, 'the options step', false);
      for (const button of await dataStep(page).getByRole('button', { name: 'Explanation' }).all())
        await tapInForm(button);
      await expectFooterAtBottom(page, 'the options step, the explanations opened');
      await expectStepNamesWhole(page, 'Qualitative, on its options');

      await strip(page).evaluate((shown) => shown.scrollTo({ left: shown.scrollWidth }));
      await tapWhereItIs(tab(page, 'Species'));
      await expect(dataStep(page).locator('.species-button').first()).toBeVisible({
        timeout: LOAD,
      });
      await expectFooterAtBottom(page, "species' data step");
      await expectStepNamesWhole(page, 'Species');

      await strip(page).evaluate((shown) => shown.scrollTo({ left: shown.scrollWidth }));
      await tapWhereItIs(tab(page, 'Tissue'));
      await expect(dataStep(page).locator('#available-tissues-caption')).toBeVisible({
        timeout: LOAD,
      });
      await tapInForm(moreRows(page).first());
      await expect(moreRows(page).first()).toHaveAttribute('aria-expanded', 'true');
      await expectFooterAtBottom(page, "tissue's data step, its list opened");
      await expectStepNamesWhole(page, 'Tissue');

      // The home indicator's safe area is padded under the buttons; 0 here, so
      // the rule is read rather than measured.
      expect(await footerClearsSafeArea(page), "the footer's padding clears the safe area").toBe(
        true
      );
      await expectNoOverflow(page);
    });
  });
}

for (const { name: screen, use } of PHONES) {
  test.describe(`${screen}: the last step of Species and Tissue`, () => {
    test.use(use);

    test('the footer at the visible bottom, See results whole', async ({ page }) => {
      // Each analysis asked for is answered here, refused: none is run.
      const asked: string[] = [];
      await page.route(/\/AnalysisService\/(species|identifiers)\//, (route) => {
        asked.push(route.request().url());
        return route.fulfill({ status: 400, contentType: 'application/json', body: '{}' });
      });

      await openForm(page, TYPES[2]);
      const chip = dataStep(page).locator('.species-button:not(.center-grid)').first();
      await expect(chip).toBeVisible({ timeout: LOAD });
      await tapInForm(chip);
      await expect(chip, 'the species chosen').toHaveClass(/\bselected\b/);
      await expect(footer(page).getByRole('button', { name: 'Next' })).toBeEnabled();
      await tapWhereItIs(footer(page).getByRole('button', { name: 'Next' }));
      await expect(stepHeader(page, 'Analysis')).toHaveAttribute('aria-selected', 'true');
      await expect(dataStep(page).getByRole('alert')).toBeVisible();
      await expect(footer(page).getByRole('button')).toHaveText([
        'Previous',
        /Close/,
        'See results',
      ]);
      await expectFooterAtBottom(page, "species' analysis step", false);

      // The strip swiped to its end, as a finger would, to show Tissue.
      await strip(page).evaluate((shown) => shown.scrollTo({ left: shown.scrollWidth }));
      await tapWhereItIs(tab(page, 'Tissue'));
      const tissue = dataStep(page).locator('#available-tissues .tissue-box').first();
      await expect(tissue).toBeVisible({ timeout: LOAD });
      await tapInForm(tissue);
      await expect(
        dataStep(page).locator('#selected-tissues .tissue-box'),
        'the tissue chosen'
      ).toHaveCount(1);
      await expect(footer(page).getByRole('button', { name: 'Next' })).toBeEnabled();
      await tapWhereItIs(footer(page).getByRole('button', { name: 'Next' }));
      await expect(stepHeader(page, 'Analysis')).toHaveAttribute('aria-selected', 'true');
      await expect(dataStep(page).getByRole('alert')).toBeVisible();
      await expectFooterAtBottom(page, "tissue's analysis step", false);
      expect(asked, 'one analysis asked for by each').toHaveLength(2);
      await expectNoOverflow(page);
    });
  });
}

/** A GSA method's card, by its name: tapped on its header, it is chosen. */
const gsaMethod = (page: Page, name: string) =>
  dataStep(page).locator('gsa-method', { hasText: name }).locator('mat-expansion-panel-header');

/**
 * The GSA form (T034) through to its analysis: Camera on the melanoma example,
 * from the captured copies (support/gsa.ts); the analysis it asks for is
 * answered here, running, never sent.
 */
async function answerGsaAnalysis(page: Page) {
  await answerGsaExample(page);
  await page.route('**/GSAServer/0.1/analysis', (route) =>
    route.fulfill({ contentType: 'text/plain', body: 'test-analysis-id' })
  );
  await page.route('**/GSAServer/0.1/status/test-analysis-id', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ id: 'test-analysis-id', status: 'running', completed: 0.4 }),
    })
  );
}

/** The GSA form's dataset step, the melanoma example loaded and not yet saved. */
async function loadGsaExample(page: Page) {
  await tapInForm(dataStep(page).getByText('Melanoma RNA-seq example').first());
  await expect(dataStep(page).getByRole('button', { name: 'Upload table' })).toBeVisible({
    timeout: 30_000,
  });
}

/** Its annotation and statistical design taken as the example has them, then saved. */
async function saveGsaExample(page: Page) {
  for (const shown of [
    dataStep(page).locator('gsa-statistical-design'),
    dataStep(page).getByRole('button', { name: 'Save Dataset' }),
  ]) {
    await tapInForm(
      dataStep(page)
        .locator('gsa-dataset-form button.mat-mdc-fab:visible', { hasText: 'keyboard_arrow_down' })
        .last()
    );
    await expect(shown).toBeVisible();
  }
  await tapInForm(dataStep(page).getByRole('button', { name: 'Save Dataset' }));
}

for (const { name: screen, use } of PHONES) {
  test.describe(`${screen}: the GSA form`, () => {
    test.use(use);

    test("each step the screen's width, Previous, Close and Next at the visible bottom", async ({
      page,
    }) => {
      await answerGsaAnalysis(page);
      await openForm(page, TYPES[1]);
      await expect(gsaMethod(page, 'Camera')).toBeVisible({ timeout: LOAD });
      await expectStepNamesWhole(page, 'Quantitative');
      // The desktop's round buttons and step headings are a phone's footer
      // and the steps' header.
      await expect(dataStep(page).locator('button.mat-mdc-fab, h1')).toHaveCount(0);
      const next = footer(page).getByRole('button', { name: 'Next' });
      await expect(footer(page).getByRole('button')).toHaveText(['Previous', /Close/, 'Next']);
      await expect(next).toBeDisabled();
      await expectFooterAtBottom(page, 'the method step');
      const width = page.viewportSize()?.width ?? 0;
      const card = await boxOf(gsaMethod(page, 'Camera'));
      expect(card.width, "a method's card most of the screen's width").toBeGreaterThan(width * 0.8);

      await tapInForm(gsaMethod(page, 'Camera'));
      await expect(next).toBeEnabled();
      await tapWhereItIs(next);
      await expect(stepHeader(page, 'Add datasets')).toHaveAttribute('aria-selected', 'true');
      await loadGsaExample(page);
      // Why Next waits, as the desktop says under its Continue.
      await expect(footer(page).locator('.footer-note')).toHaveText('Save the dataset to continue');
      await expect(next).toBeDisabled();
      await expectFooterAtBottom(page, 'the dataset step');
      await saveGsaExample(page);
      await expect(footer(page).locator('.footer-note')).toHaveCount(0);
      await expect(next).toBeEnabled();
      await expectStepNamesWhole(page, 'Quantitative, a dataset saved');

      await tapWhereItIs(next);
      await expect(stepHeader(page, 'Options')).toHaveAttribute('aria-selected', 'true');
      await expect(dataStep(page).locator('gsa-options')).toBeVisible();
      await expectFooterAtBottom(page, 'the options step', false);

      await tapWhereItIs(next);
      await expect(stepHeader(page, 'Analysis')).toHaveAttribute('aria-selected', 'true');
      await expect(dataStep(page).getByText('Analysis loading: 40%')).toBeVisible({
        timeout: 20_000,
      });
      await expect(footer(page).getByRole('button')).toHaveText(['Previous', /Close/]);
      await expectFooterAtBottom(page, 'the analysis step', false);
      expect(
        await footerClearsSafeArea(page, true),
        "the footer's padding clears the safe area"
      ).toBe(true);
      await expectNoOverflow(page);
    });

    test('Close in the footer closes the form', async ({ page }) => {
      await openForm(page, TYPES[1]);
      await expect(gsaMethod(page, 'Camera')).toBeVisible({ timeout: LOAD });
      await tapWhereItIs(footer(page).getByRole('button', { name: 'Close' }));
      await expect(page.locator('.dropdown:has(cr-analysis-form)')).not.toHaveClass(/\bopen\b/);
    });
  });
}

test.describe("a 390 px phone: the GSA form's guided tour", () => {
  test.use(phone(PHONE));

  test("the tour starts from the title, points at the footer's Next, and leaves the page where it was", async ({
    page,
  }) => {
    await openForm(page, TYPES[1]);
    await expect(gsaMethod(page, 'Camera')).toBeVisible({ timeout: LOAD });
    const start = typeHeader(page).getByRole('button', { name: 'Guided tour', exact: true });
    await expect(start).toBeVisible();
    await tapWhereItIs(start);
    const card = page.locator('.tour-step');
    await expect(card.getByText('Select method')).toBeVisible();
    await tapInForm(gsaMethod(page, 'Camera'));
    // The phone's Continue is the footer's Next, and the tour says so.
    await expect(card.getByText('Click "Next" button to go to the next step')).toBeVisible();
    const next = footer(page).getByRole('button', { name: 'Next' });
    await expect(next).toHaveClass(/touranchor--is-active/);
    // Not under the tour's backdrop: tapped where it is, it is what is tapped.
    await tapWhereItIs(next);
    await expect(stepHeader(page, 'Add datasets')).toHaveAttribute('aria-selected', 'true');
    await expect(start, 'the tour from step 1 only').toBeDisabled();
    // Bringing a step's anchor into view scrolled the form only: the page's
    // hidden overflow (the split under the top bar) stayed where it was.
    expect(
      await page.evaluate(() =>
        Array.from(document.querySelectorAll('as-split'))
          .map((split) => split.scrollTop)
          .filter((top) => top !== 0)
      ),
      'the page moved under the top bar'
    ).toEqual([]);
  });
});

test.describe('a 390 px phone laid out taller than what is visible', () => {
  test.use(phone(PHONE));

  test('the footer is placed by the visible height, not the page', async ({ page }) => {
    await openForm(page, TYPES[0]);
    // As a phone's browser can lay a page out under its own toolbar: the
    // Pathway Browser 200 px taller than what is visible.
    await page.addStyleTag({ content: '#container { height: calc(100% + 200px) !important; }' });
    await expect
      .poll(async () => (await boxOf(page.locator('.dropdown.open'))).height)
      .toBeGreaterThan(PHONE.height);
    await expectFooterAtBottom(page, 'the data step');
  });
});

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

  test('the options step, its explanations closed and opened', async ({ page }) => {
    await openOptions(page);
    await expectLaidOut(page, 'the options step');
    for (const button of await dataStep(page).getByRole('button', { name: 'Explanation' }).all())
      await tapInForm(button);
    await expectLaidOut(page, 'the options step, the explanations opened');
  });
  test("the GSA form's steps, each with its parts", async ({ page }) => {
    await answerGsaAnalysis(page);
    await openForm(page, TYPES[1]);
    await expect(gsaMethod(page, 'Camera')).toBeVisible({ timeout: LOAD });
    await expectLaidOut(page, 'the method step');
    await tapInForm(gsaMethod(page, 'Camera'));
    await expectLaidOut(page, 'the method step, Camera chosen and opened');
    await tapWhereItIs(footer(page).getByRole('button', { name: 'Next' }));
    await loadGsaExample(page);
    await expectLaidOut(page, 'the dataset step, the example loaded');
    await saveGsaExample(page);
    await tapWhereItIs(footer(page).getByRole('button', { name: 'Next' }));
    await expect(dataStep(page).locator('gsa-options')).toBeVisible();
    await expectLaidOut(page, 'the options step');
    await tapWhereItIs(footer(page).getByRole('button', { name: 'Next' }));
    await expect(dataStep(page).getByText('Analysis loading: 40%')).toBeVisible({
      timeout: 20_000,
    });
    await expectLaidOut(page, 'the analysis step');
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

  test('the options step as it was: two cards side by side, the steps unchanged', async ({
    page,
  }) => {
    await openOptions(page, '.data-example-column');
    const cards = dataStep(page).locator('.card-checkbox');
    await expect(cards).toHaveCount(2);
    // Polled: the step slides in from the side.
    await expect
      .poll(async () => {
        const [left, right] = [await boxOf(cards.first()), await boxOf(cards.last())];
        return right.x >= left.x + left.width && right.y === left.y;
      }, 'the cards side by side')
      .toBe(true);
    // The same sentences and explanations as a phone's cards.
    for (const [i, option] of OPTIONS.entries()) {
      const card = cards.nth(i);
      await expect(card.getByRole('checkbox')).toHaveAttribute('aria-checked', String(option.on));
      await expect(card.locator('.description')).toHaveText(option.sentence);
      await expect(card.locator('.explanations p:not(.title)')).toHaveText([...option.explanation]);
    }
    await expect(
      dataStep(page).locator('.phone-options, .option-card, .analysed-note')
    ).toHaveCount(0);
    // The steps' names beside their numbers, the footer in the step's flow.
    await expect(panel(page).locator('mat-stepper')).not.toHaveClass(
      /mat-stepper-label-position-bottom/
    );
    await expect(footer(page)).toHaveCSS('position', 'static');
  });

  test("the interactors' picture drawn again after the window has been a phone's width", async ({
    page,
  }) => {
    await openOptions(page, '.data-example-column');
    const canvas = dataStep(page).locator('.card-checkbox .illustration canvas');
    // Drawn: not the blank canvas of its size.
    const drawn = () =>
      canvas.evaluate((element) => {
        if (!(element instanceof HTMLCanvasElement) || element.width === 0) return false;
        const blank = document.createElement('canvas');
        blank.width = element.width;
        blank.height = element.height;
        return element.toDataURL() !== blank.toDataURL();
      });
    await expect.poll(drawn, { message: 'drawn at first', timeout: 20_000 }).toBe(true);
    await page.setViewportSize(PHONE);
    await expect(dataStep(page).locator('.option-card').first()).toBeVisible();
    await page.setViewportSize(DESKTOP.viewport);
    await expect(canvas).toBeVisible();
    await expect.poll(drawn, { message: 'drawn again', timeout: 20_000 }).toBe(true);
  });

  test('the GSA form as it was: round buttons either side, no footer', async ({ page }) => {
    await openForm(page, TYPES[1]);
    await expect(dataStep(page).locator('gsa-method').first()).toBeVisible({ timeout: LOAD });
    await expect(
      dataStep(page).getByRole('heading', {
        name: 'Step 1: Select one of the available analysis methods',
      })
    ).toBeVisible();
    await expect(dataStep(page).locator('.nav-button-container')).toHaveCount(2);
    await expect(dataStep(page).locator('button.mat-mdc-fab')).toHaveCount(1);
    await expect(panel(page).locator('gsa-form .stepper-controls')).toHaveCount(0);
    await expect(panel(page).locator('gsa-form')).not.toHaveClass(/\bphone\b/);
    await expect(panel(page).locator('gsa-form')).toHaveCSS('position', 'absolute');
    await expect(panel(page).locator('mat-horizontal-stepper')).not.toHaveClass(
      /mat-stepper-label-position-bottom/
    );
    // Each step scrolls inside itself, as before.
    await expect(dataStep(page).locator('#scroll-container-method')).toHaveCSS(
      'overflow-y',
      'auto'
    );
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
