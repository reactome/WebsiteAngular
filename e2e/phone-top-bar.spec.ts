import { test, expect } from './support/backend';
import type { Locator, Page } from '@playwright/test';
import { DESKTOP, PHONES, expectNoOverflow, phone } from './support/phone';

// Spec 034, User Story 5, T023 (FR-019, FR-020): on a phone the Pathway
// Browser has one top bar, in place of a toolbar whose pills ran off the
// screen: the hierarchy button, the pathway's name over its species and stable
// id, a search icon that opens the hierarchy's search (in its drawer since
// T025, phone-drawer.spec.ts), and a menu
// with Analyse, Compare, Perturb, Download and Legend, each doing what its
// desktop control does. At 1280 px there is no such bar.

const LOAD = 90_000;
/** Cell Cycle Checkpoints: a diagram, with no disease variant to compare. */
const DIAGRAM = 'R-HSA-69620';
/** Cell Cycle: an illustration. */
const ILLUSTRATION = 'R-HSA-1640170';
/** MPS IX - Natowicz syndrome: a disease pathway, compared with its normal one. */
const DISEASE = 'R-HSA-2206280';
/** Hyaluronan metabolism: MPS IX's normal pathway. */
const NORMAL = 'R-HSA-2142845';

// Each test boots the Pathway Browser and waits for a view to draw.
test.describe.configure({ timeout: 3 * 60 * 1000 });

// The development profile, which offers DeltaSignal (Perturb), named rather
// than left to the build's default (as deltasignal-toggle.spec.ts does).
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as Window & { __APP_ENV?: string }).__APP_ENV = 'development';
  });
});

const bar = (page: Page) => page.locator('.phone-bar');
const menuButton = (page: Page) => bar(page).getByRole('button', { name: 'More actions' });
const menu = (page: Page) => page.getByRole('menu');
const item = (page: Page, name: string) => menu(page).getByRole('menuitem', { name });

/** The box of a part on the screen; it fails the test if it has none. */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${locator.toString()} has no box`);
  return box;
}

/** A pathway's diagram, drawn. */
async function openDiagram(page: Page, stId: string) {
  await page.goto(`/PathwayBrowser/${stId}`);
  await page.waitForFunction(
    () => {
      const c = document.querySelector('cr-diagram #cytoscape') as
        (HTMLElement & { _cyreg?: { cy?: { nodes(): { length: number } } } }) | null;
      return (c?._cyreg?.cy?.nodes().length ?? 0) > 0;
    },
    null,
    { timeout: LOAD }
  );
}

/** A pathway's illustration, drawn. */
async function openIllustration(page: Page, stId: string) {
  await page.goto(`/PathwayBrowser/${stId}`);
  await expect(page.locator('cr-ehld #ehld svg').first()).toBeAttached({ timeout: LOAD });
}

/** The menu, opened from its button. */
async function openMenu(page: Page) {
  await menuButton(page).click();
  await expect(menu(page)).toBeVisible();
}

/** Where the legend has been slid to, in px from its place at rest (0). */
function legendOffset(page: Page): Promise<number> {
  return page.locator('#legend-container').evaluate((element) => {
    const { transform } = getComputedStyle(element);
    return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m41;
  });
}

/** The legend's width as its own tab slides it: the boundary's `--legend-width`. */
function legendWidth(page: Page): Promise<number> {
  return page
    .locator('#legend-boundary')
    .evaluate((element) =>
      parseFloat(getComputedStyle(element).getPropertyValue('--legend-width'))
    );
}

/** The menu's Legend slides the legend out and back, as its tab does. */
async function expectLegendToggles(page: Page) {
  expect(await legendOffset(page), 'the legend at rest').toBe(0);
  const width = await legendWidth(page);
  expect(width).toBeGreaterThan(0);
  await openMenu(page);
  await item(page, 'Legend').click();
  await expect.poll(() => legendOffset(page)).toBeCloseTo(-width, 0);
  await openMenu(page);
  await item(page, 'Legend').click();
  await expect.poll(() => legendOffset(page)).toBe(0);
}

for (const { name: screen, use } of PHONES) {
  test.describe(screen, () => {
    test.use(use);

    test('a diagram: one bar, with the name, species and id, and nothing off the screen', async ({
      page,
    }) => {
      await openDiagram(page, DIAGRAM);
      await expect(bar(page)).toBeVisible();
      await expect(bar(page).locator('.phone-title')).toHaveText('Cell Cycle Checkpoints');
      await expect(bar(page).locator('.phone-meta')).toHaveText(`Homo sapiens · ${DIAGRAM}`);
      // The id whole, on the narrowest phone too: the species gives way.
      const id = await boxOf(bar(page).locator('.phone-id'));
      const name = await boxOf(bar(page).locator('.phone-name'));
      expect(id.x + id.width, 'the id inside the name').toBeLessThanOrEqual(name.x + name.width);
      // The toolbar and its pills are gone.
      await expect(page.locator('.right-panel > .top')).toBeHidden();
      await expect(page.getByRole('button', { name: 'Analyze' })).toBeHidden();

      const width = page.viewportSize()?.width ?? 0;
      const top = await boxOf(bar(page));
      expect(top.y, 'the bar at the top').toBe(0);
      expect(top.width, 'the bar the screen wide').toBe(width);
      const buttons = bar(page).getByRole('button');
      expect(await buttons.count(), 'hierarchy, search and the menu').toBe(3);
      for (const button of await buttons.all()) {
        const box = await boxOf(button);
        expect(box.height, 'a touch target').toBeGreaterThanOrEqual(44);
        expect(box.width, 'a touch target').toBeGreaterThanOrEqual(44);
        expect(box.x, 'on the screen').toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, 'on the screen').toBeLessThanOrEqual(width);
      }
      // The diagram under the bar, not under the old toolbar's height too.
      const view = await boxOf(page.locator('#view'));
      expect(view.y).toBe(top.y + top.height);
      await expectNoOverflow(page);
    });

    test('the menu: each item does what its desktop control does', async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      await openMenu(page);
      await expect(menu(page).getByRole('menuitem').first()).toHaveText(/Analyse/);
      for (const name of ['Analyse', 'Compare', 'Perturb', 'Download', 'Legend']) {
        await expect(item(page, name)).toBeVisible();
        const box = await boxOf(item(page, name));
        expect(box.height, `${name}, a touch target`).toBeGreaterThanOrEqual(44);
      }
      await expectNoOverflow(page);
      // As the toolbar's Compare: nothing to compare this pathway with.
      await expect(item(page, 'Compare')).toBeDisabled();

      // Analyse opens the analysis form over the diagram, and closes it again.
      const analysis = page.locator('.dropdown:has(cr-analysis-form)');
      await item(page, 'Analyse').click();
      await expect(analysis).toHaveClass(/\bopen\b/);
      await openMenu(page);
      await item(page, 'Analyse').click();
      await expect(analysis).not.toHaveClass(/\bopen\b/);

      // Perturb opens DeltaSignal's panel, and closes it again.
      const perturb = page.locator('.deltasignal-dropdown');
      await openMenu(page);
      await item(page, 'Perturb').click();
      await expect(perturb).toHaveClass(/\bopen\b/);
      // Under the bar, which stays in reach.
      await expect.poll(async () => (await boxOf(perturb)).y).toBe((await boxOf(bar(page))).height);
      await openMenu(page);
      await item(page, 'Perturb').click();
      await expect(perturb).not.toHaveClass(/\bopen\b/);

      // Download: the details panel's Download tab, as a click on the tab.
      await openMenu(page);
      await item(page, 'Download').click();
      await expect(page).toHaveURL(/[?&]tab=download\b/);
      await expect(page.locator('cr-download-tab')).toBeVisible();

      // Legend: the legend's tab slides it out, and back.
      await expectLegendToggles(page);
    });

    test('the search icon opens the diagram search', async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      const icon = bar(page).getByRole('button', { name: 'Search', exact: true });
      await expect(icon).toHaveAttribute('aria-expanded', 'false');
      await icon.click();
      // The hierarchy's drawer, on its search: one search, not a second.
      const drawer = page.getByRole('dialog', { name: 'Pathway hierarchy' });
      await expect(drawer).toBeVisible();
      await expect(page.locator('cr-search')).toHaveCount(1);
      const search = drawer.locator('cr-search');
      const input = search.getByPlaceholder('Search protein, gene, pathway, reaction');
      await expect(input).toBeFocused();
      await expect(icon).toHaveAttribute('aria-expanded', 'true');

      // It searches as the hierarchy panel's does: this pathway first.
      await input.fill('CDK1');
      await input.press('Enter');
      await expect(search.getByText('Current pathway')).toBeVisible({ timeout: LOAD });
      await expect(search.locator('.result-row').first()).toBeVisible({ timeout: LOAD });
      const width = page.viewportSize()?.width ?? 0;
      const box = await boxOf(search);
      expect(box.x).toBe(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      await expectNoOverflow(page);

      // Escape closes it, the focus back on its button.
      await input.focus();
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();
      await expect(icon).toBeFocused();
      await expect(icon).toHaveAttribute('aria-expanded', 'false');
    });
  });
}

test.describe('a 390 px phone', () => {
  test.use(phone());

  test("a disease pathway: Compare opens its normal pathway, as the toolbar's does", async ({
    page,
  }) => {
    await openDiagram(page, DISEASE);
    await openMenu(page);
    // The toolbar's "Compare ✓": checked, and a tap goes back to the normal pathway.
    const compare = menu(page).getByRole('menuitemcheckbox', { name: 'Compare' });
    await expect(compare).toHaveAttribute('aria-checked', 'true');
    await compare.click();
    await expect(page).toHaveURL(new RegExp(`/PathwayBrowser/${NORMAL}(\\?|$)`));
    await expect(bar(page).locator('.phone-meta')).toHaveText(`Homo sapiens · ${NORMAL}`, {
      timeout: LOAD,
    });
  });

  test('an illustration: its name, species and id; Legend slides its legend', async ({ page }) => {
    await openIllustration(page, ILLUSTRATION);
    await expect(bar(page).locator('.phone-title')).toHaveText('Cell Cycle');
    await expect(bar(page).locator('.phone-meta')).toHaveText(`Homo sapiens · ${ILLUSTRATION}`);
    await openMenu(page);
    // As the toolbar's: DeltaSignal works on a diagram only.
    await expect(item(page, 'Perturb')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expectLegendToggles(page);
    await expectNoOverflow(page);
  });

  test('the overview: the species alone, and no legend to slide', async ({ page }) => {
    await page.goto('/PathwayBrowser');
    await expect(page.locator('cr-reacfoam')).toBeVisible({ timeout: LOAD });
    await expect(bar(page).locator('.phone-title')).toHaveText('Pathway Browser');
    await expect(bar(page).locator('.phone-meta')).toHaveText('Homo sapiens');
    await openMenu(page);
    await expect(item(page, 'Legend')).toBeDisabled();
    await expect(item(page, 'Perturb')).toBeDisabled();
    await expectNoOverflow(page);
  });

  test('a dropdown closed at once leaves the details panel showing', async ({ page }) => {
    await openDiagram(page, DIAGRAM);
    const details = page.locator('cr-details-panel');
    await expect(details).toBeVisible();
    // Analyse opened and closed from the keyboard (the menu focuses Analyse),
    // quickly enough to close before the panel's hiding (the 500 ms slide and
    // 245 ms after it). Not the page's clock: held, it holds the menu too. A
    // loaded machine can be slower, so up to five tries for one quick enough.
    const analysis = page.locator('.dropdown:has(cr-analysis-form)');
    let quick = false;
    for (let attempt = 0; attempt < 5 && !quick; attempt++) {
      const started = Date.now();
      await menuButton(page).focus();
      for (const open of [true, false]) {
        await page.keyboard.press('Enter');
        await expect(item(page, 'Analyse')).toBeFocused();
        await page.keyboard.press('Enter');
        if (open) await expect(analysis).toHaveClass(/\bopen\b/);
        else await expect(analysis).not.toHaveClass(/\bopen\b/);
      }
      quick = Date.now() - started < 700;
      await page.waitForTimeout(1_500);
      if (!quick) await expect(details).toBeVisible();
    }
    expect(quick, 'opened and closed within the slide').toBe(true);
    await expect(details).toBeVisible();
    expect((await boxOf(details)).height, 'the panel its height again').toBeGreaterThan(50);
    // And Download shows its tab in it.
    await openMenu(page);
    await item(page, 'Download').click();
    await expect(page.locator('cr-download-tab')).toBeVisible();
  });

  test('the hierarchy button opens and closes the hierarchy', async ({ page }) => {
    await openDiagram(page, DIAGRAM);
    const button = bar(page).getByRole('button', { name: 'Pathway hierarchy' });
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('cr-event-hierarchy')).toBeHidden();
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('cr-event-hierarchy')).toBeVisible();
    // Closed from the drawer, whose scrim covers the bar (T025).
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('cr-event-hierarchy')).toBeHidden();
  });

  test('the menu works from the keyboard', async ({ page }) => {
    await openDiagram(page, DIAGRAM);
    const button = menuButton(page);
    await expect(button).toHaveAttribute('aria-haspopup', 'menu');
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(menu(page)).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(item(page, 'Analyse')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    // Compare is disabled here, and skipped: the next is Perturb.
    await expect(item(page, 'Perturb')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu(page)).toBeHidden();
    await expect(button).toBeFocused();
  });
});

test.describe('a desktop', () => {
  test.use(DESKTOP);

  test('has the toolbar and no phone bar', async ({ page }) => {
    await openDiagram(page, DIAGRAM);
    await expect(page.locator('.right-panel > .top')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Analyze' })).toBeVisible();
    await expect(page.locator('.phone-bar')).toHaveCount(0);
    await expect(page.locator('#hierarchy-drawer')).toHaveCount(0);
  });
});
