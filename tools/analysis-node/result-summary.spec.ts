// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  binnedAnswer,
  notFoundAnswer,
  PageOutOfRange,
  pathwayIs,
  pathwaysAnswer,
  resultAnswer,
  speciesFilteredAnswer,
  type ResultQuery,
} from './result-summary.ts';
import type { StoredCounter, StoredPathway, StoredResult } from './stored-result.ts';

/**
 * A stored result answered as Java's `filterPathways` and `getResultSummary`
 * answer it (spec 040 T033b), on stored results made by hand. The orders a
 * Java HashMap gives were measured on JDK 11 by a program running
 * `setResourceSummary`'s and `setSpeciesSummary`'s own lines over the same
 * counts in the same order; each Double's text is JDK 11's `Double.toString`
 * of it, measured the same way, the numbers taken from recorded answers
 * (tools/analysis-types/recorded).
 */

/** The data file's main resources, in its order: ResourceFactory.MAIN, then AUX. */
const RESOURCES = [
  ['UNIPROT', false],
  ['ENSEMBL', false],
  ['MIRBASE', false],
  ['CHEBI', false],
  ['IUPHAR', false],
  ['NCBI_NUCLEOTIDE', false],
  ['NCBI_PROTEIN', true],
  ['EMBL', true],
  ['COMPOUND', true],
  ['PUBCHEM_COMPOUND', true],
] as const;
const slotOf = (name: string) => 2 + RESOURCES.findIndex(([n]) => n === name);

interface Counts {
  total?: number;
  found?: number;
  reactions?: [total: number, found: number];
  interactors?: [total: number, found: number];
  ratio?: number | null;
  pValue?: number | null;
  fdr?: number | null;
}
const counter = (slot: number, c: Counts = {}): StoredCounter => {
  const [total, found] = [c.total ?? 4, c.found ?? 1];
  const [rTotal, rFound] = c.reactions ?? [2, 1];
  const [iTotal, iFound] = c.interactors ?? [0, 0];
  return [
    slot,
    total,
    found,
    iTotal,
    iFound,
    total + iTotal,
    found + iFound,
    rTotal,
    rFound,
    c.ratio === undefined ? 0.5 : c.ratio,
    0.5,
    0.25,
    c.pValue === undefined ? 0.5 : c.pValue,
    c.fdr === undefined ? 0.5 : c.fdr,
  ];
};

let nextId = 1;
/** A pathway with its two TOTALs, and a counter in each resource named. */
function pathway(
  options: {
    name?: string;
    species?: number;
    inDisease?: boolean;
    total?: Counts;
    importable?: Counts;
    resources?: Record<string, Counts>;
  } = {}
): StoredPathway {
  const id = nextId++;
  const named = Object.entries(options.resources ?? {})
    .map(([name, c]) => counter(slotOf(name), c))
    .sort((a, b) => a[0] - b[0]);
  return {
    dbId: id,
    stId: `R-HSA-${id}`,
    name: options.name ?? `Pathway ${id}`,
    species: options.species ?? 0,
    llp: false,
    inDisease: options.inDisease ?? false,
    counters: [
      counter(0, options.total),
      counter(1, options.importable ?? options.total),
      ...named,
    ],
    found: [],
    reactions: [],
    interactors: [],
    exp: [],
  };
}

function stored(pathways: StoredPathway[], more: Partial<StoredResult> = {}): StoredResult {
  return {
    format: 6,
    resourceSummary: null,
    release: 99,
    summary: {
      type: 'OVERREPRESENTATION',
      projection: true,
      interactors: false,
      sampleName: '',
      species: null,
      text: true,
      fileName: null,
      includeDisease: true,
      server: null,
      gsaToken: null,
      gsaMethod: null,
    },
    projectTo: 48887,
    expression: { columnNames: [], min: null, max: null },
    warnings: [],
    identifiers: [],
    values: [],
    notFound: [],
    resources: RESOURCES.map(([name, aux]) => ({ name, aux })),
    species: [
      { dbId: 48887, taxId: '9606', name: 'Homo sapiens' },
      { dbId: 48892, taxId: '10090', name: 'Mus musculus' },
      { dbId: 68323, taxId: '7955', name: 'Danio rerio' },
      { dbId: 49633, taxId: '4932', name: 'Saccharomyces cerevisiae' },
      { dbId: 170941, taxId: '5833', name: 'Plasmodium falciparum' },
    ],
    samples: [],
    keyResources: [],
    reactions: [],
    names: [],
    pathways,
    ...more,
  };
}

const QUERY: ResultQuery = {
  resource: 'TOTAL',
  pValue: 1,
  includeDisease: true,
  min: null,
  max: null,
  importableOnly: false,
  sortBy: null,
  order: null,
  page: null,
  pageSize: null,
  species: null,
};

interface Answer {
  pathwaysFound: number;
  pathways: { stId: string; entities?: Record<string, unknown>; reactions?: unknown }[];
  resourceSummary: { resource: string; pathways: number; filtered: number }[];
  speciesSummary: { dbId: number; pathways: number; filtered: number }[];
}
const answer = (result: StoredResult, query: Partial<ResultQuery> = {}) =>
  resultAnswer('T', result, { ...QUERY, ...query }).text;
const parsed = (result: StoredResult, query: Partial<ResultQuery> = {}) =>
  JSON.parse(answer(result, query)) as Answer;
const ids = (a: Answer) => a.pathways.map((p) => p.stId);

describe('the summaries, in a Java HashMap’s order', () => {
  it('resourceSummary: TOTAL first, then by count, equal counts in the map’s order (not counted order)', () => {
    // Counted UNIPROT, ENSEMBL, MIRBASE, CHEBI, IUPHAR, NCBI_NUCLEOTIDE, once each.
    const resources = Object.fromEntries(
      ['UNIPROT', 'ENSEMBL', 'MIRBASE', 'CHEBI', 'IUPHAR', 'NCBI_NUCLEOTIDE'].map((r) => [r, {}])
    );
    const a = parsed(stored([pathway({ resources })]));
    // Measured on JDK 11: [TOTAL, IUPHAR, UNIPROT, MIRBASE, ENSEMBL, CHEBI, NCBI_NUCLEOTIDE].
    expect(a.resourceSummary.map((r) => r.resource)).toEqual([
      'TOTAL',
      'IUPHAR',
      'UNIPROT',
      'MIRBASE',
      'ENSEMBL',
      'CHEBI',
      'NCBI_NUCLEOTIDE',
    ]);
  });

  it('sorts by count, descending, keeping the map’s order among equal counts', () => {
    // Counted UNIPROT 1, EMBL 1, ENSEMBL 2, CHEBI 2, NCBI_PROTEIN 1, in that order.
    const a = parsed(
      stored([
        pathway({ resources: { UNIPROT: {}, ENSEMBL: {}, CHEBI: {}, NCBI_PROTEIN: {}, EMBL: {} } }),
        pathway({ resources: { ENSEMBL: {}, CHEBI: {} } }),
      ])
    );
    // Measured: [ENSEMBL:2, CHEBI:2, UNIPROT:1, EMBL:1, NCBI_PROTEIN:1]
    expect(a.resourceSummary.map((r) => [r.resource, r.pathways])).toEqual([
      ['TOTAL', 2],
      ['ENSEMBL', 2],
      ['CHEBI', 2],
      ['UNIPROT', 1],
      ['EMBL', 1],
      ['NCBI_PROTEIN', 1],
    ]);
  });

  it('counts a resource only where the pathway has a p-value in it', () => {
    const a = parsed(stored([pathway({ resources: { UNIPROT: {}, CHEBI: { pValue: null } } })]));
    expect(a.resourceSummary.map((r) => r.resource)).toEqual(['TOTAL', 'UNIPROT']);
  });

  it('speciesSummary: by count, equal counts in the map’s order of database ids', () => {
    const a = parsed(stored([0, 1, 2, 3, 4].map((species) => pathway({ species }))));
    // Measured on JDK 11 (Long.hashCode): [49633, 68323, 48887, 48892, 170941].
    expect(a.speciesSummary.map((s) => s.dbId)).toEqual([49633, 68323, 48887, 48892, 170941]);
  });
});

describe('the numbers, as Java writes them', () => {
  it('writes each Double as JDK 11’s Double.toString, not in JavaScript’s exponent form', () => {
    const text = answer(
      stored([
        pathway({ total: { ratio: 6.073858114674441e-5, pValue: 1.1102230246251565e-16, fdr: 1 } }),
      ])
    );
    expect(text).toContain('"ratio":6.073858114674441E-5');
    expect(text).toContain('"pValue":1.1102230246251565E-16');
    expect(text).toContain('"fdr":1.0');
    expect(text).not.toMatch(/\de-\d/);
    // Integers as Java's Integer, never with a point.
    expect(text).toContain('"total":4,"found":1');
  });
});

describe('Jackson’s order and nulls', () => {
  it('writes the members in the recorded order, leaving out nulls', () => {
    const text = answer(stored([pathway()]));
    const a = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(a)).toEqual([
      'summary',
      'expression',
      'identifiersNotFound',
      'pathwaysFound',
      'pathways',
      'resourceSummary',
      'speciesSummary',
      'warnings',
    ]);
    expect(text).toContain(
      '"summary":{"token":"T","projection":true,"interactors":false,"type":"OVERREPRESENTATION",' +
        '"sampleName":"","text":true,"includeDisease":true},"expression":{"columnNames":[]}'
    );
    expect(text).toContain(
      '"species":{"dbId":48887,"taxId":"9606","name":"Homo sapiens"},"llp":false,' +
        '"entities":{"resource":"TOTAL","total":4,"found":1,"ratio":0.5,"pValue":0.5,"fdr":0.5,"exp":[]},' +
        '"reactions":{"resource":"TOTAL","total":2,"found":1,"ratio":0.25},"inDisease":false}'
    );
  });
});

describe('filterPathways', () => {
  const disease = pathway({ inDisease: true, total: { pValue: 0.01 } });
  const small = pathway({
    total: { pValue: 0.04, total: 2 },
    resources: { UNIPROT: { pValue: 0.04 } },
  });
  const large = pathway({
    total: { pValue: 0.2, total: 9 },
    resources: { CHEBI: { pValue: 0.2 } },
  });
  const aux = pathway({
    total: { pValue: 0.3 },
    importable: { pValue: null, found: 0 },
    resources: { EMBL: { pValue: 0.3 } },
  });
  const result = stored([disease, small, large, aux]);

  it('keeps every pathway with a TOTAL p-value by default, sorted by it', () => {
    const a = parsed(result);
    expect(ids(a)).toEqual([disease, small, large, aux].map((p) => p.stId));
    expect(a.pathwaysFound).toBe(4);
  });

  it('leaves out pathways in disease without includeDisease, the summaries counting what is kept', () => {
    const a = parsed(result, { includeDisease: false });
    expect(ids(a)).toEqual([small, large, aux].map((p) => p.stId));
    expect(a.resourceSummary.find((r) => r.resource === 'TOTAL')).toMatchObject({
      pathways: 4,
      filtered: 3,
    });
    expect(a.speciesSummary[0]).toMatchObject({ pathways: 4, filtered: 3 });
  });

  it('keeps a p-value at or below pValue', () => {
    expect(ids(parsed(result, { pValue: 0.04 }))).toEqual([disease, small].map((p) => p.stId));
    expect(ids(parsed(result, { pValue: null }))).toHaveLength(4);
    expect(ids(parsed(result, { pValue: Number.NaN }))).toEqual([]);
  });

  it('reads a main resource’s p-value, and the resource’s statistics', () => {
    const a = parsed(result, { resource: 'uniprot' });
    expect(ids(a)).toEqual([small.stId]);
    expect(a.pathways[0]?.entities?.['resource']).toBe('UNIPROT');
    expect(a.resourceSummary.map((r) => [r.resource, r.filtered])).toEqual([
      ['TOTAL', 1],
      ['UNIPROT', 1],
      // One pathway each: the map's order (UNIPROT and EMBL share a bucket, as measured above).
      ['EMBL', 0],
      ['CHEBI', 0],
    ]);
  });

  it('filters an auxiliary resource on TOTAL, as getMainResource does not name it', () => {
    const a = parsed(result, { resource: 'EMBL' });
    expect(a.pathwaysFound).toBe(4);
    // PathwaySummary finds EMBL only in the pathway counting it.
    expect(a.pathways.map((p) => p.entities === undefined)).toEqual([false, true, true, true]);
  });

  it('with importableOnly, reads the importable TOTAL and counts no auxiliary resource', () => {
    const a = parsed(result, { importableOnly: true });
    expect(ids(a)).toEqual([disease, small, large].map((p) => p.stId));
    expect(a.resourceSummary.find((r) => r.resource === 'EMBL')?.filtered).toBe(0);
  });

  it('leaves out a pathway with nothing found, whatever its p-value', () => {
    const none = pathway({ total: { pValue: 0.01, found: 0 } });
    expect(ids(parsed(stored([none, small])))).toEqual([small.stId]);
  });

  it('keeps a size within min and max only when both are given', () => {
    expect(ids(parsed(result, { min: 1, max: 3 }))).toEqual([small.stId]);
    expect(ids(parsed(result, { min: 1, max: null }))).toHaveLength(4);
  });

  // SpeciesNode.isIn: a species `isA` one listed by its database id or its taxonomy id.
  it('keeps the species listed, by database id or taxonomy id, and every one for an empty list', () => {
    const human = pathway({ species: 0, total: { pValue: 0.1 } });
    const mouse = pathway({ species: 1, total: { pValue: 0.2 } });
    const both = stored([human, mouse]);
    const kept = (species: { dbId: number; taxId: string }[] | null) =>
      ids(parsed(both, { species }));
    expect(kept([{ dbId: 48892, taxId: 'other' }])).toEqual([mouse.stId]);
    expect(kept([{ dbId: 1, taxId: '9606' }])).toEqual([human.stId]);
    expect(kept([{ dbId: 1, taxId: 'x' }])).toEqual([]);
    expect(kept([])).toEqual([human.stId, mouse.stId]);
    expect(kept(null)).toEqual([human.stId, mouse.stId]);
    const a = parsed(both, { species: [{ dbId: 48892, taxId: '10090' }] });
    expect(a.speciesSummary.map((s) => [s.dbId, s.filtered])).toEqual([
      [48887, 0],
      [48892, 1],
    ]);
  });
});

describe('getComparator and the page', () => {
  const b = pathway({ name: 'b', total: { pValue: 0.1, reactions: [2, 2] } });
  const a = pathway({ name: 'a', total: { pValue: 0.1, reactions: [2, 1] } });
  const c = pathway({ name: 'C', total: { pValue: 0.05, fdr: null } });
  const result = stored([b, a, c]);

  it('sorts by the p-value, ties by reactions found as a share, descending', () => {
    expect(ids(parsed(result))).toEqual([c, b, a].map((p) => p.stId));
  });

  it('takes sortBy in any case, an unknown one as ENTITIES_PVALUE', () => {
    expect(ids(parsed(result, { sortBy: 'name' }))).toEqual([c, a, b].map((p) => p.stId));
    expect(ids(parsed(result, { sortBy: 'nonsense' }))).toEqual([c, b, a].map((p) => p.stId));
  });

  it('puts a null last, and DESC reverses the comparator', () => {
    expect(ids(parsed(result, { sortBy: 'ENTITIES_FDR' }))).toEqual([b, a, c].map((p) => p.stId));
    expect(ids(parsed(result, { sortBy: 'name', order: 'desc' }))).toEqual(
      [b, a, c].map((p) => p.stId)
    );
  });

  it('keeps full ties in the stored order, ascending or descending', () => {
    const [x, y] = [pathway({ name: 'same' }), pathway({ name: 'same' })];
    const tied = stored([x, y]);
    expect(ids(parsed(tied, { sortBy: 'NAME' }))).toEqual([x.stId, y.stId]);
    expect(ids(parsed(tied, { sortBy: 'NAME', order: 'DESC' }))).toEqual([x.stId, y.stId]);
  });

  it('pages from pageSize * (page - 1), every pathway counted', () => {
    const page = parsed(result, { page: 2, pageSize: 2 });
    expect(ids(page)).toEqual([a.stId]);
    expect(page.pathwaysFound).toBe(3);
    expect(ids(parsed(result, { page: 0, pageSize: 1 }))).toHaveLength(3);
    expect(ids(parsed(result, { page: 3, pageSize: 2 }))).toEqual([]);
  });
});

describe('the review of #1569', () => {
  it('reads an importable TOTAL’s counts, and curated and interactor counts from the TOTAL itself', () => {
    // EntityStatistics(d, interactors, importableOnly): total and found the importable
    // counter's, curated* and interactors* PathwayNodeData's combined ones.
    const result = stored(
      [
        pathway({
          total: { total: 4, found: 2, interactors: [3, 1] },
          importable: { total: 3, found: 1, interactors: [2, 0] },
        }),
      ],
      { summary: { ...stored([]).summary, interactors: true } }
    );
    const entities = parsed(result, { importableOnly: true }).pathways[0]?.entities;
    expect(entities).toMatchObject({
      total: 5,
      found: 1,
      curatedTotal: 4,
      curatedFound: 2,
      interactorsTotal: 3,
      interactorsFound: 1,
    });
  });

  it('breaks a tie by the interactors found as a share, descending', () => {
    const a = pathway({ total: { interactors: [2, 1] } });
    const b = pathway({ total: { interactors: [2, 2] } });
    expect(ids(parsed(stored([a, b])))).toEqual([b.stId, a.stId]);
  });

  it('breaks a tie in every share by the entities in the pathway, descending', () => {
    const a = pathway({ total: { total: 4, found: 2 } });
    const b = pathway({ total: { total: 8, found: 4 } });
    expect(ids(parsed(stored([a, b])))).toEqual([b.stId, a.stId]);
  });

  it('takes UNIPROTKB as UniProt for the order, but filters on TOTAL and finds no statistics for it', () => {
    // getResource applies ResourceFactory's equivalences; getMainResource and PathwaySummary do not.
    const a = pathway({ total: { pValue: 0.1 }, resources: { UNIPROT: { pValue: 0.5 } } });
    const b = pathway({ total: { pValue: 0.2 }, resources: { UNIPROT: { pValue: 0.05 } } });
    const c = pathway({ total: { pValue: 0.3 } });
    const answer = parsed(stored([a, b, c]), { resource: 'UniProtKB' });
    expect(ids(answer)).toEqual([b.stId, a.stId, c.stId]);
    expect(answer.pathways.map((p) => p.entities ?? p.reactions)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe('the token reads (T034)', () => {
  const bins = (result: StoredResult, query: Partial<Parameters<typeof binnedAnswer>[1]> = {}) =>
    JSON.parse(
      binnedAnswer(result, {
        binSize: 100,
        resource: 'TOTAL',
        species: null,
        pValue: 1,
        includeDisease: true,
        ...query,
      }).text
    ) as { key: number; value: number }[];

  it("bins in a HashMap's order of Integer keys, each its pathways, by Java's int division", () => {
    // Keys 17, 1 and 16 in a table of 16: bucket 0 holds 16, bucket 1 holds 17 then 1.
    const sized = (total: number) => pathway({ total: { total } });
    const result = stored([sized(1799), sized(100), sized(1600), sized(199)]);
    expect(bins(result)).toEqual([
      { key: 16, value: 1 },
      { key: 17, value: 1 },
      { key: 1, value: 2 },
    ]);
  });

  it('bins on TOTAL (never the importable one) unless a main resource is asked for', () => {
    const a = pathway({ total: { total: 250 }, importable: { total: 50, pValue: null } });
    const b = pathway({ total: { total: 50 }, resources: { UNIPROT: { total: 350 } } });
    expect(bins(stored([a, b]))).toEqual([
      { key: 0, value: 1 },
      { key: 2, value: 1 },
    ]);
    expect(bins(stored([a, b]), { resource: 'uniprot' })).toEqual([{ key: 3, value: 1 }]);
    // An auxiliary resource is no main one: TOTAL's.
    expect(bins(stored([a, b]), { resource: 'NCBI_PROTEIN' })).toHaveLength(2);
  });

  it('counts interactors in the size when the analysis ran with them', () => {
    const a = pathway({ total: { total: 60, interactors: [60, 0] } });
    const result = stored([a]);
    expect(bins(result)).toEqual([{ key: 0, value: 1 }]);
    const withInteractors = { ...result, summary: { ...result.summary, interactors: true } };
    expect(bins(withInteractors)).toEqual([{ key: 1, value: 1 }]);
  });

  it('lists the identifiers not found in a HashSet of their ids, and pages them', () => {
    const result = stored([], { identifiers: ['x', 'b', 'a'], notFound: [1, 2] });
    const found = (pageSize: number | null, page: number | null) =>
      JSON.parse(notFoundAnswer(result, pageSize, page).text) as unknown;
    expect(found(null, null)).toEqual([
      { id: 'a', exp: [] },
      { id: 'b', exp: [] },
    ]);
    expect(found(-3, 1)).toEqual([]);
    expect(found(5, 1)).toHaveLength(2);
    expect(found(1, 2)).toEqual([{ id: 'b', exp: [] }]);
  });

  it("lists them in Kryo's rebuilt HashSet's order, pre-sized for their number (#1581's review)", () => {
    // Java answers the set Kryo 5.3.0 read back from the result's file:
    // CollectionSerializer.create makes `new HashSet(Math.max((int) (size / 0.75f) + 1, 16))`
    // and adds the elements in the saved set's order. Twelve ids fit the saved set's 16
    // buckets but make the rebuilt one 32. Measured: this HashSet, written and read back
    // by Kryo 5.3.0 (the jar the AnalysisService ships) as ResultDataUtils does, on JDK 11.
    const ids = [
      'P00001',
      'P00002',
      'P00003',
      'P00004',
      'Q9Y6K9',
      'ABC',
      'TP53',
      'BRCA1',
      'EGFR',
      'KRAS',
      'MYC',
      'XYZ123',
    ];
    const listed = (n: number) =>
      (
        JSON.parse(
          notFoundAnswer(
            stored([], {
              identifiers: ids.slice(0, n),
              notFound: ids.slice(0, n).map((_, i) => i),
            }),
            null,
            null
          ).text
        ) as { id: string }[]
      ).map((x) => x.id);
    expect(listed(12)).toEqual(
      'ABC,XYZ123,BRCA1,EGFR,Q9Y6K9,MYC,P00004,KRAS,P00002,P00003,TP53,P00001'.split(',')
    );
    // Eleven: 16 buckets either way, the saved set's order.
    expect(listed(11)).toEqual(
      'ABC,Q9Y6K9,MYC,P00004,KRAS,BRCA1,P00002,P00003,TP53,EGFR,P00001'.split(',')
    );
  });

  it('refuses a page of identifiers not found whose end wraps before its start', () => {
    const five = ['a', 'b', 'c', 'd', 'e', 'f'];
    const result = stored([], { identifiers: five, notFound: [0, 1, 2, 3, 4, 5] });
    // 2147483646 * 2147483646 wraps to 4; 4 + 2147483646 wraps below it.
    expect(() => notFoundAnswer(result, 2147483646, 2147483647)).toThrow(PageOutOfRange);
  });

  it('finds a pathway by its stable id, or its database id as Long.valueOf reads it', () => {
    const p = pathway();
    const id = String(p.dbId);
    expect([` ${p.stId} `, id, `+${id}`, `00${id}`].map((x) => pathwayIs(p, x))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect([p.stId.toLowerCase(), `${id}.0`, '', 'R-'].map((x) => pathwayIs(p, x))).toEqual([
      false,
      false,
      false,
      false,
    ]);
    // Character.digit reads any script's digits.
    const three = pathway();
    const arabic = String(three.dbId).replace(/\d/g, (d) => String.fromCharCode(0x660 + Number(d)));
    expect(pathwayIs(three, arabic)).toBe(true);
  });

  it('filters the pathways listed again as filterPathways(resource, importableOnly) filters', () => {
    // A size of 0 is within min 0 and max 10, but not above 0.
    const empty = pathway({ total: { total: 0, found: 1 } });
    const full = pathway();
    const listed = (query: Partial<ResultQuery>) =>
      (
        JSON.parse(
          pathwaysAnswer(stored([empty, full]), { ...QUERY, ...query }, [empty.stId, full.stId])
            .text
        ) as { stId: string }[]
      ).map((p) => p.stId);
    expect(listed({ min: 0, max: 10 })).toEqual([full.stId]);
    expect(resultAnswer('T', stored([empty, full]), { ...QUERY, min: 0, max: 10 }).text).toContain(
      empty.stId
    );
  });

  it("writes a species' pathways without entities for a resource with no statistics", () => {
    const a = pathway({ resources: { UNIPROT: {} } });
    const answer = JSON.parse(
      speciesFilteredAnswer(
        stored([a]),
        { resource: 'UniProtKB', importableOnly: false, sortBy: null, order: null },
        48887
      ).text
    ) as { pathways: object[] };
    expect(answer.pathways).toEqual([{ stId: a.stId, dbId: a.dbId, disease: false }]);
  });
});
