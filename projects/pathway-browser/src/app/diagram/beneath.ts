import type { BoundingBox12, Position } from 'cytoscape';

/**
 * Of the items, the one whose box is the smallest that holds the point; none
 * when no box holds it. Ties go to the first.
 *
 * A disease pathway is drawn as two diagrams, one over the other: the whole
 * pathway beneath, its normal parts faded, and the disease's own parts in a
 * layer over it. The layer takes every click, so one on a faded molecule
 * landed on the layer's background and selected nothing (#1456). This says
 * which element of the diagram beneath is at that point. The smallest, because
 * boxes nest: a molecule sits inside its compartment, and inside a sub-pathway's
 * box.
 */
export function smallestHolding<T>(
  items: readonly T[],
  box: (item: T) => BoundingBox12,
  point: Position
): T | undefined {
  let found: T | undefined;
  let foundArea = Infinity;
  for (const item of items) {
    const { x1, y1, x2, y2 } = box(item);
    if (point.x < x1 || point.x > x2 || point.y < y1 || point.y > y2) continue;
    const area = (x2 - x1) * (y2 - y1);
    if (area < foundArea) {
      found = item;
      foundArea = area;
    }
  }
  return found;
}
