import { test, expect } from '../support/release-guard';
import { walkPathways, walkTimeout } from '../support/pathway-walk';

/**
 * A diagram with its details panel open on one of its reactions (spec 035,
 * research R17, the middle set).
 *
 * What a person used to do after the switch: open a pathway, click a reaction
 * in it, and read its details. The pathway is a long-standing one (Intrinsic
 * Pathway for Apoptosis, in Reactome since its first releases); the reaction is
 * taken from the release's own diagram of it, the one with the lowest id, so
 * nothing about it is written down here but the pathway.
 *
 * Drawn, selected, described: the diagram has elements, the reaction is the
 * diagram's selection, and the details panel names it by its stable id and its
 * name as the content service gives them.
 */

const PATHWAY = 'R-HSA-109606';

interface DiagramFile {
  edges?: { reactomeId?: number }[];
}

/** The ids of what the diagram has selected, by its graph's stable id. */
function selectedInPage(): string[] {
  const container = document.querySelector('#cytoscape') as
    | (HTMLElement & {
        _cyreg?: {
          cy?: { elements(selector: string): { map<T>(f: (e: { data(k: string): T }) => T): T[] } };
        };
      })
    | null;
  const selected = container?._cyreg?.cy?.elements(':selected');
  return selected ? selected.map((element) => String(element.data('graph.stId'))) : [];
}

test.describe('A diagram', () => {
  test(
    'draws with its details panel open on a reaction of it',
    { tag: '@middle' },
    async ({ context, request }, testInfo) => {
      const file = await request.get(`/download/current/diagram/${PATHWAY}.json`);
      expect(file.ok(), `the release's diagram of ${PATHWAY}`).toBe(true);
      const ids = ((await file.json()) as DiagramFile).edges
        ?.map((edge) => edge.reactomeId)
        .filter((id): id is number => typeof id === 'number')
        .sort((a, b) => a - b);
      const first = ids?.[0];
      expect(first, `a reaction in the diagram of ${PATHWAY}`).toBeDefined();
      const answer = await request.get(`/ContentService/data/query/${first}`);
      expect(answer.ok(), `the content service knows reaction ${first}`).toBe(true);
      const reaction = (await answer.json()) as { stId: string; displayName: string };
      console.log(`Selecting ${reaction.stId} in ${PATHWAY}`);

      const budget = 90_000;
      test.setTimeout(walkTimeout(1, 1, budget) + 60_000);
      const { failures } = await walkPathways(
        context,
        [
          {
            name: `${PATHWAY} with ${reaction.stId} selected`,
            path: `/PathwayBrowser/${PATHWAY}?select=${reaction.stId}&tab=details`,
          },
        ],
        {
          lanes: 1,
          budget,
          after: async (page) => {
            if (!new URL(page.url()).pathname.endsWith(`/${PATHWAY}`))
              return `drew, but landed on ${page.url()}`;
            // Selected in the diagram, not only named in the address.
            await expect
              .poll(() => page.evaluate(selectedInPage), { timeout: 30_000 })
              .toContain(reaction.stId);
            const overview = page.locator('cr-details-panel cr-description-overview').first();
            await expect(overview, 'the details panel, on the reaction').toContainText(
              reaction.stId,
              { timeout: 60_000 }
            );
            await expect(page.locator('cr-details-panel').first()).toContainText(
              reaction.displayName
            );
            return null;
          },
        },
        testInfo
      );
      expect(failures, 'the diagram and its details').toEqual([]);
    }
  );
});
