/**
 * Retakes fixtures/psicquic-ontology.json, the ontology terms the MI-score
 * reads (spec 033 T009), asking EBI's ontology service as miscore 1.3.14
 * asks it: each branch's term, then its descendants with `size=1000`, of
 * which OLS4 serves only the first page of 50. That first page is what the
 * Java service scores with, so it is what is kept. Run by hand:
 *
 *   node tools/content-node/snapshot-psicquic-ontology.ts
 *
 * Retake it with T015's parity run, on the same day, so a change at OLS is
 * not taken for a difference in the port. Sixteen small requests, one at a
 * time.
 */
import { writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const OLS = 'https://www.ebi.ac.uk/ols/api/ontologies/mi/terms';
/** The branches miscore reads: six method parents, two type parents. */
const BRANCHES = [
  'MI:0013',
  'MI:0090',
  'MI:0254',
  'MI:0255',
  'MI:0401',
  'MI:0428',
  'MI:0208',
  'MI:0407',
];

interface Terms {
  _embedded?: { terms?: { obo_id?: string; _links?: { descendants?: { href?: string } } }[] };
}

const branches: Record<string, string[]> = {};
for (const branch of BRANCHES) {
  const term = (await (
    await fetch(`${OLS}?obo_id=${branch}`, { signal: AbortSignal.timeout(60_000) })
  ).json()) as Terms;
  const href = term._embedded?.terms?.[0]?._links?.descendants?.href;
  if (!href) throw new Error(`no descendants link for ${branch}`);
  const page = (await (
    await fetch(`${href}?size=1000`, { signal: AbortSignal.timeout(60_000) })
  ).json()) as Terms;
  branches[branch] = (page._embedded?.terms ?? []).flatMap((t) => (t.obo_id ? [t.obo_id] : []));
  console.log(`${branch}: ${String(branches[branch].length)} terms`);
  await sleep(1_000);
}

const snapshot = {
  taken: new Date().toISOString().slice(0, 16) + 'Z',
  source:
    "OLS4 (www.ebi.ac.uk/ols4), each branch's descendants asked for with size=1000, of which OLS4 serves the first page of 50, as the deployed Java service receives them (spec 033 research R1). Retaken by snapshot-psicquic-ontology.ts.",
  branches,
};
writeFileSync(
  new URL('fixtures/psicquic-ontology.json', import.meta.url),
  `${JSON.stringify(snapshot, null, 2)}\n`
);
