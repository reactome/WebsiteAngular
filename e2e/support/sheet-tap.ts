/**
 * What the specs of a tap in the Pathway Browser on a phone share (spec 034,
 * T029 and T030): the views they open, where to tap in them, and the sheet's
 * parts they read.
 */
import { expect, type Page } from '@playwright/test';

export const LOAD = 90_000;
/** Cell Cycle Checkpoints: a diagram. */
export const DIAGRAM = 'R-HSA-69620';
export const DIAGRAM_NAME = 'Cell Cycle Checkpoints';
/** Cell Cycle: an illustration. */
export const ILLUSTRATION = 'R-HSA-1640170';
/**
 * Expression and translocation of olfactory receptors: a pathway of the
 * overview with none inside it, and the largest such on a phone.
 */
export const OVERVIEW_LEAF = 'R-HSA-9752946';

export const handle = (page: Page) => page.locator('.sheet-header');
export const summary = (page: Page) => page.locator('cr-sheet-summary');
export const divider = (page: Page) =>
  page.getByRole('separator', { name: 'Resize the details panel' });
export const selected = (page: Page) => new URL(page.url()).searchParams.get('select');

interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Cy {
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
export async function openDiagram(page: Page, path: string) {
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
export function moleculeOf(page: Page, low = false) {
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
export async function zoomIn(page: Page) {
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
export function placeOf(page: Page, stId: string) {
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
export function emptySpot(page: Page) {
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
export async function drag(page: Page, at: Point, by: Point, back = false): Promise<void> {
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
export async function openIllustration(page: Page) {
  await page.goto(`/PathwayBrowser/${ILLUSTRATION}`);
  await expect(page.locator('cr-ehld #ehld svg .svg-pan-zoom_viewport')).toBeAttached({
    timeout: LOAD,
  });
  await page.waitForTimeout(1000);
}

/** A section's middle, where the section itself is what the finger finds. */
export function sectionOf(page: Page) {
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
export function offSections(page: Page) {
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

type Geometry = {
  polygonCenterX: number;
  polygonCenterY: number;
  boxTop: number;
  boxHeight: number;
};
type Group = { stId?: string; groups?: Group[] };
type Foam = {
  get(option: 'dataObject'): Group | undefined;
  get(option: 'geometry', group: Group): Geometry | undefined;
};
type Probe = { ng?: { getComponent(el: Element): { foamTree(): Foam } | null } };

/** The overview at `address`, its pathways laid out. */
export async function openOverview(page: Page, address: string): Promise<void> {
  await page.goto(address);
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
}

/**
 * The overview, drawn and relaxed, and where to tap OVERVIEW_LEAF on it.
 *
 * A pathway with none inside it, so that a tap on its centre selects it
 * wherever the relaxation, which stops after a time, left it. A point fixed in
 * advance, or a larger pathway's centre, can fall in any of the pathways drawn
 * inside it, and most are a few pixels across on a phone.
 */
export async function overviewLeaf(page: Page): Promise<Point> {
  await openOverview(page, '/PathwayBrowser/');
  return page.evaluate((leaf) => {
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
}

/**
 * Where the overview is drawn, and where `stId` is drawn on it, in px from the
 * page's top: what the sheet's rise must leave in view (spec 034, T046).
 */
export async function overviewPlace(
  page: Page,
  stId: string
): Promise<{ mapBottom: number; top: number; bottom: number }> {
  return page.evaluate((wanted) => {
    const host = document.querySelector('cr-reacfoam');
    const canvas = host?.querySelector('canvas')?.getBoundingClientRect();
    const probe = (window as unknown as Probe).ng;
    const foamTree = host && probe?.getComponent(host)?.foamTree();
    if (!canvas || !foamTree) throw new Error('no overview');
    const find = (groups: Group[] = []): Group | undefined =>
      groups.find((group) => group.stId === wanted) ??
      groups.map((group) => find(group.groups)).find(Boolean);
    const group = find(foamTree.get('dataObject')?.groups);
    const at = group && foamTree.get('geometry', group);
    if (!at) throw new Error(`${wanted} is not on the map`);
    return {
      mapBottom: canvas.bottom,
      top: canvas.top + at.boxTop,
      bottom: canvas.top + at.boxTop + at.boxHeight,
    };
  }, stId);
}
