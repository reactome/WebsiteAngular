import { test, expect } from './support/backend';
import type { Locator, Page } from '@playwright/test';
import { DESKTOP, PHONES, expectBottomInView, expectNoOverflow } from './support/phone';

// Spec 034, User Story 4, T022 (FR-017): on a phone, a detail page has a dock
// fixed to the bottom of the screen with View in a pathway, Download, Cite and
// Share. Each does what its control above phone width does: the sidebar's
// "Locations", the page's download bar, the site's "Cite Us" button. Share
// opens the browser's share sheet where there is one and copies the page's
// address, by its stable id, where there is not. At 1280 px there is no dock.

const LOAD = 90_000;
const TP53 = 'R-HSA-69488';
/** TP53's dbId: an old link's address, moved to the stable id. */
const TP53_DBID = '69488';
/** A pathway with a diagram: its download bar has every format. */
const PATHWAY = 'R-HSA-69620';
/** A reaction: its download bar is in its reaction diagram section. */
const REACTION = 'R-HSA-69685';

const dock = (page: Page) => page.getByLabel('Page actions', { exact: true });
/** The dock's buttons' words, in order. */
const dockLabels = (page: Page) => dock(page).locator('.dock-label');
const dockButton = (page: Page, name: string | RegExp) =>
  dock(page).getByRole('button', { name, exact: typeof name === 'string' });
const panel = (page: Page) => page.locator('cr-description-tab');
const sectionToggle = (page: Page, label: string) =>
  panel(page).getByRole('button', { name: label, exact: true });

/** A detail page, until its panel and its name have come. */
async function openDetail(page: Page, id: string) {
  await page.goto(`/content/detail/${id}`);
  await expect(panel(page).locator('.header .name')).toBeVisible({ timeout: LOAD });
}

/** The box of a part on the screen; it fails the test if it has none. */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${locator.toString()} has no box`);
  return box;
}

/** The Locations tree is drawn, and its top-level pathway opened shows links into the Pathway Browser. */
async function expectLocationsLinkOut(page: Page) {
  const tree = page.locator('app-locations-tree');
  const root = tree.locator('.root-toggle').first();
  await expect(root).toBeVisible({ timeout: LOAD });
  await root.click();
  await expect(tree.locator('a.leaf-link[href*="/PathwayBrowser/"]').first()).toBeVisible();
}

/** The download bar's links, by their words, each with where it leads. */
async function downloadLinks(bar: Locator): Promise<Record<string, string>> {
  return bar
    .locator('a.dl-link')
    .evaluateAll((links) =>
      Object.fromEntries(
        links.map((link) => [link.textContent.trim(), link.getAttribute('href') ?? ''])
      )
    );
}

/** The links an event's download bar has, as the desktop draws them (the PNG tiers are a menu). */
function expectedDownloads(stId: string): Record<string, RegExp> {
  return {
    SBML: new RegExp(`/ContentService/exporter/event/${stId}\\.sbml$`),
    BioPAX: new RegExp(`/ContentService/exporter/event/${stId}\\.biopax$`),
    PDF: new RegExp(`/ContentService/exporter/document/event/${stId}\\.pdf$`),
    SVG: new RegExp(`/render/${stId}\\.svg`),
    PPTX: new RegExp(`/render/${stId}\\.pptx`),
    SBGN: new RegExp(`/ContentService/exporter/event/${stId}\\.sbgn$`),
  };
}

for (const { name: screen, use } of PHONES) {
  test.describe(screen, () => {
    test.use(use);

    test('TP53: the dock stays in view while scrolling, and covers none of the page', async ({
      page,
    }) => {
      await openDetail(page, TP53);
      await expect(dock(page)).toBeVisible();
      // A protein has no download bar, so no Download.
      await expect(dockLabels(page)).toHaveText(['Pathway', 'Cite', 'Share']);
      for (const button of await dock(page).getByRole('button').all()) {
        expect((await boxOf(button)).height, 'a touch target').toBeGreaterThanOrEqual(44);
      }

      // Clear of the header's search and the sidebar's button, at the top.
      const top = await boxOf(dock(page));
      const header = await boxOf(page.locator('header.navbar-header'));
      const sidebar = await boxOf(page.getByRole('button', { name: 'On this page', exact: true }));
      expect(header.y + header.height, 'the header above the dock').toBeLessThanOrEqual(top.y);
      expect(sidebar.y + sidebar.height, "the sidebar's button above it").toBeLessThanOrEqual(
        top.y
      );

      // In view at the top, half way and at the end of the page.
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      for (const y of [0, height / 2, height]) {
        await page.evaluate((to) => window.scrollTo(0, to), y);
        await expectBottomInView(dock(page));
      }
      // At the end, the page's last line (the footer's) ends above the dock.
      const bottom = await boxOf(dock(page));
      const footer = await boxOf(page.locator('app-copyright-footer'));
      expect(footer.y + footer.height, 'the footer above the dock').toBeLessThanOrEqual(
        bottom.y + 0.5
      );
      // The home indicator's safe area is padded under the buttons; 0 here, so
      // the rule is read rather than measured.
      const padded = await page.evaluate(() =>
        Array.from(document.styleSheets).some((sheet) => {
          let rules: CSSRule[];
          try {
            rules = Array.from(sheet.cssRules);
          } catch {
            return false; // another origin's (the fonts'), which it cannot read
          }
          return rules.some(
            (rule) =>
              rule instanceof CSSStyleRule &&
              rule.selectorText.startsWith('.detail-dock') &&
              rule.style.getPropertyValue('padding-bottom').includes('safe-area-inset-bottom')
          );
        })
      );
      expect(padded, "the dock's padding clears the safe area").toBe(true);
      // The floating "Cite Us" gives way to the dock's Cite.
      await expect(page.getByRole('button', { name: 'Cite Us', exact: true })).toBeHidden();
      await expectNoOverflow(page);
    });

    test("TP53: View in a pathway opens Locations, as the sidebar's Locations does", async ({
      page,
    }) => {
      await openDetail(page, TP53);
      await expect(sectionToggle(page, 'Locations')).toHaveAttribute('aria-expanded', 'false');
      await dockButton(page, 'View in a pathway').tap();
      await expect(sectionToggle(page, 'Locations')).toHaveAttribute('aria-expanded', 'true');
      await expect(sectionToggle(page, 'Locations')).toBeInViewport();
      await expectLocationsLinkOut(page);
    });

    for (const { name, id } of [
      { name: 'a pathway', id: PATHWAY },
      { name: 'a reaction', id: REACTION },
    ]) {
      test(`${name}: Download brings the page's download bar into view`, async ({ page }) => {
        await openDetail(page, id);
        await expect(dockLabels(page)).toHaveText(['Pathway', 'Download', 'Cite', 'Share']);
        const bar = panel(page).locator('.figure-tools');
        await expect(bar).toBeHidden();
        await dockButton(page, 'Download').tap();
        await expect(bar).toBeInViewport({ timeout: LOAD });
        const links = await downloadLinks(bar);
        for (const [label, href] of Object.entries(expectedDownloads(id))) {
          expect(links[label], label).toMatch(href);
        }
        // Brought clear of the dock, once the scroll has settled.
        const top = (await boxOf(dock(page))).y;
        await expect
          .poll(async () => {
            const shown = await boxOf(bar);
            return shown.y + shown.height <= top;
          }, 'the bar above the dock')
          .toBe(true);
      });
    }

    test('TP53: Cite opens the citation the Cite Us button opens', async ({ page }) => {
      // The citation is fetched from a third party, which can be slow to
      // answer: answered here, as what is under test is which dialog opens.
      await page.route('**/ContentService/citation/static/*', (route) =>
        route.fulfill({
          contentType: 'text/plain',
          body: `The citation for ${new URL(route.request().url()).pathname.split('/').pop() ?? ''}.`,
        })
      );
      await openDetail(page, TP53);
      const dialog = page.locator('cr-citation');
      await dockButton(page, 'Cite').tap();
      await expect(dialog.getByRole('heading', { name: 'Cite Us!' })).toBeVisible({
        timeout: 30_000,
      });
      const content = dialog.locator('mat-dialog-content');
      await expect(content).not.toBeEmpty({ timeout: 30_000 });
      const cited = await content.textContent();
      await dialog.locator('.close-button').tap();
      await expect(dialog).toHaveCount(0);

      // At desktop width: no dock, and the site's button, which opens the same.
      await page.setViewportSize({ width: 1280, height: 800 });
      await expect(dock(page)).toHaveCount(0);
      await page.getByRole('button', { name: 'Cite Us', exact: true }).click();
      await expect(content).not.toBeEmpty({ timeout: 30_000 });
      expect(await content.textContent()).toBe(cited);
    });

    test("TP53 by its dbId: with no share sheet, Share copies the stable id's address", async ({
      page,
      context,
    }) => {
      // Desktop Chromium on Linux has no share sheet; made certain.
      await page.addInitScript(() => {
        Reflect.deleteProperty(Navigator.prototype, 'share');
      });
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.goto(`/content/detail/${TP53_DBID}`);
      await expect(page).toHaveURL(new RegExp(`/content/detail/${TP53}$`), { timeout: LOAD });
      await page.evaluate(() => navigator.clipboard.writeText(''));
      const share = dockButton(page, 'Share: copy the link');
      await share.tap();
      const origin = new URL(page.url()).origin;
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toBe(`${origin}/content/detail/${TP53}`);
      await expect(dockButton(page, 'Link copied')).toHaveText(/Copied/);
      // Announced, and said for a while, as the first screen's copy buttons do.
      await expect(dock(page).locator('[aria-live="polite"]')).toHaveText('Link copied');
      await expect(share).toHaveText(/Share/, { timeout: 5_000 });
      await expect(dock(page).locator('[aria-live="polite"]')).toHaveText('');
    });

    test('TP53: a share sheet that refuses leaves copying the address', async ({
      page,
      context,
    }) => {
      await page.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, 'share', {
          configurable: true,
          value: () => Promise.reject(new DOMException('Not here', 'NotAllowedError')),
        });
      });
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await openDetail(page, TP53);
      await page.evaluate(() => navigator.clipboard.writeText(''));
      await dockButton(page, 'Share').tap();
      const origin = new URL(page.url()).origin;
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toBe(`${origin}/content/detail/${TP53}`);
      await expect(dock(page).locator('[aria-live="polite"]')).toHaveText('Link copied');
    });

    test('TP53: Share opens the share sheet where there is one', async ({ page, context }) => {
      // A share sheet that notes what it was given, on the page's root.
      await page.addInitScript(() => {
        const shared: ShareData[] = [];
        Object.defineProperty(Navigator.prototype, 'share', {
          configurable: true,
          value: (data: ShareData) => {
            shared.push(data);
            document.documentElement.dataset['shared'] = JSON.stringify(shared);
            return Promise.resolve();
          },
        });
      });
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await openDetail(page, TP53);
      await page.evaluate(() => navigator.clipboard.writeText(''));
      await dockButton(page, 'Share').tap();
      const origin = new URL(page.url()).origin;
      await expect
        .poll(() => page.evaluate(() => document.documentElement.dataset['shared']))
        .toBe(
          JSON.stringify([{ title: await page.title(), url: `${origin}/content/detail/${TP53}` }])
        );
      // Shared, not copied.
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('');
    });
  });
}

test.describe('a 1280 px desktop', () => {
  test.use(DESKTOP);

  test("TP53: no dock; the sidebar's Locations brings Locations into view", async ({ page }) => {
    await openDetail(page, TP53);
    await expect(page.locator('.detail-dock')).toHaveCount(0);
    expect(await page.evaluate(() => document.body.classList.contains('detail-dock-shown'))).toBe(
      false
    );
    await expect(page.getByRole('button', { name: 'Cite Us', exact: true })).toBeAttached();
    // A protein has no download bar.
    await expect(panel(page).locator('.figure-tools')).toHaveCount(0);
    await page
      .locator('app-sidebar nav[aria-label="Section navigation"]')
      .getByText('Locations', { exact: true })
      .click();
    await expect(page.locator('#locationsInPWB')).toBeInViewport();
    await expectLocationsLinkOut(page);
  });

  test('a pathway: no dock; the download bar has the links the phone brings into view', async ({
    page,
  }) => {
    await openDetail(page, PATHWAY);
    await expect(page.locator('.detail-dock')).toHaveCount(0);
    const bar = panel(page).locator('.figure-tools');
    await expect(bar).toBeVisible({ timeout: LOAD });
    const links = await downloadLinks(bar);
    for (const [label, href] of Object.entries(expectedDownloads(PATHWAY))) {
      expect(links[label], label).toMatch(href);
    }
  });
});
