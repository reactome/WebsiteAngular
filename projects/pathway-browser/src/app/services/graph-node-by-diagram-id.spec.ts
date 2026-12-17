import { describe, expect, it } from 'vitest';
import type * as Graph from '../model/graph.model';
import { graphNodeByDiagramId } from './graph-node-by-diagram-id';

const node = (dbId: number, schemaClass: string, more: Partial<Graph.Node> = {}): Graph.Node => ({
  dbId,
  stId: `R-HSA-${dbId}`,
  displayName: `${schemaClass} ${dbId}`,
  schemaClass,
  ...more,
});
const map = (nodes: Graph.Node[]) =>
  graphNodeByDiagramId(nodes, new Map(nodes.map((n) => [n.dbId, n])));

describe('graphNodeByDiagramId', () => {
  // As RIPK1-mediated regulated necrosis (R-HSA-5213460) has them: K48polyUb
  // drawn twice, a polymer of the set K48-Ub (#1458).
  const unit = node(912722, 'DefinedSet', { parents: [912740] });
  const polymer = node(912740, 'Polymer', { diagramIds: [2275, 1929], children: [912722] });

  it('maps a polymer drawn twice to the polymer, not its unit (#1458)', () => {
    const byId = map([unit, polymer]);
    expect(byId.get(1929)?.stId).toBe('R-HSA-912740');
    expect(byId.get(2275)?.stId).toBe('R-HSA-912740');
  });

  it('maps a polymer drawn once to the polymer', () => {
    const once = { ...polymer, diagramIds: [1929] };
    expect(map([unit, once]).get(1929)?.stId).toBe('R-HSA-912740');
  });

  it('still maps a one-part complex drawn twice to its part, as before', () => {
    const part = node(100, 'EntityWithAccessionedSequence');
    const homomer = node(200, 'Complex', { diagramIds: [1, 2], children: [100] });
    const byId = map([part, homomer]);
    expect(byId.get(1)?.stId).toBe('R-HSA-100');
    expect(byId.get(2)?.stId).toBe('R-HSA-100');
  });

  it('maps every other node to itself, and leaves out what is not drawn', () => {
    const drawn = node(300, 'Complex', { diagramIds: [3], children: [100, 101] });
    const hidden = node(400, 'SimpleEntity');
    const byId = map([drawn, hidden]);
    expect(byId.get(3)?.stId).toBe('R-HSA-300');
    expect([...byId.keys()]).toEqual([3]);
  });
});
