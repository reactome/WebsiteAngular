import type { Page, Route } from '@playwright/test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verdict } from './pages.ts';
import { UNLICENSED, drewUnlicensed } from './foamtree.ts';
import { FORMATS, fitScale, inAppAddress, rasterSize, render, sizeFloor } from './render-core.ts';

// A stand-in page: only what render reaches before the test stops it.
const stand = (page: object) => page as Page;

// What address the render page is opened at, read off a stand-in page that
// stops at the first navigation. The address is the whole contract between
// this and the page: a parameter that does not reach it changes nothing.
async function addressFor(options: Partial<Parameters<typeof render>[1]> = {}) {
  let opened = '';
  const page = {
    on() {},
    off() {},
    async goto(url: string) {
      opened = url;
      throw new Error('stop here');
    },
  };
  await render(stand(page), { base: 'http://site', pathway: 'R-HSA-6805479', ...options }).catch(
    () => undefined
  );
  return new URL(opened);
}

describe('the render page address', () => {
  it("asks for a reaction's own layout when told to", async () => {
    // Renamed from `view` on one side only (#277), so the page never heard it:
    // every reaction figure came out as the whole pathway diagram around it.
    const url = await addressFor({ layout: 'reaction' });
    expect(url.searchParams.get('layout')).toBe('reaction');
  });

  it('passes the events to highlight, as one comma-separated list', async () => {
    // Java's exporter draws a subpathway as its parent's diagram with the
    // subpathway's reactions selected: sixteen of them for one.
    const url = await addressFor({ highlight: 'R-HSA-69608,R-HSA-69600' });
    expect(url.searchParams.get('highlight')).toBe('R-HSA-69608,R-HSA-69600');
    expect(url.searchParams.has('select')).toBe(false);
  });

  it('draws the diagram when no layout is asked for', async () => {
    const url = await addressFor({});
    expect(url.searchParams.has('layout')).toBe(false);
    expect(url.pathname).toBe('/PathwayBrowser/render/R-HSA-6805479');
  });

  it("names the overview's species, and leaves it out when none is asked for", async () => {
    const overview = await addressFor({ pathway: '', species: '10090' });
    expect(overview.pathname).toBe('/PathwayBrowser/render');
    expect(overview.searchParams.get('species')).toBe('10090');
    expect((await addressFor({ pathway: '' })).searchParams.has('species')).toBe(false);
  });
});

describe('a figure of another species', () => {
  it('is refused, not handed back as the one asked for', async () => {
    // What a site too old to know `species` does: it draws the default
    // species and reports none, with every sign of success.
    const page = (drew: string | undefined) => ({
      on() {},
      off() {},
      async goto() {},
      async waitForSelector() {
        return { async dispose() {} };
      },
      async evaluate() {
        return { ready: true, view: 'reacfoam', ...(drew ? { species: drew } : {}) };
      },
    });
    await expect(
      render(stand(page(undefined)), { base: 'http://site', species: '10090' })
    ).rejects.toThrow('asked for species 10090, the page drew one it did not name');
    await expect(
      render(stand(page('9606')), { base: 'http://site', species: '10090' })
    ).rejects.toThrow('asked for species 10090, the page drew 9606');
  });
});

describe("the release's files", () => {
  // A stand-in page that records its routes and stops at the first navigation.
  function routed() {
    const routes: { matcher: (url: URL) => boolean; handler: (route: Route) => Promise<void> }[] =
      [];
    let seen: typeof routes = [];
    const page = {
      on() {},
      off() {},
      async route(matcher: (url: URL) => boolean, handler: (route: Route) => Promise<void>) {
        routes.push({ matcher, handler });
      },
      async unroute(matcher: unknown, handler: unknown) {
        const i = routes.findIndex((r) => r.matcher === matcher && r.handler === handler);
        if (i >= 0) routes.splice(i, 1);
      },
      async goto() {
        seen = [...routes];
        throw new Error('stop here');
      },
    };
    return { page, routes, seen: () => seen };
  }

  it('are read from the folder while the page draws, and the route removed after', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'render-core-files-'));
    try {
      await mkdir(path.join(root, '98', 'diagram'), { recursive: true });
      await writeFile(path.join(root, '98', 'diagram', 'R-HSA-1.json'), '{"x":1}');
      const { page, routes, seen } = routed();
      await render(stand(page), { base: 'http://site', pathway: 'R-HSA-1', files: root }).catch(
        () => undefined
      );
      const [only] = seen();
      expect(seen()).toHaveLength(1);
      expect(only?.matcher(new URL('https://download.reactome.org/98/diagram/R-HSA-1.json'))).toBe(
        true
      );
      expect(only?.matcher(new URL('http://site/ContentService/data/database/version'))).toBe(
        false
      );
      const fulfilled: unknown[] = [];
      const route = (url: string) =>
        ({
          request: () => ({ url: () => url }),
          fulfill: async (answer: unknown) => void fulfilled.push(answer),
          continue: async () => void fulfilled.push('continued'),
        }) as unknown as Route;
      await only?.handler(route('https://download.reactome.org/98/diagram/R-HSA-1.json'));
      await only?.handler(route('https://download.reactome.org/98/diagram/R-HSA-2.json'));
      expect(fulfilled).toMatchObject([
        { status: 200, contentType: 'application/json' },
        { status: 404 },
      ]);
      expect(String((fulfilled[0] as { body: Buffer }).body)).toBe('{"x":1}');
      expect(routes).toHaveLength(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('a request answered after its render has ended is said, never thrown', async () => {
    // Playwright runs a route's handler itself: a rejection from it is unhandled and ends
    // the service, as a render that timed out while its file was being read once did.
    const root = await mkdtemp(path.join(tmpdir(), 'render-core-files-'));
    try {
      await mkdir(path.join(root, '98', 'diagram'), { recursive: true });
      await writeFile(path.join(root, '98', 'diagram', 'R-HSA-1.json'), '{"x":1}');
      const { page, seen } = routed();
      await render(stand(page), { base: 'http://site', pathway: 'R-HSA-1', files: root }).catch(
        () => undefined
      );
      const [only] = seen();
      const handled = {
        request: () => ({ url: () => 'https://download.reactome.org/98/diagram/R-HSA-1.json' }),
        fulfill: () => Promise.reject(new Error('route.fulfill: Route is already handled!')),
      } as unknown as Route;
      await expect(only?.handler(handled)).resolves.toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('are left to the download site when no folder is given', async () => {
    const { page, seen } = routed();
    await render(stand(page), { base: 'http://site', pathway: 'R-HSA-1' }).catch(() => undefined);
    expect(seen()).toHaveLength(0);
  });
});

describe('the licensed FoamTree (spec 038 T040)', () => {
  // A stand-in for the licensed build: the real one is never in this repository.
  const withFile = async (use: (file: string) => Promise<void>) => {
    const root = await mkdtemp(path.join(tmpdir(), 'render-core-foamtree-'));
    try {
      const file = path.join(root, 'foamtree.js');
      await writeFile(file, 'export class FoamTree {}\n');
      await use(file);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };

  // A stand-in page that records its routes and stops at the first navigation.
  function routed() {
    const routes: { matcher: (url: URL) => boolean; handler: (route: Route) => Promise<void> }[] =
      [];
    let seen: typeof routes = [];
    const page = {
      on() {},
      off() {},
      async route(matcher: (url: URL) => boolean, handler: (route: Route) => Promise<void>) {
        routes.push({ matcher, handler });
      },
      async unroute(matcher: unknown, handler: unknown) {
        const i = routes.findIndex((r) => r.matcher === matcher && r.handler === handler);
        if (i >= 0) routes.splice(i, 1);
      },
      async goto() {
        seen = [...routes];
        throw new Error('stop here');
      },
    };
    return { page, routes, seen: () => seen };
  }

  it('is answered from the file while the page draws, and the route removed after', () =>
    withFile(async (file) => {
      const { page, routes, seen } = routed();
      await render(stand(page), { base: 'http://site', foamtree: file }).catch(() => undefined);
      const [only] = seen();
      expect(seen()).toHaveLength(1);
      expect(only?.matcher(new URL('http://site/reacfoam/foamtree-licensed.js'))).toBe(true);
      expect(only?.matcher(new URL('http://site/PathwayBrowser/render'))).toBe(false);
      const fulfilled: { status: number; body: Buffer }[] = [];
      await only?.handler({
        fulfill: async (answer: { status: number; body: Buffer }) => void fulfilled.push(answer),
      } as unknown as Route);
      expect(fulfilled).toMatchObject([{ status: 200 }]);
      expect(String(fulfilled[0]?.body)).toBe('export class FoamTree {}\n');
      expect(routes).toHaveLength(0);
    }));

  it('is left to the site when the server has none: its 404 is the public build', async () => {
    const { page, seen } = routed();
    await render(stand(page), { base: 'http://site' }).catch(() => undefined);
    expect(seen()).toHaveLength(0);
  });

  // A page that drew the overview with the build `drew` names (null: none
  // said): its state, then its SVG, then whether it can be moved on.
  const overview = (drew: string | null) => {
    const answers: unknown[] = [
      { ready: true, view: 'reacfoam', groups: 2400 },
      `<svg>${' '.repeat(4_000_000)}</svg>`,
      true,
    ];
    return {
      on() {},
      off() {},
      async route() {},
      async unroute() {},
      async goto() {},
      async waitForSelector() {
        return { async dispose() {} };
      },
      async evaluate(_: unknown, selector?: string) {
        if (selector === 'cr-render cr-reacfoam') return drew;
        return answers.shift();
      },
    };
  };

  it('says an overview drawn with the public build as a problem, and goes on to export it', () =>
    withFile(async (file) => {
      // The figure is answered, logo and all; the problem keeps it out of the
      // cache (service.ts, keep) and has its page replaced (pages.ts, verdict).
      for (const [drew, said] of [
        ['public', 'public'],
        [null, 'unknown'],
      ] as const) {
        const { bytes, problems, movable } = await render(stand(overview(drew)), {
          base: 'http://site',
          foamtree: file,
        });
        expect(bytes.length).toBeGreaterThan(0);
        expect(problems).toEqual([`${UNLICENSED}the overview was drawn with the ${said} build`]);
        expect(drewUnlicensed(problems)).toBe(true);
        expect(verdict({ movable, problems })).toBe('failure');
      }
    }));

  it('says nothing of an overview drawn with the licensed build', () =>
    withFile(async (file) => {
      const { problems, movable } = await render(stand(overview('licensed')), {
        base: 'http://site',
        foamtree: file,
      });
      expect(problems).toEqual([]);
      expect(verdict({ movable, problems })).toBe('hold');
    }));

  it('asks nothing of a server without one: the public build is all it has', async () => {
    const { problems } = await render(stand(overview('public')), { base: 'http://site' });
    expect(problems).toEqual([]);
  });
});

describe('a held page (spec 018)', () => {
  // A stand-in page that records how it was moved, waited on and let go of, and
  // stops the render where the page reports its state.
  function held(moves: boolean) {
    const seen = { goto: 0, moved: [] as unknown[], selector: '', disposed: 0 };
    const page = {
      on() {},
      off() {},
      async goto() {
        seen.goto++;
      },
      async evaluate(_: unknown, arg?: unknown) {
        if (arg !== undefined) {
          seen.moved.push(arg);
          return moves;
        }
        return { ready: false, error: 'stopped here' };
      },
      async waitForSelector(selector: string) {
        seen.selector = selector;
        return {
          async dispose() {
            seen.disposed++;
          },
        };
      },
    };
    return { page, seen };
  }

  it('is moved inside the app to the same address, and waits for its own host', async () => {
    const { page, seen } = held(true);
    await expect(
      render(stand(page), {
        base: 'http://site/',
        pathway: 'R-HSA-1',
        dark: true,
        nav: 'figure-7',
      })
    ).rejects.toThrow('stopped here');
    expect(seen.goto, 'not loaded again').toBe(0);
    expect(seen.moved).toEqual([['/PathwayBrowser/render/R-HSA-1?dark=true', 'figure-7']]);
    // Any other host is a previous figure's.
    expect(seen.selector).toBe(
      'cr-render[data-render-nav="figure-7"][data-render-ready="true"], ' +
        'cr-render[data-render-nav="figure-7"][data-render-error]'
    );
  });

  it('lets go of the ready host, which otherwise keeps every figure the page drew', async () => {
    const moved = held(true);
    await render(stand(moved.page), { base: 'http://site', nav: 'figure-1' }).catch(() => {});
    expect(moved.seen.disposed).toBe(1);
    const loaded = held(true);
    await render(stand(loaded.page), { base: 'http://site' }).catch(() => {});
    expect(loaded.seen.goto, 'a page without a move id is loaded').toBe(1);
    expect(loaded.seen.disposed).toBe(1);
  });

  it('is not moved again after a PDF, though the window still holds __renderNavigate (T014)', async () => {
    // A PDF is printed from the SVG put in the page's place (setContent). That
    // replaces the document, not the window: Chromium keeps the window's
    // globals, `__renderNavigate` among them, so asking the window whether the
    // page can move said yes. The next figure was moved into a router with no
    // document to draw in and timed out (spec 018 T009: svg, pdf, svg on one
    // held page answered 200, 200, 500).
    const drawn = async (format: 'svg' | 'pdf') => {
      const seen = { setContent: 0 };
      const page = {
        on() {},
        off() {},
        async evaluate(script: () => unknown, arg?: unknown) {
          const text = String(script);
          if (arg !== undefined) return true; // the move
          if (text.includes('__renderState')) return { ready: true, view: 'reaction' };
          if (text.includes('__renderExport'))
            return `<svg width="10" height="10">${'x'.repeat(6000)}</svg>`;
          // The window's globals outlive setContent, as in Chromium.
          if (text.includes('__renderNavigate')) return true;
          return undefined;
        },
        async waitForSelector() {
          return { async dispose() {} };
        },
        async setContent() {
          seen.setContent++;
        },
        async pdf() {
          return Buffer.alloc(6000);
        },
      };
      const result = await render(stand(page), {
        base: 'http://site',
        pathway: 'R-HSA-1',
        layout: 'reaction',
        format,
        nav: 'figure-1',
      });
      return { movable: result.movable, setContent: seen.setContent };
    };
    expect(await drawn('svg')).toEqual({ movable: true, setContent: 0 });
    expect(await drawn('pdf')).toEqual({ movable: false, setContent: 1 });
  });

  it('fails, rather than wait, when the page will not move', async () => {
    const { page, seen } = held(false);
    await expect(
      render(stand(page), { base: 'http://site', pathway: 'R-HSA-1', nav: 'figure-1' })
    ).rejects.toThrow('the render page would not move to /PathwayBrowser/render/R-HSA-1');
    expect(seen.selector, 'no wait for a figure that is not coming').toBe('');
  });
});

describe("what a figure's page reported (spec 018 T015)", () => {
  // A stand-in page that draws an SVG and, while it draws, says what it is given to.
  function saying(said: { console?: { type: string; text: string }[]; thrown?: string[] }) {
    const listeners = new Map<string, (event: unknown) => void>();
    const message = ({ type, text }: { type: string; text: string }) => ({
      type: () => type,
      text: () => text,
    });
    const page = {
      on(event: string, listener: (event: unknown) => void) {
        listeners.set(event, listener);
      },
      off(event: string) {
        listeners.delete(event);
      },
      async goto() {
        for (const one of said.console ?? []) listeners.get('console')?.(message(one));
        for (const one of said.thrown ?? []) listeners.get('pageerror')?.(new TypeError(one));
      },
      async evaluate(script: () => unknown) {
        const text = String(script);
        if (text.includes('__renderState')) return { ready: true, view: 'reaction' };
        if (text.includes('__renderExport'))
          return `<svg width="10" height="10">${'x'.repeat(6000)}</svg>`;
        if (text.includes('__renderNavigate')) return true;
        return undefined;
      },
      async waitForSelector() {
        return { async dispose() {} };
      },
    };
    return render(stand(page), { base: 'http://site', pathway: 'R-HSA-1', layout: 'reaction' });
  }

  it('holds the page after console errors, which a fresh page logs too', async () => {
    const result = await saying({
      console: [
        {
          type: 'error',
          text: 'Failed to load resource: the server responded with a status of 404 ()',
        },
        { type: 'error', text: 'Missing graph data for node:  4 .' },
        { type: 'warning', text: 'not a problem' },
      ],
    });
    expect(result.problems, 'still said, for the log line').toHaveLength(2);
    expect(verdict(result)).toBe('hold');
  });

  it('replaces the page after an error thrown in it', async () => {
    const result = await saying({
      console: [{ type: 'error', text: 'Missing graph data for node:  4 .' }],
      thrown: ['x is undefined'],
    });
    expect(result.problems).toEqual([
      'console: Missing graph data for node:  4 .',
      'TypeError: x is undefined',
    ]);
    expect(verdict(result)).toBe('failure');
  });
});

describe("a page's failure, answered by its kind (spec 018 T017)", () => {
  // A stand-in page that loads and reports the state it is given.
  async function failureOf(state: object) {
    const page = {
      on() {},
      off() {},
      async goto() {},
      async evaluate() {
        return state;
      },
      async waitForSelector() {
        return { async dispose() {} };
      },
    };
    return render(stand(page), { base: 'http://site', pathway: 'R-HSA-5357769' }).then(
      () => undefined,
      (thrown: unknown) => thrown
    );
  }

  it('answers a pathway the content service could not read as a 502, not as missing', async () => {
    const error = 'could not read pathway R-HSA-5357769: 504 Gateway Timeout';
    expect(await failureOf({ ready: false, error, failure: 'unreadable' })).toMatchObject({
      message: error,
      status: 502,
    });
  });

  it('answers a pathway the content service says is not there as a 404', async () => {
    const error = 'no pathway found for R-HSA-5357769';
    expect(await failureOf({ ready: false, error, failure: 'not-found' })).toMatchObject({
      message: error,
      status: 404,
    });
  });

  it("leaves any other failure the page's own, a 500", async () => {
    const thrown = await failureOf({ ready: false, error: 'nothing drawn within 60s' });
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).not.toHaveProperty('status');
  });
});

describe('a held page is moved to the address as the app routes it (review of 20 Nov)', () => {
  it('reads the path and query from the address, whatever the base was spelt as', () => {
    const to = '/PathwayBrowser/render/R-HSA-1?select=R-HSA-2';
    expect(inAppAddress(`http://host:4200${to}`, 'http://host:4200')).toBe(to);
    // a default port the URL drops: cut by the base's length, this lost three characters
    expect(inAppAddress(`http://host${to}`, 'http://host:80')).toBe(to);
    expect(inAppAddress(`http://host:4200${to}`, 'http://host:4200/')).toBe(to);
  });

  it('takes off a base path of its own', () => {
    expect(
      inAppAddress('http://host/site/PathwayBrowser/render/R-HSA-1', 'http://host/site/')
    ).toBe('/PathwayBrowser/render/R-HSA-1');
  });
});

describe('a PNG or JPEG fitted to maxSize (spec 038 T020, research R8)', () => {
  /** A PNG header saying width × height, padded past the size floor. */
  const png = (width: number, height: number) => {
    const bytes = Buffer.alloc(6000);
    bytes.writeUInt32BE(0x89504e47, 0);
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    return bytes;
  };

  /**
   * A stand-in page that has drawn a 6000 × 3000 diagram (at scale 1), and
   * records the scales it is asked to draw at. `sized` is whether it can say
   * its size first, as a site built before size() cannot.
   */
  function drawn(sized: boolean) {
    const scales: number[] = [];
    const page = {
      on() {},
      off() {},
      async goto() {},
      async waitForSelector() {
        return { async dispose() {} };
      },
      async evaluate(fn: () => unknown, arg?: unknown) {
        if (Array.isArray(arg)) {
          const at = arg[0] as number;
          scales.push(at);
          const bytes = png(Math.floor(6000 * at), Math.floor(3000 * at));
          return `data:image/png;base64,${bytes.toString('base64')}`;
        }
        const code = String(fn);
        if (code.includes('size')) return sized ? { width: 6000, height: 3000 } : undefined;
        if (code.includes('__renderNavigate')) return false;
        return { ready: true, error: null, view: 'diagram' };
      },
    };
    return { page, scales };
  }

  it('draws once, at the scale that makes the longest side maxSize', async () => {
    const { page, scales } = drawn(true);
    const { bytes, state } = await render(stand(page), {
      base: 'http://site',
      format: 'png',
      maxSize: 1200,
    });
    expect(scales).toEqual([0.2]);
    expect(rasterSize(bytes)).toEqual([1200, 600]);
    expect(state.size).toBe('1200x600');
  });

  it('draws as before without maxSize, at the scale asked for', async () => {
    const { page, scales } = drawn(true);
    await render(stand(page), { base: 'http://site', format: 'jpeg', scale: 1 });
    expect(scales).toEqual([1]);
  });

  it('measures and draws again on a site that cannot say its size', async () => {
    const { page, scales } = drawn(false);
    const { bytes } = await render(stand(page), {
      base: 'http://site',
      format: 'png',
      maxSize: 1200,
    });
    expect(scales).toEqual([2, 0.2]);
    expect(rasterSize(bytes)).toEqual([1200, 600]);
  });

  it('never draws larger than asked: a small picture keeps its scale', () => {
    expect(fitScale(2, 1200, { width: 400, height: 300 })).toBe(2);
    expect(fitScale(2, 1200, { width: 1600, height: 1000 })).toBe(0.75);
    expect(fitScale(2, 1200, { width: 500, height: 1500 })).toBe(0.8);
    expect(fitScale(2, 0, { width: 6000, height: 3000 })).toBe(2);
    expect(fitScale(2, 1200, null)).toBe(2);
  });

  it("reads a PNG's and a JPEG's size from their headers", () => {
    expect(rasterSize(png(1200, 750))).toEqual([1200, 750]);
    // SOI, an APP0 segment of 16 bytes, then SOF0: precision, height, width.
    const jpeg = Buffer.from([
      0xff,
      0xd8,
      0xff,
      0xe0,
      0x00,
      0x10,
      ...Array<number>(14).fill(0),
      0xff,
      0xc0,
      0x00,
      0x11,
      0x08,
      0x02,
      0xee,
      0x04,
      0xb0,
      ...Array<number>(12).fill(0),
    ]);
    expect(rasterSize(jpeg)).toEqual([1200, 750]);
    expect(rasterSize(Buffer.from('<svg/>'))).toBeNull();
  });
});

describe('a small figure, judged by what was drawn rather than its size', () => {
  // A reaction of two boxes and an arrow, as the render page drew it at scale
  // 0.325 (quality 2): a real picture of 4105 bytes, once refused as "too small
  // to be a real render" and answered 500.
  const reaction = () =>
    readFile(path.join(import.meta.dirname, 'fixtures/reaction-R-DRE-8985943-quality-2.png'));

  /** A stand-in page that has drawn `state` and exports `exported` in any format. */
  function exporting(state: object, exported: string | Buffer) {
    return {
      on() {},
      off() {},
      async goto() {},
      async waitForSelector() {
        return { async dispose() {} };
      },
      async evaluate(fn: () => unknown, arg?: unknown) {
        // A raster, asked for by its scale and format.
        if (Array.isArray(arg)) {
          return `data:image/png;base64,${Buffer.from(exported).toString('base64')}`;
        }
        const code = String(fn);
        if (code.includes('__renderExport.svg')) return String(exported);
        if (code.includes('__renderNavigate')) return false;
        return { ready: true, error: null, build: null, ...state };
      },
    };
  }

  const drawnReaction = { view: 'reaction', instances: 1, elements: 7, pathway: 'R-DRE-8985943' };

  it('is answered when the page drew elements, however few the bytes', async () => {
    const bytes = await reaction();
    expect(bytes.length).toBe(4105);
    const { bytes: answered, state } = await render(stand(exporting(drawnReaction, bytes)), {
      base: 'http://site',
      pathway: 'R-DRE-8985943',
      layout: 'reaction',
      format: 'png',
      scale: 0.325,
    });
    expect(answered.equals(bytes)).toBe(true);
    expect(state.elements).toBe(7);
  });

  it('has a floor below any real picture, in every format, once something is drawn', () => {
    const illustration = { view: 'ehld', nodes: 120 };
    // The smallest the reaction above comes to, at quality 1, is a 2288-byte GIF.
    for (const format of FORMATS.filter((f) => f !== 'pptx')) {
      expect(sizeFloor(format, drawnReaction)).toBeLessThanOrEqual(1000);
      expect(sizeFloor(format, illustration)).toBeLessThanOrEqual(1000);
    }
    // A package's own boilerplate is around 4.9KB, below which it is cut off.
    expect(sizeFloor('pptx', drawnReaction)).toBe(10_000);
    expect(sizeFloor('pptx', { ...drawnReaction, shapes: 12 })).toBe(4000);
  });

  it('still refuses a file cut off on its way out of a drawn page', async () => {
    const cut = (await reaction()).subarray(0, 60);
    await expect(
      render(stand(exporting(drawnReaction, cut)), { base: 'http://site', format: 'png' })
    ).rejects.toThrow('png came out at 60 bytes, too small to be a real render');
  });

  it('keeps the old floor where the page reports nothing drawn', () => {
    // A site built before the counts, or a view with none of them.
    expect(sizeFloor('png', {})).toBe(5000);
    expect(sizeFloor('png', { view: 'reaction', elements: 0 })).toBe(5000);
    expect(sizeFloor('svg', { view: 'diagram' })).toBe(2000);
  });

  // The blank renders the floor was set against (README, "Two traps in the
  // genome-wide view"): both came from an overview holding all its groups.
  const overview = { view: 'reacfoam', groups: 2400, box: [1600, 1000], species: '9606' };

  it("refuses the overview's blob URL handed over as its SVG", async () => {
    const blobUrl = 'blob:http://site/4f1c1a7e-1b2d-4c4e-9b8a-0c7d2e5f6a10';
    const thrown: unknown = await render(stand(exporting(overview, blobUrl)), {
      base: 'http://site',
      format: 'svg',
    }).catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toMatch(/^svg came out at \d+ bytes, too small/);
    // The service's own fault, not a failure of anything it depends on: a 500.
    expect(thrown).not.toHaveProperty('status');
  });

  it('refuses an overview exported before FoamTree laid it out, an SVG of zero width', async () => {
    const empty =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" viewBox="0 0 0 0">' +
      '<rect width="100%" height="100%" fill="#ffffff"/></svg>';
    await expect(
      render(stand(exporting(overview, empty)), { base: 'http://site', format: 'svg' })
    ).rejects.toThrow(/too small to be a real render \(expected at least 2000\)/);
    expect(sizeFloor('png', overview)).toBe(5000);
  });
});
