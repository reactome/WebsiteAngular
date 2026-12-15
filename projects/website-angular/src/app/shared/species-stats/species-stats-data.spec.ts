import { describe, expect, it } from 'vitest';
import { parseNewick } from './newick';
import {
  arrangeSpecies,
  fractionOf,
  inferredRange,
  layoutCladogram,
  parseStatsTsv,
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

  it('takes the first of two equal, and has none without another species', () => {
    const rows = [row('Homo sapiens', 10), row('A b', 5), row('C d', 5)];
    expect(inferredRange(rows)).toEqual({
      highest: { species: 'A b', percent: 50 },
      lowest: { species: 'A b', percent: 50 },
    });
    expect(inferredRange([row('Homo sapiens', 10)])).toBeUndefined();
  });
});
