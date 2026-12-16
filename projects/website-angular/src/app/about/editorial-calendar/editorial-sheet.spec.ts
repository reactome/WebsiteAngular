import { describe, expect, it } from 'vitest';
import { CURRENT_CSV, PIPELINE_CSV, parseSheetCsv } from './editorial-sheet';

// #1420: the page must show exactly what the sheet holds. Placeholder people
// only.
describe('the editorial calendar sheet', () => {
  it('reads the "Current release" tab for the current release, "Next release" for the next', () => {
    expect(new URL(CURRENT_CSV).searchParams.get('gid')).toBe('6');
    expect(new URL(PIPELINE_CSV).searchParams.get('gid')).toBe('5');
  });

  it("keeps the sheet's own order", () => {
    const csv = 'Pathway,Curator,Author,Reviewer\nZeta pathway,A,B,C\nAlpha pathway,D,E,F\n';
    expect(parseSheetCsv(csv).rows.map((row) => row[0])).toEqual(['Zeta pathway', 'Alpha pathway']);
  });

  it('takes the column titles from the tab itself', () => {
    expect(parseSheetCsv('Project,Curator,Author,Reviewer\nA project,A,B,\n').headers).toEqual([
      'Project',
      'Curator',
      'Author',
      'Reviewer',
    ]);
  });

  it('leaves a blank cell blank, and keeps a cell as written', () => {
    const { rows } = parseSheetCsv('Pathway,Curator,Author,Reviewer\nA,B,,\nC,D,E,TBD\n');
    expect(rows).toEqual([
      ['A', 'B', '', ''],
      ['C', 'D', 'E', 'TBD'],
    ]);
  });

  it('keeps a row with a blank first cell, and drops only rows with nothing in them', () => {
    const { rows } = parseSheetCsv('Pathway,Curator\n,B\n,\nC,D\n');
    expect(rows).toEqual([
      ['', 'B'],
      ['C', 'D'],
    ]);
  });

  it('reads quoted cells with commas, quotes and line breaks', () => {
    const { rows } = parseSheetCsv('Pathway,Curator\r\n"One, two ""three""","line\nbreak"\r\n');
    expect(rows).toEqual([['One, two "three"', 'line\nbreak']]);
  });
});
