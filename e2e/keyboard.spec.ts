/**
 * Keyboard reach (spec 038, T006; contracts/accessibility-check.md, last section).
 *
 * What the accessibility check cannot see: whether a reader with only a
 * keyboard reaches the main controls, sees where the focus is, and can work
 * them. On the home page, a pathway's page, the search page and the Pathway
 * Browser this presses Tab from the top, as a reader does, until each main
 * control in turn has the focus or 80 presses have passed, and then asks of it:
 *
 *   - reached     Tab got there within 80 presses of the control before it
 *   - focus seen  something drawn only while it has the focus (an outline, a
 *                 ring, a focus indicator) has a contrast of at least 3:1 with
 *                 the background behind it (WCAG 2.4.7, measured as 2.4.13 asks)
 *   - operated    Enter, Space or the arrows do what its role promises
 *   - Escape      a menu or dialog it opens closes with Escape, and the focus
 *                 comes back to it
 *
 * A control Tab does not reach is focused directly so the rest is still asked.
 * What fails today is listed below as known gaps, by control; a fix (T011)
 * removes its gap, and a gap that starts passing fails the test until it is
 * removed from the list, as the accessibility check's known list does. A gap
 * not listed fails at once.
 */
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './support/backend';
import { DESKTOP } from './support/phone';

type Gap = 'unreached' | 'focus-unseen' | 'inoperable' | 'escape';

/**
 * What fails today, by page and control (13 Dec 2026). Only ever shorter.
 *
 *   menu            the arrow does not open a header menu (it opens on hover
 *                   only), so its pages are out of a keyboard's reach
 *   theme toggle    Material's switch shows its focus as a faint halo, under 3:1
 *   search          the search box sets `outline: none` and draws nothing else
 *   tree            the Pathway Browser's tree items take the focus, but the
 *                   arrows neither open nor close a branch; and every item is
 *                   two Tab stops, so the controls after the tree are more than
 *                   80 presses away
 *   analysis form   so: unreached; and Escape does not close the form
 *   layout menu,
 *   details tabs    Material's icon buttons and tabs show their focus as a tint
 */
const KNOWN_GAPS: Record<string, Record<string, Gap[]>> = {
  home: {
    menu: ['inoperable'],
    'theme toggle': ['focus-unseen'],
    search: ['focus-unseen'],
  },
  'pathway page': {
    menu: ['inoperable'],
    'theme toggle': ['focus-unseen'],
  },
  'search page': {
    menu: ['inoperable'],
    'theme toggle': ['focus-unseen'],
    search: ['focus-unseen'],
  },
  'pathway browser': {
    tree: ['inoperable'],
    'analysis form': ['unreached', 'escape'],
    'layout menu': ['focus-unseen'],
    'details tabs': ['focus-unseen'],
  },
};

const LOAD = 90_000;
const PRESSES = 80;

interface Control {
  readonly name: string;
  readonly target: (page: Page) => Locator;
  /** Works the control from the keyboard; returns the gaps it found. */
  readonly operate: (page: Page, target: Locator) => Promise<Gap[]>;
}

/** Whether the control holds the focus (itself, or its own focusable part). */
function focused(target: Locator): Promise<boolean> {
  return target.evaluate(
    (el) => el === document.activeElement || el.contains(document.activeElement)
  );
}

/** Tab until the control has the focus; false after PRESSES presses. */
async function tabTo(page: Page, target: Locator): Promise<boolean> {
  for (let press = 0; press < PRESSES; press++) {
    await page.keyboard.press('Tab');
    if (await focused(target)) return true;
  }
  return false;
}

/**
 * The best contrast, against the background behind the element, of anything
 * drawn only while it has the focus: its outline, a box-shadow ring, or the
 * outline, ring or border of a focus indicator inside it (Material's) or of its
 * ::before and ::after, or of a wrapper up to three levels out (a ring drawn on
 * focus-within). Measured focused, then blurred, then focused again, so a border
 * or shadow it always has does not count as a focus ring.
 */
function focusRingContrast(target: Locator): Promise<number> {
  return target.evaluate((el) => {
    const element = el as HTMLElement;
    const rgba = (value: string): number[] | null => {
      const m = value.match(/rgba?\(([^)]+)\)/);
      if (!m?.[1]) return null;
      const parts = m[1]
        .split(/[\s,/]+/)
        .filter(Boolean)
        .map(Number);
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
    };
    const luminance = (c: number[]) => {
      const f = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(c[0] ?? 0) + 0.7152 * f(c[1] ?? 0) + 0.0722 * f(c[2] ?? 0);
    };
    let back = [255, 255, 255, 1];
    for (let e = element.parentElement; e; e = e.parentElement) {
      const c = rgba(getComputedStyle(e).backgroundColor);
      if (c && (c[3] ?? 1) >= 0.99) {
        back = c;
        break;
      }
    }
    const ratio = (c: number[]) => {
      const a = c[3] ?? 1;
      const blended = [0, 1, 2].map((i) => (c[i] ?? 0) * a + (back[i] ?? 0) * (1 - a));
      const [x, y] = [luminance(blended), luminance(back)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    const rings = (): Map<string, string> => {
      const found = new Map<string, string>();
      const look = (where: string, s: CSSStyleDeclaration, borders: boolean) => {
        if (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 1)
          found.set(`${where} outline ${s.outlineColor}`, s.outlineColor);
        for (const shadow of s.boxShadow.match(/rgba?\([^)]*\)/g) ?? [])
          found.set(`${where} shadow ${shadow}`, shadow);
        if (borders && s.borderTopStyle !== 'none' && parseFloat(s.borderTopWidth) >= 1)
          found.set(`${where} border ${s.borderTopColor}`, s.borderTopColor);
      };
      look('self', getComputedStyle(element), true);
      // A ring drawn by a wrapper while it holds the focus (:focus-within).
      let up = element.parentElement;
      for (let level = 1; up && level <= 3; level++, up = up.parentElement)
        look(`up${level}`, getComputedStyle(up), true);
      for (const pseudo of ['::before', '::after'])
        look(`self${pseudo}`, getComputedStyle(element, pseudo), true);
      element
        .querySelectorAll('.mat-focus-indicator, .mat-mdc-focus-indicator, .mdc-switch__handle')
        .forEach((part, i) => {
          look(`part${i}`, getComputedStyle(part), false);
          look(`part${i}::before`, getComputedStyle(part, '::before'), true);
        });
      return found;
    };
    const withFocus = rings();
    element.blur();
    const without = rings();
    element.focus();
    let best = 0;
    for (const [key, color] of withFocus) {
      if (without.has(key)) continue;
      const c = rgba(color);
      if (c && (c[3] ?? 1) > 0) best = Math.max(best, ratio(c));
    }
    return best;
  });
}

/** A menu or dialog opened by the control: open, then closed by Escape with the focus back. */
async function opensAndEscapes(
  page: Page,
  target: Locator,
  key: 'Enter' | 'ArrowDown',
  popup: Locator,
  /** Closes it some other way when Escape does not, so the walk goes on from a closed page. */
  close: () => Promise<void> = async () => {
    await page.keyboard.press('Escape');
  }
): Promise<Gap[]> {
  await page.keyboard.press(key);
  if (!(await popup.isVisible().catch(() => false))) {
    // A beat for an opening animation before calling it inoperable.
    await page.waitForTimeout(500);
    if (!(await popup.isVisible().catch(() => false))) return ['inoperable'];
  }
  await page.keyboard.press('Escape');
  const closed = await expect(popup)
    .toBeHidden({ timeout: 2_000 })
    .then(() => true)
    .catch(() => false);
  const back =
    closed &&
    (await expect
      .poll(() => focused(target), { timeout: 2_000 })
      .toBe(true)
      .then(() => true)
      .catch(() => false));
  if (!back) {
    // Leave it closed and the focus where it was, for the next control.
    if (await popup.isVisible().catch(() => false)) await close();
    await target.focus();
    return ['escape'];
  }
  return [];
}

/** A switch or toggle: the key flips what it says, and the same key (or `back`) flips it back. */
async function flips(
  page: Page,
  key: string,
  read: () => Promise<string | null>,
  back: string = key
): Promise<Gap[]> {
  const before = await read();
  await page.keyboard.press(key);
  const changed = await expect
    .poll(read, { timeout: 2_000 })
    .not.toBe(before)
    .then(() => true)
    .catch(() => false);
  if (!changed) return ['inoperable'];
  await page.keyboard.press(back);
  await expect.poll(read, { timeout: 2_000 }).toBe(before);
  return [];
}

/** The header every website page shares. */
const HEADER: Control[] = [
  {
    name: 'menu',
    target: (page) => page.locator('.nav-list a.nav-link', { hasText: 'Docs' }),
    // A menu with a top link: the link keeps Enter, so the arrow opens it.
    operate: (page) =>
      opensAndEscapes(
        page,
        page.locator('.nav-list a.nav-link', { hasText: 'Docs' }),
        'ArrowDown',
        page
          .locator('.nav-list > .nav-item', { hasText: 'Docs' })
          .locator(':scope > .dropdown-menu a')
          .first()
      ),
  },
  {
    name: 'theme toggle',
    target: (page) => page.locator('#dark-toggle button'),
    operate: (page) => flips(page, 'Space', () => page.locator('body').getAttribute('class')),
  },
  {
    name: 'cite',
    target: (page) => page.getByRole('button', { name: 'Cite Us' }),
    operate: (page, target) => opensAndEscapes(page, target, 'Enter', page.getByRole('dialog')),
  },
];

/** The search box, typed into and sent with Enter (on the home page, last: it leaves). */
const SEARCH: Control = {
  name: 'search',
  target: (page) => page.getByRole('textbox', { name: 'Search query' }),
  operate: async (page) => {
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('kinase');
    await page.keyboard.press('Enter');
    const searched = await expect(page)
      .toHaveURL(/\/content\/query\?(.*&)?q=kinase/, { timeout: 10_000 })
      .then(() => true)
      .catch(() => false);
    if (!searched) return ['inoperable'];
    // The results drawn, so the search's requests have finished.
    await expect(page.locator('.result-count')).toContainText('kinase', { timeout: LOAD });
    return [];
  },
};

interface KeyboardPage {
  readonly key: string;
  readonly url: string;
  readonly ready: (page: Page) => Locator;
  readonly controls: readonly Control[];
}

const PAGES: readonly KeyboardPage[] = [
  {
    key: 'home',
    url: '/',
    ready: (page) => page.locator('app-home-help .link-card').first(),
    controls: [...HEADER, SEARCH],
  },
  {
    key: 'pathway page',
    url: '/content/detail/R-HSA-109581',
    ready: (page) => page.locator('app-detail cr-description-overview').first(),
    controls: [
      ...HEADER,
      {
        name: 'sidebar toggle',
        target: (page) => page.locator('button.sidebar-toggle'),
        operate: (page) =>
          flips(page, 'Enter', () =>
            page.locator('button.sidebar-toggle').getAttribute('aria-expanded')
          ),
      },
      {
        name: 'section link',
        target: (page) => page.locator('button.sidebar-link', { hasText: 'References' }),
        operate: async (page) => {
          const before = await page.evaluate(() => window.scrollY);
          await page.keyboard.press('Enter');
          return expect
            .poll(() => page.evaluate(() => window.scrollY), { timeout: 5_000 })
            .toBeGreaterThan(before + 100)
            .then(() => [])
            .catch(() => ['inoperable' as const]);
        },
      },
    ],
  },
  {
    key: 'search page',
    url: '/content/query?q=apoptosis',
    ready: (page) => page.locator('.search-entry').first(),
    controls: [
      ...HEADER,
      SEARCH,
      {
        name: 'syntax help',
        target: (page) => page.getByRole('button', { name: 'Toggle query syntax help' }),
        operate: (page) =>
          flips(page, 'Enter', async () => String(await page.locator('.syntax-help').isVisible())),
      },
      {
        name: 'species filter',
        target: (page) => page.locator('aside.facet-sidebar input[type="checkbox"]').first(),
        operate: async (page) => {
          // Each flip searches again; the searches are let finish before the
          // test ends, or the recording keeps an answer cut off mid-way.
          const searching = new Set<object>();
          const track = (request: { url(): string }) => {
            if (request.url().includes('/ContentService/search/')) searching.add(request);
          };
          const done = (request: object) => searching.delete(request);
          page.on('request', track);
          page.on('requestfinished', done);
          page.on('requestfailed', done);
          const gaps = await flips(page, 'Space', async () =>
            String(
              await page.locator('aside.facet-sidebar input[type="checkbox"]').first().isChecked()
            )
          );
          await expect.poll(() => searching.size, { timeout: 15_000 }).toBe(0);
          return gaps;
        },
      },
    ],
  },
  {
    key: 'pathway browser',
    url: '/PathwayBrowser/R-HSA-109606',
    ready: (page) => page.locator('cr-diagram #cytoscape canvas').first(),
    controls: [
      {
        name: 'species chooser',
        target: (page) => page.getByRole('button', { name: 'Choose a species' }),
        operate: (page, target) =>
          opensAndEscapes(page, target, 'Enter', page.locator('#species-panel')),
      },
      {
        // A tree is worked with the arrows: right opens a branch, left closes it.
        name: 'tree',
        target: (page) => page.locator('cr-event-hierarchy [role="treeitem"]').first(),
        operate: (page, target) =>
          flips(
            page,
            'ArrowRight',
            () =>
              target.evaluate(
                (item) =>
                  `${item.getAttribute('aria-expanded')} ${item.querySelectorAll('[role="treeitem"]').length}`
              ),
            'ArrowLeft'
          ),
      },
      {
        name: 'analysis form',
        target: (page) => page.getByRole('button', { name: /Analyze/ }),
        operate: (page, target) =>
          opensAndEscapes(
            page,
            target,
            'Enter',
            page.locator('.dropdown.open cr-analysis-form'),
            () => target.click()
          ),
      },
      {
        name: 'layout menu',
        target: (page) => page.getByRole('button', { name: 'Layout' }),
        operate: (page, target) => opensAndEscapes(page, target, 'Enter', page.getByRole('menu')),
      },
      {
        name: 'zoom',
        target: (page) => page.locator('cr-diagram input[type="range"]').first(),
        operate: async (page, target) => {
          const before = await target.inputValue();
          await page.keyboard.press('ArrowRight');
          return expect
            .poll(() => target.inputValue(), { timeout: 2_000 })
            .not.toBe(before)
            .then(() => [])
            .catch(() => ['inoperable' as const]);
        },
      },
      {
        name: 'details tabs',
        target: (page) => page.locator('cr-details-panel').getByRole('tab').first(),
        operate: async (page) => {
          const tabs = page.locator('cr-details-panel').getByRole('tab');
          await page.keyboard.press('ArrowRight');
          const moved = await expect
            .poll(() => focused(tabs.nth(1)), { timeout: 2_000 })
            .toBe(true)
            .then(() => true)
            .catch(() => false);
          if (!moved) return ['inoperable'];
          await page.keyboard.press('Enter');
          return expect(tabs.nth(1))
            .toHaveAttribute('aria-selected', 'true', { timeout: 2_000 })
            .then(() => [])
            .catch(() => ['inoperable' as const]);
        },
      },
    ],
  },
];

test.describe('the keyboard reaches and works the main controls', () => {
  test.use(DESKTOP);

  for (const entry of PAGES) {
    test(entry.key, async ({ page }) => {
      test.setTimeout(4 * 60_000);
      await page.addInitScript(() => localStorage.setItem('is-dark', 'false'));
      await page.goto(entry.url);
      await expect(entry.ready(page)).toBeVisible({ timeout: LOAD });

      const gaps: Record<string, Gap[]> = {};
      for (const control of entry.controls) {
        const target = control.target(page);
        await expect(target, `${control.name} is on the page`).toBeAttached({ timeout: LOAD });
        const found: Gap[] = [];
        if (!(await tabTo(page, target))) {
          found.push('unreached');
          await target.focus();
        }
        if ((await focusRingContrast(target)) < 3) found.push('focus-unseen');
        found.push(...(await control.operate(page, target)));
        if (found.length) gaps[control.name] = found;
      }

      expect(
        gaps,
        'keyboard gaps differ from KNOWN_GAPS in e2e/keyboard.spec.ts: a new gap is a ' +
          'regression; a listed gap that no longer fails was fixed, so remove it from the list'
      ).toEqual(KNOWN_GAPS[entry.key] ?? {});
    });
  }
});
