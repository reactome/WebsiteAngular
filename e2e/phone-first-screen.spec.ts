import { test, expect } from './support/backend';
import type { Page } from '@playwright/test';
import {
  DESKTOP,
  PHONES,
  SMALL_PHONE,
  expectNoOverflow,
  openEverySection,
  phone,
} from './support/phone';

// Spec 034, User Story 4, T020 (FR-014, FR-015): on a phone the details panel
// opens with what the object is (type, species and compartment as chips), its
// ids with buttons that copy them, a summary of at most two sentences with
// where it comes from, and tiles with the counts the panel has loaded, each
// opening its section. At desktop width the panel is unchanged.

const LOAD = 90_000;

const TP53 = 'R-HSA-69488';
const COMPLEX = 'R-HSA-114268'; // BAD:BCL-2: no reference entity, no summation
const PATHWAY = 'R-HSA-1640170'; // Cell Cycle

const first = (page: Page) => page.locator('cr-description-tab cr-first-screen');
const toggle = (page: Page, label: string) =>
  page.locator('cr-description-tab').getByRole('button', { name: label, exact: true });
const tile = (page: Page, label: string) =>
  first(page)
    .locator('.tile')
    .filter({ has: page.locator('.tile-label', { hasText: label }) });

/** The sentences of a plain text: each ends at a full stop that a capital follows, or at its end. */
function sentences(text: string): string[] {
  return text.trim().split(/(?<=\.)\s+(?=[A-Z])/);
}

/** A detail page on a phone, once the first screen and the last of its sections are there. */
async function openDetail(page: Page, id: string, last: string) {
  await page.goto(`/content/detail/${id}`);
  await expect(first(page)).toBeVisible({ timeout: LOAD });
  await expect(toggle(page, last)).toBeVisible({ timeout: LOAD });
}

for (const { name: screen, use } of PHONES) {
  test.describe(screen, () => {
    test.use(use);

    test('TP53 opens with its chips, its ids and two sentences from UniProt', async ({ page }) => {
      await openDetail(page, TP53, 'Interactors');
      await expect(first(page).locator('.chip')).toHaveText([
        'Protein',
        'Homo sapiens',
        'nucleoplasm',
      ]);
      await expect(first(page).locator('.id-text')).toHaveText(['R-HSA-69488', 'P04637']);
      await expect(first(page).locator('.id-label')).toHaveText(['Reactome', 'UniProt']);
      await expect(first(page).locator('.summary-label')).toHaveText('From UniProt');
      const text = await first(page).locator('.summary-text').innerText();
      expect(text).toMatch(/^Multifunctional transcription factor/);
      expect(sentences(text)).toHaveLength(2);
      expect(text).not.toMatch(/PubMed|ECO:|By similarity/);
      // Before the sections: the first thing under the name.
      const [summary, overview] = await Promise.all([
        first(page).locator('.summary').boundingBox(),
        toggle(page, 'Overview').boundingBox(),
      ]);
      expect((summary?.y ?? Infinity) < (overview?.y ?? 0)).toBe(true);
    });

    test("a pathway's summary is its own summation", async ({ page }) => {
      await openDetail(page, PATHWAY, 'Authorship');
      await expect(first(page).locator('.chip')).toHaveText(['Pathway', 'Homo sapiens']);
      await expect(first(page).locator('.summary-label')).toHaveText('Summary');
      const text = await first(page).locator('.summary-text').innerText();
      expect(text).toMatch(/^The replication of the genome and the subsequent segregation/);
      expect(sentences(text)).toHaveLength(2);
      // An event has no Other Pathways list to count: its one tile is the
      // species its events were predicted in.
      await expect(first(page).locator('.tile-label')).toHaveText(['Species inferred']);
      await expect(first(page).locator('.tile-count')).toHaveText('14');
    });

    test('an entity with neither summary has no empty box', async ({ page }) => {
      await openDetail(page, COMPLEX, 'Authorship');
      await expect(first(page).locator('.chip').first()).toHaveText('Complex');
      await expect(first(page).locator('.summary, .summary-label, .summary-text')).toHaveCount(0);
      // Nothing it shows is empty.
      const empty = await first(page).evaluate(
        (host) =>
          [...host.children].filter(
            (child) => !child.classList.contains('copied') && !child.textContent.trim()
          ).length
      );
      expect(empty).toBe(0);
    });

    test('the tiles count what the panel has loaded; a tile with nothing is left out', async ({
      page,
    }) => {
      await openDetail(page, TP53, 'Interactors');
      await expect(first(page).locator('.tile-label')).toHaveText(
        ['Pathways', 'Other forms', 'Species inferred'],
        {
          timeout: LOAD,
        }
      );
      for (const count of await first(page).locator('.tile-count').allInnerTexts())
        expect(Number(count)).toBeGreaterThan(0);

      // The complex has no other forms (no reference entity): no tile for them.
      await openDetail(page, COMPLEX, 'Authorship');
      await expect(first(page).locator('.tile-label')).toHaveText(['Pathway', 'Species inferred'], {
        timeout: LOAD,
      });
      await expect(first(page).locator('.tile-count')).toHaveText(['1', '6']);
    });

    test('a tile opens its section and brings it to the top', async ({ page }) => {
      await openDetail(page, TP53, 'Interactors');
      const section = toggle(page, 'Inferences');
      await expect(section).toHaveAttribute('aria-expanded', 'false');
      // Every tile there first: one arriving late would move the section after the scroll.
      await expect(first(page).locator('.tile-label')).toHaveText(
        ['Pathways', 'Other forms', 'Species inferred'],
        { timeout: LOAD }
      );
      await tile(page, 'Species inferred').tap();
      await expect(section).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('cr-description-tab .inferences')).toBeVisible({ timeout: LOAD });
      // Under the site's sticky header (65 px).
      await expect
        .poll(() => section.evaluate((el) => Math.round(el.getBoundingClientRect().top)), {
          timeout: 10_000,
        })
        .toBeLessThan(100);
      expect(await section.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(
        60
      );
      // Only that one.
      await expect(toggle(page, 'Other Forms')).toHaveAttribute('aria-expanded', 'false');
    });

    test('the copy buttons copy the ids', async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await openDetail(page, TP53, 'Interactors');
      for (const id of ['R-HSA-69488', 'P04637']) {
        await page.evaluate(() => navigator.clipboard.writeText(''));
        const button = first(page).getByRole('button', { name: `Copy ${id}` });
        await button.tap();
        await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(id);
        await expect(button.locator('mat-icon')).toHaveText('check');
      }
    });

    test('the overview is the first closed section, with every fact it had', async ({ page }) => {
      await openDetail(page, TP53, 'Interactors');
      const overview = toggle(page, 'Overview');
      await expect(overview).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('cr-description-overview')).toBeHidden();
      await overview.tap();
      const facts = page.locator('cr-description-overview');
      await expect(facts).toBeVisible();
      await expect(facts).toContainText('Synonyms');
      await expect(facts).toContainText('Cellular tumor antigen p53');
    });
  });
}

test.describe('a 320 px phone', () => {
  test.use(phone(SMALL_PHONE));

  for (const [name, id, last] of [
    ['TP53', TP53, 'Interactors'],
    ['the complex', COMPLEX, 'Authorship'],
    ['the pathway', PATHWAY, 'Authorship'],
  ] as const) {
    test(`${name}: nothing off the side, closed or with every section open`, async ({ page }) => {
      test.setTimeout(3 * 60 * 1000);
      await openDetail(page, id, last);
      await expectNoOverflow(page);
      // Nor inside the first screen, whose overflow the panel's own sideways
      // scroll (the detail page's styles) would hide from the page.
      const inside = await first(page).evaluate((host) => ({
        wider: host.scrollWidth - host.clientWidth,
        past: Math.round(host.getBoundingClientRect().right - window.innerWidth),
      }));
      expect(inside.wider, 'the first screen is wider than itself').toBeLessThanOrEqual(0);
      expect(inside.past, 'the first screen reaches past the screen').toBeLessThanOrEqual(0);
      await openEverySection(page, LOAD);
      await expectNoOverflow(page);
    });
  }
});

test.describe('a 1280 px desktop', () => {
  test.use(DESKTOP);

  test('the panel opens on its overview, as before, with no first screen', async ({ page }) => {
    await page.goto(`/content/detail/${TP53}`);
    await expect(page.locator('cr-description-overview')).toBeVisible({ timeout: LOAD });
    await expect(page.locator('cr-first-screen')).toHaveCount(0);
    await expect(page.locator('cr-description-tab .phone-section-toggle')).toHaveCount(0);
  });
});
