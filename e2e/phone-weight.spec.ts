import { test, expect } from './support/backend';
import type { Locator, Page } from '@playwright/test';
import type cytoscape from 'cytoscape';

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

// T007, the second Roboto Mono: the table library declared its own copy
// (RobotoMono.ttf, about 180 KB) beside the one src/index.html asks Google Fonts
// for, and the browser fetched it for the analysis table. The site's build
// leaves the library's copy out; the table's web-component build keeps it.

// Any name the builder gives it: a production build hashes it (RobotoMono-<hash>.ttf).
const ROBOTO_MONO_TTF = /RobotoMono[^/]*\.ttf/;

test.describe('One Roboto Mono (T007)', () => {
  test("the analysis table is in Google's Roboto Mono, with no RobotoMono.ttf", async ({
    page,
  }) => {
    const seen: string[] = [];
    page.on('request', (request) => {
      if (ROBOTO_MONO_TTF.test(request.url())) seen.push(request.url());
    });
    await page.goto('/PathwayBrowser?analysisTab=qualitative');
    const grid = page.locator('reactome-table table.spreadsheet');
    await expect(grid).toBeVisible({ timeout: LOAD });

    // The grid's text is drawn in Roboto Mono, and the face that drew it loaded.
    await expect
      .poll(
        () =>
          grid.evaluate(async (table) => {
            await document.fonts.ready;
            const family = getComputedStyle(table).fontFamily.split(',')[0].trim();
            const loaded = [...document.fonts].some(
              (face) =>
                face.family.replace(/['"]/g, '') === 'Roboto Mono' && face.status === 'loaded'
            );
            return { family, loaded };
          }),
        { timeout: LOAD }
      )
      .toEqual({ family: '"Roboto Mono"', loaded: true });

    // Late requests too: a face is fetched when text first needs it.
    await page.waitForTimeout(3000);
    expect(seen).toEqual([]);
  });
});

// T008, the loading picture: ngx-reactome-cytoscape-style gives every `.loading`
// on the page a 989 KB GIF (loader.gif), and the search page's "Searching..."
// was one, so a search fetched it. The site's styles take the picture away and,
// inside a diagram, draw a ring in CSS where a structure is still on its way.
// The embeddable diagram keeps its GIF (e2e/embed-diagram.spec.ts).

// Any name the builder gives it: a production build may hash it.
const LOADER_GIF = /\/loader[^/]*\.gif(\?|$)/;

/** Every loader.gif request the page makes from now on. */
function loaderRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (request) => {
    if (LOADER_GIF.test(request.url())) seen.push(request.url());
  });
  return seen;
}

/** A request held until `release()` is called: the page shows its loading state meanwhile. */
function holdable() {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  return { released, release };
}

test.describe('The loading picture (T008)', () => {
  test('the search page says it is searching, with no loader.gif', async ({ page }) => {
    const seen = loaderRequests(page);
    const hold = holdable();
    await page.route('**/ContentService/search/query**', async (route) => {
      await hold.released;
      await route.fallback();
    });
    await page.goto('/content/query?q=apoptosis');

    const searching = page.getByText('Searching...');
    await expect(searching).toBeVisible({ timeout: LOAD });
    // Shown, and not with the library's picture behind it.
    expect(await searching.evaluate((el) => getComputedStyle(el).backgroundImage)).toBe('none');

    hold.release();
    await expect(page.locator('.group-pagination').first()).toBeVisible({ timeout: LOAD });
    await expect(searching).toHaveCount(0);
    await page.waitForTimeout(3000);
    expect(seen).toEqual([]);
  });

  test("a diagram's structures still on their way show a ring, with no loader.gif", async ({
    page,
  }) => {
    test.setTimeout(2 * 60 * 1000);
    const seen = loaderRequests(page);
    // ChEBI's drawings, held: the structures stay loading until they come. Stubbed,
    // as e2e/diagram-structures.spec.ts does, so no live structure service is asked.
    const hold = await holdChebi(page);
    await page.goto('/PathwayBrowser/R-HSA-9679191'); // chemicals, drugs and proteins

    const loading = page.locator('cr-diagram #cytoscape .molecule-structure.loading');
    await expectRing(loading);

    hold.release();
    await expect.poll(() => loading.count(), { timeout: LOAD }).toBe(0);
    await page.waitForTimeout(3000);
    expect(seen).toEqual([]);
  });

  // The library styles a reaction's own diagram too (its detail page and the
  // Description tab). Its molecules have no ChEBI drawings to wait for; its
  // proteins' videos load once the reader zooms in, and wait with the ring.
  test("a reaction's diagram shows the ring too, with no loader.gif", async ({ page }) => {
    test.setTimeout(2 * 60 * 1000);
    const seen = loaderRequests(page);
    const hold = holdable();
    await page.route(/\/structures\/[^/]+\.(mov|webm)$/, async (route) => {
      await hold.released;
      await route.abort();
    });
    await page.goto('/content/detail/R-HSA-6805479'); // TP53RK phosphorylates TP53
    const diagram = page.locator('cr-reaction-diagram');
    await expect(diagram.locator('canvas').first()).toBeAttached({ timeout: LOAD });
    // In view and zoomed in on a protein, as a reader would: the library asks for
    // a video only on screen.
    await diagram.scrollIntoViewIfNeeded();
    await expect
      .poll(
        () =>
          diagram.evaluate((host) => {
            const probe = (window as unknown as ReactionProbe).ng;
            const cy = probe?.getComponent(host)?.cy;
            if (!cy) return false;
            cy.zoom(3);
            cy.center(cy.nodes('.Protein').first());
            return true;
          }),
        { timeout: LOAD }
      )
      .toBe(true);

    const loading = diagram.locator('.video > .loading');
    await expectRing(loading);

    hold.release();
    await expect.poll(() => loading.count(), { timeout: LOAD }).toBe(0);
    await page.waitForTimeout(3000);
    expect(seen).toEqual([]);
  });
});

/** The reaction diagram's cytoscape core, through Angular's debugging probe. */
type ReactionProbe = {
  ng?: { getComponent(element: Element): { cy?: cytoscape.Core } | null };
};

/** ChEBI's drawings, held until `release()`: the structures stay loading meanwhile. */
async function holdChebi(page: Page) {
  const hold = holdable();
  await page.route('**/www.ebi.ac.uk/chebi/**', async (route) => {
    await hold.released;
    await route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="10"/></svg>',
    });
  });
  return hold;
}

/** The first loading structure has no picture behind it and the CSS ring in it. */
async function expectRing(loading: Locator) {
  await expect(loading.first()).toBeAttached({ timeout: LOAD });
  const ring = await loading.first().evaluate((el) => {
    const after = getComputedStyle(el, '::after');
    return {
      picture: getComputedStyle(el).backgroundImage,
      content: after.content,
      animation: after.animationName,
      drawn: after.backgroundImage.startsWith('conic-gradient('),
    };
  });
  expect(ring).toEqual({
    picture: 'none',
    content: '""',
    animation: 'diagram-loading',
    drawn: true,
  });
}

// T009, the animation player: the analysis form is on every Pathway Browser
// page, closed, and its Qualitative tab built the interactors illustration when
// it started, so every page fetched the player (its script, about 390 KB of
// WebAssembly from jsDelivr, and the illustration). It is built now the first
// time the tab is shown with the form open.

const LOTTIE = /dotlottie|-animation\.json/;

/** Every request for the animation player or an animation from now on. */
function lottieRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (request) => {
    if (LOTTIE.test(request.url())) seen.push(request.url());
  });
  return seen;
}

/** Whether the canvas draws a different picture half a second later. */
function moving(canvas: Locator): Promise<boolean> {
  return canvas.evaluate(async (element: HTMLCanvasElement) => {
    const before = element.toDataURL();
    await new Promise((resolve) => setTimeout(resolve, 500));
    return element.toDataURL() !== before;
  });
}

test.describe('The animation player, on demand (T009)', () => {
  test('a Pathway Browser page with the form closed makes no dotlottie request', async ({
    page,
  }) => {
    const seen = lottieRequests(page);
    await page.goto('/PathwayBrowser/R-HSA-9679191');
    await expect(page.locator('#cytoscape canvas').first()).toBeVisible({ timeout: LOAD });
    // Late requests too: the form's tabs start after the diagram's data came.
    await page.waitForTimeout(3000);
    expect(seen).toEqual([]);
  });

  test('opening the Qualitative tab plays its animation', async ({ page }) => {
    test.setTimeout(2 * 60 * 1000);
    const seen = lottieRequests(page);
    await page.goto('/PathwayBrowser/R-HSA-9679191');
    await expect(page.locator('#cytoscape canvas').first()).toBeVisible({ timeout: LOAD });
    await page.getByRole('button', { name: 'Analyze' }).click();

    // The Qualitative tab is the one shown: the player comes now.
    const form = page.locator('cr-qualitative-analysis');
    await expect
      .poll(() => seen.some((url) => /dotlottie/.test(url)), { timeout: LOAD })
      .toBe(true);

    // Its second step, past a sample list; the illustration plays while pointed at.
    await form.getByRole('button', { name: 'UniProt IDs' }).click();
    const next = form.locator('button:visible', { hasText: 'Next' });
    await expect(next).toBeEnabled({ timeout: LOAD });
    await next.click();
    // Still until pointed at: it is built paused, on its first frame.
    const illustration = form.locator('.illustration canvas');
    await expect(illustration).toBeVisible();
    await expect.poll(() => moving(illustration), { timeout: LOAD }).toBe(false);
    await form.getByRole('checkbox', { name: 'Include Interactors' }).hover();
    await expect.poll(() => moving(illustration), { timeout: LOAD }).toBe(true);
  });

  test('a form opened on another tab fetches the player when Qualitative is picked', async ({
    page,
  }) => {
    test.setTimeout(2 * 60 * 1000);
    const seen = lottieRequests(page);
    await page.goto('/PathwayBrowser/R-HSA-9679191?analysisTab=species');
    await expect(page.locator('cr-species-analysis .species-button').last()).toBeVisible({
      timeout: LOAD,
    });
    await page.waitForTimeout(3000);
    expect(seen).toEqual([]);

    await page.getByRole('tab', { name: /Qualitative/ }).click();
    await expect
      .poll(() => seen.some((url) => /dotlottie/.test(url)), { timeout: LOAD })
      .toBe(true);
  });
});
