// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { foundEntitiesAnswer, foundReactionsAnswer } from './found-summary.ts';
import type { ResultQuery } from './result-summary.ts';
import type { StoredCounter, StoredResult } from './stored-result.ts';

/**
 * The orders of operations 30, 32 and 33 (spec 040 T035) against Java's,
 * measured: fixtures/found-order-kryo.json holds three pathways' entities and
 * reactions as analysis-core `74e3ffe` fills them, and what FoundEntities and
 * getFoundReactions answer once Kryo 5.3.0 has written and read them back, on
 * JDK 11 (with 3,300 other random ones, not kept, all the same as here).
 * Seen failing, each from a kept copy of found-summary.ts: the map or the set
 * not pre-sized as Kryo's, the map pre-sized with a floor of 16, the analysis's
 * maps filled by put rather than computeIfAbsent, and an IdentifierMap hashed by
 * its resource alone. The last two cases use real resource names, two of which
 * share a bucket (#1583's review): seen failing on FoundEntities' MapSet of
 * resources, and the resources' counts, filled by get and put rather than
 * computeIfAbsent, and on an auxiliary resource's reactions dropped with
 * importableOnly.
 */
interface Measured {
  /** The main resources, by row: a name, and whether it is auxiliary. */
  resources: [string, boolean][];
  /** The resources the reactions were asked for, in the measured answer's order. */
  queried: string[];
  identifiers: string[];
  samples: [number, string][];
  found: number[];
  reactions: number[];
  pairs: number[];
  entities: string;
  reactionsByQuery: string;
}
const MEASURED = (
  JSON.parse(readFileSync(join(__dirname, 'fixtures/found-order-kryo.json'), 'utf8')) as {
    cases: Measured[];
  }
).cases;
/** The synthetic resources, for the cases made here. */
const SYNTHETIC: [string, boolean][] = [
  ['MAINA', false],
  ['MAINB', false],
  ['AUXC', true],
];

/** A stored result of one pathway, R-HSA-1, with a p-value in every slot. */
function stored(
  m: Pick<Measured, 'identifiers' | 'samples' | 'found' | 'reactions' | 'pairs'>,
  main: [string, boolean][] = SYNTHETIC
) {
  const counter = (slot: number): StoredCounter => [
    slot,
    10,
    1,
    0,
    0,
    10,
    1,
    1,
    1,
    0.1,
    null,
    0.1,
    0.01,
    0.01,
  ];
  const result: StoredResult = {
    format: 1,
    release: 99,
    summary: {
      type: 'OVERREPRESENTATION',
      projection: false,
      interactors: false,
      sampleName: null,
      text: true,
      fileName: null,
      includeDisease: true,
      server: null,
    },
    projectTo: null,
    expression: { columnNames: [], min: null, max: null },
    warnings: [],
    identifiers: m.identifiers,
    notFound: [],
    resources: main.map(([name, aux]) => ({ name, aux })),
    species: [{ dbId: 48887, taxId: '9606', name: 'Homo sapiens' }],
    samples: m.samples,
    keyResources: ['UNIPROT', 'ENSEMBL', 'GENENAME'],
    reactions: m.reactions.map((dbId) => [dbId, `R-HSA-${dbId}`]),
    pathways: [
      {
        dbId: 1,
        stId: 'R-HSA-1',
        name: 'One',
        species: 0,
        llp: true,
        inDisease: false,
        counters: [0, 1, ...main.map((_, r) => 2 + r)].map(counter),
        found: m.found,
        reactions: m.pairs,
      },
    ],
  };
  return result;
}

const query = (resource: string, importableOnly = false): ResultQuery => ({
  resource,
  importableOnly,
  pValue: null,
  includeDisease: true,
  min: null,
  max: null,
  species: null,
  sortBy: null,
  order: null,
  page: null,
  pageSize: null,
});
const entities = (result: StoredResult, resource = 'TOTAL') =>
  foundEntitiesAnswer(result, 'R-HSA-1', { resource, pageSize: null, page: null });

describe('the found identifiers and reactions', () => {
  it("come in Java's order, read back by Kryo 5.3.0 as measured", () => {
    expect(MEASURED).toHaveLength(5);
    for (const m of MEASURED) {
      const result = stored(m, m.resources);
      expect(entities(result)?.text).toBe(m.entities);
      const reactions = [
        foundReactionsAnswer(result, query('TOTAL'), ['1']).text,
        foundReactionsAnswer(result, query('TOTAL', true), ['1']).text,
        ...m.queried.map((r) => `${r}=${foundReactionsAnswer(result, query(r), ['1']).text}`),
      ];
      expect(reactions.join(' ')).toBe(m.reactionsByQuery);
      // A named resource's reactions are `getReactions(mainResource)`, which takes no
      // importableOnly: an auxiliary one's are answered all the same (#1583's review).
      for (const r of m.queried)
        expect(foundReactionsAnswer(result, query(r, true), ['1']).text).toBe(
          foundReactionsAnswer(result, query(r), ['1']).text
        );
    }
  });

  it('merge an identifier found by two resources, and count over every one found', () => {
    // A by UNIPROT and by ENSEMBL, to MAINA's X and Y and MAINB's Z; B by UNIPROT to X.
    const result = stored({
      identifiers: ['A', 'B'],
      samples: [
        [0, 'X'],
        [0, 'Y'],
        [1, 'Z'],
      ],
      found: [0, 0, 0, 0, 1, 1, 0, 1, 2, 1, 0, 0],
      reactions: [],
      pairs: [],
    });
    const answer = JSON.parse(entities(result)?.text ?? 'null') as {
      identifiers: { id: string; mapsTo: { resource: string; ids: string[] }[] }[];
      found: number;
      totalEntitiesCount: number;
      resourceToMappedEntitiesCount: Record<string, number>;
    };
    expect(answer.identifiers.map((e) => e.id).sort()).toEqual(['A', 'B']);
    const a = answer.identifiers.find((e) => e.id === 'A');
    expect(a?.mapsTo.map((m) => [m.resource, [...m.ids].sort()]).sort()).toEqual([
      ['MAINA', ['X', 'Y']],
      ['MAINB', ['Z']],
    ]);
    expect([answer.found, answer.totalEntitiesCount]).toEqual([2, 4]);
    expect(answer.resourceToMappedEntitiesCount).toEqual({ MAINA: 2, MAINB: 1 });
    // MAINB's alone: the counts still over every identifier, the resources the one asked for.
    const mainB = JSON.parse(entities(result, 'mainb')?.text ?? 'null') as {
      identifiers: unknown[];
      resources: string[];
      found: number;
      totalEntitiesCount: number;
    };
    expect(mainB).toMatchObject({
      identifiers: [{ id: 'A', exp: [], mapsTo: [{ resource: 'MAINB', ids: ['Z'] }] }],
      resources: ['MAINB'],
      found: 1,
      totalEntitiesCount: 4,
    });
  });
});
