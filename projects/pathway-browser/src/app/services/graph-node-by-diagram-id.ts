import { SchemaClasses } from '../constants/constants';
import type * as Graph from '../model/graph.model';

/**
 * Each diagram node's id, to the graph node it stands for: always its own. A
 * node not drawn in the diagram has no diagramIds, and so no entry.
 *
 * A node with one child, drawn other than once, used to stand for that child,
 * a rule kept from the original browser so that a homomer complex showed its
 * protein's interactors. Its box then opened the child instead: a polymer drawn
 * twice opened its unit (#1458: K48polyUb opened K48-Ub), and a homomer drawn
 * twice its monomer (GUSB tetramer opened GUSB), while either drawn once opened
 * itself. The interactors now come from {@link unitAccession}.
 */
export function graphNodeByDiagramId(nodes: readonly Graph.Node[]): Map<number, Graph.Node> {
  return new Map(nodes.flatMap((node) => (node.diagramIds ?? []).map((id) => [id, node] as const)));
}

/**
 * The accession of the one molecule a polymer or a homomer complex is made of,
 * for its interactors: a polymer's unit, or a complex's only part when that is
 * a protein. None for anything else.
 */
export function unitAccession(
  node: Graph.Node | undefined,
  byDbId: ReadonlyMap<number, Graph.Node>
): string | undefined {
  const [only, ...more] = node?.children ?? [];
  if (!node || only === undefined || more.length) return undefined;
  const unit = byDbId.get(only);
  if (node.schemaClass === SchemaClasses.POLYMER) return unit?.identifier;
  if (node.schemaClass === 'Complex' && unit?.schemaClass === 'EntityWithAccessionedSequence')
    return unit.identifier;
  return undefined;
}
