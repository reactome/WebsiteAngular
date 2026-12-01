import { type Locator, type Page } from '@playwright/test';
import { test, expect } from './support/backend';

// The two dividers that size the Pathway Browser's panels: beside the hierarchy,
// and above the details panel. A curator found the 4px line hard to grab, so
// each takes the pointer a few pixels either side of it, is a separator a screen
// reader can read and the keyboard can move (the WAI-ARIA window splitter), and
// goes back to its first size on a double-click.

const PATHWAY = '/PathwayBrowser/R-HSA-109606';
const BOOT = 90_000;
// The library's own transition when a size is set, and a little more.
const SETTLE = 500;

// A 20-gene analysis, recorded for analysis-results-layout.spec.ts, and a
// pathway it covers.
const ANALYSIS_TOKEN = 'MjAyNjExMjQwMzQzMDRfMTM%3D';
const ANALYSED_PATHWAY = 'R-HSA-3700989';

// A pathway and a term whose search results fill the hierarchy's top
// (in-diagram-search.spec.ts).
const SEARCHED_PATHWAY = 'R-HSA-73893';
const SEARCH_TERM = 'USP10';

const HIERARCHY = 'Resize the hierarchy panel';
const DETAILS = 'Resize the details panel';

async function openBrowser(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(PATHWAY);
  await expect(page.locator('#view')).toBeVisible({ timeout: BOOT });
  await expect(page.locator('cr-details-panel')).toBeVisible({ timeout: BOOT });
}

const sideGutter = (page: Page) => page.locator('#container > as-split > .as-split-gutter');
const bottomGutter = (page: Page) => page.locator('.content > as-split > .as-split-gutter');

const width = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => el.getBoundingClientRect().width);
const height = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => el.getBoundingClientRect().height);

/**
 * How far either side of its line the divider takes the pointer, on a line
 * crossing it at `along` (a y beside the hierarchy, an x above the details):
 * walking out from the line's middle, past the line itself, the whole pixels
 * in a row that land on one of the divider's strips (`.reach`) -- and whether
 * the pixel past those, on the near side, is a row of the tree, so a test can
 * say what the strip was over. Counting strip pixels rather than distances
 * from the line's edge keeps a strip that is not there at exactly 0, however
 * the line falls on the pixel grid.
 */
async function reach(gutter: Locator, along: number) {
  return gutter.evaluate((el, at) => {
    const box = el.getBoundingClientRect();
    const across = box.height > box.width ? 'x' : 'y';
    const point = (offset: number): [number, number] =>
      across === 'x' ? [offset, at] : [at, offset];
    const under = (offset: number) => document.elementFromPoint(...point(offset));
    const isStrip = (found: Element | null) =>
      !!found && el.contains(found) && found.classList.contains('reach');
    const isLine = (found: Element | null) => !!found && el.contains(found) && !isStrip(found);
    const middle = Math.round(across === 'x' ? box.left + box.width / 2 : box.top + box.height / 2);
    const count = (direction: -1 | 1) => {
      let offset = middle;
      while (Math.abs(offset - middle) < 10 && isLine(under(offset))) offset += direction;
      let strip = 0;
      while (strip < 20 && isStrip(under(offset))) {
        strip++;
        offset += direction;
      }
      return { strip, past: under(offset) };
    };
    const before = count(-1);
    const after = count(1);
    return {
      before: before.strip,
      after: after.strip,
      pastIsTree: !!before.past?.closest('cr-event-hierarchy [role="treeitem"]'),
    };
  }, along);
}

/**
 * A strip `width` pixels wide, as `reach` counts it: at least its width, and
 * one more where the pixel on its outer edge counts as inside it (Chrome
 * rounds the point it is asked about and counts a point on a box's edge as
 * inside the box).
 */
function expectStrip(measured: number, width: number, message: string) {
  expect(measured, message).toBeGreaterThanOrEqual(width);
  expect(measured, message).toBeLessThanOrEqual(width + 1);
}

test.describe('The panel dividers', () => {
  test.describe.configure({ timeout: 3 * 60 * 1000 });

  test('each divider takes the pointer a few pixels either side of its line', async ({ page }) => {
    await openBrowser(page);
    // The line itself is as thin as it was, so nothing around it moved.
    expect((await sideGutter(page).boundingBox())?.width).toBe(4);
    expect((await bottomGutter(page).boundingBox())?.height).toBe(4);

    // Beside the hierarchy, over the tree's rows, whose right-hand ends sit
    // high in the page (z-index 99), and over the diagram: 4px either side.
    for (const y of [225, 450, 700]) {
      const side = await reach(sideGutter(page), y);
      expect(side.pastIsTree, `a tree row beside the divider at y=${y}`).toBe(true);
      expectStrip(side.before, 4, `over the tree at y=${y}`);
      expectStrip(side.after, 4, `over the diagram at y=${y}`);
    }
    // Beside the details panel, whose sticky headers run to the line: only
    // over the tree.
    const beside = await reach(sideGutter(page), 850);
    expectStrip(beside.before, 4, 'over the tree beside the details');
    expect(beside.after, 'over the details panel').toBe(0);
    // Beside the search (y=30) and the species and Overlay row (y=90): only
    // over the diagram.
    for (const y of [30, 90]) {
      const top = await reach(sideGutter(page), y);
      expect(top.before, `over the hierarchy's controls at y=${y}`).toBe(0);
      expectStrip(top.after, 4, `over the diagram at y=${y}`);
    }

    // Above the details panel: 5px over the diagram and 2px over the tabs.
    const box = await bottomGutter(page).boundingBox();
    if (!box) throw new Error('the divider above the details is not on screen');
    for (const x of [400, 760, 1100, 1400]) {
      const bottom = await reach(bottomGutter(page), x);
      expectStrip(bottom.before, 5, `over the diagram at x=${x}`);
      expectStrip(bottom.after, 2, `over the tabs at x=${x}`);
    }
    // Not over the zoom slider in the diagram's corner.
    const corner = await reach(bottomGutter(page), box.x + 20);
    expect(corner.before, 'over the zoom slider').toBe(0);
    expectStrip(corner.after, 2, 'over the tabs beside the slider');
  });

  test('beside the hierarchy, the divider keeps off the search and its results', async ({
    page,
  }) => {
    // The results open in the panel, above the tree, and push the species and
    // Overlay row down: the strip over the tree moves down with it.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/PathwayBrowser/${SEARCHED_PATHWAY}`);
    await expect(page.locator('cr-event-hierarchy [role="treeitem"]').first()).toBeVisible({
      timeout: BOOT,
    });
    await page.locator('cr-search input').first().fill(SEARCH_TERM);
    await page.locator('cr-search .search-icon').first().click();
    await expect(page.locator('cr-search .result-row').first()).toBeVisible({ timeout: BOOT });

    // The results' first row shows before the rest of them have filled the
    // panel's top: measured once they have pushed the species row down.
    await expect
      .poll(async () => (await page.locator('.species-interactor-container').boundingBox())?.y, {
        message: 'the results pushed the species row down',
      })
      .toBeGreaterThan(150);
    const results = await page.locator('.left-top').boundingBox();
    const row = await page.locator('.species-interactor-container').boundingBox();
    if (!results || !row) throw new Error('the search or the species row is not on screen');

    const side = sideGutter(page);
    for (const y of [
      results.y + 80,
      results.y + results.height / 2,
      results.y + results.height - 10,
      row.y + row.height / 2,
    ]) {
      await expect
        .poll(async () => (await reach(side, y)).before, {
          message: `over the search or the species row at y=${Math.round(y)}`,
        })
        .toBe(0);
    }
    const tree = await reach(side, 750);
    expect(tree.pastIsTree, 'a tree row beside the divider below them').toBe(true);
    expectStrip(tree.before, 4, 'over the tree below them');
  });

  test('each divider is a separator a screen reader can read', async ({ page }) => {
    await openBrowser(page);
    const side = page.getByRole('separator', { name: HIERARCHY });
    await expect(side).toHaveAttribute('aria-orientation', 'vertical');
    await expect(side).toHaveAttribute('aria-valuenow', '20');
    await expect(side).toHaveAttribute('aria-valuemin', '0');
    await expect(side).toHaveAttribute('aria-valuemax', '100');
    await expect(side).toHaveAttribute('aria-controls', 'hierarchy-panel');
    await expect(page.locator('#hierarchy-panel cr-event-hierarchy')).toBeAttached();

    const bottom = page.getByRole('separator', { name: DETAILS });
    await expect(bottom).toHaveAttribute('aria-orientation', 'horizontal');
    // The details panel's share, not the diagram's above it.
    await expect(bottom).toHaveAttribute('aria-valuenow', '20');
    await expect(bottom).toHaveAttribute('aria-valuemin', '0');
    await expect(bottom).toHaveAttribute('aria-valuemax', '100');
    await expect(bottom).toHaveAttribute('aria-controls', 'bottom-panel');
    await expect(page.locator('#bottom-panel cr-details-panel')).toBeAttached();

    // Both reached with Tab.
    await expect(side).toHaveAttribute('tabindex', '0');
    await expect(bottom).toHaveAttribute('tabindex', '0');
  });

  test('the arrow keys move each divider, and the size they leave is kept', async ({ page }) => {
    await openBrowser(page);
    const side = page.getByRole('separator', { name: HIERARCHY });
    const hierarchy = await width(page, 'cr-event-hierarchy');
    await side.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await expect(side).toHaveAttribute('aria-valuenow', '34');
    await page.waitForTimeout(SETTLE);
    const widened = await width(page, 'cr-event-hierarchy');
    expect(widened, 'the hierarchy grew by about 14% of 1440px').toBeGreaterThan(hierarchy + 150);
    await page.keyboard.press('Home');
    await expect(side).toHaveAttribute('aria-valuenow', '0');
    await page.keyboard.press('ArrowRight');
    await expect(side).toHaveAttribute('aria-valuenow', '2');

    // Kept as a drag is: hidden and shown again, the hierarchy keeps it.
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await page.waitForTimeout(SETTLE);
    const moved = await width(page, 'cr-event-hierarchy');
    for (let i = 0; i < 2; i++) {
      await page.getByRole('button', { name: 'Layout' }).click();
      await page.getByRole('menuitemcheckbox', { name: 'Hierarchy panel' }).click();
      await page.waitForTimeout(700);
    }
    expect(Math.abs((await width(page, 'cr-event-hierarchy')) - moved)).toBeLessThan(5);

    const bottom = page.getByRole('separator', { name: DETAILS });
    const details = await height(page, 'cr-details-panel');
    await bottom.focus();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Shift+ArrowUp');
    await expect(bottom).toHaveAttribute('aria-valuenow', '32');
    await page.waitForTimeout(SETTLE);
    expect(await height(page, 'cr-details-panel'), 'Up raises the details panel').toBeGreaterThan(
      details + 50
    );
    await page.keyboard.press('ArrowDown');
    await expect(bottom).toHaveAttribute('aria-valuenow', '30');
  });

  test('a double-click puts each divider back where it started', async ({ page }) => {
    await openBrowser(page);
    const hierarchy = await width(page, 'cr-event-hierarchy');
    const side = await sideGutter(page).boundingBox();
    if (!side) throw new Error('the divider beside the hierarchy is not on screen');
    await page.mouse.move(side.x + side.width / 2, side.y + side.height / 4);
    await page.mouse.down();
    await page.mouse.move(side.x + 150, side.y + side.height / 4, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(SETTLE);
    expect(await width(page, 'cr-event-hierarchy'), 'the drag moved it').toBeGreaterThan(
      hierarchy + 100
    );
    const dragged = await sideGutter(page).boundingBox();
    if (!dragged) throw new Error('the divider beside the hierarchy went');
    await page.mouse.dblclick(dragged.x + dragged.width / 2, dragged.y + dragged.height / 4);
    await page.waitForTimeout(SETTLE);
    expect(Math.abs((await width(page, 'cr-event-hierarchy')) - hierarchy)).toBeLessThan(5);
    await expect(page.getByRole('separator', { name: HIERARCHY })).toHaveAttribute(
      'aria-valuenow',
      '20'
    );

    const details = await height(page, 'cr-details-panel');
    const bottom = await bottomGutter(page).boundingBox();
    if (!bottom) throw new Error('the divider above the details is not on screen');
    await page.mouse.move(bottom.x + bottom.width / 4, bottom.y + bottom.height / 2);
    await page.mouse.down();
    await page.mouse.move(bottom.x + bottom.width / 4, bottom.y - 150, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(SETTLE);
    expect(await height(page, 'cr-details-panel'), 'the drag moved it').toBeGreaterThan(
      details + 100
    );
    const raised = await bottomGutter(page).boundingBox();
    if (!raised) throw new Error('the divider above the details went');
    await page.mouse.dblclick(raised.x + raised.width / 4, raised.y + raised.height / 2);
    await page.waitForTimeout(SETTLE);
    expect(Math.abs((await height(page, 'cr-details-panel')) - details)).toBeLessThan(5);
  });

  test('a details panel sized from the keyboard keeps its size when analysis results come in', async ({
    page,
  }) => {
    // Undragged, results open the panel to nearly half the height
    // (analysis-results-layout.spec.ts); a size the reader chose stands.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/PathwayBrowser/${ANALYSED_PATHWAY}`);
    await expect(page.locator('cr-details-panel')).toBeVisible({ timeout: BOOT });
    const bottom = page.getByRole('separator', { name: DETAILS });
    await bottom.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(bottom).toHaveAttribute('aria-valuenow', '16');

    // The results come in without a reload, which would forget the size: the
    // router follows the address the way it does Back and Forward.
    await page.evaluate((search) => {
      history.pushState(null, '', `${location.pathname}?${search}`);
      dispatchEvent(new PopStateEvent('popstate'));
    }, `analysis=${ANALYSIS_TOKEN}`);
    // Something only an analysis draws: the tree's rows take its colours.
    await expect(page.locator('cr-event-hierarchy .analysis').first()).toBeVisible({
      timeout: BOOT,
    });
    await expect(bottom).toHaveAttribute('aria-valuenow', '16');
    expect(await height(page, '#bottom-panel'), 'still about 16% of the height').toBeLessThan(200);
  });
});
