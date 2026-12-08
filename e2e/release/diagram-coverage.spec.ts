import { test, expect } from '../support/release-guard';
import { walkPathways, walkTimeout } from '../support/pathway-walk';

// Every top-level pathway draws something.
//
// The release document asks for this directly -- "click on each of the top-level
// pathway names in the pathway hierarchy; a diagram should be drawn on the right
// for each of them" -- and it is 29 clicks a person otherwise makes by hand every
// release. It is also the broadest single guarantee in the suite: a change that
// breaks one family of diagrams while leaving the one pathway other tests happen
// to open intact would pass everything else and fail here.
//
// The list comes from the content service rather than being written down, so a
// pathway promoted to top level is covered the release it appears.

test.describe('Every top-level pathway', () => {
  test('draws a diagram or an illustration', async ({ context, request }, testInfo) => {
    const response = await request.get('/ContentService/data/pathways/top/9606');
    expect(response.ok(), 'the content service listed the top-level pathways').toBe(true);
    const pathways = (await response.json()) as { stId: string; displayName: string }[];

    // A floor, not an exact count: pathways get promoted, and a test that fails
    // when the data grows is a test people learn to ignore.
    expect(pathways.length, 'top-level pathways').toBeGreaterThan(25);

    // One lane against a deployed site, three against a local dev server.
    //
    // Three concurrent diagram loads is a fair use of a developer's machine and
    // far too much for beta, which is a single node process behind Cloudflare:
    // the burst had six pathways "not drawing" that render perfectly by hand.
    // Verification would rather be slow than wrong.
    const local = /localhost|127\.0\.0\.1/.test(process.env['E2E_BASE_URL'] ?? 'localhost');
    const lanes = local ? 3 : 1;
    // Each pathway's own budget. The largest draw in about five seconds from a
    // machine beside the site and in under a minute from a two-core runner far
    // from it, a dev build (local) slower still; the time each took is attached
    // to the report, so whether this is generous enough is a reading, not a guess.
    const budget = local ? 120_000 : 90_000;
    test.setTimeout(walkTimeout(pathways.length, lanes, budget));

    // A fresh page per pathway (pathway-walk.ts). Twenty-nine large diagrams in
    // one page leaves twenty-nine cytoscape instances' worth of canvases and
    // buffers behind, and the failures were all late in the walk -- pathways
    // that draw perfectly when asked for on their own.
    const { failures } = await walkPathways(
      context,
      pathways.map(({ stId, displayName }) => ({
        name: `${displayName} (${stId})`,
        path: `/PathwayBrowser/${stId}`,
      })),
      { lanes, budget },
      testInfo
    );

    expect(failures, 'top-level pathways that did not draw').toEqual([]);
  });
});
