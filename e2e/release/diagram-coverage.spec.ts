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

// The species an inferred pathway is taken from: one the release infers its
// pathways for, named rather than numbered, so its taxonomy comes from the
// release too. A species the release curates directly instead (Mycobacterium
// tuberculosis) has no inferred pathways, and the test then fails, saying so.
const INFERRED_SPECIES = 'Mus musculus';
/** Diagram files asked for at most, while looking for one with reactions. */
const TRIES = 20;

interface Species {
  displayName: string;
  taxId: string;
}

interface Event {
  stId: string;
  displayName: string;
  schemaClass?: string;
  isInferred?: boolean;
  hasDiagram?: boolean;
}

/**
 * Reactions drawn: cytoscape's nodes of the `reaction` class (diagram.service.ts).
 * Not edges: a diagram of sub-pathway boxes has edges too, its flow lines.
 */
function reactionsInPage(): number {
  const container = document.querySelector('#cytoscape') as
    (HTMLElement & { _cyreg?: { cy?: { nodes(selector: string): { length: number } } } }) | null;
  return container?._cyreg?.cy?.nodes('.reaction').length ?? 0;
}

// An inferred pathway draws (research R2). The release document asks for one;
// the code suite draws an inferred species, but from recorded data. This is
// the release's own: a pathway inferred from human's by this release, whose own
// diagram has reactions. Not a top-level pathway's, nor any sub-pathway's: many
// diagrams are boxes for their sub-pathways, with no reactions, and the inferred
// diagrams' known failure (entities missing from their graph,
// e2e/diagram-behaviour.spec.ts) is in drawing reactions. So the species'
// inferred top-level pathways are walked, in the order the content service
// gives (which may change between releases), for the first inferred sub-pathway
// whose diagram file (the release's own, on the download site) has reactions;
// at most TRIES files are asked for, gently, so a release where none has
// reactions fails by name rather than at the test's timeout.
test.describe('An inferred pathway', { tag: '@middle' }, () => {
  test('of the release draws its reactions', async ({ context, request }, testInfo) => {
    const listed = await request.get('/ContentService/data/species/main');
    expect(listed.ok(), "the content service listed the release's species").toBe(true);
    const species = ((await listed.json()) as Species[]).find(
      (one) => one.displayName === INFERRED_SPECIES
    );
    expect(species, `${INFERRED_SPECIES} among the release's species`).toBeDefined();
    if (!species) return;

    const top = await request.get(`/ContentService/data/pathways/top/${species.taxId}`);
    expect(top.ok(), `the content service listed ${INFERRED_SPECIES}'s top-level pathways`).toBe(
      true
    );
    const inferredTop = ((await top.json()) as Event[]).filter(
      (pathway) => pathway.isInferred === true
    );
    // Never a skip: a release with no inferred pathway for a species it infers
    // for is the failure this is here to find.
    expect(
      inferredTop.length,
      `inferred top-level pathways for ${INFERRED_SPECIES}`
    ).toBeGreaterThan(0);
    let inferred: Event | undefined;
    const unanswered: string[] = [];
    const tried = new Set<string>();
    search: for (const parent of inferredTop) {
      const contained = await request.get(
        `/ContentService/data/pathway/${parent.stId}/containedEvents`
      );
      if (!contained.ok()) {
        unanswered.push(`${parent.stId}'s contained events (${contained.status()})`);
        continue;
      }
      // An object met again is sent as its bare dbId: only the objects count.
      const candidates = ((await contained.json()) as unknown[]).filter(
        (event): event is Event =>
          typeof event === 'object' &&
          event !== null &&
          (event as Event).schemaClass === 'Pathway' &&
          (event as Event).isInferred === true &&
          (event as Event).hasDiagram === true
      );
      for (const candidate of candidates) {
        if (tried.has(candidate.stId)) continue;
        if (tried.size >= TRIES) break search;
        tried.add(candidate.stId);
        const file = await request.get(`/download/current/diagram/${candidate.stId}.json`);
        if (!file.ok()) {
          unanswered.push(`${candidate.stId}'s diagram file (${file.status()})`);
          continue;
        }
        const diagram = (await file.json()) as { edges?: unknown[] };
        if ((diagram.edges?.length ?? 0) > 0) {
          inferred = candidate;
          break search;
        }
      }
    }
    expect(
      inferred,
      `an inferred pathway whose diagram has reactions, for ${INFERRED_SPECIES}, among ${tried.size} tried` +
        (unanswered.length
          ? `; ${unanswered.length} not answered, as ${unanswered.slice(0, 5).join(', ')}`
          : '')
    ).toBeDefined();
    if (!inferred) return;
    const { stId, displayName } = inferred;
    console.log(`Drawing ${stId}, inferred for ${INFERRED_SPECIES}`);

    const budget = 90_000;
    test.setTimeout(walkTimeout(1, 1, budget));
    const { failures } = await walkPathways(
      context,
      [{ name: `${displayName} (${stId})`, path: `/PathwayBrowser/${stId}` }],
      {
        lanes: 1,
        budget,
        // The species' own form, not human's it was inferred from, and its
        // reactions drawn, not only its boxes.
        after: async (page) => {
          if (!new URL(page.url()).pathname.includes(stId))
            return `drew, but landed on ${page.url()}`;
          const reactions = await page.evaluate(reactionsInPage);
          return reactions > 0 ? null : 'drew no reactions';
        },
      },
      testInfo
    );
    expect(failures, 'the inferred pathway drew').toEqual([]);
  });
});
