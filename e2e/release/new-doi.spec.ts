import type { APIRequestContext } from '@playwright/test';
import type { DoiPathway } from '../../projects/contract/content.ts';
import { test, expect } from '../support/release-guard';
import { walkPathways, walkTimeout } from '../support/pathway-walk';

/**
 * A pathway given its DOI in this release can be found, and its pages open on
 * it (spec 035, research R2).
 *
 * A curator used to choose NEW on the DOI listing, search the site for one,
 * and open its detail page and its Pathway Browser view. Which pathways are new
 * changes every release, but the release's own DOI list says which, so the
 * pathway is taken from it: the first NEW entry by stable id, the same one on
 * every run against the same release.
 *
 * Nothing about the pathway is read off what is checked: only its name and its
 * stable id, from the content service, and then the search must find that id,
 * and the pages must open on it.
 */

/** The NEW entry this checks, or a failure saying the release has none. */
async function newEntry(request: APIRequestContext): Promise<DoiPathway> {
  const answer = await request.get('/ContentService/data/content/doi');
  expect(answer.ok(), "the content service listed the release's DOIs").toBe(true);
  const listed = (await answer.json()) as DoiPathway[];
  const fresh = listed
    .filter((entry) => entry.releaseStatus === 'NEW')
    .sort((a, b) => a.stId.localeCompare(b.stId));
  const first = fresh[0];
  // Not a skip: a release whose DOI list names nothing new is either a release
  // with no new pathway, which a person should know, or a list gone wrong.
  if (!first) {
    throw new Error(
      `the release's DOI list (${listed.length} entries) has no NEW entry: there is no new DOI to check`
    );
  }
  console.log(`Checking ${first.stId} (${first.doi}), one of ${fresh.length} NEW DOIs`);
  return first;
}

test.describe('A DOI new in this release', { tag: '@middle' }, () => {
  test.describe.configure({ timeout: 4 * 60 * 1000 });

  test('is found by search, and its detail page and Pathway Browser view open on it', async ({
    page,
    context,
    request,
  }, testInfo) => {
    const entry = await newEntry(request);
    // The DOI names the pathway it was minted for: 10.3180/R-HSA-123456.2.
    expect(entry.doi, 'the DOI names its pathway').toContain(entry.stId);

    await test.step('search finds it by name', async () => {
      await page.goto(`/content/query?q=${encodeURIComponent(entry.displayName)}`);
      await expect(page.locator('.result-count')).toBeVisible({ timeout: 60_000 });
      const found = page.locator(`a.entry-name[href$="/content/detail/${entry.stId}"]`);
      await expect(found.first(), `a result linking to ${entry.stId}`).toBeVisible({
        timeout: 60_000,
      });
    });

    await test.step('its detail page opens on it', async () => {
      await page.goto(`/content/detail/${entry.stId}`);
      // The description's header names the object the page is about.
      await expect(page.locator('#details .header .name')).toContainText(entry.displayName, {
        timeout: 60_000,
      });
    });

    await test.step('its Pathway Browser view opens on it', async () => {
      const budget = 90_000;
      test.setTimeout(walkTimeout(1, 1, budget) + 2 * 60_000);
      const { failures } = await walkPathways(
        context,
        [{ name: `${entry.displayName} (${entry.stId})`, path: `/PathwayBrowser/${entry.stId}` }],
        {
          lanes: 1,
          budget,
          // On it: its own diagram, or, for a pathway drawn in its parent's,
          // that diagram with it selected; either way its id is in the address.
          // Its own diagram (or illustration) is the one fetched by its id, not
          // one left over.
          after: async (opened) => {
            const url = new URL(opened.url());
            if (!opened.url().includes(entry.stId)) return `drew, but landed on ${opened.url()}`;
            if (url.searchParams.has('select'))
              return url.searchParams.get('select') === entry.stId
                ? null
                : `drew, but selected ${url.searchParams.get('select')}`;
            const fetched = await opened.evaluate(
              (id) =>
                performance
                  .getEntriesByType('resource')
                  .some(
                    (resource) =>
                      resource.name.includes(`/diagram/${id}.json`) ||
                      resource.name.includes(`/ehld/${id}.svg`)
                  ),
              entry.stId
            );
            return fetched ? null : `drew, but not its own diagram or illustration (${entry.stId})`;
          },
        },
        testInfo
      );
      expect(failures, 'the Pathway Browser drew it').toEqual([]);
    });
  });
});
