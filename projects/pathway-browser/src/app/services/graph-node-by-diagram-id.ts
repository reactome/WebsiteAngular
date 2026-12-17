import { SchemaClasses } from '../constants/constants';
import type * as Graph from '../model/graph.model';

/**
 * Each diagram node's id, to the graph node it stands for. A node not drawn in
 * the diagram has no diagramIds, and so no entry.
 *
 * A node with one child, drawn other than once, stands for that child: a
 * homomer complex is treated as its constituent, for interactors (a rule kept
 * from the original browser). Not a polymer: its box is the polymer, named and
 * drawn as one, and selecting it opened its unit instead wherever it was drawn
 * twice (#1458: K48polyUb opened K48-Ub). A polymer's unit identifier, for
 * interactors, is read from the unit already.
 */
export function graphNodeByDiagramId(
  nodes: readonly Graph.Node[],
  byDbId: ReadonlyMap<number, Graph.Node>
): Map<number, Graph.Node> {
  return new Map(
    nodes.flatMap((node): [number, Graph.Node][] => {
      const ids = node.diagramIds ?? [];
      const [onlyChild] = node.children ?? [];
      if (
        node.children?.length === 1 &&
        onlyChild !== undefined &&
        ids.length !== 1 &&
        node.schemaClass !== SchemaClasses.POLYMER
      ) {
        const child = byDbId.get(onlyChild);
        return child ? ids.map((id) => [id, child]) : [];
      }
      return ids.map((id) => [id, node]);
    })
  );
}
