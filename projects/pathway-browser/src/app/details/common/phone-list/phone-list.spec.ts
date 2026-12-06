import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PathwayBrowserNode } from '../../../../../../contract/locations.ts';
import {
  databaseChips,
  groupByTopLevel,
  inDatabaseChip,
  nextStep,
  showMoreLabel,
  withAll,
} from './phone-list';

/** The e2e recordings (release 98), read by the request each answers. */
const HAR = join(__dirname, '../../../../../../../e2e/har');

type Recorded = Record<string, unknown>;
const isRecorded = (value: unknown): value is Recorded =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The recorded answer to a ContentService request, by its path (its query left out). */
function answer(path: string): unknown {
  for (const name of readdirSync(HAR).filter((n) => n.endsWith('.har'))) {
    const har: unknown = JSON.parse(readFileSync(join(HAR, name), 'utf8'));
    const log = isRecorded(har) ? har['log'] : undefined;
    const entries = isRecorded(log) ? log['entries'] : undefined;
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!isRecorded(entry) || !isRecorded(entry['request']) || !isRecorded(entry['response']))
        continue;
      const { url } = entry['request'];
      const { status, content } = entry['response'];
      const file = isRecorded(content) ? content['_file'] : undefined;
      if (typeof url !== 'string' || status !== 200 || typeof file !== 'string') continue;
      if (new URL(url).pathname === `/ContentService${path}`)
        return JSON.parse(readFileSync(join(HAR, file), 'utf8'));
    }
  }
  throw new Error(`no recording answers ${path}`);
}

function isNode(value: unknown): value is PathwayBrowserNode {
  return (
    isRecorded(value) &&
    typeof value['stId'] === 'string' &&
    typeof value['name'] === 'string' &&
    (value['children'] === undefined ||
      (Array.isArray(value['children']) && value['children'].every(isNode)))
  );
}

function trees(id: string): PathwayBrowserNode[] {
  const recorded = answer(`/data/detail/${id}/locationsInPWB`);
  if (!Array.isArray(recorded) || !recorded.every(isNode)) throw new Error('not trees');
  return recorded;
}

function pathways(id: string): { stId: string; displayName: string }[] {
  const recorded = answer(`/data/pathways/low/entity/${id}`);
  if (!Array.isArray(recorded)) throw new Error('not a list');
  return recorded.map((p) => {
    if (!isRecorded(p) || typeof p['stId'] !== 'string' || typeof p['displayName'] !== 'string')
      throw new Error('not a pathway');
    return { stId: p['stId'], displayName: p['displayName'] };
  });
}

const total = (groups: { pathways: unknown[] }[]) =>
  groups.reduce((sum, group) => sum + group.pathways.length, 0);

const leaf = (stId: string): PathwayBrowserNode => ({ stId, name: stId, url: '', type: 'Pathway' });
const root = (stId: string, ...children: PathwayBrowserNode[]): PathwayBrowserNode => ({
  stId,
  name: `top ${stId}`,
  url: '',
  type: 'TopLevelPathway',
  children,
});

describe('"Other Pathways" grouped by top-level pathway', () => {
  it("TP53's: the groups' counts add up to its 22 pathways, each under a top-level pathway", () => {
    const list = pathways('R-HSA-69488');
    const groups = groupByTopLevel(list, trees('R-HSA-69488'));
    expect(list).toHaveLength(22);
    expect(total(groups)).toBe(list.length);
    expect(groups.every((group) => group.root !== null)).toBe(true);
    // Each pathway once.
    expect(new Set(groups.flatMap((g) => g.pathways.map((p) => p.stId))).size).toBe(list.length);
    expect(groups.map((g) => g.root?.name)).toContain('Cell Cycle');
  });

  it("the complex BAD:BCL-2's add up too", () => {
    const list = pathways('R-HSA-114268');
    expect(total(groupByTopLevel(list, trees('R-HSA-114268')))).toBe(list.length);
  });

  it('a pathway in no tree is in a last group with no root, and still counted', () => {
    const groups = groupByTopLevel(
      [{ stId: 'a' }, { stId: 'x' }, { stId: 'b' }, { stId: 'c' }],
      [root('T1', root('a'), leaf('c')), root('T2', leaf('b'))]
    );
    expect(groups.map((g) => [g.root?.stId ?? null, g.pathways.map((p) => p.stId)])).toEqual([
      ['T1', ['a', 'c']],
      ['T2', ['b']],
      [null, ['x']],
    ]);
  });

  it('a pathway under two top-level pathways is counted once, in the first', () => {
    const groups = groupByTopLevel([{ stId: 's' }], [root('T1', leaf('s')), root('T2', leaf('s'))]);
    expect(groups).toEqual([{ root: { stId: 'T1', name: 'top T1' }, pathways: [{ stId: 's' }] }]);
  });

  it('with no trees (loading, or failed) one group with no root holds them all', () => {
    expect(groupByTopLevel([{ stId: 'a' }, { stId: 'b' }], [])).toEqual([
      { root: null, pathways: [{ stId: 'a' }, { stId: 'b' }] },
    ]);
  });
});

describe('"Show N more"', () => {
  it('shows a step, or what is left', () => {
    expect(nextStep(5, 1328)).toBe(20);
    expect(nextStep(1325, 1328)).toBe(3);
    expect(nextStep(5, 5)).toBe(0);
    expect(nextStep(3, 7, 10)).toBe(4);
  });

  it("says how many it shows, and how many are left when that is more: TP53's other forms", () => {
    expect(showMoreLabel(5, 1328)).toBe('Show 20 more of 1,323');
    expect(showMoreLabel(5, 12)).toBe('Show 7 more');
    expect(showMoreLabel(5, 5)).toBeNull();
    expect(showMoreLabel(5, 3)).toBeNull();
  });
});

describe('filter chips', () => {
  it('none when they would not filter: a list of one kind', () => {
    expect(
      withAll(4, [
        { key: 'in', label: 'In', count: 4 },
        { key: 'out', label: 'Out', count: 0 },
      ])
    ).toEqual([]);
    expect(
      withAll(4, [
        { key: 'in', label: 'In', count: 3 },
        { key: 'out', label: 'Out', count: 1 },
      ])
    ).toHaveLength(3);
  });

  it('by database: one each for those with several identifiers, largest first, and Others; their counts add up', () => {
    const refs = [
      ...Array.from({ length: 3 }, () => ({ databaseName: 'PDB' })),
      ...Array.from({ length: 2 }, () => ({ databaseName: 'RefSeq' })),
      { databaseName: 'HPA' },
      { databaseName: 'PRO' },
    ];
    const chips = databaseChips(refs);
    expect(chips).toEqual([
      { key: 'all', label: 'All', count: 7 },
      { key: 'PDB', label: 'PDB', count: 3 },
      { key: 'RefSeq', label: 'RefSeq', count: 2 },
      { key: 'others', label: 'Others', count: 2 },
    ]);
    for (const chip of chips)
      expect(refs.filter((r) => inDatabaseChip(chip.key, r.databaseName, chips))).toHaveLength(
        chip.count
      );
  });

  it('none for a single database', () => {
    expect(databaseChips([{ databaseName: 'PDB' }, { databaseName: 'PDB' }])).toEqual([]);
  });
});
