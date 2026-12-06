/**
 * The screens spec 034 (phone layout) checks the site on, and the checks its
 * stories share.
 *
 * Phones are laid out as a phone lays them out: `isMobile` gives the mobile
 * viewport, where content wider than the screen widens the page rather than
 * scrolling inside it, and `hasTouch` lets a test tap. The desktop is the
 * width the stories show unchanged, with a mouse.
 *
 *     test.use(phone());                 // 390 x 844, touch
 *     test.use(phone(SMALL_PHONE));      // 320 x 568, touch
 *     test.use(DESKTOP);                 // 1280 x 800, a mouse
 *     for (const { name, use } of PHONES) test.describe(name, () => { test.use(use); ... });
 */
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** What `test.use` takes to lay a page out on one screen. */
export interface Screen {
  readonly viewport: Size;
  readonly isMobile: boolean;
  readonly hasTouch: boolean;
}

/** A common phone today. */
export const PHONE: Size = { width: 390, height: 844 };
/** The narrowest phones still in use. */
export const SMALL_PHONE: Size = { width: 320, height: 568 };

/** A phone of this size, with touch: 390 x 844 unless another is given. */
export function phone(viewport: Size = PHONE): Screen {
  return { viewport, isMobile: true, hasTouch: true };
}

/** The desktop the stories show unchanged: 1280 x 800, a mouse, no touch. */
export const DESKTOP: Screen = {
  viewport: { width: 1280, height: 800 },
  isMobile: false,
  hasTouch: false,
};

/** Both phone sizes, named for a `describe`. */
export const PHONES: readonly { readonly name: string; readonly use: Screen }[] = [
  { name: 'a 390 px phone', use: phone(PHONE) },
  { name: 'a 320 px phone', use: phone(SMALL_PHONE) },
];

/**
 * How far the page reaches past the right of the screen, in px: 0 when it does
 * not scroll sideways. Against `clientWidth`, which leaves out a vertical
 * scrollbar, so overflow narrower than one is not missed where one is drawn.
 */
export function overflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const root = document.documentElement;
    return Math.max(0, root.scrollWidth - root.clientWidth);
  });
}

/**
 * The page does not scroll sideways, polled for a while: late content (a
 * release in the top bar, a group's pages) is what widens a page.
 */
export async function expectNoOverflow(
  page: Page,
  message = 'the page scrolls sideways',
  timeout = 5_000
): Promise<void> {
  await expect.poll(() => overflow(page), { message, timeout }).toBe(0);
}

/**
 * Where a fixed part's bottom edge is against the visible viewport, in layout
 * viewport px. The visible part is the visual viewport (smaller than the layout
 * viewport while a phone's keyboard is up or the page is zoomed) less the
 * bottom safe area (a phone's home indicator).
 *
 * The safe area is 0 under Playwright: headless Chromium reports
 * `env(safe-area-inset-bottom)` as 0, as does a phone for a page without
 * `viewport-fit=cover`. So this check alone does not show that a part pads
 * itself clear of the home indicator; check that padding's computed style too.
 */
export interface BottomEdge {
  /** The part's bottom edge. */
  bottom: number;
  /** The top of what is visible. */
  top: number;
  /** The bottom of what is visible, above the safe area. */
  limit: number;
}

/** Measures `locator`'s bottom edge and the visible viewport around it. */
export function bottomEdge(locator: Locator): Promise<BottomEdge> {
  return locator.evaluate((element) => {
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;bottom:0;left:0;width:0;visibility:hidden;' +
      'height:env(safe-area-inset-bottom,0px)';
    document.body.append(probe);
    const safeArea = probe.getBoundingClientRect().height;
    probe.remove();
    const visual = window.visualViewport;
    const top = visual ? visual.offsetTop : 0;
    const height = visual ? visual.height : window.innerHeight;
    return {
      bottom: element.getBoundingClientRect().bottom,
      top,
      limit: top + height - safeArea,
    };
  });
}

/**
 * A fixed or sticky part (a dock, a footer, a sheet) ends inside the visible
 * viewport: its bottom edge neither below what is visible, nor above it.
 * Polled, as such parts slide into place: first for the part to show, then
 * for its edge, each for up to `timeout`.
 */
export async function expectBottomInView(
  locator: Locator,
  message = `${locator.toString()}'s bottom edge in view`,
  timeout = 5_000
): Promise<void> {
  // A hundredth of a px past the bottom is rounding, not a part off the screen.
  const where = async (): Promise<string> => {
    const { bottom, top, limit } = await bottomEdge(locator);
    if (bottom > limit + 0.01) return `${bottom}px, below the visible bottom at ${limit}px`;
    if (bottom <= top) return `${bottom}px, above the visible top at ${top}px`;
    return 'in view';
  };
  await expect(locator).toBeVisible({ timeout });
  await expect.poll(where, { message, timeout }).toBe('in view');
}

/**
 * The widest viewport laid out as a phone's: `PHONE_WIDTH_PX` in
 * projects/pathway-browser/src/app/shared/phone/phone.ts (not imported: it
 * brings Angular with it).
 */
export const PHONE_LAYOUT_MAX = 700;

/**
 * A detail page with every closed phone section opened (spec 034, T019), so
 * a check reads their content as a desktop's open page has it. Opens until
 * none is left closed, so a section that came late is opened too.
 */
export async function openEverySection(page: Page, timeout = 90_000): Promise<void> {
  const toggles = page.locator('cr-description-tab .phone-section-toggle');
  const closed = page.locator('cr-description-tab .phone-section-toggle[aria-expanded="false"]');
  await expect(toggles.first()).toBeVisible({ timeout });
  for (let opened = 0; (await closed.count()) > 0; opened++) {
    if (opened > 100) throw new Error('sections keep closing');
    const toggle = closed.first();
    const id = await toggle.getAttribute('id');
    await toggle.click();
    await expect(page.locator(`[id="${id ?? ''}"]`)).toHaveAttribute('aria-expanded', 'true');
  }
  // Every one open, still a moment later: none closed again, none new and closed.
  await page.waitForTimeout(500);
  await expect(closed, 'sections left closed').toHaveCount(0);
  expect(await toggles.count(), 'sections opened').toBeGreaterThan(1);
}
