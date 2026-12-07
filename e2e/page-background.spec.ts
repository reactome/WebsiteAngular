import { type Page } from '@playwright/test';
import { test, expect } from './support/backend';

// The homepage footer's light surface and faint Voronoi outlines behind every
// page laid out by app-page-layout (7 Dec 2026): the body carries
// `page-voronoi` while such a page is open, and only then. The cards keep
// their own white; the News page no longer has a white panel of its own.

const LOAD = 90_000;
/** `--home-page-bg` in src/styles.scss. */
const SURFACE = 'rgb(238, 244, 246)';

const surface = (page: Page) =>
  page.evaluate(() => ({
    classes: [...document.body.classList],
    background: getComputedStyle(document.body).backgroundColor,
    outlines: getComputedStyle(document.body, '::before').maskImage,
  }));

test('an inner page draws the light surface, and the News page has no panel over it', async ({
  page,
}) => {
  await page.goto('/about/news');
  await expect(page.locator('.excerpt').first()).toBeVisible({ timeout: LOAD });
  await expect(page.locator('body')).toHaveClass(/\bpage-voronoi\b/);
  const drawn = await surface(page);
  expect(drawn.background).toBe(SURFACE);
  expect(drawn.outlines).toContain('voronoi-hsa-tile.svg');
  // It was white (`--on-primary`), hiding the surface behind the list.
  await expect(page.locator('app-article-page')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  // The cards keep their white over the surface: the page's body and its sidebar.
  await expect(page.locator('.page-content').first()).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)'
  );
  await expect(page.locator('app-sidebar .sidebar').first()).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)'
  );
});

test('the surface stays from one inner page to the next and goes with the layout', async ({
  page,
}) => {
  await page.goto('/about/news');
  const body = page.locator('body');
  await expect(page.locator('.excerpt').first()).toBeVisible({ timeout: LOAD });
  // A marker a full page load would wipe: every step below is the router's.
  await page.evaluate(() => Object.assign(window, { __stayed: true }));
  const stayed = () => page.evaluate(() => (window as { __stayed?: boolean }).__stayed);

  // Another page with the layout: the new one's class must survive the old
  // one being taken down.
  const download = page.locator('nav a[href$="/download-data"]').first();
  await expect(download).toHaveCount(1, { timeout: LOAD });
  await download.dispatchEvent('click');
  await expect(page).toHaveURL(/\/download-data$/);
  await expect(page.locator('app-download-data')).toBeVisible({ timeout: LOAD });
  await expect(body).toHaveClass(/\bpage-voronoi\b/);

  // A page without it: the class goes, and the surface with it.
  const api = page.locator('nav a.dropdown-link[href$="/ContentService"]');
  await expect(api).toHaveCount(1);
  await api.dispatchEvent('click');
  await expect(page).toHaveURL(/\/ContentService$/);
  await expect(page.locator('.swagger-ui').first()).toBeVisible({ timeout: LOAD });
  await expect(body).not.toHaveClass(/\bpage-voronoi\b/);
  expect((await surface(page)).background).not.toBe(SURFACE);

  // Back again, and it returns.
  await page.goBack();
  await expect(page).toHaveURL(/\/download-data$/);
  await expect(body).toHaveClass(/\bpage-voronoi\b/);
  expect(await stayed()).toBe(true);
});

test("on a phone, the News page's list keeps to the screen's width", async ({ page }) => {
  // With the panel gone the list's edge shows, and it ran 8px past the screen.
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/about/news');
  await expect(page.locator('.excerpt').first()).toBeVisible({ timeout: LOAD });
  const width = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth,
    screen: document.documentElement.clientWidth,
  }));
  expect(width.page).toBe(width.screen);
});
