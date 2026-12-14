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
 *                 the background behind it (WCAG 2.4.7, measured as 2.4.13 asks),
 *                 in the light theme and again in the dark (a gap there is
 *                 listed under "<control>, dark")
 *   - operated    Enter, Space or the arrows do what its role promises
 *   - Escape      a menu or dialog it opens closes with Escape, and the focus
 *                 comes back to it
 *   - hidden      once closed, nothing in the panel it opens takes the focus
 *                 (the closed panel is out of sight, but was still in the Tab order)
 *
 * The phone's menu is walked the same way at a phone's width, and the analysis
 * results table's filters in a pathway with a result. A scrolling region that
 * takes the focus (a details tab, an analysis option card) is held by the
 * accessibility check's `scrollable-region-focusable` instead: Chromium lets
 * Tab reach a scroller with nothing focusable inside, so a walk here passes
 * with or without it, where other browsers would not.
 *
 * A control Tab does not reach is focused directly so the rest is still asked.
 * What fails today is listed below as known gaps, by control; a fix (T011)
 * removes its gap, and a gap that starts passing fails the test until it is
 * removed from the list, as the accessibility check's known list does. A gap
 * not listed fails at once.
 */
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './support/backend';
import { DESKTOP, phone } from './support/phone';

type Gap = 'unreached' | 'focus-unseen' | 'inoperable' | 'escape' | 'hidden-focus';

/**
 * What fails today, by page and control. Only ever shorter; empty since T011,
 * which fixed the twelve controls listed on 13 Dec 2026 (the header menus, the
 * theme switch's and Material's focus rings, the search box's ring, the tree's
 * arrows and Tab stops, the analysis form's Escape) and the closed analysis
 * form's hidden fields taking the focus.
 */
const KNOWN_GAPS: Record<string, Record<string, Gap[]>> = {};

const LOAD = 90_000;
const PRESSES = 80;

interface Control {
  readonly name: string;
  readonly target: (page: Page) => Locator;
  /** Works the control from the keyboard; returns the gaps it found. */
  readonly operate: (page: Page, target: Locator) => Promise<Gap[]>;
  /** What must be open before it is on the page (a menu panel), done as a pointer would. */
  readonly prepare?: (page: Page) => Promise<void>;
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
 * or shadow it always has does not count as a focus ring; a frame after each
 * change, as Material marks focus with a class; a pseudo-element only while
 * it has content and is displayed, as it is only drawn then; and an outline
 * drawn inside the control against the control's own background.
 */
function focusRingContrast(target: Locator): Promise<number> {
  return target.evaluate(async (el) => {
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
    // An outline drawn inside the control (a negative offset) lies on the
    // control's own background, where it has one.
    const ownColor = rgba(getComputedStyle(element).backgroundColor);
    const own = ownColor && (ownColor[3] ?? 1) >= 0.99 ? ownColor : back;
    const ratio = (c: number[], behind: number[]) => {
      const a = c[3] ?? 1;
      const blended = [0, 1, 2].map((i) => (c[i] ?? 0) * a + (behind[i] ?? 0) * (1 - a));
      const [x, y] = [luminance(blended), luminance(behind)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    const rings = (): Map<string, string> => {
      const found = new Map<string, string>();
      const look = (where: string, s: CSSStyleDeclaration, borders: boolean) => {
        // A ::before or ::after with no content, or hidden, is not drawn,
        // whatever its border says: Material's focus indicator is one, given
        // content only while its control has the focus, and shown only where
        // its strong indicators are on.
        if (
          where.includes('::') &&
          (s.content === 'none' || s.content === 'normal' || s.display === 'none')
        )
          return;
        if (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 1) {
          const inside = where === 'self' && parseFloat(s.outlineOffset) < 0;
          found.set(
            `${where} ${inside ? 'inner-outline' : 'outline'} ${s.outlineColor}`,
            s.outlineColor
          );
        }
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
    // Two frames after each change: Material marks a control's focus with a
    // class set when the view next updates, not at once, and its ring with it.
    // Then whatever is still fading (a theme's colours, a switch's handle) is
    // let finish, for at most 3 s: a ring read mid-fade is neither state's,
    // and read so on CI the dark theme's toggle once measured unseen. Endless
    // animations (a spinner) are not waited for.
    const settle = async () => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
      const ending = document
        .getAnimations()
        .filter((animation) =>
          Number.isFinite(Number(animation.effect?.getComputedTiming().endTime))
        )
        .map((animation) =>
          animation.finished.then(
            () => undefined,
            () => undefined
          )
        );
      await Promise.race([
        Promise.all(ending),
        new Promise<void>((resolve) => setTimeout(resolve, 3_000)),
      ]);
    };
    await settle();
    const withFocus = rings();
    element.blur();
    await settle();
    const without = rings();
    element.focus();
    await settle();
    let best = 0;
    for (const [key, color] of withFocus) {
      if (without.has(key)) continue;
      const c = rgba(color);
      if (c && (c[3] ?? 1) > 0)
        best = Math.max(best, ratio(c, key.includes('inner-outline') ? own : back));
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
  // 5 s, not 2: a closing animation on a busy CI runner overran 2 s once.
  const closed = await expect(popup)
    .toBeHidden({ timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  const back =
    closed &&
    (await expect
      .poll(() => focused(target), { timeout: 5_000 })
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

/**
 * Whether anything inside a closed panel can still take the focus: it is out
 * of sight, so a reader tabbing through it would lose the focus there.
 */
function takesFocusWhileHidden(panel: Locator): Promise<boolean> {
  return panel.evaluate((root) => {
    const before = document.activeElement;
    const candidates = root.querySelectorAll<HTMLElement>(
      'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])'
    );
    let took = false;
    for (const element of candidates) {
      element.focus();
      if (document.activeElement === element) {
        took = true;
        break;
      }
    }
    if (before instanceof HTMLElement) before.focus();
    return took;
  });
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
    operate: async (page, target) => {
      const links = page
        .locator('.nav-list > .nav-item', { hasText: 'Docs' })
        .locator(':scope > .dropdown-menu a');
      const gaps = await opensAndEscapes(page, target, 'ArrowDown', links.first());
      if (gaps.length) return gaps;
      // Opened again: the focus on its first page, and the arrow on to the next.
      await page.keyboard.press('ArrowDown');
      const first = await expect
        .poll(() => focused(links.first()), { timeout: 2_000 })
        .toBe(true)
        .then(() => true)
        .catch(() => false);
      await page.keyboard.press('ArrowDown');
      const next = await expect
        .poll(() => focused(links.nth(1)), { timeout: 2_000 })
        .toBe(true)
        .then(() => true)
        .catch(() => false);
      await page.keyboard.press('Escape');
      await expect(links.first()).toBeHidden({ timeout: 2_000 });
      await target.focus();
      return first && next ? [] : ['inoperable'];
    },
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

/** The analysis result the accessibility check opens (e2e/accessibility/pages.ts), recorded. */
const ANALYSIS_TOKEN = 'MjAyNjEyMTIyMzU1MjJfNg%3D%3D';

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
        target: (page) => page.getByRole('button', { name: /^Species\s/ }),
        operate: (page, target) =>
          opensAndEscapes(page, target, 'Enter', page.locator('#species-panel')),
      },
      {
        name: 'tree',
        target: (page) => page.locator('cr-event-hierarchy [role="treeitem"]').first(),
        // The arrows: down to the open branch (the pathway's own, already read),
        // left closes it and right opens it again, down moves into it, and up
        // comes back to it.
        operate: async (page) => {
          const active = page.locator('cr-event-hierarchy [role="treeitem"]:focus');
          const branch = () =>
            page.evaluate(() => {
              const item = document.activeElement;
              return item?.getAttribute('role') === 'treeitem'
                ? `${item.getAttribute('st-id')} ${item.getAttribute('aria-expanded')} ${item.querySelectorAll('[role="treeitem"]').length}`
                : null;
            });
          const settles = (
            read: () => Promise<string | null>,
            test: (v: string | null) => boolean
          ) =>
            expect
              .poll(async () => test(await read()), { timeout: 2_000 })
              .toBe(true)
              .then(() => true)
              .catch(() => false);
          for (let press = 0; press < 40; press++) {
            if ((await branch())?.includes(' true ')) break;
            await page.keyboard.press('ArrowDown');
          }
          const open = await branch();
          if (!open?.includes(' true ')) return ['inoperable'];
          const id = open.split(' ')[0] ?? '';
          await page.keyboard.press('ArrowLeft');
          const closed = await settles(branch, (v) => v === `${id} false 0`);
          await page.keyboard.press('ArrowRight');
          const reopened = await settles(branch, (v) => v === open);
          await page.keyboard.press('ArrowDown');
          const inside = await settles(
            () =>
              active
                .evaluate(
                  (el) =>
                    el.parentElement?.closest('[role="treeitem"]')?.getAttribute('st-id') ?? null
                )
                .catch(() => null),
            (v) => v === id
          );
          await page.keyboard.press('ArrowUp');
          const back = await settles(branch, (v) => v === open);
          return closed && reopened && inside && back ? [] : ['inoperable'];
        },
      },
      {
        name: 'analysis form',
        target: (page) => page.getByRole('button', { name: /Analyze/ }),
        operate: async (page, target) => {
          const gaps = await opensAndEscapes(
            page,
            target,
            'Enter',
            page.locator('.dropdown.open cr-analysis-form'),
            () => target.click()
          );
          await expect(page.locator('.dropdown.open cr-analysis-form')).toHaveCount(0);
          if (await takesFocusWhileHidden(page.locator('cr-analysis-form')))
            gaps.push('hidden-focus');
          return gaps;
        },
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
  {
    key: 'analysis results',
    url: `/PathwayBrowser/R-HSA-109606?analysis=${ANALYSIS_TOKEN}&tab=results`,
    ready: (page) => page.locator('cr-result-tab tr.pathway-row').first(),
    controls: [
      {
        name: 'results filters',
        // Beside the name's sort control, not inside it: a button there was
        // no button to a screen reader (the sort control's contents are read
        // as its text), so this finds it only beside it. Enter opens the
        // filters and leaves the sorting as it was.
        target: (page) => page.locator('#result-table').getByRole('button', { name: 'Filters' }),
        operate: async (page, target) => {
          const sorted = () =>
            page.locator('#result-table th.mat-column-name').getAttribute('aria-sort');
          const before = await sorted();
          const gaps = await opensAndEscapes(page, target, 'Enter', page.getByRole('menu'));
          if ((await sorted()) !== before) gaps.push('inoperable');
          return gaps;
        },
      },
    ],
  },
];

/** The phone's menu, walked at a phone's width. */
const PHONE_PAGES: readonly KeyboardPage[] = [
  {
    key: 'phone menu',
    url: '/',
    ready: (page) => page.getByRole('button', { name: 'Open the menu' }),
    controls: [
      {
        name: 'menu button',
        target: (page) => page.locator('button.menu-button'),
        operate: (page, target) =>
          opensAndEscapes(page, target, 'Enter', page.locator('.nav-list')),
      },
      {
        name: 'menu item',
        // A section of the open menu: Enter opens it in place, the arrow
        // moves into it, Escape closes it with the focus back on its row, and
        // Escape again closes the menu with the focus back on its button.
        prepare: async (page) => {
          if (!(await page.locator('.nav-list').isVisible()))
            await page.locator('button.menu-button').click();
          await expect(page.locator('.nav-list')).toBeVisible();
        },
        target: (page) => page.locator('.nav-list .nav-link', { hasText: 'Docs' }),
        operate: async (page, target) => {
          const links = page
            .locator('.nav-list > .nav-item', { hasText: 'Docs' })
            .locator(':scope > .dropdown-menu a');
          const step = (ok: () => Promise<boolean>) =>
            expect
              .poll(ok, { timeout: 2_000 })
              .toBe(true)
              .then(() => true)
              .catch(() => false);
          await page.keyboard.press('Enter');
          if (!(await step(() => links.first().isVisible()))) return ['inoperable'];
          await page.keyboard.press('ArrowDown');
          const into = await step(() => focused(links.first()));
          await page.keyboard.press('Escape');
          const closed = await step(async () => !(await links.first().isVisible()));
          const back = closed && (await step(() => focused(target)));
          await page.keyboard.press('Escape');
          const menuClosed = await step(async () => !(await page.locator('.nav-list').isVisible()));
          const onButton =
            menuClosed && (await step(() => focused(page.locator('button.menu-button'))));
          const gaps: Gap[] = [];
          if (!into) gaps.push('inoperable');
          if (!back || !onButton) gaps.push('escape');
          return gaps;
        },
      },
    ],
  },
];

/** Tabs to each control in turn, light theme then dark, and checks what it finds against KNOWN_GAPS. */
async function walk(page: Page, entry: KeyboardPage): Promise<void> {
  // The light theme first; the dark pass below sets its own choice.
  await page.addInitScript(() => {
    if (localStorage.getItem('is-dark') === null) localStorage.setItem('is-dark', 'false');
  });
  await page.goto(entry.url);
  await expect(entry.ready(page)).toBeVisible({ timeout: LOAD });

  const gaps: Record<string, Gap[]> = {};
  for (const control of entry.controls) {
    const target = control.target(page);
    const found: Gap[] = [];
    await control.prepare?.(page);
    await expect(target, `${control.name} is on the page`).toBeAttached({ timeout: LOAD });
    if (!(await tabTo(page, target))) {
      found.push('unreached');
      await target.focus();
    }
    if ((await focusRingContrast(target)) < 3) found.push('focus-unseen');
    found.push(...(await control.operate(page, target)));
    if (found.length) gaps[control.name] = found;
  }

  // The focus rings again in the dark theme, each control reached from the
  // top as before (a ring the light theme sees can vanish in the dark).
  await page.evaluate(() => localStorage.setItem('is-dark', 'true'));
  await page.goto(entry.url);
  await expect(page.locator('body')).toHaveClass(/\bdark\b/, { timeout: LOAD });
  await expect(entry.ready(page)).toBeVisible({ timeout: LOAD });
  for (const control of entry.controls) {
    const target = control.target(page);
    await control.prepare?.(page);
    await expect(target, `${control.name} is on the page`).toBeAttached({ timeout: LOAD });
    if (!(await tabTo(page, target))) await target.focus();
    if ((await focusRingContrast(target)) < 3) gaps[`${control.name}, dark`] = ['focus-unseen'];
  }

  expect(
    gaps,
    'keyboard gaps differ from KNOWN_GAPS in e2e/keyboard.spec.ts: a new gap is a ' +
      'regression; a listed gap that no longer fails was fixed, so remove it from the list'
  ).toEqual(KNOWN_GAPS[entry.key] ?? {});
}

test.describe('the keyboard reaches and works the main controls', () => {
  test.use(DESKTOP);

  for (const entry of PAGES) {
    test(entry.key, async ({ page }) => {
      test.setTimeout(4 * 60_000);
      await walk(page, entry);
    });
  }
});

test.describe('the keyboard reaches and works the phone menu', () => {
  test.use(phone());

  for (const entry of PHONE_PAGES) {
    test(entry.key, async ({ page }) => {
      test.setTimeout(4 * 60_000);
      await walk(page, entry);
    });
  }
});
