import { test, expect } from './support/backend';

// Searching inside a diagram, and across all of them.
//
// The release document asks for exactly this: "Search on USP10 in the DNA damage
// bypass diagram... Click the 'All Diagrams' tab in the In-Diagram search to view
// search results across all diagrams. The initial hits and the number of hits
// should differ between USP10 in Diagram vs USP10 in All Diagrams."
//
// It is also one of the four things the curators' QA pass found broken outright,
// and each of those blocked a whole section of their checklist from being
// testable. Something that has been broken once is worth a test.

const DNA_DAMAGE_BYPASS = 'R-HSA-73893';
const TERM = 'USP10';

/**
 * Type the term and actually run the search.
 *
 * Filling the box is not enough: the component searches on Enter or on the icon,
 * and Enter searches the current *suggestion*, which is not necessarily what was
 * typed. The icon searches what is in the box.
 */
async function search(page: import('@playwright/test').Page) {
  await page.locator('cr-search input').first().fill(TERM);
  await page.locator('cr-search .search-icon').first().click();
}

test.describe('In-diagram search', () => {
  test.describe.configure({ timeout: 3 * 60 * 1000 });

  test('finds a protein in the current pathway, and more across all of them', async ({ page }) => {
    await page.goto(`/PathwayBrowser/${DNA_DAMAGE_BYPASS}`);
    await page.waitForSelector('#cytoscape canvas', { timeout: 90_000 });

    await search(page);

    // Both scopes are shown at once, each with its own count, so there is no need
    // to switch tabs to compare them -- which is also what makes the comparison
    // meaningful rather than a race between two searches.
    const local = page.locator('cr-search .scope', { hasText: 'Current pathway' });
    const global = page.locator('cr-search .scope', { hasText: 'All pathways' });

    await expect(local).toBeVisible({ timeout: 60_000 });
    await expect(global).toBeVisible();

    const count = async (scope: typeof local) =>
      Number((await scope.locator('.count').innerText()).trim());

    const inThisPathway = await count(local);
    const everywhere = await count(global);

    expect(inThisPathway, `${TERM} hits in ${DNA_DAMAGE_BYPASS}`).toBeGreaterThan(0);
    // The document's point: a protein in one diagram is in others too, so the
    // wider search has to return more. Equal counts mean the scope is ignored.
    expect(everywhere, `${TERM} hits across all pathways`).toBeGreaterThan(inThisPathway);
  });

  test('selecting a result highlights it in the diagram', async ({ page }) => {
    await page.goto(`/PathwayBrowser/${DNA_DAMAGE_BYPASS}`);
    await page.waitForSelector('#cytoscape canvas', { timeout: 90_000 });

    await search(page);
    const result = page.locator('cr-search .result-row').first();
    await expect(result).toBeVisible({ timeout: 60_000 });
    await result.click();

    // Selecting from the search puts the entity in the URL, which is what the
    // diagram, the details panel and a shared link all read.
    await expect(page).toHaveURL(/select=/, { timeout: 30_000 });
  });
});

interface CytoscapeHost extends HTMLElement {
  _cyreg?: { cy?: import('cytoscape').Core };
}

/** The stable ids of what the diagram has selected, once it has selected something. */
async function selectedInDiagram(page: import('@playwright/test').Page) {
  await page.waitForSelector('#cytoscape canvas', { timeout: 90_000 });
  const read = () =>
    page.evaluate(() => {
      const cy = (document.querySelector('#cytoscape') as CytoscapeHost | null)?._cyreg?.cy;
      return (cy?.$(':selected').map((element) => element.data('graph.stId') as string) ?? [])
        .filter(Boolean)
        .sort();
    });
  await expect.poll(async () => (await read()).length, { timeout: 60_000 }).toBeGreaterThan(0);
  return read();
}

// What a search result selects is put in the address, and the diagram selects
// it from there; these start from the address. Each names an entity with no
// box of its own in the diagram, which selected nothing (#1445, #1450).
test.describe('A diagram search result with no box of its own', () => {
  test.describe.configure({ timeout: 3 * 60 * 1000 });

  test('a complex inside a set selects the set it is drawn in (#1450)', async ({ page }) => {
    // "procaspase-8 dimer" is inside the complexes of the set
    // "DISC:procaspase-8-dimer", which is the box (release 98).
    await page.goto('/PathwayBrowser/R-HSA-140534?select=R-HSA-2671817');
    expect(await selectedInDiagram(page)).toContain('R-HSA-2671813');
  });

  test("an entity drawn only in a sub-pathway selects the sub-pathway's box (#1445)", async ({
    page,
  }) => {
    // "ATG5:ATG12" is drawn in Macroautophagy only inside the box of
    // "Selective autophagy", as the curators' example had it selected.
    await page.goto('/PathwayBrowser/R-HSA-1632852?select=R-HSA-5205638');
    expect(await selectedInDiagram(page)).toEqual(['R-HSA-9663891']);
  });

  test('a small selection is shown with what is around it (#1445)', async ({ page }) => {
    // One box, "ATG12:ATG7 dimer": fitted to the view, it filled it at 3.5 or more.
    await page.goto('/PathwayBrowser/R-HSA-1632852?select=R-HSA-9020617');
    await selectedInDiagram(page);
    const view = () =>
      page.evaluate(() => {
        const cy = (document.querySelector('#cytoscape') as CytoscapeHost | null)?._cyreg?.cy;
        if (!cy) return null;
        const box = cy.$(':selected').boundingBox({});
        const extent = cy.extent();
        return {
          zoom: cy.zoom(),
          inView:
            box.x1 >= extent.x1 &&
            box.x2 <= extent.x2 &&
            box.y1 >= extent.y1 &&
            box.y2 <= extent.y2,
        };
      });
    // Once the animation has settled: in view, and no nearer than 1.5.
    await expect.poll(async () => (await view())?.inView, { timeout: 30_000 }).toBe(true);
    await page.waitForTimeout(1500);
    const settled = await view();
    expect(settled?.inView).toBe(true);
    expect(settled?.zoom).toBeLessThanOrEqual(1.5 + 1e-6);
  });
});

/** What the diagram has selected, whether all of it is on screen, and the zoom. */
function diagramView(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const cy = (document.querySelector('#cytoscape') as CytoscapeHost | null)?._cyreg?.cy;
    if (!cy) return null;
    const selected = cy.$(':selected');
    const box = selected.boundingBox({});
    const extent = cy.extent();
    return {
      selected: [...new Set(selected.map((element) => element.data('graph.stId') as string))]
        .filter(Boolean)
        .sort(),
      zoom: cy.zoom(),
      onScreen:
        selected.nonempty() &&
        box.x1 >= extent.x1 &&
        box.x2 <= extent.x2 &&
        box.y1 >= extent.y1 &&
        box.y2 <= extent.y2,
    };
  });
}

// The curators' report (#1445): search ATG12 in Macroautophagy, choose one
// result, then another -- the second must come into view, wherever it is and
// whatever it is, without leaving the diagram the list searched.
test.describe('Choosing one diagram search result after another (#1445)', () => {
  test.describe.configure({ timeout: 3 * 60 * 1000 });

  test('brings each into view in turn', async ({ page }) => {
    const MACROAUTOPHAGY = 'R-HSA-1632852';
    await page.goto(`/PathwayBrowser/${MACROAUTOPHAGY}`);
    await page.waitForSelector('#cytoscape canvas', { timeout: 90_000 });
    await page.locator('cr-search input').first().fill('ATG12');
    await page.locator('cr-search .search-icon').first().click();
    const rows = page.locator('cr-search .result-row');
    await expect(rows.first()).toBeVisible({ timeout: 60_000 });

    // Each result by its name in the list, and what stands for it in the
    // diagram (release 98): far apart, a reaction, one drawn only inside the
    // "Selective autophagy" box, and the protein's many boxes.
    const steps = [
      { name: 'ATG12:ATG7 dimer', shows: ['R-HSA-9020617'] },
      { name: 'ATG12:ATG5:ATG16L2', shows: ['R-HSA-9936621'] },
      { name: 'ATG12:ATG7 dimer', shows: ['R-HSA-9020617'] },
      { name: 'ATG10 transfers ATG12 from ATG10 to ATG5', shows: ['R-HSA-5683588'] },
      { name: 'ATG5:ATG12', shows: ['R-HSA-9663891'] },
      { name: 'ATG12', shows: ['R-HSA-9020617', 'R-HSA-9936621'] },
    ];
    let previous: string[] = [];
    for (const step of steps) {
      // Clicking the chosen row again would unselect it: choose another first.
      const row = rows.filter({ has: page.getByText(step.name, { exact: true }) }).first();
      await row.click();
      await expect
        .poll(async () => (await diagramView(page))?.selected, { timeout: 30_000 })
        .toEqual(expect.arrayContaining(step.shows));
      // Once the move has settled.
      await page.waitForTimeout(1500);
      const view = await diagramView(page);
      expect(view?.onScreen, `${step.name} is on screen after ${previous.join(', ')}`).toBe(true);
      expect(view?.zoom, `${step.name} is shown no nearer than 1.5`).toBeLessThanOrEqual(
        1.5 + 1e-6
      );
      expect(new URL(page.url()).pathname, 'still the diagram searched').toBe(
        `/PathwayBrowser/${MACROAUTOPHAGY}`
      );
      previous = step.shows;
    }
  });
});
