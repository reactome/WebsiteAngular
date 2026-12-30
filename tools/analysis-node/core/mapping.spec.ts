// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readData, type AnalysisData } from './data.ts';
import {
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
const FIXTURE = join(__dirname, '../../../deploy/analysis-export/src/test/resources/fixture.flat');

interface Model {
  resources: [name: string, kind: number][];
  species: number[];
  pathways: number[];
  entities: {
    species: number;
    resource: number;
    mainId: string;
    projection?: [number, number][];
  }[];
  keys: Record<string, [resource: number, entity: number][]>;
  interactorKeys: Record<string, [resource: number, interactor: number][]>;
  interactors: { accession: string; pathways: { pathway: number; with: [number, string][] }[] }[];
}

/** A data file of version 1 holding `model`, laid out as the exporter lays one out. */
function dataFile(model: Model): AnalysisData {
  const strings: string[] = [];
  const index = new Map<string, number>();
  const string = (text: string) => {
    if (!index.has(text)) index.set(text, strings.push(text) - 1);
    return index.get(text) ?? 0;
  };
  const columns: Record<string, number[]> = {};
  const list = (name: string, rows: number[][]) => {
    columns[`${name}.offsets`] = [0];
    columns[`${name}.values`] = [];
    for (const row of rows) {
      columns[`${name}.values`]?.push(...row);
      columns[`${name}.offsets`]?.push(columns[`${name}.values`]?.length ?? 0);
    }
  };
  const keys = (name: string, record: Record<string, [number, number][]>) => {
    const sorted = Object.keys(record).sort((a, b) =>
      Buffer.compare(Buffer.from(a), Buffer.from(b))
    );
    const bytes = sorted.map((key) => [...Buffer.from(key)]);
    columns[`${name}.keys`] = bytes.flat();
    columns[`${name}.keyOffsets`] = [0];
    for (const key of bytes)
      columns[`${name}.keyOffsets`]?.push(
        (columns[`${name}.keyOffsets`]?.at(-1) ?? 0) + key.length
      );
    list(
      `${name}.entities`,
      sorted.map((key) => (record[key] ?? []).flat())
    );
  };
  const slots = 2 + model.resources.filter(([, kind]) => kind !== 0).length;
  const n = model.pathways.length;
  Object.assign(columns, {
    'resources.name': model.resources.map(([name]) => string(name)),
    'resources.kind': model.resources.map(([, kind]) => kind),
    'species.dbId': model.species,
    'species.name': model.species.map((id) => string(`species ${id}`)),
    'species.taxId': model.species.map((id) => string(`tax ${id}`)),
    'pathways.species': model.pathways.map(() => 0),
    'pathways.dbId': model.pathways,
    'pathways.stId': model.pathways.map((id) => string(`R-HSA-${id}`)),
    'pathways.name': model.pathways.map((id) => string(`pathway ${id}`)),
    'pathways.flags': model.pathways.map(() => 0),
    'pathways.present': new Array<number>(n * slots).fill(0),
    'pathways.totals': new Array<number>(n * slots * 4).fill(0),
    'pathways.ratios': new Array<number>(n * slots * 3).fill(0),
    'reactions.dbId': [],
    'reactions.stId': [],
    'entities.species': model.entities.map((e) => e.species),
    'entities.resource': model.entities.map((e) => e.resource),
    'entities.mainId': model.entities.map((e) => string(e.mainId)),
  });
  list(
    'pathways.ancestors',
    model.pathways.map(() => [])
  );
  list(
    'entities.projection',
    model.entities.map((e) => (e.projection ?? []).flat())
  );
  list(
    'entities.pathways',
    model.entities.map(() => [])
  );
  list('entities.reactions', []);
  keys('identifiers', model.keys);
  keys('interactors', model.interactorKeys);
  columns['interactors.accession'] = model.interactors.map((i) => string(i.accession));
  const rows = model.interactors.flatMap((i) => i.pathways);
  list(
    'interactors.pathways',
    model.interactors.map((i) => i.pathways.map((p) => p.pathway))
  );
  list(
    'interactors.with',
    rows.map((p) => p.with.flatMap(([resource, id]) => [resource, string(id)]))
  );
  list(
    'interactors.reactions',
    rows.map(() => [])
  );
  const text = strings.map((s) => [...Buffer.from(s)]);
  columns['strings.values'] = text.flat();
  columns['strings.offsets'] = [0];
  for (const s of text)
    columns['strings.offsets'].push((columns['strings.offsets'].at(-1) ?? 0) + s.length);

  // The exporter's section table, from its fixture: names, types and order.
  const fixture = readFileSync(FIXTURE);
  const table = (
    JSON.parse(fixture.subarray(16, 16 + fixture.readUInt32LE(12)).toString()) as {
      sections: { name: string; type: 'u8' | 'i32' | 'u32' | 'f64' }[];
    }
  ).sections;
  const typed = { u8: Uint8Array, i32: Int32Array, u32: Uint32Array, f64: Float64Array };
  const sections: { name: string; type: string; offset: number; length: number }[] = [];
  const parts: Buffer[] = [];
  let offset = 0;
  for (const { name, type } of table) {
    const values = columns[name];
    if (!values) throw new Error(`no ${name}`);
    const bytes = Buffer.from(new typed[type](values).buffer);
    const start = Math.ceil(offset / 8) * 8;
    parts.push(Buffer.alloc(start - offset), bytes);
    sections.push({ name, type, offset: start, length: values.length });
    offset = start + bytes.length;
  }
  const body = Buffer.concat(parts);
  const sha256 = createHash('sha256').update(body).digest('hex');
  let header = JSON.stringify({
    release: 99,
    analysisCore: 'test',
    written: 'test',
    sha256,
    sections,
  });
  header += ' '.repeat((8 - ((16 + header.length) % 8)) % 8);
  const prefix = Buffer.alloc(16);
  prefix.write('RANLYS01');
  prefix.writeUInt32LE(1, 8);
  prefix.writeUInt32LE(header.length, 12);
  return readData({ bytes: Buffer.concat([prefix, Buffer.from(header), body]), sha256 }, 99);
}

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
  const file = new Uint8Array(readFileSync(FIXTURE));
  const length = new DataView(file.buffer).getUint32(12, true);
  const fixture = readData(
    {
      bytes: file,
      sha256: createHash('sha256')
        .update(file.subarray(16 + length))
        .digest('hex'),
    },
    99
  );

  it.each(cases.map((c) => [c.identifiers.length, c] as const))(
    'gives %i identifiers in Java’s order',
    (_n, { identifiers, order }) => {
      expect(mapIdentifiers(fixture, identifiers, plain).map((e) => e.identifier)).toEqual(order);
    }
  );
});
