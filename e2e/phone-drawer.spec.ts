import { test, expect } from './support/backend';
import type { Locator, Page } from '@playwright/test';
import { DESKTOP, PHONES, expectNoOverflow, phone } from './support/phone';

// Spec 034, User Story 5, T025 (FR-022): on a phone the Pathway Browser's
// hierarchy is a drawer from the left, over a scrim, opened from the top bar's
// hierarchy button (or its search icon, onto the drawer's search). It has the
// species, a close button and a search for pathways and reactions; it opens on
// the current pathway; a choice in it, the scrim and Escape close it, the
// focus back on the button it was opened from. At 1280 px there is no drawer:
// the hierarchy is the panel beside the diagram, as before.

const LOAD = 90_000;
/** The species chooser, named by the words it shows: "Species" and the species. */
const SPECIES = /^Species\s/;
/** Cell Cycle Checkpoints: a diagram, under Cell Cycle. */
const DIAGRAM = 'R-HSA-69620';
/**
 * Intrinsic Pathway for Apoptosis: a diagram far down the tree, under
 * Programmed Cell Death and Apoptosis, out of sight unless the tree scrolls.
 */
const DEEP = 'R-HSA-109606';
/** A complex drawn in Intrinsic Pathway for Apoptosis: selected, it has no row in the tree. */
const COMPLEX = 'R-HSA-114268';
/** G1/S DNA Damage Checkpoints: a branch of Cell Cycle Checkpoints. */
const BRANCH = 'R-HSA-69615';
/** Cell Cycle: an illustration, Cell Cycle Checkpoints' top-level pathway. */
const CELL_CYCLE = 'R-HSA-1640170';
/** Apoptosis: an illustration, found by the drawer's search. */
const APOPTOSIS = 'R-HSA-109581';

// Each test boots the Pathway Browser and waits for a view to draw.
test.describe.configure({ timeout: 3 * 60 * 1000 });

const bar = (page: Page) => page.locator('.phone-bar');
const hierarchyButton = (page: Page) =>
  bar(page).getByRole('button', { name: 'Pathway hierarchy' });
const drawer = (page: Page) => page.getByRole('dialog', { name: 'Pathway hierarchy' });
/** A pathway's or a reaction's row in the drawer's tree. */
const row = (page: Page, stId: string) =>
  drawer(page).locator(`[st-id="${stId}"] > .tree-node`).first();

/** The box of a part on the screen; it fails the test if it has none. */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${locator.toString()} has no box`);
  return box;
}

/** A pathway's diagram, drawn. */
async function openDiagram(page: Page, path: string) {
  await page.goto(`/PathwayBrowser/${path}`);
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

/** The drawer, opened from the hierarchy button and slid all the way in. */
async function openDrawer(page: Page) {
  await hierarchyButton(page).click();
  await expect(drawer(page)).toBeVisible();
  await expect(hierarchyButton(page)).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(async () => (await boxOf(drawer(page))).x).toBe(0);
}

/** The drawer closed, and the focus back on the hierarchy button. */
async function expectClosed(page: Page) {
  await expect(drawer(page)).toBeHidden();
  await expect(hierarchyButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(hierarchyButton(page)).toBeFocused();
}

/** Whether the focus is inside the drawer. */
function focusInDrawer(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.getElementById('hierarchy-drawer')?.contains(document.activeElement) ?? false
  );
}

for (const { name: screen, use } of PHONES) {
  test.describe(screen, () => {
    test.use(use);

    test('the drawer opens on the current pathway, keeps the focus, and closes on Escape, the scrim and its button', async ({
      page,
    }) => {
      await openDiagram(page, `${DEEP}?tab=info`);
      // The Info tab names the drawer and the menu, which a phone has.
      const info = page.locator('cr-info-tab');
      await expect(info.locator('li')).toContainText([
        'Open the pathway list to find another pathway, or a reaction in this one.',
        'Analyse, compare, download are in the menu at the top right.',
      ]);

      await expect(drawer(page)).toBeHidden();
      await openDrawer(page);
      await expect(drawer(page)).toHaveAttribute('aria-modal', 'true');
      const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
      const box = await boxOf(drawer(page));
      expect(box.width, '336 px, or the screen less 54 px').toBe(Math.min(336, width - 54));
      expect(box.height, 'the screen high').toBe(height);
      await expect(page.locator('.drawer-scrim')).toBeVisible();

      // The species, a close button and the search.
      // Named by what it shows, the species chosen (WCAG 2.5.3, label in name).
      await expect(drawer(page).getByRole('button', { name: SPECIES })).toContainText('H. sapiens');
      // Inside the drawer, on the narrowest phone too.
      for (const name of [SPECIES, 'Choose an interactor overlay']) {
        const control = await boxOf(drawer(page).getByRole('button', { name }));
        expect(control.x + control.width, `${String(name)} inside the drawer`).toBeLessThanOrEqual(
          box.x + box.width
        );
      }
      const close = drawer(page).getByRole('button', { name: 'Close', exact: true });
      await expect(close).toBeVisible();
      await expect(close).toBeFocused();
      await expect(
        drawer(page).getByPlaceholder('Search protein, gene, pathway, reaction')
      ).toBeVisible();

      // On the current pathway: its row selected and in view in the tree.
      const current = row(page, DEEP);
      await expect(current.locator('.button.selected')).toBeVisible({ timeout: LOAD });
      const tree = await boxOf(drawer(page).locator('#events-container'));
      const at = await boxOf(current);
      expect(at.y, 'below the tree top').toBeGreaterThanOrEqual(tree.y);
      expect(at.y + at.height, 'above the tree bottom').toBeLessThanOrEqual(tree.y + tree.height);
      await expectNoOverflow(page);

      // The focus stays in the drawer: back from its first control to its last,
      // and on from its last to its first.
      await page.keyboard.press('Shift+Tab');
      expect(await focusInDrawer(page), 'Shift+Tab from the close button').toBe(true);
      await expect(close).not.toBeFocused();
      await page.keyboard.press('Tab');
      await expect(close).toBeFocused();
      for (let press = 0; press < 5; press++) {
        await page.keyboard.press('Tab');
        expect(await focusInDrawer(page), `after Tab ${press + 1}`).toBe(true);
      }

      // Escape in the species' panel closes that panel, and then the drawer.
      const species = drawer(page).getByRole('button', { name: SPECIES });
      await species.focus();
      await page.keyboard.press('Enter');
      await expect(species).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('Escape');
      await expect(species).toHaveAttribute('aria-expanded', 'false');
      // Still open after its slide out would have ended, the focus in it.
      await page.waitForTimeout(500);
      await expect(drawer(page)).toBeVisible();
      await expect(hierarchyButton(page)).toHaveAttribute('aria-expanded', 'true');
      expect(await focusInDrawer(page), 'the focus in the drawer').toBe(true);
      await page.keyboard.press('Escape');
      await expectClosed(page);

      // The scrim: a tap on the strip of diagram beside the drawer.
      await openDrawer(page);
      await page.touchscreen.tap(width - 20, height / 2);
      await expectClosed(page);

      // Its close button.
      await openDrawer(page);
      await close.click();
      await expectClosed(page);
    });

    test('search in the drawer, choose another pathway: the drawer closes and the view changes', async ({
      page,
    }) => {
      await openDiagram(page, DIAGRAM);
      await openDrawer(page);
      const input = drawer(page).getByPlaceholder('Search protein, gene, pathway, reaction');
      await input.fill('Apoptosis');
      await input.press('Enter');
      await drawer(page).locator('.scope', { hasText: 'All pathways' }).click({ timeout: LOAD });
      const result = drawer(page)
        .locator('.result-row')
        .filter({ has: page.getByText('Apoptosis', { exact: true }) });
      await expect(result).toBeVisible({ timeout: LOAD });
      await expectNoOverflow(page);
      // Still open while the results are read.
      await expect(drawer(page)).toBeVisible();

      await result.click();
      await expectClosed(page);
      await expect(page).toHaveURL(new RegExp(`/PathwayBrowser/${APOPTOSIS}(\\?|$)`));
      await expect(bar(page).locator('.phone-title')).toHaveText('Apoptosis', { timeout: LOAD });
      await expect(page.locator('cr-ehld #ehld svg').first()).toBeAttached({ timeout: LOAD });
      await expect(page.locator('cr-diagram')).toHaveCount(0);
      await expectNoOverflow(page);
    });

    test('in the tree an arrow opens a branch and a name chooses: the drawer closes on the choice', async ({
      page,
    }) => {
      await openDiagram(page, DIAGRAM);
      await openDrawer(page);
      // The arrow: the branch opens, the drawer stays.
      const branch = row(page, BRANCH);
      await branch.getByRole('button', { name: /^Toggle / }).click({ timeout: LOAD });
      await expect(drawer(page).locator(`[st-id="${BRANCH}"] .group [st-id]`).first()).toBeVisible({
        timeout: LOAD,
      });
      await page.waitForTimeout(500);
      await expect(drawer(page)).toBeVisible();
      await expect(hierarchyButton(page)).toHaveAttribute('aria-expanded', 'true');

      // A name: Cell Cycle, chosen; the drawer closes and the view changes.
      await row(page, CELL_CYCLE).locator('.button').click();
      await expectClosed(page);
      await expect(page).toHaveURL(new RegExp(`/PathwayBrowser/${CELL_CYCLE}(\\?|$)`));
      await expect(bar(page).locator('.phone-title')).toHaveText('Cell Cycle', { timeout: LOAD });
      await expect(page.locator('cr-ehld #ehld svg').first()).toBeAttached({ timeout: LOAD });

      // Opened again, it is on the pathway now on show.
      await openDrawer(page);
      await expect(row(page, CELL_CYCLE).locator('.button.selected')).toBeVisible();
      await expect(row(page, CELL_CYCLE)).toBeInViewport();
    });
  });
}

test.describe('a 390 px phone with a molecule selected', () => {
  test.use(phone());

  test('the drawer opens on the pathway, the molecule having no row', async ({ page }) => {
    await openDiagram(page, `${DEEP}?select=${COMPLEX}`);
    await openDrawer(page);
    const current = row(page, DEEP);
    await expect(current.locator('.button.selected')).toBeAttached({ timeout: LOAD });
    const tree = await boxOf(drawer(page).locator('#events-container'));
    const at = await boxOf(current);
    expect(at.y, 'below the tree top').toBeGreaterThanOrEqual(tree.y);
    expect(at.y + at.height, 'above the tree bottom').toBeLessThanOrEqual(tree.y + tree.height);
  });
});

test.describe('a desktop', () => {
  test.use(DESKTOP);

  test('has the hierarchy panel beside the diagram, and no drawer', async ({ page }) => {
    await openDiagram(page, `${DIAGRAM}?tab=info`);
    await expect(page.locator('#hierarchy-panel cr-event-hierarchy')).toBeVisible();
    await expect(page.locator('#hierarchy-drawer')).toHaveCount(0);
    await expect(page.locator('.drawer-scrim')).toHaveCount(0);
    // A mouse's words, which name neither.
    const info = page.locator('cr-info-tab');
    await expect(info).toContainText('Use the toolbar to search');
    await expect(info).not.toContainText('pathway list');
    await expect(info).not.toContainText('in the menu');
  });
});
