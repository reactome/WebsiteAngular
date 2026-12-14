/**
 * The accessibility check (spec 038, T005; contracts/accessibility-check.md).
 *
 * axe-core walks every page in PAGES in four views (desktop and phone, light and
 * dark) against WCAG 2.0 and 2.1 A and AA and the WCAG 2.2 AA rules axe has,
 * and what it finds is held to `known-problems.json` both ways: a count above
 * the list fails (a new problem), and a count below it fails too, until the list
 * is lowered (`node e2e/accessibility/update-known.ts`), so a fix locks itself in
 * and the list only shrinks.
 *
 * The page's structure is held the same way, though axe files those rules as
 * best practice rather than WCAG failures: landmarks, headings, and the like
 * (HELD). A page with no <main> or no h1, or headings that skip a level, is
 * harder to move around with a screen reader, and these went unnoticed while
 * they were only printed (spec 038, T012). Other best-practice rules are
 * printed in the test's notes and never fail it.
 *
 * What axe cannot see, and so what passing here does not mean: axe finds
 * roughly half of WCAG's failures. It cannot judge whether a name or a heading
 * says the right thing, whether the keyboard order makes sense or a focus ring
 * can be seen (e2e/keyboard.spec.ts walks those), what a canvas draws (the
 * diagram and Reacfoam; the tree and the details panel are the accessible way
 * to the same information), or contrast over a picture: text on the honeycomb
 * background is "needs review", not a failure. Those contrast items are counted
 * and printed here, never failed on. T013 measured every one against the
 * pixels behind it (spec 038, research R10): what failed is fixed and held by
 * e2e/accessibility.spec.ts and e2e/dark-mode.spec.ts, with
 * e2e/support/contrast.ts; what was left is listed there with its reason.
 *
 * The DeltaSignal panel is another team's feature (FR-007): it is left out of
 * each page's check and counted on its own, under the key `deltasignal`, so its
 * problems stay visible without being ours to fix.
 */
import AxeBuilder from '@axe-core/playwright';
import type { Page, TestInfo } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from '../support/backend';
import { DESKTOP, phone } from '../support/phone';
import { PAGES, type CheckedPage, type Screen, type Theme, type View } from './pages';

/** The WCAG levels checked; a violation of a rule with none of these is only printed, unless HELD. */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
/** Best-practice rules held as the WCAG ones are: the page's structure, and the rules T012 fixed. */
const HELD = [
  'region',
  'landmark-one-main',
  'landmark-unique',
  'landmark-no-duplicate-banner',
  'landmark-no-duplicate-contentinfo',
  'landmark-no-duplicate-main',
  'landmark-banner-is-top-level',
  'landmark-contentinfo-is-top-level',
  'landmark-main-is-top-level',
  'landmark-complementary-is-top-level',
  'page-has-heading-one',
  'heading-order',
  'empty-heading',
  'empty-table-header',
  'image-redundant-alt',
];
const DELTASIGNAL = 'cr-deltasignal-panel';

type Counts = Record<string, number>;
type Known = Record<string, Record<string, unknown>>;

const KNOWN_FILE = path.join(__dirname, 'known-problems.json');
const known = JSON.parse(readFileSync(KNOWN_FILE, 'utf8')) as Known;

/** The list's counts for one page and view: absent means none. */
function knownCounts(key: string, view: View): Counts {
  const counts = known[key]?.[view];
  return counts && typeof counts === 'object' ? (counts as Counts) : {};
}

interface Measured {
  /** Elements failing, by rule, for the WCAG rules and the HELD ones. */
  readonly counts: Counts;
  /** One line per failing element, by rule: its selector and axe's help address. */
  readonly elements: Record<string, string[]>;
  /** Other best-practice rules failing: printed, not held. */
  readonly advice: Counts;
  /** Elements whose contrast axe could not decide (text over a picture). */
  readonly contrastToReview: number;
}

async function measure(page: Page, scope: 'page' | 'deltasignal'): Promise<Measured> {
  const axe = new AxeBuilder({ page }).withTags([...WCAG, 'best-practice']);
  if (scope === 'page') axe.exclude(DELTASIGNAL);
  else axe.include(DELTASIGNAL);
  const results = await axe.analyze();
  const counts: Counts = {};
  const elements: Record<string, string[]> = {};
  const advice: Counts = {};
  for (const violation of results.violations) {
    if (!violation.tags.some((tag) => WCAG.includes(tag)) && !HELD.includes(violation.id)) {
      advice[violation.id] = violation.nodes.length;
      continue;
    }
    counts[violation.id] = violation.nodes.length;
    elements[violation.id] = violation.nodes.map(
      (node) => `${node.target.join(' ')}  (${violation.helpUrl})`
    );
  }
  const contrast = results.incomplete.find((item) => item.id === 'color-contrast');
  return { counts, elements, advice, contrastToReview: contrast?.nodes.length ?? 0 };
}

/**
 * What differs from the list, one message per rule, naming the page and view.
 * `byRule` (a page whose counts vary, `countsVary`): only a rule the list does
 * not name fails; a listed rule that is gone is returned in `gone`, for the
 * test's notes.
 */
function compare(
  key: string,
  view: View,
  measured: Measured,
  byRule = false,
  gone: string[] = []
): string[] {
  const listed = knownCounts(key, view);
  const messages: string[] = [];
  for (const rule of new Set([...Object.keys(listed), ...Object.keys(measured.counts)])) {
    const now = measured.counts[rule] ?? 0;
    const was = listed[rule] ?? 0;
    if (byRule && now > 0 && was > 0) continue;
    if (byRule && now === 0) {
      gone.push(`${view} ${rule} (listed ${was})`);
      continue;
    }
    if (now > was) {
      messages.push(
        `NEW: ${key}, ${view}, ${rule}: ${now} elements, the list allows ${was}\n` +
          (measured.elements[rule] ?? []).map((line) => `    ${line}`).join('\n')
      );
    } else if (now < was) {
      messages.push(
        `FIXED: ${key}, ${view}, ${rule}: ${now} elements, the list says ${was}. Lower the list:\n` +
          '    node e2e/accessibility/update-known.ts'
      );
    }
  }
  return messages;
}

/**
 * The page in one theme, ready and opened. The theme is the header toggle's
 * stored choice, set before the page's scripts run, as a returning reader's is.
 */
async function load(page: Page, entry: CheckedPage, screen: Screen, theme: Theme) {
  await page.evaluate(
    (dark) => localStorage.setItem('is-dark', JSON.stringify(dark)),
    theme === 'dark'
  );
  await page.reload();
  await expect(page.locator(entry.ready).first(), `${entry.key} did not load`).toBeVisible({
    timeout: entry.load ?? 45_000,
  });
  // A page this list names is never the not-found page, unless it is that page.
  if (!entry.key.startsWith('not-found'))
    await expect(page.locator('app-page .not-found')).toHaveCount(0);
  await expect(page.locator('body')).toHaveClass(theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
  await entry.open?.(page, screen);
  // Late parts (a structure, a protein's record from UniProt) move the layout,
  // and target-size is measured against the layout: a check made mid-way
  // counted the footer's 40 links on one run and none on the next. So the page
  // is let go quiet first, for at most 15 s. Not the Pathway Browser, which
  // keeps asking for things and would spend the whole 15 s in every view; its
  // pages wait for what they draw instead.
  if (!entry.load)
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
  // And whatever is still moving or fading is let finish, for at most 5 s: a
  // drawer sliding in, a theme's colours. Contrast read mid-fade is neither
  // state's; on CI the phone's tissue panel once counted 5 contrast problems
  // that were not there once it had opened. Endless animations (a spinner)
  // are not waited for.
  await page
    .evaluate(() =>
      Promise.race([
        Promise.all(
          document
            .getAnimations()
            .filter((animation) =>
              Number.isFinite(Number(animation.effect?.getComputedTiming().endTime))
            )
            .map((animation) =>
              animation.finished.then(
                () => undefined,
                () => undefined
              )
            )
        ),
        new Promise<void>((resolve) => setTimeout(resolve, 5_000)),
      ])
    )
    .catch(() => undefined);
}

/** Saved for update-known.ts: this page's counts in this run, by view. */
function save(testInfo: TestInfo, file: string, views: Record<string, Counts>) {
  const dir = path.join(testInfo.project.outputDir, 'accessibility');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${file}.json`), JSON.stringify(views));
}

for (const screen of ['desktop', 'phone'] as const) {
  test.describe(screen, () => {
    test.use(screen === 'phone' ? phone() : DESKTOP);

    for (const entry of PAGES.filter((p) => !p.screens || p.screens.includes(screen))) {
      test(entry.key, async ({ page }, testInfo) => {
        // Two loads of the page, one a theme; the Pathway Browser boots slowly.
        test.setTimeout(entry.load ? 4 * 60_000 : 2 * 60_000);
        await page.goto(entry.url, { waitUntil: 'commit' });

        const problems: string[] = [];
        const views: Record<string, Counts> = {};
        const deltaViews: Record<string, Counts> = {};
        for (const theme of ['light', 'dark'] as const) {
          const view: View = `${screen}-${theme}`;
          await load(page, entry, screen, theme);
          const measured = await measure(page, 'page');
          views[view] = measured.counts;
          const gone: string[] = [];
          problems.push(...compare(entry.key, view, measured, !!entry.countsVary, gone));
          if (gone.length)
            testInfo.annotations.push({
              type: 'accessibility-gone',
              description: `${entry.countsVary}; not found this run: ${gone.join(', ')}`,
            });
          const advice = Object.entries(measured.advice).map(([rule, n]) => `${rule} ${n}`);
          testInfo.annotations.push({
            type: 'accessibility',
            description:
              `${entry.key}, ${view}: contrast to review ${measured.contrastToReview}` +
              (advice.length ? `; best practice: ${advice.join(', ')}` : ''),
          });

          if (entry.key === 'pb-diagram') {
            // The panel is closed until a reader asks for it, and closed it has
            // nothing to check: it is opened from the top bar's Perturb button,
            // which a deployment offers when it has DeltaSignal. Measured last,
            // as opening it covers part of the page (spec 038, T013).
            const perturb = page.getByRole('button', { name: 'Perturb', exact: true });
            if ((await perturb.isVisible()) && (await perturb.isEnabled())) {
              await perturb.click();
              await expect(page.locator(DELTASIGNAL)).toBeVisible();
            }
            if ((await page.locator(DELTASIGNAL).count()) > 0) {
              const delta = await measure(page, 'deltasignal');
              deltaViews[view] = delta.counts;
              problems.push(...compare('deltasignal', view, delta));
            }
            testInfo.annotations.push({
              type: 'accessibility',
              description: `deltasignal, ${view}: ${view in deltaViews ? 'checked' : 'not open'}`,
            });
          }
        }
        save(testInfo, `${entry.key}--${screen}`, views);
        if (Object.keys(deltaViews).length) save(testInfo, `deltasignal--${screen}`, deltaViews);

        if (problems.length)
          throw new Error(
            `The accessibility check differs from e2e/accessibility/known-problems.json:\n\n${problems.join('\n\n')}`
          );
      });
    }
  });
}
