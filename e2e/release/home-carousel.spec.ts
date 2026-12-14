import { test, expect } from '../support/release-guard';
import { ILLUSTRATED } from '../../projects/website-angular/src/app/home-page/home-carousel/illustrated';

/**
 * The homepage carousel's pathways are still top-level human pathways with an
 * illustration (an EHLD), under the names its captions give them. The list is
 * written down in the site; a release that renames one, moves it or drops its
 * illustration would otherwise leave the homepage showing the plain diagram, or
 * a broken picture, under a stale name.
 */
test('the homepage carousel shows top-level pathways that still have their illustrations', async ({
  request,
}) => {
  const response = await request.get('/ContentService/data/pathways/top/9606');
  expect(response.status()).toBe(200);
  const top = (await response.json()) as { stId: string; displayName: string; hasEHLD?: boolean }[];
  const byId = new Map(top.map((p) => [p.stId, p]));
  const problems = ILLUSTRATED.flatMap(({ stId, name }) => {
    const pathway = byId.get(stId);
    if (!pathway) return [`${stId} (${name}) is not a top-level human pathway`];
    return [
      ...(pathway.hasEHLD ? [] : [`${stId} (${name}) has no illustration`]),
      ...(pathway.displayName === name ? [] : [`${stId} is now called ${pathway.displayName}`]),
    ];
  });
  expect(problems).toEqual([]);
});

/**
 * Each of them is drawn by the exporter's SVG, which the carousel shows on
 * every screen, and stays light enough to: 230-700 KB unpacked at V98
 * (75-265 KB on the wire). A release whose drawing of one grows past 1 MB, as
 * the featured V98 pathway's 15 MB drawing would, should be looked at before
 * the homepage asks every visitor for it.
 */
const DRAWING_BUDGET = 1024 * 1024;

test("the homepage carousel's drawings answer, each within its budget", async ({ request }) => {
  const problems: string[] = [];
  for (const { stId, name } of ILLUSTRATED) {
    const response = await request.get(`/ContentService/exporter/diagram/${stId}.svg`);
    const type = response.headers()['content-type'] ?? '';
    const size = (await response.body()).length;
    if (response.status() !== 200 || !type.startsWith('image/svg+xml'))
      problems.push(`${stId} (${name}) answered ${response.status()} ${type}`);
    else if (size > DRAWING_BUDGET) problems.push(`${stId} (${name}) is ${size} bytes`);
  }
  expect(problems).toEqual([]);
});
