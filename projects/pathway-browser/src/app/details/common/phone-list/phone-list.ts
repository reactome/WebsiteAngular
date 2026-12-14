import type { PathwayBrowserNode } from '../../../../../../contract/locations.ts';

/**
 * The details panel's long lists on a phone (spec 034, FR-016, research R8):
 * a few rows first, then "Show N more" in steps, filter chips from fields the
 * rows already carry, and the pathways grouped by their top-level pathway.
 * Pure, so the counts are checked without a page.
 */

/** Rows shown before the first "Show N more". */
export const FIRST_ROWS = 5;
/** Pathways shown in each top-level group before its "Show N more". */
export const FIRST_IN_GROUP = 3;
/** Rows each "Show N more" adds. */
export const STEP = 20;

/** A filter chip: what it filters to, its words and how many rows it leaves. */
export interface Chip<K extends string = string> {
  readonly key: K;
  readonly label: string;
  readonly count: number;
}

/** How many rows the next "Show N more" adds: a step, or what is left if less. */
export function nextStep(shown: number, total: number, step = STEP): number {
  return Math.max(0, Math.min(step, total - shown));
}

/**
 * The words of a "Show N more" button: "Show 3 more" when that is all that is
 * left, "Show 20 more of 1,323" when more are left than a step shows. Null
 * when nothing is left.
 */
export function showMoreLabel(shown: number, total: number, step = STEP): string | null {
  const next = nextStep(shown, total, step);
  if (next === 0) return null;
  const left = total - shown;
  return next === left ? `Show ${next} more` : `Show ${next} more of ${left.toLocaleString('en')}`;
}

/** The chip "All", then each chip with something in it or chosen; none when they would not filter. */
export function withAll<K extends string>(
  total: number,
  chips: readonly Chip<K>[],
  allLabel = 'All'
): Chip<K | 'all'>[] {
  const real = chips.filter((chip) => chip.count > 0);
  if (real.length < 2) return [];
  return [{ key: 'all', label: allLabel, count: total }, ...real];
}

/** A database with this many identifiers or more has a chip of its own; the rest share "Others". */
const OWN_CHIP_AT = 2;
const OTHER_DATABASES = 'others';

/**
 * The chips of a list of cross-references, by the database each points into:
 * one for each database with several identifiers, largest first, and one for
 * all the databases with a single identifier together. TP53's UniProt entry
 * points into 18 databases, 15 of them once: 18 chips would fill a phone's
 * screen before the first identifier.
 */
export function databaseChips(refs: readonly { readonly databaseName: string }[]): Chip[] {
  const counts = new Map<string, number>();
  for (const ref of refs) counts.set(ref.databaseName, (counts.get(ref.databaseName) ?? 0) + 1);
  const own = [...counts]
    .filter(([, count]) => count >= OWN_CHIP_AT)
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([key, count]) => ({ key, label: key, count }));
  const singles = [...counts.values()].filter((count) => count < OWN_CHIP_AT).length;
  const others = singles > 0 ? [{ key: OTHER_DATABASES, label: 'Others', count: singles }] : [];
  return withAll(refs.length, [...own, ...others]);
}

/** Whether a cross-reference is in what a database chip filters to. */
export function inDatabaseChip(
  chip: string,
  databaseName: string,
  chips: readonly Chip[]
): boolean {
  if (chip === 'all') return true;
  if (chip === OTHER_DATABASES) return !chips.some((c) => c.key === databaseName);
  return chip === databaseName;
}

/** A top-level pathway and the pathways under it; `root` is null for those found under none. */
export interface PathwayGroup<T> {
  readonly root: { readonly stId: string; readonly name: string } | null;
  readonly pathways: T[];
}

/**
 * Pathways grouped by their top-level pathway, from the trees the locations
 * tree loads (`/data/detail/{id}/locationsInPWB`): each pathway in the first
 * tree it is found in, the groups in the trees' order, the pathways in their
 * own. A pathway found in no tree (the trees not loaded, or failed) is in a
 * last group with no root, so every pathway is in exactly one group and the
 * groups' counts add up to the list's.
 */
export function groupByTopLevel<T extends { readonly stId: string }>(
  pathways: readonly T[],
  trees: readonly PathwayBrowserNode[]
): PathwayGroup<T>[] {
  const rootOf = new Map<string, PathwayBrowserNode>();
  const visit = (node: PathwayBrowserNode, root: PathwayBrowserNode) => {
    if (!rootOf.has(node.stId)) rootOf.set(node.stId, root);
    for (const child of node.children ?? []) visit(child, root);
  };
  for (const tree of trees) visit(tree, tree);

  const byRoot = new Map<string, T[]>();
  const unplaced: T[] = [];
  for (const pathway of pathways) {
    const root = rootOf.get(pathway.stId);
    if (!root) unplaced.push(pathway);
    else byRoot.set(root.stId, [...(byRoot.get(root.stId) ?? []), pathway]);
  }
  const groups: PathwayGroup<T>[] = [];
  for (const tree of trees) {
    const members = byRoot.get(tree.stId);
    if (members && !groups.some((g) => g.root?.stId === tree.stId))
      groups.push({ root: { stId: tree.stId, name: tree.name }, pathways: members });
  }
  if (unplaced.length) groups.push({ root: null, pathways: unplaced });
  return groups;
}
