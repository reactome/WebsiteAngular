import { test, expect } from './support/backend';
import type { Page } from '@playwright/test';

// Spec 034, User Story 1: every page lighter, for every reader.
//
// T006, the 3D viewer: pdbe-molstar's script (about 1.4 MB) and stylesheet were
// in src/index.html, so every page fetched them, and the script blocked first
// paint. They are fetched now by the structure viewer, the first time a protein's
// structure is shown.

const LOAD = 90_000;
const MOLSTAR = /\/pdbe-molstar@/;

/** Every pdbe-molstar request the page makes from now on. */
function molstarRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (request) => {
    if (MOLSTAR.test(request.url())) seen.push(request.url());
  });
  return seen;
}

const WITHOUT_A_VIEWER: { name: string; url: string; ready: (page: Page) => Promise<void> }[] = [
  {
    name: 'Home',
    url: '/',
    ready: async (page) => {
      await expect(page.locator('app-copyright-footer .socials')).toBeVisible({ timeout: LOAD });
    },
  },
  {
    name: 'the search page',
    url: '/content/query?q=apoptosis',
    ready: async (page) => {
      await expect(page.locator('.group-pagination').first()).toBeVisible({ timeout: LOAD });
    },
  },
  {
    // A chemical: the structure section is there, with ChEBI's drawing, and no
    // 3D viewer.
    name: 'a detail page with no 3D structure (ATP)',
    url: '/content/detail/R-ALL-113592',
    ready: async (page) => {
      await expect(page.locator('cr-structure-viewer .chebi-background svg')).toBeVisible({
        timeout: LOAD,
      });
    },
  },
];

test.describe('The 3D viewer, on demand (T006)', () => {
  for (const { name, url, ready } of WITHOUT_A_VIEWER) {
    test(`${name} makes no pdbe-molstar request`, async ({ page }) => {
      const seen = molstarRequests(page);
      await page.goto(url);
      await ready(page);
      // Late requests too: the viewer would be made after the page's data came.
      await page.waitForTimeout(3000);
      expect(seen).toEqual([]);
    });
  }

  test("a protein's structure still draws at desktop width, from one version", async ({ page }) => {
    test.setTimeout(2 * 60 * 1000);
    await page.setViewportSize({ width: 1280, height: 800 });
    const seen = molstarRequests(page);
    await page.goto('/content/detail/R-HSA-50757'); // BCL2: experimental structures

    const container = page.locator('cr-structure-viewer .structure-container');
    // The plugin's own interface, in the viewer's container: the script loaded,
    // and the component drew with it. Not the picture itself: headless Chromium
    // may have no WebGL, and then the plugin says so where it would draw.
    await expect(container.locator('.msp-plugin')).toBeAttached({ timeout: LOAD });
    await expect(page.locator('cr-structure-viewer').getByRole('status')).toHaveCount(0);

    // Its script and stylesheet, once each, of one version.
    const files = seen.map((url) => new URL(url).pathname);
    expect(files.sort()).toEqual([
      '/npm/pdbe-molstar@3.5.0/build/pdbe-molstar-light.css',
      '/npm/pdbe-molstar@3.5.0/build/pdbe-molstar-plugin.js',
    ]);
  });

  test('a viewer whose files do not arrive says so, and a retry draws it', async ({ page }) => {
    test.setTimeout(2 * 60 * 1000);
    let refuse = true;
    let refused = 0; // when the last request was refused
    await page.route(MOLSTAR, (route) => {
      if (!refuse) return route.fallback();
      refused = Date.now();
      return route.abort();
    });
    await page.goto('/content/detail/R-HSA-50757');

    const viewer = page.locator('cr-structure-viewer');
    await expect(viewer.getByText('The 3D viewer did not load.')).toBeVisible({ timeout: LOAD });
    // The viewer is drawn again whenever the chosen structure changes (EBI's
    // ranking arrives after the cross-references), and each draw asks again: wait
    // until the asking stops, or the retry would race a redraw.
    await expect
      .poll(() => Date.now() - refused, { timeout: LOAD, intervals: [500] })
      .toBeGreaterThan(3000);
    await expect(viewer.getByText('The 3D viewer did not load.')).toBeVisible();

    refuse = false;
    await viewer.getByRole('button', { name: 'Try again' }).click();
    await expect(viewer.locator('.structure-container .msp-plugin')).toBeAttached({
      timeout: LOAD,
    });
    await expect(viewer.getByRole('status')).toHaveCount(0);
    // The failed attempt's elements went; the retry's are the only ones.
    expect(
      await page
        .locator('head script[src*="pdbe-molstar"], head link[href*="pdbe-molstar"]')
        .count()
    ).toBe(2);
  });
});
