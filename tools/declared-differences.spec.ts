// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The register's counts (documentation/declared-differences.md): each area's
 * number in the summary is the rows of its section, and the total is their
 * sum. Counted by hand until the periodic review of 2 Jan 2027.
 */
const REGISTER = readFileSync(join(__dirname, '../documentation/declared-differences.md'), 'utf8');

/** Each `## ` section's table rows, less its header row. */
function sectionRows(text: string): Map<string, number> {
  const rows = new Map<string, number>();
  let section: string | undefined;
  for (const line of text.split('\n')) {
    if (line.startsWith('## ')) rows.set((section = line.slice(3).trim()), -1);
    else if (section && line.startsWith('|') && !/^\|\s*:?-/.test(line))
      rows.set(section, (rows.get(section) ?? -1) + 1);
  }
  return rows;
}

describe('the declared differences register', () => {
  it('counts each area’s rows in its summary, and sums them in the total', () => {
    const rows = sectionRows(REGISTER);
    const areas = [...REGISTER.matchAll(/^\| \[(.+?)\]\(#[^)]*\)\s*\|\s*(\d+)\s*\|/gm)];
    expect(areas.length).toBeGreaterThan(10);
    for (const [, area = '', count = ''] of areas)
      expect([area, rows.get(area)]).toEqual([area, Number(count)]);
    const total = /^\|\s*\*\*Total\*\*\s*\|\s*\*\*(\d+)\*\*/m.exec(REGISTER)?.[1];
    expect(Number(total)).toBe(areas.reduce((sum, [, , count = '0']) => sum + Number(count), 0));
  });
});
