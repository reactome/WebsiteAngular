// @vitest-environment node
//
// A ticked task names the pull request that did it (CLAUDE.md, "Keep
// `tasks.md` current"), by its number: "this PR" is true only until the pull
// request merges, and then names nothing. Ten ticks across five specs said it
// (review of 17 Dec 2026) and had to be looked up again from git history. A
// ticked task is its `- [x]` line and the indented lines under it.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SPECS = path.join(import.meta.dirname, '..', 'specs');

/** Each line inside a ticked task that says "this PR", as `<spec> line <n>`. */
function thisPrInTicks(name: string, text: string): string[] {
  const found: string[] = [];
  let ticked = false;
  text.split('\n').forEach((line, i) => {
    if (/^- \[[ xX]\]/.test(line)) ticked = /^- \[[xX]\]/.test(line);
    else if (line.trim() && !/^\s/.test(line)) ticked = false;
    if (ticked && /\bthis PR\b/i.test(line)) found.push(`${name} line ${i + 1}`);
  });
  return found;
}

describe("the specs' ticked tasks", () => {
  it('name the pull request that did each by its number, never "this PR"', () => {
    const found = readdirSync(SPECS).flatMap((spec) => {
      let text: string;
      try {
        text = readFileSync(path.join(SPECS, spec, 'tasks.md'), 'utf8');
      } catch {
        return [];
      }
      return thisPrInTicks(`${spec}/tasks.md`, text);
    });
    expect(found).toEqual([]);
  });

  it('reads a tick and its indented lines, and nothing after them', () => {
    const text = [
      '- [x] T001 Done (this PR).',
      '- [x] T002 Done.',
      '  - **Checked** (this PR).',
      '- [ ] T003 To be done in this PR.',
      'This PR planned the tasks.',
    ].join('\n');
    expect(thisPrInTicks('t', text)).toEqual(['t line 1', 't line 3']);
  });
});
