import { type Page, type Request } from '@playwright/test';
import { test, expect } from './support/backend';

/**
 * Selecting in a disease pathway's diagram (#1456).
 *
 * A disease pathway is drawn twice, one over the other: the whole pathway
 * beneath, its normal parts faded, and a layer over it with the disease's own
 * parts. The layer took every click, so a click on a faded molecule or reaction
 * landed on the layer's empty background and selected nothing, while the
 * disease's own elements selected as usual.
 */

// Signaling by FGFR4 in disease.
const DISEASE = 'R-HSA-5655291';
// A complex of the normal pathway, faded: drawn beneath the layer only.
const FADED = 'R-HSA-5654331';
// A set of the disease's own: drawn on the layer.
const DISEASE_SET = 'R-HSA-5655280';
const LOAD = 90_000;

type Box = { x1: number; y1: number; x2: number; y2: number };
/** The diagrams, as the page holds them: only what is used here. */
type Probe = HTMLElement & {
  _cyreg?: {
    cy?: {
      nodes(): {
        length: number;
        filter(test: (node: ProbeNode) => boolean): ProbeNode[];
      };
      elements(): { filter(test: (element: ProbeNode) => boolean): ProbeNode[] };
    };
  };
};
type ProbeNode = {
  data(key: string): unknown;
  visible(): boolean;
  selected(): boolean;
  hasClass(name: string): boolean;
  renderedBoundingBox(options?: object): Box;
};

async function open(page: Page) {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(`/PathwayBrowser/${DISEASE}`);
  await page.waitForFunction(
    () =>
      ['#cytoscape', '#cytoscape-compare'].every(
        (id) =>
          ((document.querySelector(`cr-diagram ${id}`) as Probe | null)?._cyreg?.cy?.nodes()
            .length ?? 0) > 0
      ),
    null,
    { timeout: LOAD }
  );
  // The layer is laid over the whole diagram once both are drawn.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const layer = document.getElementById('disease-container');
        const view = document.querySelector('cr-diagram #cytoscape');
        return layer && view
          ? Math.round(layer.getBoundingClientRect().x - view.getBoundingClientRect().x)
          : null;
      })
    )
    .toBe(0);
}

/** Where, on the page, the visible node for an entity is drawn, and in which of the two. */
const placeOf = (page: Page, stId: string) =>
  page.evaluate((stId) => {
    for (const id of ['#cytoscape-compare', '#cytoscape']) {
      const element = document.querySelector(`cr-diagram ${id}`) as Probe | null;
      const node = element?._cyreg?.cy
        ?.nodes()
        .filter((n) => n.visible() && n.data('graph.stId') === stId)[0];
      if (!element || !node) continue;
      const box = node.renderedBoundingBox({ includeLabels: false });
      const view = element.getBoundingClientRect();
      return {
        in: id,
        x: view.x + (box.x1 + box.x2) / 2,
        y: view.y + (box.y1 + box.y2) / 2,
      };
    }
    return null;
  }, stId);

/** Whether the entity's node in the diagram beneath is selected: highlighted there. */
const selectedBeneath = (page: Page, stId: string) =>
  page.evaluate(
    (stId) =>
      (document.querySelector('cr-diagram #cytoscape') as Probe | null)?._cyreg?.cy
        ?.nodes()
        .filter((n) => n.data('graph.stId') === stId)
        .some((n) => n.selected()) ?? false,
    stId
  );

/**
 * A point on the page with nothing under it, in either diagram: no element of
 * the layer, and nothing beneath but a compartment.
 */
const emptyPlace = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('cr-diagram #cytoscape') as Probe | null;
    const layer = document.querySelector('cr-diagram #cytoscape-compare') as Probe | null;
    if (!view || !layer) return null;
    const boxes = [view, layer].flatMap((element) => {
      const at = element.getBoundingClientRect();
      return (element._cyreg?.cy?.elements().filter((e) => e.visible()) ?? [])
        .filter((e) => !e.hasClass('Compartment'))
        .map((e) => {
          const box = e.renderedBoundingBox();
          return { x1: box.x1 + at.x, y1: box.y1 + at.y, x2: box.x2 + at.x, y2: box.y2 + at.y };
        });
    });
    const area = view.getBoundingClientRect();
    const margin = 20;
    // From the middle out, away from the diagram's controls at its edges.
    for (let dx = 0; dx < area.width / 3; dx += 10)
      for (let dy = 0; dy < area.height / 3; dy += 10)
        for (const [sx, sy] of [
          [1, 1],
          [-1, 1],
          [1, -1],
          [-1, -1],
        ]) {
          const x = area.x + area.width / 2 + sx * dx;
          const y = area.y + area.height / 2 + sy * dy;
          const clear = boxes.every(
            (b) => x < b.x1 - margin || x > b.x2 + margin || y < b.y1 - margin || y > b.y2 + margin
          );
          if (clear) return { x, y };
        }
    return null;
  });

const selected = (page: Page) => new URL(page.url()).searchParams.get('select');

/**
 * Waits, after each selection, for the details panel's requests to finish:
 * one cut short by the next click is recorded as failed, and replayed as a
 * failure, which leaves the panel, and the address, without the selection.
 */
function settling(page: Page): () => Promise<void> {
  const pending = new Set<Request>();
  page.on('request', (request) => {
    if (request.url().includes('/ContentService/')) pending.add(request);
  });
  const finished = (request: Request) => pending.delete(request);
  page.on('requestfinished', finished);
  page.on('requestfailed', finished);
  return () => expect.poll(() => pending.size, { timeout: LOAD }).toBe(0);
}

test.describe('selecting in a disease pathway (#1456)', () => {
  test.describe.configure({ timeout: 3 * 60_000 });

  test('a faded molecule selects, as the disease set does, and the background clears', async ({
    page,
  }) => {
    const settled = settling(page);
    await open(page);

    // Beneath the layer: the click lands on the layer's background.
    const faded = await placeOf(page, FADED);
    if (!faded) throw new Error(`${FADED} is not drawn`);
    expect(faded.in).toBe('#cytoscape');
    await page.mouse.click(faded.x, faded.y);
    await expect.poll(() => selected(page)).toBe(FADED);
    await expect.poll(() => selectedBeneath(page, FADED)).toBe(true);
    await settled();

    // On the layer: as it always did.
    const set = await placeOf(page, DISEASE_SET);
    if (!set) throw new Error(`${DISEASE_SET} is not drawn`);
    expect(set.in).toBe('#cytoscape-compare');
    await page.mouse.click(set.x, set.y);
    await expect.poll(() => selected(page)).toBe(DISEASE_SET);
    // And the faded complex no longer is.
    await expect.poll(() => selectedBeneath(page, FADED)).toBe(false);
    await settled();

    // Back to the faded complex, then nothing: the selection clears.
    const again = await placeOf(page, FADED);
    if (!again) throw new Error(`${FADED} is no longer drawn`);
    await page.mouse.click(again.x, again.y);
    await expect.poll(() => selected(page)).toBe(FADED);
    await settled();
    const empty = await emptyPlace(page);
    if (!empty) throw new Error('no empty place in the diagram');
    await page.mouse.click(empty.x, empty.y);
    await expect.poll(() => selected(page)).toBeNull();
    await expect.poll(() => selectedBeneath(page, FADED)).toBe(false);
    await settled();
  });
});
