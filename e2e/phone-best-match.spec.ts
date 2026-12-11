import { test, expect } from './support/backend';
import type { Page } from '@playwright/test';
import { DESKTOP, PHONES, expectNoOverflow } from './support/phone';

// Spec 034, User Story 3, T017 (FR-012): on a phone, a query that names one
// gene or protein exactly, by its name or its UniProt accession, is led by a
// "best match" card: its name, its accession, the first sentence of what it
// does as UniProt states it, Details, and the pathways it is in with their
// count, which open its Locations on the details page. A query that is only
// near one, or names something else, has no card; nor has a desktop.

const LOAD = 90_000;

// Each test loads the search page and waits for its results.
test.describe.configure({ timeout: 3 * 60 * 1000 });

const card = (page: Page) => page.locator('app-best-match');
const MAPPING = /\/ContentService\/data\/mapping\/UniProt\/P04637\/pathways(\?|$)/;

/** The results of `query`, in, the proteins' second round included. */
async function search(page: Page, query: string) {
  await page.goto(`/content/query?q=${encodeURIComponent(query)}`);
  await expect(page.locator('.search-entry').first()).toBeVisible({ timeout: LOAD });
  await expect(page.locator('.protein-loading-msg')).toHaveCount(0, { timeout: LOAD });
}

for (const { name: screen, use } of PHONES) {
  test.describe(screen, () => {
    test.use(use);

    test('a gene named exactly leads with its card', async ({ page }) => {
      const mapped = page.waitForResponse(MAPPING, { timeout: LOAD });
      await search(page, 'TP53');
      const pathways: unknown = await (await mapped).json();
      const count = Array.isArray(pathways) ? pathways.length : 0;
      expect(count).toBeGreaterThan(0);

      await expect(card(page)).toBeVisible();
      await expect(card(page).getByText('Best match')).toBeVisible();
      await expect(card(page).getByRole('heading', { name: 'TP53' })).toBeVisible();
      await expect(card(page).getByText('UniProt P04637')).toBeVisible();
      // UniProt's function, its first sentence only, its evidence taken out.
      const sentence = card(page).locator('.function');
      await expect(sentence).toContainText('From UniProt');
      const text = (await sentence.textContent())?.replace('From UniProt', '').trim() ?? '';
      expect(text).toMatch(/^[A-Z].*\.$/);
      expect(text).not.toMatch(/PubMed|ECO:|\. [A-Z]/);

      const details = card(page).getByRole('link', { name: 'Details' });
      await expect(details).toHaveAttribute('href', /\/content\/detail\/R-HSA-\d+$/);
      const inPathways = card(page).getByRole('link', { name: `In ${count} pathways` });
      await expect(inPathways).toHaveAttribute(
        'href',
        /\/content\/detail\/R-HSA-\d+#locationsInPWB$/
      );

      // Above the first result, whole on the screen, its links a finger's targets.
      const at = await card(page).boundingBox();
      const first = await page.locator('.search-entry').first().boundingBox();
      expect(at && first && at.y + at.height <= first.y).toBe(true);
      for (const link of [details, inPathways]) {
        const box = await link.boundingBox();
        expect(box && box.height >= 44).toBe(true);
      }
      await expectNoOverflow(page, 'the best match');

      // Its pathways: the details page, its Locations open.
      await inPathways.tap();
      await expect(page).toHaveURL(/\/content\/detail\/R-HSA-\d+/);
      await expect(page.locator('app-locations-tree').first()).toBeVisible({ timeout: LOAD });
    });

    test('its UniProt accession leads with the same card', async ({ page }) => {
      await search(page, 'P04637');
      await expect(card(page).getByRole('heading', { name: 'TP53' })).toBeVisible();
      await expect(card(page).getByText('UniProt P04637')).toBeVisible();
    });

    test('a query that is not one gene or protein has no card', async ({ page }) => {
      await search(page, 'apoptosis');
      await expect(card(page)).toHaveCount(0);
    });
  });
}

test.describe('desktop', () => {
  test.use(DESKTOP);

  test('a desktop has no card', async ({ page }) => {
    await search(page, 'TP53');
    await expect(card(page)).toHaveCount(0);
  });
});
