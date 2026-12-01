/**
 * The homepage's background: the human pathways' Voronoi layout, made into a
 * tile that repeats down a page of any height without a seam.
 *
 * voronoi-hsa.svg, beside this file, is the species overview's layout of the
 * human pathways, a 1600 x 1000 rectangle, three levels of cells drawn as
 * rounded outlines. A
 * page is much taller than that rectangle: stretched to cover it, the cells
 * grow several times over; repeated as it is, every repeat ends in a straight
 * line across the page, where each cell is closed off by the rectangle's edge.
 *
 * So the tile is the layout and its mirror image below it, and the cells that
 * meet the rectangle's edge are left open there: an outline that ran along the
 * edge is dropped, and the outlines that met it are carried on to the edge
 * itself, where their mirror images meet them. A cell cut by the edge becomes
 * one cell with its mirror image, as cells are everywhere else, and the tile
 * repeats with no line across. The left and right edges are left open too, so
 * the cells run off the sides of the page. The species overview's logo, in its
 * lower right corner, is left out: upside down in the mirror image it is a
 * mistake, and repeated it is noise.
 *
 * Run as a script, it writes the tile into the site's assets, which ship the
 * tile alone; voronoi-tile.spec.ts checks the committed tile is what this
 * makes.
 *
 *   node tools/home-background/voronoi-tile.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ASSETS = path.join(ROOT, 'projects/website-angular/src/assets/home');
export const LAYOUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'voronoi-hsa.svg');
export const TILE = path.join(ASSETS, 'voronoi-hsa-tile.svg');

/** The layout's rectangle, and its cells' edges inside it, by level. */
const WIDTH = 1600;
const TOP = 2;
const BOTTOM = 998;
/** How far each level's cells keep from the rectangle's sides and bottom. */
const INSET: Record<string, number> = { a: 2, b: 5, c: 6.5 };
/** A corner within this of a line lies on it: the coordinates are rounded to 0.1. */
const NEAR = 0.3;

type Point = { x: number; y: number };
/** One corner of a cell: where its rounding starts, the corner itself, where it ends. */
type Corner = { from: Point; at: Point; to: Point };
/** A line a cell meets: horizontal (y = value) or vertical (x = value). */
type Edge = { axis: 'x' | 'y'; value: number };

const point = (x: number, y: number): Point => ({ x, y });
const fmt = (n: number) => String(Math.round(n * 10) / 10);
const xy = (p: Point) => `${fmt(p.x)} ${fmt(p.y)}`;

/**
 * A cell's corners, from its outline: `M from Q at to (L from Q at to)* L
 * from Z`. Null for an outline of another form (the logo's, all curves).
 */
export function corners(d: string): Corner[] | null {
  if (!/^M [\d. -]+ Q [\d. -]+( L [\d. -]+ Q [\d. -]+)* L [\d. -]+ Z$/.test(d)) return null;
  const n = d
    .replace(/[MQLZ]/g, ' ')
    .trim()
    .split(/\s+/)
    .map(Number);
  const out: Corner[] = [];
  // Six numbers to a corner (from, at, to), and the closing `L from`.
  for (let i = 0; i + 6 <= n.length - 2; i += 6) {
    const v = n.slice(i, i + 6) as [number, number, number, number, number, number];
    out.push({ from: point(v[0], v[1]), at: point(v[2], v[3]), to: point(v[4], v[5]) });
  }
  return out;
}

/** An x range on the top edge where a cell was left open. */
type Opening = [number, number];
/** How far below the top a cell's first children start: its label's height, at most. */
const LABEL = 70;

/**
 * The rectangle's edges a cell of this level can meet. The top level meets the
 * top itself. Below it a cell starts under its parent's label, so a side
 * along the top of a cell whose parent is open there is the top too: the
 * parent and its mirror image are one cell, and so are its children.
 */
function edgesOf(level: string, cs: Corner[], parents: Opening[]): Edge[] {
  const inset = INSET[level] ?? 0;
  const edges: Edge[] = [
    { axis: 'x', value: inset },
    { axis: 'x', value: WIDTH - inset },
    { axis: 'y', value: BOTTOM + TOP - inset },
  ];
  if (level === 'a') edges.push({ axis: 'y', value: TOP });
  else {
    cs.forEach((c, i) => {
      const next = cs[(i + 1) % cs.length] as Corner;
      const [left, right] = [Math.min(c.at.x, next.at.x), Math.max(c.at.x, next.at.x)];
      const under = parents.some(([l, r]) => l <= left && right <= r);
      if (Math.abs(c.at.y - next.at.y) < NEAR && c.at.y < LABEL && under)
        edges.push({ axis: 'y', value: c.at.y });
    });
  }
  return edges;
}

const on = (p: Point, e: Edge) => Math.abs(p[e.axis] - e.value) < NEAR;

/** Where the line through a and b meets the rectangle's edge that `e` is a cell's copy of. */
function carried(a: Point, b: Point, e: Edge): Point {
  const target =
    e.axis === 'y' ? (e.value < LABEL ? TOP : BOTTOM) : e.value < WIDTH / 2 ? 0 : WIDTH;
  const other = e.axis === 'x' ? 'y' : 'x';
  const span = b[e.axis] - a[e.axis];
  const along =
    span === 0 ? b[other] : a[other] + ((target - a[e.axis]) / span) * (b[other] - a[other]);
  return e.axis === 'x' ? point(target, along) : point(along, target);
}

/**
 * A cell's outline, left open where it ran along the rectangle's edge, its
 * other outlines carried on to the edge. The outline unchanged when the cell
 * keeps clear of the edges.
 */
export function opened(
  d: string,
  level: string,
  parents: Opening[] = []
): { d: string; openings: Opening[] } {
  const cs = corners(d);
  if (!cs) return { d, openings: [] };
  const edges = edgesOf(level, cs, parents);
  const n = cs.length;
  const at = (i: number) => cs[((i % n) + n) % n] as Corner;
  /** The edge a side (corner i to corner i + 1) runs along, if any. */
  const along = (i: number) => edges.find((e) => on(at(i).at, e) && on(at(i + 1).at, e));
  const dropped = cs.map((_, i) => along(i) !== undefined);
  if (!dropped.some(Boolean)) return { d, openings: [] };
  const openings = cs.flatMap((c, i): Opening[] => {
    const e = along(i);
    if (e?.axis !== 'y' || e.value >= LABEL) return [];
    const next = at(i + 1).at.x;
    return [[Math.min(c.at.x, next), Math.max(c.at.x, next)]];
  });

  /** A corner on an edge: where the side through it meets the rectangle's edge, unrounded. */
  const touching = (i: number) => edges.find((e) => on(at(i).at, e));
  const end = (i: number, from: number) => {
    const e = touching(i);
    return e ? carried(at(from).at, at(i).at, e) : at(i).from;
  };
  const start = (i: number, to: number) => {
    const e = touching(i);
    return e ? carried(at(to).at, at(i).at, e) : at(i).to;
  };

  // From the side after each dropped one, round to the next dropped one.
  const pieces: string[] = [];
  for (let i = 0; i < n; i++) {
    if (!dropped[i] || dropped[(i + 1) % n]) continue;
    let s = i + 1;
    let piece = `M ${xy(start(s, s + 1))}`;
    for (;;) {
      piece += ` L ${xy(end(s + 1, s))}`;
      if (dropped[(s + 1) % n]) break;
      if (!touching(s + 1)) piece += ` Q ${xy(at(s + 1).at)} ${xy(at(s + 1).to)}`;
      s++;
    }
    pieces.push(piece);
  }
  return { d: pieces.join(' '), openings };
}

/** The tile: the layout opened at its edges, and its mirror image below it. */
export function tile(layout: string): string {
  const head = /^<svg[^>]*>(<style>[^<]*<\/style>)/.exec(layout);
  if (!head?.[1]) throw new Error('voronoi-hsa.svg: no <svg> with a <style> first');
  // Open outlines: a round end, so two that meet at the edge join without a notch.
  const style = head[1].replace(
    'stroke-linejoin:round',
    'stroke-linejoin:round;stroke-linecap:round'
  );
  const all = [...layout.matchAll(/<path class="(\w)" d="([^"]+)"\/>/g)].flatMap(([, level, d]) =>
    level && d && corners(d) ? [{ level, d }] : []
  );
  // Level by level, each open where its parent level is open at the top.
  const drawn = new Map<{ level: string; d: string }, string>();
  let parents: Opening[] = [];
  for (const level of ['a', 'b', 'c']) {
    const openings: Opening[] = [];
    for (const cell of all.filter((c) => c.level === level)) {
      const out = opened(cell.d, level, parents);
      drawn.set(cell, out.d);
      openings.push(...out.openings);
    }
    parents = openings;
  }
  const cells = all.map((c) => `<path class="${c.level}" d="${drawn.get(c) ?? c.d}"/>`);
  // The mirror line is the layout's bottom edge, so the period is the layout's
  // height inside its edges, and the top edge falls on the next tile's.
  const period = BOTTOM - TOP;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"` +
    ` width="${WIDTH}" height="${period * 2}" viewBox="0 ${TOP} ${WIDTH} ${period * 2}">` +
    style +
    `<g id="l">${cells.join('')}</g>` +
    `<use href="#l" xlink:href="#l" transform="matrix(1 0 0 -1 0 ${BOTTOM * 2})"/>` +
    `</svg>\n`
  );
}

if (import.meta.main) writeFileSync(TILE, tile(readFileSync(LAYOUT, 'utf8')));
