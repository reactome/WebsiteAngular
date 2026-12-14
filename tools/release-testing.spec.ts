// @vitest-environment node
//
// RELEASE-TESTING.md opens with the one list of what a person checks before
// every release, and its tables mark each such check **human**. The two are
// kept in step here: every **human** row has an item in the list, and every item
// points at a row that is **human**. An item names its row by a link to the
// anchor at the start of the row's first cell:
//
//     1. **[PPTX opens in PowerPoint](#check-pptx)** ...
//     | <a id="check-pptx"></a>PPTX opens in PowerPoint ... | **human** — ... |
//
// The counts in "Where it stands" are read off the rows too: that line had
// drifted twice by hand-editing, and a third time (97 automated where the rows
// said 113) before this check.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const FILE = path.join(import.meta.dirname, '..', 'RELEASE-TESTING.md');
const LIST_HEADING = '## Before every release: checked by a person';
const STATUSES = ['auto', 'human', 'gap', 'missing'] as const;
type Status = (typeof STATUSES)[number];

interface Row {
  item: string;
  status: Status | undefined;
  key: string | undefined;
}

/** The list section: from its heading to the next `## `. */
function listSection(lines: string[]): { start: number; end: number } | undefined {
  const start = lines.indexOf(LIST_HEADING);
  if (start < 0) return undefined;
  const next = lines.findIndex((line, i) => i > start && line.startsWith('## '));
  return { start, end: next < 0 ? lines.length : next };
}

/** Each table row outside the list section, but the header and its rule. */
function rows(lines: string[], skip: { start: number; end: number } | undefined): Row[] {
  const found: Row[] = [];
  lines.forEach((line, i) => {
    if (skip && i >= skip.start && i < skip.end) return;
    if (!line.startsWith('|')) return;
    const cells = line.split('|').map((cell) => cell.trim());
    const item = cells[1] ?? '';
    const status = cells[2] ?? '';
    if (/^-+$/.test(item) || item === 'Item') return;
    found.push({
      item,
      status: STATUSES.find((s) => status.startsWith(`**${s}**`)),
      key: /^<a id="(check-[a-z0-9-]+)"><\/a>/.exec(item)?.[1],
    });
  });
  return found;
}

/** Every numbered item of the list section and the row keys it links. */
function items(lines: string[], section: { start: number; end: number }) {
  const found: { line: string; keys: string[] }[] = [];
  for (const line of lines.slice(section.start, section.end)) {
    if (/^\d+\. /.test(line)) found.push({ line, keys: [] });
    const current = found.at(-1);
    // A continuation line belongs to the item above it; the section's own prose
    // comes before the first item.
    if (current && (line === current.line || /^ {3}/.test(line))) {
      current.keys.push(...[...line.matchAll(/\]\(#(check-[a-z0-9-]+)\)/g)].map((m) => m[1] ?? ''));
    }
  }
  return found;
}

/** What is wrong with a RELEASE-TESTING.md, in words; none when it is right. */
function problems(text: string): string[] {
  const lines = text.split('\n');
  const section = listSection(lines);
  if (!section) return [`no "${LIST_HEADING}" section`];
  const table = rows(lines, section);
  const out: string[] = [];

  const byKey = new Map<string, Row>();
  for (const row of table) {
    if (!row.status) out.push(`a row with no status: ${row.item}`);
    if (!row.key) {
      if (row.status === 'human') out.push(`a human row with no key: ${row.item}`);
      continue;
    }
    if (byKey.has(row.key)) out.push(`two rows keyed ${row.key}`);
    byKey.set(row.key, row);
  }

  const listed = new Set<string>();
  for (const item of items(lines, section)) {
    if (item.keys.length !== 1) {
      out.push(`an item linking ${item.keys.length} rows, not one: ${item.line}`);
      continue;
    }
    const key = item.keys[0] ?? '';
    if (listed.has(key)) out.push(`two items for ${key}`);
    listed.add(key);
    const row = byKey.get(key);
    if (!row) out.push(`an item for a row that does not exist: ${key}`);
    else if (row.status !== 'human') out.push(`an item for a row that is not human: ${key}`);
  }
  for (const row of table) {
    if (row.status === 'human' && row.key && !listed.has(row.key)) {
      out.push(`a human row missing from the list: ${row.key}`);
    }
  }

  const count = (status: Status) => table.filter((row) => row.status === status).length;
  const stands =
    /\*\*Where it stands: (\d+) automated, (\d+) that need a person, (\d+) still to write, (\d+) not built\.\*\*/.exec(
      text.replace(/\s+/g, ' ')
    );
  if (!stands) out.push('no "Where it stands" line');
  else {
    STATUSES.forEach((status, i) => {
      if (Number(stands[i + 1]) !== count(status)) {
        out.push(
          `"Where it stands" says ${stands[i + 1]} ${status}; the rows say ${count(status)}`
        );
      }
    });
  }
  return out;
}

describe('RELEASE-TESTING.md', () => {
  it('lists every human row at the top, and only those, and counts its rows right', () => {
    expect(problems(readFileSync(FILE, 'utf8'))).toEqual([]);
  });
});

describe('the check itself', () => {
  const doc = (list: string, table: string, stands = '1 automated, 1 that need a person') =>
    [
      '# Release testing',
      '',
      LIST_HEADING,
      '',
      list,
      '',
      `**Where it stands: ${stands}, 0 still to write, 0 not built.**`,
      '',
      '## A section',
      '',
      '| Item | Status |',
      '| ---- | ------ |',
      table,
    ].join('\n');
  const human = '| <a id="check-a"></a>A thing | **human** — why |';
  const auto = '| <a id="check-b"></a>B thing | **auto** — `b.spec.ts` |';

  it('passes a list and table that agree', () => {
    expect(problems(doc('1. **[A](#check-a)** — how.', `${human}\n${auto}`))).toEqual([]);
  });

  it('reads a key on an item continuation line', () => {
    expect(problems(doc('1. A thing,\n   **[A](#check-a)**.', `${human}\n${auto}`))).toEqual([]);
  });

  it('refuses a human row the list leaves out', () => {
    expect(problems(doc('Nothing yet.', `${human}\n${auto}`))).toEqual([
      'a human row missing from the list: check-a',
    ]);
  });

  it('refuses a human row with no key', () => {
    expect(
      problems(
        doc(
          '1. **[A](#check-a)**.',
          `${human}\n| Unkeyed | **human** |\n${auto}`,
          '1 automated, 2 that need a person'
        )
      )
    ).toEqual(['a human row with no key: Unkeyed']);
  });

  it('refuses an item for a row that is not human, or not there', () => {
    expect(
      problems(
        doc(
          '1. **[A](#check-a)**.\n2. **[B](#check-b)**.\n3. **[C](#check-c)**.',
          `${human}\n${auto}`
        )
      )
    ).toEqual([
      'an item for a row that is not human: check-b',
      'an item for a row that does not exist: check-c',
    ]);
  });

  it('refuses an item with no key, or two', () => {
    expect(
      problems(
        doc(
          '1. **[A](#check-a)**.\n2. Nothing.\n3. [A](#check-a) [B](#check-b)',
          `${human}\n${auto}`
        )
      )
    ).toEqual([
      'an item linking 0 rows, not one: 2. Nothing.',
      'an item linking 2 rows, not one: 3. [A](#check-a) [B](#check-b)',
    ]);
  });

  it('refuses counts that disagree with the rows', () => {
    expect(
      problems(
        doc('1. **[A](#check-a)**.', `${human}\n${auto}`, '2 automated, 1 that need a person')
      )
    ).toEqual(['"Where it stands" says 2 auto; the rows say 1']);
  });
});
