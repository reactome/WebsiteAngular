import { test, expect } from './support/backend';
import type { Locator, Page } from '@playwright/test';
import { DESKTOP, PHONE, PHONES, expectNoOverflow, phone } from './support/phone';

// Spec 034, User Story 5, T026: on a phone the legend is a tab of the details
// panel, beside Details, Molecules, Info and Download, and the legend's tab on
// the view's right edge, which covered the diagram, is hidden. The tab shows
// the legend the edge shows for the view on screen -- a diagram's, an
// illustration's, with an analysis its colour scale -- and none on the
// overview. The top bar's Legend selects it. At 1280 px the edge tab is as it
// was, and the panel has no Legend tab; so too at a phone's width with a
// mouse (FR-021: the phone's controls are a finger's), where the top bar's
// Legend slides the edge's legend out and back.

const LOAD = 90_000;
/** Cell Cycle Checkpoints: a diagram. */
const DIAGRAM = 'R-HSA-69620';
/** Cell Cycle: an illustration, Cell Cycle Checkpoints' top-level pathway. */
const ILLUSTRATION = 'R-HSA-1640170';
/**
 * A 20-gene analysis, made on beta for analysis-results-layout.spec.ts, and
 * Transcriptional Regulation by TP53, which it colours.
 */
const ANALYSIS = 'MjAyNjExMjQwMzQzMDRfMTM%3D';
const ANALYSED = 'R-HSA-3700989';

// Each test boots the Pathway Browser and waits for a view to draw.
test.describe.configure({ timeout: 3 * 60 * 1000 });

const panel = (page: Page) => page.locator('cr-details-panel');
const legendTab = (page: Page) => panel(page).getByRole('tab', { name: 'Legend' });
const shown = (page: Page) => page.locator('cr-legend-tab');
const edgeTab = (page: Page) => page.locator('#legend-boundary');
const bar = (page: Page) => page.locator('.phone-bar');
const menu = (page: Page) => page.getByRole('menu');

/** How far the edge's legend has slid out: 0 when it is in. */
const edgeOffset = (page: Page) =>
  page.locator('#legend-container').evaluate((element) => {
    const { transform } = getComputedStyle(element);
    return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m41;
  });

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

/** A pathway's illustration, drawn. */
async function openIllustration(page: Page, path: string) {
  await page.goto(`/PathwayBrowser/${path}`);
  await expect(page.locator('cr-ehld #ehld svg').first()).toBeAttached({ timeout: LOAD });
}

/**
 * The diagram's legend graph, wherever it is: its kinds, how many pixels of
 * its canvases are drawn on, and how much of the box's width it spans once
 * fitted to it. A graph whose renderer has given up draws nothing while still
 * having its kinds; one never fitted to its box spans what it happens to.
 */
function legendGraph(legend: Locator) {
  return legend.evaluate((element) => {
    interface Graph {
      nodes(): { length: number };
      elements(): { renderedBoundingBox(): { w: number } };
    }
    const cy = (element as HTMLElement & { _cyreg?: { cy?: Graph } })._cyreg?.cy;
    let drawn = 0;
    for (const canvas of element.querySelectorAll('canvas')) {
      if (!canvas.width || !canvas.height) continue;
      const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height);
      if (!pixels) continue;
      for (let alpha = 3; alpha < pixels.data.length; alpha += 4) if (pixels.data[alpha]) drawn++;
    }
    const span = (cy?.elements().renderedBoundingBox().w ?? 0) / (element.clientWidth || 1);
    return { kinds: cy?.nodes().length ?? 0, drawn, span };
  });
}

/** The Legend tab, a touch target, tapped and selected. */
async function tapLegendTab(page: Page) {
  // The panel is a sheet (T028): at peek its handle alone, so raised by a tap
  // on that first, as a reader would.
  const handle = page.locator('.sheet-header');
  const separator = page.getByRole('separator', { name: 'Resize the details panel' });
  if ((await separator.getAttribute('aria-valuetext')) === "Peek: the pathway's name") {
    await handle.tap();
    await expect(separator).toHaveAttribute('aria-valuetext', 'Half height');
  }
  const tab = legendTab(page);
  await expect(tab).toBeEnabled();
  const box = await boxOf(tab);
  expect(box.height, 'a touch target').toBeGreaterThanOrEqual(44);
  await tab.tap();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/[?&]tab=legend\b/);
  await expect(shown(page)).toBeVisible();
}

/** One finger put down at `at`, moved up by `by` px, lifted. */
async function swipeUp(page: Page, at: { x: number; y: number }, by: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const finger = (share: number) => [{ x: at.x, y: at.y - by * share, id: 0 }];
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

/** Waits for `scroller` to stop: a swipe's scroll runs on after the finger is lifted. */
async function settled(scroller: Locator): Promise<void> {
  let last = -1;
  await expect
    .poll(async () => {
      const top = await scroller.evaluate((e) => e.scrollTop);
      const still = top === last;
      last = top;
      return still;
    })
    .toBe(true);
}

/**
 * A kind drawn in the legend: its node's id, its class, where it is on the
 * page, and how far down the legend it is.
 */
interface Kind {
  id: string;
  name: string;
  x: number;
  y: number;
  down: number;
}

/**
 * The legend's kind `id`, where it is now; or, with `id` null, the first
 * molecule's kind at least `below` px down the legend, brought to the tab's
 * middle by scrolling the tab.
 */
function findKind(legend: Locator, id: string | null, below: number): Promise<Kind | null> {
  return legend.evaluate(
    (element, { id, below }) => {
      interface Node {
        id(): string;
        classes(): string[];
        renderedBoundingBox(): { x1: number; x2: number; y1: number; y2: number };
      }
      const cy = (element as HTMLElement & { _cyreg?: { cy?: { nodes(): Node[] } } })._cyreg?.cy;
      const scroller = element.closest('.legend-tab');
      if (!scroller) return null;
      const view = scroller.getBoundingClientRect();
      const at = element.getBoundingClientRect();
      for (const node of cy?.nodes() ?? []) {
        const bb = node.renderedBoundingBox();
        const [name] = node.classes();
        const down = (bb.y1 + bb.y2) / 2;
        const found = {
          id: node.id(),
          name: name ?? '',
          x: at.left + (bb.x1 + bb.x2) / 2,
          y: at.top + down,
          down,
        };
        if (id !== null) {
          if (node.id() === id) return found;
          continue;
        }
        // A molecule's kind: the legend's titles and lines mark nothing.
        if (!node.classes().includes('PhysicalEntity') || !name || down < below) continue;
        scroller.scrollTop += found.y - (view.top + view.height / 2);
        return found;
      }
      return null;
    },
    { id, below }
  );
}

/**
 * The first kind of the legend at least `below` px down it, brought into view
 * and tapped: that kind is marked in the diagram (`flag=class:…`), as a click
 * marks it.
 */
async function tapKind(page: Page, legend: Locator, scroller: Locator, below: number) {
  const chosen = await findKind(legend, null, below);
  if (!chosen) throw new Error(`no kind of the legend ${below} px down it`);
  await settled(scroller);
  const kind = await findKind(legend, chosen.id, 0);
  if (!kind) throw new Error('the kind has gone');
  const view = await boxOf(scroller);
  expect(kind.y, 'in view').toBeGreaterThan(view.y);
  expect(kind.y, 'in view').toBeLessThan(view.y + view.height);
  await page.touchscreen.tap(kind.x, kind.y);
  await expect
    .poll(() => new URL(page.url()).searchParams.get('flag'))
    .toMatch(new RegExp(`^class:${kind.name}(!|\\.|$)`));
  return kind;
}

for (const { name: screen, use } of PHONES) {
  test.describe(screen, () => {
    test.use(use);

    test("a diagram: no tab on the edge; the Legend tab shows the diagram's legend", async ({
      page,
    }) => {
      await openDiagram(page, `${DIAGRAM}?tab=info`);
      // A finger, as the browser has it: the edge tab is hidden for that.
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
      await expect(edgeTab(page)).toBeHidden();
      await expect(page.locator('#legend-handle')).toBeHidden();
      await tapLegendTab(page);

      // The diagram's own legend, moved into the tab and drawn there, the
      // tab's width and on the screen.
      const legend = shown(page).locator('#legend');
      await expect(legend).toBeVisible();
      await expect(edgeTab(page).locator('#legend')).toHaveCount(0);
      await expect.poll(async () => (await legendGraph(legend)).drawn).toBeGreaterThan(1000);
      expect((await legendGraph(legend)).kinds).toBeGreaterThan(20);
      // Fitted to the tab's width, as the edge's is to its own.
      await expect.poll(async () => (await legendGraph(legend)).span).toBeGreaterThan(0.9);
      expect((await legendGraph(legend)).span).toBeLessThanOrEqual(1);
      // On the screen, once the tab has slid in.
      const width = page.viewportSize()?.width ?? 0;
      await expect
        .poll(async () => {
          const box = await boxOf(legend);
          return box.x >= 0 && box.x + box.width <= width;
        })
        .toBe(true);
      await expectNoOverflow(page);

      // A tap on a kind marks that kind in the diagram, as a click on the
      // edge's legend does. A swipe on the legend scrolls the tab, and a tap
      // after it marks the kind tapped, not one drawn where it was before.
      const scroller = shown(page).locator('.legend-tab');
      const first = await tapKind(page, legend, scroller, 0);
      // Its banner's and its ripple's animations over, so that none ends
      // between the swipe and the next tap: cytoscape forgets where its box was
      // whenever one ends on the page, which would hide a legend that keeps it.
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              document.getAnimations().filter((a) => {
                // Those that end: a spinner's goes on for ever.
                const end = a.effect?.getComputedTiming().endTime;
                return a.playState === 'running' && typeof end === 'number' && Number.isFinite(end);
              }).length
          )
        )
        .toBe(0);
      const view = await boxOf(scroller);
      const before = await scroller.evaluate((e) => e.scrollTop);
      await swipeUp(page, { x: view.x + view.width / 2, y: view.y + view.height - 10 }, 60);
      await expect.poll(() => scroller.evaluate((e) => e.scrollTop)).toBeGreaterThan(before + 20);
      await settled(scroller);
      // Well down the legend, so that the tab scrolls far to show it: a kind
      // the width of a row or two away would have the same name.
      await tapKind(page, legend, scroller, first.down + 150);

      // Another tab gives it back to the edge: Download, from the menu.
      await bar(page).getByRole('button', { name: 'More actions' }).tap();
      await menu(page).getByRole('menuitem', { name: 'Download' }).tap();
      await expect(panel(page).getByRole('tab', { name: 'Download' })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      await expect(shown(page)).toHaveCount(0);
      await expect(edgeTab(page).locator('#legend')).toHaveCount(1);
    });

    test("an illustration: the Legend tab shows the illustration's legend", async ({ page }) => {
      await openIllustration(page, `${ILLUSTRATION}?tab=info`);
      await expect(edgeTab(page)).toBeHidden();
      await tapLegendTab(page);
      const legend = shown(page).locator('#legend');
      await expect(legend.locator('.legend-group').first()).toContainText('Arrow Type');
      await expect(legend.locator('.legend-item img').first()).toBeVisible();
      await expect(edgeTab(page).locator('#legend')).toHaveCount(0);
      await expectNoOverflow(page);
    });

    test("the menu's Legend selects the Legend tab", async ({ page }) => {
      await openDiagram(page, `${DIAGRAM}?tab=info`);
      await bar(page).getByRole('button', { name: 'More actions' }).tap();
      const item = menu(page).getByRole('menuitem', { name: 'Legend' });
      await expect(item).toBeEnabled();
      await item.tap();
      await expect(legendTab(page)).toHaveAttribute('aria-selected', 'true');
      await expect(page).toHaveURL(/[?&]tab=legend\b/);
      await expect(shown(page).locator('#legend')).toBeVisible();
      await expectNoOverflow(page);
    });

    test('the overview: no legend, as on a desktop', async ({ page }) => {
      await page.goto('/PathwayBrowser?tab=info');
      await expect(page.locator('cr-reacfoam')).toBeVisible({ timeout: LOAD });
      await expect(legendTab(page)).toBeDisabled();
      await bar(page).getByRole('button', { name: 'More actions' }).tap();
      await expect(menu(page).getByRole('menuitem', { name: 'Legend' })).toBeDisabled();
      await expectNoOverflow(page);
    });
  });
}

test.describe('a 390 px phone', () => {
  test.use(phone());

  test('with an analysis, the Legend tab has its colour scale too', async ({ page }) => {
    await openIllustration(page, `${ANALYSED}?analysis=${ANALYSIS}&tab=info`);
    await expect(edgeTab(page)).toBeHidden();
    await tapLegendTab(page);
    await expect(shown(page).locator('cr-analysis-legend')).toBeVisible({ timeout: LOAD });
    await expect(shown(page).locator('cr-analysis-legend .palette')).toBeVisible();
    await expect(shown(page).locator('#legend .legend-group').first()).toBeVisible();
    await expectNoOverflow(page);
  });
});

test.describe('a 390 px phone, from one view to another', () => {
  test.use(phone());

  test("with the Legend tab open, the next view's legend takes the last one's place", async ({
    page,
  }) => {
    await openDiagram(page, `${DIAGRAM}?tab=legend`);
    await expect(legendTab(page)).toHaveAttribute('aria-selected', 'true');
    const legend = shown(page).locator('#legend');
    await expect
      .poll(async () => (await legendGraph(legend)).drawn, { timeout: LOAD })
      .toBeGreaterThan(1000);
    // Made in the tab, and fitted to it there.
    await expect.poll(async () => (await legendGraph(legend)).span).toBeGreaterThan(0.9);

    // Cell Cycle, an illustration, chosen in the drawer.
    await bar(page).getByRole('button', { name: 'Pathway hierarchy' }).tap();
    const drawer = page.getByRole('dialog', { name: 'Pathway hierarchy' });
    await drawer.locator(`[st-id="${ILLUSTRATION}"] > .tree-node .button`).first().tap({
      timeout: LOAD,
    });
    await expect(page.locator('cr-ehld #ehld svg').first()).toBeAttached({ timeout: LOAD });
    await expect(legendTab(page)).toHaveAttribute('aria-selected', 'true');
    await expect(shown(page).locator('#legend')).toHaveCount(1);
    await expect(shown(page).locator('#legend .legend-group').first()).toContainText('Arrow Type');
  });
});

test.describe('a 390 px phone turned wider than a phone', () => {
  test.use(phone());

  test('with the Legend tab open, the legend goes back to the edge, the address settled', async ({
    page,
  }) => {
    await openDiagram(page, `${DIAGRAM}?tab=legend`);
    await expect(shown(page).locator('#legend')).toBeVisible();
    const steps = await page.evaluate(() => history.length);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(legendTab(page)).toHaveCount(0);
    await expect(edgeTab(page).locator('#legend')).toHaveCount(1);
    await expect(edgeTab(page)).toBeVisible();
    // The panel falls back to a tab of its own, as for any tab it does not
    // have: a default, not the reader's choice, so no step for Back to undo.
    await expect(page).not.toHaveURL(/[?&]tab=legend\b/);
    expect(await page.evaluate(() => history.length)).toBe(steps);
  });
});

// A desktop reader in a narrow window, or zoomed to 400% (WCAG 1.4.10): the
// phone's top bar, as for the width, but the legend on the edge, as for the
// mouse; the top bar's Legend slides it, as the edge tab's own button does.
test.describe('a 390 px window with a mouse', () => {
  test.use({ ...DESKTOP, viewport: PHONE });

  test("the legend stays on the edge, and the menu's Legend slides it out and back", async ({
    page,
  }) => {
    for (const open of [
      () => openDiagram(page, `${DIAGRAM}?tab=info`),
      () => openIllustration(page, `${ILLUSTRATION}?tab=info`),
    ]) {
      await open();
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(false);
      await expect(bar(page)).toBeVisible();
      await expect(page.locator('#legend-handle')).toBeVisible();
      await expect(panel(page).getByRole('tab', { name: 'Info' })).toBeVisible();
      await expect(legendTab(page)).toHaveCount(0);
      expect(await edgeOffset(page)).toBe(0);

      for (const out of [true, false]) {
        await bar(page).getByRole('button', { name: 'More actions' }).click();
        await menu(page).getByRole('menuitem', { name: 'Legend' }).click();
        if (out) await expect.poll(() => edgeOffset(page)).toBeLessThan(-100);
        else await expect.poll(() => edgeOffset(page)).toBe(0);
        await expect(edgeTab(page).locator('#legend')).toHaveCount(1);
        await expect(shown(page)).toHaveCount(0);
        await expect(page).not.toHaveURL(/[?&]tab=legend\b/);
      }
      await expectNoOverflow(page);
    }
  });
});

test.describe('the desktop', () => {
  test.use(DESKTOP);

  test('the edge tab slides the legend out as before, and the panel has no Legend tab', async ({
    page,
  }) => {
    await openDiagram(page, `${DIAGRAM}?tab=info`);
    await expect(panel(page).getByRole('tab', { name: 'Info' })).toBeVisible();
    await expect(legendTab(page)).toHaveCount(0);
    await expect(shown(page)).toHaveCount(0);

    const handle = page.locator('#legend-handle');
    await expect(handle).toBeVisible();
    const container = page.locator('#legend-container');
    const offset = () =>
      container.evaluate((element) => {
        const { transform } = getComputedStyle(element);
        return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m41;
      });
    expect(await offset()).toBe(0);
    await handle.click();
    await expect.poll(offset).toBeLessThan(-100);
    const legend = edgeTab(page).locator('#legend');
    await expect(legend).toBeVisible();
    await expect.poll(async () => (await legendGraph(legend)).drawn).toBeGreaterThan(1000);
    await handle.click();
    await expect.poll(offset).toBe(0);
  });
});
