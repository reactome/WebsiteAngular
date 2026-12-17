import { describe, expect, it } from 'vitest';
import type * as Graph from '../model/graph.model';
import {
  containersByEntity,
  entitiesInside,
  SELECTION_MOST_ZOOM,
  selectionView,
} from './selection';

// Shaped as release 98's graph of R-HSA-140534 (#1450): the set
// "DISC:procaspase-8-dimer" holds three complexes, each holding the complex
// "procaspase-8 dimer", which holds CASP8. Only the set has a box.
const CASP8: Graph.Node = {
  dbId: 57031,
  stId: 'R-HSA-57031',
  displayName: 'CASP8(1-479) [cytosol]',
  schemaClass: 'EntityWithAccessionedSequence',
  standardIdentifier: 'uniprot:Q14790',
};
const DIMER: Graph.Node = {
  dbId: 2671817,
  stId: 'R-HSA-2671817',
  displayName: 'procaspase-8 dimer [cytosol]',
  schemaClass: 'Complex',
  children: [57031],
};
const complex = (dbId: number): Graph.Node => ({
  dbId,
  stId: `R-HSA-${dbId}`,
  displayName: `complex ${dbId}`,
  schemaClass: 'Complex',
  children: [2671817],
});
const SET: Graph.Node = {
  dbId: 2671813,
  stId: 'R-HSA-2671813',
  displayName: 'DISC:procaspase-8-dimer [plasma membrane]',
  schemaClass: 'DefinedSet',
  diagramIds: [206],
  children: [2671812, 2671811, 2671816],
};
const GRAPH = new Map(
  [CASP8, DIMER, SET, complex(2671812), complex(2671811), complex(2671816)].map((node) => [
    node.dbId,
    node,
  ])
);
const child = (dbId: number) => {
  const node = GRAPH.get(dbId);
  if (!node) throw new Error(`no ${dbId}`);
  return node;
};

describe('the entities inside a box', () => {
  it('keeps the complexes and sets between it and its leaves, once each', () => {
    const { leaves, inner } = entitiesInside(SET, child);
    expect(leaves.map((node) => node.stId)).toEqual(['R-HSA-57031']);
    expect(inner.map((node) => node.stId)).toEqual([
      'R-HSA-2671812',
      'R-HSA-2671817',
      'R-HSA-2671811',
      'R-HSA-2671816',
    ]);
  });

  it('has nothing inside an entity without children', () => {
    expect(entitiesInside(CASP8, child)).toEqual({ leaves: [], inner: [] });
  });

  it('reports a child the graph does not have', () => {
    expect(() => entitiesInside({ ...SET, children: [1] }, child)).toThrow('no 1');
  });
});

describe('the boxes an entity is inside', () => {
  it('finds a complex inside a complex inside a set by its own id (#1450)', () => {
    const { leaves, inner } = entitiesInside(SET, child);
    const containers = containersByEntity([
      { stId: 'R-HSA-2671813', inside: [...leaves, ...inner] },
    ]);
    expect(containers.get('R-HSA-2671817')).toEqual(['R-HSA-2671813']);
    expect(containers.get('R-HSA-2671812')).toEqual(['R-HSA-2671813']);
    expect(containers.get('R-HSA-57031')).toEqual(['R-HSA-2671813']);
    expect(containers.get('uniprot:Q14790')).toEqual(['R-HSA-2671813']);
  });

  it('gives a reference entity the boxes of every entity it is the reference of', () => {
    const inNucleus = { ...CASP8, stId: 'R-HSA-1', dbId: 1 };
    const containers = containersByEntity([
      { stId: 'R-HSA-10', inside: [CASP8] },
      { stId: 'R-HSA-20', inside: [inNucleus] },
      { stId: 'R-HSA-30', inside: [CASP8] },
      { stId: undefined, inside: [CASP8] },
    ]);
    expect(containers.get('uniprot:Q14790')).toEqual(['R-HSA-10', 'R-HSA-20', 'R-HSA-30']);
    expect(containers.get('R-HSA-57031')).toEqual(['R-HSA-10', 'R-HSA-30']);
    expect(containers.get('R-HSA-1')).toEqual(['R-HSA-20']);
  });
});

describe('the view a selection is shown in', () => {
  const view = { width: 1117, height: 629 };
  const limits = { min: 0.18, max: 15 };

  it('comes no nearer to one small box than the most a selection is brought (#1445)', () => {
    // A reaction's two boxes, as "ATG10 transfers ATG12 from ATG10 to ATG5"
    // in R-HSA-1632852: fitted, they filled the view at about five times.
    const box = { x1: 1000, y1: 2000, w: 180, h: 60 };
    const { zoom, pan } = selectionView(box, view, 100, { current: 0.29, ...limits });
    expect(zoom).toBe(SELECTION_MOST_ZOOM);
    // Centred on the box.
    expect(pan.x + zoom * (box.x1 + box.w / 2)).toBeCloseTo(view.width / 2);
    expect(pan.y + zoom * (box.y1 + box.h / 2)).toBeCloseTo(view.height / 2);
  });

  it('stays as near as the reader already is', () => {
    const box = { x1: 0, y1: 0, w: 180, h: 60 };
    expect(selectionView(box, view, 100, { current: 3, ...limits }).zoom).toBe(3);
  });

  it('fits a selection too big to be seen whole at that', () => {
    const box = { x1: 0, y1: 0, w: 4000, h: 1000 };
    const { zoom } = selectionView(box, view, 100, { current: 3, ...limits });
    expect(zoom).toBeCloseTo((view.width - 200) / 4000);
  });

  it("keeps to the diagram's limits", () => {
    const huge = { x1: 0, y1: 0, w: 1e6, h: 1e6 };
    expect(selectionView(huge, view, 100, { current: 1, ...limits }).zoom).toBe(limits.min);
    const point = { x1: 5, y1: 5, w: 0, h: 0 };
    expect(selectionView(point, view, 100, { current: 20, ...limits }).zoom).toBe(limits.max);
    expect(
      selectionView(point, { width: 200, height: 200 }, 100, { current: 1, ...limits }).zoom
    ).toBe(SELECTION_MOST_ZOOM);
  });
});
