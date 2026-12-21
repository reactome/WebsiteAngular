import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { createServer as createHttpServer, get as httpGet, type Server } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { RUNTIME_PROFILES } from '../config/environments';
import { HOME_TITLE, SITE_DESCRIPTION } from '../utils/site-text';

// The express server that serves beta, which had no test at all: the e2e suite
// starts `ng serve` instead, so nothing exercised the thing real users hit.
//
// Its behaviours are all edge cases, which is exactly why they need pinning: the
// catch-all that makes client-side routing work, the 503 that replaced an ENOENT
// stack trace during a rebuild, and the fact that a missing asset comes back as
// the application's own HTML with a 200 on it. That last one is not a bug -- a
// single-page app cannot tell a bad asset path from a route -- but it is how the
// broken figures went unnoticed, and a check that only looks at status codes will
// call this server healthy while it serves HTML for every image on the site.

const SCRIPT = path.join(process.cwd(), 'projects/website-angular/src/scripts/serve-prod.js');
// Not a title: the server replaces the page's title with the address's own.
const INDEX_MARKER = '<meta name="test-index" content="index.html" />';

/** A port nothing else is on, so this can run beside a real dev server. */
async function freePort() {
  return await new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

async function waitForServer(url: string, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await fetch(url);
      return true;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  return false;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The health route's answer: its services by name, refused unless it has them. */
async function health(
  base: string
): Promise<{ ok: unknown; bundle: unknown; services: Record<string, unknown> }> {
  const body: unknown = await (await fetch(base + '/health')).json();
  if (!isRecord(body) || !isRecord(body['services'])) {
    throw new Error('the health route answered without its services');
  }
  return { ok: body['ok'], bundle: body['bundle'], services: body['services'] };
}

// What a crawler named `agent` may fetch, as a robots file's groups say: the
// group naming it, else the `*` group; a path is refused by the longest
// Disallow it starts with (the file has no Allow lines to weigh).
const groups = (text: string) =>
  text
    .split(/\n\s*\n/)
    .map((block) => block.split('\n').map((line) => line.split(/:\s*/, 2)))
    .map((lines) => ({
      agents: lines.filter(([k]) => /^user-agent$/i.test(k)).map(([, v]) => v.toLowerCase()),
      disallow: lines.filter(([k]) => /^disallow$/i.test(k)).map(([, v]) => v),
    }));
const mayFetch = (text: string, agent: string, address: string) => {
  const all = groups(text);
  const group =
    all.find((g) => g.agents.includes(agent.toLowerCase())) ??
    all.find((g) => g.agents.includes('*'));
  return !(group?.disallow ?? []).some((prefix) => prefix !== '' && address.startsWith(prefix));
};

describe('serve-prod', () => {
  let dist = '';
  let embed = '';
  let base = '';
  let server: ChildProcess | undefined;

  beforeAll(async () => {
    // Under a directory whose name starts with a dot, as a checkout under
    // ~/.something or .claude/worktrees is: Express 5's sendFile refuses a
    // dotfile anywhere in an absolute path, and every page was a 500.
    dist = await mkdtemp(path.join(tmpdir(), '.serve-prod-'));
    await writeFile(path.join(dist, 'index.html'), `<!doctype html>${INDEX_MARKER}`, 'utf8');
    await mkdir(path.join(dist, 'assets'), { recursive: true });
    await writeFile(path.join(dist, 'assets', 'thing.txt'), 'an asset', 'utf8');
    // Build output named by its content, and files that keep their names.
    await writeFile(path.join(dist, 'main-AB12CD34.js'), 'export {};', 'utf8');
    await writeFile(path.join(dist, 'chunk-EF56GH78.js'), 'export {};', 'utf8');
    await mkdir(path.join(dist, 'media'), { recursive: true });
    await writeFile(path.join(dist, 'media', 'Roboto-IJ90KL12.ttf'), 'font', 'utf8');
    await mkdir(path.join(dist, 'content', 'documentation'), { recursive: true });
    await writeFile(path.join(dist, 'content', 'documentation', 'page.json'), '{}', 'utf8');
    await mkdir(path.join(dist, 'uploads'), { recursive: true });
    // Looks content-named, but an upload's name is whatever the author chose.
    await writeFile(path.join(dist, 'uploads', 'figure-ABCDEFGH.png'), 'png', 'utf8');
    // Under a dot directory, as a checkout under .claude/worktrees is: Express
    // refuses an absolute path through one, and the build must still be served.
    embed = await mkdtemp(path.join(tmpdir(), '.serve-prod-embed-'));
    await writeFile(path.join(embed, 'main.js'), 'export const diagram = 1;', 'utf8');
    await writeFile(path.join(embed, 'loader.gif'), 'GIF89a', 'utf8');
    await writeFile(path.join(embed, 'chunk-AB12CD34.js'), 'export {};', 'utf8');
    await writeFile(path.join(embed, 'reactome-diagram.js'), '/* the loader */', 'utf8');

    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    server = spawn('node', [SCRIPT], {
      env: {
        ...process.env,
        DIST_DIR: dist,
        EMBED_DIST_DIR: embed,
        PORT: String(port),
        HOST: '127.0.0.1',
        // Pointed at a closed port on purpose. On a developer's box these
        // services are genuinely running, so without this the suite would
        // assert "down" and pass only where nothing is deployed — green in CI,
        // red locally, for a reason that has nothing to do with the code.
        HEALTH_CONTENT_NODE: 'http://127.0.0.1:9/health',
        HEALTH_RENDER: 'http://127.0.0.1:9/health',
        HEALTH_MCP: 'http://127.0.0.1:9/health',
      },
      stdio: 'ignore',
    });

    expect(await waitForServer(base), 'the server came up').toBe(true);
  }, 40_000);

  afterAll(async () => {
    server?.kill('SIGTERM');
    if (dist) await rm(dist, { recursive: true, force: true });
    if (embed) await rm(embed, { recursive: true, force: true });
  });

  /**
   * The health route reports the services behind this one, and this suite runs
   * with none of them up — which is the case worth pinning. Every deployment
   * fault on this box has been something running a version from before the
   * merge with nothing saying so, and a health check that fell over when a
   * sibling was down would be reporting the estate under the name of the site.
   */
  it('reports each service, and says which are down', async () => {
    const body = await health(base);
    expect(Object.keys(body.services)).toEqual(
      expect.arrayContaining(['content-node', 'render', 'mcp'])
    );
    // Nothing is running in this suite, so every one of them is down and each
    // says so on its own rather than collapsing into a single failure.
    for (const [name, state] of Object.entries(body.services)) {
      expect(isRecord(state) ? state['up'] : state, `${name} should report its own state`).toBe(
        false
      );
    }
  });

  it('stays ok when a service behind it is down', async () => {
    // `ok` is the site's answer, not the estate's. The site renders without the
    // render service; telling a monitor otherwise pages somebody for the wrong
    // thing, and what is actually wrong is named in `services`.
    const body = await health(base);
    expect(body.ok).toBe(true);
    expect(body.bundle === null || typeof body.bundle === 'string').toBe(true);
  });

  it('names no path on the server', async () => {
    // It used to answer the build's directory too, which on a server is a path
    // through somebody's home directory: nothing a caller needs, and nothing to
    // tell the world (nginx keeps the route off the public site as well).
    const text = await (await fetch(base + '/health')).text();
    const body: unknown = JSON.parse(text);
    expect(isRecord(body) && Object.keys(body).sort()).toEqual([
      'built',
      'bundle',
      'ok',
      'services',
    ]);
    expect(text).not.toContain(dist);
    expect(text).not.toContain(tmpdir());
  });

  it('serves the build at the root', async () => {
    const response = await fetch(base + '/');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/text\/html/);
    expect(await response.text()).toContain(INDEX_MARKER);
  });

  it('sends the page as built but for its head when no deployment is named', async () => {
    // Beta's systemd service sets no SITE_PROFILE: its pages carry no
    // deployment's line, only the head every deployment fills (T017).
    const html = await (await fetch(base + '/')).text();
    expect(html.startsWith(`<!doctype html><title>${HOME_TITLE}</title>`), html).toBe(true);
    expect(html.endsWith(INDEX_MARKER)).toBe(true);
    expect(html).not.toContain('__APP_ENV');
  });

  it('serves a real asset as itself', async () => {
    const response = await fetch(base + '/assets/thing.txt');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/text\/plain/);
    expect(await response.text()).toBe('an asset');
  });

  it('caches content-named build output for good', async () => {
    for (const file of ['/main-AB12CD34.js', '/chunk-EF56GH78.js', '/media/Roboto-IJ90KL12.ttf']) {
      const response = await fetch(base + file);
      expect(response.headers.get('cache-control'), file).toBe(
        'public, max-age=31536000, immutable'
      );
    }
  });

  it('has browsers check back for files that change under the same name', async () => {
    // Pages, uploads and assets keep their names when they change. Cached for
    // a year as immutable, a rewritten documentation page stayed old in every
    // browser that had seen it.
    const content = await fetch(base + '/content/documentation/page.json');
    expect(content.headers.get('cache-control')).toBe('no-cache');
    // Pictures and other files: minutes, not a year.
    for (const file of ['/uploads/figure-ABCDEFGH.png', '/assets/thing.txt']) {
      const response = await fetch(base + file);
      expect(response.status, file).toBe(200);
      expect(response.headers.get('cache-control'), file).toBe('public, max-age=300');
    }
  });

  it('answers an application route with the application', async () => {
    // Client-side routing: /about/news is not a file, and has to come back as
    // index.html or a deep link breaks on refresh.
    const response = await fetch(base + '/about/news');
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(INDEX_MARKER);
  });

  it('answers a missing asset with HTML, which is why status alone proves nothing', async () => {
    // Pinned deliberately. This is unavoidable in a single-page app, and it is
    // the reason every figure on the site could 200 while being broken: a link
    // checker sees 200 and moves on. Anything checking assets has to look at the
    // content type too.
    const response = await fetch(base + '/figures/does-not-exist.png');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/text\/html/);
  });

  it('does not advertise what it is', async () => {
    const response = await fetch(base + '/');
    expect(response.headers.get('x-powered-by')).toBeNull();
  });

  it('says the build is being written rather than showing a stack trace', async () => {
    // `ng build --watch` empties the output directory for a few seconds. The
    // request that lands in that window used to get express's ENOENT trace,
    // which reads like the site is broken rather than busy.
    await rm(path.join(dist, 'index.html'));
    try {
      const response = await fetch(base + '/');
      expect(response.status).toBe(503);
      expect(response.headers.get('retry-after')).toBe('5');
      const body = await response.text();
      expect(body).toContain('Rebuilding');
      expect(body, 'the page refreshes itself so nobody sits on F5').toContain('http-equiv');
    } finally {
      await writeFile(path.join(dist, 'index.html'), `<!doctype html>${INDEX_MARKER}`, 'utf8');
    }
  });

  // The embeddable diagram (spec 009) is loaded by other sites' pages: as a
  // module script it needs the cross-origin header, and a missing file must
  // be a 404 -- not the site's index.html with a 200, which a partner's page
  // would try to run as the diagram.
  describe('the embeddable diagram', () => {
    it('is served to other origins', async () => {
      const res = await fetch(base + '/embed/diagram/v1/main.js');
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('export const diagram');
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
      // The script is replaced in place on each release, so it revalidates.
      expect(res.headers.get('cache-control')).toBe('no-cache');
    });

    it('caches its media for longer than its script', async () => {
      const res = await fetch(base + '/embed/diagram/v1/loader.gif');
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toContain('max-age=86400');
    });

    it('caches its content-named chunks for good, and only those', async () => {
      // A chunk's name is its content, so it never changes meaning; main.js
      // does, on every release, and must not be pinned to the old one.
      const chunk = await fetch(base + '/embed/diagram/v1/chunk-AB12CD34.js');
      expect(chunk.headers.get('cache-control')).toContain('immutable');
      const main = await fetch(base + '/embed/diagram/v1/main.js');
      expect(main.headers.get('cache-control')).toBe('no-cache');
    });

    it('answers 404 for a file it does not have, not the site', async () => {
      const res = await fetch(base + '/embed/diagram/v1/nothing-here.js');
      expect(res.status).toBe(404);
      expect(await res.text()).not.toContain(INDEX_MARKER);
    });

    // Pages written for the old widget still load it from its old address
    // (AllianceGenome's gene pages). The loader is served there, as a script
    // other origins may run; the site's page there, as before, broke them.
    it("serves its loader at the old widget's address", async () => {
      const res = await fetch(base + '/DiagramJs/diagram/diagram.nocache.js');
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('javascript');
      expect(await res.text()).toBe('/* the loader */');
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
      expect(res.headers.get('cache-control')).toBe('no-cache');
    });

    it("answers 404 for the old widget's other files, not the site", async () => {
      for (const file of [
        '/DiagramJs/diagram/0A1B2C.cache.js',
        '/DiagramJs/',
        '/DiagramJs/diagram/main.js',
      ]) {
        const res = await fetch(base + file);
        expect(res.status).toBe(404);
        expect(await res.text()).not.toContain(INDEX_MARKER);
      }
    });
  });
});

// The two API roots. Opened directly, they used to reach Tomcat's legacy page,
// wrapped in a copy of the old reactome.org header whose menu points at pages
// this site does not have (curator review, item 1g). The bare roots are this
// site's API page now; everything under them is still the service.
describe('serve-prod and the API roots', () => {
  let dist = '';
  let base = '';
  let server: ChildProcess | undefined;
  let backend: Server | undefined;
  let contentNode: Server | undefined;
  const reached: string[] = [];

  beforeAll(async () => {
    dist = await mkdtemp(path.join(tmpdir(), 'serve-prod-api-'));
    await writeFile(path.join(dist, 'index.html'), `<!doctype html>${INDEX_MARKER}`, 'utf8');

    const backendPort = await freePort();
    const upstream = createHttpServer((req, res) => {
      reached.push(req.url ?? '');
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`backend ${req.url}`);
    });
    backend = upstream;
    await new Promise<void>((resolve) => upstream.listen(backendPort, '127.0.0.1', resolve));

    const contentNodePort = await freePort();
    const node = createHttpServer((req, res) => {
      // The ContentService's root would reach node now, were it not the page.
      reached.push(req.url ?? '');
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`content-node ${req.url}`);
    });
    contentNode = node;
    await new Promise<void>((resolve) => node.listen(contentNodePort, '127.0.0.1', resolve));

    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    server = spawn('node', [SCRIPT], {
      env: {
        ...process.env,
        DIST_DIR: dist,
        PORT: String(port),
        HOST: '127.0.0.1',
        REACTOME_BACKEND: `http://127.0.0.1:${backendPort}`,
        CONTENT_NODE_TARGET: `http://127.0.0.1:${contentNodePort}`,
        HEALTH_CONTENT_NODE: 'http://127.0.0.1:9/health',
        HEALTH_RENDER: 'http://127.0.0.1:9/health',
        HEALTH_MCP: 'http://127.0.0.1:9/health',
      },
      stdio: 'ignore',
    });
    expect(await waitForServer(base), 'the server came up').toBe(true);
  }, 40_000);

  afterAll(async () => {
    server?.kill('SIGTERM');
    backend?.close();
    contentNode?.close();
    if (dist) await rm(dist, { recursive: true, force: true });
  });

  // The same routes the dev server's are checked against (proxy-order.spec.ts):
  // the person, their publications, the four lists and every other attribute
  // go to node's routes, and what is below an attribute to node's catch-all
  // (spec 033 T027).
  for (const [url, to] of [
    ['/ContentService/data/person/68285/authoredPathways', 'content-node'],
    ['/ContentService/data/person/68285/reviewedReactions?page=1', 'content-node'],
    ['/ContentService/data/person/68285', 'content-node'],
    ['/ContentService/data/person/68285/publications', 'content-node'],
    ['/ContentService/data/person/68285/displayName', 'content-node'],
    ['/ContentService/data/person/68285/authoredPathwaysAndMore', 'content-node'],
    ['/ContentService/data/person/68285/displayName/x', 'content-node'],
    ['/ContentService/data/query/70486/displayName', 'content-node'],
    ['/ContentService/data/query/70486/more', 'content-node'],
    ['/ContentService/data/query/abridged/70486', 'content-node'],
    ['/ContentService/data/query/abridged/70486/displayName', 'content-node'],
    ['/ContentService/data/query/abridged/70486/displayName/x', 'content-node'],
    ['/ContentService/data/query/70486/moreover', 'content-node'],
    ['/ContentService/data/query/R-HSA-70486', 'content-node'],
    ['/ContentService/data/query/R-HSA-70486?view=nested', 'content-node'],
    ['/ContentService/data/query/enhanced/R-HSA-70486', 'content-node'],
    ['/ContentService/data/query/enhanced/v2/R-HSA-70486', 'content-node'],
    // The batch lookup is node's too (spec 006 T071).
    ['/ContentService/data/query/ids', 'content-node'],
    ['/ContentService/data/query/ids/map', 'content-node'],
  ]) {
    it(`sends ${url} to ${to}`, async () => {
      expect(await (await fetch(base + url)).text()).toBe(`${to} ${url}`);
    });
  }

  for (const root of [
    '/ContentService',
    '/ContentService/',
    '/AnalysisService',
    '/AnalysisService/',
  ]) {
    it(`answers ${root} with this site's API page`, async () => {
      const before = reached.length;
      const response = await fetch(base + root);
      const body = await response.text();
      expect(body).toContain(INDEX_MARKER);
      expect(reached.length, 'the service was not asked').toBe(before);
      // Never kept at the edge: the API's addresses are cached there, and a
      // stored page would outlive the next deploy's scripts (spec 011).
      expect(response.headers.get('cache-control')).toBe('no-store');
    });
  }

  it('keeps the query string on the page, not the service', async () => {
    const body = await (await fetch(base + '/ContentService/?urls.primaryName=x')).text();
    expect(body).toContain(INDEX_MARKER);
  });

  // Beneath the roots is the service itself: the AnalysisService's, Java's;
  // the ContentService's, node's, which takes what no route names (spec 033
  // T027). /database/version, then /query/{id}/displayName, and others, were
  // Java's examples here until each moved to the node content service, and
  // the ContentService's last ones with the catch-all.
  for (const [api, to] of [
    ['/ContentService/v3/api-docs', 'content-node'],
    ['/AnalysisService/v3/api-docs', 'backend'],
    ['/ContentService/swagger-ui/index.html', 'content-node'],
  ]) {
    it(`still sends ${api} to the service`, async () => {
      const body = await (await fetch(base + api)).text();
      expect(body).toBe(`${to} ${api}`);
    });
  }

  it('sends /ContentService/data/database/version to the node content service', async () => {
    const body = await (await fetch(base + '/ContentService/data/database/version')).text();
    expect(body).toBe('content-node /ContentService/data/database/version');
  });

  it("sends beta's BioPAX download by dbId to the legacy service, as nginx does", async () => {
    // Level 3 by dbId only (dev.conf): any other form is the app, there too.
    const api = '/ReactomeRESTfulAPI/RESTfulWS/biopaxExporter/Level3/109862';
    expect(await (await fetch(base + api)).text()).toBe(`backend ${api}`);
    for (const other of [`${api}/`, '/ReactomeRESTfulAPI/RESTfulWS/biopaxExporter/Level3/R-HSA-1'])
      expect([other, await (await fetch(base + other)).text()]).toEqual([
        other,
        expect.stringContaining(INDEX_MARKER),
      ]);
  });

  it('leaves ExperimentDigester alone, which has no page here', async () => {
    const body = await (await fetch(base + '/ExperimentDigester/')).text();
    expect(body).toBe('backend /ExperimentDigester/');
  });
});

// Pages that gave up on a request (a render abandoned after its time) left
// their requests to the content service running, and the answers unread: the
// site server held thousands of sockets to it, in CLOSE-WAIT and ESTABLISHED,
// and the content service slowed to seconds per answer until the site server
// was restarted. A backend request must end with the request it answers.
describe('serve-prod and requests given up', () => {
  const CLIENTS = 20;
  // Larger than a socket's buffers, so an answer nobody reads cannot drain.
  const ANSWER = Buffer.alloc(8 * 1024 * 1024, 'x');
  let dist = '';
  let port = 0;
  let server: ChildProcess | undefined;
  let contentNode: Server | undefined;
  let open = 0;
  let requests = 0;
  let delayMs = 0;

  beforeAll(async () => {
    dist = await mkdtemp(path.join(tmpdir(), 'serve-prod-abort-'));
    await writeFile(path.join(dist, 'index.html'), `<!doctype html>${INDEX_MARKER}`, 'utf8');

    // A slow content service, counting the connections it has open.
    const node = createHttpServer((_req, res) => {
      requests++;
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(ANSWER);
      }, delayMs);
    });
    node.on('connection', (socket) => {
      open++;
      socket.on('close', () => open--);
    });
    contentNode = node;
    const contentNodePort = await freePort();
    await new Promise<void>((resolve) => node.listen(contentNodePort, '127.0.0.1', resolve));

    port = await freePort();
    server = spawn('node', [SCRIPT], {
      env: {
        ...process.env,
        DIST_DIR: dist,
        PORT: String(port),
        HOST: '127.0.0.1',
        REACTOME_BACKEND: 'http://127.0.0.1:9',
        CONTENT_NODE_TARGET: `http://127.0.0.1:${contentNodePort}`,
        HEALTH_CONTENT_NODE: 'http://127.0.0.1:9/health',
        HEALTH_RENDER: 'http://127.0.0.1:9/health',
        HEALTH_MCP: 'http://127.0.0.1:9/health',
      },
      stdio: 'ignore',
    });
    expect(await waitForServer(`http://127.0.0.1:${port}`), 'the server came up').toBe(true);
  }, 40_000);

  afterAll(async () => {
    server?.kill('SIGTERM');
    contentNode?.closeAllConnections();
    contentNode?.close();
    if (dist) await rm(dist, { recursive: true, force: true });
  });

  /** A request to a content-node route, for the caller to give up on. */
  function abandoned(id: number) {
    const request = httpGet({
      host: '127.0.0.1',
      port,
      path: `/ContentService/data/query/enhanced/R-HSA-${id}`,
      agent: false,
    });
    request.on('error', () => undefined);
    request.on('response', (response) => response.resume());
    return request;
  }

  /** Waits until `done()` holds or `timeoutMs` passes. */
  async function until(done: () => boolean, timeoutMs: number) {
    const deadline = Date.now() + timeoutMs;
    while (!done() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  for (const [when, delay, abortAfter] of [
    // The page gave up before the content service answered.
    ['before the answer', 1_000, 200],
    // The page gave up partway through reading the answer.
    ['while reading the answer', 0, 300],
  ] as const) {
    it(`closes the content service's connection when the page gives up ${when}`, async () => {
      delayMs = delay;
      const before = requests;
      const pages = Array.from({ length: CLIENTS }, (_, id) => abandoned(id));
      // Give up only once every request has reached the content service: one
      // given up sooner never reaches it, and proves nothing. On a busy host
      // that can take longer than the delays below.
      await until(() => requests - before === CLIENTS, 5_000);
      expect(requests - before, 'the requests reached the content service').toBe(CLIENTS);
      await new Promise((resolve) => setTimeout(resolve, abortAfter));
      for (const page of pages) page.destroy();
      // Well after the answers were written: an abandoned request's connection
      // is closed, not held with its answer unread.
      await until(() => open === 0, delay + 3_000);
      expect(open, 'connections still open').toBe(0);
    }, 15_000);
  }

  it('still delivers a whole answer to a page that waits for it', async () => {
    delayMs = 0;
    const body = await (
      await fetch(`http://127.0.0.1:${port}/ContentService/data/query/enhanced/R-HSA-1`)
    ).arrayBuffer();
    expect(body.byteLength).toBe(ANSWER.length);
  });
});

// The day the release went live on this deployment, which content-node's health
// report gives (RELEASE_LIVE, written by the release switch): the page gets one
// line with it, read by the site's release line (utils/release-date.ts).
describe('serve-prod and the day the release went live', () => {
  let dist = '';
  let base = '';
  let server: ChildProcess | undefined;
  let contentNode: Server | undefined;
  let answer: unknown = {};
  const LINE = '<script>window.__RELEASE_LIVE={"release":"99","date":"2026-12-18"};</script>';

  beforeAll(async () => {
    dist = await mkdtemp(path.join(tmpdir(), 'serve-prod-live-'));
    await writeFile(
      path.join(dist, 'index.html'),
      `<!doctype html><html><head><meta charset="utf-8">${INDEX_MARKER}</head><body><script src="main-AB12CD34.js" type="module"></script></body></html>`,
      'utf8'
    );
    contentNode = createHttpServer((_request, response) => {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(answer));
    });
    await new Promise<void>((resolve) => contentNode?.listen(0, '127.0.0.1', () => resolve()));
    const address = contentNode.address();
    const healthPort = typeof address === 'object' && address ? address.port : 9;
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    answer = { ok: true, release: '99', live: '99:2026-12-18' };
    server = spawn('node', [SCRIPT], {
      env: {
        ...process.env,
        DIST_DIR: dist,
        PORT: String(port),
        HOST: '127.0.0.1',
        HEALTH_CONTENT_NODE: `http://127.0.0.1:${healthPort}/health`,
        HEALTH_RENDER: 'http://127.0.0.1:9/health',
        HEALTH_MCP: 'http://127.0.0.1:9/health',
        RELEASE_LIVE_REFRESH_MS: '0',
      },
      stdio: 'ignore',
    });
    expect(await waitForServer(base), 'the server came up').toBe(true);
  }, 40_000);

  afterAll(async () => {
    server?.kill('SIGTERM');
    await new Promise<void>((resolve) =>
      contentNode ? contentNode.close(() => resolve()) : resolve()
    );
    if (dist) await rm(dist, { recursive: true, force: true });
  });

  it("puts the day in the page, before the app's scripts run", async () => {
    answer = { ok: true, release: '99', live: '99:2026-12-18' };
    const html = await (await fetch(base + '/about/news')).text();
    expect(html.startsWith(`<!doctype html><html><head>${LINE}<meta charset`), html).toBe(true);
    expect(html.indexOf(LINE)).toBeLessThan(html.indexOf('main-AB12CD34.js'));
  });

  it('puts nothing in the page when content-node says no day, or none of the right form', async () => {
    for (const live of [
      null,
      undefined,
      '99',
      '99:2026-12-18</script><script>alert(1)',
      '99<:2026-12-18',
      { release: '99', date: '2026-12-18' },
    ]) {
      answer = { ok: true, release: '99', live };
      // Fetched twice: the first page may still carry the answer before.
      await fetch(base + '/');
      const html = await (await fetch(base + '/')).text();
      expect([live, html.includes('__RELEASE_LIVE')]).toEqual([live, false]);
    }
  });
});

// A switch recreates content-node, and a page asked before it listens must not keep
// the page without its day for long: a failed ask is tried again within seconds, a
// day read is kept a minute.
describe('serve-prod and content-node not yet listening', () => {
  let dist = '';
  let server: ChildProcess | undefined;
  let contentNode: Server | undefined;

  afterAll(async () => {
    server?.kill('SIGTERM');
    await new Promise<void>((resolve) =>
      contentNode ? contentNode.close(() => resolve()) : resolve()
    );
    if (dist) await rm(dist, { recursive: true, force: true });
  });

  it('asks again within seconds after a failed ask, not a minute later', async () => {
    dist = await mkdtemp(path.join(tmpdir(), 'serve-prod-retry-'));
    await writeFile(
      path.join(dist, 'index.html'),
      `<!doctype html><html><head>${INDEX_MARKER}</head><body></body></html>`,
      'utf8'
    );
    const healthPort = await freePort();
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    server = spawn('node', [SCRIPT], {
      env: {
        ...process.env,
        DIST_DIR: dist,
        PORT: String(port),
        HOST: '127.0.0.1',
        HEALTH_CONTENT_NODE: `http://127.0.0.1:${healthPort}/health`,
        HEALTH_RENDER: 'http://127.0.0.1:9/health',
        HEALTH_MCP: 'http://127.0.0.1:9/health',
        // The minute a day read is kept, as served.
        RELEASE_LIVE_REFRESH_MS: '60000',
      },
      stdio: 'ignore',
    });
    expect(await waitForServer(base), 'the server came up').toBe(true);
    // Nothing listens yet: the page has no day.
    expect(await (await fetch(base + '/')).text()).not.toContain('__RELEASE_LIVE');
    contentNode = createHttpServer((_request, response) => {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ ok: true, release: '99', live: '99:2026-12-18' }));
    });
    await new Promise<void>((resolve) =>
      contentNode?.listen(healthPort, '127.0.0.1', () => resolve())
    );
    let html = '';
    const until = Date.now() + 15_000;
    while (Date.now() < until && !html.includes('__RELEASE_LIVE')) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      html = await (await fetch(base + '/')).text();
    }
    expect(html).toContain(
      '<script>window.__RELEASE_LIVE={"release":"99","date":"2026-12-18"};</script>'
    );
  }, 40_000);
});

// specs/032 T006: one image for beta and the release server, the deployment
// named when the site is served.
describe('serve-prod as a deployment named when it is served', () => {
  let dist = '';
  let base = '';
  let server: ChildProcess | undefined;
  const LINE = '<script>window.__APP_ENV="release";</script>';

  beforeAll(async () => {
    dist = await mkdtemp(path.join(tmpdir(), 'serve-prod-profile-'));
    await writeFile(
      path.join(dist, 'index.html'),
      `<!doctype html><html><head><meta charset="utf-8">${INDEX_MARKER}</head><body><script src="main-AB12CD34.js" type="module"></script></body></html>`,
      'utf8'
    );
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    server = spawn('node', [SCRIPT], {
      env: {
        ...process.env,
        DIST_DIR: dist,
        PORT: String(port),
        HOST: '127.0.0.1',
        SITE_PROFILE: 'release',
        HEALTH_CONTENT_NODE: 'http://127.0.0.1:9/health',
        HEALTH_RENDER: 'http://127.0.0.1:9/health',
        HEALTH_MCP: 'http://127.0.0.1:9/health',
      },
      stdio: 'ignore',
    });
    expect(await waitForServer(base), 'the server came up').toBe(true);
  }, 40_000);

  afterAll(async () => {
    server?.kill('SIGTERM');
    if (dist) await rm(dist, { recursive: true, force: true });
  });

  for (const page of ['/', '/about/news', '/index.html']) {
    it(`names the deployment in ${page}, before the app's scripts run`, async () => {
      const response = await fetch(base + page);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toMatch(/text\/html/);
      expect(response.headers.get('cache-control')).toBe('no-cache');
      const html = await response.text();
      expect(html.startsWith(`<!doctype html><html><head>${LINE}<meta charset`), html).toBe(true);
      expect(html.split(LINE)).toHaveLength(2);
      expect(html.indexOf(LINE)).toBeLessThan(html.indexOf('main-AB12CD34.js'));
    });
  }

  it('names the deployment however index.html is spelled', async () => {
    // Sent as written (fetch would tidy them): the static files decode and
    // normalise a path, so each of these reached index.html without the line,
    // and a page loaded so ran as another deployment (review of 25 Nov).
    const { request } = await import('node:http');
    const url = new URL(base);
    const get = (raw: string) =>
      new Promise<[number | undefined, string]>((resolve, reject) => {
        const call = request({ host: url.hostname, port: url.port, path: raw }, (response) => {
          let body = '';
          response.on('data', (chunk: Buffer) => (body += chunk.toString()));
          response.on('end', () => resolve([response.statusCode, body]));
        });
        call.on('error', reject);
        call.end();
      });
    for (const raw of [
      '//index.html',
      '/./index.html',
      '/index%2Ehtml',
      '/%69ndex.html',
      '/foo/..%2Findex.html',
    ]) {
      const [status, html] = await get(raw);
      expect([raw, status, html.includes(INDEX_MARKER)]).toEqual([raw, 200, true]);
      expect(html.split(LINE), raw).toHaveLength(2);
    }
  });

  it('names reactome.org as production (T034)', async () => {
    // The same image runs reactome.org, pinned to a release tag; production is
    // a name it serves, and its page says so before the app's scripts run.
    const port = await freePort();
    const child = spawn('node', [SCRIPT], {
      env: {
        ...process.env,
        DIST_DIR: dist,
        PORT: String(port),
        HOST: '127.0.0.1',
        SITE_PROFILE: 'production',
        HEALTH_CONTENT_NODE: 'http://127.0.0.1:9/health',
        HEALTH_RENDER: 'http://127.0.0.1:9/health',
        HEALTH_MCP: 'http://127.0.0.1:9/health',
      },
      stdio: 'ignore',
    });
    try {
      expect(await waitForServer(`http://127.0.0.1:${port}`), 'it serves').toBe(true);
      const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
      const line = '<script>window.__APP_ENV="production";</script>';
      expect(html.startsWith(`<!doctype html><html><head>${line}<meta charset`), html).toBe(true);
      expect(html).not.toContain('"release"');
    } finally {
      child.kill('SIGTERM');
    }
  }, 40_000);

  // The build's robots.txt keeps crawlers off beta (a crawl once took its host
  // down), and every deployment serves the same build: reactome.org on it would
  // have told search engines to leave the public site alone (spec 038 T003).
  it('lets crawlers in on reactome.org alone, however robots.txt is spelled', async () => {
    const BUILD = 'User-agent: *\nDisallow: /\n';
    await writeFile(path.join(dist, 'robots.txt'), BUILD, 'utf8');
    const { request } = await import('node:http');
    const get = (port: number, raw: string) =>
      new Promise<[number | undefined, string, string | undefined]>((resolve, reject) => {
        const call = request({ host: '127.0.0.1', port, path: raw }, (response) => {
          let body = '';
          response.on('data', (chunk: Buffer) => (body += chunk.toString()));
          response.on('end', () =>
            resolve([response.statusCode, body, response.headers['content-type']])
          );
        });
        call.on('error', reject);
        call.end();
      });
    const serve = async (profile: string) => {
      const port = await freePort();
      const child = spawn('node', [SCRIPT], {
        env: {
          ...process.env,
          DIST_DIR: dist,
          PORT: String(port),
          HOST: '127.0.0.1',
          SITE_PROFILE: profile,
          HEALTH_CONTENT_NODE: 'http://127.0.0.1:9/health',
          HEALTH_RENDER: 'http://127.0.0.1:9/health',
          HEALTH_MCP: 'http://127.0.0.1:9/health',
        },
        stdio: 'ignore',
      });
      expect(await waitForServer(`http://127.0.0.1:${port}`), `${profile} serves`).toBe(true);
      return { port, child };
    };
    const production = await serve('production');
    try {
      for (const raw of ['/robots.txt', '//robots.txt', '/%72obots.txt', '/a/..%2Frobots.txt']) {
        const [status, body, type] = await get(production.port, raw);
        expect([raw, status]).toEqual([raw, 200]);
        expect(type).toMatch(/^text\/plain/);
        expect(body, raw).not.toBe(BUILD);
        // The release's sitemap index (served by nginx from the download site),
        // and the site's own pages (T022).
        expect(body.split('\n')).toContain('Sitemap: https://reactome.org/sitemapindex.xml');
        expect(body.split('\n')).toContain('Sitemap: https://reactome.org/sitemap-pages.xml');
        // The pages, and what they draw their text from in the browser: a
        // search engine refused the ContentService sees empty pages.
        for (const agent of ['Googlebot', 'bingbot', 'DuckDuckBot']) {
          for (const address of [
            '/',
            '/content/detail/R-HSA-109581',
            '/PathwayBrowser/R-HSA-109581',
            '/about/what-is-reactome',
            '/ContentService/data/query/enhanced/R-HSA-109581',
            '/ContentService/data/pathway/R-HSA-109581/containedEvents',
          ])
            expect([agent, address, mayFetch(body, agent, address)]).toEqual([
              agent,
              address,
              true,
            ]);
          // The costly corners: drawings, exports, search, analyses, the old ids.
          for (const address of [
            '/ContentService/exporter/diagram/R-HSA-109581.png',
            '/ContentService/citation/export',
            '/ContentService/search/query',
            '/AnalysisService/identifiers/',
            '/content/query?q=TP53',
            '/content/detail/REACT_1',
          ])
            expect([agent, address, mayFetch(body, agent, address)]).toEqual([
              agent,
              address,
              false,
            ]);
        }
        // The crawlers the old site refused, still refused.
        for (const agent of ['Baiduspider', 'Yandex', 'SemrushBot', 'AhrefsBot', 'Bytespider'])
          expect([agent, mayFetch(body, agent, '/')]).toEqual([agent, false]);
      }
    } finally {
      production.child.kill('SIGTERM');
    }
    // Every other deployment keeps the build's file, byte for byte.
    const [status, body] = await get(Number(new URL(base).port), '/robots.txt');
    expect([status, body]).toEqual([200, BUILD]);
  }, 40_000);

  // The site's own pages as a sitemap (spec 038 T022): made from the build's
  // page index when production starts, so a news story in the build is in it;
  // a 404 everywhere else, never the site's page with a 200.
  it('serves the pages sitemap on reactome.org alone, from the build it serves', async () => {
    const build = await mkdtemp(path.join(tmpdir(), '.serve-prod-sitemap-'));
    const serve = async (profile: string) => {
      const port = await freePort();
      const child = spawn('node', [SCRIPT], {
        env: {
          ...process.env,
          DIST_DIR: build,
          PORT: String(port),
          HOST: '127.0.0.1',
          SITE_PROFILE: profile,
          HEALTH_CONTENT_NODE: 'http://127.0.0.1:9/health',
          HEALTH_RENDER: 'http://127.0.0.1:9/health',
          HEALTH_MCP: 'http://127.0.0.1:9/health',
        },
        stdio: 'ignore',
      });
      const at = `http://127.0.0.1:${port}`;
      expect(await waitForServer(at), `${profile || 'beta'} serves`).toBe(true);
      return { at, child };
    };
    const ask = async (at: string, address: string) => {
      const response = await fetch(at + address);
      return [
        response.status,
        response.headers.get('content-type'),
        await response.text(),
      ] as const;
    };
    try {
      await writeFile(path.join(build, 'index.html'), `<!doctype html>${INDEX_MARKER}`, 'utf8');
      await mkdir(path.join(build, 'content', 'about'), { recursive: true });
      // A build with no page index: production says it is not ready, rather
      // than serving a sitemap that would tell a crawler the pages are gone.
      const bare = await serve('production');
      try {
        const [status, , body] = await ask(bare.at, '/sitemap-pages.xml');
        expect([status, body.includes(INDEX_MARKER)]).toEqual([503, false]);
      } finally {
        bare.child.kill('SIGTERM');
      }

      await writeFile(
        path.join(build, 'site-search-index.json'),
        JSON.stringify([
          { id: 1, title: 'What is Reactome', url: '/about/what-is-reactome' },
          { id: 2, title: 'A story', url: '/about/news/999-a-story', date: '2027-01-05' },
          { id: 3, title: 'Our Logo', url: '/about/logo', date: '2026-02-03T10:00:00-05:00' },
          // The content section's own page, whose address is also a folder of
          // the build (the content files are under /content/).
          { id: 4, title: 'Content', url: '/content' },
        ]),
        'utf8'
      );
      const production = await serve('production');
      try {
        const [status, type, xml] = await ask(production.at, '/sitemap-pages.xml');
        expect(status).toBe(200);
        expect(type).toMatch(/^application\/xml/);
        expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
        expect(xml).toContain(
          '<url><loc>https://reactome.org/about/news/999-a-story</loc><lastmod>2027-01-05</lastmod></url>'
        );
        expect(xml).toContain('<url><loc>https://reactome.org/about/what-is-reactome</loc></url>');
        expect(xml).toContain('<url><loc>https://reactome.org/</loc></url>');
        expect(xml).toContain('<url><loc>https://reactome.org/download-data</loc></url>');
        // A route that is also a content page: once, with the page's date.
        expect(xml.match(/\/about\/logo</g)).toHaveLength(1);
        // Nothing in it the robots file refuses to the crawlers it lets in.
        const [, , robots] = await ask(production.at, '/robots.txt');
        const addresses = [...xml.matchAll(/<loc>https:\/\/reactome\.org([^<]*)<\/loc>/g)].map(
          (m) => m[1] ?? ''
        );
        expect(addresses.length).toBeGreaterThan(15);
        for (const agent of ['Googlebot', 'bingbot'])
          expect(addresses.filter((address) => !mayFetch(robots, agent, address))).toEqual([]);
        // And each is the page itself: not a redirect, which a sitemap must
        // not list (the build's /content/ folder once sent /content to it).
        const answers = await Promise.all(
          addresses.map(async (address) => {
            const response = await fetch(production.at + address, { redirect: 'manual' });
            return [address, response.status, (await response.text()).includes(INDEX_MARKER)];
          })
        );
        expect(answers.filter(([, status, page]) => status !== 200 || !page)).toEqual([]);
      } finally {
        production.child.kill('SIGTERM');
      }

      // Every other deployment has no such file.
      for (const profile of ['', 'release']) {
        const other = await serve(profile);
        try {
          const [status, , body] = await ask(other.at, '/sitemap-pages.xml');
          expect([profile, status, body.includes(INDEX_MARKER)]).toEqual([profile, 404, false]);
        } finally {
          other.child.kill('SIGTERM');
        }
      }
    } finally {
      await rm(build, { recursive: true, force: true });
    }
  }, 60_000);

  it('refuses to start with a name it cannot serve', async () => {
    // Beta is a real deployment, but a build's, not one chosen when serving: a
    // name reached both ways is two deployments sharing hosts by accident.
    // Production is the one that is both (environments.ts, RUNTIME_PROFILES);
    // a near miss of it is no deployment.
    for (const name of ['beta', 'relase', 'prod', 'Production']) {
      const child = spawn('node', [SCRIPT], {
        env: { ...process.env, DIST_DIR: dist, PORT: String(await freePort()), SITE_PROFILE: name },
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
      const code = await new Promise<number | null>((resolve) => {
        const timer = setTimeout(() => {
          child.kill('SIGTERM');
          resolve(null);
        }, 10_000);
        child.on('exit', (exitCode) => {
          clearTimeout(timer);
          resolve(exitCode);
        });
      });
      expect(code, `${name}: exits rather than serving`).toBe(1);
      expect(stderr).toContain(`"${name}"`);
      expect(stderr).toContain('release, production');
    }
  }, 60_000);

  it('accepts exactly the deployments the site chooses when served', async () => {
    // serve-prod.js is plain JavaScript and starts a server when loaded, so its
    // list is read as text; environments.ts's is the one the site obeys.
    const text = await readFile(SCRIPT, 'utf8');
    const list = /const RUNTIME_PROFILES = (\[[^\]]*\]);/.exec(text)?.[1] ?? 'missing';
    expect(JSON.parse(list.replace(/'/g, '"'))).toEqual([...RUNTIME_PROFILES]);
  });
});

// specs/038 T017: each page's head, filled by the server before any script
// runs, on every deployment, from the build's page index and the content
// service. Read as a crawler or a link-card reader reads it: one request, no
// scripts.
describe.each([
  { profile: '', origin: 'https://beta.test.example' },
  { profile: 'release', origin: 'https://beta.test.example' },
  // reactome.org's own origin, whatever name a request came in by.
  { profile: 'production', origin: 'https://reactome.org' },
])("serve-prod fills each page's head ($profile)", ({ profile, origin }) => {
  let dist = '';
  let port = 0;
  let server: ChildProcess | undefined;
  let contentService: Server | undefined;
  const asked: string[] = [];

  /** The build's page, with the head tags a build has, which the server replaces. */
  const BUILT =
    '<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Reactome</title>' +
    '<base href="/" /><meta name="description" content="the build\'s own" /></head>' +
    `<body>${INDEX_MARKER}<app-root></app-root></body></html>`;

  const SUMMATION =
    'Apoptosis is a <i>distinct</i> form of cell death that is functionally and ' +
    'morphologically different from necrosis.';
  const APOPTOSIS = {
    dbId: 109581,
    stId: 'R-HSA-109581',
    displayName: 'Apoptosis',
    className: 'Pathway',
    schemaClass: 'Pathway',
    speciesName: 'Homo sapiens',
    hasDiagram: true,
    summation: [
      {
        dbId: 1,
        displayName: 's',
        className: 'Summation',
        schemaClass: 'Summation',
        text: SUMMATION,
      },
    ],
  };
  /** Ids the stub answers slowly, with a failure, or with a 404 that is not its own. */
  const SLOW = 'R-HSA-9000001';
  const FAILING = 'R-HSA-9000002';
  const FOREIGN_404 = 'R-HSA-9000003';

  /** A request as a crawler makes it, through the deployment's nginx. */
  const get = (
    address: string,
    headers: Record<string, string> = {
      host: 'beta.test.example',
      'x-forwarded-proto': 'https',
    }
  ) =>
    new Promise<{ status: number | undefined; html: string; ms: number }>((resolve, reject) => {
      const started = Date.now();
      const call = httpGet({ host: '127.0.0.1', port, path: address, headers }, (response) => {
        let html = '';
        response.on('data', (chunk: Buffer) => (html += chunk.toString()));
        response.on('end', () =>
          resolve({ status: response.statusCode, html, ms: Date.now() - started })
        );
      });
      call.on('error', reject);
    });
  const headOf = (html: string) => html.slice(0, html.indexOf('</head>'));
  const titleOf = (html: string) => /<title>([^<]*)<\/title>/.exec(html)?.[1];
  const metaOf = (html: string, key: string) =>
    new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)" />`).exec(html)?.[1];
  const canonicalOf = (html: string) => /<link rel="canonical" href="([^"]*)" \/>/.exec(html)?.[1];

  beforeAll(async () => {
    dist = await mkdtemp(path.join(tmpdir(), 'serve-prod-head-'));
    await writeFile(path.join(dist, 'index.html'), BUILT, 'utf8');
    await writeFile(
      path.join(dist, 'site-search-index.json'),
      JSON.stringify([
        {
          id: 1,
          url: '/about/what-is-reactome',
          title: 'What is Reactome?',
          body: 'Reactome is a database.',
          description: 'Reactome is a free database of pathways.',
        },
        { id: 2, url: '/about/news/42-a-story', title: 'A story', body: 'Something happened.' },
      ]),
      'utf8'
    );

    const contentPort = await freePort();
    const stub = createHttpServer((req, res) => {
      if (req.url === '/ContentService/data/database/version') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('98');
        return;
      }
      const id = decodeURIComponent(
        /^\/ContentService\/data\/query\/([^/?]+)$/.exec(req.url ?? '')?.[1] ?? ''
      );
      asked.push(id);
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (id === SLOW) setTimeout(() => json(200, { ...APOPTOSIS, stId: SLOW }), 4000);
      else if (id === FAILING) json(503, { code: 503, reason: 'SERVICE_UNAVAILABLE' });
      else if (id === FOREIGN_404) {
        res.writeHead(404, { 'Content-Type': 'text/html' });
        res.end('<html>Not Found</html>');
      } else if (id === 'R-HSA-109581' || id === '109581') json(200, APOPTOSIS);
      else
        json(404, { code: 404, reason: 'NOT_FOUND', messages: [`Id: ${id} has not been found`] });
    });
    contentService = stub;
    await new Promise<void>((resolve) => stub.listen(contentPort, '127.0.0.1', resolve));

    port = await freePort();
    server = spawn('node', [SCRIPT], {
      env: {
        ...process.env,
        DIST_DIR: dist,
        PORT: String(port),
        HOST: '127.0.0.1',
        SITE_PROFILE: profile,
        CONTENT_NODE_TARGET: `http://127.0.0.1:${contentPort}`,
        HEALTH_CONTENT_NODE: 'http://127.0.0.1:9/health',
        HEALTH_RENDER: 'http://127.0.0.1:9/health',
        HEALTH_MCP: 'http://127.0.0.1:9/health',
      },
      stdio: 'ignore',
    });
    expect(await waitForServer(`http://127.0.0.1:${port}`), 'the server came up').toBe(true);
  }, 40_000);

  afterAll(async () => {
    server?.kill('SIGTERM');
    contentService?.close();
    if (dist) await rm(dist, { recursive: true, force: true });
  });

  it('names the home page, describes the site, and keeps the rest of the page as built', async () => {
    const { status, html } = await get('/');
    expect(status).toBe(200);
    expect(titleOf(html)).toBe(HOME_TITLE);
    expect(metaOf(html, 'description')).toBe(SITE_DESCRIPTION);
    expect(canonicalOf(html)).toBe(`${origin}/`);
    expect(metaOf(html, 'og:url')).toBe(`${origin}/`);
    expect(metaOf(html, 'og:image')).toBe(`${origin}/assets/share/reactome-card.png`);
    // One of each: the build's title and description are replaced, not added to.
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(html.match(/<meta name="description"/g)).toHaveLength(1);
    expect(html).not.toContain("the build's own");
    expect(headOf(html)).toContain('<meta charset="utf-8" />');
    expect(headOf(html)).toContain('<base href="/" />');
    expect(html.endsWith(`<body>${INDEX_MARKER}<app-root></app-root></body></html>`)).toBe(true);
    // The deployment's line is still there, where one is named.
    expect(html.includes('window.__APP_ENV')).toBe(profile !== '');
  });

  it('titles and describes a content page from the build, at its canonical address', async () => {
    const { status, html } = await get('/about/what-is-reactome/?utm_source=x');
    expect(status).toBe(200);
    expect(titleOf(html)).toBe('What is Reactome? · Reactome');
    expect(metaOf(html, 'description')).toBe('Reactome is a free database of pathways.');
    expect(canonicalOf(html)).toBe(`${origin}/about/what-is-reactome`);
    expect(titleOf((await get('/about/news/42-a-story')).html)).toBe('A story · News · Reactome');
    // An old address names its new home.
    expect(canonicalOf((await get('/what-is-reactome')).html)).toBe(
      `${origin}/about/what-is-reactome`
    );
  });

  it("names an object's pages from the content service, at the stable id's address", async () => {
    for (const address of ['/content/detail/R-HSA-109581', '/content/detail/109581']) {
      const { status, html } = await get(address);
      expect(status, address).toBe(200);
      expect(titleOf(html), address).toBe('Apoptosis (R-HSA-109581) · Reactome');
      expect(metaOf(html, 'description'), address).toBe(
        'Apoptosis is a distinct form of cell death that is functionally and morphologically ' +
          'different from necrosis.'
      );
      expect(canonicalOf(html), address).toBe(`${origin}/content/detail/R-HSA-109581`);
      expect(html, address).toContain(INDEX_MARKER);
    }
    const browser = await get('/PathwayBrowser/R-HSA-109581?analysis=abc');
    expect(browser.status).toBe(200);
    expect(titleOf(browser.html)).toBe('Apoptosis · Pathway Browser · Reactome');
    expect(canonicalOf(browser.html)).toBe(`${origin}/PathwayBrowser/R-HSA-109581`);
  });

  // T019: what a crawler that runs no script reads of what the page is.
  it('describes the home page as a catalogue and a pathway as a dataset of the release', async () => {
    const structured = (html: string) =>
      [
        ...html.matchAll(
          /<script type="application\/ld\+json" id="structured-data">(.*?)<\/script>/g
        ),
      ].map(([, json]): unknown => JSON.parse(json ?? ''));
    expect(structured((await get('/')).html)).toEqual([
      expect.objectContaining({ '@type': 'DataCatalog', '@id': `${origin}/` }),
    ]);
    for (const address of ['/content/detail/R-HSA-109581', '/PathwayBrowser/R-HSA-109581']) {
      expect(structured((await get(address)).html), address).toEqual([
        expect.objectContaining({
          '@type': 'Dataset',
          identifier: 'R-HSA-109581',
          url: `${origin}/content/detail/R-HSA-109581`,
          version: '98',
        }),
      ]);
    }
    expect((await get('/about/what-is-reactome')).html).not.toContain('application/ld+json');
  });

  it('names the page asked for by its file name as the home page', async () => {
    const { status, html } = await get('/index.html');
    expect(status).toBe(200);
    expect(titleOf(html)).toBe(HOME_TITLE);
  });

  it('sends the default head, with a 200, when the content service is slow', async () => {
    const { status, html, ms } = await get(`/content/detail/${SLOW}`);
    expect(status).toBe(200);
    expect(ms).toBeLessThan(3000);
    expect(titleOf(html)).toBe('Reactome');
    expect(metaOf(html, 'description')).toBe(SITE_DESCRIPTION);
    expect(canonicalOf(html)).toBe(`${origin}/content/detail/${SLOW}`);
    expect(html).toContain(INDEX_MARKER);
  }, 10_000);

  it('sends the default head, with a 200, when the content service fails', async () => {
    const { status, html } = await get(`/PathwayBrowser/${FAILING}`);
    expect(status).toBe(200);
    expect(titleOf(html)).toBe('Pathway Browser · Reactome');
    expect(html).toContain(INDEX_MARKER);
  });

  // T021: an address that is no page is the same page, with a 404 and the
  // not-found head, so a crawler drops it and a reader still sees the site's
  // own not-found page.
  for (const [address, why] of [
    ['/no-such-page', 'a content-shaped path with no content'],
    ['/about/news/999-no-such-story', 'an article the build does not have'],
    ['/content/detail/R-HSA-0000404', 'a stable id the content service does not know'],
    ['/PathwayBrowser/R-HSA-0000404', 'the same in the Pathway Browser'],
  ])
    it(`answers 404 for ${why}, with the page and the not-found head`, async () => {
      const { status, html } = await get(address);
      expect(status).toBe(404);
      expect(titleOf(html)).toBe('Page not found · Reactome');
      expect(metaOf(html, 'robots')).toBe('noindex');
      expect(canonicalOf(html)).toBeUndefined();
      expect(metaOf(html, 'description')).toBeUndefined();
      expect(html.endsWith(`<body>${INDEX_MARKER}<app-root></app-root></body></html>`)).toBe(true);
    });

  it("sends a page, not a 404, on a 404 that is not the content service's own", async () => {
    const { status, html } = await get(`/content/detail/${FOREIGN_404}`);
    expect(status).toBe(200);
    expect(titleOf(html)).toBe('Reactome');
  });

  it('knows an article added to the build while it serves', async () => {
    // A rebuild rewrites the page index under a running server: a new article
    // must not be a 404 until the server is restarted.
    const file = path.join(dist, 'site-search-index.json');
    const read: unknown = JSON.parse(await readFile(file, 'utf8'));
    const index: unknown[] = Array.isArray(read) ? read : [];
    const added = { id: 3, url: '/about/news/43-added', title: 'Added', body: 'New.' };
    await writeFile(file, JSON.stringify([...index, added]));
    const { status, html } = await get('/about/news/43-added');
    expect(status).toBe(200);
    expect(titleOf(html)).toBe('Added · News · Reactome');
  });

  it('asks the content service the proxy table sends the pages to', () => {
    expect(asked).toContain('R-HSA-109581');
  });

  it(
    profile === 'production'
      ? "names reactome.org's origin, whatever name the request came by"
      : "names the request's own origin, as nginx forwards it",
    async () => {
      const plain = await get('/download-data', { host: 'other.test.example' });
      const named = await get('/download-data', { host: 'bad host/' });
      if (profile === 'production') {
        expect(canonicalOf(plain.html)).toBe('https://reactome.org/download-data');
        expect(canonicalOf(named.html)).toBe('https://reactome.org/download-data');
      } else {
        expect(canonicalOf(plain.html)).toBe('http://other.test.example/download-data');
        // A host no request could name is not written into the page.
        expect(canonicalOf(named.html)).toBe(`http://localhost:${port}/download-data`);
      }
    }
  );

  it('writes no protocol into the page but http or https', async () => {
    // X-Forwarded-Proto is nginx's, but a request that reached the server
    // directly may send its own: only the two protocols a page is served by
    // are taken from it, and anything else is the request's own.
    const { html } = await get('/download-data', {
      host: 'other.test.example',
      'x-forwarded-proto': 'javascript',
    });
    expect(canonicalOf(html)).toBe(
      profile === 'production'
        ? 'https://reactome.org/download-data'
        : 'http://other.test.example/download-data'
    );
    expect(html).not.toContain('javascript://');
  });
});
