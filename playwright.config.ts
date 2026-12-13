import { defineConfig, devices } from '@playwright/test';
import { EMBED_PORT, HOST_PAGE_PORT } from './e2e/support/embed-ports';
import { browserOptions, resolveInNode, siteAddress } from './e2e/support/site-address';

// By default the suite spins up its own `ng serve` on :4200. Set E2E_BASE_URL to
// run against something already running instead -- another local port, or a
// deployed environment:
//
//   E2E_BASE_URL=http://localhost:4310 npm run e2e
//   E2E_BASE_URL=https://beta.reactome.org npm run e2e
//
// Backend calls are host-relative (environment.ts derives them from
// window.location.origin), so a local server needs the /ContentService,
// /AnalysisService and /GSAServer entries in proxy.conf.json to reach a real
// backend. A deployed environment already routes those itself.
const externalBaseURL = process.env['E2E_BASE_URL'];

// E2E_PORT asks for a server of our own on a port nothing else is using, and is
// what the pre-push gate sets.
//
// The default of 4200 reuses whatever is already serving there, which is what
// you want while developing -- one `ng serve` with hot reload, many test runs.
// It is emphatically not what a gate wants. On a host that keeps a deployed
// build on 4200, reuse means the suite tests that build and not the working
// tree: `diagram-behaviour.spec.ts` failed for eight hours against a `dist/`
// that predated the fix it asserts, while CI was green (#243). The dangerous
// direction is the other one -- passing on a tree that is broken.
//
// A distinct port rather than `reuseExistingServer: false` on 4200, because the
// latter makes playwright abort on "port already in use", which on this host
// would mean stopping beta before every push.
const ownPort = process.env['E2E_PORT'];
const baseURL = externalBaseURL || `http://localhost:${ownPort || '4200'}`;

// E2E_SITE_ADDRESS reaches the site at that address instead of where DNS says,
// keeping its name: how the release checks run against a published site from a
// machine that can reach its server directly, rather than through an edge that
// turns automated visitors away (e2e/support/site-address.ts). The server's
// certificate need not be the public one there, so it is not checked.
const siteMap = siteAddress(externalBaseURL, process.env['E2E_SITE_ADDRESS']);
// The config is loaded by every worker, so this reaches the tests' requests.
if (siteMap) resolveInNode(siteMap);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  // A recording names real people until they are replaced: however the run
  // was started, they are replaced before it ends (e2e/README.md).
  ...(process.env['E2E_RECORD'] === '1'
    ? { globalTeardown: './e2e/support/placeholder-people.ts' }
    : {}),
  retries: process.env['CI'] ? 2 : 0,
  workers: process.env['CI'] ? 1 : undefined,
  // html for a person, json for `scripts/check-flaky.mjs`. Flakiness is
  // otherwise only in the log, where nobody reads it -- see #217.
  reporter: [
    ['html'],
    [
      'json',
      { outputFile: process.env['PLAYWRIGHT_JSON_REPORT'] || 'playwright-report/report.json' },
    ],
  ],
  /**
   * Longer than playwright's 30s default, because two specs wait up to 45s for
   * a page and could never reach it.
   *
   * `content-pages.spec.ts` and `interactive-state.spec.ts` both define
   * `LOAD = 45_000` and pass it to assertions. Under a 30s per-test ceiling
   * that budget was unreachable: the test was killed first, and what the report
   * said was `TIMEDOUT` rather than which assertion failed and what it saw. A
   * stated timeout that cannot be used is worse than a short one, because it
   * reads as deliberate.
   *
   * 60s leaves room for the slowest of those plus the page load they share it
   * with. The cost is that a genuinely hung test takes a minute rather than
   * thirty seconds to say so, which is paid only by runs that were going to be
   * red anyway.
   */
  timeout: 60_000,
  use: {
    baseURL,
    trace: 'on-first-retry',
    ...(siteMap ? { ignoreHTTPSErrors: true, launchOptions: browserOptions(siteMap) } : {}),
  },
  // Two suites, because they answer different questions.
  //
  //   code     is the code right? Runs on every push and while developing. It
  //            must not depend on freshly generated release data, and anything
  //            that needs a backend feature the target may not have asks first
  //            and skips with a reason.
  //
  //   release  is the release right? Run after the release process has generated
  //            the database and published the files: every top-level pathway
  //            draws, every download link resolves, the version and the news and
  //            the statistics all say the release we are actually serving.
  //
  // The split is the directory: e2e/release/** is the second suite. It exists
  // because the whole of one day's CI trouble was release checks failing in a
  // code-verification context -- endpoints the target lacked, data it did not
  // have, and 29 diagram loads on a two-core runner.
  projects: [
    {
      name: 'code',
      use: { ...devices['Desktop Chrome'] },
      // E2E_ACCESSIBILITY_APART=1 leaves out the accessibility check and the
      // keyboard test, which CI runs as a sharded run of their own: a shard is
      // a run of tests in file order, so these slow sweeps (some 20 minutes on
      // one worker) would otherwise all land in the first shard.
      testIgnore:
        process.env['E2E_ACCESSIBILITY_APART'] === '1'
          ? ['**/release/**', '**/accessibility/**', '**/keyboard.spec.ts']
          : '**/release/**',
    },
    {
      name: 'release',
      use: { ...devices['Desktop Chrome'] },
      testMatch: '**/release/**',
      // One retry, not the suite's two. These are sweeps against a published
      // site -- twenty-one diagram loads in one case -- so a second attempt is
      // worth having for a dropped connection, and a third only costs another
      // twelve minutes to reach the same answer. Retrying was a large part of
      // why the release job never finished inside its budget.
      retries: process.env['CI'] ? 1 : 0,
      // One page at a time. The site budgets each visitor 64 requests in
      // flight (deploy/nginx, limit_conn), and a cold page asks for about 40:
      // four workers from one address had the site refuse script chunks with
      // 503, and pages that never drew failed checks about the release.
      workers: 1,
    },
  ],
  // Only manage a server when we're the ones who started it.
  ...(externalBaseURL
    ? {}
    : {
        webServer: [
          {
            // npm appends extra args to the end of the script string, so this
            // becomes `... && ng serve --port <n>` and still runs the content
            // staging that the search specs need.
            command: ownPort ? `npm run start:simple -- --port ${ownPort}` : 'npm run start:simple',
            url: baseURL,
            // Never reuse when we asked for our own port: the point is to serve
            // the tree under test.
            reuseExistingServer: !process.env['CI'] && !ownPort,
            // A cold Angular build well exceeds playwright's 60s default, and the
            // gate always pays for one because it never reuses.
            timeout: ownPort ? 300_000 : 180_000,
          },
          // The embeddable diagram and a partner's page, each on an origin of its
          // own (e2e/embed-diagram.spec.ts): the point is to test it where it
          // runs, which is never the site's own origin. The development build
          // asks the host its code came from for data, as the served builds do
          // (spec 009, T043); the harness answers from recordings, and a
          // recording run's requests are passed on to the site's server.
          //
          // Built into a directory of its own: dist/reactome-diagram is what
          // serve-prod publishes at /embed/diagram/v1/, so building the
          // development configuration there replaced beta's embed with one that
          // loads its code from localhost:4340 -- on every e2e run and every
          // pre-push preflight on this machine.
          {
            // Its code and pictures load from the address it is served at, as
            // the served builds' do: no build names its host (spec 009, T043).
            command:
              'npx ng build reactome-diagram-element --configuration development --output-path dist/e2e/reactome-diagram && ' +
              `node e2e/support/static-server.mjs dist/e2e/reactome-diagram/browser ${EMBED_PORT} --backend=${baseURL}`,
            url: `http://localhost:${EMBED_PORT}/reactome-diagram.js`,
            reuseExistingServer: false,
            timeout: 300_000,
          },
          {
            // The pages name the embed's default address; served pointing at this run's.
            command: `node e2e/support/static-server.mjs specs/009-embeddable-diagram/host-page ${HOST_PAGE_PORT} http://localhost:${EMBED_PORT}/`,
            url: `http://localhost:${HOST_PAGE_PORT}/`,
            reuseExistingServer: false,
          },
        ],
      }),
});
