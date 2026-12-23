/**
 * Rendering one pathway through the site's own render page.
 *
 * Shared by the CLI and the service so there is exactly one implementation of
 * "wait for the page, ask it for the artefact" -- the whole point of this work
 * is not having two renderers, and that argument applies to its callers too.
 */
import type { ConsoleMessage, Page, Route } from '@playwright/test';
import { gifFromPage, DEFAULT_DELAY, MAX_SIZE } from './gif.ts';
import { isDownload, localAnswer } from './local-files.ts';
import type { Outside } from './outside.ts';
import { UNLICENSED, answerLicensed, isLicensedFoamTree } from './foamtree.ts';
import { LOGGED } from './pages.ts';
import { pptx } from './pptx.ts';
import type { RenderFailure } from '../../projects/contract/render.ts';

/** Formats the render page can produce. */
export const FORMATS = ['svg', 'png', 'jpeg', 'pdf', 'gif', 'pptx'] as const;

export type Format = (typeof FORMATS)[number];

/** Whether a format is one of FORMATS. */
export function isFormat(format: string): format is Format {
  return (FORMATS as readonly string[]).includes(format);
}

/**
 * Longest side of the raster PowerPoint falls back to when it cannot draw SVG.
 *
 * Its own constant, deliberately not the GIF's: that one is 0 now, meaning "the
 * diagram's own size", and `MAX_SIZE / longest` with a zero would have asked for
 * a PNG at scale 0. The zip would still have cleared the size floor, because the
 * SVG in it is the real picture -- a blank fallback nobody looks at until the one
 * viewer that needs it opens the file.
 */
const FALLBACK_MAX_SIZE = 2000;

/**
 * Anything smaller than this is not a real render, for a figure whose page does
 * not say it drew anything (see the Reacfoam notes in the README): the
 * genome-wide view handed over a 63-character blob URL as its SVG, and an SVG
 * of zero width exported before FoamTree had laid the tree out. Both came with
 * the overview's groups in hand, which are its data and are there before it is
 * drawn, so a count of them settles nothing and the overview keeps this floor.
 */
const MIN_BYTES: Record<Format, number> = {
  svg: 2000,
  png: 5000,
  jpeg: 5000,
  pdf: 5000,
  gif: 5000,
  pptx: 10_000,
};

/**
 * The floor for a PowerPoint built out of shapes.
 *
 * The 10KB above is right for a package carrying a picture, because the picture
 * of any real diagram is far larger than that. A slide of shapes is not: the
 * package boilerplate is around 4.9KB compressed and each shape adds tens of
 * bytes, so a reaction framed down to a dozen glyphs came to 7.2KB and was
 * rejected as "too small to be a real render". What makes that package real is
 * that it has shapes in it, which is already established before it is built --
 * this is left only as a guard against a truncated zip.
 */
const MIN_SHAPE_BYTES = 4000;

/**
 * The floor for a figure whose page says it drew something: only a guard
 * against a file cut off on its way out of the page.
 *
 * A reaction of two boxes and an arrow at a low quality is a real picture of
 * a few KB, and the floor above turned it away as "too small to be a real
 * render" -- a 500 for the picture asked for. What makes a figure real is what
 * was drawn, which the page has already established before anything is
 * exported: it is not ready until its elements are on a painted canvas, or the
 * illustration's nodes are in the document. The size says nothing more about it,
 * and never did for a blank raster: a blank white PNG of 1600x1000 is 8.5KB,
 * over the old floor. The page's readiness is the guard; these floors only
 * catch a file cut short.
 */
const CUT_OFF_BYTES: Record<Format, number> = {
  svg: 200,
  png: 100,
  jpeg: 100,
  pdf: 1000,
  gif: 100,
  // A PowerPoint carrying a picture keeps its 10KB: the package alone is
  // about 4.9KB, so less means a missing or empty picture. A slide of shapes
  // has its own floor (MIN_SHAPE_BYTES, by `shapes`).
  pptx: 10_000,
};

/**
 * Whether the page reports drawing a picture: a diagram's or a reaction's
 * elements, an illustration's nodes. Not the overview's groups, which are its
 * data rather than anything drawn (MIN_BYTES).
 */
function drewSomething(report: RenderReport): boolean {
  const count =
    report.view === 'diagram' || report.view === 'reaction'
      ? report.elements
      : report.view === 'ehld'
        ? report.nodes
        : undefined;
  return typeof count === 'number' && count > 0;
}

/**
 * The fewest bytes a figure in `format` can be and be real, by what its page
 * reported drawing and what its export added.
 */
export function sizeFloor(format: Format, report: RenderReport): number {
  if (report.shapes) return MIN_SHAPE_BYTES;
  return drewSomething(report) ? CUT_OFF_BYTES[format] : MIN_BYTES[format];
}

/**
 * The URL of the render page for a pathway. Omit the pathway for the
 * genome-wide view.
 */
/**
 * A render address as the app routes it: its path from the site's root, and
 * its query. Read from the address as a URL rather than cut by the length the
 * base was given at: a URL normalises its base (a default port dropped,
 * escapes), and such a cut moved a held page nowhere (review of 20 Nov). A base
 * with a path of its own (the site under a prefix) has it taken off.
 */
export function inAppAddress(address: string, base: string): string {
  const { pathname, search } = new URL(address);
  const root = new URL(base).pathname.replace(/\/$/, '');
  return (pathname.startsWith(root) ? pathname.slice(root.length) : pathname) + search;
}

function renderUrl({
  base,
  pathway,
  token,
  subpathways = true,
  dark = false,
  select = '',
  layout = '',
  highlight = '',
  species = '',
}: {
  base: string;
  pathway: string;
  token: string;
  subpathways?: boolean;
  dark?: boolean;
  select?: string;
  layout?: string;
  highlight?: string;
  species?: string;
}) {
  const url = new URL(
    `${base.replace(/\/$/, '')}/PathwayBrowser/render${pathway ? '/' + pathway : ''}`
  );
  if (token) url.searchParams.set('analysis', token);
  // Set only when turning them off, so the ordinary URL stays the short one.
  if (!subpathways) url.searchParams.set('subpathways', 'false');
  // Likewise: light is the default for a figure, so only dark is spelled out.
  if (dark) url.searchParams.set('dark', 'true');
  // Frames the figure on one event -- what a reaction page wants, rather than
  // the whole diagram the reaction happens to live in.
  if (select) url.searchParams.set('select', select);
  // Marks events on the whole diagram, framing nothing -- how Java's exporter
  // draws a subpathway or a reaction on the diagram that holds it.
  if (highlight) url.searchParams.set('highlight', highlight);
  // layout=reaction draws the reaction's own layout, which is the figure the
  // reaction page shows -- so its downloads are that picture rather than the
  // pathway diagram the reaction sits in.
  if (layout) url.searchParams.set('layout', layout);
  // Whose overview the genome-wide view draws, by taxId; the site's default
  // species when unset.
  if (species) url.searchParams.set('species', species);
  return url.toString();
}

/** What a render is asked for: the site, the pathway, and how to draw it. */
export interface RenderOptions {
  base: string;
  pathway?: string;
  format?: string;
  token?: string;
  scale?: number;
  subpathways?: boolean;
  dark?: boolean;
  select?: string;
  layout?: string;
  highlight?: string;
  species?: string;
  delay?: number;
  maxSize?: number;
  timeout?: number;
  /**
   * A folder laid out as the download site, answering the page's requests to it
   * (local-files.ts). Unset, the page fetches from the site as a browser does.
   */
  files?: string;
  /**
   * The page's requests to other hosts, answered by the service (outside.ts,
   * spec 018 T018). Unset, they go to their hosts as a browser's do.
   */
  outside?: Outside;
  /**
   * The server's licensed FoamTree build, answering the page's ask for it
   * (foamtree.ts); an overview drawn with the public build is then refused.
   * Unset, the ask goes to the site, whose 404 means the public build.
   */
  foamtree?: string;
  /**
   * On a page that already holds the render page (pages.ts): the id it is
   * moved to the figure with, inside the app, instead of loading it again.
   */
  nav?: string;
}

/** What the export adds to the page's report: the shapes, the picture, the frames. */
interface Detail {
  shapes?: number;
  picture?: string;
  size?: string;
  frames?: number;
  distinct?: number;
  truncated?: number;
}

/**
 * What a render reports drawing, for the line a run logs: the page's
 * RenderState -- whichever view drew it, so any of its counts may be absent --
 * with what the export added.
 */
export type RenderReport = Detail & {
  view?: string | undefined;
  elements?: number | undefined;
  nodes?: number | undefined;
  groups?: number | undefined;
  /** The site build the page loaded (spec 018): its main script's name. */
  build?: string | null | undefined;
  [field: string]: unknown;
};

/**
 * The status the service answers a page's failure with (spec 018 T017): a
 * pathway the content service says is not there is a 404; one it could not
 * read just now a 502, a failure of what the service depends on, which a
 * caller may try again. Any other is the page's own, a 500. All were 500s,
 * and the pathway that could not be read was reported as not found.
 */
const FAILURE_STATUS: Record<RenderFailure, number> = { 'not-found': 404, unreadable: 502 };

/** A page's failure, with the status it is answered with where the page says what kind it is. */
function pageFailure(error: string, failure: RenderFailure | undefined): Error {
  const thrown = new Error(error);
  return failure === undefined
    ? thrown
    : Object.assign(thrown, { status: FAILURE_STATUS[failure] });
}

/**
 * Render one pathway on an existing Playwright page.
 *
 * The caller owns the page so a service can pool them. Returns the bytes plus
 * what the page reported drawing, which is worth logging: "410 elements" is the
 * difference between a diagram and an empty canvas.
 */
export async function render(
  page: Page,
  {
    base,
    pathway = '',
    format = 'svg',
    token = '',
    scale = 2,
    subpathways = true,
    dark = false,
    select = '',
    layout = '',
    highlight = '',
    species = '',
    delay = DEFAULT_DELAY,
    maxSize = MAX_SIZE,
    timeout = 120_000,
    files,
    outside,
    foamtree,
    nav,
  }: RenderOptions
): Promise<{ bytes: Buffer; state: RenderReport; problems: string[]; movable: boolean }> {
  if (!isFormat(format)) {
    throw new Error(`unknown format "${format}" -- expected ${FORMATS.join(', ')}`);
  }

  const problems: string[] = [];
  const onPageError = (e: Error) => problems.push(String(e).slice(0, 200));
  const onConsole = (m: ConsoleMessage) => {
    if (m.type() === 'error') problems.push(`${LOGGED}${m.text().slice(0, 200)}`);
  };
  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  // A route handler's failure is no promise anyone awaits: Playwright runs the handler
  // itself, so a rejection here is unhandled and ends the whole service. A request still
  // being answered when the render has ended (timed out, its page closed) is "already
  // handled" when its file arrives; that is said among the render's problems, never thrown.
  const fromFiles = async (route: Route, root: string) => {
    try {
      const { status, contentType, body } = await localAnswer(root, new URL(route.request().url()));
      await route.fulfill({ status, contentType, body });
    } catch (e) {
      problems.push(`files: ${String(e).slice(0, 200)}`);
    }
  };
  const handler = files ? (route: Route) => fromFiles(route, files) : undefined;
  if (handler) await page.route(isDownload, handler);
  if (outside) await page.route(outside.matches, outside.answer);
  const licensed = foamtree ? (route: Route) => answerLicensed(foamtree, route) : undefined;
  const isLicensed = isLicensedFoamTree(base);
  if (licensed) await page.route(isLicensed, licensed);

  try {
    const address = renderUrl({
      base,
      pathway,
      token,
      subpathways,
      dark,
      select,
      layout,
      highlight,
      species,
    });
    if (nav === undefined) {
      await page.goto(address, { waitUntil: 'load', timeout });
    } else {
      // The same address, as the app routes it: from the site's root.
      const inApp = inAppAddress(address, base);
      const moved = await page.evaluate(
        async ([to, id]) => (await window.__renderNavigate?.(to, id)) ?? false,
        [inApp, nav] as const
      );
      if (!moved) throw new Error(`the render page would not move to ${inApp}`);
    }

    // The page's own signal, and its failure signal. A diagram fetches its
    // layout, its overlays and its fonts, and no fixed wait is both correct and
    // quick -- but waiting only for success means an id that does not resolve
    // costs a full timeout rather than the second it takes to find out.
    //
    // On a moved page, only the host this move made: any other is a previous
    // figure's, and reading its readiness hands over the previous figure.
    const host = nav === undefined ? 'cr-render' : `cr-render[data-render-nav="${nav}"]`;
    const ready = await page.waitForSelector(
      `${host}[data-render-ready="true"], ${host}[data-render-error]`,
      { timeout }
    );
    // A handle keeps its element, and the element its whole figure: on a held
    // page every figure drawn stayed in memory until the page closed, 157 MB of
    // heap after 36 diagrams against 43 MB with the handle let go (spec 018,
    // research R4 result, 2).
    await ready.dispose();

    const state = await page.evaluate(() => window.__renderState);
    if (state?.error) throw pageFailure(state.error, state.failure);
    // A page that does not know `species` draws the site's default species
    // and reports none: a figure of the wrong species, with every sign of
    // success. Refused unless the page says it drew the one asked for.
    // Only the species overview names one.
    const drewSpecies = (state as { species?: string } | undefined)?.species;
    if (species && drewSpecies !== species) {
      throw new Error(
        `asked for species ${species}, the page drew ${drewSpecies ?? 'one it did not name'}`
      );
    }
    // Where the server has the licensed build, an overview drawn with the
    // public one (the file unreadable, or not FoamTree) carries the logo. It
    // is still the figure, so it is answered; said as a problem, so it is not
    // kept and its page is replaced (foamtree.ts, UNLICENSED).
    if (foamtree && state?.view === 'reacfoam') {
      const build = await page.evaluate(
        (selector) => document.querySelector(selector)?.getAttribute('data-foamtree') ?? null,
        `${host} cr-reacfoam`
      );
      if (build !== 'licensed') {
        problems.push(`${UNLICENSED}the overview was drawn with the ${build ?? 'unknown'} build`);
      }
    }

    let bytes: Buffer;
    const detail: Detail = {};
    if (format === 'svg') {
      bytes = Buffer.from(
        await page.evaluate(async () => await window.__renderExport.svg()),
        'utf8'
      );
    } else if (format === 'png' || format === 'jpeg') {
      bytes = await fittedRaster(page, scale, maxSize, format);
      const drawn = maxSize ? rasterSize(bytes) : null;
      if (drawn) detail.size = drawn.join('x');
    } else if (format === 'pdf') {
      bytes = await pdfFromSvg(page, timeout);
    } else if (format === 'gif') {
      // Never above 1x. A GIF stores every frame, so doubling the scale
      // quadruples a file that already has one picture per sample -- and 256
      // colours is the ceiling on quality regardless of size, so the pixels
      // would buy nothing.
      const gif = await gifFromPage(page, { scale: Math.min(scale, 1), delay, maxSize });
      bytes = gif.bytes;
      Object.assign(detail, {
        size: gif.size.join('x'),
        frames: gif.frames,
        distinct: gif.distinct,
        truncated: gif.truncated,
      });
    } else {
      const slide = await pptxFromPage(page, { scale, title: state?.name ?? '' });
      bytes = slide.bytes;
      // "430 shapes" against "one picture" is the whole difference between this
      // export and the one it replaces, so it belongs in the line the run logs.
      Object.assign(detail, slide.detail);
    }

    const floor = sizeFloor(format, { ...(state ?? {}), ...detail });
    if (bytes.length < floor) {
      throw new Error(
        `${format} came out at ${bytes.length} bytes, too small to be a real render ` +
          `(expected at least ${floor})`
      );
    }

    // Whether the page can be moved to another figure: it still holds the render
    // page. A PDF never leaves it so: it is printed from the SVG put in the
    // page's place, and setContent replaces the document but keeps the
    // window's globals, `__renderNavigate` among them, so the window cannot
    // say (spec 018 T014). A site built before the entry point has none.
    const movable =
      format !== 'pdf' &&
      (await page.evaluate(() => typeof window.__renderNavigate === 'function'));
    return { bytes, state: { ...(state ?? {}), ...detail }, problems, movable };
  } finally {
    page.off('pageerror', onPageError);
    page.off('console', onConsole);
    if (handler) await page.unroute(isDownload, handler);
    if (outside) await page.unroute(outside.matches, outside.answer);
    if (licensed) await page.unroute(isLicensed, licensed);
  }
}

/**
 * The scale that fits a picture's longest side into `maxSize` pixels: the scale
 * asked for, or less, never more (spec 038 T020, research R8). `size` is the
 * picture at scale 1; no `maxSize`, or none known, keeps the scale.
 */
export function fitScale(
  scale: number,
  maxSize: number,
  size: { width: number; height: number } | null
): number {
  if (!maxSize || !size) return scale;
  const longest = Math.max(size.width, size.height) * scale;
  return longest > maxSize ? (scale * maxSize) / longest : scale;
}

/**
 * A PNG's or JPEG's width and height, read from its header (PNG's IHDR, JPEG's
 * first start-of-frame marker); null for bytes that are neither.
 */
export function rasterSize(bytes: Buffer): [number, number] | null {
  if (bytes.length >= 24 && bytes.readUInt32BE(0) === 0x89504e47) {
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    // `at + 9 < length`: both bytes are there.
    const marker = bytes.readUInt8(at + 1);
    // SOF0 to SOF15, but DHT (C4), JPG (C8) and DAC (CC), which are not frames.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
    }
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

/**
 * The picture as PNG or JPEG with its longest side at most `maxSize` (0: no
 * limit), drawn once at its final size where the page can say its size first;
 * a site built before `size()` is drawn, measured, and drawn again smaller only
 * if it came out too large.
 */
async function fittedRaster(page: Page, scale: number, maxSize: number, format: 'png' | 'jpeg') {
  if (!maxSize) return await rasterBytes(page, scale, format);
  const size = await page.evaluate(() => window.__renderExport.size?.() ?? undefined);
  if (size !== undefined) return await rasterBytes(page, fitScale(scale, maxSize, size), format);
  const drawn = await rasterBytes(page, scale, format);
  const measured = rasterSize(drawn);
  const fit = measured
    ? fitScale(scale, maxSize, { width: measured[0] / scale, height: measured[1] / scale })
    : scale;
  return fit === scale ? drawn : await rasterBytes(page, fit, format);
}

/** The diagram as raster bytes, decoded from the data URL the page hands back. */
async function rasterBytes(page: Page, scale: number, format: 'png' | 'jpeg' = 'png') {
  const dataUrl = await page.evaluate(async ([s, f]) => await window.__renderExport[f](s), [
    scale,
    format,
  ] as const);
  // A data URL: its header, a comma, the base64.
  return Buffer.from(dataUrl.split(',')[1] as string, 'base64');
}

/**
 * The size the SVG declares, which is the diagram's own size rather than the
 * viewport's. Everything that puts a diagram in a document needs it.
 */
function svgSize(svg: string) {
  return {
    width: Number(/\bwidth="([\d.]+)"/.exec(svg)?.[1] ?? 1600),
    height: Number(/\bheight="([\d.]+)"/.exec(svg)?.[1] ?? 1000),
  };
}

/**
 * PowerPoint of the rendered diagram: the SVG for PowerPoint to draw and to
 * convert to shapes, and a PNG for everything that cannot.
 */
async function pptxFromPage(page: Page, { scale, title }: { scale: number; title: string }) {
  // Shapes first: a slide of shapes needs no picture, and the diagram is around
  // 6000px wide, so rendering one to throw it away is the expensive half of the
  // export.
  const shapes = await page.evaluate(() => window.__renderExport.shapes());
  if (shapes?.shapes.length) {
    return {
      bytes: pptx({ title, shapes, width: shapes.width, height: shapes.height }),
      detail: { shapes: shapes.shapes.length },
    };
  }

  const svg = await page.evaluate(async () => await window.__renderExport.svg());
  const size = svgSize(svg);

  // The PNG is only what a viewer that cannot draw SVG falls back to, and a
  // diagram's own coordinate space is around 6000px wide -- at the requested
  // scale the fallback came out at 6MB, dwarfing the vector version PowerPoint
  // actually uses. Cap it at the same size the animation uses.
  const longest = Math.max(size.width, size.height);
  // A view that cannot export a PNG still has an SVG, so it gets a slide;
  // losing the fallback raster costs viewers older than PowerPoint 2016, and is
  // better than losing the export. (The genome-wide view was such a view; it
  // exports one through FoamTree now.)
  let png: Buffer | null = null;
  try {
    png = await rasterBytes(page, Math.min(scale, FALLBACK_MAX_SIZE / longest));
  } catch (error) {
    if (!/cannot export PNG/i.test(String(error))) throw error;
  }
  return {
    bytes: pptx({ svg, png, title, ...size }),
    detail: { picture: png ? 'svg+png' : 'svg' },
  };
}

/**
 * PDF from the exported SVG rather than from the page.
 *
 * The page is a viewport-sized window onto the diagram; the SVG is the whole
 * thing at its own size, which is what belongs in a document.
 */
async function pdfFromSvg(page: Page, timeout: number) {
  const svg = await page.evaluate(async () => await window.__renderExport.svg());
  const { width, height } = svgSize(svg);

  // The same page, not a second one. The artefact is already extracted, so the
  // render page has done its job, and a page made by browser.newPage() has no
  // context a caller is allowed to open pages in.
  await page.setContent(
    `<!doctype html><meta charset="utf-8">` +
      `<style>@page{margin:0}html,body{margin:0;padding:0}svg{display:block}</style>${svg}`,
    { waitUntil: 'load', timeout }
  );
  await page.evaluate(() => document.fonts.ready);
  return await page.pdf({
    width: `${Math.ceil(width)}px`,
    height: `${Math.ceil(height)}px`,
    printBackground: true,
    pageRanges: '1',
  });
}
