import { test, expect } from './support/backend';
import type { Page } from '@playwright/test';
import { DESKTOP, PHONES, expectNoOverflow } from './support/phone';

// Spec 034, User Story 6, T029: on a phone a tap selects. A tap on a molecule
// selects it as a click does (outlined, written to the address), raises the
// sheet to half and, the diagram now shorter, keeps the molecule in view above
// it; under the sheet's handle, now the molecule's name, a line says its type,
// compartment and stable id, with its Details page and Share. A tap on empty
// space clears the selection and lowers the sheet; a drag moves the diagram
// and selects nothing. A tap on a section of an illustration, where svg-pan-zoom
// takes the touch and no click followed, selects it too, and a pathway of the
// overview raises the sheet as well. A link with a selection opens the sheet
// at half. At 1280 px a click selects as before, with no sheet.
//
// The touches are the browser's own (CDP's Input.dispatchTouchEvent and
// Playwright's touchscreen), so the views see a finger, as on a phone.

const LOAD = 90_000;
/** Cell Cycle Checkpoints: a diagram. */
const DIAGRAM = 'R-HSA-69620';
const DIAGRAM_NAME = 'Cell Cycle Checkpoints';
/** Cell Cycle: an illustration. */
const ILLUSTRATION = 'R-HSA-1640170';
/**
 * Expression and translocation of olfactory receptors: a pathway of the
 * overview with none inside it, and the largest such on a phone.
 */
const OVERVIEW_LEAF = 'R-HSA-9752946';

// Each test boots the Pathway Browser and waits for a view to draw.
test.describe.configure({ timeout: 3 * 60 * 1000 });

const handle = (page: Page) => page.locator('.sheet-header');
const summary = (page: Page) => page.locator('cr-sheet-summary');
const divider = (page: Page) => page.getByRole('separator', { name: 'Resize the details panel' });
const selected = (page: Page) => new URL(page.url()).searchParams.get('select');

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Cy {
  container(): HTMLElement;
  width(): number;
  height(): number;
  pan(): Point;
  elements(selector?: string): CyCollection;
  nodes(selector?: string): CyCollection;
}
interface CyElement {
  data(key: string): unknown;
  renderedPosition(): Point;
  renderedBoundingBox(): { x1: number; y1: number; x2: number; y2: number; w: number; h: number };
}
interface CyCollection {
  length: number;
  toArray(): CyElement[];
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
  // The fit's animation over.
  await page.waitForTimeout(1000);
}

/**
 * A molecule of the diagram to tap, whole in the view and big enough for a
 * finger: its stable id and where it is on the page. With `low`, one in the
 * lower part of the view, where the sheet rising to half will cover it.
 */
function moleculeOf(page: Page, low = false) {
  return page.evaluate((low) => {
    const host = document.querySelector('cr-diagram #cytoscape') as
      (HTMLElement & { _cyreg?: { cy?: Cy } }) | null;
    const cy = host?._cyreg?.cy;
    if (!host || !cy) throw new Error('no diagram');
    const view = host.getBoundingClientRect();
    const candidates = cy
      .nodes('.PhysicalEntity')
      .toArray()
      .filter((node) => typeof node.data('graph.stId') === 'string')
      .map((node) => ({ node, box: node.renderedBoundingBox() }))
      // Whole in view, in its lower half, and big enough for a finger to find.
      .filter(
        ({ box }) =>
          box.x1 > 8 &&
          box.x2 < cy.width() - 8 &&
          box.y1 > (low ? cy.height() * 0.6 : 8) &&
          box.y2 < cy.height() - 8 &&
          box.w >= 6 &&
          box.h >= 4
      )
      .sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
    const chosen = candidates[0];
    if (!chosen) throw new Error('no molecule to tap in the view');
    const at = chosen.node.renderedPosition();
    return {
      stId: chosen.node.data('graph.stId') as string,
      x: view.left + at.x,
      y: view.top + at.y,
    };
  }, low);
}

/**
 * The diagram zoomed in about its middle, as a reader's pinch would: fitted,
 * it is a band across the middle of a phone, with nothing where the sheet
 * rises to.
 */
async function zoomIn(page: Page) {
  await page.evaluate(() => {
    const host = document.querySelector('cr-diagram #cytoscape') as
      | (HTMLElement & {
          _cyreg?: {
            cy?: Cy & {
              zoom(): number;
              zoom(to: { level: number; renderedPosition: Point }): void;
            };
          };
        })
      | null;
    const cy = host?._cyreg?.cy;
    if (!cy) throw new Error('no diagram');
    cy.zoom({ level: cy.zoom() * 3, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  });
  await page.waitForTimeout(300);
}

/** Where a molecule is now, in the view's own px, and the view's size. */
function placeOf(page: Page, stId: string) {
  return page.evaluate((stId) => {
    const host = document.querySelector('cr-diagram #cytoscape') as
      (HTMLElement & { _cyreg?: { cy?: Cy } }) | null;
    const cy = host?._cyreg?.cy;
    if (!host || !cy) throw new Error('no diagram');
    const node = cy
      .nodes('.PhysicalEntity')
      .toArray()
      .find((n) => n.data('graph.stId') === stId);
    if (!node) throw new Error(`no ${stId}`);
    return {
      box: node.renderedBoundingBox(),
      height: host.getBoundingClientRect().height,
      width: host.getBoundingClientRect().width,
    };
  }, stId);
}

/** A point of the view with nothing drawn under it, on the page. */
function emptySpot(page: Page) {
  return page.evaluate(() => {
    const host = document.querySelector('cr-diagram #cytoscape') as
      (HTMLElement & { _cyreg?: { cy?: Cy } }) | null;
    const cy = host?._cyreg?.cy;
    if (!host || !cy) throw new Error('no diagram');
    const view = host.getBoundingClientRect();
    const boxes = cy
      .elements()
      .toArray()
      .map((element) => element.renderedBoundingBox());
    for (let y = 40; y < cy.height() - 40; y += 20) {
      for (let x = 80; x < cy.width() - 40; x += 20) {
        const clear = boxes.every(
          (box) => x < box.x1 - 10 || x > box.x2 + 10 || y < box.y1 - 10 || y > box.y2 + 10
        );
        if (clear) return { x: view.left + x, y: view.top + y };
      }
    }
    throw new Error('no empty spot in the view');
  });
}

/** One finger put down at `at`, moved by `by`, lifted. */
async function drag(page: Page, at: Point, by: Point, back = false): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const finger = (share: number) => [{ x: at.x + by.x * share, y: at.y + by.y * share, id: 0 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: finger(0) });
  // With `back`, out and back again, to lift where it went down.
  const shares = Array.from({ length: 10 }, (_, step) => (step + 1) / 10);
  for (const share of back ? [...shares, ...shares.reverse().slice(1), 0] : shares) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: finger(share),
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** An illustration, drawn. */
async function openIllustration(page: Page) {
  await page.goto(`/PathwayBrowser/${ILLUSTRATION}`);
  await expect(page.locator('cr-ehld #ehld svg .svg-pan-zoom_viewport')).toBeAttached({
    timeout: LOAD,
  });
  await page.waitForTimeout(1000);
}

/** A section's middle, where the section itself is what the finger finds. */
function sectionOf(page: Page) {
  return page.evaluate(() => {
    for (const region of document.querySelectorAll('cr-ehld g[id^="REGION"]')) {
      const box = region.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      if (box.width < 20 || box.height < 20) continue;
      if (document.elementFromPoint(x, y)?.closest('g[id^="REGION"]') === region) {
        return { id: region.id, x, y };
      }
    }
    throw new Error('no section to tap');
  });
}

/** A spot of the illustration, above the sheet, in no section. */
function offSections(page: Page) {
  return page.evaluate(() => {
    const view = document.querySelector('cr-ehld #ehld')?.getBoundingClientRect();
    const sheet = document.querySelector('#bottom-panel')?.getBoundingClientRect();
    if (!view || !sheet) throw new Error('no illustration');
    const bottom = Math.min(view.bottom, sheet.top) - 8;
    for (let y = view.top + 8; y < bottom; y += 6) {
      for (let x = view.left + 8; x < view.right - 8; x += 6) {
        const found = document.elementFromPoint(x, y);
        if (found?.closest('cr-ehld') && !found.closest('g[id^="REGION"]')) return { x, y };
      }
    }
    throw new Error('no spot outside the sections');
  });
}

for (const { name: screen, use } of PHONES) {
  test.describe(screen, () => {
    test.use(use);

    test('a tap on a molecule selects it, raises the sheet and keeps the molecule in view', async ({
      page,
    }) => {
      await openDiagram(page, DIAGRAM);
      await expect(divider(page)).toHaveAttribute('aria-valuetext', "Peek: the pathway's name");
      await expect(handle(page)).toHaveText(DIAGRAM_NAME);
      await zoomIn(page);
      const molecule = await moleculeOf(page, true);
      await page.touchscreen.tap(molecule.x, molecule.y);

      // Selected, as a click selects: in the address, and outlined.
      await expect.poll(() => selected(page)).toBe(molecule.stId);
      expect(
        await page.evaluate((stId) => {
          const host = document.querySelector('cr-diagram #cytoscape') as
            (HTMLElement & { _cyreg?: { cy?: Cy } }) | null;
          return (
            host?._cyreg?.cy
              ?.elements(':selected')
              .toArray()
              .some((e) => e.data('graph.stId') === stId) ?? false
          );
        }, molecule.stId)
      ).toBe(true);
      // The sheet at half, telling of it.
      await expect(divider(page)).toHaveAttribute('aria-valuetext', 'Half height');
      await expect(handle(page)).not.toHaveText(DIAGRAM_NAME);
      await expect(summary(page)).toContainText(molecule.stId);
      await expect(summary(page).getByRole('link', { name: 'Details page' })).toHaveAttribute(
        'href',
        `/content/detail/${molecule.stId}`
      );
      await expect(summary(page).getByRole('button', { name: 'Share' })).toBeVisible();
      // Above the sheet: whole in the shorter view.
      await expect
        .poll(
          async () => {
            const { box, height, width } = await placeOf(page, molecule.stId);
            return box.y1 >= 0 && box.y2 <= height && box.x1 >= 0 && box.x2 <= width;
          },
          { message: 'the molecule is above the sheet' }
        )
        .toBe(true);
      await expectNoOverflow(page);
    });

    test('a tap on empty space clears the selection and lowers the sheet', async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      const molecule = await moleculeOf(page);
      await page.touchscreen.tap(molecule.x, molecule.y);
      await expect.poll(() => selected(page)).toBe(molecule.stId);
      await expect(divider(page)).toHaveAttribute('aria-valuetext', 'Half height');
      // Once the molecule has been brought into view.
      await page.waitForTimeout(1000);
      const spot = await emptySpot(page);
      await page.touchscreen.tap(spot.x, spot.y);
      await expect.poll(() => selected(page)).toBeNull();
      await expect(divider(page)).toHaveAttribute('aria-valuetext', "Peek: the pathway's name");
      await expect(handle(page)).toHaveText(DIAGRAM_NAME);
      await expect(summary(page)).toHaveCount(0);
    });

    test('a drag moves the diagram and selects nothing', async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      const molecule = await moleculeOf(page);
      const pan = () =>
        page.evaluate(() => {
          const host = document.querySelector('cr-diagram #cytoscape') as
            (HTMLElement & { _cyreg?: { cy?: Cy } }) | null;
          const at = host?._cyreg?.cy?.pan();
          if (!at) throw new Error('no diagram');
          return at;
        });
      const before = await pan();
      // Starting on the molecule, which a tap would have selected.
      await drag(page, molecule, { x: 0, y: -120 });
      await expect.poll(async () => (await pan()).y).toBeLessThan(before.y - 60);
      await page.waitForTimeout(500);
      expect(selected(page)).toBeNull();
      await expect(divider(page)).toHaveAttribute('aria-valuetext', "Peek: the pathway's name");
    });

    test('Share copies the address of the selection where there is no share sheet', async ({
      page,
      context,
    }) => {
      await page.addInitScript(() => {
        Reflect.deleteProperty(Navigator.prototype, 'share');
      });
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await openDiagram(page, DIAGRAM);
      await page.evaluate(() => navigator.clipboard.writeText(''));
      const molecule = await moleculeOf(page);
      await page.touchscreen.tap(molecule.x, molecule.y);
      const share = summary(page).getByRole('button', { name: 'Share' });
      await share.tap();
      const origin = new URL(page.url()).origin;
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toBe(`${origin}/PathwayBrowser/${DIAGRAM}?select=${molecule.stId}`);
      await expect(summary(page).locator('.status')).toHaveText('Link copied');
    });

    test('a link with a selection opens the sheet at half, telling of it', async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      const molecule = await moleculeOf(page);
      await openDiagram(page, `${DIAGRAM}?select=${molecule.stId}`);
      await expect(divider(page)).toHaveAttribute('aria-valuetext', 'Half height');
      await expect(summary(page)).toContainText(molecule.stId);
    });

    test('a tap on a section of an illustration selects it and raises the sheet', async ({
      page,
    }) => {
      await openIllustration(page);
      const section = await sectionOf(page);
      await page.touchscreen.tap(section.x, section.y);
      await expect.poll(() => selected(page)).toMatch(/^R-HSA-\d+$/);
      await expect(divider(page)).toHaveAttribute('aria-valuetext', 'Half height');
      await expect(summary(page)).toContainText(selected(page) ?? 'none');
    });

    test('on an illustration, a tap off the sections clears, and a drag that comes back selects nothing', async ({
      page,
    }) => {
      await openIllustration(page);
      const section = await sectionOf(page);
      await page.touchscreen.tap(section.x, section.y);
      await expect.poll(() => selected(page)).toMatch(/^R-HSA-\d+$/);
      await expect(divider(page)).toHaveAttribute('aria-valuetext', 'Half height');
      await page.waitForTimeout(1000);
      const spot = await offSections(page);
      await page.touchscreen.tap(spot.x, spot.y);
      await expect.poll(() => selected(page)).toBeNull();
      await expect(divider(page)).toHaveAttribute('aria-valuetext', "Peek: the pathway's name");

      // Out 120 px and back, lifted over the section it went down on, once
      // the sheet is down and the illustration fitted to the space it left.
      await page.waitForTimeout(1000);
      const again = await sectionOf(page);
      await drag(page, again, { x: 0, y: -120 }, true);
      await page.waitForTimeout(500);
      expect(selected(page)).toBeNull();
      await expect(divider(page)).toHaveAttribute('aria-valuetext', "Peek: the pathway's name");
    });

    test('at peek the summary is out of reach', async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      const molecule = await moleculeOf(page);
      await page.touchscreen.tap(molecule.x, molecule.y);
      await expect(divider(page)).toHaveAttribute('aria-valuetext', 'Half height');
      await expect(summary(page)).not.toHaveAttribute('inert');
      await summary(page).locator('button.share').focus();
      await expect(summary(page).locator('button.share')).toBeFocused();
      // Lowered by hand, the selection kept.
      await handle(page).tap();
      await expect(divider(page)).toHaveAttribute('aria-valuetext', "Peek: the pathway's name");
      expect(selected(page)).toBe(molecule.stId);
      await expect(summary(page)).toHaveAttribute('inert');
      // Nor reached by the keyboard: focus does not land on its buttons.
      const share = summary(page).locator('button.share');
      await share.focus();
      await expect(share).not.toBeFocused();
    });

    test('a tap on a pathway of the overview selects it and raises the sheet', async ({ page }) => {
      await page.goto('/PathwayBrowser/');
      type Geometry = { polygonCenterX: number; polygonCenterY: number };
      type Group = { stId?: string; groups?: Group[] };
      type Foam = {
        get(option: 'dataObject'): Group | undefined;
        get(option: 'geometry', group: Group): Geometry | undefined;
      };
      type Probe = { ng?: { getComponent(el: Element): { foamTree(): Foam } | null } };
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const host = document.querySelector('cr-reacfoam');
              const probe = (window as unknown as Probe).ng;
              if (!host || !probe) return 0;
              return probe.getComponent(host)?.foamTree().get('dataObject')?.groups?.length ?? 0;
            }),
          { timeout: LOAD }
        )
        .toBeGreaterThan(0);
      // Roll-out and relaxation.
      await page.waitForTimeout(6000);
      // A pathway with none inside it, so that a tap on its centre selects it
      // wherever the relaxation, which stops after a time, left it. A point
      // fixed in advance, or a larger pathway's centre, can fall in any of the
      // pathways drawn inside it, and most are a few pixels across on a phone.
      const cell = await page.evaluate((leaf) => {
        const host = document.querySelector('cr-reacfoam');
        const canvas = host?.querySelector('canvas')?.getBoundingClientRect();
        const probe = (window as unknown as Probe).ng;
        const foamTree = host && probe?.getComponent(host)?.foamTree();
        if (!canvas || !foamTree) throw new Error('no overview');
        const find = (groups: Group[] = []): Group | undefined =>
          groups.find((group) => group.stId === leaf) ??
          groups.map((group) => find(group.groups)).find(Boolean);
        const group = find(foamTree.get('dataObject')?.groups);
        if (!group || group.groups?.length) throw new Error(`${leaf} is not a pathway alone`);
        const at = foamTree.get('geometry', group);
        if (!at) throw new Error(`${leaf} is not on the map`);
        return { x: canvas.left + at.polygonCenterX, y: canvas.top + at.polygonCenterY };
      }, OVERVIEW_LEAF);
      await page.touchscreen.tap(cell.x, cell.y);
      await expect.poll(() => selected(page)).toBe(OVERVIEW_LEAF);
      await expect(divider(page)).toHaveAttribute('aria-valuetext', 'Half height');
      // Still selected once what is known of it has loaded.
      await expect(summary(page)).toBeVisible();
      expect(selected(page)).toBe(OVERVIEW_LEAF);
    });
  });
}

test.describe('a desktop', () => {
  test.use(DESKTOP);

  test('a click selects as before, with no sheet', async ({ page }) => {
    await openDiagram(page, DIAGRAM);
    const molecule = await moleculeOf(page);
    await page.mouse.click(molecule.x, molecule.y);
    await expect.poll(() => selected(page)).toBe(molecule.stId);
    await expect(handle(page)).toHaveCount(0);
    await expect(summary(page)).toHaveCount(0);
    await expect(divider(page)).toHaveAttribute('aria-valuetext', '20%');
  });
});
