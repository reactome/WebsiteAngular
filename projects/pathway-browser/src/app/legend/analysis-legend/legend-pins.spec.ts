import { describe, expect, it } from 'vitest';
import { legendPins } from './legend-pins';
import { foundValues } from '../../diagram/node-expression';

// #154: curators could not see, in the diagram, how a complex's or set's
// components were hit. The old browser marked each hit component's value on
// the legend when the entity was hovered; these are those marks.
describe("the legend's pins for an entity", () => {
  it('marks each hit value on the gradient, and their median', () => {
    expect(legendPins([2, 4, 10], [0, 10])).toEqual([
      { value: 2, at: 20, median: false },
      { value: 4, at: 40, median: false },
      { value: 10, at: 100, median: false },
      { value: 4, at: 40, median: true },
    ]);
  });

  it('takes the middle two for an even count', () => {
    expect(legendPins([1, 3], [0, 4]).find((pin) => pin.median)).toEqual({
      value: 2,
      at: 50,
      median: true,
    });
  });

  it('puts a value beyond the domain at its end, and one value needs no median', () => {
    expect(legendPins([-5], [0, 10])).toEqual([{ value: -5, at: 0, median: false }]);
    expect(legendPins([50], [0, 10])).toEqual([{ value: 50, at: 100, median: false }]);
  });

  it('marks nothing for no values, or a domain of one point', () => {
    expect(legendPins([], [0, 10])).toEqual([]);
    expect(legendPins([3], [3, 3])).toEqual([]);
  });

  it("reads an entity's values from its analysis data, hit leaves only", () => {
    expect(foundValues([0.5, 1.5, undefined, undefined])).toEqual([0.5, 1.5]);
    expect(foundValues(undefined)).toEqual([]);
    expect(foundValues([undefined])).toEqual([]);
  });
});
