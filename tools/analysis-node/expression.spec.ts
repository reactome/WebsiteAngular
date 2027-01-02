// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyse } from './core/analysis.ts';
import { readData } from './core/data.ts';
import { averages, expressionValues, pathwayAverages, slotAverages } from './expression.ts';
import { entitiesRead } from './kryo-order.ts';
import { speciesFilteredAnswer } from './result-summary.ts';
import { fixtureSource } from './spec-support.ts';
import {
  decodeStored,
  encodeStored,
  storedResult,
  type StoredCounter,
  type StoredResult,
} from './stored-result.ts';
import { jdk11DoubleText } from '../java-compat/java-double.ts';

/**
 * A pathway's expression values (spec 040 T037): `getExpressionValuesAvg`
 * (analysis-core `74e3ffe`) with T015a's weighting, one value per main
 * identifier (research R12, the owner's decision of 30 Dec 2026). On the
 * exporter's fixture (deploy/analysis-export, FlatTest): P00001 (UniProt) in
 * R-HSA-3, a child of R-HSA-1 and of R-HSA-2, and GENE1 (HGNC) a name of
 * P00001; P00002 (UniProt) in R-HSA-1; 15377 (ChEBI) in R-HSA-1 and the
 * mouse's R-MMU-10; Q99999 an interactor of P00001 in R-HSA-3.
 */
const data = readData(fixtureSource(), 99);
const RECORDED = join(__dirname, '../analysis-types/recorded/expression.json');
const MEASURED = join(__dirname, 'fixtures/expression-order-kryo.json');

/** The rows submitted, by identifier: P00001 and GENE1 both P00001's. */
const ROWS: Record<string, number[]> = {
  P00001: [1, 2],
  GENE1: [3, 10],
  P00002: [5, 6],
  '15377': [7, -1],
  Q99999: [100, 200],
  NOPE: [9, 9],
};

function made(identifiers: string[], interactors = false): StoredResult {
  return storedResult(data, analyse(data, { identifiers, interactors }), {
    identifiers,
    summary: {
      type: 'EXPRESSION',
      projection: false,
      interactors,
      sampleName: 'id',
      species: null,
      text: true,
      fileName: null,
      includeDisease: true,
      server: null,
      gsaToken: null,
      gsaMethod: null,
    },
    projectTo: null,
    columnNames: ['a', 'b'],
    values: identifiers.map((id) => ROWS[id] ?? []),
    warnings: [],
  });
}

/** A pathway's values in a slot: 0 TOTAL, 1 importable, or a resource by name. */
function valuesOf(result: StoredResult, stId: string, slot: number | string) {
  const pathway = result.pathways.find((p) => p.stId === stId);
  if (!pathway) throw new Error(`no ${stId}`);
  const at =
    typeof slot === 'number' ? slot : 2 + result.resources.findIndex((r) => r.name === slot);
  return expressionValues(result, pathway, at);
}

describe('calculateAverage', () => {
  it('averages each column over the values not null, null where there is none', () => {
    expect(averages([])).toEqual([]);
    expect(averages([[], []])).toEqual([]);
    expect(
      averages([
        [1, null, null],
        [3, 4],
      ])
    ).toEqual([2, 4, null]);
  });
});

describe('one value per main identifier (T015a)', () => {
  const result = made(['P00001', 'GENE1', 'P00002', '15377', 'NOPE']);

  it('averages the rows of every identifier mapped to one main identifier first', () => {
    // P00001's rows [1, 2] and GENE1's [3, 10]: P00001's value [2, 6]. Today's Java keeps one
    // of the two rows, [1, 2] or [3, 10]; every row alike would be the same here (one main
    // identifier), but not in R-HSA-1.
    expect(valuesOf(result, 'R-HSA-3', 0)).toEqual([2, 6]);
    expect(valuesOf(result, 'R-HSA-2', 0)).toEqual([2, 6]);
    // R-HSA-1: P00001 [2, 6], P00002 [5, 6], 15377 [7, -1], each once: not (1 + 3 + 5 + 7) / 4.
    expect(valuesOf(result, 'R-HSA-1', 0)).toEqual([14 / 3, 11 / 3]);
  });

  it('averages in each slot what its resources found', () => {
    expect(valuesOf(result, 'R-HSA-1', 1)).toEqual([14 / 3, 11 / 3]);
    expect(valuesOf(result, 'R-HSA-1', 'UNIPROT')).toEqual([3.5, 6]);
    expect(valuesOf(result, 'R-HSA-1', 'CHEBI')).toEqual([7, -1]);
    expect(valuesOf(result, 'R-HSA-1', 'ENSEMBL')).toEqual([]);
    expect(valuesOf(result, 'R-MMU-10', 0)).toEqual([7, -1]);
  });

  it('counts each interactor with its own row, beside the main identifiers', () => {
    const withInteractors = made(['P00001', 'GENE1', 'Q99999'], true);
    expect(valuesOf(withInteractors, 'R-HSA-3', 0)).toEqual([51, 103]);
    expect(valuesOf(withInteractors, 'R-HSA-3', 'UNIPROT')).toEqual([51, 103]);
    expect(valuesOf(withInteractors, 'R-HSA-3', 'CHEBI')).toEqual([]);
  });

  it('is the same read back as computed (research R12)', () => {
    const back = decodeStored(encodeStored(result));
    for (const stId of ['R-HSA-1', 'R-HSA-2', 'R-HSA-3', 'R-MMU-10'])
      for (const slot of [0, 1, 'UNIPROT', 'CHEBI'])
        expect(valuesOf(back, stId, slot)).toEqual(valuesOf(result, stId, slot));
  });

  it('is empty for an analysis without values, and stored with none', () => {
    const identifiers = ['P00001', 'P00002'];
    const plain = storedResult(data, analyse(data, { identifiers }), {
      identifiers,
      summary: { ...result.summary, type: 'OVERREPRESENTATION' },
      projectTo: null,
      columnNames: [],
      values: [[], []],
      warnings: [],
    });
    expect(plain.pathways.every((p) => p.exp.length === 0)).toBe(true);
    expect(valuesOf(plain, 'R-HSA-1', 0)).toEqual([]);
  });

  it('is stored with each counter, in its order, and read from there', () => {
    const r1 = result.pathways.find((p) => p.stId === 'R-HSA-1');
    expect(r1?.exp).toEqual([
      [14 / 3, 11 / 3],
      [14 / 3, 11 / 3],
      [3.5, 6],
      [7, -1],
    ]);
    // What is stored is what is answered: a read does not make them again.
    const changed = { ...result, values: result.values.map(() => [0, 0]) };
    expect(valuesOf(changed, 'R-HSA-1', 0)).toEqual([14 / 3, 11 / 3]);
  });
});

/**
 * A stored result made by hand, of one pathway: by default UNIPROT's P1 from A
 * ([1, 2]) and the auxiliary EMBL's E1 from B ([10, 20]); its averages made
 * when read (`exp` empty).
 */
function handMade(
  more: Partial<StoredResult> = {},
  found: number[] = [0, 0, 0, 1, 1, 1]
): StoredResult {
  const counter = (slot: number): StoredCounter => [
    slot,
    4,
    1,
    0,
    0,
    4,
    1,
    2,
    1,
    0.5,
    null,
    0.5,
    0.5,
    0.5,
  ];
  return {
    format: 6,
    resourceSummary: null,
    release: 99,
    summary: {
      type: 'EXPRESSION',
      projection: false,
      interactors: false,
      sampleName: 'id',
      species: null,
      text: true,
      fileName: null,
      includeDisease: true,
      server: null,
      gsaToken: null,
      gsaMethod: null,
    },
    projectTo: null,
    expression: { columnNames: ['a', 'b'], min: 1, max: 20 },
    warnings: [],
    identifiers: ['A', 'B'],
    values: [
      [1, 2],
      [10, 20],
    ],
    notFound: [],
    resources: [
      { name: 'UNIPROT', aux: false },
      { name: 'EMBL', aux: true },
    ],
    species: [{ dbId: 48887, taxId: '9606', name: 'Homo sapiens' }],
    samples: [
      [0, 'P1'],
      [1, 'E1'],
    ],
    keyResources: ['UNIPROT', 'EMBL'],
    reactions: [],
    names: [],
    pathways: [
      {
        dbId: 1,
        stId: 'R-HSA-1',
        name: 'One',
        species: 0,
        llp: false,
        inDisease: false,
        counters: [0, 1, 2, 3].map(counter),
        found,
        reactions: [],
        interactors: [],
        exp: [],
      },
    ],
    ...more,
  };
}
const withAuxiliary = () => handMade();

describe('each row once, in the walk’s order', () => {
  it('counts a submitted identifier found by two key resources once', () => {
    // A reaches P1 as UNIPROT and as HGNC, B as UNIPROT: P1 is (1 + 4) / 2, not (1 + 1 + 4) / 3.
    const result = handMade(
      {
        identifiers: ['A', 'B'],
        values: [[1], [4]],
        expression: { columnNames: ['a'], min: 1, max: 4 },
        samples: [[0, 'P1']],
        keyResources: ['UNIPROT', 'HGNC'],
      },
      [0, 0, 0, 0, 1, 0, 1, 0, 0]
    );
    expect(valuesOf(result, 'R-HSA-1', 0)).toEqual([2.5]);
  });

  it('sums a main identifier’s rows in the order Kryo’s maps are walked', () => {
    // Three rows of one main identifier, whose sum's last bit depends on its order: the walk
    // (kryo-order.ts) is B (0.1), then A (0.2), then C (0.3) here; reversed, it differs.
    const result = handMade(
      {
        identifiers: ['A', 'B', 'C'],
        values: [[0.2], [0.1], [0.3]],
        expression: { columnNames: ['a'], min: 0.1, max: 0.3 },
        samples: [[0, 'P1']],
        keyResources: ['UNIPROT'],
      },
      [0, 0, 0, 1, 0, 0, 2, 0, 0]
    );
    const [pathway] = result.pathways;
    if (!pathway) throw new Error('no pathway');
    expect(entitiesRead(result, pathway).map(([row]) => row)).toEqual([1, 0, 2]);
    expect(valuesOf(result, 'R-HSA-1', 0)).toEqual([(0.1 + 0.2 + 0.3) / 3]);
    expect((0.1 + 0.2 + 0.3) / 3).not.toBe((0.3 + 0.2 + 0.1) / 3);
  });
});

describe('the auxiliary main resources', () => {
  it('leave an interactor under one of theirs out of the importable TOTAL, whose main identifiers are the TOTAL’s', () => {
    // P1 (UNIPROT) from A [1]; B [3] an interactor of EMBL's E1, which nothing found as an
    // entity: the two TOTALs hold the same main identifiers and differ in the interactor alone.
    const result = handMade(
      {
        identifiers: ['A', 'B'],
        values: [[1], [3]],
        expression: { columnNames: ['a'], min: 1, max: 3 },
        samples: [[0, 'P1']],
        keyResources: ['UNIPROT'],
        names: ['Q9', 'E1'],
      },
      [0, 0, 0]
    );
    const [pathway] = result.pathways;
    if (!pathway) throw new Error('no pathway');
    const withInteractor = { ...pathway, interactors: [0, 1, 1, 1] };
    expect(pathwayAverages(result, withInteractor, [0, 1, 2, 3])).toEqual([[2], [1], [1], [3]]);
  });

  it('are left out of the importable TOTAL, and counted in the TOTAL and their own', () => {
    const result = withAuxiliary();
    expect(valuesOf(result, 'R-HSA-1', 0)).toEqual([5.5, 11]);
    expect(valuesOf(result, 'R-HSA-1', 1)).toEqual([1, 2]);
    expect(valuesOf(result, 'R-HSA-1', 'EMBL')).toEqual([10, 20]);
  });

  it('count in operation 22’s TOTAL bounds, importableOnly or not (`getExpressionValuesAvg()`)', () => {
    const bounds = (importableOnly: boolean, resource = 'TOTAL') =>
      (
        JSON.parse(
          speciesFilteredAnswer(
            withAuxiliary(),
            { resource, importableOnly, sortBy: null, order: null },
            48887
          ).text
        ) as { expressionSummary: unknown }
      ).expressionSummary;
    expect(bounds(false)).toEqual({ columnNames: ['a', 'b'], min: 5.5, max: 11 });
    expect(bounds(true)).toEqual({ columnNames: ['a', 'b'], min: 5.5, max: 11 });
    // An auxiliary resource is a MainResource to getResource: its own averages.
    expect(bounds(false, 'embl')).toEqual({ columnNames: ['a', 'b'], min: 10, max: 20 });
  });
});

describe('the order of the sums, measured', () => {
  // Six pathways measured with analysis-core's classes, Kryo 5.3.0 and JDK 11
  // (the fixture's `about`), each failing a mutant of the order or the weighting.
  it('gives the measured averages bit for bit, in every slot', () => {
    const { cases } = JSON.parse(readFileSync(MEASURED, 'utf8')) as {
      cases: { result: StoredResult; java: string }[];
    };
    expect(cases).toHaveLength(6);
    for (const { result, java } of cases) {
      const [pathway] = result.pathways;
      if (!pathway) throw new Error('a case without its pathway');
      const slots = [0, 1, ...result.resources.map((_, r) => 2 + r)];
      const ours = slots.map(
        (slot) =>
          `[${expressionValues(result, pathway, slot)
            .map((v) => (v === null ? 'null' : jdk11DoubleText(v)))
            .join(',')}]`
      );
      expect(ours.join(';')).toBe(java);
    }
  });

  // The recorded expression analysis (tools/analysis-types/recorded): Java's found
  // elements of R-HSA-2514859, 27 identifiers each of one main identifier and one
  // interactor of two accessions, and Java's average of them, as operation 23 answered
  // it. Summed in a HashSet's order the average is Java's to the last bit; summed in the
  // order listed (the entities, then the interactor once per accession), all four columns
  // differ in the last place.
  it("gives Java's average bit for bit, summed in a HashSet's order", () => {
    const recorded = JSON.parse(readFileSync(RECORDED, 'utf8')) as {
      route: string;
      answer: unknown;
    }[];
    const found = recorded.find((r) => r.route.includes('/found/all/R-HSA-2514859'))?.answer as {
      entities: { id: string; exp: number[]; mapsTo: { ids: string[] }[] }[];
      interactors: { id: string; exp: number[]; mapsTo: string[] }[];
    };
    const filtered = recorded.find((r) => r.route.endsWith('/filter/pathways'))?.answer as {
      stId: string;
      entities: { exp: number[] };
    }[];
    const submitted = [...found.entities, ...found.interactors];
    const mainIdentifiers = found.entities.flatMap((entity, row) =>
      entity.mapsTo.flatMap(({ ids }) => ids.map((id) => [id, row] as const))
    );
    const interactors = found.interactors.flatMap((interactor, i) =>
      interactor.mapsTo.map((accession) => [found.entities.length + i, accession] as const)
    );
    const ours = slotAverages(
      { mainIdentifiers, interactors },
      submitted.map(({ id }) => id),
      submitted.map(({ exp }) => exp)
    );
    const java = filtered.find((p) => p.stId === 'R-HSA-2514859')?.entities.exp;
    expect(java).toHaveLength(4);
    expect(ours.map(String)).toEqual(java?.map(String));
  });
});

describe('operation 22’s bounds', () => {
  const result = made(['P00001', 'GENE1', 'P00002', '15377']);
  const bounds = (resource: string) =>
    (
      JSON.parse(
        speciesFilteredAnswer(
          result,
          { resource, importableOnly: false, sortBy: null, order: null },
          48887
        ).text
      ) as { expressionSummary: unknown }
    ).expressionSummary;

  it("finds them as Java's loop does: max set only for a value not below min", () => {
    // CHEBI keeps R-HSA-1 alone: [7, -1] makes min 7, then -1; max is never set.
    expect(bounds('CHEBI')).toEqual({ columnNames: ['a', 'b'], min: -1 });
    // UNIPROT: R-HSA-1 [3.5, 6], R-HSA-3 and R-HSA-2 [2, 6], in whatever order: min 2, max 6.
    expect(bounds('uniprot')).toEqual({ columnNames: ['a', 'b'], min: 2, max: 6 });
  });

  it('reads TOTAL only as written; another resource has none', () => {
    const total = bounds('TOTAL') as { min: number; max: number };
    expect([total.min, total.max]).toEqual([2, 6]);
    expect(bounds('total')).toEqual({ columnNames: ['a', 'b'] });
    expect(bounds('NCBI_GENE')).toEqual({ columnNames: ['a', 'b'] });
  });
});
