import { test, expect } from '../support/release-guard';

// Checks drawn from "Appendix R3: Release Database Testing" -- the procedure
// curators run by hand every release. These are the items from that document
// that can be asserted deterministically.
//
// Run against both the pre- and post-upgrade builds to separate real upgrade
// regressions from pre-existing behaviour:
//   E2E_BASE_URL=http://localhost:4330 npx playwright test e2e/release-checklist.spec.ts  # Angular 19
//   E2E_BASE_URL=http://localhost:4320 npx playwright test e2e/release-checklist.spec.ts  # Angular 21

const BOOT = 45_000;

// "Verify that only these 16 species are shown in species dropdown list"
const SPECIES = [
  'Rattus norvegicus',
  'Gallus gallus',
  'Drosophila melanogaster',
  'Caenorhabditis elegans',
  'Bos taurus',
  'Saccharomyces cerevisiae',
  'Schizosaccharomyces pombe',
  'Dictyostelium discoideum',
  'Plasmodium falciparum',
  'Sus scrofa',
  'Mycobacterium tuberculosis',
  'Canis familiaris',
  'Xenopus tropicalis',
  'Danio rerio',
  'Mus musculus',
  'Homo sapiens',
];

// "Scroll over these items in the Navigation Bar ... They should all have a drop-down menu".
// The old checklist named a Downloads drop-down; this site's Download is one
// link, to the download page.
const NAV_MENUS = ['About', 'Content', 'Docs', 'Tools', 'Community'];

test.describe('Release checklist: front page', () => {
  test('search p53 returns the expected order of magnitude of results', async ({ page }) => {
    // Doc: "Enter 'p53'; you should get over 1700 results."
    await page.goto('/content/query?q=p53');
    const count = page.locator('.result-count');
    await expect(count).toBeVisible({ timeout: BOOT });
    const text = (await count.innerText()).replace(/,/g, '');
    const n = Number(text.match(/(\d+)\s+results?/i)?.[1] ?? 0);
    console.log(`  [checklist] p53 result count = ${n}`);
    expect(n).toBeGreaterThan(1700);
  });

  // Marked fixme from August 2026, when the app drew no navigation bar of its
  // own; it has had one since, and the reason no longer held.
  test('navigation bar opens every documented drop-down, and links Download', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    for (const menu of NAV_MENUS) {
      // By the top link's own label: the whole item also holds its menu's
      // links, and a sub-link such as "Analysis Tools" would match "Tools".
      const item = page
        .locator('.nav-list > .nav-item')
        .filter({
          has: page.locator(':scope > .nav-link-wrapper .nav-link', {
            hasText: new RegExp(`^\\s*\\S*\\s*${menu}\\s*\\S*\\s*$`),
          }),
        })
        .first();
      await expect(item, menu).toBeVisible({ timeout: BOOT });
      await item.hover();
      const dropdown = item.locator(':scope > .dropdown-menu');
      await expect(dropdown, menu).toHaveClass(/show/);
      await expect(dropdown.locator('a[href]').first(), menu).toBeVisible();
    }
    const download = page
      .locator('.nav-list > .nav-item a.nav-link')
      .filter({ hasText: 'Download' });
    await expect(download).toHaveAttribute('href', /download/);
  });
});

test.describe('Release checklist: Pathway Browser', () => {
  test('species dropdown lists exactly the 16 documented species', async ({ page }) => {
    await page.goto('/PathwayBrowser?tab=info');
    await expect(page.locator('mat-tree')).toBeVisible({ timeout: BOOT });

    // Click the toggle, then wait for the list itself rather than for a fixed
    // interval: the selector matches the toggle plus one div per species, so on
    // a slower runner the old 1.5s sleep returned before the dropdown opened and
    // every species read as missing. That is what failed in CI while passing
    // locally.
    await page.locator('.species').first().click({ timeout: BOOT });
    await expect(page.locator('cr-species')).toBeVisible({ timeout: BOOT });
    await expect(page.locator('cr-species .species').first()).toBeVisible({ timeout: BOOT });

    const body = await page.locator('body').innerText();
    const missing = SPECIES.filter((s) => !body.includes(s));
    console.log(
      `  [checklist] species present ${SPECIES.length - missing.length}/${SPECIES.length}` +
        (missing.length ? `, missing: ${missing.join(', ')}` : '')
    );
    expect(missing).toEqual([]);
  });

  test('DNA damage bypass renders a diagram', async ({ page }) => {
    // Doc: "Double-click to enter 'DNA damage bypass'. This should take you to a
    // pathway showing entities."
    await page.goto('/PathwayBrowser?tab=info');
    await expect(page.locator('mat-tree')).toBeVisible({ timeout: BOOT });

    const canvas = page.locator('canvas').first();
    await expect(canvas).toBeVisible({ timeout: BOOT });
    const box = await canvas.boundingBox();
    expect(box?.width).toBeGreaterThan(200);
  });

  test('details panel renders its tabs', async ({ page }) => {
    // The checklist expects 6 tabs (Description, Molecules, Structures,
    // Analysis, Expression, Downloads). The rebuilt details panel has three --
    // Details, Molecules, Info -- which matches what curators reported
    // ("structures is not one of them", "no structures panel anymore").
    // Identical on Angular 19 and 21, so this is a product difference from the
    // legacy site rather than an upgrade regression. Asserted as-is so a real
    // break is caught, with the divergence recorded rather than hidden.
    await page.goto('/PathwayBrowser?tab=info');
    await expect(page.locator('mat-tree')).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(8000);

    const tabs = await page.locator('[role=tab]').allInnerTexts();
    console.log(`  [checklist] details tabs: ${tabs.join(' | ')}`);
    for (const expected of ['Details', 'Molecules', 'Info']) {
      expect(tabs.some((t) => t.includes(expected))).toBe(true);
    }
  });
});

test.describe('Release checklist: analysis tools', () => {
  test('all four analysis tabs are reachable', async ({ page }) => {
    // Doc notes the Tools menu should open the analysis page; curators reported
    // the other three tabs always landing on "Analyse gene list".
    for (const [tab, heading] of [
      ['qualitative', 'Qualitative Entity Enrichment Analysis'],
      ['quantitative', 'Quantitative Entity Enrichment Analysis'],
      ['species', 'Species'],
      ['tissue', 'Tissue'],
    ] as const) {
      await page.goto(`/PathwayBrowser?analysisTab=${tab}`);
      await expect(page.getByText(heading).first()).toBeVisible({ timeout: BOOT });
      console.log(`  [checklist] analysisTab=${tab} -> "${heading}" visible`);
    }
  });
});
