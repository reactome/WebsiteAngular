/**
 * Opening many pathways in the browser, one fresh page each, and saying of each
 * whether it drew and how long it took -- the walk behind the release checks
 * that every top-level pathway draws (diagram-coverage.spec.ts) and that every
 * pathway the release announcement names opens (new-in-this-release.spec.ts).
 *
 * "Drew" means something is on it: the diagram's cytoscape instance has
 * elements, or the illustration's SVG has content. A canvas exists before
 * anything is drawn on it, so its presence says nothing.
 *
 * A failure says how long it waited and what the page could not load, because
 * "no diagram appeared" alone, from a runner on the other side of the world, is
 * indistinguishable from a broken diagram: on 7 Dec two pathways that draw in
 * two seconds were reported that way, and nothing said whether they had been
 * given two seconds or three minutes, or why.
 */
import type { BrowserContext, Page, TestInfo } from '@playwright/test';

export interface Stop {
  /** What the reader knows it as, in the report. */
  name: string;
  /** The address to open, from the site's root. */
  path: string;
}

export interface Walked {
  /** One line per stop that failed, sorted. */
  failures: string[];
  /** Each stop's time to draw, slowest first. */
  timings: { name: string; seconds: number }[];
}

/** Whether the page has drawn a pathway: a diagram with elements, or an illustration with content. */
function drawnInPage(): boolean {
  const container = document.querySelector('#cytoscape') as
    (HTMLElement & { _cyreg?: { cy?: { elements(): { length: number } } } }) | null;
  const elements = container?._cyreg?.cy?.elements().length ?? 0;
  // The illustration's own SVG, in its container: `cr-ehld svg` alone also
  // matches the navigation wheel, which is there before the illustration is.
  const illustration = document.querySelector('cr-ehld #ehld svg');
  return elements > 0 || Boolean(illustration && illustration.childElementCount > 0);
}

const seconds = (since: number) => Math.round((Date.now() - since) / 100) / 10;

/**
 * Opens each stop and waits up to `budget` ms for it to draw, `lanes` at a time.
 * `after` may add a failure for a stop that drew (it returns the reason, or null).
 */
export async function walkPathways(
  context: BrowserContext,
  stops: Stop[],
  {
    lanes,
    budget,
    after,
  }: {
    lanes: number;
    budget: number;
    after?: (page: Page) => string | null | Promise<string | null>;
  },
  testInfo: TestInfo
): Promise<Walked> {
  const queue = [...stops];
  const failures: string[] = [];
  const timings: Walked['timings'] = [];

  const lane = async () => {
    for (let stop = queue.shift(); stop; stop = queue.shift()) {
      const page = await context.newPage();
      // What the page could not load, for the report: the usual reason a
      // pathway does not draw is a file or an answer it never got.
      const missing: string[] = [];
      page.on('requestfailed', (request) => {
        const error = request.failure()?.errorText ?? 'failed';
        // Abandoned by the page itself (an icon superseded, a request it no
        // longer wants): not something it failed to get.
        if (error !== 'net::ERR_ABORTED') missing.push(`${request.url()} (${error})`);
      });
      page.on('response', (response) => {
        if (response.status() >= 400) missing.push(`${response.url()} (${response.status()})`);
      });
      const started = Date.now();
      try {
        await page.goto(stop.path, { waitUntil: 'domcontentloaded', timeout: budget });
        await page.waitForFunction(drawnInPage, undefined, {
          timeout: Math.max(1, budget - (Date.now() - started)),
        });
        timings.push({ name: stop.name, seconds: seconds(started) });
        // Its own failure, not "nothing drawn": the page did draw.
        const problem = await Promise.resolve()
          .then(() => after?.(page) ?? null)
          .catch((error: unknown) => {
            // The edge guard's message is the run's, as below.
            if (/blocked by the site's edge/.test(String(error))) throw error;
            return `drew, but its check failed: ${String(error)}`;
          });
        if (problem) failures.push(`${stop.name} — ${problem}`);
      } catch (error) {
        // The edge guard stopping the run (support/release-guard.ts) closes the
        // pages with its message: that is the one to read, not this pathway's.
        if (/blocked by the site's edge/.test(String(error))) throw error;
        const failed = missing.length ? `; failed to load: ${missing.slice(0, 3).join(', ')}` : '';
        failures.push(
          `${stop.name} — nothing drawn after ${seconds(started)} s of ${budget / 1000} s` +
            ` (landed on ${page.url()})${failed}`
        );
      } finally {
        await page.close().catch(() => {});
      }
    }
  };

  await Promise.all(Array.from({ length: lanes }, () => lane()));
  failures.sort();
  timings.sort((a, b) => b.seconds - a.seconds);

  // Every time, not only on failure: how near the slowest came to its budget is
  // what says whether the budget is right.
  const table = timings.map((t) => `${t.seconds.toFixed(1).padStart(6)} s  ${t.name}`).join('\n');
  await testInfo.attach('time to draw', { body: table, contentType: 'text/plain' });
  const slowest = timings[0];
  if (slowest) {
    console.log(
      `${timings.length} of ${stops.length} drew; slowest ${slowest.seconds} s (${slowest.name}), budget ${budget / 1000} s each`
    );
  }
  return { failures, timings };
}

/** The test's own timeout for a walk: every stop at its full budget, plus room to start. */
export function walkTimeout(stops: number, lanes: number, budget: number): number {
  return Math.ceil(stops / lanes) * budget + 60_000;
}
