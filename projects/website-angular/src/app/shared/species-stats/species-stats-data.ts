import { ladderize, pruneTo, tipNames, type NewickNode } from './newick';

/** One row of the release's `ordered_release_stats.tsv`. */
export interface SpeciesCounts {
  readonly species: string;
  readonly proteins: number;
  readonly isoforms: number;
  readonly complexes: number;
  readonly reactions: number;
  readonly pathways: number;
}

export type Measure = Exclude<keyof SpeciesCounts, 'species'>;

export class StatsFileError extends Error {
  override readonly name = 'StatsFileError';
}

const COLUMNS: Readonly<Record<keyof SpeciesCounts, string>> = {
  species: 'SPECIES',
  proteins: 'PROTEINS',
  isoforms: 'ISOFORMS',
  complexes: 'COMPLEXES',
  reactions: 'REACTIONS',
  pathways: 'PATHWAYS',
};

/**
 * Reads the statistics file: a header naming the columns, then a row per
 * species. Columns are found by name, so their order may change. Throws a
 * `StatsFileError` for a missing column or a count that is not a whole number:
 * a chart drawn from a misread file looks just as right as one that is not.
 */
export function parseStatsTsv(text: string): SpeciesCounts[] {
  const [header, ...lines] = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+$/, ''))
    .filter((line) => line !== '');
  if (header === undefined) throw new StatsFileError('the statistics file is empty');
  const names = header.split('\t').map((name) => name.trim().toUpperCase());
  const index = (key: keyof SpeciesCounts): number => {
    const found = names.indexOf(COLUMNS[key]);
    if (found < 0) throw new StatsFileError(`the statistics file has no ${COLUMNS[key]} column`);
    return found;
  };
  const columns = {
    species: index('species'),
    proteins: index('proteins'),
    isoforms: index('isoforms'),
    complexes: index('complexes'),
    reactions: index('reactions'),
    pathways: index('pathways'),
  };
  return lines.map((line, row) => {
    const cells = line.split('\t').map((cell) => cell.trim());
    const count = (key: Measure): number => {
      const cell = cells[columns[key]] ?? '';
      if (!/^\d+$/.test(cell)) {
        throw new StatsFileError(`row ${row + 2}: ${COLUMNS[key]} is "${cell}", not a count`);
      }
      return Number(cell);
    };
    const species = cells[columns.species] ?? '';
    if (!species) throw new StatsFileError(`row ${row + 2} names no species`);
    return {
      species,
      proteins: count('proteins'),
      isoforms: count('isoforms'),
      complexes: count('complexes'),
      reactions: count('reactions'),
      pathways: count('pathways'),
    };
  });
}

/** A line of the cladogram, in tree units: x from the root (0) to the tips, y the row. */
interface Segment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface Cladogram {
  /** How many steps from the root to the tips, which are all drawn at this x. */
  readonly depth: number;
  readonly segments: readonly Segment[];
}

/**
 * The cladogram's lines, as ggtree draws one with `branch.length = "none"`:
 * every tip at the right, in its row (`rows`, top first); an inner node one
 * step left of its nearest child towards the root -- so the root stands as many
 * steps from the tips as its longest path down -- and halfway between its first
 * and last child's rows. Each node joins its children with an upright line at
 * its own x and a level line to each child.
 */
export function layoutCladogram(tree: NewickNode, rows: readonly string[]): Cladogram {
  const height = (node: NewickNode): number =>
    node.children.length ? 1 + Math.max(...node.children.map(height)) : 0;
  const depth = height(tree);
  const segments: Segment[] = [];
  const place = (node: NewickNode): { x: number; y: number } => {
    const x = depth - height(node);
    if (!node.children.length) {
      const y = rows.indexOf(node.name);
      if (y < 0) throw new Error(`${node.name} has no row`);
      return { x, y };
    }
    const children = node.children.map(place);
    const ys = children.map((child) => child.y);
    const top = Math.min(...ys);
    const bottom = Math.max(...ys);
    segments.push({ x1: x, y1: top, x2: x, y2: bottom });
    for (const child of children) segments.push({ x1: x, y1: child.y, x2: child.x, y2: child.y });
    return { x, y: (top + bottom) / 2 };
  };
  place(tree);
  return { depth, segments };
}

export interface Arranged {
  /** The species, top row first. */
  readonly rows: readonly SpeciesCounts[];
  /** The tree over those rows, or null when it cannot be drawn over them. */
  readonly tree: Cladogram | null;
}

/**
 * The rows in the tree's order, with the tree drawn over them; or, when the
 * tree does not name every species in the file (or there is none), the rows in
 * the file's own order and no tree. Species the tree names but the file does
 * not are pruned away, so the tree has a row for every tip.
 */
export function arrangeSpecies(rows: readonly SpeciesCounts[], tree: NewickNode | null): Arranged {
  const species = new Set(rows.map((row) => row.species));
  const pruned = tree ? pruneTo(tree, species) : null;
  if (!pruned) return { rows, tree: null };
  const ordered = ladderize(pruned);
  const order = tipNames(ordered);
  if (order.length !== species.size || new Set(order).size !== order.length) {
    return { rows, tree: null };
  }
  const byName = new Map(rows.map((row) => [row.species, row]));
  const sorted = order.map((name) => byName.get(name)).filter((row) => row !== undefined);
  if (sorted.length !== rows.length) return { rows, tree: null };
  return { rows: sorted, tree: layoutCladogram(ordered, order) };
}

/**
 * Each species' reactions as a percentage of the most any species has -- in
 * practice human, the species the others' are inferred from. The R script's
 * `pct_rxns = 100 * REACTIONS / max(REACTIONS)`.
 */
export function percentOfMostReactions(rows: readonly SpeciesCounts[]): number[] {
  const most = Math.max(0, ...rows.map((row) => row.reactions));
  return rows.map((row) => (most ? (100 * row.reactions) / most : 0));
}

const percentFormat = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 1,
  minimumFractionDigits: 1,
});

/** A percentage as the table writes it: "63.9%". */
export function percentText(value: number): string {
  return `${percentFormat.format(value)}%`;
}

/** The species the others' reactions are inferred from, left out of their range. */
const REFERENCE_SPECIES = 'Homo sapiens';

/** One end of the inferred species' range: a species and its percentage of human reactions. */
export interface RangeEnd {
  readonly species: string;
  readonly percent: number;
}

/**
 * The species with the highest and the lowest percentage of human reactions
 * inferred (#1384), as the table counts them, human itself left out; the first
 * in the file's order where two are equal. Undefined without another species.
 */
export function inferredRange(
  rows: readonly SpeciesCounts[]
): { highest: RangeEnd; lowest: RangeEnd } | undefined {
  const percents = percentOfMostReactions(rows);
  const others = rows
    .map((row, index) => ({ species: row.species, percent: percents[index] ?? 0 }))
    .filter((end) => end.species !== REFERENCE_SPECIES);
  const [first] = others;
  if (!first) return undefined;
  let highest = first;
  let lowest = first;
  for (const end of others) {
    if (end.percent > highest.percent) highest = end;
    if (end.percent < lowest.percent) lowest = end;
  }
  return { highest, lowest };
}

/** A bar's length as a fraction of its panel: the panel's largest value fills it. */
export function fractionOf(value: number, largest: number): number {
  return largest > 0 ? Math.min(1, Math.max(0, value / largest)) : 0;
}
