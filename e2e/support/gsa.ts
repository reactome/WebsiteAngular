/**
 * ReactomeGSA's answers to loading its melanoma example, captured once from
 * the shared GSA service (e2e/fixtures), so no test loads a dataset on it: the
 * example list, the load and its status, and the dataset summary. A test that
 * submits an analysis answers that itself.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { isRecord } from './json';

interface Reply {
  status: number;
  body: unknown;
}

/** The captured replies, by the path after `/GSAServer/0.1/`. */
const example: [string, Reply][] = (() => {
  const read: unknown = JSON.parse(
    // __dirname, not import.meta.url: this package is CommonJS (analysis.spec.ts).
    readFileSync(join(__dirname, '..', 'fixtures', 'gsa-melanoma-example.json'), 'utf8')
  );
  if (!isRecord(read)) throw new Error('gsa-melanoma-example.json is not an object');
  return Object.entries(read).map(([path, reply]) => {
    if (!isRecord(reply) || typeof reply['status'] !== 'number')
      throw new Error(`gsa-melanoma-example.json: ${path} has no status`);
    return [path, { status: reply['status'], body: reply['body'] }];
  });
})();

/** Answers the page's requests for the melanoma example from the captured copy. */
export async function answerGsaExample(page: Page): Promise<void> {
  for (const [path, reply] of example) {
    const glob = `**/GSAServer/0.1/${path}${path === 'data/status' || path === 'data/summary' ? '/**' : ''}`;
    await page.route(glob, (route) =>
      route.fulfill({
        status: reply.status,
        contentType: typeof reply.body === 'string' ? 'text/plain' : 'application/json',
        body: typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body),
      })
    );
  }
}
