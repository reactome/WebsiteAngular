import { describe, expect, it } from 'vitest';
import { smallestHolding } from './beneath';

type Item = { id: string; x1: number; y1: number; x2: number; y2: number };
const item = (id: string, x1: number, y1: number, x2: number, y2: number): Item => ({
  id,
  x1,
  y1,
  x2,
  y2,
});
const at = (items: Item[], x: number, y: number) =>
  smallestHolding(items, (box) => box, { x, y })?.id;

// A sub-pathway's box, a molecule inside it, and a reaction's small node
// beside the molecule; a second molecule elsewhere.
const PATHWAY = item('pathway', 0, 0, 400, 300);
const MOLECULE = item('molecule', 50, 50, 150, 90);
const REACTION = item('reaction', 160, 65, 172, 77);
const ELSEWHERE = item('elsewhere', 500, 500, 600, 540);
const ALL = [PATHWAY, MOLECULE, REACTION, ELSEWHERE];

describe('smallestHolding: what of the diagram beneath is at a point (#1456)', () => {
  it('finds the molecule, not the box around it, in either order', () => {
    expect(at(ALL, 100, 70)).toBe('molecule');
    expect(at([...ALL].reverse(), 100, 70)).toBe('molecule');
  });

  it('finds a reaction by its small node', () => {
    expect(at(ALL, 166, 71)).toBe('reaction');
  });

  it('finds the box itself where nothing smaller is', () => {
    expect(at(ALL, 300, 250)).toBe('pathway');
  });

  it('counts a point on the edge as inside', () => {
    expect(at(ALL, 50, 50)).toBe('molecule');
    expect(at(ALL, 600, 540)).toBe('elsewhere');
  });

  it('finds nothing where no box is', () => {
    expect(at(ALL, 450, 450)).toBeUndefined();
    expect(at([], 100, 70)).toBeUndefined();
  });

  it('gives a tie to the first', () => {
    const twin = item('twin', 50, 50, 150, 90);
    expect(at([MOLECULE, twin], 100, 70)).toBe('molecule');
    expect(at([twin, MOLECULE], 100, 70)).toBe('twin');
  });
});
