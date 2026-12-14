import { type Page } from '@playwright/test';
import { test, expect } from './support/backend';
import { FEATURED, literally } from './support/featured';

// The home page after outreach's notes (24 Nov 2026), approved by the project lead.
const LOAD = 90_000;

async function home(page: Page, width = 1440, height = 900) {
  await page.setViewportSize({ width, height });
  await page.goto('/');
  await expect(page.locator('app-home-stats .stat-item').first()).toContainText(/\d/, {
    timeout: LOAD,
  });
  // The release's illustration loaded, so no test ends with it still in flight.
  await expect
    .poll(
      () =>
        page
          .locator('.home-carousel-slide--current .home-hero-picture img')
          .evaluate(
            (i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0
          ),
      { timeout: LOAD }
    )
    .toBe(true);
}

/**
 * The pathways' pictures as a 16 x 10 stub, the featured one's PNG and the
 * illustrations' drawings: the carousel's tests are about the carousel, and its
 * eight pictures recorded were 2 MB. A later route wins, so a test can still
 * refuse one picture after this.
 */
const STUB_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAKCAIAAAAy3EnLAAAAFElEQVR4nGOYf+MZSYhhVMPQ1AAAy1F6MMAAfK4AAAAASUVORK5CYII=',
  'base64'
);
const STUB_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="10"/>';
async function stubPictures(page: Page) {
  await page.route('**/ContentService/exporter/diagram/*.png*', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: STUB_PNG })
  );
  await page.route('**/ContentService/exporter/diagram/*.svg', (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: STUB_SVG })
  );
}

test('the search examples are what readers search for', async ({ page }) => {
  // TP53, Apoptosis and a Reactome id: a newcomer has no Reactome id yet.
  await home(page);
  await expect(page.locator('.home-hero-example')).toHaveText([
    'P04637',
    'BRCA1',
    'Signaling by EGFR',
    'glucose',
  ]);
});

test("the release's illustration is on white, as it was drawn", async ({ page }) => {
  // On the teal band its colours and labels read wrongly.
  await home(page);
  const picture = page.locator('.home-carousel-slide--current .home-hero-picture');
  await expect(picture).toBeVisible({ timeout: LOAD });
  await expect(picture).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  // The image inside the panel, not over its edge.
  const panel = await picture.boundingBox();
  const image = await picture.locator('img').boundingBox();
  expect(image?.x ?? 0).toBeGreaterThan((panel?.x ?? 0) + 8);
  expect((image?.y ?? 0) + (image?.height ?? 0)).toBeLessThan(
    (panel?.y ?? 0) + (panel?.height ?? 0) - 8
  );
});

test("the release's numbers are a slim band under the tools", async ({ page }) => {
  // Not links, they outweighed the tools as a block of large icons above them.
  await home(page);
  const tools = await page.locator('.home-shortcut-tile').boundingBox();
  const stats = await page.locator('.home-stats-tile').boundingBox();
  expect(stats?.y ?? 0).toBeGreaterThan((tools?.y ?? 0) + (tools?.height ?? 0));
  expect(stats?.height ?? 1000).toBeLessThan(120);
  await expect(page.locator('app-home-stats .stat-header a')).toHaveText(/What's new/);
});

test('the research spotlight opens from anywhere on its card, its date as the news gives dates', async ({
  page,
}) => {
  await home(page);
  const spotlight = page.locator('app-home-spotlight');
  const date = spotlight.locator('.home-spotlight-date');
  await expect(date).toBeVisible({ timeout: LOAD });
  await expect(spotlight).not.toContainText('[');
  const newsDate = page.locator('.news-date').first();
  expect(await date.evaluate((e) => getComputedStyle(e).fontFamily)).toBe(
    await newsDate.evaluate((e) => getComputedStyle(e).fontFamily)
  );
  // A click on the card's heading, not its "Read more", opens the article: by
  // position, as a reader clicks (the card's link lies over the heading).
  await spotlight.scrollIntoViewIfNeeded();
  const title = await spotlight.locator('.home-spotlight-title').boundingBox();
  await page.mouse.click((title?.x ?? 0) + 20, (title?.y ?? 0) + (title?.height ?? 0) / 2);
  await expect(page).toHaveURL(/\/reactome-research-spotlight\/./);
});

test('every news entry has the same form', async ({ page }) => {
  // A release had a box and other news a small dot, out of line; the newest
  // headline was larger than the rest.
  await home(page);
  const markers = page.locator('.news-marker');
  await expect(markers.first()).toBeVisible({ timeout: LOAD });
  const boxes = await markers.evaluateAll((all) =>
    all.map((m) => {
      const r = m.getBoundingClientRect();
      return {
        left: Math.round(r.left),
        width: Math.round(r.width),
        text: m.textContent.trim(),
      };
    })
  );
  expect(new Set(boxes.map((b) => b.left)).size).toBe(1);
  expect(new Set(boxes.map((b) => b.width)).size).toBe(1);
  expect(boxes.every((b) => /^V\d+$/.test(b.text) || b.text === 'News')).toBe(true);
  expect(boxes.some((b) => b.text === 'News')).toBe(true);
  const sizes = await page
    .locator('.news-headline')
    .evaluateAll((all) => all.map((h) => getComputedStyle(h).fontSize));
  expect(new Set(sizes).size).toBe(1);
});

test('on a phone, Cite Us keeps clear of the top of a page', async ({ page }) => {
  // It sat over the caption of the release's illustration.
  await stubPictures(page);
  await home(page, 390, 844);
  await expect(page.getByRole('button', { name: 'Cite Us' })).toHaveCSS('opacity', '0');
});

test("the hero has the human pathways' Voronoi layout behind it", async ({ page }) => {
  // Chosen 30 Nov 2026, as the old site had Fireworks behind its search. Since
  // 1 Dec 2026 the hero's teal and white outlines are the whole homepage's,
  // down to the top of the footer: drawn by the page, not the band.
  const band = page.locator('.home-hero-band');
  await page.goto('/');
  await expect(band).toBeVisible({ timeout: LOAD });
  const layer = await page.evaluate(() => {
    const host = document.querySelector('app-home-page') as HTMLElement;
    const before = getComputedStyle(host, '::before');
    const hero = document.querySelector('.home-hero-band') as HTMLElement;
    return {
      image: before.backgroundImage,
      bandImage: getComputedStyle(hero).backgroundImage,
      bandLayer: getComputedStyle(hero, '::before').content,
      overflow: getComputedStyle(hero).overflow,
    };
  });
  // The layout's tile, which repeats down the page without a seam.
  expect(layer.image).toContain('/assets/home/voronoi-hsa-tile.svg');
  // Faint: it is a background, not a picture. Read once it has begun to fade
  // in (0.6 s from 0): read at once, a loaded machine caught it still at 0.
  const opacity = () =>
    page.evaluate(() =>
      Number(
        getComputedStyle(document.querySelector('app-home-page') as HTMLElement, '::before').opacity
      )
    );
  await expect.poll(opacity).toBeGreaterThan(0);
  expect(await opacity()).toBeLessThanOrEqual(0.15);
  // One surface: the band draws nothing of its own, so no edge where it ends.
  expect(layer.bandImage).toBe('none');
  expect(layer.bandLayer).toBe('none');
  // The search's suggestions hang below the band: it must not clip them.
  expect(layer.overflow).toBe('visible');
  expect((await page.request.get('/assets/home/voronoi-hsa-tile.svg')).status()).toBe(200);
});

test('the teal and its outlines reach the top of the footer, the footer keeps its own', async ({
  page,
}) => {
  // 1 Dec 2026: the hero's teal and white outlines run down behind every card
  // to the top of the footer; the footer keeps the light page and its faint
  // outlines, so its words stay easy to read.
  await stubPictures(page);
  await home(page);
  const teal = await page.evaluate(() => {
    const host = document.querySelector('app-home-page') as HTMLElement;
    const box = host.getBoundingClientRect();
    const footer = document.querySelector('app-info-footer')?.getBoundingClientRect();
    return {
      colour: getComputedStyle(host).backgroundColor,
      top: box.top,
      bottom: box.bottom,
      heroTop: document.querySelector('.home-hero-band')?.getBoundingClientRect().top ?? -1,
      footerTop: footer?.top ?? -1,
      footerBackground: getComputedStyle(document.querySelector('app-info-footer') as Element)
        .backgroundColor,
    };
  });
  const lightness = (rgb: string) =>
    (rgb.match(/\d+/g) ?? []).slice(0, 3).reduce((sum, n) => sum + Number(n), 0);
  // Teal, from the hero's top down to the footer's top.
  expect(lightness(teal.colour)).toBeGreaterThan(0);
  expect(lightness(teal.colour)).toBeLessThan(300);
  expect(Math.round(teal.top)).toBe(Math.round(teal.heroTop));
  expect(Math.round(teal.bottom)).toBe(Math.round(teal.footerTop));
  // The footer draws no colour of its own: the light page shows through it.
  expect(teal.footerBackground).toBe('rgba(0, 0, 0, 0)');
});

test('the Voronoi layout runs behind the whole homepage, to the foot of the footer', async ({
  page,
}) => {
  // 1 Dec 2026: from the hero down, between the cards and under the footer, at
  // one faint strength; the cards keep their own backgrounds.
  await stubPictures(page);
  await home(page);
  const body = page.locator('body');
  await expect(body).toHaveClass(/\bhome-voronoi\b/);
  const layer = await page.evaluate(() => {
    const before = getComputedStyle(document.body, '::before');
    const box = document.body.getBoundingClientRect();
    const footer = document.querySelector('app-copyright-footer')?.getBoundingClientRect();
    const hero = document.querySelector('.home-hero-band')?.getBoundingClientRect();
    return {
      mask: before.maskImage || before.getPropertyValue('-webkit-mask-image'),
      position: before.position,
      inset: [before.top, before.bottom, before.left, before.right],
      zIndex: before.zIndex,
      opacity: Number(before.opacity),
      ink: before.backgroundColor,
      bodyPosition: getComputedStyle(document.body).position,
      top: box.top,
      bottom: box.bottom,
      width: box.width,
      footerBottom: footer?.bottom ?? Infinity,
      // Where the page's drawing starts: the hero's top, so the two are one.
      start: getComputedStyle(document.body).getPropertyValue('--home-voronoi-top').trim(),
      heroTop: (hero?.top ?? 0) - box.top,
      viewport: document.documentElement.clientWidth,
    };
  });
  expect(layer.mask).toContain('/assets/home/voronoi-hsa-tile.svg');
  // The body's whole box, under everything in the page's flow.
  expect(layer.bodyPosition).toBe('relative');
  expect(layer.position).toBe('absolute');
  expect(layer.inset).toEqual(['0px', '0px', '0px', '0px']);
  expect(layer.zIndex).toBe('-1');
  expect(layer.bottom).toBeGreaterThanOrEqual(layer.footerBottom);
  expect(layer.start).toBe(`${Math.round(layer.heroTop)}px`);
  // One faint strength all the way down, and no wider than the window.
  expect(layer.opacity).toBeGreaterThan(0);
  expect(layer.opacity).toBeLessThanOrEqual(0.12);
  expect(layer.width).toBeLessThanOrEqual(layer.viewport);
  // Dark ink on the light page, light ink on the dark one.
  const dark = await page.evaluate(() => {
    document.body.classList.add('dark');
    const ink = getComputedStyle(document.body, '::before').backgroundColor;
    document.body.classList.remove('dark');
    return ink;
  });
  const lightness = (rgb: string) =>
    (rgb.match(/\d+/g) ?? []).slice(0, 3).reduce((sum, n) => sum + Number(n), 0);
  expect(lightness(layer.ink)).toBeLessThan(300);
  expect(lightness(dark)).toBeGreaterThan(450);

  // The hero moves down (a taller navigation, say) and the page's drawing
  // follows it, measured again.
  const heroTop = () =>
    page.evaluate(() =>
      Math.round(
        (document.querySelector('.home-hero-band')?.getBoundingClientRect().top ?? 0) -
          document.body.getBoundingClientRect().top
      )
    );
  const startOf = () =>
    page.evaluate(() =>
      getComputedStyle(document.body).getPropertyValue('--home-voronoi-top').trim()
    );
  const was = await heroTop();
  await page.addStyleTag({
    content: 'app-navigation-bar { display: block; padding-bottom: 37px; }',
  });
  await expect.poll(heroTop).toBeGreaterThan(was + 30);
  await expect.poll(startOf).toBe(`${await heroTop()}px`);

  // The homepage's alone: another page has none of it. The search page, laid
  // out by app-page-layout, draws the inner pages' surface instead (7 Dec
  // 2026, page-background.spec.ts), from the top of the page, not the hero's.
  await page.locator('.home-hero-example', { hasText: 'BRCA1' }).click();
  await expect(page).toHaveURL(/\/content\/query/);
  await expect(body).not.toHaveClass(/\bhome-voronoi\b/);
  await expect(body).toHaveClass(/\bpage-voronoi\b/);
  expect(await startOf()).toBe('');
});

test('the search card is as tall as the picture beside it', async ({ page }) => {
  // 1 Dec 2026: the two stand side by side, top and bottom level, the card's
  // contents in its middle. At 1440px the picture is the taller; at 1000px the
  // card is, and the picture's panel grows to it.
  await stubPictures(page);
  await home(page);
  for (const width of [1440, 1000]) {
    await page.setViewportSize({ width, height: 900 });
    const card = await page.locator('.home-hero .tile').boundingBox();
    const picture = await page
      .locator('.home-carousel-slide--current .home-hero-picture')
      .boundingBox();
    const title = await page.locator('.home-search-title').boundingBox();
    const actions = await page.locator('.home-hero-actions').boundingBox();
    if (!card || !picture || !title || !actions) throw new Error('the hero is not laid out');
    expect(Math.abs(card.y - picture.y), `tops at ${width}px`).toBeLessThanOrEqual(1);
    expect(Math.abs(card.height - picture.height), `heights at ${width}px`).toBeLessThanOrEqual(1);
    const above = title.y - card.y;
    const below = card.y + card.height - (actions.y + actions.height);
    expect(Math.abs(above - below), `centred at ${width}px`).toBeLessThanOrEqual(24);
  }
});

/** The carousel's slide on show, by its label: "n of N: name". */
const current = (page: Page) => page.locator('.home-carousel-slide--current');

test("the carousel's first slide is the release's featured pathway", async ({ page }) => {
  await stubPictures(page);
  await home(page);
  const carousel = page.getByRole('region', { name: 'Pathway illustrations' });
  await expect(carousel).toHaveAttribute('aria-roledescription', 'carousel');
  const slide = current(page);
  await expect(slide).toHaveAttribute('aria-roledescription', 'slide');
  await expect(slide).toHaveAttribute(
    'aria-label',
    new RegExp(`^1 of \\d+: ${literally(FEATURED.name)}$`)
  );
  await expect(carousel.locator('.home-carousel-caption')).toHaveText(
    new RegExp(`^\\s*New in V\\d+:\\s+${literally(FEATURED.name)}\\s*$`)
  );
  const link = slide.locator('a.home-hero-picture');
  await expect(link).toHaveAttribute('href', /^\/PathwayBrowser\/R-HSA-\d+$/);
  // The others are out of reach: inert and hidden from a screen reader.
  const others = page.locator('.home-carousel-slide:not(.home-carousel-slide--current)');
  expect(await others.count()).toBeGreaterThan(3);
  for (const other of await others.all()) {
    await expect(other).toHaveAttribute('inert', '');
    await expect(other).toHaveAttribute('aria-hidden', 'true');
  }
  // Only the first two have pictures yet: the one on show and the next. The
  // first is the page's largest picture, so it is asked for first; the next is
  // not. (On a phone the next waits: e2e/phone-weight.spec.ts, spec 034 T010.)
  const pictures = page.locator('.home-carousel-slide img');
  await expect(pictures).toHaveCount(2);
  await expect(pictures.first()).toHaveAttribute('fetchpriority', 'high');
  await expect(pictures.first()).toHaveAttribute('loading', 'eager');
  await expect(pictures.nth(1)).toHaveAttribute('loading', 'lazy');
  // Pause first in the carousel's order, as the APG has it, then the rest.
  const order = await carousel.evaluate((region) =>
    [...region.querySelectorAll<HTMLElement>('a, button')]
      .filter((e) => !e.closest('[inert]'))
      .map((e) => e.getAttribute('aria-label') ?? e.textContent.trim())
  );
  expect(order[0]).toBe('Pause slides');
  expect(order.slice(1, 3)).toEqual(['Previous illustration', 'Next illustration']);
});

/** The number of the slide on show, from its label. */
async function shown(page: Page): Promise<number> {
  const label = (await current(page).getAttribute('aria-label')) ?? '';
  return Number(/^(\d+) of /.exec(label)?.[1] ?? NaN);
}

/** Expects slide n, of `count`, wrapping round. */
async function expectSlide(page: Page, n: number, count: number) {
  const k = ((((n - 1) % count) + count) % count) + 1;
  await expect(current(page)).toHaveAttribute('aria-label', new RegExp(`^${k} of ${count}: `));
}

/**
 * It turns on from slide n within one interval of the page's clock, hurried a
 * second at a time: what lets it go (a scroll, say) may reach the page a frame
 * after the test acts, and a single jump of seven seconds would come too soon.
 */
async function turnsFrom(page: Page, n: number) {
  let hurried = 0;
  await expect
    .poll(async () => {
      if (hurried < 8_000) {
        hurried += 1_000;
        await page.clock.runFor(1_000);
      }
      return shown(page);
    })
    .not.toBe(n);
}

/** Focus is on the link of the slide on show. */
function focusIsOnTheSlide(page: Page) {
  return page.evaluate(() => {
    const active = document.activeElement;
    return active?.tagName === 'A' && !!active.closest('.home-carousel-slide--current');
  });
}

/** Wherever focus and the pointer are, away from the carousel. */
async function leave(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

test('the carousel moves with its buttons, its dots, the arrow keys and a swipe, and Pause stops it', async ({
  page,
}) => {
  // The page's clock runs as it does, and runFor hurries it: where the slides
  // stand is read, never assumed.
  await page.clock.install();
  await stubPictures(page);
  await home(page);
  const carousel = page.getByRole('region', { name: 'Pathway illustrations' });
  const live = carousel.locator('.home-carousel-live');
  const count = await page.locator('.home-carousel-slide').count();
  expect(count).toBeGreaterThan(3);

  // By itself, every seven seconds, and not announced.
  const before = await shown(page);
  await turnsFrom(page, before);
  await expect(live).toHaveText('');

  // Paused, it stays, though nothing else holds it.
  await carousel.getByRole('button', { name: 'Pause slides' }).click();
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const paused = await shown(page);
  await page.clock.runFor(21_000);
  await expectSlide(page, paused, count);
  await expect(carousel.getByRole('button', { name: 'Play slides' })).toBeVisible();

  // The visitor's own moves, each announced.
  await carousel.getByRole('button', { name: 'Next illustration' }).click();
  await expectSlide(page, paused + 1, count);
  await expect(live).toHaveText(/^\d+ of \d+: \S/);
  await carousel.getByRole('button', { name: 'Previous illustration' }).click();
  await expectSlide(page, paused, count);
  await page.keyboard.press('ArrowRight');
  await expectSlide(page, paused + 1, count);
  await page.keyboard.press('ArrowLeft');
  await expectSlide(page, paused, count);

  // From the picture's own link, focus goes with the slide: the one it leaves
  // turns inert, and focus must not fall out to the page.
  await current(page).locator('a').focus();
  await page.keyboard.press('ArrowRight');
  await expectSlide(page, paused + 1, count);
  expect(await focusIsOnTheSlide(page)).toBe(true);
  await page.keyboard.press('ArrowLeft');
  await expectSlide(page, paused, count);
  expect(await focusIsOnTheSlide(page)).toBe(true);

  // The dots, and round from the first to the last.
  await carousel.getByRole('button', { name: /^Show 1 of / }).click();
  await expectSlide(page, 1, count);
  await expect(carousel.getByRole('button', { name: /^Show 1 of / })).toHaveAttribute(
    'aria-current',
    'true'
  );
  await expect(carousel.locator('.home-carousel-caption')).toHaveText(/^\s*New in V\d+:/);
  await page.keyboard.press('ArrowLeft');
  await expectSlide(page, count, count);
  await expect(carousel.locator('.home-carousel-caption')).toHaveText(/^\s*Explore\s+\S/);

  // A finger drawn to the left, as on a phone: the next, round to the first.
  const stage = carousel.locator('.home-carousel-stage');
  const box = await stage.boundingBox();
  if (!box) throw new Error('no stage');
  const y = box.y + box.height / 2;
  await stage.dispatchEvent('pointerdown', {
    pointerType: 'touch',
    clientX: box.x + 300,
    clientY: y,
  });
  await stage.dispatchEvent('pointerup', {
    pointerType: 'touch',
    clientX: box.x + 150,
    clientY: y,
  });
  await expectSlide(page, 1, count);

  // Moved by hand, it does not turn by itself again.
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.clock.runFor(21_000);
  await expectSlide(page, 1, count);
});

test('under reduced motion the carousel does not turn by itself, and its controls still work', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await stubPictures(page);
  await home(page);
  const carousel = page.getByRole('region', { name: 'Pathway illustrations' });
  await page.clock.runFor(30_000);
  await expect(current(page)).toHaveAttribute('aria-label', /^1 of \d+: /);
  await expect(carousel.getByRole('button', { name: 'Play slides' })).toBeVisible();

  // A finger drawn up the page scrolls it, and leaves the slide alone, though
  // it also moved sideways.
  const stage = carousel.locator('.home-carousel-stage');
  const box = await stage.boundingBox();
  if (!box) throw new Error('no stage');
  const x = box.x + box.width / 2;
  await stage.dispatchEvent('pointerdown', {
    pointerType: 'touch',
    clientX: x,
    clientY: box.y + 200,
  });
  await stage.dispatchEvent('pointerup', {
    pointerType: 'touch',
    clientX: x - 60,
    clientY: box.y + 20,
  });
  await expect(current(page)).toHaveAttribute('aria-label', /^1 of \d+: /);
  await carousel.getByRole('button', { name: 'Next illustration' }).click();
  await expect(current(page)).toHaveAttribute('aria-label', /^2 of \d+: /);
});

test('the carousel holds while the pointer is over it or focus is in it', async ({ page }) => {
  await page.clock.install();
  await stubPictures(page);
  await home(page);
  const carousel = page.getByRole('region', { name: 'Pathway illustrations' });
  const count = await page.locator('.home-carousel-slide').count();

  await carousel.locator('.home-carousel-stage').hover();
  const hovered = await shown(page);
  await page.clock.runFor(21_000);
  await expectSlide(page, hovered, count);
  await leave(page);
  await turnsFrom(page, hovered);

  // Focus, without pressing anything: a keyboard reader reading the controls.
  await carousel.getByRole('button', { name: 'Next illustration' }).focus();
  const focused = await shown(page);
  await page.clock.runFor(21_000);
  await expectSlide(page, focused, count);
  await leave(page);
  await turnsFrom(page, focused);
});

test('the carousel does not turn while it is out of view or the tab is hidden', async ({
  page,
}) => {
  // Nobody sees it turn, and each turn would fetch the next picture.
  await page.clock.install();
  await stubPictures(page);
  await home(page);
  const count = await page.locator('.home-carousel-slide').count();

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForFunction(() => window.scrollY > 1000);
  const scrolled = await shown(page);
  const pictures = await page.locator('.home-carousel-slide img').count();
  await page.clock.runFor(21_000);
  await expectSlide(page, scrolled, count);
  await expect(page.locator('.home-carousel-slide img')).toHaveCount(pictures);
  await page.evaluate(() => window.scrollTo(0, 0));
  await turnsFrom(page, scrolled);

  const hide = (hidden: boolean) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await hide(true);
  const hidden = await shown(page);
  await page.clock.runFor(21_000);
  await expectSlide(page, hidden, count);
  await hide(false);
  await turnsFrom(page, hidden);
});

test("a picture that does not load leaves its slide out, and focus stays on the carousel's picture", async ({
  page,
}) => {
  await stubPictures(page);
  // Signal Transduction's picture, the second slide's, fails when the test says.
  let refuse!: () => void;
  const refused = new Promise<void>((resolve) => (refuse = resolve));
  await page.route('**/exporter/diagram/R-HSA-162582.svg', async (route) => {
    await refused;
    await route.abort();
  });
  await home(page);
  const carousel = page.getByRole('region', { name: 'Pathway illustrations' });
  const count = await page.locator('.home-carousel-slide').count();
  await carousel.getByRole('button', { name: 'Next illustration' }).click();
  await expect(current(page)).toHaveAttribute('aria-label', /: Signal Transduction$/);
  await current(page).locator('a').focus();
  refuse();
  await expect(page.locator('.home-carousel-slide')).toHaveCount(count - 1);
  await expect(page.locator('.home-carousel-slide[aria-label$="Signal Transduction"]')).toHaveCount(
    0
  );
  await expect(current(page)).toHaveAttribute('aria-label', new RegExp(`^2 of ${count - 1}: `));
  expect(await focusIsOnTheSlide(page)).toBe(true);
});

test('a featured picture that does not load is left out like the rest', async ({ page }) => {
  await stubPictures(page);
  await page.route(`**/exporter/diagram/${FEATURED.stId}.png*`, (route) => route.abort());
  await page.goto('/');
  const carousel = page.getByRole('region', { name: 'Pathway illustrations' });
  await expect(current(page)).toHaveAttribute('aria-label', /^1 of \d+: Signal Transduction$/, {
    timeout: LOAD,
  });
  await expect(carousel.locator('.home-carousel-caption')).toHaveText(
    /^\s*Explore\s+Signal Transduction\s*$/
  );
});
