import { test, expect } from '../support/release-guard';
import { walkPathways, walkTimeout } from '../support/pathway-walk';
import { readFileSync, readdirSync } from 'node:fs';

/**
 * Everything the release announcement says is new actually opens.
 *
 * The release document asks a person to check that "a newly added pathway,
 * reaction and complex render" -- which a test cannot hardcode, because what is
 * new changes every release. It does not need to: the announcement we publish
 * names them, and that list is in the repo.
 *
 * It writes them as bare dbIds -- `/PathwayBrowser/#1280218` -- which is how the
 * old browser addressed a pathway. Until #182 none of those links worked at all:
 * 278 of them across the news, 24 in the current release's announcement, every
 * one opening the browser with no pathway in it. So this checks both halves at
 * once, the links and the pathways they point at.
 */

const NEWS = 'projects/website-angular/content/about/news';

/** The newest release announcement in the repo, and the pathways it links. */
function announced(): { file: string; ids: string[] } {
  const files = readdirSync(NEWS).filter(
    (name) => /released|news/i.test(name) && name.endsWith('.mdx')
  );
  // Named with a leading sequence number, so the highest is the newest.
  const newest = files
    .map((name) => ({ name, order: Number(/^(\d+)/.exec(name)?.[1] ?? 0) }))
    .sort((a, b) => b.order - a.order)[0];
  if (!newest) return { file: '', ids: [] };

  const body = readFileSync(`${NEWS}/${newest.name}`, 'utf8');
  const ids = [
    ...new Set(
      [...body.matchAll(/PathwayBrowser\/#(\d{4,}|R-[A-Z]{3}-\d+)/g)].map((match) => match[1])
    ),
  ];
  return { file: newest.name, ids };
}

test.describe('What the release announcement says is new', () => {
  test('every pathway it links to opens', async ({ context }, testInfo) => {
    const { file, ids } = announced();
    test.skip(!ids.length, `no pathway links found in ${file || 'any announcement'}`);
    console.log(`Checking ${ids.length} pathways linked from ${file}`);

    // As the top-level walk does (diagram-coverage.spec.ts): one at a time
    // against a deployed site, three against a local server. Three at a time
    // against the deployed site, from a runner, overran this test's twelve
    // minutes on 7 Dec without a word about which pathways were slow.
    const local = /localhost|127\.0\.0\.1/.test(process.env['E2E_BASE_URL'] ?? 'localhost');
    const lanes = local ? 3 : 1;
    const budget = 90_000;
    test.setTimeout(walkTimeout(ids.length, lanes, budget));

    const { failures } = await walkPathways(
      context,
      // Exactly as the announcement writes it, fragment and all.
      ids.map((id) => ({ name: id, path: `/PathwayBrowser/#${id}` })),
      {
        lanes,
        budget,
        // And it left the reader on a stable id. A dbId is not stable across
        // releases, so a URL carrying one is a URL not worth keeping -- an old
        // link should hand over a good one.
        after: (page) => {
          const landed = new URL(page.url()).pathname;
          return /R-[A-Z]{3}-\d+/.test(landed)
            ? null
            : `opened but left a dbId in the URL: ${landed}`;
        },
      },
      testInfo
    );

    expect(failures, `announced pathways that did not open, from ${file}`).toEqual([]);
  });
});
