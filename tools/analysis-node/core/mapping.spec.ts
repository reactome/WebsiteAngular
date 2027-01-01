// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dataFile, fixtureSource, type Model } from '../spec-support.ts';
import { readData } from './data.ts';
import {
  comparedIdentifiers,
  comparedSpecies,
  findKey,
  isoformKeys,
  mapIdentifiers,
  project,
  speciesRow,
  type MappingOptions,
} from './mapping.ts';

/**
 * Identifier mapping (spec 040 T031) on a data file built here, in the
 * exporter's layout (the section table read from its fixture), holding what
 * the exporter's own fixture lacks: isoform keys, an auxiliary resource, a key
 * of several entities in several resources, two main identifiers in one
 * bucket, and an interactor in four pathways. The orders expected are Java's,
 * measured on JDK 11 with analysis-core's own classes (MapSet,
 * MappedIdentifier, MainIdentifier, EntityNode) filled as written in each case.
 */

// Resources: the main ones, an auxiliary one (NCBI_PROTEIN), then others a key names.
const [UNIPROT, ENSEMBL, CHEBI, NCBI_PROTEIN, HGNC, INTACT] = [0, 1, 2, 3, 4, 5];
// Species rows: human, mouse.
const [HUMAN, MOUSE] = [0, 1];
const model: Model = {
  resources: [
    ['UNIPROT', 1],
    ['ENSEMBL', 1],
    ['CHEBI', 1],
    ['NCBI_PROTEIN', 2],
    ['HGNC', 0],
    ['INTACT', 0],
  ],
  species: [48887, 10090],
  pathways: [17, 33, 1000, 5000000017],
  // By resource name, identifier and species, as the exporter writes them.
  entities: [
    { species: -1, resource: CHEBI, mainId: '15377' }, // 0: a small molecule
    { species: HUMAN, resource: ENSEMBL, mainId: 'ENSG00000000001' }, // 1
    { species: HUMAN, resource: NCBI_PROTEIN, mainId: 'NP_000001' }, // 2: auxiliary
    { species: HUMAN, resource: UNIPROT, mainId: 'P00001', projection: [[MOUSE, 9]] }, // 3
    { species: HUMAN, resource: UNIPROT, mainId: 'P00001-2' }, // 4
    { species: HUMAN, resource: UNIPROT, mainId: 'P00001-3' }, // 5
    { species: HUMAN, resource: UNIPROT, mainId: 'P00002' }, // 6
    { species: HUMAN, resource: UNIPROT, mainId: 'P00012' }, // 7
    { species: HUMAN, resource: UNIPROT, mainId: 'P00100' }, // 8
    { species: MOUSE, resource: UNIPROT, mainId: 'Q00005', projection: [[HUMAN, 3]] }, // 9
    { species: MOUSE, resource: UNIPROT, mainId: 'Q00006' }, // 10: no human orthologue
  ],
  keys: {
    '15377': [[CHEBI, 0]],
    P00001: [[UNIPROT, 3]],
    'P00001-2': [[UNIPROT, 4]],
    'P00001-3': [[UNIPROT, 5]],
    P00001X: [[UNIPROT, 6]],
    Q00005: [[UNIPROT, 9]],
    Q00006: [[UNIPROT, 10]],
    NP_000001: [[NCBI_PROTEIN, 2]],
    // A gene name of several entities in several resources.
    GENE1: [
      [HGNC, 0],
      [HGNC, 1],
      [HGNC, 3],
      [HGNC, 6],
      [HGNC, 9],
    ],
    TIE: [
      [UNIPROT, 7],
      [UNIPROT, 8],
    ],
    MIXED: [
      [HGNC, 2],
      [HGNC, 3],
    ],
  },
  interactorKeys: { Q99999: [[INTACT, 0]], GENE1: [[INTACT, 0]] },
  interactors: [
    {
      accession: 'Q99999',
      pathways: [
        {
          pathway: 0,
          with: [
            [CHEBI, '15377'],
            [UNIPROT, 'P00003'],
          ],
        }, // 17
        { pathway: 1, with: [[UNIPROT, 'Q00005']] }, // 33
        {
          pathway: 2,
          with: [
            [UNIPROT, 'P00001'],
            [UNIPROT, 'P00002'],
          ],
        }, // 1000
        {
          pathway: 3,
          with: [
            [UNIPROT, 'P00002'],
            [UNIPROT, 'P00004'],
          ],
        }, // 5000000017
      ],
    },
  ],
};
const data = dataFile(model);
const plain = { interactors: false, importableOnly: false };
const ids = (identifiers: string[], options: MappingOptions = plain) =>
  mapIdentifiers(data, identifiers, options).map((e) => [
    e.identifier,
    e.mapsTo.map((m) => `${m.resource}:${m.identifier}`),
  ]);

describe('the lookup', () => {
  it('finds a key upper-cased, exactly', () => {
    expect(findKey(data, 'identifiers', 'p00001')).toBe(findKey(data, 'identifiers', 'P00001'));
    expect(findKey(data, 'identifiers', 'P00001')).toBeDefined();
    expect(findKey(data, 'identifiers', 'P0000')).toBeUndefined();
    expect(findKey(data, 'identifiers', 'P00001-9')).toBeUndefined();
    expect(findKey(data, 'identifiers', 'ZZZ')).toBeUndefined();
    expect(findKey(data, 'interactors', 'q99999')).toBe(1);
  });

  it('adds a UniProt accession’s isoforms, as get(AnalysisIdentifier) does, and nothing else', () => {
    const keys = (id: string) =>
      isoformKeys(data, id).map((k) =>
        Buffer.from(
          data.sections['identifiers.keys'].subarray(
            data.sections['identifiers.keyOffsets'][k],
            data.sections['identifiers.keyOffsets'][k + 1]
          )
        ).toString()
      );
    expect(keys('p00001')).toEqual(['P00001', 'P00001-2', 'P00001-3']);
    // An isoform, an identifier that is no accession, and an accession with no key of its own.
    expect(keys('P00001-2')).toEqual(['P00001-2']);
    expect(keys('GENE1')).toEqual(['GENE1']);
    expect(keys('P00009')).toEqual([]);
  });

  it('maps by the exact key alone: no isoforms, as get(String) does', () => {
    expect(ids(['P00001', 'P00001-2', 'p00001-3', 'P00009-2'])).toEqual([
      ['P00009-2', []],
      ['p00001-3', ['UNIPROT:P00001-3']],
      ['P00001-2', ['UNIPROT:P00001-2']],
      ['P00001', ['UNIPROT:P00001']],
    ]);
  });
});

describe('projection', () => {
  it('takes an entity to its orthologue, itself in its own species, a small molecule everywhere', () => {
    expect(speciesRow(data, 48887)).toBe(HUMAN);
    expect(speciesRow(data, 1)).toBeUndefined();
    expect(project(data, 9, HUMAN)).toBe(3);
    expect(project(data, 3, MOUSE)).toBe(9);
    expect(project(data, 3, HUMAN)).toBe(3);
    expect(project(data, 10, HUMAN)).toBeUndefined();
    expect(project(data, 0, HUMAN)).toBe(0);
    expect(project(data, 0, MOUSE)).toBe(0);
  });

  it('maps to human, to mouse, or not at all', () => {
    const to = (species: number | undefined) =>
      ids(['Q00005', 'Q00006', '15377'], { ...plain, species });
    expect(to(undefined)).toEqual([
      ['15377', ['CHEBI:15377']],
      ['Q00006', ['UNIPROT:Q00006']],
      ['Q00005', ['UNIPROT:Q00005']],
    ]);
    expect(to(HUMAN)).toEqual([
      ['15377', ['CHEBI:15377']],
      ['Q00006', []],
      ['Q00005', ['UNIPROT:P00001']],
    ]);
    expect(ids(['P00001'], { ...plain, species: MOUSE })).toEqual([['P00001', ['UNIPROT:Q00005']]]);
  });

  it('reports each main identifier once, however many entities project to it', () => {
    // GENE1's P00001 and Q00005 (P00001 in human) are one.
    expect(ids(['GENE1'], { ...plain, species: HUMAN })[0]?.[1]).toEqual([
      'UNIPROT:P00002',
      'UNIPROT:P00001',
      'CHEBI:15377',
      'ENSEMBL:ENSG00000000001',
    ]);
  });
});

describe('importableOnly', () => {
  it('leaves out an entity of an auxiliary resource, judged by the entity’s, not the key’s', () => {
    expect(ids(['MIXED', 'NP_000001'])).toEqual([
      ['MIXED', ['NCBI_PROTEIN:NP_000001', 'UNIPROT:P00001']],
      ['NP_000001', ['NCBI_PROTEIN:NP_000001']],
    ]);
    expect(ids(['MIXED', 'NP_000001'], { ...plain, importableOnly: true })).toEqual([
      ['MIXED', ['UNIPROT:P00001']],
      ['NP_000001', []],
    ]);
  });
});

describe('interactors', () => {
  it('reports an interactor with the key’s resource and all it interacts with, in Java’s order', () => {
    const [entity] = mapIdentifiers(data, ['GENE1'], { ...plain, interactors: true });
    // Java: the entities as above (unprojected, Q00005 too), then INTACT:Q99999,
    // its interactsWith MapSet<Long, MainIdentifier>.values() over the four pathways.
    expect(entity?.mapsTo.map((m) => `${m.resource}:${m.identifier}`)).toEqual([
      'UNIPROT:Q00005',
      'UNIPROT:P00002',
      'UNIPROT:P00001',
      'CHEBI:15377',
      'ENSEMBL:ENSG00000000001',
      'INTACT:Q99999',
    ]);
    expect(entity?.mapsTo.at(-1)?.interactsWith).toEqual(
      ['Q00005', 'P00001', 'P00002', 'P00003', 'P00004']
        .map((identifier) => ({ resource: 'UNIPROT', identifier }))
        .concat([{ resource: 'CHEBI', identifier: '15377' }])
    );
    expect(entity?.mapsTo.slice(0, -1).every((m) => !('interactsWith' in m))).toBe(true);
  });

  it('reports none unless asked, and an interactor key’s entities never', () => {
    expect(ids(['Q99999'])).toEqual([['Q99999', []]]);
    expect(ids(['Q99999'], { ...plain, interactors: true })).toEqual([
      ['Q99999', ['INTACT:Q99999']],
    ]);
  });
});

describe('the order', () => {
  it('gives the identifiers in the order of the HashMap MapSet builds from a HashSet', () => {
    // Java: "Aa" and "BB" share a hash; computeIfAbsent puts the later at the head of its bucket.
    expect(ids(['Aa', 'BB', 'P00001']).map(([id]) => id)).toEqual(['BB', 'Aa', 'P00001']);
    // Thirteen and more: computeIfAbsent's table grows a key later than put's.
    const many = [
      ...Array.from({ length: 12 }, (_, i) => `P${String(i + 1).padStart(5, '0')}`),
      'Aa',
      'BB',
    ];
    expect(ids(many).map(([id]) => id)).toEqual(
      'BB,Aa,P00010,P00008,P00009,P00006,P00007,P00004,P00005,P00002,P00003,P00011,P00012,P00001'.split(
        ','
      )
    );
  });

  it('gives two main identifiers in one bucket in their entities’ HashSet order, modifications taken as none', () => {
    // UNIPROT:P00012 and UNIPROT:P00100 share a bucket of the answer's set, so
    // the order their entity nodes come in decides. Java, with neither entity
    // modified: P00100 first, as its node's hash puts it, though the file
    // holds P00012 first. With P00012 modified (a modification at coordinate
    // 1), its node comes first and so does P00012, which the data file,
    // holding no modifications, cannot tell: question B-L1.
    expect(ids(['TIE'])).toEqual([['TIE', ['UNIPROT:P00100', 'UNIPROT:P00012']]]);
  });
});

describe('the order on the exporter’s fixture, at the table’s boundaries', () => {
  // Java's answers (AnalysisHelper.getMapping, IdentifiersMapping's rtn.add
  // calls) for identifiers of the fixture's: GENE1 and P00001 map, the rest
  // do not. When the identifier that passes the threshold (the 13th, 25th,
  // 97th) is the last and maps, its second computeIfAbsent doubles the table.
  // Sixteen and thirty-two strings of one hash ({Aa,BB}^4, ^5) make tree bins.
  // Measured on JDK 11 with analysis-core's MapSet.
  const cases = JSON.parse(
    readFileSync(join(__dirname, '../fixtures/mapping-order-jdk11.json'), 'utf8')
  ) as { identifiers: string[]; order: string[] }[];
  const fixture = readData(fixtureSource(), 99);

  it.each(cases.map((c) => [c.identifiers.length, c] as const))(
    'gives %i identifiers in Java’s order',
    (_n, { identifiers, order }) => {
      expect(mapIdentifiers(fixture, identifiers, plain).map((e) => e.identifier)).toEqual(order);
    }
  );
});

describe('comparedIdentifiers, as SpeciesComparison.getSyntheticUserData', () => {
  // Species rows: human and mouse with a pathway each; rat with entities and no pathway.
  const compared = dataFile({
    resources: [
      ['UNIPROT', 1],
      ['CHEBI', 1],
    ],
    species: [48887, 48892, 48895],
    pathways: [1, 10],
    pathwayModels: [{ species: 0 }, { species: 1 }],
    entities: [
      { species: 1, resource: 0, mainId: 'Q00005' },
      { species: -1, resource: 1, mainId: '15377' },
      { species: 0, resource: 0, mainId: 'P00001' },
      { species: 1, resource: 0, mainId: 'Q00002' },
      // The same identifier again (another modification): once, as a HashSet holds it.
      { species: 1, resource: 0, mainId: 'Q00005' },
      { species: 2, resource: 0, mainId: 'R00001' },
    ],
    keys: {},
    interactorKeys: {},
    interactors: [],
  });

  it('takes the main identifiers of the species’ own entities, each once', () => {
    // In a HashSet's order: Q00002's String.hashCode falls in a bucket before Q00005's.
    expect(comparedIdentifiers(compared, 1)).toEqual(['Q00002', 'Q00005']);
    // Not the small molecule's, which has no species.
    expect(comparedIdentifiers(compared, 0)).toEqual(['P00001']);
  });

  it('finds no species without a hierarchy, nor one the file does not hold', () => {
    expect([48887, 48892].map((dbId) => comparedSpecies(compared, dbId))).toEqual([0, 1]);
    for (const dbId of [48895, 1, -48892, 0, -1])
      expect([dbId, comparedSpecies(compared, dbId)]).toEqual([dbId, undefined]);
  });
});

// #1589's review: Java walks getSyntheticUserData's HashSet, not the file's order. Measured on
// JDK 11 with analysis-core's own AnalysisIdentifier (fixtures/comparison-order-jdk11.json).
describe('comparedIdentifiers, in the order Java walks its HashSet', () => {
  const measured = JSON.parse(
    readFileSync(join(import.meta.dirname, '../fixtures/comparison-order-jdk11.json'), 'utf8')
  ) as { file: string[]; input: string[] };

  it('gives the identifiers as HashSet<AnalysisIdentifier> iterates them', () => {
    const data = dataFile({
      resources: [['UNIPROT', 1]],
      species: [48887, 48892],
      pathways: [1, 10],
      pathwayModels: [{ species: 0 }, { species: 1 }],
      // Each identifier twice, as two entities (modifications) would hold it.
      entities: [...measured.file, ...measured.file].map((mainId) => ({
        species: 1,
        resource: 0,
        mainId,
      })),
      keys: {},
      interactorKeys: {},
      interactors: [],
    });
    expect(measured.input).not.toEqual(measured.file);
    expect(comparedIdentifiers(data, 1)).toEqual(measured.input);
  });
});
