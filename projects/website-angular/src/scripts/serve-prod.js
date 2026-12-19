/**
 * Serves the production build with the same API proxying `ng serve` provides.
 *
 * beta.reactome.org used to serve `ng serve` output straight to the public
 * internet. That is ~143 unbundled ES modules and 13 MB per page load, which is
 * unnoticeable over loopback and unusable through a reverse proxy and CDN --
 * a homepage that took 2.5s locally took 160s on beta, and the Pathway Browser
 * frequently never finished at all. The production build is ~424 kB over about
 * a dozen requests, and is also what real users actually run.
 *
 * The proxy table is required from proxy.conf.js so it cannot drift from the
 * dev server's, and honours REACTOME_BACKEND the same way.
 */
const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const { createProxyMiddleware } = require('http-proxy-middleware');

const ROOT = path.resolve(__dirname, '../../../..');
// DIST_DIR exists so this can be tested against a directory a test controls.
// Unset -- which is every real deployment -- it is the build output as before.
const DIST = process.env.DIST_DIR
  ? path.resolve(process.env.DIST_DIR)
  : path.join(ROOT, 'dist/reactome/browser');
const PORT = Number(process.env.PORT) || 4200;
const HOST = process.env.HOST || '0.0.0.0';

const INDEX = path.join(DIST, 'index.html');

/**
 * Serving starts before the build exists.
 *
 * This runs alongside `ng build --watch`, so on a cold start the output
 * directory is empty for the minute or so the first build takes. Exiting then
 * would mean the container dies before it ever serves anything; instead wait,
 * and say so, since a silent wait looks identical to a hang.
 */
async function waitForBuild(timeoutMs = 15 * 60 * 1000) {
  if (fs.existsSync(INDEX)) return true;
  console.log(`Waiting for the production build to appear at ${DIST} ...`);
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    if (fs.existsSync(INDEX)) {
      console.log(`Build ready after ${Math.round((Date.now() - startedAt) / 1000)}s.`);
      return true;
    }
  }
  return false;
}

const {
  mountSearchAnswerProxy,
  mountAnalysisSummaryProxy,
  mountChatHandoffProxy,
} = require('./search-answer-proxy');
const { mountContactRoute } = require('./contact-route');
// TypeScript, which Node 24 loads with its types stripped (specs/038 T022).
const { PRODUCTION_ORIGIN, SITEMAP_PATH, pagesSitemap } = require(
  path.join(ROOT, 'tools/site-head/sitemap.ts')
);
const { headSource, renderHead } = require(path.join(ROOT, 'tools/site-head/head.ts'));

/**
 * Which deployment the page is, where it is not the build's own (specs/032 R2).
 *
 * The release server and reactome.org run beta's build and must not behave as
 * beta: beta's row sends ReactomeGSA's results to beta's Analysis Service and
 * turns DeltaSignal on. SITE_PROFILE names the row instead (`release`, or
 * `production` for reactome.org, T034); the page gets one line,
 * `window.__APP_ENV`, which the site reads before the build's own name
 * (environments.ts, runtimeProfileName). Unset -- beta, every development
 * server -- the page is sent exactly as built.
 *
 * Only the deployments environments.ts chooses at run time are accepted
 * (RUNTIME_PROFILES there; serve-prod.spec.ts holds the two lists equal). Any
 * other name stops the server before it listens: a typo here served as beta
 * would look right and report to the wrong places, which is the failure the
 * profile table was written to make unsayable.
 */
const RUNTIME_PROFILES = ['release', 'production'];
const SITE_PROFILE = process.env.SITE_PROFILE || '';
if (SITE_PROFILE && !RUNTIME_PROFILES.includes(SITE_PROFILE)) {
  console.error(
    `SITE_PROFILE "${SITE_PROFILE}" is not a deployment chosen when the site is served. ` +
      `Known: ${RUNTIME_PROFILES.join(', ')}.`
  );
  process.exit(1);
}
const PROFILE_LINE = SITE_PROFILE
  ? `<script>window.__APP_ENV=${JSON.stringify(SITE_PROFILE)};</script>`
  : '';

/** Where content-node's health report is: the deployment's own. */
const HEALTH_CONTENT_NODE = process.env.HEALTH_CONTENT_NODE || 'http://127.0.0.1:4400/health';

/**
 * The day the release went live on this deployment (specs/035 T084), as
 * content-node's health report gives it (`live`, `99:2026-12-18`, from
 * RELEASE_LIVE, which the release switch writes in the release's .env): one
 * line in the page,
 * `window.__RELEASE_LIVE`, which the site's release line shows in place of the
 * graph's own date when it names the release the database does
 * (utils/release-date.ts). No line when content-node says none, or cannot be
 * asked: the page shows the graph's date, as before.
 *
 * An answer is kept a minute (RELEASE_LIVE_REFRESH_MS, for the tests); a
 * failed ask (content-node not listening, an error, a second gone by) only
 * three seconds, so a page asked while a switch recreates content-node does not
 * go without its day for a minute after. One request at a time: a switch or a
 * rollback recreates content-node, and the page follows it. Beta's server reads beta's own
 * content-node, whose .env no switch writes: its pages carry no line, and show
 * the graph's date.
 */
const LIVE_REFRESH_MS = Number(process.env.RELEASE_LIVE_REFRESH_MS ?? 60_000);
const LIVE_RETRY_MS = 3_000;
let live = { until: -Infinity, line: '' };
let liveAsked;

function liveLine(body) {
  const said = /^([1-9]\d{0,3}):(\d{4}-\d{2}-\d{2})$/.exec(
    typeof body?.live === 'string' ? body.live : ''
  );
  if (!said) return '';
  const value = JSON.stringify({ release: said[1], date: said[2] });
  return `<script>window.__RELEASE_LIVE=${value};</script>`;
}

async function releaseLiveLine() {
  if (Date.now() >= live.until) {
    liveAsked ??= fetch(HEALTH_CONTENT_NODE, { signal: AbortSignal.timeout(1000) })
      .then((response) => {
        if (!response.ok) throw new Error(`content-node's health answered ${response.status}`);
        return response.json();
      })
      .then(
        (body) => ({ until: Date.now() + LIVE_REFRESH_MS, line: liveLine(body) }),
        () => ({ until: Date.now() + LIVE_RETRY_MS, line: '' })
      )
      .then((next) => {
        live = next;
        liveAsked = undefined;
      });
    await liveAsked;
  }
  return live.line;
}

/**
 * The page with the profile's line and the release's day first in its head,
 * before any of the app's scripts.
 */
function withProfile(html, liveLineNow) {
  const lines = PROFILE_LINE + liveLineNow;
  const head = /<head(\s[^>]*)?>/i.exec(html) || /<!doctype html>/i.exec(html);
  if (!head) return lines + html;
  const at = head.index + head[0].length;
  return html.slice(0, at) + lines + html.slice(at);
}

const app = express();
app.disable('x-powered-by');

// Before the proxy table and the static handler: this is our own route, not a
// pass-through, because it has to mint a caller token with a key the browser
// must never see.
mountSearchAnswerProxy(app);
mountAnalysisSummaryProxy(app);
mountChatHandoffProxy(app);
// The help-desk message from a search that found nothing: our own route, from
// before ContentService's /contact took a Turnstile token (content-node's now
// does; the ORCID form sends there, and reads its sitekey here).
mountContactRoute(app);

/**
 * How long a backend may stay silent before its request is given up: nginx's
 * longest read timeout for these routes (a diagram export, an analysis).
 */
const PROXY_TIMEOUT_MS = 300_000;

/**
 * A backend request lives no longer than the request it answers.
 *
 * http-proxy ends the backend request only on the client request's `aborted`
 * event, which Node no longer emits for a request whose body has been read --
 * every GET. So a page closed mid-request (a render given up after its time)
 * left its backend request running, and once the answer came there was nobody
 * to pipe it to: the answer was never read, so its socket was never closed.
 * Under load that held thousands of sockets to the content service, in
 * CLOSE-WAIT where the answer fitted the socket's buffer and ESTABLISHED where
 * it did not, until the content service slowed to seconds per answer.
 *
 * Bound to the response, not the request: the response closes when its client
 * goes away, before or after the backend has answered, and having finished it
 * is how a complete answer is told from an abandoned one.
 */
function releaseWithClient(proxyReq, _req, res) {
  const release = () => {
    if (!res.writableFinished) proxyReq.destroy();
  };
  if (res.destroyed) release();
  else res.once('close', release);
}

// Same backends the dev server proxies, so relative /ContentService calls work
// exactly as they do in development.
const proxyConfig = require(path.join(ROOT, 'proxy.conf.js'));

/**
 * Whether a proxy context takes a request. Contexts read the way the dev
 * server (Vite) reads them: one starting with `^` is a regex over the path and
 * query, any other is a path prefix.
 */
function contextMatcher(context) {
  const pattern = context.startsWith('^') ? new RegExp(context) : undefined;
  return pattern
    ? (_pathname, req) => pattern.test(req.url ?? '')
    : (pathname) => pathname === context || pathname.startsWith(`${context}/`);
}

for (const [context, options] of Object.entries(proxyConfig)) {
  // Selected with pathFilter rather than mounted with app.use(context, ...):
  // mounting makes Express strip the prefix before the proxy sees the request,
  // so /ContentService/data/... would reach the backend as /data/... and 404.
  const inContext = contextMatcher(context);
  app.use(
    createProxyMiddleware({
      // The dev server's `bypass` hook, honoured here too: a path it claims for
      // the app falls through to the static handler, which serves the app.
      pathFilter: (pathname, req) => inContext(pathname, req) && !options.bypass?.(req),
      target: options.target,
      changeOrigin: options.changeOrigin ?? true,
      secure: options.secure ?? true,
      pathRewrite: options.pathRewrite,
      proxyTimeout: PROXY_TIMEOUT_MS,
      on: {
        proxyReq: releaseWithClient,
        error: (err, _req, res) => {
          console.error(`[proxy] ${context}: ${err.message}`);
          if (res && 'writeHead' in res && !res.headersSent) {
            res.writeHead(502, { 'Content-Type': 'text/plain' });
            res.end('Upstream unavailable');
          }
        },
      },
    })
  );
}

/**
 * Which build is actually being served.
 *
 * "Is beta running main?" was being answered all day by fetching the site and
 * eyeballing the `main-<hash>.js` filename out of the markup. That hash is the
 * right signal -- Angular derives it from the bundle's contents, so it changes
 * exactly when the code does -- it simply was not addressable. Now it is.
 *
 * Read per request rather than at boot: `ng build --watch` rewrites this
 * directory underneath a running server, so a value captured at startup would
 * confidently describe a build that has since been replaced. That is the very
 * failure this exists to catch, and it would be reporting it about itself.
 */
app.get('/health', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  let html = '';
  try {
    html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  } catch {
    // Mid-rebuild, or pointed at a directory with no build in it. Both are
    // worth saying plainly rather than answering 500.
    return res.status(503).json({ ok: false, reason: 'no build in the output directory' });
  }
  const bundle = /\bmain-([A-Z0-9]+)\.js\b/.exec(html)?.[1] ?? null;
  let built = null;
  try {
    built = fs.statSync(path.join(DIST, 'index.html')).mtime.toISOString();
  } catch {
    // Not worth failing the check over.
  }
  const services = await surveyServices();
  // `ok` stays the *site's* answer, not the estate's. A monitor pointed here to
  // ask "is the website up" must not be told no because a sibling it does not
  // serve is down -- the site renders without the render service, and saying
  // otherwise would page somebody for the wrong thing. What is wrong is in
  // `services`, named. Not the build's directory: on a server that is a path
  // through a home directory, and the bundle already says which build this is.
  // The report is for checks on the server itself, on loopback (the image's
  // health check, the deploy checks): nginx answers /health with a 404 publicly.
  res.json({ ok: true, bundle, built, services });
});

/**
 * The services behind this one, asked rather than assumed.
 *
 * Every deployment fault on this box has had the same shape: something merged,
 * something else kept running the version from before it, and nothing said so.
 * A route was added to nginx pointing at content-node while content-node still
 * ran the image built before the endpoints existed, so a path Java used to
 * answer returned 404 until somebody happened to try it.
 *
 * So this reports what each one *is*, not merely that it answered: the build it
 * is running, the release it holds, how many endpoints it serves. Two services
 * disagreeing about the release is the thing to notice, and it is invisible if
 * all you have is a green tick each.
 *
 * Asked in parallel with a short timeout, because this is polled and must not
 * become the slow thing. A service that is down is reported as down; it is not
 * an error here, and it never makes the site's own answer false.
 */
async function surveyServices() {
  // Addresses, not assumptions. They default to where these run beside the site
  // today and are overridable, because a deployment that moves one should not
  // have to edit this file -- and because a test can then point them at a dead
  // port and assert what "down" looks like, which is the case that matters and
  // the one that cannot be observed on a box where they are all running.
  const targets = [
    {
      name: 'content-node',
      url: HEALTH_CONTENT_NODE,
    },
    { name: 'render', url: process.env.HEALTH_RENDER || 'http://127.0.0.1:4310/health' },
    { name: 'mcp', url: process.env.HEALTH_MCP || 'http://127.0.0.1:4320/health' },
  ];
  const entries = await Promise.all(
    targets.map(async ({ name, url }) => {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
        if (!response.ok) return [name, { up: false, status: response.status }];
        const body = await response.json();
        return [
          name,
          {
            up: true,
            // Each service names these differently and there is no value in
            // pretending otherwise -- what matters is that the fields exist to
            // compare between them, not that they share a schema.
            build: body.build ?? body.version ?? null,
            release: body.release ?? null,
            endpoints: Array.isArray(body.endpoints) ? body.endpoints.length : undefined,
          },
        ];
      } catch (error) {
        // Down, unreachable, or slower than the budget. All three are the same
        // answer to whoever is reading this, and none of them is this route's
        // failure.
        return [
          name,
          { up: false, reason: error?.name === 'TimeoutError' ? 'timeout' : 'unreachable' },
        ];
      }
    })
  );
  return Object.fromEntries(entries);
}

/**
 * The embeddable diagram (specs/009-embeddable-diagram), loaded by other sites.
 *
 * Its files are fetched from the partner's origin -- main.js as a module script,
 * which the browser refuses without the CORS header -- and they are replaced in
 * place on each release under the same names, so those revalidate; only its
 * content-named chunks are cached as immutable, like the site's. A file it does
 * not have is a 404: the site's index.html with a 200, which is what the
 * catch-all below would send, is a page a partner's browser would try to run.
 */
const EMBED_DIST = process.env.EMBED_DIST_DIR
  ? path.resolve(process.env.EMBED_DIST_DIR)
  : path.join(ROOT, 'dist/reactome-diagram/browser');
const embedHeaders = (res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
};
app.use(
  '/embed/diagram/v1',
  express.static(EMBED_DIST, {
    index: false,
    setHeaders: (res, filePath) => {
      embedHeaders(res);
      // Chunks are named by their content, so a name never changes meaning;
      // main.js and its source map, the loader and the demo keep their names
      // across releases.
      const name = path.basename(filePath);
      res.setHeader(
        'Cache-Control',
        /^chunk-[A-Z0-9]+\.js$/.test(name)
          ? 'public, max-age=31536000, immutable'
          : /\.(js|html|map)$/.test(name)
            ? 'no-cache'
            : 'public, max-age=86400'
      );
    },
  }),
  (_req, res) => {
    embedHeaders(res);
    res.status(404).type('text/plain').send('Not found');
  }
);

// The old diagram widget's address, which pages written for that widget still
// load (AllianceGenome's gene pages: spec 009, T048). The embed's loader is
// served there; it defines the old widget's interface, and loads the diagram's
// code from /embed/diagram/v1/. Nothing else the old widget had is here: its
// other files are a 404, not the site's page, which a browser would run.
app.use('/DiagramJs', (req, res) => {
  embedHeaders(res);
  if (
    (req.method !== 'GET' && req.method !== 'HEAD') ||
    req.path !== '/diagram/diagram.nocache.js'
  ) {
    res.status(404).type('text/plain').send('Not found');
    return;
  }
  res.setHeader('Cache-Control', 'no-cache');
  // By name under a root: Express refuses an absolute path through a dot
  // directory (a checkout under .claude/worktrees, say) with a 404.
  res.sendFile('reactome-diagram.js', { root: EMBED_DIST }, (error) => {
    if (error && !res.headersSent) res.status(404).type('text/plain').send('Not found');
  });
});

// Only build output named by its content is immutable: the bundles at the top
// of the build (main-XXXXXXXX.js, chunk-..., styles-...) and media/. Everything
// else keeps its name when it changes -- index.html, the content pages, uploads,
// assets -- so browsers check back (a 304 when unchanged). Cached for a year as
// immutable, a rewritten documentation page stayed old in every browser that
// had seen it; index.html cached would pin browsers to chunks that are gone.
const CONTENT_NAMED = /-[A-Z0-9]{8}\.[a-z0-9]+$/;
function contentNamed(filePath) {
  const relative = path.relative(DIST, filePath).split(path.sep);
  const inBuildRoot = relative.length === 1 || (relative.length === 2 && relative[0] === 'media');
  return inBuildRoot && CONTENT_NAMED.test(relative[relative.length - 1]);
}
// The build's robots.txt keeps every crawler off (a crawl of beta once took its
// host down), and every deployment serves the same build. reactome.org is the
// one to index, so production answers its own (specs/038 T003); every other
// deployment keeps the build's file.
//
// What production says is the old site's file with its dead paths (the old
// CMS's folders, CGIs) dropped and these choices:
// - The ContentService is allowed, all but its costly corners: the pages draw
//   their text from it in the browser, and a search engine that may not fetch
//   it sees empty pages. The exporter stays out (each answer is a drawing,
//   costly to make), as do citation export, search and the Analysis Service.
// - Bing is let in (the old file shut it out); the crawlers the old file
//   refused are still refused. nginx refuses some outright whatever this says
//   (block-ai-crawlers.conf).
// - The sitemap index is the release's, from the download site (nginx,
//   download-proxy.conf); the second sitemap is the site's own pages, made
//   here from the build (pagesSitemap below, T022).
const PRODUCTION_ROBOTS = [
  'User-agent: *',
  'Disallow: /AnalysisService/',
  'Disallow: /ContentService/exporter/',
  'Disallow: /ContentService/citation/export',
  'Disallow: /ContentService/search/',
  'Disallow: /ReactomeRESTfulAPI/',
  'Disallow: /content/query',
  'Disallow: /content/schema/',
  'Disallow: /content/detail/REACT_',
  'Crawl-delay: 10',
  '',
  'User-agent: Baiduspider',
  'User-agent: Yandex',
  'User-agent: YandexRenderResourcesBot',
  'User-agent: Linespider',
  'User-agent: MJ12bot',
  'User-agent: DataForSeoBot',
  'User-agent: DotBot',
  'User-agent: AhrefsBot',
  'User-agent: PetalBot',
  'User-agent: Bytespider',
  'User-agent: SemrushBot',
  'Disallow: /',
  '',
  `Sitemap: ${PRODUCTION_ORIGIN}/sitemapindex.xml`,
  `Sitemap: ${PRODUCTION_ORIGIN}${SITEMAP_PATH}`,
  '',
].join('\n');

/**
 * The site's own pages as a sitemap, on production alone: made once the build
 * is there (waitForBuild, below) from its page index, so it lists exactly the
 * content that build carries. Every other deployment answers 404, as for any
 * file it does not have. Until it is made, or if the build's index cannot be
 * read, 503: a crawler comes back for that, and an empty or partial sitemap
 * would tell it the pages had gone.
 */
let pagesSitemapXml = null;
function makePagesSitemap() {
  try {
    const index = JSON.parse(fs.readFileSync(path.join(DIST, 'site-search-index.json'), 'utf8'));
    pagesSitemapXml = pagesSitemap(index);
  } catch (error) {
    console.error(`serve-prod: no sitemap of the pages: ${error?.message}`);
  }
}
// Asked for by name, the page is still this deployment's, with its head
// filled, not the build's as built: however the name is spelled, since the
// static files below decode and normalise a path before they look
// (//index.html, /%69ndex.html, a/..%2F).
app.get(/.*/, (req, res, next) => {
  let asked;
  try {
    asked = path.posix.normalize(decodeURIComponent(req.path));
  } catch {
    return next();
  }
  if (asked === '/index.html') return servePage(req, res, '/');
  if (asked === '/robots.txt' && SITE_PROFILE === 'production') {
    res.setHeader('Cache-Control', 'no-cache');
    return res.type('text/plain').send(PRODUCTION_ROBOTS);
  }
  if (asked === SITEMAP_PATH && SITE_PROFILE === 'production') {
    res.setHeader('Cache-Control', 'no-cache');
    if (!pagesSitemapXml) {
      res.setHeader('Retry-After', '60');
      return res.status(503).type('text/plain').send('The sitemap is not ready.\n');
    }
    return res.type('application/xml').send(pagesSitemapXml);
  }
  return next();
});
app.use(
  express.static(DIST, {
    index: false,
    // A folder of the build is not an address to send anyone to: /content is
    // the content section's page, and the build's /content/ folder (its
    // content files) had it answered with a redirect to /content/ (T022).
    redirect: false,
    setHeaders: (res, filePath) => {
      res.setHeader(
        'Cache-Control',
        contentNamed(filePath)
          ? 'public, max-age=31536000, immutable'
          : /\.(json|html)$/.test(filePath)
            ? // Content pages, the search index, index.html: always current.
              'no-cache'
            : // Images, uploads, fonts: a few minutes, so a page's pictures are
              // not refetched on every view, and an edit shows within minutes.
              'public, max-age=300'
      );
    },
  })
);

/**
 * A page to show while a rebuild is in flight.
 *
 * `ng build --watch` empties and rewrites the output directory, so for the ten
 * to twenty seconds a build takes there is no index.html to send. Requests
 * landing in that window used to surface Express's ENOENT stack trace, which
 * reads like the site is broken rather than busy -- and someone reading it has
 * no way to tell those apart.
 *
 * 503 with Retry-After is the honest answer: the server is fine, the build is
 * not there yet. The page reloads itself so nobody has to sit and refresh.
 */
const REBUILDING = `<!doctype html><meta charset="utf-8"><title>Rebuilding…</title>
<meta http-equiv="refresh" content="4">
<style>
  body { font: 16px/1.5 system-ui, sans-serif; display: grid; place-items: center;
         height: 100vh; margin: 0; color: #123; background: #eff9fd; }
  div { text-align: center; }
  p { color: #567; }
</style>
<div>
  <h1>Rebuilding</h1>
  <p>A new build is being written. This page will refresh itself.</p>
</div>`;

/**
 * The API's own addresses that serve the site's API page: never stored.
 * The API under them is cached at the edge until a release's purge, and a
 * page kept there would outlive the next deploy's scripts (spec 011).
 */
const API_PAGE_ROOT = /^\/(ContentService|AnalysisService)\/?$/;

/**
 * Each page's head, filled before it is sent (specs/038 T016, T017): its
 * title, description, canonical address and link-card tags, which a crawler
 * or a link-card reader that runs no script would otherwise never see -- every
 * address was the same page titled "Reactome". On every deployment, beta's
 * included.
 *
 * The content service is asked as the pages ask it: through the proxy table,
 * at whatever this server sends `/ContentService/data/query/…` to, so it is
 * the deployment's own (never the public host round the edge and back). The
 * page index is the build's, read again when a rebuild replaces it.
 */
const CONTENT_SERVICE = (() => {
  const probe = '/ContentService/data/query/R-HSA-1';
  for (const [context, options] of Object.entries(proxyConfig)) {
    if (contextMatcher(context)(probe, { url: probe })) return options.target.replace(/\/+$/, '');
  }
  throw new Error('serve-prod: the proxy table sends nothing to the content service');
})();

/**
 * The origin canonical addresses name. Explicit where it is set (SITE_ORIGIN),
 * and reactome.org's on production, whatever name a request came in by;
 * elsewhere the request's own host and protocol, as nginx forwards them, so a
 * test site's addresses never name the public site.
 */
const SITE_ORIGIN = (() => {
  const set = process.env.SITE_ORIGIN;
  if (set) {
    let url;
    try {
      url = new URL(set);
    } catch {
      url = undefined;
    }
    if (!url || !/^https?:$/.test(url.protocol) || url.origin === 'null') {
      console.error(`SITE_ORIGIN "${set}" is not an http or https origin.`);
      process.exit(1);
    }
    return url.origin;
  }
  return SITE_PROFILE === 'production' ? PRODUCTION_ORIGIN : undefined;
})();
/** A host as a request may name it: a name or address, and a port. */
const HOST_HEADER =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i;
function originOf(req) {
  if (SITE_ORIGIN) return SITE_ORIGIN;
  const forwarded = String(req.headers['x-forwarded-proto'] ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const protocol = forwarded === 'https' || forwarded === 'http' ? forwarded : req.protocol;
  const host = String(req.headers.host ?? '');
  return `${protocol}://${HOST_HEADER.test(host) ? host.toLowerCase() : `localhost:${PORT}`}`;
}

/** The build's page index, read again when its file changes; undefined while it cannot be read. */
const PAGE_INDEX_FILE = path.join(DIST, 'site-search-index.json');
let pageIndex = { stamp: '', value: undefined };
async function refreshPageIndex() {
  let stamp = '';
  try {
    const stat = await fs.promises.stat(PAGE_INDEX_FILE);
    stamp = `${stat.mtimeMs}:${stat.size}`;
  } catch {
    // No index: every content page gets the default head, and none is a 404.
  }
  if (stamp === pageIndex.stamp) return;
  let value;
  try {
    value = stamp ? JSON.parse(await fs.promises.readFile(PAGE_INDEX_FILE, 'utf8')) : undefined;
  } catch {
    // Mid-rebuild: read again on the next page.
    value = undefined;
    stamp = '';
  }
  pageIndex = { stamp, value };
}

const heads = headSource({
  origin: SITE_ORIGIN ?? `http://localhost:${PORT}`,
  pageIndex: undefined,
  currentPageIndex: () => pageIndex.value,
  contentService: CONTENT_SERVICE,
});

/** The page's head tags that the served head replaces. */
const REPLACED_HEAD_TAGS =
  /<title\b[^>]*>[\s\S]*?<\/title>|<meta\s[^>]*\b(?:name="(?:description|robots|twitter:[^"]*)"|property="og:[^"]*")[^>]*>|<link\s[^>]*\brel="canonical"[^>]*>/gi;

/**
 * The page with its head's title, description, canonical address and card
 * tags replaced by `tags`: where its title was, else at the end of its head.
 */
function withHead(html, tags) {
  const end = html.search(/<\/head>/i);
  const headPart = end < 0 ? html : html.slice(0, end);
  const rest = end < 0 ? '' : html.slice(end);
  let placed = false;
  const replaced = headPart.replace(REPLACED_HEAD_TAGS, (tag) => {
    if (placed || !/^<title/i.test(tag)) return '';
    placed = true;
    return tags;
  });
  if (placed) return replaced + rest;
  if (end >= 0) return replaced + tags + rest;
  // No head at all (a page cut down to nothing): after the doctype.
  const doctype = /<!doctype html>/i.exec(replaced);
  if (!doctype) return tags + replaced;
  const at = doctype.index + doctype[0].length;
  return replaced.slice(0, at) + tags + replaced.slice(at);
}

/**
 * A page's head and status: never an error, and never a 404 but where the
 * head says the address is not a page.
 */
async function headOf(address, req) {
  try {
    await refreshPageIndex();
    const head = await heads.headFor(address, originOf(req));
    return { tags: renderHead(head), status: head.status };
  } catch (error) {
    console.error(`serve-prod: the page's head: ${error?.message}`);
    return { tags: undefined, status: 200 };
  }
}

/** The page could not be read: a rebuild in flight, or worse. */
function pageMissing(error, res) {
  if (error.code === 'ENOENT') {
    res.setHeader('Retry-After', '5');
    return res.status(503).type('html').send(REBUILDING);
  }
  res.status(500).type('text/plain').send('Could not read the build output');
}

/**
 * Client-side routing: anything not matched above is an Angular route, sent
 * as the build's page with the deployment's line and the address's head. An
 * address that is not a page (T021) is the same page with the not-found head
 * and a 404, so a crawler drops it and a reader still sees the site's own
 * not-found page. `address` is the one to fill the head for, where it is not
 * the request's own (index.html asked for by name is the home page).
 */
async function servePage(req, res, address = req.originalUrl) {
  res.setHeader('Cache-Control', API_PAGE_ROOT.test(req.path) ? 'no-store' : 'no-cache');
  // Read per request: a rebuild replaces the file in place.
  let html;
  try {
    html = await fs.promises.readFile(INDEX, 'utf8');
  } catch (error) {
    return pageMissing(error, res);
  }
  const [{ tags, status }, liveLineNow] = await Promise.all([
    headOf(address, req),
    releaseLiveLine(),
  ]);
  const page = withProfile(tags === undefined ? html : withHead(html, tags), liveLineNow);
  res.status(status).type('html').send(page);
}
// Not a page anywhere: production answers it above, every other deployment
// says it has no such file rather than sending the site's page with a 200.
app.get(SITEMAP_PATH, (_req, res) => res.status(404).type('text/plain').send('Not found'));
app.get(/.*/, (req, res) => servePage(req, res));

// Last: anything a route did not answer is answered here in JSON, never with
// Express's default page, which carries the stack trace (NODE_ENV is unset).
app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  const status = Number(error?.status || error?.statusCode) || 500;
  console.error(`serve-prod: ${error?.message}`);
  res.status(status >= 400 && status < 600 ? status : 500).json({
    detail: status < 500 ? 'The request could not be read' : 'Something went wrong',
  });
});

waitForBuild().then((ready) => {
  if (!ready) {
    console.error(`No production build appeared at ${DIST}. Giving up.`);
    process.exit(1);
  }
  if (SITE_PROFILE === 'production') makePagesSitemap();
  app.listen(PORT, HOST, () => {
    console.log(`Serving production build from ${DIST}`);
    console.log(`  http://${HOST}:${PORT}/`);
  });
});
