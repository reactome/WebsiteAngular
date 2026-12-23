// @vitest-environment node
//
// The first test that executes a service request handler.
//
// That it is the first is the point. `repeated` was used in the handler and
// never imported, so every render 500'd with a ReferenceError -- and types,
// lint, dead-code, format and 380 unit tests all reported green, because
// nothing in the suite had ever run one of these requests. Linting tools/ now
// catches an undefined name; this catches a handler that throws for any other
// reason.
//
// No browser and no network: every assertion below is answered before the
// service would reach for either.
import { describe, expect, it, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { RenderHealth, RenderRefusal } from '../../projects/contract/render.ts';
import { UNLICENSED } from './foamtree.ts';
import {
  app,
  cacheKey,
  describePathway,
  httpError,
  isModule,
  publicMessage,
  statusOf,
} from './service.ts';

let base: string;
let server: Server;

/** /health's fields before spec 018, in the order it answers them. */
const EVERY_FIELD = [
  'ok',
  'build',
  'modules',
  'base',
  'cache',
  'cacheKey',
  'files',
  'outside',
  'active',
  'waiting',
  'served',
  'hits',
  'rendered',
  'failed',
  'rejected',
  'evicted',
];

/** The port a server listening on loopback was given. */
const portOf = (listening: Server): number => {
  const address = listening.address();
  if (address === null || typeof address === 'string') throw new Error('not listening on a port');
  return address.port;
};

/** The service's JSON answers: /health's, or a refusal's. */
type Answer = Partial<RenderHealth & RenderRefusal>;
const json = async (response: Response) => (await response.json()) as Answer;

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${portOf(server)}`;
});

afterAll(() => new Promise((resolve) => server.close(resolve)));

describe('/health', () => {
  it('answers, which is the assertion that was missing', async () => {
    const response = await fetch(`${base}/health`);
    expect(response.status).toBe(200);
    expect((await json(response)).ok).toBe(true);
  });

  it('says which code is running, so a stale container can be spotted', async () => {
    // The image bakes the modules in, so building is a separate act from
    // merging. Without this the only way to tell what a container was running
    // was to read the source on disk -- the CLI's copy, which always agrees
    // with you.
    const body = await json(await fetch(`${base}/health`));
    expect(body.build, 'a fingerprint of its own modules').toMatch(/^[0-9a-f]{12}$/);
    expect(body.modules, 'the number of modules hashed').toBeGreaterThan(1);
  });
});

describe('/health with RENDER_REUSE unset (spec 018 T009)', () => {
  it('says pages are held: reuse is the default since T009', async () => {
    const body = await json(await fetch(`${base}/health`));
    expect(body.reuse).toBe(true);
  });

  it("answers the page's requests to other hosts itself, by default (T018)", async () => {
    const body = await json(await fetch(`${base}/health`));
    expect(body.outside).toEqual({ local: true, answered: 0, fetched: 0 });
  });
});

describe('/health with RENDER_REUSE=off (spec 018)', () => {
  // A service loaded with reuse off (the setting is read when the module is).
  let offBase: string;
  let offServer: Server;

  beforeAll(async () => {
    const before = process.env['RENDER_REUSE'];
    process.env['RENDER_REUSE'] = 'off';
    vi.resetModules();
    try {
      const fresh = await import('./service.ts');
      await new Promise<void>((resolve) => {
        offServer = fresh.app.listen(0, '127.0.0.1', () => resolve());
      });
    } finally {
      if (before === undefined) delete process.env['RENDER_REUSE'];
      else process.env['RENDER_REUSE'] = before;
    }
    offBase = `http://127.0.0.1:${portOf(offServer)}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => offServer.close(resolve));
  });

  it('says pages are not held, and counts no reuse', async () => {
    // reuse-compare reads this before trusting a run as fresh or reused: a
    // "reused" run on fresh pages would pass without testing anything.
    const body = await json(await fetch(`${offBase}/health`));
    expect(body.reuse).toBe(false);
    expect('reused' in body).toBe(false);
  });

  it("answers the fields it always has, and none of the held pages' (contracts/health.md)", async () => {
    // pdf-export and the deploy checks read this answer: reuse off, it is
    // what it was before spec 018 with `reuse` added, and nothing else.
    const body = await json(await fetch(`${offBase}/health`));
    expect(Object.keys(body)).toEqual([...EVERY_FIELD, 'reuse']);
  });
});

describe('/health with RENDER_REUSE=on (spec 018 T008, contracts/health.md)', () => {
  // A second service, loaded with reuse on (the setting is read when the
  // module is), against a stand-in site whose render page names its build.
  // No figure is drawn, so no browser is started.
  let reuseBase: string;
  let reuseServer: Server;
  let site: Server;
  let siteReads = 0;

  beforeAll(async () => {
    site = createServer((req, res) => {
      if (req.url === '/PathwayBrowser/render') siteReads++;
      res.setHeader('content-type', 'text/html');
      res.end(
        '<html><body><cr-render></cr-render><script src="main-T008ABCD.js" type="module"></script></body></html>'
      );
    });
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    const before = { reuse: process.env['RENDER_REUSE'], base: process.env['RENDER_BASE'] };
    process.env['RENDER_REUSE'] = 'on';
    process.env['RENDER_BASE'] = `http://127.0.0.1:${portOf(site)}`;
    vi.resetModules();
    try {
      const reusing = await import('./service.ts');
      await new Promise<void>((resolve) => {
        reuseServer = reusing.app.listen(0, '127.0.0.1', () => resolve());
      });
    } finally {
      for (const [name, value] of [
        ['RENDER_REUSE', before.reuse],
        ['RENDER_BASE', before.base],
      ] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
    reuseBase = `http://127.0.0.1:${portOf(reuseServer)}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => reuseServer.close(resolve));
    await new Promise((resolve) => site.close(resolve));
  });

  const health = async () => json(await fetch(`${reuseBase}/health`));

  it("keeps every field it always had, and adds the held pages' after them", async () => {
    const body = await health();
    expect(Object.keys(body)).toEqual([
      ...EVERY_FIELD,
      'reuse',
      'reused',
      'pages',
      'replaced',
      'site',
    ]);
    expect(body.reuse).toBe(true);
  });

  it('counts nothing before a figure is drawn', async () => {
    const body = await health();
    expect(body.reused, 'figures drawn on a held page').toBe(0);
    expect(body.pages, 'pages held now').toBe(0);
    expect(body.replaced, 'pages closed, by why').toEqual({
      failure: 0,
      browser: 0,
      count: 0,
      memory: 0,
      build: 0,
    });
  });

  it("names the site's build, read from the site at most once a minute", async () => {
    // The first answer may come before the read it starts has; it is never
    // waited on, so health answers whatever the site is doing.
    let body = await health();
    for (let at = 0; body.site !== 'main-T008ABCD.js' && at < 100; at++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      body = await health();
    }
    expect(body.site).toBe('main-T008ABCD.js');
    expect(siteReads, 'one read, however often health is asked').toBe(1);
  });
});

describe('the cache key', () => {
  const figure = {
    pathway: 'R-HSA-69620',
    format: 'svg',
    token: '',
    scale: 2,
    subpathways: true,
    delay: 1000,
    maxSize: 0,
    dark: false,
    select: '',
    layout: '',
    highlight: '',
  };

  it('keeps fields apart, which joining them with spaces did not', () => {
    // Joined with spaces, layout 'a b' and layout 'a' with highlight 'b' were
    // one string -- one key -- so either figure could be served for the other.
    expect(cacheKey({ ...figure, layout: 'a b' })).not.toBe(
      cacheKey({ ...figure, layout: 'a', highlight: 'b' })
    );
  });

  it("tells species' overviews apart, and leaves every figure without one where it was", () => {
    const overview = { ...figure, pathway: '' };
    expect(cacheKey({ ...overview, species: '10090' })).not.toBe(cacheKey(overview));
    expect(cacheKey({ ...overview, species: '' })).toBe(cacheKey(overview));
  });
});

describe('a service with the licensed FoamTree (spec 038 T040)', () => {
  // A service loaded with RENDER_FOAMTREE set (it is read when the module is),
  // naming a stand-in: the licensed build is never in this repository.
  const figure = {
    pathway: 'R-HSA-69620',
    format: 'png',
    token: '',
    scale: 2,
    subpathways: true,
    delay: 1000,
    maxSize: 0,
    dark: false,
    select: '',
    layout: '',
    highlight: '',
  };
  const overview = { ...figure, pathway: '' };
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'render-service-foamtree-'));
    await writeFile(path.join(root, 'foamtree.js'), 'export class FoamTree {}\n');
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  /** The service as started with RENDER_FOAMTREE=`file`, and its cache in `cache`. */
  async function serviceWith(file: string, cache = path.join(root, 'cache')) {
    const settings = { RENDER_FOAMTREE: file, RENDER_CACHE: cache };
    const before = Object.fromEntries(
      Object.keys(settings).map((name) => [name, process.env[name]])
    );
    Object.assign(process.env, settings);
    vi.resetModules();
    try {
      return await import('./service.ts');
    } finally {
      for (const [name, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  }

  it('answers an overview drawn with the public build but never keeps it, and says why', async () => {
    const cache = path.join(root, 'kept');
    const { keep } = await serviceWith(path.join(root, 'foamtree.js'), cache);
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const unlicensed = [`${UNLICENSED}the overview was drawn with the public build`];
      expect(await keep('a', 'png', Buffer.from('logo'), unlicensed)).toBe(false);
      expect(existsSync(path.join(cache, 'a.png'))).toBe(false);
      expect(said).toHaveBeenCalledWith(expect.stringContaining('not cached: a.png'));
      // Any other figure, problems or none, is kept as before.
      expect(await keep('b', 'png', Buffer.from('fine'), [])).toBe(true);
      expect(existsSync(path.join(cache, 'b.png'))).toBe(true);
    } finally {
      said.mockRestore();
    }
  });

  it('draws every figure with the file', async () => {
    const file = path.join(root, 'foamtree.js');
    expect((await serviceWith(file)).renderSettings).toMatchObject({ foamtree: file });
  });

  it('draws with the public build when the file is not there, as before', async () => {
    const { renderSettings } = await serviceWith(path.join(root, 'missing.js'));
    expect('foamtree' in renderSettings).toBe(false);
  });

  it("gives an overview drawn with it a key of its own, never the public build's", async () => {
    const licensed = (await serviceWith(path.join(root, 'foamtree.js'))).cacheKey;
    expect(licensed(overview)).not.toBe(cacheKey(overview));
    expect(licensed({ ...overview, species: '10090' })).not.toBe(
      cacheKey({ ...overview, species: '10090' })
    );
  });

  it('leaves every figure that is not an overview where it was', async () => {
    const licensed = (await serviceWith(path.join(root, 'foamtree.js'))).cacheKey;
    expect(licensed(figure)).toBe(cacheKey(figure));
  });

  it('gives the overviews of another licensed build keys of their own, and the same build the same', async () => {
    // A file replaced by a new FoamTree version: its overviews are drawn again
    // after the restart, with nothing else to change.
    const other = path.join(root, 'other.js');
    const copy = path.join(root, 'copy.js');
    await writeFile(other, 'export class FoamTree { version = 2 }\n');
    await writeFile(copy, 'export class FoamTree {}\n');
    const first = (await serviceWith(path.join(root, 'foamtree.js'))).cacheKey;
    const second = (await serviceWith(other)).cacheKey;
    const same = (await serviceWith(copy)).cacheKey;
    expect(second(overview)).not.toBe(first(overview));
    expect(same(overview)).toBe(first(overview));
    // Diagrams and illustrations draw no FoamTree: their keys stay.
    expect(second(figure)).toBe(first(figure));
    expect(second(figure)).toBe(cacheKey(figure));
  });

  it('leaves the overview where it was when the file is not there', async () => {
    const none = (await serviceWith(path.join(root, 'missing.js'))).cacheKey;
    expect(none(overview)).toBe(cacheKey(overview));
  });
});

describe("a figure's caching label (spec 038 T020)", () => {
  // Answered before anything is drawn: the ETag is the cache key, so a
  // conditional request for the figure is a 304 with no browser or network.
  const card = {
    pathway: 'R-HSA-69620',
    format: 'png',
    token: '',
    scale: 2,
    subpathways: true,
    delay: 1000,
    maxSize: 1200,
    dark: false,
    select: '',
    layout: '',
    highlight: '',
  };

  it("keeps a pathway's card at the edge, and every other figure private", async () => {
    const asked = async (query: string, key: object) => {
      const response = await fetch(`${base}/render/R-HSA-69620.png${query}`, {
        headers: { 'If-None-Match': `"${cacheKey({ ...card, ...key })}"` },
      });
      expect(response.status, query).toBe(304);
      return response.headers.get('Cache-Control');
    };
    expect(await asked('?maxSize=1200', {})).toBe('public, max-age=3600, s-maxage=31536000');
    expect(await asked('', { maxSize: 0 })).toBe('private, no-cache');
    expect(await asked('?maxSize=1200&scale=1', { scale: 1 })).toBe('private, no-cache');
  });
});

describe('the cache key of a fitted card (spec 038 T020)', () => {
  // Pinned from the key before T020, with RENDER_CACHE_KEY and RENDER_FILES
  // unset: a figure T020 did not change keeps its key, and so its cached file.
  const card = {
    pathway: 'R-HSA-69620',
    format: 'png',
    token: '',
    scale: 2,
    subpathways: true,
    delay: 1000,
    maxSize: 0,
    dark: false,
    select: '',
    layout: '',
    highlight: '',
  };
  const salted = Boolean(process.env['RENDER_CACHE_KEY'] || process.env['RENDER_FILES']);

  it.skipIf(salted)('keeps the key of every figure it did not fit', () => {
    expect(cacheKey(card)).toBe('6f13d2b92b75c2981060dfe53a1fbf226bfcdb6ad759b748771c49035ce84e51');
    // An SVG takes no fitting: maxSize changes nothing of it here.
    expect(cacheKey({ ...card, format: 'svg', maxSize: 1200 })).toBe(
      '68d27431a1807713f53772a1a1d71878fb6b3776d53604e6bb62320a1fdb08cf'
    );
  });

  it.skipIf(salted)(
    'gives a fitted PNG or JPEG a key of its own, not the one drawn at full size',
    () => {
      const fitted = cacheKey({ ...card, maxSize: 1200 });
      // The same parameters' key before T020, when the PNG was drawn at full size.
      expect(fitted).not.toBe('0000c76ab572a7ecf2c3fc40c642a0533e19f6b38ca178a1134f501a7816c623');
      expect(fitted).not.toBe(cacheKey(card));
      expect(cacheKey({ ...card, format: 'jpeg', maxSize: 1200 })).not.toBe(
        cacheKey({ ...card, format: 'jpeg' })
      );
    }
  );
});

describe('an error never gets the public label (spec 038 T020)', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => vi.unstubAllGlobals());
  /** The content service, answering every object as `status`. */
  const contentAnswers = (status: number) =>
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.startsWith(base)) return realFetch(input, init);
      return new Response('{"code":404,"reason":"Not Found"}', { status });
    });

  it("answers a card's address for a pathway there is not with no public label", async () => {
    contentAnswers(404);
    for (const format of ['png', 'jpeg']) {
      const response = await fetch(`${base}/render/R-HSA-99999999.${format}?maxSize=1200`);
      expect(response.status, format).toBe(404);
      expect(response.headers.get('Cache-Control') ?? '', format).not.toContain('public');
    }
  });

  it('refuses a maxSize of a few pixels with a 400, before anything is drawn', async () => {
    contentAnswers(404);
    for (const format of ['png', 'jpeg']) {
      const response = await fetch(`${base}/render/R-HSA-1.${format}?maxSize=1`);
      expect([format, response.status, await response.json()]).toEqual([
        format,
        400,
        {
          error: '"maxSize" must be 0 or a number between 200 and 8000',
          canonical: `/render/R-HSA-1.${format}`,
        },
      ]);
    }
  });

  it('marks every refusal no-store', async () => {
    contentAnswers(404);
    for (const [address, status] of [
      ['/render/R-HSA-99999999.png?maxSize=1200', 404],
      ['/render/R-HSA-1.png?maxSize=1200&bogus=1', 400],
      ['/render/..%2Fx.png?maxSize=1200', 404],
      ['/render/R-HSA-1.tiff?maxSize=1200', 400],
      ['/render/icon/R-HSA-1.png', 404],
    ] as const) {
      const response = await fetch(`${base}${address}`);
      expect([address, response.status]).toEqual([address, status]);
      expect([address, response.headers.get('Cache-Control')]).toEqual([address, 'no-store']);
    }
  });
});

describe('the request handler runs at all', () => {
  it('refuses a name that is not an identifier before anything is asked of the content service', async () => {
    // Express decodes the name: %2F and %3F would reach the content service's
    // path and the render page's query (review of 20 Nov)
    const fetched = vi.spyOn(globalThis, 'fetch');
    try {
      for (const name of ['..%2F..%2Fsecret', 'R-HSA-1%3Fselect%3DR-HSA-2', '..', 'a%20b']) {
        const response = await fetch(`${base}/render/${name}.svg`);
        expect(response.status, name).toBe(404);
        expect((await json(response)).error, name).toMatch(/^no such pathway: /);
      }
      // only the test's own requests: the handler fetched nothing
      expect(fetched.mock.calls.every(([url]) => String(url).startsWith(base))).toBe(true);
    } finally {
      fetched.mockRestore();
    }
  });

  it('refuses an unknown parameter instead of throwing', async () => {
    const response = await fetch(`${base}/render/R-HSA-109606.png?bogus=1`);
    expect(response.status).toBe(400);
    const body = await json(response);
    expect(body.error).toContain('bogus');
    expect(body.canonical).toBe('/render/R-HSA-109606.png');
  });

  it('names a bracketed parameter by its name, as the extended query parser reads it', async () => {
    // Express 5's default parser keeps `x[y]` as one key; this service keeps
    // Express 4's, which reads it as `x` holding `{ y }` (spec 014 R7).
    const response = await fetch(`${base}/render/R-HSA-109606.png?x[y]=1`);
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toBe('unknown parameter "x"');
  });

  it('refuses a repeated parameter, the case that was throwing', async () => {
    const response = await fetch(`${base}/render/R-HSA-109606.png?token=a&token=b`);
    expect(response.status).toBe(400);
    expect((await json(response)).error).toContain('more than once');
  });

  it('refuses a bracketed token, which drew the figure without its overlay', async () => {
    const response = await fetch(`${base}/render/R-HSA-109606.png?token[a]=ABC&scale=1`);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: '"token" given with brackets; send it as token=…',
      canonical: '/render/R-HSA-109606.png?scale=1',
    });
  });

  it('refuses a value outside its range', async () => {
    const response = await fetch(`${base}/render/R-HSA-109606.png?scale=4`);
    expect(response.status).toBe(400);
    expect((await json(response)).error).toContain('scale');
  });

  it('refuses select and highlight together, which ask for two different figures', async () => {
    // select frames the figure on one event; highlight marks events on the whole
    // diagram, as Java's exporter draws a selection.
    const response = await fetch(
      `${base}/render/R-HSA-69620.svg?select=R-HSA-69608&highlight=R-HSA-69608`
    );
    expect(response.status).toBe(400);
    expect((await json(response)).error).toContain(
      '"select" and "highlight" cannot be used together'
    );
  });

  it('refuses a species anywhere but the genome-wide view, and one that is not a taxId', async () => {
    const onPathway = await fetch(`${base}/render/R-HSA-69620.svg?species=10090`);
    expect([onPathway.status, (await json(onPathway)).error]).toEqual([
      400,
      '"species" applies only to genome-wide; a pathway is its own species',
    ]);
    const byName = await fetch(`${base}/render/genome-wide.svg?species=Mus%20musculus`);
    const refused = await json(byName);
    expect([byName.status, refused.error]).toEqual([400, '"species" must be a taxId, e.g. 9606']);
    // No suggestion: without the species it would be the default species'
    // overview, a figure of the wrong species.
    expect(refused.canonical).toBe(undefined);
    for (const species of ['abc9606', '9606x', '09606']) {
      const response = await fetch(`${base}/render/genome-wide.svg?species=${species}`);
      expect([species, response.status]).toEqual([species, 400]);
    }
  });

  it('refuses a format it cannot draw', async () => {
    const response = await fetch(`${base}/render/R-HSA-109606.tiff`);
    expect(response.status).toBe(400);
    expect((await json(response)).formats).toContain('jpeg');
  });
});

describe("an icon's PNG, /render/icon/<id>.png (icon.ts)", () => {
  // The service's own requests go to the stand-in; the test's to the service.
  const realFetch = globalThis.fetch;
  const asked: string[] = [];
  /** The content service and the download site, answering as `answers` says. */
  const standIn = (answers: (url: string) => Response | Promise<Response>) =>
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.startsWith(base)) return realFetch(input, init);
      asked.push(url);
      return answers(url);
    });
  afterEach(() => {
    vi.unstubAllGlobals();
    asked.length = 0;
  });

  it('refuses what is not an icon id before anything else is asked', async () => {
    standIn(() => new Response('', { status: 500 }));
    for (const file of [
      '..%2F..%2Fsecret.png',
      'R-ICO-1%2F..%2Fx.png',
      '..png',
      'R-HSA-73857.png',
    ]) {
      const response = await fetch(`${base}/render/icon/${file}`);
      expect(response.status, file).toBe(404);
      expect((await json(response)).error, file).toMatch(/^no such icon: /);
    }
    expect(asked).toEqual([]);
  });

  it('refuses a height out of bounds, a parameter it does not take, and a format other than PNG', async () => {
    standIn(() => new Response('', { status: 500 }));
    for (const query of [
      'height=15',
      'height=2049',
      'height=abc',
      'height=64&height=128',
      'scale=2',
    ]) {
      const response = await fetch(`${base}/render/icon/R-ICO-000001.png?${query}`);
      expect(response.status, query).toBe(400);
    }
    const svg = await fetch(`${base}/render/icon/R-ICO-000001.svg`);
    expect([svg.status, (await json(svg)).formats]).toEqual([400, ['png']]);
    expect(asked).toEqual([]);
  });

  it('answers 502 while the content service cannot say the release, never 500', async () => {
    standIn(() => new Response('', { status: 500 }));
    const response = await fetch(`${base}/render/icon/R-ICO-000001.png`);
    expect(response.status).toBe(502);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(asked).toEqual([expect.stringMatching(/\/ContentService\/data\/database\/version$/)]);
  });

  it('answers 404 for an icon the release does not have, asking only the download site', async () => {
    standIn((url) =>
      url.endsWith('/database/version') ? new Response('98') : new Response('', { status: 403 })
    );
    const response = await fetch(`${base}/render/icon/R-ICO-999999.png`);
    expect(response.status).toBe(404);
    expect((await json(response)).error).toBe('no such icon: R-ICO-999999');
    expect(asked.filter((url) => !url.endsWith('/database/version'))).toEqual([
      'https://download.reactome.org/98/icons/svg/R-ICO-999999.svg',
    ]);
  });

  it('answers 504 for a download site that did not answer in time', async () => {
    standIn((url) =>
      url.endsWith('/database/version')
        ? new Response('98')
        : Promise.reject(Object.assign(new Error('slow'), { name: 'TimeoutError' }))
    );
    expect((await fetch(`${base}/render/icon/R-ICO-000001.png`)).status).toBe(504);
  });
});

describe('isModule, what /health hashes', () => {
  it('takes modules, .mjs or .ts, and no specs or notes (spec 013)', () => {
    expect(
      [
        'service.mjs',
        'params.ts',
        'service.spec.mjs',
        'params.spec.ts',
        'page.d.ts',
        'README.md',
      ].filter(isModule)
    ).toEqual(['service.mjs', 'params.ts']);
  });
});

// What replaced `error.status || 500` (spec 013): the status a failed render
// answers with (review of #552).
describe('publicMessage, what a failed render tells the caller', () => {
  it("keeps the message's first line, not the page's stack behind it", () => {
    // As Playwright reports a failure inside the page: the page's stack,
    // naming its bundles and the address the service reaches the site on.
    const failure = new Error(
      'page.evaluate: Error: this view cannot export PNG yet\n' +
        '    at i.exportRaster (http://internal-host:4200/chunk-ABC.js:1:2)\n' +
        '    at Object.png (http://internal-host:4200/chunk-ABC.js:3:4)'
    );
    expect(publicMessage(failure)).toBe('page.evaluate: Error: this view cannot export PNG yet');
    expect(publicMessage(httpError(404, 'no such pathway: X'))).toBe('no such pathway: X');
    expect(publicMessage('a string')).toBe('a string');
  });

  it('names no address, query or token when the site cannot be reached', () => {
    // As Playwright reports a failed navigation: the address on the first line.
    const failure = new Error(
      'page.goto: net::ERR_CONNECTION_REFUSED at http://internal-host:4200/render?pathway=R-HSA-1&token=SECRET\n' +
        'Call log:\n  - navigating to "http://internal-host:4200/render?..."'
    );
    expect(publicMessage(failure)).toBe('page.goto: net::ERR_CONNECTION_REFUSED');
    expect(
      publicMessage(new Error('could not load http://internal-host:4200/x?token=SECRET'))
    ).toBe('could not load (an address)');
  });
});

describe('statusOf, what a failed render answers with', () => {
  it('answers with the status the failure was given, 504 for a render out of time, and 500 for any other', () => {
    expect(
      [
        httpError(404, 'no such pathway'),
        httpError(400, 'bad layout'),
        httpError(503, 'saturated'),
        // Playwright's: a page that did not load or draw within RENDER_TIMEOUT
        Object.assign(new Error('page.waitForSelector: Timeout 45000ms exceeded.'), {
          name: 'TimeoutError',
        }),
        new Error('the browser crashed'),
        Object.assign(new Error('odd'), { status: '404' }),
        null,
        'a string thrown',
      ].map(statusOf)
    ).toEqual([404, 400, 503, 504, 500, 500, 500, 500]);
  });
});

describe('describePathway, whether an id is one to draw (spec 018 T017)', () => {
  // The other tests here ask the service itself, by the real fetch.
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  /** The content service, answering every lookup with `status`. */
  const answering = (status: number) =>
    vi.stubGlobal('fetch', async () => new Response('{"schemaClass":"Pathway"}', { status }));

  it('is unknown only where the content service says the id is not there', async () => {
    answering(404);
    expect(await describePathway('R-HSA-0')).toEqual({ known: false, schemaClass: '' });
    answering(410);
    expect(await describePathway('R-HSA-0')).toEqual({ known: false, schemaClass: '' });
    answering(200);
    expect(await describePathway('R-HSA-5357769')).toEqual({
      known: true,
      schemaClass: 'Pathway',
    });
  });

  it('is left to the render while the content service fails, never "no such pathway"', async () => {
    for (const status of [500, 502, 503, 504]) {
      answering(status);
      expect(await describePathway('R-HSA-5357769'), String(status)).toEqual({
        known: true,
        schemaClass: '',
      });
    }
  });
});
