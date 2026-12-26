// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { endpoints } from './registry.ts';

/**
 * The order requests are matched in (spec 040 T029, as content-node's
 * fixtures/route-order.json): a family added, moved or reordered changes
 * which route answers a path two templates match, so the order is recorded
 * and a change to it is a change to the fixture, seen in review.
 */
const RECORDED = JSON.parse(
  readFileSync(new URL('./fixtures/route-order.json', import.meta.url), 'utf8')
) as string[];
const routes = endpoints.map((e) => `${(e.method ?? 'get').toUpperCase()} ${e.path}`);

describe('the registry', () => {
  it('matches routes in the recorded order', () => {
    expect(routes).toEqual(RECORDED);
  });

  it('holds each route once, every one under /AnalysisService', () => {
    expect(new Set(routes).size).toBe(routes.length);
    for (const e of endpoints) expect(e.path).toMatch(/^\/AnalysisService\/[^/]/);
  });
});
