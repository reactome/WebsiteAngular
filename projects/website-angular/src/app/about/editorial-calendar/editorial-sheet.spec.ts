import { describe, expect, it } from 'vitest';
import { CURRENT_CSV, PIPELINE_CSV, parseEditorialCsv } from './editorial-sheet';

// The published sheet's tabs are "Current release" (gid 6) and "Next release"
// (gid 5). The page read them the other way round, so each section showed the
// other's list (#1420). Placeholder people only.
describe('the editorial calendar sheet', () => {
  it('reads the "Current release" tab for the current release, "Next release" for the next', () => {
    expect(new URL(CURRENT_CSV).searchParams.get('gid')).toBe('6');
    expect(new URL(PIPELINE_CSV).searchParams.get('gid')).toBe('5');
  });

  it("keeps the sheet's own order", () => {
    const csv = 'Pathway,Curator,Author,Reviewer\nZeta pathway,A,B,C\nAlpha pathway,D,E,F\n';
    expect(parseEditorialCsv(csv).map((e) => e.pathway)).toEqual(['Zeta pathway', 'Alpha pathway']);
  });
});
