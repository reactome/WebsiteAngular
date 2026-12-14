import { readFileSync } from 'node:fs';
import type { APIRequestContext } from '@playwright/test';
import type { AnalysisResult } from '../../projects/contract/analysis.ts';
import { test, expect, servedRelease } from '../support/release-guard';

/**
 * An analysis runs, and its result is the served release's (spec 035, AQ4 and
 * research R17, the middle set).
 *
 * The old Analysis tab showed a warning flag when the analysis service's data
 * was not the graph database's: an analysis file from another build. The new
 * Pathway Browser has no such flag, so the check in its spirit is the database
 * agreement (database-agreement.spec.ts) and this: the site's own examples
 * (`assets/data/analysis-examples`, as the smoke tests send them) analysed, and
 * the result tied to the release being served.
 *
 * The analysis service's result carries no release number of its own, so
 * "names the release" is read where the release is said:
 *
 *   - the analysis service, asked right after, says it analysed against the
 *     release the content service serves;
 *   - the result's first pathways are the release's: each, asked of the
 *     content service by its stable id, has the same database id and name;
 *   - opened in the Pathway Browser, the result is shown, and the page names
 *     the served release.
 *
 * Three analyses and one page: the UniProt example, the microarray example
 * (an expression analysis, its columns kept) and the UniProt example with
 * IntAct interactors.
 */

const EXAMPLES = 'projects/pathway-browser/src/assets/data/analysis-examples';
/** Pathways compared with the content service: the result's first page. */
const COMPARED = 20;

async function analyse(
  request: APIRequestContext,
  example: string,
  interactors = false
): Promise<AnalysisResult> {
  const data = readFileSync(`${EXAMPLES}/${example}.tsv`, 'utf8');
  const answer = await request.post(
    `/AnalysisService/identifiers/projection?pageSize=${COMPARED}&page=1` +
      (interactors ? '&interactors=true' : ''),
    { data, headers: { 'Content-Type': 'text/plain' } }
  );
  expect(answer.ok(), `the ${example} example analysed: ${answer.status()}`).toBe(true);
  const result = (await answer.json()) as AnalysisResult;
  expect(result.pathwaysFound, `pathways the ${example} example found`).toBeGreaterThan(0);
  expect(result.summary.interactors, `the ${example} example with interactors`).toBe(interactors);
  return result;
}

/** Each of the result's pathways is the content service's, in this release, by id and name. */
async function sameAsContent(request: APIRequestContext, result: AnalysisResult): Promise<void> {
  const ids = result.pathways.map((pathway) => pathway.stId);
  expect(ids.length, 'pathways on the result’s first page').toBeGreaterThan(0);
  const answer = await request.post('/ContentService/data/query/ids', {
    data: ids.join(','),
    headers: { 'Content-Type': 'text/plain' },
  });
  expect(answer.ok(), 'the content service answered for the result’s pathways').toBe(true);
  const known = new Map(
    ((await answer.json()) as { stId: string; dbId: number; displayName: string }[]).map((one) => [
      one.stId,
      one,
    ])
  );
  const differing = result.pathways
    .filter((pathway) => {
      const there = known.get(pathway.stId);
      return there?.dbId !== pathway.dbId || there.displayName !== pathway.name;
    })
    .map((pathway) => `${pathway.stId} (${pathway.dbId}, ${pathway.name})`);
  expect(differing, 'result pathways the content service does not have as named').toEqual([]);
}

test.describe('An analysis', () => {
  test.describe.configure({ timeout: 4 * 60 * 1000 });

  test(
    "of the site's examples runs against the served release",
    { tag: '@middle' },
    async ({ page, request }) => {
      const release = await servedRelease(request);

      const uniprot = await test.step('the UniProt example', () => analyse(request, 'uniprot'));
      await test.step('the microarray example, an expression analysis', async () => {
        const microarray = await analyse(request, 'microarray');
        expect(microarray.summary.type, 'the microarray example’s analysis').toBe('EXPRESSION');
        expect(microarray.expression.columnNames.length, 'its columns').toBeGreaterThan(0);
      });
      await test.step('the UniProt example with interactors', () =>
        analyse(request, 'uniprot', true));

      await test.step('the analysis service analysed against the served release', async () => {
        const answer = await request.get('/AnalysisService/database/version');
        const text = (await answer.text()).trim();
        expect(answer.ok(), `the analysis service's release: ${answer.status()}`).toBe(true);
        expect(text, "the analysis service's release").toBe(release);
      });

      await test.step('its pathways are the release’s', () => sameAsContent(request, uniprot));

      await test.step('the Pathway Browser shows it, naming the release', async () => {
        await page.goto(`/PathwayBrowser/?analysis=${uniprot.summary.token}`);
        // Hit counts beside the hierarchy's pathways: the result, drawn.
        await expect(page.locator('.tree-node .analysis').first()).toBeVisible({
          timeout: 90_000,
        });
        await expect(page.locator('.version-container .version')).toHaveAttribute(
          'title',
          `Reactome release ${release}`,
          { timeout: 60_000 }
        );
      });
    }
  );
});
