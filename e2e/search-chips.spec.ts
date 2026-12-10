import { test, expect } from './support/backend';
import type { Locator, Page } from '@playwright/test';
import { DESKTOP, PHONES, expectNoOverflow, phone } from './support/phone';

// The search page on a phone (spec 034, Story 3, FR-011): the counts by type
// are one row of chips, "All" first, and every other filter a second row, each
// a tap; "Show filters" is gone; the React-to-Me invitation is one line; each
// result a compact row (its type's icon, its name, its stable id), the first
// within 300 px of the page's top. At desktop width the page is as it was.

const LOAD = 90_000;

/** A search the recordings carry, with types, species, compartments, keywords and pages. */
const APOPTOSIS = '/content/query?q=apoptosis';
const TP53 = '/content/query?q=TP53';

/**
 * As a deployment that offers React-to-Me (development, as beta): its
 * invitation is above the results, the most the phone has to fit above them.
 */
async function offeringAnswers(page: Page) {
  await page.addInitScript(() => {
    (window as Window & { __APP_ENV?: string }).__APP_ENV = 'development';
  });
}

/** An element's box, which a visible element has. */
async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error(`${locator.toString()} has no box`);
  return found;
}

const typeRow = (page: Page) => page.getByRole('group', { name: 'Types' });
const chip = (row: Locator, name: string) =>
  row.getByRole('button', { name: new RegExp(`^${name} \\d+$`) });

/** The results, in: a search's first row, and its chips. */
async function openResults(page: Page, url: string) {
  await offeringAnswers(page);
  await page.goto(url);
  await expect(page.locator('.search-entry').first()).toBeVisible({ timeout: LOAD });
  // The proteins come in a second round: until then their group says so, and
  // its first row is not yet the page's first.
  await expect(page.locator('.protein-loading-msg')).toHaveCount(0, { timeout: LOAD });
}

/** The address's values of one filter. */
const filterOf = (page: Page, name: string) => new URL(page.url()).searchParams.getAll(name);

for (const { name, use } of PHONES) {
  test.describe(`The search page on ${name}`, () => {
    test.use(use);

    test('the first result is near the top, under two rows of chips', async ({ page }) => {
      await openResults(page, TP53);

      const types = typeRow(page);
      await expect(types).toBeVisible();
      const all = types.getByRole('button').first();
      await expect(all).toHaveText(/^\s*All \d+\s*$/);
      await expect(all).toHaveAttribute('aria-pressed', 'true');
      await expect(chip(types, 'Protein')).toHaveAttribute('aria-pressed', 'false');
      await expect(page.getByRole('group', { name: 'Species' })).toBeVisible();

      // The drawer's button, the result count's row and the open sidebar give way.
      await expect(page.getByRole('button', { name: /filters/i })).toHaveCount(0);
      await expect(page.locator('#search-filters')).toBeHidden();

      // The invitation: one line, and still the button that asks.
      const ask = page.getByRole('button', { name: /^Ask React-to-Me about/ });
      await expect(ask).toBeVisible();
      await expect(page.locator('.search-answer__ask-note')).toBeHidden();
      const askBox = await box(ask);
      expect(askBox.height, 'the invitation is one line').toBeLessThanOrEqual(44);
      expect(askBox.height, 'the invitation is a touch target').toBeGreaterThanOrEqual(40);

      // What the results start with near the top: for TP53, which names one
      // protein exactly, its best-match card (spec 034, FR-012;
      // phone-best-match.spec.ts), the rows under it.
      const lead = page.locator('app-best-match');
      expect((await box(lead)).y, "the results' top").toBeLessThanOrEqual(300);

      // A compact row: its type's icon, its name, its stable id, and no more.
      const first = page.locator('.search-entry').first();
      await expect(first.locator('.subject-icon')).toBeVisible();
      await expect(first.locator('.entry-name')).toBeVisible();
      await expect(first.locator('.entry-name .highlighting').first()).toBeVisible();
      await expect(first.locator('.entry-id')).toHaveText(/^R-HSA-\d+$/);
      await expect(first.locator('.entry-species')).toBeHidden();
      await expect(first.locator('.entry-reference')).toBeHidden();

      // Every chip, the invitation and each result's link are touch targets.
      const heights = await page
        .locator('.phone-chip, .search-entry .entry-name')
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
      expect(heights.length).toBeGreaterThan(2);
      expect(Math.min(...heights), 'the shortest target').toBeGreaterThanOrEqual(40);

      await expectNoOverflow(page);
    });

    test('a type chip filters with one tap, and "All" brings every type back', async ({ page }) => {
      await openResults(page, APOPTOSIS);
      const groups = page.locator('.result-group');
      await expect.poll(() => groups.count()).toBeGreaterThan(1);
      // A group's page buttons are touch targets too.
      const pageButton = page.locator('.group-pagination .page-btn').first();
      expect((await box(pageButton)).height, 'a page button').toBeGreaterThanOrEqual(44);

      const types = typeRow(page);
      await chip(types, 'Reaction').tap();
      await expect.poll(() => filterOf(page, 'types')).toEqual(['Reaction']);
      await expect(chip(types, 'Reaction')).toHaveAttribute('aria-pressed', 'true');
      await expect(types.getByRole('button').first()).toHaveAttribute('aria-pressed', 'false');
      // Reactions only: one group, and no website pages beside it.
      await expect(groups).toHaveCount(1);
      await expect(page.locator('.search-entry').first()).toBeVisible();
      // A long name wraps as text, its match inline in it: a flex box laid the
      // match out as a column of its own beside the rest of the name.
      const layouts = await page
        .locator('.search-entry .entry-name')
        .evaluateAll((names) => names.map((name) => getComputedStyle(name).display));
      expect(layouts.length).toBeGreaterThan(1);
      expect(layouts.filter((display) => display.includes('flex'))).toEqual([]);
      await expectNoOverflow(page);

      await types.getByRole('button', { name: /^All \d+$/ }).tap();
      await expect.poll(() => filterOf(page, 'types')).toEqual([]);
      await expect(types.getByRole('button').first()).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(() => groups.count()).toBeGreaterThan(1);
    });

    test('a species chip filters with one tap', async ({ page }) => {
      await openResults(page, APOPTOSIS);
      const species = page.getByRole('group', { name: 'Species' });
      const mouse = chip(species, 'Mus musculus');
      // It is further along its row: the row scrolls to it, the page does not.
      await mouse.tap();
      await expect.poll(() => filterOf(page, 'species')).toEqual(['Mus musculus']);
      await expect(chip(species, 'Mus musculus')).toHaveAttribute('aria-pressed', 'true');
      // The chosen species leads its row.
      await expect(species.getByRole('button').first()).toHaveText(/^\s*Mus musculus \d+\s*$/);
      await expect(page.locator('.search-entry').first()).toBeVisible({ timeout: LOAD });
      await expect(page.locator('.search-entry .entry-id').first()).toHaveText(/^R-MMU-/);
      await expectNoOverflow(page);
    });

    test('every filter the desktop offers is a chip', async ({ page }) => {
      await openResults(page, APOPTOSIS);
      await expect(page.locator('.chip-group')).not.toHaveCount(0);
      // The sidebar is still drawn, hidden: its options are the desktop's.
      const offered = await page.locator('#search-filters .facet-section').evaluateAll((sections) =>
        sections.flatMap((section) => {
          const title = section.querySelector('.facet-title span')?.textContent.trim() ?? '';
          return [...section.querySelectorAll('.facet-name')].map(
            (option) => `${title}: ${option.textContent.trim()}`
          );
        })
      );
      const chips = await page.locator('.phone-chips [role="group"]').evaluateAll((groups) =>
        groups.flatMap((group) => {
          const kind = group.getAttribute('aria-label') ?? '';
          return [...group.querySelectorAll('.phone-chip')]
            .map((button) => button.firstChild?.textContent?.trim() ?? '')
            .filter((value) => kind !== 'Types' || value !== 'All')
            .map((value) => `${kind}: ${value}`);
        })
      );
      expect(offered.length).toBeGreaterThan(20);
      expect(chips.sort()).toEqual(offered.sort());
    });
  });
}

test.describe('The search page on a 390 px phone, finding nothing', () => {
  test.use(phone());

  test('a filter still applied can be taken off', async ({ page }) => {
    // A filter carried over to a search with no results: no facets, so no
    // chips; the row of chosen filters is the way to take it off.
    await page.goto('/content/query?q=xyzzy_no_match_99999&species=Mus%20musculus');
    await expect(page.getByRole('heading', { name: /No results found/ })).toBeVisible({
      timeout: LOAD,
    });
    await expect(page.locator('.phone-chips')).toHaveCount(0);
    const chosen = page.locator('.active-filters .filter-chip');
    await expect(chosen).toHaveText(/Mus musculus/);
    await chosen.tap();
    await expect.poll(() => filterOf(page, 'species')).toEqual([]);
  });
});

test.describe('The search page on a 390 px phone, counting', () => {
  test.use(phone());

  test('"All" counts every match, the website’s pages too, whichever type is chosen', async ({
    page,
  }) => {
    await openResults(page, TP53);
    const types = typeRow(page);
    const all = types.getByRole('button').first();
    const countOf = async (button: Locator) =>
      Number((await button.locator('.phone-chip-count').textContent())?.trim());
    const typesTotal = async () => {
      const counts = await types.locator('.phone-chip-count').allTextContents();
      return counts.slice(1).reduce((sum, count) => sum + Number(count.trim()), 0);
    };
    // What the desktop says the search found; on a phone the line is hidden.
    const found = async () =>
      Number(
        /^\s*(\d+) results found/.exec(
          (await page.locator('.result-count').textContent()) ?? ''
        )?.[1]
      );

    // "TP53" finds website pages besides its entries: the types alone add up to less.
    const total = await found();
    expect(total, "the search's total").toBeGreaterThan(await typesTotal());
    expect(await countOf(all), '"All", no type chosen').toBe(total);

    // A type chosen: "All" still counts what tapping it shows, not the type's.
    await chip(types, 'Protein').tap();
    await expect.poll(() => filterOf(page, 'types')).toEqual(['Protein']);
    await expect.poll(found).toBeLessThan(total);
    const proteins = await found();
    expect(await countOf(all), '"All", Protein chosen').toBe(total);

    // A species as well: no pages are shown under it, and "All" counts none.
    await chip(page.getByRole('group', { name: 'Species' }), 'Homo sapiens').tap();
    await expect.poll(() => filterOf(page, 'species')).toEqual(['Homo sapiens']);
    // The species' answer in: until then the Protein-only search is on show.
    await expect.poll(found).toBeLessThan(proteins);
    expect(await countOf(all)).toBeLessThan(total);
    expect(await countOf(all), '"All", Protein and Homo sapiens chosen').toBe(await typesTotal());
  });
});

test.describe('The search page on a 650 px phone', () => {
  test.use(phone({ width: 650, height: 900 }));

  test('has the chips, and page buttons that are touch targets', async ({ page }) => {
    await openResults(page, APOPTOSIS);
    await expect(typeRow(page)).toBeVisible();
    const pageButton = page.locator('.group-pagination .page-btn').first();
    expect((await box(pageButton)).height, 'a page button').toBeGreaterThanOrEqual(44);
  });
});

test.describe('The search page at desktop width', () => {
  test.use(DESKTOP);

  test('is as it was: the sidebar, the count, the headings and the whole results', async ({
    page,
  }) => {
    await openResults(page, APOPTOSIS);
    await expect(page.locator('.phone-chips')).toHaveCount(0);
    await expect(page.locator('#search-filters')).toBeVisible();
    await expect(page.locator('#search-filters .facet-option').first()).toBeVisible();
    await expect(page.locator('.result-count')).toBeVisible();
    await expect(page.locator('.group-header').first()).toBeVisible();
    await expect(page.locator('.search-answer__ask-note')).toBeVisible();
    await expect(page.locator('.entry-species').first()).toBeVisible();
    const first = page.locator('.search-entry').first();
    expect((await box(first)).height, 'a result with its details').toBeGreaterThan(60);
  });
});
