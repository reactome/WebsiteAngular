// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The middle set (specs/035 research R17, A4, AQ4) is the release checks
 * tagged `@middle`, run before cleanup removes a server's previous release:
 *
 *   E2E_BASE_URL=https://<site> E2E_SITE_ADDRESS=<address> \
 *     npx playwright test --project=release --grep @middle
 *
 * Which tests carry the tag is held here, item by item of R17's list, so that a
 * test cannot drop out of the set (its tag removed, its title changed, its file
 * renamed) or a long one slip into it, unseen. Playwright itself says which
 * tests the tag selects: `--list`, which loads the files and runs nothing.
 */

const ROOT = join(import.meta.dirname, '../..');

/** R17's items, and the tests that check each: file (under e2e/) and title path. */
const MIDDLE: Record<string, string[]> = {
  'the content and analysis services are on the same release (AQ4)': [
    'release/database-agreement.spec.ts › The database › the content service and the analysis service are on the same release',
  ],
  "an analysis of the site's examples runs, its result the served release's (AQ4)": [
    "release/analysis-release.spec.ts › An analysis › of the site's examples runs against the served release",
  ],
  'a DOI new in this release is found by search, and its pages open': [
    'release/new-doi.spec.ts › A DOI new in this release › is found by search, and its detail page and Pathway Browser view open on it',
  ],
  "the Table of Contents' NEW and UPDATED items carry the release's date": [
    "release/new-and-updated.spec.ts › the NEW and UPDATED items in the Table of Contents are this release's",
    "release/new-and-updated.spec.ts › the NEW and UPDATED items in the DOI listing are this release's",
    'release/content-currency.spec.ts › Release currency › the Table of Contents names the release the database serves',
    'release/content-currency.spec.ts › Release currency › the DOI listing names the release the database serves',
  ],
  'a diagram, its details panel, and an inferred pathway': [
    'release/diagram-details.spec.ts › A diagram › draws with its details panel open on a reaction of it',
    'release/diagram-coverage.spec.ts › An inferred pathway › of the release draws its reactions',
  ],
  'news and statistics name the release': [
    'release/content-currency.spec.ts › Release currency › the latest news item is for the current release',
    'release/content-currency.spec.ts › Release currency › the statistics page names the current release',
  ],
  "/download/current/ is the release's folder": [
    "release/download-files.spec.ts › Download catalogue › /download/current/ is the served release's folder",
  ],
};

interface Suite {
  title: string;
  specs?: { title: string; file: string }[];
  suites?: Suite[];
}

/** Every test `--grep @middle` selects in the release project, as `file › title › path`. */
function tagged(): string[] {
  const env = { ...process.env };
  // The suite's own setting would point it at a site; listing needs none.
  delete env['E2E_BASE_URL'];
  delete env['E2E_SITE_ADDRESS'];
  const run = spawnSync(
    process.execPath,
    [
      join(ROOT, 'node_modules/@playwright/test/cli.js'),
      'test',
      '--list',
      '--project=release',
      '--grep',
      '@middle',
      '--reporter=json',
    ],
    { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
  );
  if (run.status !== 0) throw new Error(`playwright --list failed: ${run.stderr}`);
  const report = JSON.parse(run.stdout) as { suites: Suite[] };
  const found: string[] = [];
  const walk = (suite: Suite, path: string[]) => {
    for (const spec of suite.specs ?? []) found.push([spec.file, ...path, spec.title].join(' › '));
    for (const inner of suite.suites ?? []) walk(inner, [...path, inner.title]);
  };
  // The top suites are the files, titled by their path.
  for (const file of report.suites) walk(file, []);
  return found.sort();
}

describe('the middle set', () => {
  it("is R17's list, test for test", { timeout: 60_000 }, () => {
    const expected = Object.values(MIDDLE).flat().sort();
    expect(new Set(expected).size, 'a test named under two items').toBe(expected.length);
    expect(tagged()).toEqual(expected);
  });
});
