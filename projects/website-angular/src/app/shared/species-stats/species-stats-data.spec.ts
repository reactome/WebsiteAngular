import { describe, expect, it } from 'vitest';
import { parseNewick } from './newick';
import {
  arrangeSpecies,
  fractionOf,
  hasBreakdown,
  eligibleRange,
  inferredRange,
  layoutCladogram,
  parseInferenceReport,
  parseStatsTsv,
  percentOfEligible,
  percentOfMostReactions,
  percentText,
  StatsFileError,
  type SpeciesCounts,
} from './species-stats-data';

const TSV = [
  'SPECIES\tPROTEINS\tISOFORMS\tCOMPLEXES\tREACTIONS\tPATHWAYS',
  'Mus musculus\t10009\t34\t12166\t10538\t1849',
  'Homo sapiens\t11496\t226\t16325\t16503\t2889',
  'Danio rerio\t6696\t0\t7472\t6244\t1698',
  '',
].join('\n');

const row = (species: string, reactions = 1): SpeciesCounts => ({
  species,
  proteins: 1,
  isoforms: 0,
  complexes: 1,
  reactions,
  pathways: 1,
});

describe('parseStatsTsv', () => {
  it('reads each species and its counts', () => {
    expect(parseStatsTsv(TSV)).toEqual([
      {
        species: 'Mus musculus',
        proteins: 10009,
        isoforms: 34,
        complexes: 12166,
        reactions: 10538,
        pathways: 1849,
      },
      {
        species: 'Homo sapiens',
        proteins: 11496,
        isoforms: 226,
        complexes: 16325,
        reactions: 16503,
        pathways: 2889,
      },
      {
        species: 'Danio rerio',
        proteins: 6696,
        isoforms: 0,
        complexes: 7472,
        reactions: 6244,
        pathways: 1698,
      },
    ]);
  });

  it('finds the columns by name, whatever their order, and reads CRLF', () => {
    const moved =
      'PATHWAYS\tSPECIES\tREACTIONS\tCOMPLEXES\tISOFORMS\tPROTEINS\r\n5\tA b\t4\t3\t2\t1\r\n';
    expect(parseStatsTsv(moved)).toEqual([
      { species: 'A b', proteins: 1, isoforms: 2, complexes: 3, reactions: 4, pathways: 5 },
    ]);
  });

  it.each([
    ['', /empty/],
    ['SPECIES\tPROTEINS\tCOMPLEXES\tREACTIONS\tPATHWAYS\n', /no ISOFORMS column/],
    [TSV.replace('10538', '10,538'), /row 2: REACTIONS is "10,538"/],
    [TSV.replace('\t1698', ''), /row 4: PATHWAYS is ""/],
    [TSV.replace('Danio rerio', ''), /row 4 names no species/],
  ])('refuses a misread file (%#)', (text, message) => {
    expect(() => parseStatsTsv(text)).toThrow(StatsFileError);
    expect(() => parseStatsTsv(text)).toThrow(message);
  });
});

// The statistics file with the columns the statistics generator adds after
// release 99. The 98 graph's counts for these species.
const SPLIT_TSV = [
  'SPECIES\tPROTEINS\tISOFORMS\tCOMPLEXES\tREACTIONS\tPATHWAYS\tINFERRED_REACTIONS\tCURATED_REACTIONS',
  'Mus musculus\t10009\t34\t12166\t10538\t1849\t8939\t0',
  'Homo sapiens\t11496\t226\t16325\t16503\t2889\t2477\t13710',
  'Gallus gallus\t7520\t2\t8826\t7408\t1843\t7201\t153',
  '',
].join('\n');

describe('parseStatsTsv, with the inferred and curated columns', () => {
  it('reads each species’ inferred and curated reactions beside its counts', () => {
    const rows = parseStatsTsv(SPLIT_TSV);
    expect(rows.map((r) => [r.species, r.reactions, r.breakdown])).toEqual([
      ['Mus musculus', 10538, { inferred: 8939, curated: 0 }],
      ['Homo sapiens', 16503, { inferred: 2477, curated: 13710 }],
      ['Gallus gallus', 7408, { inferred: 7201, curated: 153 }],
    ]);
    expect(hasBreakdown(rows)).toBe(true);
  });

  it('has no breakdown without both columns, and reads the rest as before', () => {
    expect(parseStatsTsv(TSV).some((r) => 'breakdown' in r)).toBe(false);
    expect(hasBreakdown(parseStatsTsv(TSV))).toBe(false);
    const one = SPLIT_TSV.replace('\tCURATED_REACTIONS', '\tSOMETHING_ELSE');
    expect(hasBreakdown(parseStatsTsv(one))).toBe(false);
    expect(parseStatsTsv(one)[0]?.reactions).toBe(10538);
  });

  it('refuses a breakdown that is not a count', () => {
    expect(() => parseStatsTsv(SPLIT_TSV.replace('\t7201', '\tn/a'))).toThrow(
      /row 4: INFERRED_REACTIONS is "n\/a"/
    );
  });
});

// As the orthoinference step writes it (formatOrthoinferenceReport.sh).
const REPORT = [
  '#Inferred reactions report for v99',
  'hsap to ddis:\t1785 out of 5402 eligible reactions (33.04%)',
  'hsap to mmus:\t8939 out of 11170 eligible reactions (80.03%)',
  'hsap to ggal:\t7201 out of 9000 eligible reactions (80.01%)',
  '',
].join('\n');

// Release 99's report as published, byte for byte.
const RELEASE_99 = `#Inferred reactions report for v99
hsap to ddis:\t2608 out of 11170 eligible reactions (23.35%)
hsap to pfal:\t985 out of 11170 eligible reactions (8.82%)
hsap to spom:\t1588 out of 11170 eligible reactions (14.22%)
hsap to scer:\t1575 out of 11170 eligible reactions (14.10%)
hsap to cele:\t4122 out of 11170 eligible reactions (36.90%)
hsap to sscr:\t8298 out of 11170 eligible reactions (74.29%)
hsap to btau:\t8647 out of 11170 eligible reactions (77.41%)
hsap to cfam:\t8089 out of 11170 eligible reactions (72.42%)
hsap to mmus:\t9021 out of 11170 eligible reactions (80.76%)
hsap to rnor:\t8779 out of 11170 eligible reactions (78.59%)
hsap to ggal:\t7097 out of 11170 eligible reactions (63.54%)
hsap to xtro:\t5712 out of 11170 eligible reactions (51.14%)
hsap to drer:\t6305 out of 11170 eligible reactions (56.45%)
hsap to dmel:\t4847 out of 11170 eligible reactions (43.39%)
`;

describe('parseInferenceReport', () => {
  it("reads release 99's report: every species but human, each by its name", () => {
    const report = parseInferenceReport(RELEASE_99);
    expect(report?.size).toBe(14);
    expect([...(report?.keys() ?? [])].sort()).toEqual([
      'Bos taurus',
      'Caenorhabditis elegans',
      'Canis familiaris',
      'Danio rerio',
      'Dictyostelium discoideum',
      'Drosophila melanogaster',
      'Gallus gallus',
      'Mus musculus',
      'Plasmodium falciparum',
      'Rattus norvegicus',
      'Saccharomyces cerevisiae',
      'Schizosaccharomyces pombe',
      'Sus scrofa',
      'Xenopus tropicalis',
    ]);
    expect(new Set(report?.values())).toEqual(new Set([11170]));
  });

  it("reads each species' eligible reactions, by its name, past the heading", () => {
    expect(parseInferenceReport(REPORT)).toEqual(
      new Map([
        ['Dictyostelium discoideum', 5402],
        ['Mus musculus', 11170],
        ['Gallus gallus', 9000],
      ])
    );
  });

  it('reads CRLF and spaces in place of the tab', () => {
    expect(
      parseInferenceReport('hsap to rnor:  10 out of 20 eligible reactions (50%)\r\n')
    ).toEqual(new Map([['Rattus norvegicus', 20]]));
  });

  it.each([
    ['an unknown species code', 'hsap to xxxx:\t1 out of 2 eligible reactions (50.00%)'],
    ['another source species', 'mmus to rnor:\t1 out of 2 eligible reactions (50.00%)'],
    ['a number with a separator', 'hsap to rnor:\t1 out of 2,000 eligible reactions (0.05%)'],
    ['no percentage', 'hsap to rnor:\t1 out of 2 eligible reactions'],
    ['words after it', 'hsap to rnor:\t1 out of 2 eligible reactions (50.00%) in all'],
    ['more inferred than eligible', 'hsap to rnor:\t3 out of 2 eligible reactions (150.00%)'],
    ['none eligible', 'hsap to rnor:\t0 out of 0 eligible reactions (0.00%)'],
  ])('passes over a line with %s', (_, line) => {
    expect(parseInferenceReport(`${REPORT}${line}\n`)?.has('Rattus norvegicus')).toBe(false);
    expect(parseInferenceReport(`${REPORT}${line}\n`)?.size).toBe(3);
  });

  it('drops a species named twice, and is null with no line it can read', () => {
    const twice = `${REPORT}hsap to mmus:\t8000 out of 11000 eligible reactions (72.73%)\n`;
    expect(parseInferenceReport(twice)?.has('Mus musculus')).toBe(false);
    expect(parseInferenceReport('#Inferred reactions report for v99\n')).toBeNull();
    expect(parseInferenceReport('<Error><Code>AccessDenied</Code></Error>')).toBeNull();
    expect(parseInferenceReport('')).toBeNull();
  });
});

describe('the percentage of eligible reactions', () => {
  const rows = parseStatsTsv(SPLIT_TSV);
  const report = parseInferenceReport(REPORT);
  const [mouse, human, chicken] = rows;

  it("is a species' inferred reactions over its own eligible count", () => {
    expect(mouse && percentOfEligible(mouse, report)).toBe((100 * 8939) / 11170);
    expect(percentText((100 * 8939) / 11170)).toBe('80.0%');
    expect(chicken && percentOfEligible(chicken, report)).toBe((100 * 7201) / 9000);
  });

  it('is undefined rather than over 100% when the file claims more inferred than eligible', () => {
    const fewer = parseInferenceReport(
      'hsap to mmus:\t100 out of 100 eligible reactions (100.00%)'
    );
    expect(mouse && percentOfEligible(mouse, fewer)).toBeUndefined();
  });

  it('is undefined for human, without a report, without a line, or without the breakdown', () => {
    expect(human && percentOfEligible(human, report)).toBeUndefined();
    expect(mouse && percentOfEligible(mouse, null)).toBeUndefined();
    const noLine = parseInferenceReport('hsap to ggal:\t1 out of 2 eligible reactions (50.00%)');
    expect(mouse && percentOfEligible(mouse, noLine)).toBeUndefined();
    const old = parseStatsTsv(TSV)[0];
    expect(old && percentOfEligible(old, report)).toBeUndefined();
  });

  it("ranges over the species' eligible counts: human's bar is marked at the most", () => {
    expect(eligibleRange(report)).toEqual({ fewest: 5402, most: 11170 });
    expect(eligibleRange(parseInferenceReport(RELEASE_99))).toEqual({ fewest: 11170, most: 11170 });
    expect(eligibleRange(null)).toBeUndefined();
  });
});

describe('layoutCladogram', () => {
  // ((A,B),C), ladderized top first: (A,B) above C. Root at x 0, tips at 2;
  // (A,B)'s node one step left of its tips, halfway between their rows.
  it('puts the tips at the right in their rows, each node a step left of its nearest child', () => {
    const tree = parseNewick('((A,B),C);');
    const { depth, segments } = layoutCladogram(tree, ['A', 'B', 'C']);
    expect(depth).toBe(2);
    expect(segments).toEqual([
      { x1: 1, y1: 0, x2: 1, y2: 1 },
      { x1: 1, y1: 0, x2: 2, y2: 0 },
      { x1: 1, y1: 1, x2: 2, y2: 1 },
      { x1: 0, y1: 0.5, x2: 0, y2: 2 },
      { x1: 0, y1: 0.5, x2: 1, y2: 0.5 },
      { x1: 0, y1: 2, x2: 2, y2: 2 },
    ]);
  });
});

describe('arrangeSpecies', () => {
  const tree = parseNewick('((A,B),(C,(D,E)));');

  it('puts human first, rotating the tree, the others in their ladderized order', () => {
    const human = parseNewick('(((Rattus_norvegicus,Mus_musculus),Homo_sapiens),Gallus_gallus);');
    const arranged = arrangeSpecies(
      [row('Gallus gallus'), row('Mus musculus'), row('Homo sapiens'), row('Rattus norvegicus')],
      human
    );
    expect(arranged.rows.map((r) => r.species)).toEqual([
      'Homo sapiens',
      'Mus musculus',
      'Rattus norvegicus',
      'Gallus gallus',
    ]);
    // The tree drawn in the same order: human's tip on the top row.
    expect(arranged.tree?.segments).toContainEqual({ x1: 1, y1: 0, x2: 3, y2: 0 });
  });

  // The inferred-events chart states human's figures above it (18 Dec 2026):
  // human's tip pruned, and the branch that joined it to the mouse and rat
  // gone with it, so no line leads to a row that is not there.
  it('sets a species apart: out of the rows and the tree, its row returned alone', () => {
    const human = parseNewick('(((Rattus_norvegicus,Mus_musculus),Homo_sapiens),Gallus_gallus);');
    const rows = [
      row('Gallus gallus'),
      row('Mus musculus'),
      row('Homo sapiens', 16503),
      row('Rattus norvegicus'),
    ];
    const arranged = arrangeSpecies(rows, human, 'Homo sapiens');
    expect(arranged.rows.map((r) => r.species)).toEqual([
      'Mus musculus',
      'Rattus norvegicus',
      'Gallus gallus',
    ]);
    expect(arranged.apart).toBe(rows[2]);
    expect(arranged.tree).toEqual({
      depth: 2,
      segments: [
        { x1: 1, y1: 0, x2: 1, y2: 1 },
        { x1: 1, y1: 0, x2: 2, y2: 0 },
        { x1: 1, y1: 1, x2: 2, y2: 1 },
        { x1: 0, y1: 0.5, x2: 0, y2: 2 },
        { x1: 0, y1: 0.5, x2: 1, y2: 0.5 },
        { x1: 0, y1: 2, x2: 2, y2: 2 },
      ],
    });
    // Without one, or naming a species the file has not, every row stays.
    expect(arrangeSpecies(rows, human).apart).toBeNull();
    expect(arrangeSpecies(rows, human, 'Felis catus')).toMatchObject({ apart: null });
    expect(arrangeSpecies(rows, human, 'Felis catus').rows).toHaveLength(4);
  });

  it("orders the rows by the ladderized tree and draws it over them, pruning the tree's extra tips", () => {
    const arranged = arrangeSpecies([row('A'), row('D'), row('E'), row('B')], tree);
    expect(arranged.rows.map((r) => r.species)).toEqual(['E', 'D', 'B', 'A']);
    expect(arranged.tree?.depth).toBe(2);
  });

  it("keeps the file's order and draws no tree when a species is not in it", () => {
    const arranged = arrangeSpecies([row('B'), row('Z'), row('A')], tree);
    expect(arranged.rows.map((r) => r.species)).toEqual(['B', 'Z', 'A']);
    expect(arranged.tree).toBeNull();
  });

  it('draws no tree without one, or when the file names a species twice', () => {
    expect(arrangeSpecies([row('A')], null).tree).toBeNull();
    expect(arrangeSpecies([row('A'), row('A'), row('B')], tree).tree).toBeNull();
  });
});

describe('the bars', () => {
  it("are each species' reactions as a percentage of the most, as the R script's pct_rxns", () => {
    expect(percentOfMostReactions([row('M', 10538), row('H', 16503), row('P', 970)])).toEqual([
      (100 * 10538) / 16503,
      100,
      (100 * 970) / 16503,
    ]);
    expect(percentOfMostReactions([row('X', 0)])).toEqual([0]);
    // Of a most given, for rows that leave out the species with it.
    expect(percentOfMostReactions([row('M', 10538)], 16503)).toEqual([(100 * 10538) / 16503]);
  });

  it('fill their panel at its largest value', () => {
    expect(fractionOf(5, 10)).toBe(0.5);
    expect(fractionOf(10, 10)).toBe(1);
    expect(fractionOf(3, 0)).toBe(0);
  });
});

describe('inferredRange, the sentence on the inferred-events page (#1384)', () => {
  it('names the highest and lowest share of human reactions, human itself left out', () => {
    const rows = [
      row('Mus musculus', 10538),
      row('Homo sapiens', 16503),
      row('Danio rerio', 6244),
      row('Plasmodium falciparum', 970),
      row('Gallus gallus', 7408),
    ];
    expect(inferredRange(rows)).toEqual({
      highest: { species: 'Mus musculus', percent: (100 * 10538) / 16503 },
      lowest: { species: 'Plasmodium falciparum', percent: (100 * 970) / 16503 },
    });
    expect(percentText((100 * 10538) / 16503)).toBe('63.9%');
    expect(percentText((100 * 970) / 16503)).toBe('5.9%');
  });

  it("uses each species' percentage of its eligible reactions when the report and breakdown are there", () => {
    const rows = parseStatsTsv(SPLIT_TSV);
    expect(inferredRange(rows, parseInferenceReport(REPORT))).toEqual({
      highest: { species: 'Mus musculus', percent: (100 * 8939) / 11170 },
      lowest: { species: 'Gallus gallus', percent: (100 * 7201) / 9000 },
    });
    // Leaving out a species the report does not name.
    const mouseOnly = parseInferenceReport(
      'hsap to mmus:\t8939 out of 11170 eligible reactions (80.03%)'
    );
    expect(inferredRange(rows, mouseOnly)).toEqual({
      highest: { species: 'Mus musculus', percent: (100 * 8939) / 11170 },
      lowest: { species: 'Mus musculus', percent: (100 * 8939) / 11170 },
    });
  });

  it('names no figure with the breakdown but no report, as the page shows none', () => {
    expect(inferredRange(parseStatsTsv(SPLIT_TSV), null)).toBeUndefined();
    expect(inferredRange(parseStatsTsv(SPLIT_TSV))).toBeUndefined();
  });

  it('falls back to the percentage of the most reactions without the breakdown', () => {
    const oldRows = parseStatsTsv(TSV);
    expect(inferredRange(oldRows)?.highest.percent).toBeGreaterThan(0);
    expect(inferredRange(oldRows, parseInferenceReport(REPORT))).toEqual(inferredRange(oldRows));
  });

  it('takes the first of two equal, and has none without another species', () => {
    const rows = [row('Homo sapiens', 10), row('A b', 5), row('C d', 5)];
    expect(inferredRange(rows)).toEqual({
      highest: { species: 'A b', percent: 50 },
      lowest: { species: 'A b', percent: 50 },
    });
    expect(inferredRange([row('Homo sapiens', 10)])).toBeUndefined();
  });
});
