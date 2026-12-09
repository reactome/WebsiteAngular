import { test, expect } from './support/backend';
import type { Locator, Page } from '@playwright/test';
import { DESKTOP, PHONE, PHONES, expectNoOverflow } from './support/phone';

// Spec 034, User Story 5, T024 (FR-021): on a phone the Pathway Browser's
// views have no direction pad, zoom slider or minimap, which covered a third
// of the diagram; one Fit button stays, and a pinch and a drag zoom and move
// the diagram, the illustration and the overview, not the page. The Info tab
// says so. At 1280 px the controls are as they were, and so they are at a
// phone's width with a mouse (a narrow window, or a page zoomed to 400%: WCAG
// 1.4.10), which has no pinch: the phone's controls are a finger's.
//
// The touches are the browser's own (CDP's Input.dispatchTouchEvent), so a
// pinch the page does not take is one the browser zooms the page with, as a
// phone does.

const LOAD = 90_000;
/** Cell Cycle Checkpoints: a diagram. */
const DIAGRAM = 'R-HSA-69620';
/** Cell Cycle: an illustration. */
const ILLUSTRATION = 'R-HSA-1640170';

/** Where a view is looking: its zoom and its pan, in its own terms. */
interface Look {
  readonly zoom: number;
  readonly x: number;
  readonly y: number;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

interface View {
  readonly name: string;
  readonly url: string;
  /** The view's component, whose box is the view on the screen. */
  readonly host: string;
  /** Drawn and settled. */
  ready(page: Page): Promise<void>;
  look(page: Page): Promise<Look>;
  /** The Info tab's touch words on a phone. */
  readonly words: readonly string[];
}

type Cy = {
  nodes(): { length: number };
  zoom(): number;
  pan(): Point;
};
type Probe = {
  ng: {
    getComponent(element: Element | null): {
      foamTree(): {
        get(option: 'dataObject'): { groups?: unknown[] } | undefined;
        get(option: 'viewport'): { x: number; y: number; scale: number };
      };
    } | null;
  };
};

const VIEWS: readonly View[] = [
  {
    name: 'a diagram',
    url: `/PathwayBrowser/${DIAGRAM}?tab=info`,
    host: 'cr-diagram',
    async ready(page) {
      await page.waitForFunction(
        () => {
          const c = document.querySelector('cr-diagram #cytoscape') as
            (HTMLElement & { _cyreg?: { cy?: { nodes(): { length: number } } } }) | null;
          return (c?._cyreg?.cy?.nodes().length ?? 0) > 0;
        },
        null,
        { timeout: LOAD }
      );
    },
    look: (page) =>
      page.evaluate(() => {
        const c = document.querySelector('cr-diagram #cytoscape') as
          (HTMLElement & { _cyreg?: { cy?: Cy } }) | null;
        const cy = c?._cyreg?.cy;
        if (!cy) throw new Error('no diagram');
        return { zoom: cy.zoom(), ...cy.pan() };
      }),
    words: [
      'Pinch to zoom, drag to move. Zoom in far enough and molecules show their structures.',
      'Tap a molecule or reaction: it is highlighted and its details open in this panel. Tap empty space to clear.',
      // The drawer's and the menu's, which a phone has (T025).
      'Open the pathway list to find another pathway, or a reaction in this one.',
      'Analyse, compare, download are in the menu at the top right.',
      // The sheet's, which a phone has (T028).
      'Swipe this panel up to read more, or down to see the whole diagram.',
    ],
  },
  {
    name: 'an illustration',
    url: `/PathwayBrowser/${ILLUSTRATION}?tab=info`,
    host: 'cr-ehld',
    async ready(page) {
      await expect(page.locator('cr-ehld #ehld svg .svg-pan-zoom_viewport')).toBeAttached({
        timeout: LOAD,
      });
    },
    look: (page) =>
      page.locator('cr-ehld #ehld svg .svg-pan-zoom_viewport').evaluate((element) => {
        const matrix = (element as SVGGraphicsElement).getCTM();
        if (!matrix) throw new Error('the illustration has no transform');
        return { zoom: matrix.a, x: matrix.e, y: matrix.f };
      }),
    words: [
      'Pinch to zoom, drag to move.',
      'Tap a section to see what it does.',
      'Tap it again, or Open diagram in the panel, to dive into the detailed diagram.',
      'Swipe this panel up to read more, or down to see the whole illustration.',
    ],
  },
  {
    name: 'the overview',
    url: '/PathwayBrowser?tab=info',
    host: 'cr-reacfoam',
    async ready(page) {
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const host = document.querySelector('cr-reacfoam');
              const probe = (window as unknown as Partial<Probe>).ng;
              if (!host || !probe) return 0;
              return probe.getComponent(host)?.foamTree().get('dataObject')?.groups?.length ?? 0;
            }),
          { timeout: LOAD }
        )
        .toBeGreaterThan(0);
    },
    look: (page) =>
      page.evaluate(() => {
        const host = document.querySelector('cr-reacfoam');
        const view = (window as unknown as Probe).ng.getComponent(host)?.foamTree().get('viewport');
        if (!view) throw new Error('no overview');
        return { zoom: view.scale, x: view.x, y: view.y };
      }),
    words: [
      'Pinch and drag to explore.',
      'Tap a pathway to select it.',
      'Up a level in the panel takes you back out.',
      'Open diagram in the panel for the step-by-step view.',
      'Fit resets the view.',
      'Swipe this panel up to read more, or down to see the whole map.',
    ],
  },
];

/** The box of a part on the screen; it fails the test if it has none. */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${locator.toString()} has no box`);
  return box;
}

/** Where the view is looking, once it has stopped moving (a fit animates). */
async function settledLook(page: Page, view: View): Promise<Look> {
  let last = await view.look(page);
  await expect
    .poll(
      async () => {
        await page.waitForTimeout(500);
        const now = await view.look(page);
        const still = sameLook(now, last);
        last = now;
        return still;
      },
      { message: `${view.name} settles`, timeout: 20_000 }
    )
    .toBe(true);
  return last;
}

/** Two looks the same, to rounding. */
function sameLook(a: Look, b: Look): boolean {
  return Math.abs(a.zoom / b.zoom - 1) < 0.01 && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1;
}

/** The page's own zoom: 1 unless the browser zoomed the page. */
function pageScale(page: Page): Promise<number> {
  return page.evaluate(() => window.visualViewport?.scale ?? 1);
}

/** Two fingers put down `from` px apart about `at`, spread to `to` px apart, lifted. */
async function pinch(page: Page, at: Point, from: number, to: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const fingers = (apart: number) => [
    { x: at.x - apart / 2, y: at.y, id: 0 },
    { x: at.x + apart / 2, y: at.y, id: 1 },
  ];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(from) });
  for (let step = 1; step <= 10; step++) {
    const apart = from + ((to - from) * step) / 10;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(apart) });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** One finger put down at `at`, moved by `by`, lifted. */
async function drag(page: Page, at: Point, by: Point): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const finger = (share: number) => [{ x: at.x + by.x * share, y: at.y + by.y * share, id: 0 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: finger(0) });
  for (let step = 1; step <= 10; step++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: finger(step / 10),
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** Whether the browser says the reader points with a finger: the emulation, checked. */
function pointsWithAFinger(page: Page): Promise<boolean> {
  return page.evaluate(() => matchMedia('(pointer: coarse)').matches);
}

/** The parts a phone has no room for, in `host`. */
function desktopControls(host: Locator) {
  return {
    slider: host.locator('mat-slider'),
    pad: host.locator('#nav-wheel'),
    minimap: host.locator('.thumbnail'),
  };
}

// Each test boots the Pathway Browser and waits for a view to draw.
test.describe.configure({ timeout: 3 * 60 * 1000 });

for (const { name: screen, use } of PHONES) {
  test.describe(screen, () => {
    test.use(use);

    for (const view of VIEWS) {
      test(`${view.name}: Fit alone, and a pinch and a drag zoom and move it, not the page`, async ({
        page,
      }) => {
        await page.goto(view.url);
        await view.ready(page);
        expect(await pointsWithAFinger(page), 'a finger, as the browser has it').toBe(true);
        const host = page.locator(view.host);

        // No pad, slider or minimap: hidden, where the view has them.
        for (const [part, locator] of Object.entries(desktopControls(host))) {
          await expect(locator, `the ${part}`).toBeHidden();
        }
        // One Fit button, a touch target, in the view above the details.
        const fit = host.getByRole('button', { name: 'Fit' });
        await expect(fit).toBeVisible();
        const button = await boxOf(fit);
        const area = await boxOf(host);
        expect(button.height, 'a touch target').toBeGreaterThanOrEqual(44);
        expect(button.width, 'a touch target').toBeGreaterThanOrEqual(44);
        expect(button.x, 'in the view').toBeGreaterThanOrEqual(area.x);
        expect(button.x + button.width, 'in the view').toBeLessThanOrEqual(area.x + area.width);
        expect(button.y, 'in the view').toBeGreaterThanOrEqual(area.y);
        expect(button.y + button.height, 'above the details').toBeLessThanOrEqual(
          area.y + area.height
        );

        const fitted = await settledLook(page, view);
        const centre = { x: area.x + area.width / 2, y: area.y + area.height / 2 };

        // A pinch zooms the view, and the page stays at its own size.
        await pinch(page, centre, 40, 160);
        await expect
          .poll(async () => (await view.look(page)).zoom / fitted.zoom, {
            message: `a pinch zooms ${view.name}`,
          })
          .toBeGreaterThan(1.3);
        expect(await pageScale(page), 'the page not zoomed').toBe(1);
        const pinched = await settledLook(page, view);

        // A drag moves it, at the zoom the pinch left.
        await drag(
          page,
          { x: area.x + area.width * 0.3, y: area.y + area.height * 0.3 },
          {
            x: 80,
            y: 60,
          }
        );
        const dragged = await settledLook(page, view);
        expect(
          Math.hypot(dragged.x - pinched.x, dragged.y - pinched.y),
          `a drag moves ${view.name}`
        ).toBeGreaterThan(20);
        expect(await pageScale(page), 'the page not zoomed').toBe(1);

        // Fit puts it back as it opened.
        await fit.tap();
        await expect
          .poll(async () => sameLook(await view.look(page), fitted), {
            message: 'Fit resets the view',
            timeout: 10_000,
          })
          .toBe(true);

        // The Info tab says what a finger does here.
        await expect(page.locator('cr-info-tab li')).toHaveText([...view.words]);
        await expectNoOverflow(page);
      });
    }
  });
}

test.describe('a desktop', () => {
  test.use(DESKTOP);

  test('each view keeps its pad, slider and minimap, and has no phone Fit button', async ({
    page,
  }) => {
    for (const view of VIEWS) {
      await page.goto(view.url);
      await view.ready(page);
      const host = page.locator(view.host);
      const { slider, pad, minimap } = desktopControls(host);
      if (view.host !== 'cr-reacfoam') {
        await expect(slider, `${view.name}'s slider`).toBeVisible();
        await expect(pad, `${view.name}'s pad`).toBeVisible();
      }
      if (view.host === 'cr-diagram') await expect(minimap, 'the minimap').toBeVisible();
      await expect(host.getByRole('button', { name: 'Fit' })).toBeHidden();
    }
  });
});

// A desktop reader in a narrow window, or zoomed to 400% (WCAG 1.4.10): a phone's
// width, but a mouse, and so the desktop's controls (spec 034, FR-021).
test.describe('a 390 px window with a mouse', () => {
  test.use({ ...DESKTOP, viewport: PHONE });

  test('each view keeps its pad, slider, minimap and edge legend, and has no Fit button', async ({
    page,
  }) => {
    for (const view of VIEWS) {
      await page.goto(view.url);
      await view.ready(page);
      expect(await pointsWithAFinger(page), 'a mouse, as the browser has it').toBe(false);
      const host = page.locator(view.host);
      const { slider, pad, minimap } = desktopControls(host);
      if (view.host !== 'cr-reacfoam') {
        await expect(slider, `${view.name}'s slider`).toBeVisible();
        await expect(pad, `${view.name}'s pad`).toBeVisible();
        await expect(host.locator('#legend-handle'), `${view.name}'s edge legend`).toBeVisible();
      }
      if (view.host === 'cr-diagram') await expect(minimap, 'the minimap').toBeVisible();
      await expect(host.getByRole('button', { name: 'Fit' })).toBeHidden();
      // Nor a sentence naming Fit (FR-009). A guard: the sentence is among the
      // touch words, which a mouse does not get either way.
      await expect(page.locator('cr-info-tab')).not.toContainText('Fit resets the view');
    }
  });
});
