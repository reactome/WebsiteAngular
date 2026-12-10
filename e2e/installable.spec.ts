/**
 * The site as an installable app (spec 036, contracts/manifest.md): the
 * manifest as the browser parses it, every icon it and the head name, and
 * no service worker.
 *
 * Not `Page.getInstallabilityErrors`: it answered no errors with the
 * manifest's address answered by the site's page (research R1), as this
 * server answers any file it does not have. So the parsed manifest is read,
 * and each icon fetched and decoded at its size.
 */
import { type Page } from '@playwright/test';
import { test, expect } from './support/backend';

const LOAD = 60_000;

interface Icon {
  src: string;
  sizes: string;
  type: string;
  purpose: string;
}

/** The manifest as Chromium parsed it from the page's link, with its errors. */
async function appManifest(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const answer = await cdp.send('Page.getAppManifest');
  await cdp.detach();
  return {
    url: answer.url,
    errors: answer.errors,
    manifest: JSON.parse(answer.data || '{}') as Record<string, unknown> & { icons?: Icon[] },
  };
}

/** The image at `src`, as the page decodes it: its type and natural size. */
async function image(page: Page, src: string) {
  const response = await page.request.get(src);
  const type = response.headers()['content-type'] ?? '';
  const size = await page.evaluate(async (address) => {
    const img = new Image();
    img.src = address;
    await img.decode();
    return `${String(img.naturalWidth)}x${String(img.naturalHeight)}`;
  }, src);
  return { status: response.status(), type, size };
}

test.describe('Installing the site as an app (spec 036)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('header.navbar-header')).toBeVisible({ timeout: LOAD });
  });

  test('describes itself as the contract says, parsed with no errors', async ({ page }) => {
    const { url, errors, manifest } = await appManifest(page);
    expect(new URL(url).pathname).toBe('/manifest.webmanifest');
    expect(errors).toEqual([]);
    expect({ ...manifest, icons: undefined }).toEqual({
      id: '/',
      name: 'Reactome',
      short_name: 'Reactome',
      description: 'Reactome is a free, open-source, curated and peer-reviewed pathway database.',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      theme_color: '#ffffff',
      background_color: '#eef4f6',
      icons: undefined,
    });
    expect(manifest.icons?.map((icon) => icon.purpose)).toEqual(['any', 'any', 'maskable']);
  });

  test('serves every icon it names, a PNG at its declared size', async ({ page }) => {
    const { manifest } = await appManifest(page);
    const icons = manifest.icons ?? [];
    expect(icons.length).toBeGreaterThan(0);
    for (const icon of icons) {
      expect.soft(await image(page, icon.src), icon.src).toEqual({
        status: 200,
        type: 'image/png',
        size: icon.sizes,
      });
    }
  });

  test("gives iOS its icon and name, and the window the site's bar colours", async ({ page }) => {
    const head = page.locator('head');
    const ios = await head.locator('link[rel="apple-touch-icon"]').getAttribute('href');
    expect(ios).not.toBeNull();
    expect(await image(page, `/${ios ?? ''}`)).toEqual({
      status: 200,
      type: 'image/png',
      size: '180x180',
    });
    await expect(head.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute(
      'content',
      'Reactome'
    );
    const themes = await head
      .locator('meta[name="theme-color"]')
      .evaluateAll((all) =>
        all.map((one) => [one.getAttribute('media'), one.getAttribute('content')])
      );
    expect(themes).toEqual([
      ['(prefers-color-scheme: light)', '#ffffff'],
      ['(prefers-color-scheme: dark)', '#0d1617'],
    ]);
  });

  test("colours the window as the site's top bar, in each scheme (research R5)", async ({
    page,
  }) => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      // The site reads the device's scheme only with no choice of its own kept
      // (dark.service.ts keeps `is-dark` from the first visit): cleared, and the
      // page started again.
      await page.evaluate(() => localStorage.removeItem('is-dark'));
      await page.reload();
      await expect(page.locator('header.navbar-header')).toBeVisible({ timeout: LOAD });
      const [bar, meta] = await page.evaluate((scheme) => {
        const hex = (rgb: string) =>
          '#' +
          (rgb.match(/\d+/g) ?? [])
            .slice(0, 3)
            .map((n) => Number(n).toString(16).padStart(2, '0'))
            .join('');
        const header = document.querySelector('header.navbar-header');
        const chosen = document.querySelector(
          `meta[name="theme-color"][media="(prefers-color-scheme: ${scheme})"]`
        );
        return [
          header ? hex(getComputedStyle(header).backgroundColor) : '',
          chosen?.getAttribute('content'),
        ];
      }, colorScheme);
      expect(meta, colorScheme).toBe(bar);
    }
  });

  test('registers no service worker (FR-007)', async ({ page }) => {
    const registered = await page.evaluate(async () =>
      (await navigator.serviceWorker.getRegistrations()).map((one) => one.scope)
    );
    expect(registered).toEqual([]);
  });
});
