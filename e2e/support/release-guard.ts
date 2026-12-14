/**
 * The release suite's `test`: Playwright's, with every answer from the site
 * asked first whether the edge in front of it sent it instead.
 *
 * On 7 Dec a run from a GitHub runner was turned away by Cloudflare's bot
 * protection part of the way through. What the report said was a version
 * compare that had read 136 lines of Cloudflare's "Access denied" page as the
 * release number, and pathways that "did not draw". Nothing was wrong with the
 * release; the run had not been let in. A blocked run now fails saying so, and
 * where:
 *
 *   - before each test, one request asks the site for its release: a run the
 *     edge refuses outright stops there, before any check has a chance to
 *     misread the refusal;
 *   - the tests' own API requests (`request`) throw on a block, in place of
 *     handing the check the edge's page;
 *   - the browser's answers from the site are watched, and the first block
 *     closes the test's pages with the message, so the step it was on fails
 *     with it rather than timing out on a page that will never draw.
 *
 * The judging itself is tools/release-check/edge-block.ts, tested there.
 */
import { test as base, type APIRequestContext, type APIResponse } from '@playwright/test';
import { blockedMessage, edgeBlock, mayBeBlock } from '../../tools/release-check/edge-block.ts';

export { expect } from '@playwright/test';

/** Throws the blocked-run message if `response` is the edge's rather than the site's. */
export async function refuseBlock(response: APIResponse): Promise<APIResponse> {
  const headers = response.headers();
  if (!mayBeBlock(response.status(), headers)) return response;
  const body = await response.text().catch(() => undefined);
  const reason = edgeBlock({
    status: response.status(),
    headers,
    ...(body === undefined ? {} : { body }),
  });
  if (reason) throw new Error(blockedMessage(response.url(), reason));
  return response;
}

const REQUESTS = ['fetch', 'get', 'head', 'post', 'put', 'patch', 'delete'] as const;

/** `request`, with each answer from the site through refuseBlock. */
function guarded(request: APIRequestContext, site: string | undefined): APIRequestContext {
  // Only the site's answers: another host's edge refusing is that host's matter.
  const ours = (response: APIResponse) => !site || new URL(response.url()).origin === site;
  return new Proxy(request, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value !== 'function') return value;
      if (!(REQUESTS as readonly (string | symbol)[]).includes(property)) {
        return (value as (...args: unknown[]) => unknown).bind(target);
      }
      return async (...args: unknown[]) => {
        const response = await (value as (...a: unknown[]) => Promise<APIResponse>).apply(
          target,
          args
        );
        return ours(response) ? refuseBlock(response) : response;
      };
    },
  });
}

/**
 * The release the site serves, from its database: the number every currency
 * check compares against. A number or nothing -- an answer that is not one (an
 * error page the edge let through, say) fails here, saying what came back.
 */
export async function servedRelease(request: APIRequestContext): Promise<string> {
  const response = await refuseBlock(await request.get('/ContentService/data/database/version'));
  const text = (await response.text()).trim();
  if (!response.ok() || !/^\d+$/.test(text)) {
    throw new Error(
      `the site did not say which release it serves: ${response.status()} ${JSON.stringify(text.slice(0, 120))}`
    );
  }
  return text;
}

export const test = base.extend<{ edgeGuard: void }>({
  request: async ({ request, baseURL }, use) => {
    await use(guarded(request, baseURL ? new URL(baseURL).origin : undefined));
  },
  edgeGuard: [
    async ({ context, request, baseURL }, use) => {
      // Before anything else: is this run let in at all? Only that: a version
      // that is wrong or missing is for the checks that read it to say.
      await refuseBlock(await request.get('/ContentService/data/database/version'));

      const site = baseURL ? new URL(baseURL).origin : undefined;
      const blocks: string[] = [];
      const reading: Promise<void>[] = [];
      context.on('response', (response) => {
        if (site && new URL(response.url()).origin !== site) return;
        const headers = response.headers();
        if (!mayBeBlock(response.status(), headers)) return;
        reading.push(
          response
            .text()
            .catch(() => undefined)
            .then(async (body) => {
              const reason = edgeBlock({
                status: response.status(),
                headers,
                ...(body === undefined ? {} : { body }),
              });
              if (!reason) return;
              const message = blockedMessage(response.url(), reason);
              blocks.push(message);
              // Whatever the test is waiting on fails now, with this message,
              // rather than at its timeout with one about the page.
              if (blocks.length === 1) await context.close({ reason: message }).catch(() => {});
            })
        );
      });

      await use();

      await Promise.allSettled(reading);
      // Also when the test passed regardless: part of what it was meant to
      // look at was never shown it.
      if (blocks.length) throw new Error(blocks[0]);
    },
    { auto: true },
  ],
});
