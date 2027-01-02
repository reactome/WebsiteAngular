// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { analyse } from './core/analysis.ts';
import { readData } from './core/data.ts';
import { dataFile, fixtureSource } from './spec-support.ts';
import {
  C,
  compareDoubles,
  decodeStored,
  NotStored,
  encodeStored,
  storedResult,
  type StoredSummary,
  type Submitted,
} from './stored-result.ts';

/**
 * The stored form of a result (spec 040 T033b), made from an analysis of the
 * exporter's fixture (deploy/analysis-export, FlatTest): what Java's
 * `setHitPathways` keeps and in what order, the counters a later answer reads,
 * and the bytes read back as written.
 */
const data = readData(fixtureSource(), 99);
const SUMMARY: StoredSummary = {
  type: 'OVERREPRESENTATION',
  projection: false,
  interactors: false,
  sampleName: null,
  species: null,
  text: true,
  fileName: null,
  includeDisease: true,
  server: 'http://localhost',
  gsaToken: null,
  gsaMethod: null,
};
const human = data.sections['species.dbId'].indexOf(48887);

function made(
  identifiers: string[],
  projectTo: number | null = null,
  more: Partial<Submitted> = {},
  interactors = false
) {
  const species = projectTo === null ? undefined : human;
  return storedResult(data, analyse(data, { identifiers, species, interactors }), {
    identifiers,
    summary: { ...SUMMARY, projection: projectTo !== null, interactors },
    projectTo,
    columnNames: [],
    values: identifiers.map(() => []),
    warnings: [],
    ...more,
  });
}

describe('the pathways kept', () => {
  it('keeps every species’ pathways unprojected, and the target’s alone projected', () => {
    const all = made(['15377', 'P00001']);
    expect(all.pathways.map((p) => p.stId).sort()).toEqual([
      'R-HSA-1',
      'R-HSA-2',
      'R-HSA-3',
      'R-MMU-10',
    ]);
    const projected = made(['15377', 'P00001'], 48887);
    expect(projected.pathways.map((p) => p.stId).sort()).toEqual(['R-HSA-1', 'R-HSA-2', 'R-HSA-3']);
  });

  it('orders them as PathwayNode.compareTo: the TOTAL p-value, ascending, not by row', () => {
    const stored = made(['P00001'], 48887);
    // The fixture's rows are R-HSA-1, 2, 3; their p-values here 0.9375, 0.75, 0.4375.
    expect(stored.pathways.map((p) => p.stId)).toEqual(['R-HSA-3', 'R-HSA-2', 'R-HSA-1']);
  });

  it('keeps each counter slot the pathway has, the TOTALs first, with Java’s nulls', () => {
    const r1 = made(['15377']).pathways.find((p) => p.stId === 'R-HSA-1');
    // The fixture's R-HSA-1 counts UNIPROT (slot 2) and CHEBI (slot 5).
    expect(r1?.counters.map((c) => c[C.slot])).toEqual([0, 1, 2, 5]);
    const uniprot = r1?.counters[2];
    expect([uniprot?.[C.entitiesFound], uniprot?.[C.pValue], uniprot?.[C.fdr]]).toEqual([
      0,
      null,
      null,
    ]);
  });

  it('counts the entities and interactors found per main resource, summed for the TOTALs', () => {
    const r1 = made(['15377', 'P00001']).pathways.find((p) => p.stId === 'R-HSA-1');
    const [total, importable, uniprot, chebi] = r1?.counters ?? [];
    expect(total?.[C.combinedFound]).toBe(
      (uniprot?.[C.entitiesFound] ?? 0) + (chebi?.[C.entitiesFound] ?? 0)
    );
    expect(importable?.[C.combinedFound]).toBe(total?.[C.combinedFound]);
  });

  /** Two pathways a single X1 (and X2, in the second) hits, with their TOTAL totals given. */
  const tied = (
    reactions: [number[], number[]],
    totals: [[number, number], [number, number]],
    ratio: number
  ) => {
    const model = dataFile({
      resources: [['UNIPROT', 1]],
      species: [48887],
      pathways: [1, 2],
      reactions: [101],
      pathwayModels: totals.map(([entities, reactionTotal]) => ({
        counters: { 0: [ratio, ratio, ratio], 1: [ratio, ratio, ratio] },
        totals: {
          0: [entities, 0, entities, reactionTotal],
          1: [entities, 0, entities, reactionTotal],
        },
      })),
      entities: [
        {
          species: 0,
          resource: 0,
          mainId: 'X1',
          pathways: [
            [0, reactions[0]],
            [1, reactions[1]],
          ],
        },
        { species: 0, resource: 0, mainId: 'X2', pathways: [[1, []]] },
      ],
      keys: { X1: [[0, 0]], X2: [[0, 1]] },
      interactorKeys: {},
      interactors: [],
    });
    return (identifiers: string[]) =>
      storedResult(model, analyse(model, { identifiers }), {
        identifiers,
        summary: SUMMARY,
        projectTo: null,
        columnNames: [],
        values: identifiers.map(() => []),
        warnings: [],
      }).pathways.map((p) => p.stId);
  };

  it('breaks a tie in p-value by getScore, descending: reactions found count three times entities', () => {
    // Both p-values 0 (a ratio of 1); R-HSA-2 finds its one reaction of 2, R-HSA-1 none.
    const ordered = tied(
      [[], [0]],
      [
        [2, 2],
        [2, 2],
      ],
      1
    );
    expect(ordered(['X1'])).toEqual(['R-HSA-2', 'R-HSA-1']);
  });

  it('breaks a tie in p-value and score by the entities found, descending', () => {
    // Both p-values 0 and both scores 0.125 (1 of 2, and 2 of 4): R-HSA-2 found 2.
    const ordered = tied(
      [[], []],
      [
        [2, 1],
        [4, 1],
      ],
      1
    );
    expect(ordered(['X1', 'X2'])).toEqual(['R-HSA-2', 'R-HSA-1']);
  });

  it('sums foundTotal per resource: one identifier in two resources twice, an auxiliary one not in the importable', () => {
    // X1 is a UniProt and an EMBL (auxiliary) main identifier, both in pathway 0.
    const model = dataFile({
      resources: [
        ['UNIPROT', 1],
        ['EMBL', 2],
      ],
      species: [48887],
      pathways: [1],
      pathwayModels: [{ counters: { 2: [0.5, 0.5, 0.5], 3: [0.5, 0.5, 0.5] } }],
      entities: [
        { species: 0, resource: 0, mainId: 'X1', pathways: [[0, []]] },
        { species: 0, resource: 1, mainId: 'X1', pathways: [[0, []]] },
      ],
      keys: {
        X1: [
          [0, 0],
          [1, 1],
        ],
      },
      interactorKeys: {},
      interactors: [],
    });
    const stored = storedResult(model, analyse(model, { identifiers: ['X1'] }), {
      identifiers: ['X1'],
      summary: SUMMARY,
      projectTo: null,
      columnNames: [],
      values: [[]],
      warnings: [],
    });
    const [total, importable] = stored.pathways[0]?.counters ?? [];
    // getEntitiesAndInteractorsFound: UNIPROT {X1} and EMBL {X1}, the importable without EMBL.
    expect([total?.[C.entitiesFound], total?.[C.combinedFound]]).toEqual([1, 2]);
    expect(importable?.[C.combinedFound]).toBe(1);
  });

  it('keeps what was found in each, and the identifiers found nowhere', () => {
    const stored = made(['NOPE', 'P00001', 'GENE1']);
    expect(stored.notFound.map((i) => stored.identifiers[i])).toEqual(['NOPE']);
    const r3 = stored.pathways.find((p) => p.stId === 'R-HSA-3');
    const found = [];
    for (let i = 0; i < (r3?.found.length ?? 0); i += 3) {
      const [id, key, sample] = r3?.found.slice(i, i + 3) ?? [];
      found.push(
        `${stored.identifiers[id ?? 0]}:${stored.keyResources[key ?? 0]}:${stored.samples[sample ?? 0]?.[1]}`
      );
    }
    expect(found.sort()).toEqual(['GENE1:HGNC:P00001', 'P00001:UNIPROT:P00001']);
  });

  it('keeps the interactors found in each, with their counts and foundTotal’s', () => {
    // The fixture's Q99999 interacts with P00001 in R-HSA-3 (T036).
    const stored = made(['Q99999', 'P00001'], null, {}, true);
    const r3 = stored.pathways.find((p) => p.stId === 'R-HSA-3');
    const [accession, resource, withId, identifier] = r3?.interactors ?? [];
    expect([
      stored.names[accession ?? -1],
      stored.resources[resource ?? -1]?.name,
      stored.names[withId ?? -1],
      stored.identifiers[identifier ?? -1],
    ]).toEqual(['Q99999', 'UNIPROT', 'P00001', 'Q99999']);
    expect(r3?.interactors.length).toBe(4);
    const [total, importable, uniprot] = r3?.counters ?? [];
    for (const counter of [total, importable, uniprot])
      expect([
        counter?.[C.entitiesFound],
        counter?.[C.interactorsFound],
        counter?.[C.combinedFound],
      ]).toEqual([1, 1, 2]);
    // Without interactors, none: Q99999 is not found.
    const without = made(['Q99999', 'P00001']);
    expect(without.notFound).toEqual([0]);
    expect(without.pathways.every((p) => p.interactors.length === 0)).toBe(true);
    expect(without.pathways[0]?.counters[0]?.[C.interactorsFound]).toBe(0);
  });
});

describe('the expression summary', () => {
  it('takes ExpressionBoundaries’ least and greatest value', () => {
    const stored = made(['P00001', 'P00002'], null, {
      columnNames: ['a', 'b'],
      values: [
        [2, -1],
        [5, 3],
      ],
    });
    expect(stored.expression).toEqual({ columnNames: ['a', 'b'], min: -1, max: 5 });
  });
});

describe('the bytes', () => {
  it('read back as written, a non-finite double too, an identifier named NaN as text', () => {
    const stored = made(['NaN', 'P00001']);
    const counter = stored.pathways[0]?.counters[0];
    if (counter) counter[C.entitiesRatio] = Number.NaN;
    const back = decodeStored(encodeStored(stored));
    expect(back).toEqual(stored);
    expect(back.identifiers[0]).toBe('NaN');
    expect(back.pathways[0]?.counters[0]?.[C.entitiesRatio]).toBeNaN();
  });

  it('keeps each identifier’s values, a non-finite one and -0.0 among them (T037)', () => {
    const stored = made(['P00001', 'P00002'], null, {
      columnNames: ['a', 'b'],
      values: [
        [Number.NaN, -0],
        [Infinity, 0.1],
      ],
    });
    expect(stored.values).toEqual([
      [Number.NaN, -0],
      [Infinity, 0.1],
    ]);
    const back = decodeStored(encodeStored(stored));
    expect(back.values).toEqual(stored.values);
    expect(Object.is(back.values[0]?.[1], -0)).toBe(true);
  });

  it('keeps each counter’s averages, read back by name where JSON has none (T037a)', () => {
    const stored = made(['P00001', 'P00002'], null, {
      columnNames: ['a', 'b'],
      values: [
        [Number.NaN, -1],
        [Infinity, 1],
      ],
    });
    const r1 = stored.pathways.find((p) => p.stId === 'R-HSA-1');
    // R-HSA-1 holds both: the TOTAL's [NaN, 0.0].
    expect(r1?.exp[0]).toEqual([Number.NaN, 0]);
    const back = decodeStored(encodeStored(stored));
    expect(back.pathways).toEqual(stored.pathways);
    expect(back.pathways.find((p) => p.stId === 'R-HSA-1')?.exp[0]?.[0]).toBeNaN();
    const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    // A cell that is not a double, in rows of the right shape.
    const broken = {
      ...stored,
      pathways: stored.pathways.map((p) => ({ ...p, exp: p.exp.map((row) => row.map(() => 'x')) })),
    };
    expect(() => decodeStored(bytes(broken))).toThrow(NotStored);
    // A row of another length, or a row too few, is not a stored form of this service's.
    const short = (exp: number[][]) => ({
      ...stored,
      pathways: stored.pathways.map((p) => (p.stId === 'R-HSA-1' ? { ...p, exp } : p)),
    });
    const rows = r1?.exp.length ?? 0;
    expect(() => decodeStored(bytes(short(Array.from({ length: rows }, () => [1]))))).toThrow(
      NotStored
    );
    expect(() =>
      decodeStored(bytes(short(Array.from({ length: rows - 1 }, () => [1, 2]))))
    ).toThrow(NotStored);
    expect(decodeStored(bytes(short(Array.from({ length: rows }, () => []))))).toBeTruthy();
  });

  it('reads -0.0 back as -0.0, which JSON alone writes 0', () => {
    const stored = made(['P00001'], null, { columnNames: ['a'], values: [[-0]] });
    expect(Object.is(stored.expression.min, -0)).toBe(true);
    expect(Object.is(decodeStored(encodeStored(stored)).expression.min, -0)).toBe(true);
  });

  it('refuses what is not a stored result of this format', () => {
    const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    // Formats 1 (before T036's interactors), 2 (before T037's values), 3 (before T038's
    // species comparison), 4 (before T039's imports), 5 (an import's reactions one stId a
    // dbId, before T041a) and 6 (an import's counters by slot, before T041b) are not read:
    // their held results are discarded.
    for (const format of [1, 2, 3, 4, 5, 6])
      expect(() => decodeStored(bytes({ ...made(['P00001']), format }))).toThrow(NotStored);
    expect(() => decodeStored(bytes({ ...made(['P00001']), format: 8 }))).toThrow();
    // An import's resource summary is a list, or none (an analysis's).
    expect(() => decodeStored(bytes({ ...made(['P00001']), resourceSummary: 'x' }))).toThrow(
      NotStored
    );
    // Warnings are a list, or none (a species comparison's): nothing else.
    expect(decodeStored(bytes({ ...made(['P00001']), warnings: null })).warnings).toBeNull();
    expect(() => decodeStored(bytes({ ...made(['P00001']), warnings: 'x' }))).toThrow(NotStored);
    const { names: _names, ...noNames } = made(['P00001']);
    expect(() => decodeStored(bytes(noNames))).toThrow(NotStored);
    const { values: _values, ...noValues } = made(['P00001']);
    expect(() => decodeStored(bytes(noValues))).toThrow(NotStored);
    expect(() => decodeStored(bytes({ ...made(['P00001']), values: [['1']] }))).toThrow(NotStored);
    expect(() => decodeStored(bytes({ format: 1 }))).toThrow();
    expect(() => decodeStored(new TextEncoder().encode('not json'))).toThrow();
    // NotStored, which alone the operation takes for a result to analyse again (#1570's review).
    expect(() => decodeStored(bytes({ format: 1 }))).toThrow(NotStored);
    expect(() => decodeStored(new TextEncoder().encode('not json'))).toThrow(NotStored);
  });
});

describe('compareDoubles, as Double.compareTo', () => {
  it('puts NaN above everything and -0.0 below 0.0', () => {
    expect(compareDoubles(Number.NaN, Infinity)).toBe(1);
    expect(compareDoubles(Number.NaN, Number.NaN)).toBe(0);
    expect(compareDoubles(-0, 0)).toBe(-1);
    expect(compareDoubles(0, -0)).toBe(1);
    expect(compareDoubles(1, 2)).toBe(-1);
  });
});
