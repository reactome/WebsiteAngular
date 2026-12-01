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
 * the pixels in a row, outward from each edge of the line, where the element
 * under the pointer is the divider or inside it -- and what lies just past
 * them, so a test can say what the strip was over.
 */
async function reach(gutter: Locator, along: number) {
  return gutter.evaluate((el, at) => {
    const box = el.getBoundingClientRect();
    const across = box.height > box.width ? 'x' : 'y';
    const point = (offset: number): [number, number] =>
      across === 'x' ? [offset, at] : [at, offset];
    const hit = (offset: number) => {
      const under = document.elementFromPoint(...point(offset));
      return !!under && el.contains(under);
    };
    const [start, end] = across === 'x' ? [box.left, box.right] : [box.top, box.bottom];
    let before = 0;
    while (before < 20 && hit(start - before - 0.5)) before++;
    let after = 0;
    while (after < 20 && hit(end + after + 0.5)) after++;
    const past = document.elementFromPoint(...point(start - before - 1.5));
    return {
      before,
      after,
      line: Math.round(end - start),
      pastIsTree: !!past?.closest('cr-event-hierarchy [role="treeitem"]'),
    };
  }, along);
}

test.describe('The panel dividers', () => {
  test.describe.configure({ timeout: 3 * 60 * 1000 });

  test('each divider takes the pointer a few pixels either side of its line', async ({ page }) => {
    await openBrowser(page);
    // The line itself is as thin as it was, so nothing around it moved.
    expect((await sideGutter(page).boundingBox())?.width).toBe(4);
    expect((await bottomGutter(page).boundingBox())?.height).toBe(4);

    // Beside the hierarchy, over the tree's rows, whose right-hand ends sit
    // high in the page (z-index 99): both sides of the line, all the way down.
    for (const y of [225, 450, 700, 850]) {
      const side = await reach(sideGutter(page), y);
      expect(side.pastIsTree, `a tree row beside the divider at y=${y}`).toBe(true);
      expect(side.before, `over the tree at y=${y}`).toBeGreaterThanOrEqual(2);
      expect(side.after, `over the diagram at y=${y}`).toBeGreaterThanOrEqual(2);
      expect(side.before + side.line + side.after, `across at y=${y}`).toBeGreaterThanOrEqual(8);
    }
    // Beside the search, at the top, only over the diagram -- but still 8px.
    const top = await reach(sideGutter(page), 30);
    expect(top.before + top.line + top.after, 'across beside the search').toBeGreaterThanOrEqual(8);

    // Above the details panel, clear of the zoom slider in its corner.
    for (const x of [400, 760, 1100, 1400]) {
      const bottom = await reach(bottomGutter(page), x);
      expect(bottom.before, `over the diagram at x=${x}`).toBeGreaterThanOrEqual(2);
      expect(bottom.after, `over the tabs at x=${x}`).toBeGreaterThanOrEqual(1);
      expect(bottom.before + bottom.line + bottom.after, `across at x=${x}`).toBeGreaterThanOrEqual(
        8
      );
    }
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
    await expect(page.getByRole('tab', { name: /Results/ }).first()).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(1500);
    await expect(bottom).toHaveAttribute('aria-valuenow', '16');
    expect(await height(page, '#bottom-panel'), 'still about 16% of the height').toBeLessThan(200);
  });
});
