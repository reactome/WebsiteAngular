// @vitest-environment node
//
// The homepage's background tile: the committed file is what the generator
// makes, and it repeats without a line across the page.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LAYOUT, TILE, corners, opened, tile } from './voronoi-tile.ts';

const made = tile(readFileSync(LAYOUT, 'utf8'));

/** Every point a path's outline passes through, in order, run by run. */
function runs(svg: string): { level: string; points: { x: number; y: number }[] }[] {
  return [...svg.matchAll(/<path class="(\w)" d="([^"]+)"\/>/g)].flatMap(([, level, d]) =>
    (d ?? '')
      .split('M')
      .filter((run) => run.trim())
      .map((run) => {
        const n = run.replace(/[LQZ]/g, ' ').trim().split(/\s+/).map(Number);
        const points = [];
        for (let i = 0; i + 1 < n.length; i += 2) points.push({ x: n[i] ?? 0, y: n[i + 1] ?? 0 });
        return { level: level ?? '', points };
      })
  );
}

describe("the homepage's background tile", () => {
  it('is what the generator makes from the layout', () => {
    expect(readFileSync(TILE, 'utf8')).toBe(made);
  });

  it('is the layout and its mirror image, one period of the page', () => {
    expect(made).toMatch(/viewBox="0 2 1600 1992"/);
    expect(made).toMatch(/<use href="#l"[^>]*transform="matrix\(1 0 0 -1 0 1996\)"/);
  });

  it('opens a cell where it met the edge, carrying its sides on to it', () => {
    const d =
      'M 2 514.6 Q 2 509.1 6 513 L 91.9 598.2 Q 95.9 602.2 91.6 605.8 L 6.2 678.3 Q 2 681.9 2 676.3 L 2 514.6 Z';
    expect(opened(d, 'a').d).toBe('M 0 507.1 L 91.9 598.2 Q 95.9 602.2 91.6 605.8 L 0 683.6');
  });

  it('leaves a cell clear of the edges as it was', () => {
    const d =
      'M 110 110 Q 105 105 112 105 L 150 105.5 Q 155 105 153 110 L 130 140 Q 128 145 125 140 L 110 110 Z';
    expect(corners(d)).toHaveLength(3);
    expect(opened(d, 'b').d).toBe(d);
  });

  it('draws no line along the edges the page repeats it at', () => {
    // A side along y = 2 or 998 (the top level) or the bottom of a lower level
    // would be a straight line across the page at every repeat.
    const along = (a: { y: number }, b: { y: number }, y: number) =>
      Math.abs(a.y - y) < 0.3 && Math.abs(b.y - y) < 0.3;
    const lines = runs(made).flatMap(({ level, points }) =>
      points.slice(1).flatMap((p, i) => {
        const q = points[i] ?? p;
        const edges = level === 'a' ? [2, 998] : level === 'b' ? [995] : [993.5];
        return edges.some((y) => along(q, p, y)) ? [`${level} ${q.x},${q.y} - ${p.x},${p.y}`] : [];
      })
    );
    expect(lines).toEqual([]);
  });
});
