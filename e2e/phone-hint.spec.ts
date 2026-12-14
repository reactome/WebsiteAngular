import { test, expect } from './support/backend';
import type { Page } from '@playwright/test';
import { DESKTOP, PHONES } from './support/phone';
import {
  DIAGRAM,
  OVERVIEW_LEAF,
  moleculeOf,
  openDiagram,
  openIllustration,
  openOverview,
  selected,
} from './support/sheet-tap';

// Spec 034, User Story 5, T027 (FR-023): on a phone, a diagram says once how a
// finger works it, "Pinch to zoom · tap a molecule". Its ✕ or the reader's first
// touch on the diagram puts it away for good, in this browser only; the touch
// still does its work. A browser whose storage throws still shows the page, and
// the hint goes for that page. A desktop's mouse never sees it, nor does an
// illustration or the overview.

// Each test boots the Pathway Browser and waits for a view to draw.
test.describe.configure({ timeout: 3 * 60 * 1000 });

const KEY = 'reactome-hint-diagram-touch';
const hint = (page: Page) =>
  page.getByRole('note').filter({ hasText: 'Pinch to zoom · tap a molecule' });
const dismiss = (page: Page) => page.getByRole('button', { name: 'Dismiss the hint' });
const stored = (page: Page) => page.evaluate((key) => localStorage.getItem(key), KEY);

for (const { name: screen, use } of PHONES) {
  test.describe(screen, () => {
    test.use(use);

    test('a diagram shows the hint once, and its ✕ puts it away for good', async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      await expect(hint(page)).toBeVisible();
      // Whole on the screen, not cut by its edges.
      const box = await hint(page).boundingBox();
      const width = page.viewportSize()?.width ?? 0;
      expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);

      await dismiss(page).tap();
      await expect(hint(page)).toHaveCount(0);
      expect(await stored(page)).toBe('dismissed');

      await openDiagram(page, DIAGRAM);
      await expect(page.locator('cr-touch-hint')).toHaveCount(1);
      await expect(hint(page)).toHaveCount(0);
    });

    test('the first touch on the diagram puts it away, and still selects', async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      await expect(hint(page)).toBeVisible();
      const molecule = await moleculeOf(page);
      await page.touchscreen.tap(molecule.x, molecule.y);
      await expect(hint(page)).toHaveCount(0);
      await expect.poll(() => selected(page)).toBe(molecule.stId);
      expect(await stored(page)).toBe('dismissed');
    });

    test('a browser whose storage throws still works, and the hint goes', async ({ page }) => {
      // As a browser with site data blocked: touching localStorage throws.
      await page.addInitScript(() => {
        Object.defineProperty(window, 'localStorage', {
          configurable: true,
          get() {
            throw new DOMException('The operation is insecure.', 'SecurityError');
          },
        });
      });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));

      await openDiagram(page, DIAGRAM);
      await expect(hint(page)).toBeVisible();
      await dismiss(page).tap();
      await expect(hint(page)).toHaveCount(0);

      const molecule = await moleculeOf(page);
      await page.touchscreen.tap(molecule.x, molecule.y);
      await expect.poll(() => selected(page)).toBe(molecule.stId);
      expect(errors.filter((message) => /insecure/.test(message))).toEqual([]);
    });

    test('an illustration and the overview show no hint', async ({ page }) => {
      await openIllustration(page);
      await expect(hint(page)).toHaveCount(0);
      await openOverview(page, `/PathwayBrowser/?select=${OVERVIEW_LEAF}`);
      await expect(hint(page)).toHaveCount(0);
    });
  });
}

test.describe('desktop', () => {
  test.use(DESKTOP);

  test('a mouse never sees the hint, and a click does not put it away', async ({ page }) => {
    await openDiagram(page, DIAGRAM);
    await expect(page.locator('cr-touch-hint')).toHaveCount(1);
    await expect(hint(page)).toBeHidden();
    const molecule = await moleculeOf(page);
    await page.mouse.click(molecule.x, molecule.y);
    await expect.poll(() => selected(page)).toBe(molecule.stId);
    expect(await stored(page)).toBeNull();
  });
});
