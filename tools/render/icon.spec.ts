// @vitest-environment node
//
// An icon's PNG (icon.ts): which requests are taken, how big the PNG is, where
// the SVG comes from, what is kept, and what each failure answers. No browser:
// the drawing itself is e2e/icon-png.spec.ts's, which runs one.
import { describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  ICON_HEIGHT,
  ICON_MAX_WIDTH,
  IconPngs,
  iconBox,
  iconKey,
  iconRequest,
  limiter,
  pngSize,
  rasterise,
  releaseSvg,
  releaseVersion,
  sized,
  type IconBrowser,
  type IconDeps,
} from './icon.ts';

const FILES = path.join(import.meta.dirname, 'fixtures', 'icons');

/** The status a promise is rejected with. */
const statusOf = async (promise: Promise<unknown>) =>
  promise.then(
    () => 'resolved',
    (error: unknown) => (error as { status?: number }).status
  );

describe('iconRequest, what /render/icon/<file> asks for', () => {
  it('takes an icon id as .png, 256 pixels tall by default', () => {
    expect(iconRequest('R-ICO-012449.png', {})).toEqual({ id: 'R-ICO-012449', height: 256 });
    expect(iconRequest('R-ICO-012449.PNG', {})).toEqual({ id: 'R-ICO-012449', height: 256 });
  });

  it('answers anything that is not an icon id as an icon that is not there', () => {
    for (const file of [
      '..png',
      '...png',
      '../R-ICO-012449.png',
      'R-ICO-012449/../x.png',
      'R-ICO-%2e%2e.png',
      'R-ICO-.png',
      'R-ICO-12a.png',
      'R-HSA-73857.png',
      'r-ico-012449.png',
      'R-ICO-012449 .png',
      'R-ICO-0124490000000.png',
      '.png',
    ]) {
      expect(iconRequest(file, {}), file).toMatchObject({ status: 404 });
    }
  });

  it('refuses a format other than PNG, naming the one there is', () => {
    expect(iconRequest('R-ICO-012449.svg', {})).toMatchObject({ status: 400, formats: ['png'] });
    expect(iconRequest('R-ICO-012449', {})).toMatchObject({ status: 400 });
  });

  it('takes a height in its bounds, and refuses one outside them rather than clamping it', () => {
    expect(iconRequest('R-ICO-1.png', { height: '16' })).toEqual({ id: 'R-ICO-1', height: 16 });
    expect(iconRequest('R-ICO-1.png', { height: '2048' })).toEqual({ id: 'R-ICO-1', height: 2048 });
    for (const height of ['15', '2049', '0', '-5', '1.5', 'abc', '', '1e3', '99999999']) {
      expect(iconRequest('R-ICO-1.png', { height }), height).toMatchObject({ status: 400 });
    }
    expect(iconRequest('R-ICO-1.png', { height: ['64', '128'] })).toMatchObject({
      status: 400,
      error: '"height" given more than once',
    });
    expect(iconRequest('R-ICO-1.png', { height: { x: '64' } })).toMatchObject({ status: 400 });
  });

  it('refuses a parameter it does not take, naming the one it does', () => {
    expect(iconRequest('R-ICO-1.png', { scale: '2' })).toMatchObject({
      status: 400,
      error: 'unknown parameter "scale"',
      accepted: ['height'],
    });
  });
});

describe('the PNG’s size', () => {
  it('reads the icon’s own box from its viewBox, or its width and height', () => {
    expect(iconBox('<svg width="36" height="24" viewBox="0 0 36 24">')).toEqual({
      width: 36,
      height: 24,
    });
    // The viewBox decides, as it does when the file is drawn.
    expect(iconBox('<svg width="10" height="10" viewBox="0,0 71 16">')).toEqual({
      width: 71,
      height: 16,
    });
    expect(iconBox('<?xml version="1.0"?><svg xmlns="x" width="48px" height=\'16\'>')).toEqual({
      width: 48,
      height: 16,
    });
    expect(iconBox('<svg stroke-width="3" width="5" height="2">')).toEqual({ width: 5, height: 2 });
    expect(iconBox('<svg>')).toBeUndefined();
    expect(iconBox('<svg width="100%" height="100%">')).toBeUndefined();
    expect(iconBox('<svg viewBox="0 0 0 24">')).toBeUndefined();
    expect(iconBox('<html>')).toBeUndefined();
  });

  it('is the height asked for, the width following the icon’s shape', () => {
    expect(pngSize({ width: 36, height: 24 }, ICON_HEIGHT.fallback)).toEqual({
      width: 384,
      height: 256,
    });
    expect(pngSize({ width: 14, height: 37 }, 2048)).toEqual({ width: 775, height: 2048 });
  });

  it('is never wider than the widest PNG drawn: the widest icon is scaled to fit', () => {
    expect(pngSize({ width: 1710, height: 24 }, 256)).toEqual({
      width: ICON_MAX_WIDTH,
      height: 115,
    });
    expect(pngSize({ width: 1710, height: 24 }, 2048).width).toBe(ICON_MAX_WIDTH);
  });

  it('is written into the SVG, which is given a viewBox where it has none', () => {
    const box = { width: 48, height: 16 };
    expect(
      sized('<svg xmlns="x" width="48" height="16"><path stroke-width="6"/></svg>', box, {
        width: 768,
        height: 256,
      })
    ).toBe(
      '<svg xmlns="x" width="768" height="256" viewBox="0 0 48 16"><path stroke-width="6"/></svg>'
    );
    expect(
      sized(
        '<svg viewBox="0 0 36 24" width="36" fill="none">',
        { width: 36, height: 24 },
        { width: 384, height: 256 }
      )
    ).toBe('<svg viewBox="0 0 36 24" fill="none" width="384" height="256">');
  });
});

describe('releaseSvg, the release’s SVG of an icon', () => {
  it('reads it from the folder, laid out as the download site, when there is one', async () => {
    expect(await releaseSvg('99', 'R-ICO-000001', FILES)).toMatch(/^<svg width="36" height="24"/);
    expect(await releaseSvg('99', 'R-ICO-999999', FILES)).toBeNull();
    expect(await releaseSvg('98', 'R-ICO-000001', FILES)).toBeNull();
  });

  it('refuses a file in the folder too large to be an icon, with 502', async () => {
    const files = mkdtempSync(path.join(tmpdir(), 'icon-files-'));
    try {
      mkdirSync(path.join(files, '99', 'icons', 'svg'), { recursive: true });
      writeFileSync(
        path.join(files, '99', 'icons', 'svg', 'R-ICO-000002.svg'),
        `<svg>${' '.repeat(3 * 1024 ** 2)}</svg>`
      );
      expect(await statusOf(releaseSvg('99', 'R-ICO-000002', files))).toBe(502);
    } finally {
      rmSync(files, { recursive: true, force: true });
    }
  });

  it('asks the download site for it otherwise, and never another host', async () => {
    const fetcher = vi.fn(async () => new Response('<svg/>'));
    expect(await releaseSvg('99', 'R-ICO-000001', undefined, fetcher)).toBe('<svg/>');
    expect(String(fetcher.mock.calls[0]?.[0 as never])).toBe(
      'https://download.reactome.org/99/icons/svg/R-ICO-000001.svg'
    );
  });

  it('takes the download site’s 403 for a missing file as its 404', async () => {
    for (const status of [403, 404]) {
      const fetcher = async () => new Response('', { status });
      expect(await releaseSvg('99', 'R-ICO-1', undefined, fetcher), String(status)).toBeNull();
    }
  });

  it('answers a download site that fails with 502, or 504 when it was too slow: never 500', async () => {
    const answering = (status: number) => async () => new Response('', { status });
    expect(await statusOf(releaseSvg('99', 'R-ICO-1', undefined, answering(500)))).toBe(502);
    expect(await statusOf(releaseSvg('99', 'R-ICO-1', undefined, answering(503)))).toBe(502);
    expect(await statusOf(releaseSvg('99', 'R-ICO-1', undefined, answering(504)))).toBe(504);
    const throwing = (error: Error) => async () => Promise.reject(error);
    const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    expect(await statusOf(releaseSvg('99', 'R-ICO-1', undefined, throwing(timeout)))).toBe(504);
    expect(
      await statusOf(
        releaseSvg('99', 'R-ICO-1', undefined, throwing(new TypeError('fetch failed')))
      )
    ).toBe(502);
    // A body that fails after its headers: the same answers, never a 500.
    const failingBody = (name: string) => async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(Object.assign(new Error('cut'), { name }));
          },
        })
      );
    expect(
      await statusOf(releaseSvg('99', 'R-ICO-1', undefined, failingBody('TimeoutError')))
    ).toBe(504);
    expect(await statusOf(releaseSvg('99', 'R-ICO-1', undefined, failingBody('TypeError')))).toBe(
      502
    );
    expect(await statusOf(releaseVersion('http://site', failingBody('TimeoutError'))())).toBe(504);
    expect(await statusOf(releaseVersion('http://site', failingBody('TypeError'))())).toBe(502);
    const said = async () =>
      new Response('<svg/>', { headers: { 'content-length': String(3 * 1024 ** 2) } });
    expect(await statusOf(releaseSvg('99', 'R-ICO-1', undefined, said))).toBe(502);
    const huge = async () => new Response(new Uint8Array(3 * 1024 ** 2));
    expect(await statusOf(releaseSvg('99', 'R-ICO-1', undefined, huge))).toBe(502);
  });
});

describe('rasterise, the drawing', () => {
  it('draws in a context that loads nothing, every request aborted, and closes it', async () => {
    const routed: string[] = [];
    let closed = false;
    const browser: IconBrowser = {
      newContext: async () => ({
        route: async (url) => {
          routed.push(String(url));
        },
        close: async () => {
          closed = true;
        },
        // No browser here: the drawing is e2e/icon-png.spec.ts's.
        newPage: async () => ({ evaluate: () => Promise.reject(new Error('no page here')) }),
      }),
    };
    await expect(rasterise(browser, '<svg/>', { width: 1, height: 1 })).rejects.toThrow(
      'no page here'
    );
    expect([routed, closed]).toEqual([['**/*'], true]);
  });
});

describe('releaseVersion, the release the site serves', () => {
  it('is asked of the content service, and kept a minute', async () => {
    let clock = 0;
    const fetcher = vi.fn(async () => new Response('98\n'));
    const version = releaseVersion('http://site/', fetcher, () => clock);
    expect(await version()).toBe('98');
    clock = 59_999;
    expect(await version()).toBe('98');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0]?.[0 as never])).toBe(
      'http://site/ContentService/data/database/version'
    );
    clock = 60_000;
    await version();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('answers 502 when it cannot be read, 504 when it was too slow, and keeps no failure', async () => {
    let answer: () => Promise<Response> = async () => new Response('', { status: 500 });
    const version = releaseVersion('http://site', () => answer());
    expect(await statusOf(version())).toBe(502);
    answer = async () => new Response('<html>not a number</html>');
    expect(await statusOf(version())).toBe(502);
    answer = async () => Promise.reject(Object.assign(new Error('slow'), { name: 'TimeoutError' }));
    expect(await statusOf(version())).toBe(504);
    answer = async () => Promise.reject(new TypeError('fetch failed'));
    expect(await statusOf(version())).toBe(502);
    answer = async () => new Response('99');
    expect(await version()).toBe('99');
  });
});

describe('limiter', () => {
  it('runs so many at once, queues so many, and answers 503 past that', async () => {
    const limit = limiter(1, 1);
    let release = () => {};
    const first = limit(() => new Promise<string>((resolve) => (release = () => resolve('first'))));
    const second = limit(async () => 'second');
    expect(await statusOf(limit(async () => 'third'))).toBe(503);
    release();
    expect(await first).toBe('first');
    expect(await second).toBe('second');
    expect(await limit(async () => 'fourth')).toBe('fourth');
  });
});

describe('IconPngs, the PNGs drawn and kept', () => {
  /** An icon service over a map for a cache, counting what it draws. */
  const pngs = (overrides: Partial<IconDeps> = {}) => {
    const kept = new Map<string, Buffer>();
    const drawn: { svg: string; size: { width: number; height: number } }[] = [];
    const deps: IconDeps = {
      version: async () => '99',
      svg: async (_version, id) =>
        id === 'R-ICO-000001' ? '<svg viewBox="0 0 36 24"></svg>' : null,
      draw: async (svg, size) => {
        drawn.push({ svg, size });
        return Buffer.from(`png ${size.width}x${size.height}`);
      },
      cache: {
        get: async (key) => kept.get(key) ?? null,
        put: async (key, bytes) => {
          kept.set(key, bytes);
        },
      },
      ...overrides,
    };
    return { icons: new IconPngs(deps), kept, drawn };
  };

  it('draws an icon once at a size, and answers it from the cache after', async () => {
    const { icons, drawn } = pngs();
    const first = await icons.png('R-ICO-000001', 256);
    expect(first).toMatchObject({ cached: false, bytes: Buffer.from('png 384x256') });
    expect(drawn[0]?.svg).toBe('<svg viewBox="0 0 36 24" width="384" height="256"></svg>');
    const second = await icons.png('R-ICO-000001', 256);
    expect(second).toMatchObject({ cached: true, bytes: Buffer.from('png 384x256') });
    expect(second.key).toBe(first.key);
    await icons.png('R-ICO-000001', 512);
    expect(drawn.map(({ size }) => size.height)).toEqual([256, 512]);
  });

  it('draws once for several asking at once', async () => {
    const { icons, drawn } = pngs();
    const answers = await Promise.all([1, 2, 3].map(() => icons.png('R-ICO-000001', 64)));
    expect(drawn).toHaveLength(1);
    expect(new Set(answers.map(({ bytes }) => String(bytes)))).toEqual(new Set(['png 96x64']));
  });

  it('keys a PNG by the release, the icon and the height, so a new release is drawn again', async () => {
    expect(iconKey('99', 'R-ICO-1', 256)).not.toBe(iconKey('100', 'R-ICO-1', 256));
    expect(iconKey('99', 'R-ICO-1', 256)).not.toBe(iconKey('99', 'R-ICO-2', 256));
    expect(iconKey('99', 'R-ICO-1', 256)).not.toBe(iconKey('99', 'R-ICO-1', 257));
    let release = '99';
    const { icons, drawn } = pngs({ version: async () => release });
    expect((await icons.png('R-ICO-000001', 256)).key).toBe(iconKey('99', 'R-ICO-000001', 256));
    release = '100';
    expect(await icons.png('R-ICO-000001', 256)).toMatchObject({ cached: false });
    expect(drawn).toHaveLength(2);
  });

  it('keys a PNG drawn from a folder apart from one drawn from the download site', () => {
    expect(iconKey('99', 'R-ICO-1', 256, true)).not.toBe(iconKey('99', 'R-ICO-1', 256));
    expect(iconKey('99', 'R-ICO-1', 256, false)).toBe(iconKey('99', 'R-ICO-1', 256));
  });

  it('reads and draws nothing for a browser that holds the PNG already, in one release', async () => {
    let calls = 0;
    const { icons, drawn } = pngs({
      version: async () => (++calls === 1 ? '99' : '100'),
    });
    const key = iconKey('99', 'R-ICO-000001', 256);
    expect(await icons.png('R-ICO-000001', 256, key)).toEqual({ bytes: null, cached: true, key });
    expect(drawn).toHaveLength(0);
    // The release is asked once a request: the key and the bytes are one release's.
    expect(calls).toBe(1);
  });

  it('answers 404 for an icon the release does not have, and keeps nothing for it', async () => {
    const { icons, kept, drawn } = pngs();
    expect(await statusOf(icons.png('R-ICO-999999', 256))).toBe(404);
    expect(kept.size).toBe(0);
    expect(drawn).toHaveLength(0);
  });

  it('answers 502 for an icon file that does not say its size', async () => {
    const { icons } = pngs({ svg: async () => '<svg></svg>' });
    expect(await statusOf(icons.png('R-ICO-000001', 256))).toBe(502);
  });

  it('passes on the release’s failure as it was given', async () => {
    const failing = (status: number) => async () =>
      Promise.reject(Object.assign(new Error('x'), { status }));
    expect(await statusOf(pngs({ version: failing(504) }).icons.png('R-ICO-000001', 256))).toBe(
      504
    );
    expect(await statusOf(pngs({ svg: failing(502) }).icons.png('R-ICO-000001', 256))).toBe(502);
  });

  it('answers the PNG though it could not be kept', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { icons } = pngs({
      cache: { get: async () => null, put: async () => Promise.reject(new Error('disk full')) },
    });
    expect(await icons.png('R-ICO-000001', 256)).toMatchObject({ cached: false });
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
