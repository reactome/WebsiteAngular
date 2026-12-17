import { describe, expect, it } from 'vitest';
import type * as Graph from '../model/graph.model';
import { graphNodeByDiagramId, unitAccession } from './graph-node-by-diagram-id';

const node = (dbId: number, schemaClass: string, more: Partial<Graph.Node> = {}): Graph.Node => ({
  dbId,
  stId: `R-HSA-${dbId}`,
  displayName: `${schemaClass} ${dbId}`,
  schemaClass,
  ...more,
});
const byDbId = (nodes: Graph.Node[]) => new Map(nodes.map((n) => [n.dbId, n]));

// As RIPK1-mediated regulated necrosis (R-HSA-5213460) has them: K48polyUb drawn
// twice, a polymer of the set K48-Ub (#1458).
const unitSet = node(912722, 'DefinedSet', { parents: [912740] });
const polymer = node(912740, 'Polymer', { diagramIds: [2275, 1929], children: [912722] });
// As R-HSA-2142845 has them: GUSB tetramer drawn twice, made of GUSB alone.
const gusb = node(1678846, 'EntityWithAccessionedSequence', { identifier: 'P08236' });
const tetramer = node(1678867, 'Complex', { diagramIds: [11, 12], children: [1678846] });

describe('graphNodeByDiagramId', () => {
  it('maps a polymer drawn twice to the polymer, not its unit (#1458)', () => {
    const map = graphNodeByDiagramId([unitSet, polymer]);
    expect(map.get(1929)?.stId).toBe('R-HSA-912740');
    expect(map.get(2275)?.stId).toBe('R-HSA-912740');
  });

  it('maps a one-part complex drawn twice to the complex, not its part', () => {
    const map = graphNodeByDiagramId([gusb, tetramer]);
    expect(map.get(11)?.stId).toBe('R-HSA-1678867');
    expect(map.get(12)?.stId).toBe('R-HSA-1678867');
  });

  it('maps a one-part node drawn once to itself', () => {
    const once = { ...tetramer, diagramIds: [11] };
    expect(graphNodeByDiagramId([gusb, once]).get(11)?.stId).toBe('R-HSA-1678867');
  });

  it('leaves out what is not drawn', () => {
    expect([...graphNodeByDiagramId([gusb, tetramer]).keys()]).toEqual([11, 12]);
  });
});

describe('unitAccession: the one molecule, for interactors', () => {
  const protein = node(5, 'EntityWithAccessionedSequence', { identifier: 'Q00000' });
  const polymerOfProtein = node(6, 'Polymer', { children: [5] });

  it("is a homomer complex's protein", () => {
    expect(unitAccession(tetramer, byDbId([gusb]))).toBe('P08236');
  });

  it("is a polymer's unit, and none where the unit has no accession", () => {
    expect(unitAccession(polymerOfProtein, byDbId([protein]))).toBe('Q00000');
    expect(unitAccession(polymer, byDbId([unitSet]))).toBeUndefined();
  });

  it('is none for a complex of two parts, of a non-protein, or anything else', () => {
    const two = node(7, 'Complex', { children: [5, 1678846] });
    const ofSet = node(8, 'Complex', { children: [912722] });
    expect(unitAccession(two, byDbId([protein, gusb]))).toBeUndefined();
    expect(unitAccession(ofSet, byDbId([unitSet]))).toBeUndefined();
    expect(unitAccession(gusb, byDbId([]))).toBeUndefined();
    expect(unitAccession(undefined, byDbId([]))).toBeUndefined();
  });
});
