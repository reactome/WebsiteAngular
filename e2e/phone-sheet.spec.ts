import { test, expect } from './support/backend';
import type { Locator, Page } from '@playwright/test';
import { DESKTOP, PHONES, expectNoOverflow } from './support/phone';

// Spec 034, User Story 6, T028: on a phone the details panel is a bottom
// sheet. It starts at peek, its handle showing the pathway's name, with the
// diagram keeping at least 80% of the screen's height (SC-005). A drag on the
// handle settles at the nearest of peek, half and full; the divider above it
// keeps its keys and what it says to a screen reader (FR-027), stepping between
// the heights: Up and Down, Home for peek and End for full. A tap on the handle
// raises it to half and lowers it again; a link that names a tab, there to be
// read, opens it at half. At 1280 px the divider is as it was.
//
// The touches are the browser's own (CDP's Input.dispatchTouchEvent), so the
// sheet sees touch pointers, as on a phone.

const LOAD = 90_000;
/** Cell Cycle Checkpoints: a diagram. */
const DIAGRAM = 'R-HSA-69620';
const NAME = 'Cell Cycle Checkpoints';

// Each test boots the Pathway Browser and waits for a view to draw.
test.describe.configure({ timeout: 3 * 60 * 1000 });

const sheet = (page: Page) => page.locator('#bottom-panel');
const handle = (page: Page) => page.locator('.sheet-header');
const divider = (page: Page) => page.getByRole('separator', { name: 'Resize the details panel' });
/** The split the diagram and the sheet share: the height under the top bar. */
const split = (page: Page) => page.locator('.content > as-split');

interface Point {
  readonly x: number;
  readonly y: number;
}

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

/** One finger put down at `at`, moved up by `rise` px (down when negative), lifted. */
async function swipe(page: Page, at: Point, rise: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const finger = (share: number) => [{ x: at.x, y: at.y - rise * share, id: 0 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: finger(0) });
  for (let step = 1; step <= 10; step++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: finger(step / 10),
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** The sheet's handle, swiped up by a share of the split's height. */
async function swipeHandle(page: Page, share: number) {
  const box = await boxOf(handle(page));
  const height = (await boxOf(split(page))).height;
  await swipe(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, share * height);
}

/** The sheet's height as a share of the split's, once it has settled. */
async function expectSheetAt(page: Page, height: 'peek' | 'half' | 'full') {
  const text = { peek: "Peek: the pathway's name", half: 'Half height', full: 'Full height' };
  await expect(divider(page)).toHaveAttribute('aria-valuetext', text[height]);
  const share = async () => {
    const whole = (await boxOf(split(page))).height;
    return (await boxOf(sheet(page))).height / whole;
  };
  if (height === 'peek') {
    // The handle alone: its own 48 px.
    await expect.poll(async () => Math.round((await boxOf(sheet(page))).height)).toBe(48);
  } else {
    // The gutter's 4 px is the split's too.
    const expected = height === 'half' ? 0.5 : 1;
    await expect.poll(share).toBeGreaterThan(expected - 0.02);
    await expect.poll(share).toBeLessThan(expected + 0.01);
  }
}

for (const { name: screen, use } of PHONES) {
  test.describe(screen, () => {
    test.use(use);

    test("the sheet peeks with the pathway's name, the diagram keeping 80% of the screen", async ({
      page,
    }) => {
      await openDiagram(page, DIAGRAM);
      await expect(handle(page)).toHaveText(NAME);
      await expectSheetAt(page, 'peek');
      const view = await boxOf(page.locator('#view'));
      const screenHeight = await page.evaluate(() => window.innerHeight);
      expect(view.height / screenHeight).toBeGreaterThanOrEqual(0.8);
      // The handle is at the bottom of the screen (to a pixel: the split's
      // fractions leave a part of one).
      const box = await boxOf(handle(page));
      expect(Math.abs(box.y + box.height - screenHeight)).toBeLessThan(1);
      await expectNoOverflow(page);
    });

    test('a drag settles at the nearest height', async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      await expectSheetAt(page, 'peek');
      // Up a third: nearer half than peek.
      await swipeHandle(page, 0.33);
      await expectSheetAt(page, 'half');
      // Up most of the rest: full.
      await swipeHandle(page, 0.4);
      await expectSheetAt(page, 'full');
      // Down a little: back to full, where it started, not left where the
      // finger let go.
      await swipeHandle(page, -0.1);
      await expectSheetAt(page, 'full');
      // Down most of the way: peek.
      await swipeHandle(page, -0.85);
      await expectSheetAt(page, 'peek');
      // The page itself did not move.
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
    });

    test('the keys step between the heights (FR-027)', async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      await divider(page).focus();
      await expect(divider(page)).toHaveAttribute('aria-controls', 'bottom-panel');
      await page.keyboard.press('ArrowUp');
      await expectSheetAt(page, 'half');
      await page.keyboard.press('End');
      await expectSheetAt(page, 'full');
      await page.keyboard.press('ArrowDown');
      await expectSheetAt(page, 'half');
      await page.keyboard.press('Home');
      await expectSheetAt(page, 'peek');
      await page.keyboard.press('ArrowDown');
      await expectSheetAt(page, 'peek');
    });

    test('a link that names a tab opens the sheet at half, on that tab', async ({ page }) => {
      await openDiagram(page, `${DIAGRAM}?tab=download`);
      await expectSheetAt(page, 'half');
      await expect(page.locator('cr-download-tab')).toBeVisible();
    });

    test("a reload opens at peek, though the address holds the panel's own tab", async ({
      page,
    }) => {
      await openDiagram(page, DIAGRAM);
      // The panel writes its default tab into the address on every load.
      await expect.poll(() => new URL(page.url()).searchParams.get('tab')).not.toBeNull();
      await openDiagram(
        page,
        new URL(page.url()).pathname.replace('/PathwayBrowser/', '') + new URL(page.url()).search
      );
      await expectSheetAt(page, 'peek');
    });

    test('a tap on the handle raises the sheet to half and lowers it again', async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      await handle(page).tap();
      await expectSheetAt(page, 'half');
      // At half the panel's tabs show under the handle.
      await expect(page.locator('cr-details-panel').getByRole('tab').first()).toBeVisible();
      await handle(page).tap();
      await expectSheetAt(page, 'peek');
    });
  });
}

test.describe('a desktop', () => {
  test.use(DESKTOP);

  test('the divider is as it was: no handle, a share in percent, steps of 2%', async ({ page }) => {
    await openDiagram(page, DIAGRAM);
    await expect(handle(page)).toHaveCount(0);
    await expect(sheet(page)).not.toHaveClass(/\bsheet\b/);
    await expect(divider(page)).toHaveAttribute('aria-valuetext', '20%');
    await divider(page).focus();
    await page.keyboard.press('ArrowUp');
    await expect(divider(page)).toHaveAttribute('aria-valuetext', '22%');
    await page.keyboard.press('End');
    await expect(divider(page)).toHaveAttribute('aria-valuetext', '100%');
  });
});
