import { test, expect } from '@playwright/test';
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
