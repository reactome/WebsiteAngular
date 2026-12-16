import { renderServiceAvailable } from './fixtures/serves';
import { type Page, type Download } from '@playwright/test';
import { test, expect } from './support/backend';
import { copyOf } from './support/release-files';
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';

// Downloads, checked by what is *in* the file rather than that a file arrived.
//
// Every bug in this area this month passed a "did something download" check and
// would have failed this one: a .jpeg containing PNG bytes (cytoscape-layers
// overrides cy.jpg and ends with output(..., 'image/png')), a .pdf of an
// illustration that was a blank 674 bytes, and an illustration PNG that held the
// top-left ninth of the picture scaled up.
//
// GIF and PPTX come from the render service, which is a separate process. Where
// it is not running -- CI, a fresh checkout -- those are skipped with a reason
// rather than failed: they say nothing about the build.

const DIAGRAM = 'R-HSA-109606'; // Intrinsic Pathway for Apoptosis: a cytoscape diagram
const ILLUSTRATION = 'R-HSA-109581'; // Apoptosis: an EHLD

/**
 * A heavy illustration, which is the one that catches the bug this file missed.
 *
 * Apoptosis' illustration is 502 SVG elements and arrives quickly. Signal
 * Transduction's is 2,490 and is one of the 96 illustrations out of 218 that the
 * render service drew as a 140x140 picture of the zoom control instead of the
 * pathway: the readiness probe accepted any `svg` inside `cr-ehld`, the control
 * is in the DOM from the first frame, and a heavy illustration is still loading
 * when the light one has arrived. Every existing test here used the light one
 * and stayed green throughout.
 */
const HEAVY_ILLUSTRATION = 'R-HSA-162582'; // Signal Transduction: a large EHLD

/** A PNG's own idea of its size, from the IHDR chunk. */
function pngSize(bytes: Buffer) {
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** What each format's bytes have to start with, and a floor for "not empty". */
const SIGNATURES: Record<string, { magic: (bytes: Buffer) => boolean; floor: number }> = {
  SVG: {
    magic: (bytes) => bytes.subarray(0, 400).toString('utf8').includes('<svg'),
    floor: 2000,
  },
  PNG: {
    magic: (bytes) =>
      bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    floor: 5000,
  },
  JPEG: {
    magic: (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
    floor: 5000,
  },
  GIF: { magic: (bytes) => bytes.subarray(0, 6).toString('latin1') === 'GIF89a', floor: 5000 },
  PPTX: {
    // A zip whose payload is a presentation, not merely a zip.
    magic: (bytes) =>
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      bytes.toString('latin1').includes('ppt/presentation.xml'),
    // A slide of shapes is small: the package boilerplate is around 4.9KB and
    // each shape adds tens of bytes, so a reaction's figure is 5.6KB. The 10KB
    // this used to be was right when the package carried a picture of the
    // diagram, and rejected a perfectly good reaction. `shapesIn` below is what
    // now says whether there is a diagram in there.
    floor: 4000,
  },
};

/**
 * How many shapes a slide holds, and how large the slide is.
 *
 * A PowerPoint download is worth having because a person can take the diagram
 * apart on the slide, and a byte count cannot tell you whether they can. This
 * reads the slide itself.
 */
function slideOf(bytes: Buffer) {
  const parts = unzipSync(new Uint8Array(bytes));
  const slide = strFromU8(parts['ppt/slides/slide1.xml']);
  const size = /<p:sldSz cx="(\d+)" cy="(\d+)"\/>/.exec(strFromU8(parts['ppt/presentation.xml']));
  return {
    shapes: (slide.match(/<p:sp>/g) ?? []).length,
    groups: (slide.match(/<p:grpSp>/g) ?? []).length,
    pictures: (slide.match(/<p:pic>/g) ?? []).length,
    width: Number(size?.[1] ?? 0),
  };
}

async function openDownloadTab(page: Page, pathway: string) {
  await page.goto(`/PathwayBrowser/${pathway}`);
  // `#ehld` specifically: `cr-ehld svg` also matches the component's 70x70 zoom
  // control, which is there from the first frame, so waiting on it returns
  // before the illustration exists.
  await page.waitForSelector('#cytoscape canvas, cr-ehld #ehld svg', { timeout: 90_000 });
  await page
    .locator('[role="tab"]')
    .filter({ hasText: /Download/i })
    .first()
    .click();
  await expect(page.locator('cr-download-tab')).toBeVisible();
  // The diagram keeps drawing after its first canvas; exporting mid-draw is a
  // different picture.
  await page.waitForTimeout(2500);
}

async function grab(page: Page, format: string): Promise<Buffer> {
  // By the label's own text, exactly. The button renders its material icon as a
  // ligature inside the same anchor, so the button's text content is "imageSVG"
  // and an anchored match against the whole button matches nothing at all.
  const button = page.locator('.container.diagram').getByText(format, { exact: true });
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 240_000 }),
    button.first().click(),
  ]);
  return readFileSync(await (download as Download).path());
}

function assertLooksLike(format: string, bytes: Buffer) {
  const signature = SIGNATURES[format];
  expect(bytes.length, `${format} size`).toBeGreaterThan(signature.floor);
  expect(
    signature.magic(bytes),
    `${format} content is really ${format}, not something renamed`
  ).toBe(true);
}

test.describe('Diagram downloads', () => {
  test.describe.configure({ timeout: 5 * 60 * 1000 });

  for (const format of ['SVG', 'PNG', 'JPEG']) {
    test(`a diagram's ${format} contains ${format}`, async ({ page }) => {
      await openDownloadTab(page, DIAGRAM);
      assertLooksLike(format, await grab(page, format));
    });
  }

  for (const format of ['SVG', 'PNG', 'JPEG']) {
    test(`an illustration's ${format} contains ${format}`, async ({ page }) => {
      await openDownloadTab(page, ILLUSTRATION);
      assertLooksLike(format, await grab(page, format));
    });
  }

  test('a heavy illustration downloads the illustration, not the zoom control', async ({
    page,
  }) => {
    await openDownloadTab(page, HEAVY_ILLUSTRATION);
    const bytes = await grab(page, 'PNG');
    assertLooksLike('PNG', bytes);

    // The failure had a shape: the control is 70x70 CSS pixels, so it came out
    // at 140x140 and 8,091 bytes -- comfortably over the 5,000-byte floor this
    // file already applied, which is why a size check alone never caught it.
    // An illustration is 1600x1000 before scaling.
    const { width, height } = pngSize(bytes);
    expect(
      Math.min(width, height),
      `the PNG is ${width}x${height}, which is the zoom control rather than the illustration`
    ).toBeGreaterThan(500);
  });

  test("an illustration's pictures are saved through a short link", async ({ page }) => {
    // Drawn at three times its size on screen, an illustration's PNG or JPEG
    // is megabytes. Written into the link as a data: URL, it was more than the
    // 2 MB Chrome will follow, and the download failed as "Site wasn't
    // available" while the SVG saved. Playwright's downloads take any link, so
    // the file arriving proves nothing here: what the page clicks is the test.
    await page.addInitScript(() => {
      const links: string[] = [];
      (window as unknown as { savedLinks: string[] }).savedLinks = links;
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
        if (this.download) links.push(this.href);
        click.call(this);
      };
    });
    await openDownloadTab(page, HEAVY_ILLUSTRATION);
    for (const format of ['PNG', 'JPEG']) assertLooksLike(format, await grab(page, format));

    const links = await page.evaluate(
      () => (window as unknown as { savedLinks: string[] }).savedLinks
    );
    expect(
      links.map((link) => `${link.slice(0, 5)} ${link.length < 200 ? 'short' : link.length}`)
    ).toEqual(['blob: short', 'blob: short']);
  });

  test('a figure made in the page says it is being made until it is saved', async ({ page }) => {
    // A large illustration takes seconds to draw, and its buttons said nothing
    // in that time. The encoding is held back a little so the state is there to
    // see however fast the machine.
    await page.addInitScript(() => {
      const toBlob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (
        this: HTMLCanvasElement,
        ...args: Parameters<HTMLCanvasElement['toBlob']>
      ) {
        setTimeout(() => toBlob.apply(this, args), 1500);
      };
    });
    await openDownloadTab(page, HEAVY_ILLUSTRATION);
    const button = page.locator('.container.diagram cr-download-button').filter({
      has: page.getByText('PNG', { exact: true }),
    });

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 240_000 }),
      (async () => {
        await button.locator('a').click();
        await expect(button.locator('a')).toHaveClass(/button--busy/);
        await expect(button.locator('mat-progress-spinner')).toBeVisible();
        await expect(button.getByRole('status')).toHaveText('Preparing…');
      })(),
    ]);
    assertLooksLike('PNG', readFileSync(await download.path()));

    await expect(button.locator('a')).not.toHaveClass(/button--busy/);
    // By class: an empty live region leaves the accessibility tree, so a role
    // lookup finds nothing once it has nothing to say.
    await expect(button.locator('.button__state')).toHaveText('');
    await expect(page.locator('.download-failure')).toHaveCount(0);
  });

  test("a diagram's figure says it is being made until it is saved", async ({ page }) => {
    // The diagram is drawn by cytoscape rather than from an illustration, and
    // its drawer picks the request up before it has drawn anything: the
    // spinner has to last until the file, not until the pickup.
    await page.addInitScript(() => {
      const toBlob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (
        this: HTMLCanvasElement,
        ...args: Parameters<HTMLCanvasElement['toBlob']>
      ) {
        setTimeout(() => toBlob.apply(this, args), 1500);
      };
    });
    await openDownloadTab(page, DIAGRAM);
    const button = page.locator('.container.diagram cr-download-button').filter({
      has: page.getByText('PNG', { exact: true }),
    });

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 240_000 }),
      (async () => {
        await button.locator('a').click();
        await expect(button.locator('a')).toHaveClass(/button--busy/);
        await expect(button.getByRole('status')).toHaveText('Preparing…');
      })(),
    ]);
    assertLooksLike('PNG', readFileSync(await download.path()));
    await expect(button.locator('a')).not.toHaveClass(/button--busy/);
  });

  test('a figure asked for before the diagram has loaded says so at once', async ({ page }) => {
    // Handed to a drawer with nothing drawn yet, the click failed with "no
    // diagram on screen" a second before the diagram appeared. The diagram's
    // file is held back here so the click lands while it is still loading.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**/diagram/${DIAGRAM}.json`, async (route) => {
      await held;
      await route.fallback();
    });
    await page.goto(`/PathwayBrowser/${DIAGRAM}`);
    await page
      .locator('[role="tab"]')
      .filter({ hasText: /Download/i })
      .first()
      .click();
    const png = page.locator('.container.diagram').getByText('PNG', { exact: true }).first();
    await png.click();

    const reason = page.locator('.download-failure');
    await expect(reason).toHaveText('The figure is still loading; try again once it is on screen.');
    await expect(page.locator('.button--busy'), 'and nothing is left working').toHaveCount(0);

    release();
    await page.waitForSelector('#cytoscape canvas', { timeout: 90_000 });
    await page.waitForTimeout(2500);
    const [download] = await Promise.all([page.waitForEvent('download'), png.click()]);
    assertLooksLike('PNG', readFileSync(await download.path()));
    await expect(reason).toHaveCount(0);
  });

  test('moving to another pathway mid-export saves the first one, and blames nothing', async ({
    page,
  }) => {
    // The view being drawn from is replaced while its figure is encoding. The
    // new view used to take the same request up, find nothing drawn, and report
    // "no illustration on screen" while the old one went on to save a file
    // named after the new pathway.
    await page.addInitScript(() => {
      const toBlob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (
        this: HTMLCanvasElement,
        ...args: Parameters<HTMLCanvasElement['toBlob']>
      ) {
        setTimeout(() => toBlob.apply(this, args), 4000);
      };
    });
    await openDownloadTab(page, HEAVY_ILLUSTRATION);
    const saved = page.waitForEvent('download', { timeout: 240_000 });
    await page.locator('.container.diagram').getByText('PNG', { exact: true }).first().click();
    await expect(page.locator('.button--busy')).toHaveCount(1);

    await page.getByRole('button', { name: 'Cell Cycle', exact: true }).first().click();
    await expect(page).toHaveURL(/R-HSA-1640170/);

    const download = await saved;
    expect(download.suggestedFilename()).toBe(`${HEAVY_ILLUSTRATION}.png`);
    assertLooksLike('PNG', readFileSync(await download.path()));
    await expect(page.locator('.button--busy')).toHaveCount(0);
    await expect(page.locator('.download-failure')).toHaveCount(0);
  });

  test('a figure that cannot be made says so, rather than doing nothing', async ({ page }) => {
    // Circadian clock built six of its shapes out of <foreignObject>, which is
    // how a design tool exports a conic gradient. Chromium taints a canvas the
    // moment one is drawn onto it and refuses toDataURL, so such an
    // illustration cannot be turned into a picture in any browser.
    //
    // That part is not fixable here. What was fixable: the click produced no
    // file, no message and no sign it had registered, because every client-side
    // exporter reported failure with console.error and nothing else.
    //
    // Release 98's copy was redrawn without them, so the test puts one back.
    await page.route(/\/ehld\/R-HSA-9909396\.svg$/, (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        headers: { 'access-control-allow-origin': '*' },
        body: readFileSync(copyOf(route.request().url()), 'utf8').replace(
          '</svg>',
          '<foreignObject width="10" height="10"><div xmlns="http://www.w3.org/1999/xhtml"></div></foreignObject></svg>'
        ),
      })
    );
    await openDownloadTab(page, 'R-HSA-9909396');
    await page.locator('.container.diagram').getByText('PNG', { exact: true }).first().click();

    const reason = page.locator('.download-failure');
    await expect(reason, 'the reader is told why no file arrived').toBeVisible({ timeout: 30_000 });
    await expect(reason).toContainText('foreignObject');
  });

  test('leaving out sub-pathway highlighting changes the figure', async ({ page }) => {
    await openDownloadTab(page, DIAGRAM);
    const withTints = await grab(page, 'SVG');

    await page.locator('cr-download-tab mat-checkbox input').first().click({ force: true });
    await page.waitForTimeout(500);
    const without = await grab(page, 'SVG');

    // The tints and their labels are a large part of the markup; without them the
    // file is meaningfully smaller. Equal sizes mean the checkbox did nothing.
    expect(without.length, 'SVG without sub-pathway tints').toBeLessThan(withTints.length);
  });
});

test.describe('Server-rendered figures', () => {
  test.describe.configure({ timeout: 6 * 60 * 1000 });

  for (const format of ['GIF', 'PPTX']) {
    test(`a diagram's ${format} contains ${format}`, async ({ page, request }) => {
      const renderServiceUp = await renderServiceAvailable(request);
      test.skip(
        !renderServiceUp,
        'the render service is not running; GIF and PPTX come from it, so this says nothing about the build'
      );

      await openDownloadTab(page, DIAGRAM);
      const bytes = await grab(page, format);
      assertLooksLike(format, bytes);

      if (format === 'PPTX') {
        // The point of the format. Curators reported the diagram arriving as
        // "a single item", which is what one picture on a slide is, so a slide
        // with a picture on it is the failure this guards.
        const slide = slideOf(bytes);
        expect(slide.shapes, 'a shape per glyph, not a picture of all of them').toBeGreaterThan(
          100
        );
        expect(slide.pictures, 'no picture of the diagram').toBe(0);
        // And an entity or a reaction is one object to drag, not a border, a
        // centre and a line for every segment to select one by one (#299).
        expect(slide.groups, 'entities and reactions grouped').toBeGreaterThan(10);
      }
    });
  }

  for (const ext of ['jpeg', 'jpg']) {
    test(`a server-rendered .${ext} contains JPEG, not PNG under another name`, async ({
      request,
    }) => {
      const renderServiceUp = await renderServiceAvailable(request);
      test.skip(!renderServiceUp, 'the render service is not running');

      // The specific trap this guards, already once shipped from the in-page
      // exporter: cytoscape-layers replaces png/jpg/jpeg on any instance with a
      // custom layer -- every diagram here -- and its jpg() ends with
      // `output(o, this.toCanvas(o), 'image/png')`. The response is the right
      // size, the right status and the wrong format, so only the bytes say so.
      const response = await request.get(`/RenderService/render/${DIAGRAM}.${ext}`);
      expect(response.status(), `.${ext} is served`).toBe(200);
      expect(response.headers()['content-type']).toContain('image/jpeg');

      const bytes = Buffer.from(await response.body());
      assertLooksLike('JPEG', bytes);
      // Said twice deliberately: the magic-byte check above is what would have
      // caught it, and naming PNG here is what a reader of a failure needs.
      expect(
        bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
        `.${ext} contains PNG bytes`
      ).toBe(false);
    });
  }

  test('a heavy illustration renders as the illustration', async ({ request }) => {
    const renderServiceUp = await renderServiceAvailable(request);
    test.skip(!renderServiceUp, 'the render service is not running');

    // Not only the download tab: a content detail page takes its picture from
    // this service too, so 96 of 218 illustrated pathways showed a 140x140
    // zoom control where the pathway should be. Asked here rather than through
    // the page because the service caches by URL, and a wrong render was kept
    // and served for as long as the cache lived.
    const response = await request.get(`/RenderService/render/${HEAVY_ILLUSTRATION}.png`);
    expect(response.ok(), 'the render service answers for a heavy illustration').toBe(true);

    const bytes = Buffer.from(await response.body());
    const { width, height } = pngSize(bytes);
    expect(
      Math.min(width, height),
      `rendered ${width}x${height}, which is the zoom control rather than the illustration`
    ).toBeGreaterThan(500);
  });
});

// The reaction page's own downloads.
//
// They used to sit above the summation, nowhere near the figure they produce,
// and a reaction had no figure formats at all -- the bar only offered them for
// pathways. They now live in the reaction diagram section, the way the current
// site lists them, and the figure formats come from the render service asked for
// the reaction's own layout rather than from the old server-side exporters.
const REACTION = 'R-HSA-6805479'; // TP53RK phosphorylates TP53

/** Same reason as in detail-contents: production 404s this endpoint. */
async function servesReactionDiagram(request: import('@playwright/test').APIRequestContext) {
  const response = await request
    .get(`/ContentService/exporter/reaction/${REACTION}/diagram`)
    .catch(() => null);
  return !!response?.ok();
}

async function openReaction(page: Page) {
  await page.goto(`/content/detail/${REACTION}`);
  await page.waitForSelector('cr-reaction-diagram canvas', { timeout: 90_000 });
  await page.waitForTimeout(2000);
}

async function grabFrom(page: Page, format: string): Promise<Buffer> {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 240_000 }),
    page.locator('.figure-tools').first().getByText(format, { exact: true }).click(),
  ]);
  return readFileSync(await (download as Download).path());
}

/**
 * A pathway's GO-CAM model (spec 039): offered on the Download tab only for a
 * pathway under an approved top-level pathway (Metabolism, for now), and only
 * when the release has its file, which a HEAD request asks. Release 98, which
 * the recordings and beta hold, has no single models, so each test answers that
 * HEAD itself.
 */
test.describe('GO-CAM models', () => {
  test.describe.configure({ timeout: 3 * 60 * 1000 });

  const GLYCOLYSIS = 'R-HSA-70171'; // under Metabolism
  const MODEL = `/download/current/gocam/${GLYCOLYSIS}.ttl`;

  const pathwayFormat = (page: Page, name: string) =>
    page.locator('.container.pathway').getByText(name, { exact: true });

  test('an approved pathway offers its model, without holding up the other formats', async ({
    page,
  }) => {
    // The answer is held until the other formats are on screen: they must not
    // wait for it.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let asked = '';
    await page.route(`**${MODEL}`, async (route) => {
      asked = route.request().method();
      await held;
      await route.fulfill({ status: 200, contentType: 'text/turtle', body: '' });
    });

    await openDownloadTab(page, GLYCOLYSIS);
    await expect(pathwayFormat(page, 'SBML')).toBeVisible();
    await expect(pathwayFormat(page, 'GO-CAM')).toHaveCount(0);
    release();

    const gocam = page.locator('.container.pathway a', { hasText: /^\s*GO-CAM\s*$/ });
    await expect(gocam).toBeVisible();
    expect(asked, 'whether the model exists is asked with a HEAD').toBe('HEAD');
    expect(new URL((await gocam.getAttribute('href')) ?? '', page.url()).pathname).toBe(MODEL);
  });

  test('a pathway outside every approved branch never offers one, nor asks', async ({ page }) => {
    const asked: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/gocam/')) asked.push(request.url());
    });
    await openDownloadTab(page, ILLUSTRATION); // Apoptosis: its own top-level pathway
    await expect(pathwayFormat(page, 'SBML')).toBeVisible();
    await expect(pathwayFormat(page, 'GO-CAM')).toHaveCount(0);
    expect(asked).toEqual([]);
  });

  test('an approved pathway whose model the release does not have offers none', async ({
    page,
  }) => {
    // What the download site answers for a file it does not hold.
    let answered = false;
    await page.route(`**${MODEL}`, async (route) => {
      await route.fulfill({ status: 403, body: '' });
      answered = true;
    });
    await openDownloadTab(page, GLYCOLYSIS);
    await expect(pathwayFormat(page, 'SBML')).toBeVisible();
    await expect.poll(() => answered, { message: 'the model was asked for' }).toBe(true);
    // Time for the answer to reach the tab, which a check that retries until
    // the option is absent would not give: absent is how it starts.
    await page.waitForTimeout(1500);
    await expect(pathwayFormat(page, 'GO-CAM')).toHaveCount(0);
  });
});

test.describe('Reaction page downloads', () => {
  test.describe.configure({ timeout: 6 * 60 * 1000 });

  test('the download links sit in the reaction diagram section, above the figure', async ({
    page,
    request,
  }) => {
    test.skip(
      !(await servesReactionDiagram(request)),
      'this backend does not serve a reaction its own diagram'
    );
    await openReaction(page);

    const tools = page.locator('.reaction-figure .figure-tools');
    await expect(tools, 'the toolbar belongs to the reaction diagram section').toBeVisible();

    // Exactly one: the page projects a copy for reactions and a copy for
    // everything else, and only one of them may ever render.
    await expect(page.locator('.figure-tools')).toHaveCount(1);

    // Defaults that fail the comparison rather than assertions that throw: a
    // missing box means the thing is not laid out, which is a real failure and
    // should read as one.
    const bar = (await tools.boundingBox()) ?? { y: Infinity };
    const figure = (await page.locator('cr-reaction-diagram').boundingBox()) ?? { y: -Infinity };
    expect(bar.y, 'the links are above the figure').toBeLessThan(figure.y);

    // The set the current site offers for a reaction, nothing dropped -- except
    // BioPAX Level 2, which is superseded: one BioPAX link, Level 3.
    for (const label of ['SBML', 'BioPAX', 'PDF', 'SVG', 'PPTX', 'SBGN']) {
      await expect(tools.getByText(label, { exact: true })).toBeVisible();
    }
    // PNG still opens a menu, and its material icon renders as a ligature inside
    // the button, so the text reads "PNGarrow_drop_down" -- an exact match against
    // that finds nothing.
    await expect(tools.getByRole('button', { name: /^PNG/ })).toBeVisible();

    // And the one link is Level 3, from the content service's own export
    // (the library service, on the graph), by stable id: never the legacy
    // RESTful service (spec 015 T054).
    const biopax = (await tools.getByText('BioPAX', { exact: true }).getAttribute('href')) ?? '';
    expect(biopax, 'BioPAX from the content service, by stable id').toMatch(
      /\/ContentService\/exporter\/event\/R-[A-Z]{3}-\d+\.biopax$/
    );
    expect(biopax).not.toContain('ReactomeRESTfulAPI');
  });

  test('a figure format asks the render service for the reaction layout', async ({
    page,
    request,
  }) => {
    test.skip(
      !(await servesReactionDiagram(request)),
      'this backend does not serve a reaction its own diagram'
    );
    await openReaction(page);
    const tools = page.locator('.figure-tools').first();

    for (const format of ['svg', 'pptx']) {
      const href = await tools
        .getByText(format.toUpperCase(), { exact: true })
        .getAttribute('href');
      expect(href, `${format} comes from the render service`).toContain(
        `/RenderService/render/${REACTION}.${format}`
      );
      expect(href, `${format} asks for the reaction's own layout`).toContain('layout=reaction');
    }
  });

  for (const format of ['SBML', 'SBGN', 'PDF']) {
    test(`a reaction's ${format} downloads`, async ({ page, request }) => {
      test.skip(
        !(await servesReactionDiagram(request)),
        'this backend does not serve a reaction its own diagram'
      );
      await openReaction(page);
      const bytes = await grabFrom(page, format);
      expect(bytes.length, `${format} size`).toBeGreaterThan(1000);
      // All three are documents rather than pictures: XML for the two exchange
      // formats, PDF for the report.
      const head = bytes.subarray(0, 8).toString('latin1');
      expect(
        format === 'PDF' ? head.startsWith('%PDF') : head.includes('<'),
        `${format} content`
      ).toBe(true);
    });
  }

  for (const format of ['SVG', 'PPTX']) {
    test(`a reaction's ${format} is the reaction's own figure`, async ({ page, request }) => {
      const renderServiceUp = await renderServiceAvailable(request);
      test.skip(
        !renderServiceUp,
        'the render service is not running; a reaction figure comes from it, so this says nothing about the build'
      );

      await openReaction(page);
      const bytes = await grabFrom(page, format);
      assertLooksLike(format, bytes);

      if (format === 'SVG') {
        // The reaction's layout is around a thousand points across; the pathway
        // diagram it lives in is four thousand. This is the difference between
        // the figure the page shows and the whole diagram behind it.
        const width = Number(/\bwidth="([\d.]+)"/.exec(bytes.toString('utf8'))?.[1] ?? 0);
        expect(width, 'the figure is the reaction, not its containing diagram').toBeLessThan(2500);
      }

      if (format === 'PPTX') {
        // The same claim, made the way a slide can be asked it: a handful of
        // shapes on a slide a few inches across, rather than the hundreds on
        // the 56in slide a whole pathway needs.
        const slide = slideOf(bytes);
        expect(slide.shapes, 'the reaction is drawn as shapes').toBeGreaterThan(2);
        expect(slide.pictures, 'no picture of the reaction').toBe(0);
        expect(
          slide.width / 914400,
          'the slide is the reaction, not its containing diagram'
        ).toBeLessThan(30);
      }
    });
  }

  // The three PNG entries have to be three different pictures. A menu that
  // offers Low, Medium and High and returns the same bytes for each is worse
  // than one that offers a single PNG.
  test('the PNG tiers are three different sizes', async ({ page, request }) => {
    const renderServiceUp = await renderServiceAvailable(request);
    test.skip(!renderServiceUp, 'the render service is not running; the tiers come from it');

    await openReaction(page);
    const tools = page.locator('.figure-tools').first();

    const widths: number[] = [];
    for (const tier of ['Low', 'Medium', 'High']) {
      await tools.getByRole('button', { name: /^PNG/ }).click();
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 240_000 }),
        page.getByRole('menuitem', { name: tier }).click(),
      ]);
      const bytes = readFileSync(await (download as Download).path());
      assertLooksLike('PNG', bytes);
      // The width is in the IHDR chunk, at a fixed offset in every PNG.
      widths.push(bytes.readUInt32BE(16));
    }

    expect(new Set(widths).size, `three distinct widths, got ${widths.join(', ')}`).toBe(3);
    expect(widths[0], 'Low is the smallest').toBeLessThan(widths[1]);
    expect(widths[1], 'High is the largest').toBeLessThan(widths[2]);
  });
});

test.describe('Logo downloads', () => {
  // The site answers 200 with its own HTML for a file that does not exist, so a
  // status check passes a missing logo. Two of these were saved as `.png.png`
  // and served the not-found page for months; the bytes are what tell.
  const PNG = [0x89, 0x50, 0x4e, 0x47];

  test('every option saves a real file of the named format', async ({ page, request, baseURL }) => {
    await page.goto('/about/logo');
    const triggers = page.getByRole('button', { name: /PNG/ });
    await expect(triggers.first()).toBeVisible({ timeout: 45_000 });
    expect(await triggers.count()).toBe(4);

    const links: { href: string; download: string | null; label?: string }[] = [];
    for (let i = 0; i < 4; i++) {
      await triggers.nth(i).click();
      const items = page.getByRole('menuitem');
      await expect(items).toHaveCount(3);
      links.push(
        ...(await items.evaluateAll((els) =>
          els.map((e) => ({
            href: e.getAttribute('href') ?? '',
            download: e.getAttribute('download'),
            label: e.textContent,
          }))
        ))
      );
      await page.keyboard.press('Escape');
    }
    links.push(
      ...(await page.locator('.logo-options a.inline-link').evaluateAll((els) =>
        els.map((e) => ({
          href: e.getAttribute('href') ?? '',
          download: e.getAttribute('download'),
        }))
      ))
    );
    expect(links).toHaveLength(16);

    for (const { href, download, label } of links) {
      expect(download, `${href} opens as a page instead of saving`).toBeTruthy();
      const body = await (await request.get(new URL(href, `${baseURL}/`).href)).body();
      if (href.endsWith('.png')) {
        expect([...body.subarray(0, 4)], `${href} is not a PNG`).toEqual(PNG);
        // The size the menu states is the size in the file's header.
        const size = `${body.readUInt32BE(16)} × ${body.readUInt32BE(20)} px`;
        expect(label, `${href} is labelled with the wrong size`).toContain(size);
      } else {
        expect(body.toString('utf8', 0, 400), `${href} is not an SVG`).toContain('<svg');
      }
    }

    // And a click really saves it, rather than navigating.
    await triggers.first().click();
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('menuitem', { name: 'Large' }).click(),
    ]);
    expect(file.suggestedFilename()).toBe('Reactome_Imagotype_Positive_100mm.png');
  });
});

/** A made-up analysis token, answered by `holdAnalysisForUniprot`. */
const TOKEN = 'MADE-UP-RENDER-TOKEN';

/**
 * Answer a made-up analysis holding one resource besides TOTAL, so the page
 * loads it for TOTAL and then again for UNIPROT, as the browser shows it.
 * Every load for UNIPROT is held back: the result three seconds, and what a
 * view reads for its own colouring (a diagram's found entities and pathways,
 * the overview's tree) six, so a page ready on the result alone is caught as
 * well as one ready before it. Each load says whether the page was already
 * ready when it arrived, as `host()` names the figure's host at that moment:
 * on a held page, the figure a move made (`data-render-nav`), not the last.
 */
async function holdAnalysisForUniprot(page: Page, host: () => string = () => 'cr-render') {
  const loads: { url: string; resource: string; host: string; readyBefore: boolean }[] = [];
  const arrive = async (url: URL) => {
    const resource = url.searchParams.get('resource') ?? 'TOTAL';
    const result = url.pathname.endsWith(`/token/${TOKEN}`);
    // Whose load this is, as asked rather than as answered.
    const figure = host();
    if (resource === 'UNIPROT')
      await new Promise((resolve) => setTimeout(resolve, result ? 3_000 : 6_000));
    const ready = await page
      .locator(`${figure}[data-render-ready="true"]`)
      .count()
      .catch(() => 0);
    loads.push({ url: url.pathname, resource, host: figure, readyBefore: ready > 0 });
  };
  const result = {
    summary: {
      token: TOKEN,
      type: 'OVERREPRESENTATION',
      sampleName: 'made up',
      text: true,
      projection: false,
      interactors: false,
      includeDisease: true,
    },
    expression: { columnNames: [] },
    identifiersNotFound: 0,
    pathwaysFound: 0,
    pathways: [],
    resourceSummary: [
      { resource: 'TOTAL', pathways: 1, filtered: 1 },
      { resource: 'UNIPROT', pathways: 1, filtered: 1 },
    ],
    speciesSummary: [],
  };
  await page.route(`**/AnalysisService/token/${TOKEN}**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/notFound')) return route.fulfill({ json: [] });
    await arrive(url);
    if (url.pathname.endsWith(`/token/${TOKEN}`)) return route.fulfill({ json: result });
    if (url.pathname.endsWith('/filter/pathways')) return route.fulfill({ json: [] });
    if (url.pathname.includes('/found/all/')) {
      return route.fulfill({
        json: {
          pathway: url.pathname.split('/').at(-1),
          foundEntities: 0,
          foundInteractors: 0,
          expNames: [],
          resources: [url.searchParams.get('resource') ?? 'TOTAL'],
          entities: [],
          interactors: [],
        },
      });
    }
    return route.fulfill({ status: 404, json: { code: 404 } });
  });
  // The overview's tree is fetched with the token, which the content service
  // cannot read: it is answered with the recorded tree without one.
  await page.route('**/ContentService/data/eventsHierarchy/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('token') !== TOKEN) return route.fallback();
    await arrive(url);
    for (const name of ['token', 'resource', 'interactors']) url.searchParams.delete(name);
    return route.fallback({ url: url.toString() });
  });
  return loads;
}

/**
 * Moves a held page to the render address `to`, as the render service moves
 * one (spec 018): the figure it makes carries `nav` on its host.
 */
async function moveHeld(page: Page, to: string, nav: string) {
  const moved = await page.evaluate(
    async ([address, id]) =>
      await (
        window as unknown as {
          __renderNavigate: (to: string, nav: string) => Promise<boolean>;
        }
      ).__renderNavigate(address, id),
    [to, nav] as const
  );
  expect(moved, `the page moved to ${to}`).toBe(true);
}

test.describe('The render page, without the render service', () => {
  // The slide's grouping (#299) was checked only inside the PPTX download
  // test, which needs the render service and so never runs in CI. What makes
  // the groups is the render page, which CI does serve: its shapes are read
  // here directly.
  test('names a group for every entity and reaction it draws', async ({ page }) => {
    await page.goto(`/PathwayBrowser/render/${DIAGRAM}`);
    await expect(page.locator('cr-render[data-render-ready="true"]')).toHaveCount(1, {
      timeout: 120_000,
    });
    const shapes = await page.evaluate(() => {
      const api = (window as unknown as Record<string, { shapes: () => unknown }>)[
        '__renderExport'
      ];
      return api.shapes() as { shapes: { group?: string; groupName?: string }[] } | null;
    });
    expect(shapes, 'the render page drew shapes').not.toBeNull();
    const grouped = (shapes?.shapes ?? []).filter((shape) => shape.group);
    const groups = new Set(grouped.map((shape) => shape.group));
    expect(groups.size, 'entities and reactions grouped').toBeGreaterThan(10);
    // A group that holds more than one node -- an entity with its
    // modification badge -- or the name check below holds trivially.
    const nodesIn = (group: string) =>
      grouped.filter(
        (shape) => shape.group === group && (shape as { kind?: string }).kind === 'node'
      ).length;
    expect([...groups].some((group) => group?.startsWith('entity-') && nodesIn(group) > 1)).toBe(
      true
    );
    // Each group is one thing, so it has one name; not every shape carries
    // it (the slide takes the first that does), but none may carry another.
    for (const group of groups) {
      const names = new Set(
        grouped
          .filter((shape) => shape.group === group && shape.groupName)
          .map((shape) => shape.groupName)
      );
      expect([...names], `group ${group} has one name`).toHaveLength(1);
    }
  });

  // The page drew a figure and said it was ready before its analysis
  // colouring arrived -- and, for a result holding one resource besides TOTAL,
  // before the second load that colours it for that resource. The render
  // service then cached the uncoloured figure under the token. The analysis
  // here is made up and answered in the test, and finds nothing, so these say
  // when the page is ready and what it says it carries, not what colour it is;
  // the figures are recorded ones. The illustration colours itself as its
  // result arrives, so its own wait is not one these can tell apart.
  // Each view waits for the load its own colouring comes from: a page ready on
  // the result alone was ready before the diagram even asked for its entities.
  for (const [view, path, own] of [
    ['a diagram', `/PathwayBrowser/render/${DIAGRAM}`, '/found/all/'],
    ['an illustration', `/PathwayBrowser/render/${ILLUSTRATION}`, `/token/${TOKEN}`],
    ['the genome-wide view', '/PathwayBrowser/render?species=9606', '/eventsHierarchy/'],
  ] as const) {
    test(`is not ready until ${view} has its analysis, for the result’s resource`, async ({
      page,
    }) => {
      const loads = await holdAnalysisForUniprot(page);
      const at = `${path}${path.includes('?') ? '&' : '?'}analysis=${TOKEN}`;
      await page.goto(at);
      await expect(page.locator('cr-render[data-render-ready="true"]')).toHaveCount(1, {
        timeout: 120_000,
      });
      const state = await page.evaluate(
        () => (window as unknown as { __renderState: { analysis: unknown } }).__renderState
      );
      expect(state.analysis, 'coloured for the one resource besides TOTAL').toEqual({
        token: TOKEN,
        resource: 'UNIPROT',
      });
      // Waited for rather than read: a page ready too early would be read
      // before the held-back loads even arrived.
      await expect
        .poll(
          () =>
            loads.filter((load) => load.resource === 'UNIPROT' && load.url.includes(own)).length,
          { message: `the page read ${own} for UNIPROT`, timeout: 20_000 }
        )
        .toBeGreaterThan(0);
      expect(
        loads.filter((load) => load.readyBefore),
        'no colouring arrived after the page said it was ready'
      ).toEqual([]);
    });
  }

  // FoamTree lays out an empty list as readily as the species' pathways, so
  // the genome-wide view said it was ready on an empty tree whenever the
  // pathways arrived after the page's first look: the render service then
  // drew a background with nothing on it (spec 018 T012). Held back here, so
  // the empty tree is all there is for seconds.
  test('is not ready until the genome-wide view has its pathways', async ({ page }) => {
    let readyBefore: boolean | undefined;
    await page.route('**/ContentService/data/eventsHierarchy/**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 4_000));
      readyBefore =
        (await page
          .locator('cr-render[data-render-ready="true"]')
          .count()
          .catch(() => 0)) > 0;
      return route.fallback();
    });
    await page.goto('/PathwayBrowser/render?species=9606');
    await expect(page.locator('cr-render[data-render-ready="true"]')).toHaveCount(1, {
      timeout: 120_000,
    });
    expect(readyBefore, 'the pathways were asked for, and not after the page was ready').toBe(
      false
    );
    const state = await page.evaluate(
      () => (window as unknown as { __renderState: { groups: number } }).__renderState
    );
    expect(state.groups, 'the tree drawn is the pathways, not an empty one').toBeGreaterThan(0);
  });

  // The render service fits a link card's longest side before drawing it, from
  // the size the page says it draws at (spec 038 T020): a size other than the
  // picture's would fit the card to the wrong size.
  for (const [what, id] of [
    ['a diagram', DIAGRAM],
    ['an illustration', ILLUSTRATION],
  ] as const) {
    test(`says the size it draws ${what} at`, async ({ page }) => {
      await page.goto(`/PathwayBrowser/render/${id}`);
      await expect(page.locator('cr-render[data-render-ready="true"]')).toHaveCount(1, {
        timeout: 120_000,
      });
      const { said, drawn } = await page.evaluate(async () => {
        const api = (
          window as unknown as {
            __renderExport: {
              size: () => { width: number; height: number } | null;
              png: (scale: number) => Promise<string>;
            };
          }
        ).__renderExport;
        const image = new Image();
        image.src = await api.png(0.5);
        await image.decode();
        return { said: api.size(), drawn: [image.naturalWidth, image.naturalHeight] };
      });
      expect(said, 'the page says a size').not.toBeNull();
      const [width = 0, height = 0] = drawn;
      expect(Math.abs(width - (said?.width ?? 0) * 0.5), `width ${width}`).toBeLessThanOrEqual(1);
      expect(Math.abs(height - (said?.height ?? 0) * 0.5), `height ${height}`).toBeLessThanOrEqual(
        1
      );
    });
  }

  // A highlight was marked only when the figure was taken, before the diagram
  // had redrawn its lines selected: each highlighted line ended where an
  // unselected one ends, and on a held page, quicker to draw, sometimes
  // further on (spec 018 T012). The figure the page says is ready is the one
  // it settles on.
  test('takes a highlighted diagram as it settles', async ({ page }) => {
    // Activation of BH3-only proteins: a sub-pathway, so several lines.
    await page.goto(`/PathwayBrowser/render/${DIAGRAM}?highlight=R-HSA-114452`);
    await expect(page.locator('cr-render[data-render-ready="true"]')).toHaveCount(1, {
      timeout: 120_000,
    });
    const svg = () =>
      page.evaluate(async () => {
        const api = (window as unknown as { __renderExport: { svg: () => Promise<string> } })
          .__renderExport;
        return await api.svg();
      });
    const first = await svg();
    await page.waitForTimeout(1_000);
    expect(first === (await svg()), 'the first figure taken is the settled one').toBe(true);
  });

  // FoamTree measures each word of a label once a page and keeps its width.
  // A word whose letters' subset of the font had not arrived yet ("IKKε",
  // "β-amyloid") was measured in a fallback font, so its label wrapped one way
  // on a fresh page and another on a held page that had loaded the subset for
  // an earlier figure (spec 018 T012). Every word is measured in its font.
  test('measures every word of the genome-wide view in the font it draws it in', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const unloaded: string[] = [];
      (window as unknown as { __unloaded: string[] }).__unloaded = unloaded;
      const measure = CanvasRenderingContext2D.prototype.measureText;
      CanvasRenderingContext2D.prototype.measureText = function (text: string) {
        if (this.font.includes('Roboto') && !document.fonts.check(this.font, text))
          unloaded.push(text);
        return measure.call(this, text);
      };
    });
    // Slow, as a render service's first figure finds them: here they can
    // otherwise arrive before the tree does, and the test would pass without
    // the wait it is for.
    await page.route('https://fonts.gstatic.com/**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      return route.fallback();
    });
    await page.goto('/PathwayBrowser/render?species=9606');
    await expect(page.locator('cr-render[data-render-ready="true"]')).toHaveCount(1, {
      timeout: 120_000,
    });
    const unloaded = await page.evaluate(
      () => (window as unknown as { __unloaded: string[] }).__unloaded
    );
    expect(unloaded, 'words measured before their font had loaded').toEqual([]);
  });

  // A token whose result cannot be read -- one a release has removed -- is
  // dropped by the analysis service, and the page then drew the figure with no
  // colouring at all and said it was ready.
  test('fails, rather than draw uncoloured, when the analysis cannot be read', async ({ page }) => {
    await page.route(`**/AnalysisService/token/${TOKEN}**`, (route) =>
      route.fulfill({ status: 410, json: { code: 410, reason: 'Gone' } })
    );
    await page.goto(`/PathwayBrowser/render/${DIAGRAM}?analysis=${TOKEN}`);
    const render = page.locator('cr-render');
    // Gone, not merely unread: a release removed it, which a retry will not mend.
    await expect(render).toHaveAttribute('data-render-error', /analysis result is gone/, {
      timeout: 120_000,
    });
    await expect(render).not.toHaveAttribute('data-render-error', new RegExp(TOKEN));
    await expect(render).not.toHaveAttribute('data-render-ready', 'true');
  });

  // A result the service holds but cannot answer for is not one a release
  // removed: a retry may mend it, so the caller is not told it is gone.
  test('says an analysis it could not read is unread, not gone', async ({ page }) => {
    await page.route(`**/AnalysisService/token/${TOKEN}**`, (route) =>
      route.fulfill({ status: 500, json: { code: 500, reason: 'Internal Server Error' } })
    );
    await page.goto(`/PathwayBrowser/render/${DIAGRAM}?analysis=${TOKEN}`);
    const render = page.locator('cr-render');
    await expect(render).toHaveAttribute('data-render-error', /analysis result could not be read/, {
      timeout: 120_000,
    });
    await expect(render).not.toHaveAttribute('data-render-error', new RegExp(TOKEN));
    await expect(render).not.toHaveAttribute('data-render-ready', 'true');
  });

  // On a held page (spec 018) the next figure is a new render component in the
  // same app, whose analysis service can already hold a settled result: the
  // last figure's. A wait that trusted that would be ready before the new
  // view had coloured itself, and the render service would cache the figure
  // under the token (pdf-export spec 002, T017).
  for (const [view, from, to, own] of [
    [
      'a diagram, after an illustration with no analysis',
      `/PathwayBrowser/render/${ILLUSTRATION}`,
      `/PathwayBrowser/render/${DIAGRAM}?analysis=${TOKEN}`,
      '/found/all/',
    ],
    [
      'the genome-wide view, after a diagram with the same analysis',
      `/PathwayBrowser/render/${DIAGRAM}?analysis=${TOKEN}`,
      `/PathwayBrowser/render?species=9606&analysis=${TOKEN}`,
      '/eventsHierarchy/',
    ],
  ] as const) {
    test(`on a held page, is not ready until ${view} has its analysis`, async ({ page }) => {
      // Two figures, each with loads held back for seconds.
      test.slow();
      let figure = 'cr-render';
      const loads = await holdAnalysisForUniprot(page, () => figure);
      await page.goto(from);
      await expect(page.locator('cr-render[data-render-ready="true"]')).toHaveCount(1, {
        timeout: 120_000,
      });
      figure = 'cr-render[data-render-nav="next"]';
      await moveHeld(page, to, 'next');
      await expect(page.locator(`${figure}[data-render-ready="true"]`)).toHaveCount(1, {
        timeout: 120_000,
      });
      const state = await page.evaluate(
        () =>
          (window as unknown as { __renderState: { nav?: string; analysis: unknown } })
            .__renderState
      );
      expect(state.nav).toBe('next');
      expect(state.analysis, 'coloured for the one resource besides TOTAL').toEqual({
        token: TOKEN,
        resource: 'UNIPROT',
      });
      await expect
        .poll(
          () =>
            loads.filter(
              (load) =>
                load.host === figure && load.resource === 'UNIPROT' && load.url.includes(own)
            ).length,
          { message: `the moved page read ${own} for UNIPROT`, timeout: 20_000 }
        )
        .toBeGreaterThan(0);
      expect(
        loads.filter((load) => load.readyBefore),
        'no colouring arrived after its figure said it was ready'
      ).toEqual([]);
    });
  }

  // A held page's analysis service has settled before, so a dead token must
  // still end the next figure in its error, not in a figure without colour.
  test('on a held page, fails rather than draw uncoloured when the analysis cannot be read', async ({
    page,
  }) => {
    await page.route(`**/AnalysisService/token/${TOKEN}**`, (route) =>
      route.fulfill({ status: 410, json: { code: 410, reason: 'Gone' } })
    );
    await page.goto(`/PathwayBrowser/render/${ILLUSTRATION}`);
    await expect(page.locator('cr-render[data-render-ready="true"]')).toHaveCount(1, {
      timeout: 120_000,
    });
    await moveHeld(page, `/PathwayBrowser/render/${DIAGRAM}?analysis=${TOKEN}`, 'next');
    const render = page.locator('cr-render[data-render-nav="next"]');
    await expect(render).toHaveAttribute('data-render-error', /analysis result is gone/, {
      timeout: 120_000,
    });
    await expect(render).not.toHaveAttribute('data-render-ready', 'true');
  });

  // The reaction's own layout is never coloured, so the figure it draws
  // carries no analysis, whatever the address asked for.
  test('says the reaction view carries no analysis', async ({ page, request }) => {
    test.skip(
      !(await servesReactionDiagram(request)),
      'this backend does not serve a reaction its own diagram'
    );
    await holdAnalysisForUniprot(page);
    await page.goto(`/PathwayBrowser/render/${REACTION}?layout=reaction&analysis=${TOKEN}`);
    await expect(page.locator('cr-render[data-render-ready="true"]')).toHaveCount(1, {
      timeout: 120_000,
    });
    const state = await page.evaluate(
      () =>
        (window as unknown as { __renderState: { view: string; analysis: unknown } }).__renderState
    );
    expect(state.view).toBe('reaction');
    expect(state.analysis).toBeNull();
  });

  // ContentService's reaction image is drawn from here in every format Java
  // drew it in (spec 006 research D24): a .jpeg was a PNG with a transparent
  // background, and a .gif failed for want of a frame.
  test('draws the reaction view as JPEG, and as a frame for a GIF', async ({ page, request }) => {
    test.skip(
      !(await servesReactionDiagram(request)),
      'this backend does not serve a reaction its own diagram'
    );
    await page.goto(`/PathwayBrowser/render/${REACTION}?layout=reaction`);
    await expect(page.locator('cr-render[data-render-ready="true"]')).toHaveCount(1, {
      timeout: 120_000,
    });
    const drawn = await page.evaluate(async () => {
      const api = (
        window as unknown as {
          __renderExport: {
            jpeg: (scale: number) => Promise<string> | string;
            png: (scale: number) => Promise<string> | string;
            frameCanvas: (scale: number) => Promise<HTMLCanvasElement>;
          };
        }
      ).__renderExport;
      const size = async (url: string) => {
        const image = new Image();
        image.src = url;
        await image.decode();
        return [image.naturalWidth, image.naturalHeight];
      };
      const jpeg = await api.jpeg(1);
      const png = await api.png(1);
      const frame = await api.frameCanvas(1);
      return {
        jpeg: jpeg.slice(0, 'data:image/jpeg'.length),
        jpegSize: await size(jpeg),
        pngSize: await size(png),
        frameSize: [frame.width, frame.height],
      };
    });
    expect(drawn.jpeg).toBe('data:image/jpeg');
    expect(drawn.pngSize[0]).toBeGreaterThan(100);
    // One picture in each: the same size whichever way it is asked for.
    expect(drawn.jpegSize).toEqual(drawn.pngSize);
    expect(drawn.frameSize).toEqual(drawn.pngSize);
  });
});
