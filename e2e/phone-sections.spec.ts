import { test, expect } from './support/backend';
import type { Page } from '@playwright/test';
import { DESKTOP, PHONES, SMALL_PHONE, expectNoOverflow, phone } from './support/phone';

// Spec 034, User Story 4, T019 (FR-016, SC-004): on a phone, the details panel's
// sections are closed headers, in the desktop's order, each opened by a tap; the
// 3D structure's viewer is made when its section (External Reference) is
// opened. At desktop width the panel is unchanged.

const LOAD = 90_000;
const MOLSTAR = /\/pdbe-molstar@/;

/**
 * The pages, with the sections their desktop page lists after the overview, in
 * order (its dividers and its "On this page" list, read at 1280 px).
 */
const PAGES: readonly { name: string; id: string; sections: readonly string[] }[] = [
  {
    name: 'a protein (TP53)',
    id: 'R-HSA-69488',
    sections: [
      'Locations',
      'External Reference',
      'Other Pathways',
      'Consumed by',
      'Produced by',
      'Component of',
      'Member of',
      'Inferences',
      'Other Forms',
      'Interactors',
    ],
  },
  {
    name: 'a complex (BAD:BCL-2)',
    id: 'R-HSA-114268',
    sections: [
      'Locations',
      'Components',
      'Other Pathways',
      'Produced by',
      'Inferences',
      'Authorship',
    ],
  },
  {
    name: 'a pathway (Cell Cycle)',
    id: 'R-HSA-1640170',
    sections: ['Locations', 'Events', 'Computationally predicted events', 'Authorship'],
  },
];
const [TP53] = PAGES;
if (!TP53) throw new Error('no pages');

/** TP53's detail page on a phone before spec 034, in px (spec, SC-004). */
const TP53_PHONE_HEIGHT_BEFORE = 14_549;

/** Every pdbe-molstar request the page makes from now on. */
function molstarRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (request) => {
    if (MOLSTAR.test(request.url())) seen.push(request.url());
  });
  return seen;
}

const panel = (page: Page) => page.locator('cr-description-tab');
const toggles = (page: Page) => panel(page).locator('.phone-section-toggle');
const toggle = (page: Page, label: string) =>
  panel(page).getByRole('button', { name: label, exact: true });

/** A detail page, until its last section has come (the sections arrive with their data). */
async function openDetail(page: Page, id: string, last: string, hash = '') {
  await page.goto(`/content/detail/${id}${hash}`);
  await expect(toggle(page, last)).toBeVisible({ timeout: LOAD });
}

for (const { name: screen, use } of PHONES) {
  test.describe(screen, () => {
    test.use(use);

    for (const { name, id, sections } of PAGES) {
      test(`${name}: the desktop's sections, in order, all closed`, async ({ page }) => {
        await openDetail(page, id, sections.at(-1) ?? '');
        // The Overview too, after the first screen (T020).
        await expect(toggles(page)).toHaveText(['Overview', ...sections]);
        // Closed, and saying so; each names the panel it opens.
        for (const button of await toggles(page).all()) {
          await expect(button).toHaveAttribute('aria-expanded', 'false');
          const controls = await button.getAttribute('aria-controls');
          expect(controls).toBeTruthy();
          await expect(page.locator(`[id="${controls ?? ''}"]`)).toBeHidden();
        }
        // The first screen above them (T020); the overview's list is in its section.
        await expect(panel(page).locator('cr-first-screen')).toBeVisible();
        await expect(panel(page).locator('cr-description-overview')).toHaveCount(0);
        await expectNoOverflow(page);
      });
    }

    test('a tap opens a section, and another closes it', async ({ page }) => {
      const complex = PAGES[1];
      if (!complex) throw new Error('no complex');
      await openDetail(page, complex.id, 'Authorship');
      const button = toggle(page, 'Components');
      const region = page.locator(`[id="${(await button.getAttribute('aria-controls')) ?? ''}"]`);
      await button.tap();
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      await expect(region).toBeVisible();
      await expect(region.locator('cr-controller-tree')).toBeVisible();
      await button.tap();
      await expect(button).toHaveAttribute('aria-expanded', 'false');
      await expect(region).toBeHidden();
    });

    test("TP53's closed page is at most a fifth of its height before (SC-004)", async ({
      page,
    }) => {
      await openDetail(page, TP53.id, 'Interactors');
      // Every section there, the late ones too (Other Pathways comes with its own
      // request): a page still missing some would be shorter.
      await expect(toggles(page)).toHaveText(['Overview', ...TP53.sections]);
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      expect(height).toBeLessThanOrEqual(TP53_PHONE_HEIGHT_BEFORE / 5);
    });

    test('the 3D viewer is fetched when External Reference is opened, not before', async ({
      page,
    }) => {
      test.setTimeout(2 * 60 * 1000);
      const seen = molstarRequests(page);
      await openDetail(page, TP53.id, 'Interactors');
      // Late requests too: the viewer was made after the page's data came.
      await page.waitForTimeout(3000);
      expect(seen).toEqual([]);
      await expect(panel(page).locator('cr-structure-viewer')).toHaveCount(0);

      await toggle(page, 'External Reference').tap();
      await expect(panel(page).locator('cr-structure-viewer')).toBeVisible({ timeout: LOAD });
      await expect.poll(() => seen.length, { timeout: LOAD }).toBeGreaterThan(0);
    });

    test('a link to a section (#interactors) opens it', async ({ page }) => {
      await openDetail(page, TP53.id, 'Interactors', '#interactors');
      const button = toggle(page, 'Interactors');
      await expect(button).toHaveAttribute('aria-expanded', 'true', { timeout: LOAD });
      await expect(panel(page).locator('cr-interactors-table')).toBeVisible({ timeout: LOAD });
      // Only that one.
      await expect(toggle(page, 'Locations')).toHaveAttribute('aria-expanded', 'false');
    });

    test('a link to a section that arrives late opens it all the same', async ({ page }) => {
      // Interactors comes with its own request: held past the 3 s the panel
      // waits for a linked section to appear before it scrolls.
      await page.route('**/interactors/static/molecule/enhanced/*/details', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 5000));
        await route.fallback();
      });
      await page.goto(`/content/detail/${TP53.id}#interactors`);
      const button = toggle(page, 'Interactors');
      await expect(button).toBeVisible({ timeout: LOAD });
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      await expect(panel(page).locator('cr-interactors-table')).toBeVisible({ timeout: LOAD });
    });

    test('"On this page" opens a section and brings its header to the top', async ({ page }) => {
      await openDetail(page, TP53.id, 'Interactors');
      await expect(toggles(page)).toHaveText(['Overview', ...TP53.sections]);
      await page.getByRole('button', { name: 'On this page', exact: true }).tap();
      await page
        .locator('app-sidebar .sidebar-link')
        .filter({ hasText: /^\s*Interactors\s*$/ })
        .tap();
      const button = toggle(page, 'Interactors');
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      await expect(panel(page).locator('cr-interactors-table')).toBeVisible({ timeout: LOAD });
      // Under the site's sticky header (65 px), not left low on a page that was
      // too short to scroll it up before its content came.
      await expect
        .poll(() => button.evaluate((el) => Math.round(el.getBoundingClientRect().top)), {
          timeout: 10_000,
        })
        .toBeLessThan(100);
      expect(await button.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(
        60
      );
    });
  });
}

test.describe('a 320 px phone, a section open', () => {
  test.use(phone(SMALL_PHONE));

  test("TP53's External Reference opens with nothing off the side", async ({ page }) => {
    test.setTimeout(2 * 60 * 1000);
    await openDetail(page, TP53.id, 'Interactors');
    await toggle(page, 'External Reference').tap();
    await expect(panel(page).locator('cr-external-reference')).toBeVisible({ timeout: LOAD });
    await expectNoOverflow(page);
    // Nor inside the panel's content, which scrolls sideways on its own (the
    // detail page's styles) and so would not widen the page.
    await expect
      .poll(() =>
        panel(page)
          .locator('#details > .content')
          .evaluate((el) => el.scrollWidth - el.clientWidth)
      )
      .toBe(0);
  });
});

test.describe('a 1280 px desktop', () => {
  test.use(DESKTOP);

  for (const { name, id, sections } of PAGES) {
    test(`${name}: the sections are open under their dividers, as before`, async ({ page }) => {
      await page.goto(`/content/detail/${id}`);
      const dividers = panel(page).locator('.divider-container .divider-name .text');
      await expect(dividers).toHaveText(['Overview', ...sections], { timeout: LOAD });
      await expect(page.locator('app-sidebar .sidebar-link')).toHaveText(['Overview', ...sections]);
      await expect(toggles(page)).toHaveCount(0);
    });
  }

  test("TP53's 3D viewer is fetched with the page, as before", async ({ page }) => {
    test.setTimeout(2 * 60 * 1000);
    const seen = molstarRequests(page);
    await page.goto(`/content/detail/${TP53.id}`);
    await expect(panel(page).locator('cr-structure-viewer')).toBeAttached({ timeout: LOAD });
    await expect.poll(() => seen.length, { timeout: LOAD }).toBeGreaterThan(0);
  });

  test("the Pathway Browser's details panel is open under its dividers", async ({ page }) => {
    test.setTimeout(2 * 60 * 1000);
    await page.goto('/PathwayBrowser/R-HSA-109606?select=R-HSA-114268');
    const dividers = panel(page).locator('.divider-container .divider-name .text');
    await expect(dividers).toContainText(['Overview', 'Components'], { timeout: LOAD });
    await expect(panel(page).locator('cr-controller-tree').first()).toBeAttached();
    await expect(toggles(page)).toHaveCount(0);
  });
});
