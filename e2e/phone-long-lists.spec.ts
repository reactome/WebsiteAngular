import { test, expect } from './support/backend';
import type { Locator, Page } from '@playwright/test';
import {
  DESKTOP,
  PHONES,
  SMALL_PHONE,
  expectNoOverflow,
  openEverySection,
  phone,
} from './support/phone';

// Spec 034, User Story 4, T021 (FR-016, research R8): on a phone, the details
// panel's long lists are cards: other forms, interactors and cross-references
// with filter chips and "Show N more" after 5; "Other Pathways" grouped by
// top-level pathway, 3 to a group before "Show N more". At desktop width the
// panel is unchanged.

const LOAD = 90_000;
const TP53 = 'R-HSA-69488';
/** TP53's other forms (release 98): 1,328, 1,301 of them disease variants. */
const FORMS = 1328;
const DISEASE_FORMS = 1301;
/** TP53's lower-level pathways (release 98). */
const PATHWAYS = 22;
/**
 * TP53's open Other Forms section on a phone, at most, in px: 488 measured
 * with its 5 cards and chips; 1,005 before, the desktop's facets over a list
 * of all 1,328 scrolling in a box 520 px high.
 */
const OPEN_FORMS_AT_MOST = 700;
/**
 * Where "Stabilization of p53" opens with TP53 selected, from its detail page:
 * the Pathway Browser shows it in its parent's diagram, Cell Cycle Checkpoints.
 */
const OPENED = /\/PathwayBrowser\/R-HSA-69620\?select=R-HSA-69488&tab=details$/;

const panel = (page: Page) => page.locator('cr-description-tab');
const toggle = (page: Page, label: string) =>
  panel(page).getByRole('button', { name: label, exact: true });

/** TP53's detail page, until its last section (Interactors, with its own request) has come. */
async function openTP53(page: Page) {
  await page.goto(`/content/detail/${TP53}`);
  await expect(toggle(page, 'Interactors')).toBeVisible({ timeout: LOAD });
}

/** Open a closed section by a tap, and give its panel. */
async function openSection(page: Page, label: string): Promise<Locator> {
  const button = toggle(page, label);
  await button.tap();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  return page.locator(`[id="${(await button.getAttribute('aria-controls')) ?? ''}"]`);
}

/** A chip, by its words: its label and count ("Disease variants 1,301"). */
const chip = (region: Locator, name: RegExp) => region.getByRole('button', { name });

for (const { name: screen, use } of PHONES) {
  test.describe(screen, () => {
    test.use(use);

    test('Other Forms: 5 cards, "Show N more", and a chip for the disease variants', async ({
      page,
    }) => {
      await openTP53(page);
      const region = await openSection(page, 'Other Forms');
      const cards = region.locator('.other-form-card');
      await expect(cards).toHaveCount(5);
      const more = region.locator('cr-show-more button');
      await expect(more).toHaveText(`Show 20 more of ${(FORMS - 5).toLocaleString('en')}`);
      // Not thousands of px tall, as all 1,328 would be.
      const height = await region.evaluate((el) => el.getBoundingClientRect().height);
      expect(height).toBeLessThanOrEqual(OPEN_FORMS_AT_MOST);

      // The chips: all, reference, disease variants, each with its count.
      await expect(region.locator('cr-filter-chips button')).toHaveText([
        `All ${FORMS.toLocaleString('en')}`,
        `Reference ${FORMS - DISEASE_FORMS}`,
        `Disease variants ${DISEASE_FORMS.toLocaleString('en')}`,
      ]);
      const disease = chip(region, /^Disease variants/);
      await disease.tap();
      await expect(disease).toHaveAttribute('aria-pressed', 'true');
      await expect(cards).toHaveCount(5);
      await expect(cards.locator('.other-forms-disease')).toHaveCount(5);
      await expect(more).toHaveText(`Show 20 more of ${(DISEASE_FORMS - 5).toLocaleString('en')}`);

      // A step at a time.
      await more.tap();
      await expect(cards).toHaveCount(25);
      await expect(more).toHaveText(`Show 20 more of ${(DISEASE_FORMS - 25).toLocaleString('en')}`);

      // Reference: its 27, and no disease tag among them.
      await chip(region, /^Reference/).tap();
      await expect(cards).toHaveCount(5);
      await expect(cards.locator('.other-forms-disease')).toHaveCount(0);
    });

    test('Interactors: cards with every column of the table, and chips', async ({ page }) => {
      await openTP53(page);
      const region = await openSection(page, 'Interactors');
      const cards = region.locator('.interactor-card');
      await expect(cards).toHaveCount(5, { timeout: LOAD });
      await expect(region.locator('mat-table')).toHaveCount(0);
      const [first] = await cards.all();
      if (!first) throw new Error('no card');
      // Gene name, identifier, species, Reactome entities, evidence, MI score.
      await expect(first.locator('.card-title')).toHaveText('MDM2');
      await expect(first).toContainText('UniProt:Q00987');
      await expect(first).toContainText('Homo sapiens');
      await expect(first).toContainText('Reactome entities: 11');
      await expect(first).toContainText('Evidence: 122');
      await expect(first).toContainText('MI score: 1.00');
      await expect(region.locator('cr-show-more button')).toHaveText('Show 20 more of 244');

      const inReactome = chip(region, /^In Reactome/);
      await expect(inReactome).toHaveText('In Reactome 189');
      await inReactome.tap();
      await expect(inReactome).toHaveAttribute('aria-pressed', 'true');
      await expect(region.locator('cr-show-more button')).toHaveText('Show 20 more of 184');
      await chip(region, /^Not in Reactome/).tap();
      await expect(cards.first()).toContainText('Reactome entities: 0');
    });

    test('External Reference: its cross-references as cards, with chips by database', async ({
      page,
    }) => {
      test.setTimeout(2 * 60 * 1000);
      await openTP53(page);
      const region = await openSection(page, 'External Reference');
      const xrefs = region.locator('cr-cross-references');
      const cards = xrefs.locator('.xref-card');
      await expect(cards).toHaveCount(5, { timeout: LOAD });
      await expect(xrefs.locator('cr-filter-chips button')).toHaveText([
        'All 370',
        'PDB 295',
        'ENSEMBL 35',
        'RefSeq 25',
        'Others 15',
      ]);
      await expect(xrefs.locator('cr-show-more button')).toHaveText('Show 20 more of 365');
      await chip(xrefs, /^RefSeq/).tap();
      await expect(cards.locator('.database')).toHaveText(Array(5).fill('RefSeq'));
      await expect(xrefs.locator('cr-show-more button')).toHaveText('Show 20 more');
      // The 15 databases with one identifier each, together.
      await chip(xrefs, /^Others/).tap();
      await xrefs.locator('cr-show-more button').tap();
      await expect(cards).toHaveCount(15);
      await expect(xrefs.locator('cr-show-more button')).toHaveCount(0);
    });

    test('External Reference: the chips stay put while the 3D viewer loads', async ({ page }) => {
      // The viewer's spinner was a row above its box, and went when the viewer
      // came: the chips below moved up ~48 px, and a tap on one landed on the
      // card beneath (this file's chips test, failing on CI). The spinner is
      // over the box now, so the box is one height from loading to drawn.
      test.setTimeout(2 * 60 * 1000);
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route(/\/pdbe-molstar@/, async (route) => {
        await held;
        await route.fallback();
      });
      await openTP53(page);
      const region = await openSection(page, 'External Reference');
      const viewer = region.locator('cr-structure-viewer');
      const chips = region.locator('cr-cross-references cr-filter-chips');
      await expect(viewer.getByRole('progressbar', { name: 'Loading the 3D viewer' })).toBeVisible({
        timeout: LOAD,
      });
      await expect(chips).toBeVisible({ timeout: LOAD });
      // The chips' distance below the viewer's top: the page may scroll meanwhile.
      const below = async () => {
        const [v, c] = await Promise.all([viewer.boundingBox(), chips.boundingBox()]);
        if (!v || !c) throw new Error('the viewer or the chips have no box');
        return c.y - v.y;
      };
      const before = await below();

      release();
      await expect(viewer.locator('.structure-container .msp-plugin')).toBeAttached({
        timeout: LOAD,
      });
      await expect(viewer.getByRole('progressbar')).toHaveCount(0);
      expect(await below()).toBe(before);
    });

    test('Other Pathways: grouped by top-level pathway, the counts adding up', async ({ page }) => {
      await openTP53(page);
      const region = await openSection(page, 'Other Pathways');
      const groups = region.locator('.pathway-group');
      // Grouped once the hierarchy has come.
      await expect(groups.first().locator('.pathway-group-name')).toHaveText('Cell Cycle', {
        timeout: LOAD,
      });
      const counts = await groups.locator('.pathway-group-count').allTextContents();
      expect(counts.length).toBeGreaterThan(1);
      expect(counts.reduce((sum, n) => sum + Number(n), 0)).toBe(PATHWAYS);
      // At most 3 cards a group, and "Show N more" for the rest.
      for (const group of await groups.all()) {
        const count = Number(await group.locator('.pathway-group-count').textContent());
        await expect(group.locator('.pathway-card')).toHaveCount(Math.min(3, count));
        const more = group.locator('cr-show-more button');
        if (count > 3) await expect(more).toHaveText(`Show ${count - 3} more`);
        else await expect(more).toHaveCount(0);
      }
      // Each card: a name, a stable id and a Diagram button.
      const card = groups.first().locator('.pathway-card').first();
      await expect(card.locator('.card-title')).toHaveText('Stabilization of p53');
      await expect(card.locator('.pathway-id')).toHaveText('R-HSA-69541');
      await card.getByRole('button', { name: 'Diagram' }).tap();
      await expect(page).toHaveURL(OPENED, {
        timeout: LOAD,
      });
    });
  });
}

test.describe('a 320 px phone, every section open', () => {
  test.use(phone(SMALL_PHONE));

  test('TP53: nothing off the side, with every list shown longer', async ({ page }) => {
    test.setTimeout(3 * 60 * 1000);
    await openTP53(page);
    await openEverySection(page, LOAD);
    await expect(panel(page).locator('.pathway-group-name').first()).toHaveText('Cell Cycle', {
      timeout: LOAD,
    });
    // From the last: a group's button goes once its group is whole, which would
    // move those after it.
    const buttons = panel(page).locator('cr-show-more button');
    for (let i = (await buttons.count()) - 1; i >= 0; i--) await buttons.nth(i).tap();
    await expectNoOverflow(page);
    // Nor inside the panel's content, which scrolls sideways on its own.
    expect(
      await panel(page)
        .locator('#details > .content')
        .evaluate((el) => el.scrollWidth - el.clientWidth)
    ).toBe(0);
  });
});

test.describe('a 390 px phone, Other Pathways opened first', () => {
  test.use(phone());

  test("the Locations section's species stays as chosen, its hierarchy already loaded", async ({
    page,
  }) => {
    // A chemical found in many species' diagrams: its Locations tree has a
    // species selector. Other Pathways, opened first, has asked for the tree
    // already, so the Locations section reads the answer kept.
    await page.goto('/content/detail/R-ALL-1806199');
    await expect(toggle(page, 'Other Pathways')).toBeVisible({ timeout: LOAD });
    const pathways = await openSection(page, 'Other Pathways');
    await expect(pathways.locator('.pathway-group-name').first()).toBeVisible({ timeout: LOAD });
    const locations = await openSection(page, 'Locations');
    const select = locations.locator('.species-select');
    await expect(select).toBeVisible();
    await select.selectOption('Mus musculus');
    await page.waitForTimeout(1000);
    await expect(select).toHaveValue('Mus musculus');
    await expect(locations.locator('.root-entry').first()).toBeVisible();
  });
});

test.describe('a 1280 px desktop', () => {
  test.use(DESKTOP);

  test("TP53: the lists as before, no cards; a pathway opens where the phone's Diagram does", async ({
    page,
  }) => {
    await page.goto(`/content/detail/${TP53}`);
    await expect(panel(page).locator('cr-interactors-table mat-table')).toBeVisible({
      timeout: LOAD,
    });
    await expect(panel(page).locator('.other-forms-facets')).toBeVisible();
    await expect(panel(page).locator('.other-forms-row')).toHaveCount(FORMS);
    await expect(panel(page).locator('cr-cross-references .row').first()).toBeVisible();
    await expect(panel(page).locator('.other-pathway')).toHaveCount(PATHWAYS);
    await expect(panel(page).locator('.card, cr-filter-chips, cr-show-more')).toHaveCount(0);

    await panel(page).locator('.other-pathway', { hasText: 'Stabilization of p53' }).click();
    await expect(page).toHaveURL(OPENED, {
      timeout: LOAD,
    });
  });

  test("a compartment chosen here does not hide forms once the window is a phone's", async ({
    page,
  }) => {
    await page.goto(`/content/detail/${TP53}`);
    const cytosol = panel(page).locator('.facet-option', { hasText: /^\s*cytosol/ });
    await cytosol.click({ timeout: LOAD });
    await expect(cytosol).toHaveClass(/active/);
    await page.setViewportSize({ width: 390, height: 844 });
    const button = toggle(page, 'Other Forms');
    // The sidebar, open at desktop width, stays open over the page: what is
    // checked is the list, not who covers it.
    await button.dispatchEvent('click');
    const region = page.locator(`[id="${(await button.getAttribute('aria-controls')) ?? ''}"]`);
    // The phone has no compartment chips: all the forms, as its "All" says.
    await expect(region.locator('cr-filter-chips button').first()).toHaveText(
      `All ${FORMS.toLocaleString('en')}`
    );
    await expect(region.locator('cr-show-more button')).toHaveText(
      `Show 20 more of ${(FORMS - 5).toLocaleString('en')}`
    );
  });
});
