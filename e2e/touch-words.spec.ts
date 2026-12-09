import { test, expect } from './support/backend';
import type { Page } from '@playwright/test';
import { DESKTOP, PHONE, phone } from './support/phone';

// The Pathway Browser's Info tab says how to use each view (spec 034, Story 2).
// A reader who points with a finger gets touch words; a reader with a mouse
// gets the words the tab has always had, unchanged.
//
// The touch words are only what a finger can do today (FR-009). Measured on a
// touch phone: in the diagram a pinch zooms, a drag moves, a tap selects and a
// tap on empty space clears; in the illustration a drag moves, and a tap
// selects a section since T029 (phone-tap.spec.ts); in the overview a tap
// selects. A pinch and a drag zoom and
// move the illustration and the overview since T024 (phone-controls.spec.ts),
// which also gave a phone the Fit button the overview's last sentence names.
// T025 gave a phone the pathway list's drawer and T023 its menu, which the
// diagram's next two sentences name, and T028 the details' sheet, which each
// view's last sentence names.
// The sentences for the rest come with the stories that make them work.

const LOAD = 90_000;

interface View {
  readonly name: string;
  readonly url: string;
  readonly heading: string;
  readonly touch: readonly string[];
  readonly mouse: readonly string[];
}

const DIAGRAM: View = {
  name: 'a diagram',
  url: '/PathwayBrowser/R-HSA-109606?tab=info',
  heading: 'Dive into the Details: Pathway Diagram View',
  touch: [
    'Pinch to zoom, drag to move. Zoom in far enough and molecules show their structures.',
    'Tap a molecule or reaction: it is highlighted and its details open in this panel. Tap empty space to clear.',
    'Open the pathway list to find another pathway, or a reaction in this one.',
    'Analyse, compare, download are in the menu at the top right.',
    'Swipe this panel up to read more, or down to see the whole diagram.',
  ],
  mouse: [
    'Drag to move around the pathway map.',
    'Zoom in to reveal more detail — down to the molecular structure.',
    'Hover over molecules and reactions to highlight them — get close enough, and you’ll see structures come to life.',
    'Click for in-depth info on participants and processes.',
    'Use the toolbar to search, compare to variation of the pathway, and overlay experimental data.',
  ],
};

const OVERVIEW: View = {
  name: 'the overview',
  url: '/PathwayBrowser?tab=info',
  heading: 'Explore Reactome Pathways',
  touch: [
    'Pinch and drag to explore.',
    'Tap a pathway to select it.',
    'Up a level in the panel takes you back out.',
    'Open diagram in the panel for the step-by-step view.',
    'Fit resets the view.',
    'Swipe this panel up to read more, or down to see the whole map.',
  ],
  mouse: [
    'Drag & zoom to explore.',
    'Click to select a pathway.',
    'Right-click to move up a level.',
    'Double-click to see how the pathway works — a detailed, step-by-step molecular view.',
    'Press Esc to reset.',
  ],
};

const ILLUSTRATION: View = {
  name: 'an illustration',
  url: '/PathwayBrowser/R-HSA-1640170?tab=info',
  heading: 'EHLD: The Big Picture of Biology',
  touch: [
    'Pinch to zoom, drag to move.',
    'Tap a section to see what it does.',
    'Tap it again, or Open diagram in the panel, to dive into the detailed diagram.',
    'Swipe this panel up to read more, or down to see the whole illustration.',
  ],
  mouse: [
    'Drag to navigate across the biological landscape.',
    'Zoom in to focus on specific mechanisms or sub-pathways.',
    'Hover and click a section to understand its role',
    'Double-click on a section to dive deeper into the relevant detailed diagram.',
    'Use the toolbar to search, and overlay experimental data.',
  ],
};

const VIEWS: readonly View[] = [DIAGRAM, ILLUSTRATION, OVERVIEW];

/**
 * The sentences that name a phone's controls (FR-009): Fit (FR-021), the
 * pathway list's drawer (FR-022), the bar's menu (FR-019) and the details'
 * sheet (FR-024) with its Up a level and Open diagram (FR-026).
 */
const PHONE_CONTROLS =
  /^(Fit|Open the pathway list|Analyse, compare, download|Swipe this panel|Up a level|Open diagram)\b/;
const wideTouch = (view: View) => view.touch.filter((sentence) => !PHONE_CONTROLS.test(sentence));

/** What a mouse has and a finger has not. */
const MOUSE_WORDS = /right-click|double-click|hover|\besc\b/i;

/** The Info tab for `view`, once it shows that view's words. */
async function infoTab(page: Page, view: View, items: readonly string[]) {
  await page.goto(view.url);
  const tab = page.locator('cr-info-tab');
  await expect(tab.getByRole('heading', { level: 3, name: view.heading })).toBeVisible({
    timeout: LOAD,
  });
  // Polled: the illustration's words follow once the browser knows it has one.
  await expect(tab.locator('li')).toHaveText([...items], { timeout: LOAD });
  return tab;
}

// Each test boots the Pathway Browser and waits for a view to draw.
test.describe.configure({ timeout: 3 * 60 * 1000 });

test.describe('The Info tab with touch', () => {
  test.use(phone());

  for (const view of VIEWS) {
    test(`gives touch words for ${view.name}`, async ({ page }) => {
      const tab = await infoTab(page, view, view.touch);
      expect(await tab.innerText()).not.toMatch(MOUSE_WORDS);
    });
  }
});

test.describe('The Info tab with a mouse', () => {
  test.use(DESKTOP);

  for (const view of VIEWS) {
    test(`gives today's words for ${view.name}`, async ({ page }) => {
      await infoTab(page, view, view.mouse);
    });
  }
});

// The words follow the pointer, not the width (R4): a tablet or a touch laptop
// is wide, and a narrow desktop window still has a mouse.
test.describe('The Info tab follows the pointer, not the width', () => {
  test.describe('on a wide touch screen', () => {
    test.use({ ...DESKTOP, hasTouch: true });

    // The drawer and the menu are a phone's controls, so the sentences
    // naming them are a phone's too (FR-009).
    test('gives touch words', async ({ page }) => {
      await infoTab(page, DIAGRAM, wideTouch(DIAGRAM));
      await expect(page.getByRole('button', { name: 'Pathway hierarchy' })).toHaveCount(0);
    });

    // Fit is a phone's control (FR-021), so the sentence naming it is a
    // phone's too (FR-009).
    test('names Fit only where there is one', async ({ page }) => {
      await infoTab(page, OVERVIEW, wideTouch(OVERVIEW));
      await expect(page.getByRole('button', { name: 'Fit' })).toBeHidden();
    });

    // Open diagram is the phone's sheet's (FR-026); a second tap is anyone's.
    test('opens a section with a second tap alone', async ({ page }) => {
      await infoTab(page, ILLUSTRATION, [
        'Pinch to zoom, drag to move.',
        'Tap a section to see what it does.',
        'Tap it again to dive into the detailed diagram.',
      ]);
    });
  });

  test.describe('in a narrow window with a mouse', () => {
    test.use({ ...DESKTOP, viewport: PHONE });

    test("gives today's words", async ({ page }) => {
      await infoTab(page, DIAGRAM, DIAGRAM.mouse);
    });
  });
});
