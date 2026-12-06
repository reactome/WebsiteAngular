/**
 * The homepage on a phone: nothing cut short, nothing missing, nothing covered.
 *
 * Found on 6 Dec 2026 at 375px: the search box's hint read "Search proteins,
 * pathw", cut by the sparkle and the search button beside it (and at 1024px
 * "…, comple"); the three certification logos each started their text wherever
 * the logo ended, 105px to 170px in; and the footer's six icons wrapped,
 * LinkedIn alone on a second line, kept clear of the round cite button. A
 * sweep of the page at 320 to 412px found one more: the numbers' icons
 * squeezed beside a label that wraps, the book 13px of its 20. Spec 034 (phone
 * layout), T044.
 */
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './support/backend';
import { DESKTOP, PHONE, SMALL_PHONE, expectNoOverflow, phone } from './support/phone';

const LOAD = 45_000;

/**
 * The carousel's pictures as 16 x 10 stubs, as e2e/home-outreach.spec.ts has
 * them: nothing here measures them, and the real ones were 850 KB of recording.
 */
const STUB_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAKCAIAAAAy3EnLAAAAFElEQVR4nGOYf+MZSYhhVMPQ1AAAy1F6MMAAfK4AAAAASUVORK5CYII=',
  'base64'
);
const STUB_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="10"/>';
test.beforeEach(async ({ page }) => {
  await page.route('**/ContentService/exporter/diagram/*.png*', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: STUB_PNG })
  );
  await page.route('**/ContentService/exporter/diagram/*.svg', (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: STUB_SVG })
  );
});

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The element's box; it fails the test if it has none. */
async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${locator.toString()} has no box`);
  return box;
}

/** The two boxes share no column of the screen. */
function apart(a: Box, b: Box): boolean {
  return a.x + a.width <= b.x || b.x + b.width <= a.x;
}

interface Hint {
  hint: string;
  /** The hint's width, laid out in the box's font on one line. */
  width: number;
  /** The box's width less its padding: what the hint is drawn in. */
  room: number;
}

/**
 * The hero search box's hint and whether it fits: the hint laid out in a span
 * of the box's font, against the box's text area. Measured as the page lays out
 * text, not with the canvas the bar chooses its hint with.
 */
function hintOf(page: Page): Promise<Hint> {
  return page.locator('app-home-page app-search-bar textarea').evaluate((box) => {
    if (!(box instanceof HTMLTextAreaElement)) throw new Error('the search box is no textarea');
    const style = getComputedStyle(box);
    const span = document.createElement('span');
    span.textContent = box.placeholder;
    span.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;';
    span.style.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    span.style.letterSpacing = style.letterSpacing;
    document.body.append(span);
    const width = span.getBoundingClientRect().width;
    span.remove();
    const room = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return { hint: box.placeholder, width, room };
  });
}

/** The hint fits whole, polled while the fonts arrive and the box settles. */
async function expectWholeHint(page: Page, width: number): Promise<Hint> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect
    .poll(
      async () => {
        const { hint, width: needs, room } = await hintOf(page);
        return needs <= room ? 'whole' : `"${hint}" needs ${needs}px of ${room}px`;
      },
      { message: `the search hint at ${width}px`, timeout: 5_000 }
    )
    .toBe('whole');
  return hintOf(page);
}

/** Scrolls the certifications into view and waits for their three logos to load. */
async function certificationLogos(page: Page): Promise<Locator[]> {
  const section = page.locator('app-home-related');
  await section.scrollIntoViewIfNeeded({ timeout: LOAD });
  const logos = await section.locator('img').all();
  expect(logos, 'certification logos').toHaveLength(3);
  for (const logo of logos) {
    await expect
      .poll(
        () =>
          logo.evaluate(
            (img) => img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0
          ),
        { message: `${await logo.getAttribute('src')} loaded`, timeout: 10_000 }
      )
      .toBe(true);
    await expect(logo).toBeVisible();
  }
  return logos;
}

/**
 * At the foot of the page with both round buttons showing: at the bottom, then
 * a little way back up, as on a phone the cite button tucks itself away while
 * the reader scrolls down (e2e/site-footer.spec.ts does the same).
 */
async function atTheFoot(page: Page): Promise<{ cite: Locator; toTop: Locator }> {
  await expect(page.locator('app-copyright-footer .socials')).toBeVisible({ timeout: LOAD });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(300);
  await page.evaluate(() => window.scrollBy(0, -20));
  const cite = page.locator('app-cite-us .cite-button');
  const toTop = page.locator('app-scroll-to-top .to-top');
  await expect(cite).toHaveCSS('opacity', '1');
  await expect(toTop).toHaveCSS('opacity', '1');
  return { cite, toTop };
}

for (const viewport of [SMALL_PHONE, { width: 375, height: 812 }, PHONE]) {
  test.describe(`The homepage on a ${viewport.width}px phone`, () => {
    test.use(phone(viewport));

    test(`fits its search hint, logos, numbers and footer icons at ${viewport.width}px`, async ({
      page,
    }) => {
      await page.goto('/');
      await expect(page.locator('app-home-page app-search-bar textarea')).toBeVisible({
        timeout: LOAD,
      });

      await test.step('the search hint is whole', async () => {
        const { hint } = await expectWholeHint(page, viewport.width);
        // The longest that fits, not merely one that does: "Search" alone
        // would fit everywhere.
        expect(hint).toBe(viewport.width < 360 ? 'Search Reactome' : 'Search proteins, pathways');
      });

      await test.step("the numbers' icons keep their size", async () => {
        const icons = page.locator('app-home-stats .stat-item-icon');
        await expect(icons).toHaveCount(6, { timeout: LOAD });
        for (const icon of await icons.all()) {
          const { width } = await boxOf(icon);
          expect(width, `${await icon.textContent()} icon width`).toBeGreaterThanOrEqual(19.5);
        }
      });

      await test.step('the certification logos show, their text lined up', async () => {
        const logos = await certificationLogos(page);
        const texts = page.locator('app-home-related .info-text');
        const links = page.locator('app-home-related .learn-more');
        const logoBoxes = await Promise.all(logos.map(boxOf));
        const textBoxes = await Promise.all((await texts.all()).map(boxOf));
        const linkBoxes = await Promise.all((await links.all()).map(boxOf));
        const [firstText] = textBoxes;
        const [firstLogo] = logoBoxes;
        if (!firstText || !firstLogo) throw new Error('no certification text');
        const centre = (box: Box) => box.x + box.width / 2;
        logoBoxes.forEach((logo, i) => {
          const text = textBoxes[i];
          const link = linkBoxes[i];
          if (!text || !link) throw new Error(`certification ${i} has no text or link`);
          expect(logo.height, `logo ${i} height`).toBeGreaterThanOrEqual(40);
          expect(logo.x, `logo ${i} on the screen`).toBeGreaterThanOrEqual(0);
          expect(Math.abs(centre(logo) - centre(firstLogo)), `logo ${i} centred`).toBeLessThan(1);
          expect(logo.x + logo.width, `logo ${i} before its text`).toBeLessThanOrEqual(text.x);
          expect(Math.abs(text.x - firstText.x), `text ${i} lined up`).toBeLessThan(1);
          expect(Math.abs(link.x - text.x), `"Learn More" ${i} under its text`).toBeLessThan(1);
          expect(text.x + text.width, `text ${i} on the screen`).toBeLessThanOrEqual(
            viewport.width
          );
        });
      });

      await test.step('the footer icons are one row, clear of the round buttons', async () => {
        const { cite, toTop } = await atTheFoot(page);
        const buttons = [await boxOf(cite), await boxOf(toTop)];
        const icons = await page.locator('app-copyright-footer .socials a').all();
        expect(icons, 'footer icons').toHaveLength(6);
        const boxes = await Promise.all(icons.map(boxOf));
        const [first] = boxes;
        if (!first) throw new Error('no footer icons');
        for (const [i, box] of boxes.entries()) {
          const label = await icons[i]?.getAttribute('aria-label');
          expect(Math.abs(box.y - first.y), `${label} on the first icon's row`).toBeLessThan(5);
          for (const button of buttons)
            expect(
              apart(box, button),
              `${label} ${JSON.stringify(box)} under a round button ${JSON.stringify(button)}`
            ).toBe(true);
        }
        await expectNoOverflow(page);
      });
    });
  });
}

test.describe('The homepage on a desktop', () => {
  test.use(DESKTOP);

  test('keeps its layout at 1280px and 1024px, the hint whole', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('app-home-page app-search-bar textarea')).toBeVisible({
      timeout: LOAD,
    });
    for (const width of [1280, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      const { hint } = await expectWholeHint(page, width);
      // The full hint where it fits, as before.
      if (width === 1280) expect(hint).toBe('Search proteins, pathways, complexes');

      // Each number's icon its full 20px: the book was squeezed to 16px here too.
      for (const icon of await page.locator('app-home-stats .stat-item-icon').all())
        expect(
          (await boxOf(icon)).width,
          `${await icon.textContent()} icon width`
        ).toBeGreaterThanOrEqual(19.5);

      // The three certifications side by side, each text beside its logo.
      const logos = await Promise.all((await certificationLogos(page)).map(boxOf));
      for (const logo of logos) expect(Math.abs(logo.y - (logos[0]?.y ?? 0))).toBeLessThan(1);
      for (const [i, logo] of logos.entries()) expect(logo.height, `logo ${i} height`).toBe(64);

      // The copyright and the icons on one line, the icons of 36px in one row.
      await atTheFoot(page);
      const copyright = await boxOf(page.locator('app-copyright-footer .copyright'));
      const icons = await Promise.all(
        (await page.locator('app-copyright-footer .socials a').all()).map(boxOf)
      );
      for (const icon of icons) {
        expect(icon.width).toBe(36);
        expect(Math.abs(icon.y - (icons[0]?.y ?? 0))).toBeLessThan(5);
        expect(icon.x).toBeGreaterThan(copyright.x + copyright.width - 1);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
    }
  });
});
