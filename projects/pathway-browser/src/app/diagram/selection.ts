import type * as Graph from '../model/graph.model';

/**
 * Finding and showing what a selection stands for in a diagram (#1445, #1450).
 *
 * A search result, or an address, can name an entity that has no box of its
 * own: a complex inside a complex or set ("procaspase-8 dimer" inside
 * "DISC:procaspase-8-dimer"), a protein's reference entity, or an entity drawn
 * only inside a sub-pathway's box. These say which boxes stand for it, and how
 * near the view comes to them.
 */

/**
 * The entities inside a complex or set, at any depth: its leaves, the
 * entities with nothing inside them, and the complexes and sets between it and
 * them (`inner`). Only the leaves were kept, so selecting one of those between
 * found no box at all (#1450).
 *
 * `child` finds a child in the diagram's graph by its database id.
 */
export function entitiesInside(
  node: Graph.Node,
  child: (dbId: number) => Graph.Node
): { leaves: Graph.Node[]; inner: Graph.Node[] } {
  const leaves = new Set<Graph.Node>();
  const inner = new Set<Graph.Node>();
  const walk = (parent: Graph.Node) => {
    for (const dbId of parent.children ?? []) {
      const entity = child(dbId);
      if (entity.children?.length) {
        // A set can be inside two complexes of the same box: walked once.
        if (inner.has(entity)) continue;
        inner.add(entity);
        walk(entity);
      } else leaves.add(entity);
    }
  };
  walk(node);
  return { leaves: [...leaves], inner: [...inner] };
}

/** A box in the diagram: its own stable id, and the entities drawn inside it. */
export interface DrawnBox {
  stId: string | undefined;
  inside: readonly Graph.Node[];
}

/**
 * Each entity drawn inside a box, by its stable id and by its reference
 * entity's id ("uniprot:P41226"), and the boxes it is inside, in the diagram's
 * order. A reference entity's boxes are those of every entity with that
 * reference: two compartments' copies of a protein are both its boxes.
 */
export function containersByEntity(boxes: Iterable<DrawnBox>): Map<string, string[]> {
  const containers = new Map<string, Set<string>>();
  const add = (key: string, box: string) => {
    let set = containers.get(key);
    if (!set) containers.set(key, (set = new Set()));
    set.add(box);
  };
  for (const { stId, inside } of boxes) {
    if (stId === undefined) continue;
    for (const entity of inside) {
      add(entity.stId, stId);
      if (entity.standardIdentifier) add(entity.standardIdentifier, stId);
    }
  }
  return new Map([...containers].map(([key, set]) => [key, [...set]]));
}

/**
 * How far in a selection is brought: no nearer than this, unless the reader
 * is already nearer. Fitted alone, one small box filled the view, about five
 * times its drawn size, and nothing around it said where it was; the next
 * result chosen was then looked for from there (#1445).
 */
export const SELECTION_MOST_ZOOM = 1.5;

interface Box {
  x1: number;
  y1: number;
  w: number;
  h: number;
}

/**
 * The zoom and pan that show `box` in a view of `width` by `height`, as
 * cytoscape's fit does -- centred, `padding` inside each edge, within the
 * diagram's zoom limits -- but no nearer than SELECTION_MOST_ZOOM, or than
 * `current` where that is nearer still.
 */
export function selectionView(
  box: Box,
  view: { width: number; height: number },
  padding: number,
  zoom: { current: number; min: number; max: number }
): { zoom: number; pan: { x: number; y: number } } {
  const fit = Math.min((view.width - 2 * padding) / box.w, (view.height - 2 * padding) / box.h);
  const nearest = Math.max(SELECTION_MOST_ZOOM, zoom.current);
  // A box with no width or height fits at any zoom (Infinity, or NaN in a
  // view no bigger than its padding), and a view smaller than its padding at
  // none (negative): each comes to the limits.
  const wanted = Number.isNaN(fit) ? nearest : Math.min(fit, nearest);
  const level = Math.min(Math.max(wanted, zoom.min), zoom.max);
  return {
    zoom: level,
    pan: {
      x: view.width / 2 - level * (box.x1 + box.w / 2),
      y: view.height / 2 - level * (box.y1 + box.h / 2),
    },
  };
}
