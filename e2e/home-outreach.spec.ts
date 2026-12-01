import { type Page } from '@playwright/test';
import { test, expect } from './support/backend';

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
  await home(page, 390, 844);
  await expect(page.getByRole('button', { name: 'Cite Us' })).toHaveCSS('opacity', '0');
});

test("the hero has the human pathways' Voronoi layout behind it", async ({ page }) => {
  // Chosen 30 Nov 2026, as the old site had Fireworks behind its search.
  const band = page.locator('.home-hero-band');
  await page.goto('/');
  await expect(band).toBeVisible({ timeout: LOAD });
  const layer = await band.evaluate((b) => {
    const before = getComputedStyle(b, '::before');
    return {
      image: before.backgroundImage,
      opacity: before.opacity,
      overflow: getComputedStyle(b).overflow,
    };
  });
  // The layout's tile, which repeats down the page without a seam.
  expect(layer.image).toContain('/assets/home/voronoi-hsa-tile.svg');
  // Faint: it is a background, not a picture.
  expect(Number(layer.opacity)).toBeLessThanOrEqual(0.15);
  // The search's suggestions hang below the band: it must not clip them.
  expect(layer.overflow).toBe('visible');
  expect((await page.request.get('/assets/home/voronoi-hsa-tile.svg')).status()).toBe(200);
});

test('the Voronoi layout runs behind the whole homepage, to the foot of the footer', async ({
  page,
}) => {
  // 1 Dec 2026: from the hero down, between the cards and under the footer, at
  // one faint strength; the cards keep their own backgrounds.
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

  // The homepage's alone: another page has none of it.
  await page.locator('.home-hero-example', { hasText: 'BRCA1' }).click();
  await expect(page).toHaveURL(/\/content\/query/);
  await expect(body).not.toHaveClass(/\bhome-voronoi\b/);
  expect(await page.evaluate(() => getComputedStyle(document.body, '::before').content)).toBe(
    'none'
  );
});

test('the search card is as tall as the picture beside it', async ({ page }) => {
  // 1 Dec 2026: the two stand side by side, top and bottom level, the card's
  // contents in its middle. At 1440px the picture is the taller; at 1000px the
  // card is, and the picture's panel grows to it.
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
  await home(page);
  const carousel = page.getByRole('region', { name: 'Pathway illustrations' });
  await expect(carousel).toHaveAttribute('aria-roledescription', 'carousel');
  const slide = current(page);
  await expect(slide).toHaveAttribute('aria-roledescription', 'slide');
  await expect(slide).toHaveAttribute(
    'aria-label',
    /^1 of \d+: Developmental Cell Lineages of the Endocrine Pancreas$/
  );
  await expect(carousel.locator('.home-carousel-caption')).toHaveText(
    /^\s*New in V\d+:\s+Developmental Cell Lineages of the Endocrine Pancreas\s*$/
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
  // Only the first two have pictures yet: the one on show and the next.
  await expect(page.locator('.home-carousel-slide img')).toHaveCount(2);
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

test('the carousel moves with its buttons, its dots, the arrow keys and a swipe, and Pause stops it', async ({
  page,
}) => {
  // The page's clock runs as it does, and runFor hurries it: where the slides
  // stand is read, never assumed.
  await page.clock.install();
  await home(page);
  const carousel = page.getByRole('region', { name: 'Pathway illustrations' });
  const live = carousel.locator('.home-carousel-live');
  const count = await page.locator('.home-carousel-slide').count();
  expect(count).toBeGreaterThan(3);

  // By itself, every seven seconds, and not announced.
  const before = await shown(page);
  await page.clock.runFor(7_100);
  await expect.poll(() => shown(page)).not.toBe(before);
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
  await home(page);
  const carousel = page.getByRole('region', { name: 'Pathway illustrations' });
  await page.clock.runFor(30_000);
  await expect(current(page)).toHaveAttribute('aria-label', /^1 of \d+: /);
  await expect(carousel.getByRole('button', { name: 'Play slides' })).toBeVisible();
  await carousel.getByRole('button', { name: 'Next illustration' }).click();
  await expect(current(page)).toHaveAttribute('aria-label', /^2 of \d+: /);
});
