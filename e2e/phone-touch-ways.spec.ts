import { test, expect } from './support/backend';
import type { Page } from '@playwright/test';
import { DESKTOP, PHONES } from './support/phone';
import {
  DIAGRAM,
  ILLUSTRATION,
  OVERVIEW_LEAF,
  moleculeOf,
  openDiagram,
  openIllustration,
  openOverview,
  overviewLeaf,
  sectionOf,
  selected,
  summary,
  type Cy,
} from './support/sheet-tap';

// Spec 034, User Story 6, T030 (FR-026): every action a mouse takes with a
// right- or a double-click has a finger's way, and no single tap takes one
// twice. A long press on a molecule opens the popup a right-click opens; a
// tap on a sub-pathway or an interacting pathway already selected opens its
// diagram, as a double-click does, and so does Open diagram in the sheet; a
// second tap on an illustration's section opens it; in the overview, Up a
// level in the sheet does what the right-click does, and Open diagram what
// the double-click does. A desktop's mouse is as before: a long press opens
// nothing, a single click opens nothing.
//
// The touches are the browser's own (CDP's Input.dispatchTouchEvent and
// Playwright's touchscreen), so the views see a finger, as on a phone.

/** A diagram with a pathway of its own drawn in it, as a box. */
const WITH_PATHWAYS = 'R-HSA-69620';
/** G1/S DNA Damage Checkpoints: drawn inside WITH_PATHWAYS, with no diagram of its own. */
const DRAWN_INSIDE = 'R-HSA-69615';
/** Olfactory Signaling Pathway: the pathway OVERVIEW_LEAF is in. */
const LEAF_PARENT = 'R-HSA-381753';

// Each test boots the Pathway Browser and waits for a view to draw.
test.describe.configure({ timeout: 3 * 60 * 1000 });

const popup = (page: Page) => page.locator('cr-entity-popup .entity-popup');
const pathwayOf = (page: Page) => new URL(page.url()).pathname.split('/').at(-1);

/**
 * Each pathway the address opens from now on: one entry per navigation, so
 * that a tap that opens one twice says so.
 */
function pathwaysOpened(page: Page): string[] {
  const opened: string[] = [];
  let last = pathwayOf(page);
  page.on('framenavigated', (frame) => {
    if (frame !== page.mainFrame()) return;
    const now = new URL(frame.url()).pathname.split('/').at(-1);
    if (now !== last) opened.push(now ?? '');
    last = now;
  });
  return opened;
}

/** A finger held still on `at` for `ms`, then lifted. */
async function press(page: Page, at: { x: number; y: number }, ms: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const touchPoints = [{ x: at.x, y: at.y, id: 0 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
  await page.waitForTimeout(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** A box of the diagram standing for another pathway: its stable id and where it is. */
function pathwayBoxOf(page: Page) {
  return page.evaluate(() => {
    const host = document.querySelector('cr-diagram #cytoscape') as
      (HTMLElement & { _cyreg?: { cy?: Cy } }) | null;
    const cy = host?._cyreg?.cy;
    if (!host || !cy) throw new Error('no diagram');
    const view = host.getBoundingClientRect();
    const box = cy
      .nodes('.SUB.Pathway, .Interacting.Pathway')
      .toArray()
      .map((node) => ({ node, box: node.renderedBoundingBox() }))
      .filter(
        ({ node, box }) =>
          typeof node.data('graph.stId') === 'string' &&
          box.x1 > 8 &&
          box.x2 < cy.width() - 8 &&
          box.y1 > 8 &&
          box.y2 < cy.height() - 8
      )
      .sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)[0];
    if (!box) throw new Error('no pathway box in the view');
    const at = box.node.renderedPosition();
    return {
      stId: box.node.data('graph.stId') as string,
      x: view.left + at.x,
      y: view.top + at.y,
    };
  });
}

for (const { name: screen, use } of PHONES) {
  test.describe(screen, () => {
    test.use(use);

    test('a long press on a molecule opens its popup, a tap does not', async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      const molecule = await moleculeOf(page);
      await page.touchscreen.tap(molecule.x, molecule.y);
      await expect.poll(() => selected(page)).toBe(molecule.stId);
      await page.waitForTimeout(1000);
      await expect(popup(page)).toHaveCount(0);

      const again = await moleculeOf(page);
      await press(page, again, 900);
      await expect(popup(page)).toBeVisible();
      // Still open once the finger is lifted, and about that molecule.
      await page.waitForTimeout(500);
      await expect(popup(page)).toBeVisible();
      expect(selected(page)).toBe(again.stId);
    });

    test("the browser's own menu after a long press leaves the popup open", async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      const molecule = await moleculeOf(page);
      await press(page, molecule, 900);
      await expect(popup(page)).toBeVisible();
      // What Chrome on Android fires for a long press, about when the popup
      // opens; Chrome on a desktop's emulation does not.
      await page.evaluate((at) => {
        // The diagram's own canvas, not the popup now over it.
        const target = document.querySelector('cr-diagram #cytoscape canvas');
        if (!target) throw new Error('no diagram');
        target.dispatchEvent(
          new PointerEvent('contextmenu', {
            pointerType: 'touch',
            bubbles: true,
            cancelable: true,
            clientX: at.x,
            clientY: at.y,
          })
        );
      }, molecule);
      await page.waitForTimeout(500);
      await expect(popup(page)).toBeVisible();
    });

    test('Open diagram is not offered for a pathway drawn inside the one open', async ({
      page,
    }) => {
      await openDiagram(page, `${WITH_PATHWAYS}?select=${DRAWN_INSIDE}`);
      await expect(summary(page)).toContainText(DRAWN_INSIDE);
      await expect(summary(page).getByRole('button', { name: 'Share' })).toBeVisible();
      await expect(summary(page).getByRole('button', { name: 'Open diagram' })).toHaveCount(0);
    });

    test('a pathway box opens with a second tap, or Open diagram, each once', async ({ page }) => {
      await openDiagram(page, WITH_PATHWAYS);
      const opened = pathwaysOpened(page);
      const box = await pathwayBoxOf(page);
      await page.touchscreen.tap(box.x, box.y);
      await expect.poll(() => selected(page)).toBe(box.stId);
      await expect(summary(page).getByRole('button', { name: 'Open diagram' })).toBeVisible();
      // One tap selects and opens nothing.
      await page.waitForTimeout(1500);
      expect(opened).toEqual([]);

      // Where the box is now, the sheet risen under it.
      const again = await pathwayBoxOf(page);
      expect(again.stId).toBe(box.stId);
      await page.touchscreen.tap(again.x, again.y);
      await expect.poll(() => pathwayOf(page)).toBe(box.stId);
      await page.waitForTimeout(1500);
      expect(opened).toEqual([box.stId]);

      // Back, and the sheet's button.
      await openDiagram(page, WITH_PATHWAYS);
      const fromButton = pathwaysOpened(page);
      const third = await pathwayBoxOf(page);
      await page.touchscreen.tap(third.x, third.y);
      await summary(page).getByRole('button', { name: 'Open diagram' }).tap();
      await expect.poll(() => pathwayOf(page)).toBe(third.stId);
      await page.waitForTimeout(1500);
      expect(fromButton).toEqual([third.stId]);
    });

    test("a second tap on an illustration's section opens its diagram, once", async ({ page }) => {
      await openIllustration(page);
      const opened = pathwaysOpened(page);
      const section = await sectionOf(page);
      await page.touchscreen.tap(section.x, section.y);
      await expect.poll(() => selected(page)).toMatch(/^R-HSA-\d+$/);
      const stId = selected(page);
      await page.waitForTimeout(1500);
      expect(opened).toEqual([]);
      expect(pathwayOf(page)).toBe(ILLUSTRATION);

      // Where the section is now, the sheet risen under it.
      const again = await sectionOf(page);
      await page.touchscreen.tap(again.x, again.y);
      await expect.poll(() => pathwayOf(page)).toBe(stId);
      await page.waitForTimeout(1500);
      expect(opened).toEqual([stId]);
    });

    test('in the overview, Up a level from a link that names no path', async ({ page }) => {
      // As a search's choice or a link leaves it: the selection, and no path.
      await openOverview(page, `/PathwayBrowser/?select=${OVERVIEW_LEAF}`);
      await expect(summary(page)).toContainText(OVERVIEW_LEAF);
      await summary(page).getByRole('button', { name: 'Up a level' }).tap();
      await expect.poll(() => selected(page)).toBe(LEAF_PARENT);
    });

    test('in the overview, Up a level and Open diagram in the sheet', async ({ page }) => {
      const cell = await overviewLeaf(page);
      await page.touchscreen.tap(cell.x, cell.y);
      await expect.poll(() => selected(page)).toBe(OVERVIEW_LEAF);
      const path = new URL(page.url()).searchParams.get('path')?.split(';') ?? [];
      expect(path.length).toBeGreaterThan(0);

      // Up a level: the pathway it is in, selected in its place.
      await summary(page).getByRole('button', { name: 'Up a level' }).tap();
      await expect.poll(() => selected(page)).toBe(path.at(-1));
      await expect(summary(page)).toContainText(path.at(-1) ?? 'none');

      // Open diagram: that pathway's, once.
      const opened = pathwaysOpened(page);
      await summary(page).getByRole('button', { name: 'Open diagram' }).tap();
      await expect.poll(() => pathwayOf(page)).toBe(path.at(-1));
      await page.waitForTimeout(1500);
      expect(opened).toEqual([path.at(-1)]);
    });
  });
}

test.describe('a desktop', () => {
  test.use(DESKTOP);

  test('a mouse held down opens no popup, and a click opens no pathway', async ({ page }) => {
    await openDiagram(page, WITH_PATHWAYS);
    const opened = pathwaysOpened(page);
    const molecule = await moleculeOf(page);
    await page.mouse.move(molecule.x, molecule.y);
    await page.mouse.down();
    await page.waitForTimeout(900);
    await page.mouse.up();
    await page.waitForTimeout(500);
    await expect(popup(page)).toHaveCount(0);

    // Clicked twice, slowly: selected, not opened.
    const box = await pathwayBoxOf(page);
    await page.mouse.click(box.x, box.y);
    await expect.poll(() => selected(page)).toBe(box.stId);
    await page.waitForTimeout(1000);
    await page.mouse.click(box.x, box.y);
    await page.waitForTimeout(1500);
    expect(opened).toEqual([]);
    await expect(summary(page)).toHaveCount(0);
  });
});
