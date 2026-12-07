import { test, expect } from './support/backend';
import type { Locator, Page } from '@playwright/test';
import { DESKTOP, PHONES, SMALL_PHONE, expectNoOverflow, phone } from './support/phone';

// Spec 034, User Story 7, T031 (FR-028): on a phone the analysis form's four
// types are a strip across the top, in place of a column of pictures that took
// a third of the screen; each type's description is one sentence and "More
// about this", in place of two columns of text a word or two wide. The form
// opens so from the top bar's Analyse (T023). At 1280 px nothing changes.
// The data step, the options and the footer are T032 and T033's; the GSA form
// is T034's.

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
  await add('the steps', panel(page).locator('.stepper, .form-wrapper').first());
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
