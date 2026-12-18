/**
 * An icon's PNG, drawn from the release's SVG on request.
 *
 * The icon library has only ever published SVG (`<release>/icons/svg/<id>.svg`
 * on the download site). The site offered a PNG beside it at an address
 * nothing served, on the old site as well as this one, so the link was a 404
 * wherever it was shown. A PNG of every icon at every size is not worth a
 * release step; drawing one when it is asked for, from the SVG the release
 * already has, costs a fraction of a second, and the answer is kept.
 *
 * The drawing is the browser's: the service already holds one, and an icon is
 * shown on the site by a browser, so the PNG is the picture a reader sees.
 * The SVG is drawn as an image, never as a document: an image runs no script
 * and loads nothing, whatever the file holds.
 */
import { createHash } from 'node:crypto';
import type { Page } from '@playwright/test';
import { DOWNLOAD_ORIGIN, localAnswer } from './local-files.ts';

/**
 * An icon's identifier, and nothing else: `R-ICO-` and digits. It becomes a
 * path in a folder and on the download site, so it is matched whole rather
 * than cleaned: there is no `/`, `.` or `%` in anything this accepts.
 */
const ICON_ID = /^R-ICO-\d{1,12}$/;

/** The one format: the SVG is the download site's own. */
const ICON_FORMATS = ['png'] as const;

/** The query parameters an icon takes. */
const ICON_ACCEPTED = ['height'] as const;

/**
 * Pixel height: by default, and the bounds of `height`. The SVGs are drawn
 * a few dozen units tall (16 to 37 in those sampled), so their own size is a
 * thumbnail; 256 is a picture a
 * slide or a page can use. 2048 is plenty for print and keeps a canvas small.
 */
export const ICON_HEIGHT = { fallback: 256, min: 16, max: 2048 } as const;

/**
 * The widest PNG drawn. Some icons are many times as wide as they are tall (a
 * 71 by 16 arrow drawn 2048 tall would be over 9,000 pixels wide), and a canvas
 * has a limit. A wider one is drawn to this width, its height scaled with it.
 */
export const ICON_MAX_WIDTH = 8192;

/**
 * Bump when the drawing changes, so no PNG drawn before is served for it: it
 * keys the cache and is the ETag.
 */
const ICON_KEY = 'icon-v1';

/** An error with the HTTP status it answers with. */
const iconError = (status: number, message: string): Error & { status: number } =>
  Object.assign(new Error(message), { status });

export type IconRequest =
  | { id: string; height: number }
  | { status: 400 | 404; error: string; formats?: readonly string[]; accepted?: readonly string[] };

/**
 * What a request for `/render/icon/<file>` asks for, or why it is refused:
 * 404 for a name that is not an icon's, 400 for anything else wrong with it.
 */
export function iconRequest(file: string, query: Record<string, unknown>): IconRequest {
  const dot = file.lastIndexOf('.');
  const id = dot < 0 ? file : file.slice(0, dot);
  const ext = dot < 0 ? '' : file.slice(dot + 1).toLowerCase();
  if (!ICON_ID.test(id)) return { status: 404, error: `no such icon: ${id}` };
  if (ext !== 'png') {
    return { status: 400, error: `unknown format "${ext}"`, formats: ICON_FORMATS };
  }
  const unknown = Object.keys(query).filter((key) => key !== 'height');
  if (unknown.length) {
    return {
      status: 400,
      error: `unknown parameter${unknown.length > 1 ? 's' : ''} ${unknown.map((u) => `"${u}"`).join(', ')}`,
      accepted: ICON_ACCEPTED,
    };
  }
  const given = query['height'];
  if (given === undefined) return { id, height: ICON_HEIGHT.fallback };
  if (Array.isArray(given)) return { status: 400, error: '"height" given more than once' };
  // Refused rather than clamped: a caller who asks for 4000 pixels and gets
  // 2048 with a 200 has been told nothing.
  if (typeof given !== 'string' || !/^\d{1,5}$/.test(given)) {
    return { status: 400, error: heightProblem() };
  }
  const height = Number(given);
  if (height < ICON_HEIGHT.min || height > ICON_HEIGHT.max) {
    return { status: 400, error: heightProblem() };
  }
  return { id, height };
}

const heightProblem = () =>
  `"height" must be a whole number of pixels between ${ICON_HEIGHT.min} and ${ICON_HEIGHT.max}`;

/** The root element's opening tag, and where it is. */
const ROOT_TAG = /<svg\b([^>]*)>/i;
const NUMBER = String.raw`[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?`;

/** A length attribute of the root tag, in user units: a number, `px` at most. */
function length(attributes: string, name: string): number | undefined {
  const match = new RegExp(String.raw`\s${name}\s*=\s*["']\s*(${NUMBER})(?:px)?\s*["']`, 'i').exec(
    attributes
  );
  return match ? Number(match[1]) : undefined;
}

/** The root's viewBox, if it has one that is a box. */
function viewBox(attributes: string): [number, number, number, number] | undefined {
  const match = new RegExp(
    String.raw`\sviewBox\s*=\s*["']\s*(${NUMBER})[\s,]+(${NUMBER})[\s,]+(${NUMBER})[\s,]+(${NUMBER})\s*["']`,
    'i'
  ).exec(attributes);
  const [x, y, width, height] = (match?.slice(1, 5) ?? []).map(Number);
  if (x === undefined || y === undefined || width === undefined || height === undefined)
    return undefined;
  return width > 0 && height > 0 ? [x, y, width, height] : undefined;
}

/**
 * The icon's own size, in user units: its viewBox's, or its width and height.
 * Undefined for a file that says neither, which cannot be scaled.
 */
export function iconBox(svg: string): { width: number; height: number } | undefined {
  const attributes = ROOT_TAG.exec(svg)?.[1];
  if (attributes === undefined) return undefined;
  const box = viewBox(attributes);
  if (box) return { width: box[2], height: box[3] };
  const width = length(attributes, 'width');
  const height = length(attributes, 'height');
  return width && height && width > 0 && height > 0 ? { width, height } : undefined;
}

/** The PNG's size for an icon of `box` asked for `height` pixels tall. */
export function pngSize(
  box: { width: number; height: number },
  height: number
): { width: number; height: number } {
  const width = Math.max(1, Math.round((box.width / box.height) * height));
  if (width <= ICON_MAX_WIDTH) return { width, height };
  return {
    width: ICON_MAX_WIDTH,
    height: Math.max(1, Math.round((height * ICON_MAX_WIDTH) / width)),
  };
}

/**
 * The SVG with its root sized to the PNG, rather than left to the canvas to
 * stretch: the file then decides how it fills the PNG (its
 * preserveAspectRatio), as it does on a page, where rounding the width to
 * whole pixels would otherwise stretch it by up to a pixel. A file with no
 * viewBox is given its own: sized without one, it is drawn at its old size in
 * the corner of a larger frame.
 */
export function sized(
  svg: string,
  box: { width: number; height: number },
  size: { width: number; height: number }
): string {
  return svg.replace(ROOT_TAG, (_tag, attributes: string) => {
    const kept = attributes.replace(/\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
    const selfClosing = kept.endsWith('/');
    const body = selfClosing ? kept.slice(0, -1) : kept;
    const ownBox = viewBox(attributes) ? '' : ` viewBox="0 0 ${box.width} ${box.height}"`;
    return `<svg${body} width="${size.width}" height="${size.height}"${ownBox}${selfClosing ? '/' : ''}>`;
  });
}

/** What rasterise uses of a browser: a context it routes, opens a page in and closes. */
export interface IconBrowser {
  newContext(): Promise<{
    route(
      url: string,
      handler: (route: { abort(): Promise<void> }) => Promise<void>
    ): Promise<unknown>;
    newPage(): Promise<Pick<Page, 'evaluate'>>;
    close(): Promise<void>;
  }>;
}

/**
 * Draws `svg` as a PNG of `size` in a context of its own, which loads nothing
 * from anywhere. A file the browser cannot draw is the release's problem, not
 * the service's: 502.
 */
export async function rasterise(
  browser: IconBrowser,
  svg: string,
  size: { width: number; height: number }
): Promise<Buffer> {
  const context = await browser.newContext();
  try {
    await context.route('**/*', (route) => route.abort());
    const page = await context.newPage();
    const drawn = await page.evaluate(
      async ({ source, width, height }) => {
        const image = new Image();
        image.src = `data:image/svg+xml;base64,${source}`;
        try {
          await image.decode();
        } catch {
          return null;
        }
        // A canvas that cannot be drawn on or read back (one a file taints) is
        // the file's failure too, not the service's.
        try {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const context2d = canvas.getContext('2d');
          if (!context2d) return null;
          context2d.drawImage(image, 0, 0, width, height);
          return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
        } catch {
          return null;
        }
      },
      { source: Buffer.from(svg, 'utf8').toString('base64'), ...size }
    );
    if (drawn === null) throw iconError(502, 'the icon file could not be drawn');
    return Buffer.from(drawn, 'base64');
  } finally {
    await context.close();
  }
}

/** Whether an error is a timeout: the upstream took too long, not refused. */
const timedOut = (error: unknown) =>
  error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');

/**
 * Above this a file is not an icon, and is not drawn. One that says its length
 * is refused before it is read; one that does not, once read.
 */
const ICON_MAX_BYTES = 2 * 1024 ** 2;

const tooLarge = () => iconError(502, 'the icon file is too large to be an icon');

/**
 * The release's SVG of an icon: from the folder when one is given (laid out
 * as the download site, `RENDER_FILES`), else from the download site. Null
 * where it has none -- the download site says so with a 403 as often as a
 * 404. A failure to ask is a 504 when it took too long and a 502 otherwise:
 * never a 500, which is ours to answer for.
 */
export async function releaseSvg(
  version: string,
  id: string,
  files: string | undefined,
  fetcher: typeof fetch = fetch
): Promise<string | null> {
  const url = new URL(`${DOWNLOAD_ORIGIN}/${version}/icons/svg/${id}.svg`);
  if (files) {
    const answer = await localAnswer(files, url);
    if (answer.status !== 200) return null;
    if (answer.body.length > ICON_MAX_BYTES) throw tooLarge();
    return answer.body.toString();
  }
  let response: Response;
  try {
    response = await fetcher(url, { signal: AbortSignal.timeout(10_000) });
  } catch (error) {
    throw timedOut(error)
      ? iconError(504, 'the download site did not answer in time')
      : iconError(502, 'the download site could not be reached');
  }
  if (response.status === 403 || response.status === 404) return null;
  if (!response.ok) {
    throw iconError(
      response.status === 504 ? 504 : 502,
      `the download site answered ${response.status}`
    );
  }
  if (Number(response.headers.get('content-length') ?? 0) > ICON_MAX_BYTES) throw tooLarge();
  // The body is read under the same timeout as the headers, and can fail after
  // them: the same answers, not a 500.
  let bytes: Buffer;
  try {
    bytes = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    throw timedOut(error)
      ? iconError(504, 'the download site did not answer in time')
      : iconError(502, 'the download site could not be read');
  }
  if (bytes.length > ICON_MAX_BYTES) throw tooLarge();
  return bytes.toString('utf8');
}

/**
 * The release the site serves, from its content service, as the site reads
 * it. Kept a minute, so a release switched over is drawn from within one; a
 * failure is not kept. Without it no icon can be found: 502, or 504 for a
 * content service that did not answer in time.
 */
export function releaseVersion(
  base: string,
  fetcher?: typeof fetch,
  now: () => number = Date.now
): () => Promise<string> {
  let kept: { at: number; version: string } | undefined;
  return async () => {
    if (kept && now() - kept.at < 60_000) return kept.version;
    let response: Response;
    try {
      // The global at each call, not at the start: a test stands one in.
      response = await (fetcher ?? fetch)(
        `${base.replace(/\/$/, '')}/ContentService/data/database/version`,
        {
          signal: AbortSignal.timeout(10_000),
        }
      );
    } catch (error) {
      throw timedOut(error)
        ? iconError(504, 'the content service did not say the release in time')
        : iconError(502, 'the content service could not be reached for the release');
    }
    let text = '';
    try {
      text = response.ok ? (await response.text()).trim() : '';
    } catch (error) {
      if (timedOut(error))
        throw iconError(504, 'the content service did not say the release in time');
    }
    if (!/^\d{1,4}$/.test(text)) {
      throw iconError(502, 'the content service did not say which release it serves');
    }
    kept = { at: now(), version: text };
    return text;
  };
}

/** Runs at most `concurrency` jobs at once, `queue` more waiting; past that, a 503. */
export function limiter(concurrency: number, queue: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(job: () => Promise<T>): Promise<T> => {
    if (active >= concurrency) {
      if (waiting.length >= queue) throw iconError(503, 'too many icons being drawn');
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    active++;
    try {
      return await job();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}

/** Where a PNG comes from and goes: the service's cache, the release, a browser. */
export interface IconDeps {
  version(): Promise<string>;
  svg(version: string, id: string): Promise<string | null>;
  draw(svg: string, size: { width: number; height: number }): Promise<Buffer>;
  cache: {
    get(key: string): Promise<Buffer | null>;
    put(key: string, bytes: Buffer): Promise<void>;
  };
  /** Whether the SVGs come from a folder rather than the download site. */
  local?: boolean;
}

/** The key of an icon's PNG: what decides its bytes, and so its ETag too. */
export const iconKey = (version: string, id: string, height: number, local = false) =>
  createHash('sha256')
    // Where the SVG came from too, as a figure's key has it: a PNG drawn from
    // a folder is not served as one drawn from the download site.
    .update(JSON.stringify([ICON_KEY, version, id, height, ...(local ? ['files'] : [])]))
    .digest('hex');

/** Icons' PNGs: from the cache, or drawn once however many ask at once. */
export class IconPngs {
  private readonly deps: IconDeps;
  private readonly inFlight = new Map<string, Promise<Buffer>>();

  constructor(deps: IconDeps) {
    this.deps = deps;
  }

  /**
   * The PNG of `id` at `height`, and its key, which is its ETag. Null bytes
   * when `unless` is that key already: a browser holding the PNG is answered
   * before anything is read or drawn. One release throughout, so the key
   * cannot be one release's and the bytes another's.
   */
  async png(
    id: string,
    height: number,
    unless?: string
  ): Promise<{ bytes: Buffer | null; cached: boolean; key: string }> {
    const version = await this.deps.version();
    const key = iconKey(version, id, height, this.deps.local);
    if (unless === key) return { bytes: null, cached: true, key };
    const cached = await this.deps.cache.get(key);
    if (cached) {
      return { bytes: cached, cached: true, key };
    }
    let work = this.inFlight.get(key);
    if (!work) {
      work = this.draw(version, id, height, key);
      this.inFlight.set(key, work);
      void work.finally(() => this.inFlight.delete(key)).catch(() => {});
    }
    return { bytes: await work, cached: false, key };
  }

  private async draw(version: string, id: string, height: number, key: string): Promise<Buffer> {
    const svg = await this.deps.svg(version, id);
    if (svg === null) throw iconError(404, `no such icon: ${id}`);
    const box = iconBox(svg);
    if (!box) throw iconError(502, 'the icon file does not say its size');
    const size = pngSize(box, height);
    const bytes = await this.deps.draw(sized(svg, box, size), size);
    // A cache that cannot be written is not a reason to fail the answer.
    await this.deps.cache.put(key, bytes).catch((error: unknown) => {
      console.error(
        `could not cache icon ${id}: ${error instanceof Error ? error.message : String(error)}`
      );
    });
    return bytes;
  }
}
