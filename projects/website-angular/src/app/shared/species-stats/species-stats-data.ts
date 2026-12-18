import { ladderize, pruneTo, rotateFirst, tipNames, type NewickNode } from './newick';

/** One row of the release's `ordered_release_stats.tsv`. */
export interface SpeciesCounts {
  readonly species: string;
  readonly proteins: number;
  readonly isoforms: number;
  readonly complexes: number;
  readonly reactions: number;
  readonly pathways: number;
  /**
   * The species' reactions by where they came from, when the file has the
   * INFERRED_REACTIONS and CURATED_REACTIONS columns (the statistics generator
   * adds them after release 99); absent from every row when it has not.
   */
  readonly breakdown?: ReactionBreakdown;
}

/**
 * Inferred: predicted from a human reaction in this release. Curated: the
 * species' own, neither inferred, nor combining species, nor (for a species
 * other than human) curated as the source of another's inference. The two
 * may add up to fewer than the species' reactions.
 */
interface ReactionBreakdown {
  readonly inferred: number;
  readonly curated: number;
}

export type Measure = 'proteins' | 'isoforms' | 'complexes' | 'reactions' | 'pathways';

export class StatsFileError extends Error {
  override readonly name = 'StatsFileError';
}

type Column = 'species' | Measure | 'inferred' | 'curated';

const COLUMNS: Readonly<Record<Column, string>> = {
  species: 'SPECIES',
  proteins: 'PROTEINS',
  isoforms: 'ISOFORMS',
  complexes: 'COMPLEXES',
  reactions: 'REACTIONS',
  pathways: 'PATHWAYS',
  inferred: 'INFERRED_REACTIONS',
  curated: 'CURATED_REACTIONS',
};

/**
 * Reads the statistics file: a header naming the columns, then a row per
 * species. Columns are found by name, so their order may change. Throws a
 * `StatsFileError` for a missing column or a count that is not a whole number:
 * a chart drawn from a misread file looks just as right as one that is not.
 * INFERRED_REACTIONS and CURATED_REACTIONS are optional, read only as a pair:
 * with one of them alone, the rows have no breakdown.
 */
export function parseStatsTsv(text: string): SpeciesCounts[] {
  const [header, ...lines] = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+$/, ''))
    .filter((line) => line !== '');
  if (header === undefined) throw new StatsFileError('the statistics file is empty');
  const names = header.split('\t').map((name) => name.trim().toUpperCase());
  const index = (key: Column): number => {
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
  const split =
    names.includes(COLUMNS.inferred) && names.includes(COLUMNS.curated)
      ? { inferred: index('inferred'), curated: index('curated') }
      : null;
  return lines.map((line, row): SpeciesCounts => {
    const cells = line.split('\t').map((cell) => cell.trim());
    const count = (key: Column, at: number): number => {
      const cell = cells[at] ?? '';
      if (!/^\d+$/.test(cell)) {
        throw new StatsFileError(`row ${row + 2}: ${COLUMNS[key]} is "${cell}", not a count`);
      }
      return Number(cell);
    };
    const species = cells[columns.species] ?? '';
    if (!species) throw new StatsFileError(`row ${row + 2} names no species`);
    const counts = {
      species,
      proteins: count('proteins', columns.proteins),
      isoforms: count('isoforms', columns.isoforms),
      complexes: count('complexes', columns.complexes),
      reactions: count('reactions', columns.reactions),
      pathways: count('pathways', columns.pathways),
    };
    return split
      ? {
          ...counts,
          breakdown: {
            inferred: count('inferred', split.inferred),
            curated: count('curated', split.curated),
          },
        }
      : counts;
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
  /** The species set apart from the rows and the tree, or null: none was, or the file has none. */
  readonly apart: SpeciesCounts | null;
}

/** The species the others' reactions are inferred from: the reference. */
export const REFERENCE_SPECIES = 'Homo sapiens';

/**
 * The rows in the tree's order, with the tree drawn over them; or, when the
 * tree does not name every species in the file (or there is none), the rows in
 * the file's own order and no tree. Species the tree names but the file does
 * not are pruned away, so the tree has a row for every tip. The tree is
 * ladderized, then rotated so human comes first: the reference on top.
 *
 * With `apart` (the inferred-events chart, which states human's figures above
 * it), that species is taken out of the rows, and its tip out of the tree, as
 * if the file did not name it; its row is returned on its own.
 */
export function arrangeSpecies(
  all: readonly SpeciesCounts[],
  tree: NewickNode | null,
  apart?: string
): Arranged {
  const set = all.find((row) => row.species === apart) ?? null;
  const rows = set ? all.filter((row) => row !== set) : all;
  const species = new Set(rows.map((row) => row.species));
  const pruned = tree ? pruneTo(tree, species) : null;
  if (!pruned) return { rows, tree: null, apart: set };
  const ordered = rotateFirst(ladderize(pruned), REFERENCE_SPECIES);
  const order = tipNames(ordered);
  if (order.length !== species.size || new Set(order).size !== order.length) {
    return { rows, tree: null, apart: set };
  }
  const byName = new Map(rows.map((row) => [row.species, row]));
  const sorted = order.map((name) => byName.get(name)).filter((row) => row !== undefined);
  if (sorted.length !== rows.length) return { rows, tree: null, apart: set };
  return { rows: sorted, tree: layoutCladogram(ordered, order), apart: set };
}

/**
 * Each species' reactions as a percentage of the most any species has (human,
 * the species the others' are inferred from, on the statistics page). The R script's
 * `pct_rxns = 100 * REACTIONS / max(REACTIONS)`. `most` is given when the
 * rows leave out the species that has it.
 */
export function percentOfMostReactions(
  rows: readonly SpeciesCounts[],
  most = Math.max(0, ...rows.map((row) => row.reactions))
): number[] {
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

/** One end of the inferred species' range: a species and its percentage of human reactions. */
export interface RangeEnd {
  readonly species: string;
  readonly percent: number;
}

/**
 * The species with the highest and the lowest percentage of human reactions
 * inferred (#1384), as the table counts them, human itself left out; the first
 * in the file's order where two are equal. With the release's inference report
 * and the rows' breakdown, the percentage is of each species' eligible
 * reactions (`percentOfEligible`), and a species the report does not name is
 * left out; otherwise it is of the most reactions. Undefined without another
 * species.
 */
export function inferredRange(
  rows: readonly SpeciesCounts[],
  report: InferenceReport | null = null
): { highest: RangeEnd; lowest: RangeEnd } | undefined {
  // With the inferred/curated counts but no report, the page shows no
  // percentage, so the sentence names none either: its own words stay.
  if (hasBreakdown(rows) && !report) return undefined;
  const percents = eligibleShown(rows, report)
    ? rows.map((row) => percentOfEligible(row, report))
    : percentOfMostReactions(rows);
  const others = rows
    .map((row, index) => ({ species: row.species, percent: percents[index] }))
    .filter((end): end is RangeEnd => end.percent !== undefined)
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

/**
 * Each species' eligible human reactions, from the release's
 * `report_ortho_inference.txt` (the orthoinference step's): how many of
 * human's reactions could be inferred for it.
 */
export type InferenceReport = ReadonlyMap<string, number>;

/** The report's four-letter species codes, as the orthoinference step writes them. */
const SPECIES_CODES: Readonly<Record<string, string>> = {
  ddis: 'Dictyostelium discoideum',
  pfal: 'Plasmodium falciparum',
  spom: 'Schizosaccharomyces pombe',
  scer: 'Saccharomyces cerevisiae',
  cele: 'Caenorhabditis elegans',
  sscr: 'Sus scrofa',
  btau: 'Bos taurus',
  cfam: 'Canis familiaris',
  mmus: 'Mus musculus',
  rnor: 'Rattus norvegicus',
  ggal: 'Gallus gallus',
  xtro: 'Xenopus tropicalis',
  drer: 'Danio rerio',
  dmel: 'Drosophila melanogaster',
};

/** `hsap to mmus:\t8939 out of 11170 eligible reactions (80.03%)` */
const REPORT_LINE =
  /^hsap to ([a-z]{4}):\s+(\d+) out of (\d+) eligible reactions \((\d+(?:\.\d+)?)%\)$/;

/**
 * Reads the inference report: a line a species, "hsap to mmus: 8939 out of
 * 11170 eligible reactions (80.03%)", after a "#Inferred reactions report"
 * heading. Strict: a line that does not read so exactly, names a species code
 * not known here, claims more inferred than eligible, or none eligible, is
 * passed over, and a species named twice is dropped -- nothing is guessed.
 * Null when no line can be read.
 */
export function parseInferenceReport(text: string): InferenceReport | null {
  const eligible = new Map<string, number>();
  const twice = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const match = REPORT_LINE.exec(line.trim());
    const species = match?.[1] === undefined ? undefined : SPECIES_CODES[match[1]];
    if (!match || species === undefined) continue;
    const inferred = Number(match[2]);
    const count = Number(match[3]);
    if (count === 0 || inferred > count) continue;
    if (eligible.has(species)) twice.add(species);
    eligible.set(species, count);
  }
  for (const species of twice) eligible.delete(species);
  return eligible.size ? eligible : null;
}

/**
 * Inferred reactions as a percentage of the species' eligible human reactions;
 * undefined for human, without a breakdown, or for a species the report does
 * not name.
 */
export function percentOfEligible(
  row: SpeciesCounts,
  report: InferenceReport | null
): number | undefined {
  // The report names only the species inferred to, never human.
  const eligible = report?.get(row.species);
  // A statistics file and a report from different points of the release
  // could claim more inferred than eligible: no percentage rather than 101%.
  return row.breakdown && eligible && row.breakdown.inferred <= eligible
    ? (100 * row.breakdown.inferred) / eligible
    : undefined;
}

/**
 * The fewest and the most eligible human reactions across the report's
 * species: one number in release 99's report, where every line gives the
 * same, but each line's own is read, should they ever differ. Undefined
 * without a report.
 */
export function eligibleRange(
  report: InferenceReport | null
): { fewest: number; most: number } | undefined {
  if (!report?.size) return undefined;
  const counts = [...report.values()];
  return { fewest: Math.min(...counts), most: Math.max(...counts) };
}

/** Whether the rows carry the inferred/curated breakdown (the newer statistics file). */
export function hasBreakdown(rows: readonly SpeciesCounts[]): boolean {
  return rows.length > 0 && rows.every((row) => row.breakdown !== undefined);
}

/** Whether the percentages of eligible reactions can be shown: the breakdown, and a report. */
function eligibleShown(rows: readonly SpeciesCounts[], report: InferenceReport | null): boolean {
  return report !== null && hasBreakdown(rows);
}
