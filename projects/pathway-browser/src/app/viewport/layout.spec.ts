import { describe, expect, it } from 'vitest';
import {
  ALL_PANELS,
  ANALYSIS_DETAIL_SHARE,
  DEFAULT_DETAIL_SHARE,
  defaultDetailShare,
  defaultHierarchyShare,
  DIVIDER_SHIFT_STEP,
  DIVIDER_STEP,
  dividerKeyTarget,
  nearestSheetHeight,
  SHEET_PEEK_HEIGHT,
  SHEET_PEEK_MAX_SHARE,
  sheetKeyTarget,
  sheetShares,
  togglePanels,
  TOUR_VIDEO_URL,
} from './layout';

// The rules are reactome.org's (pwp-browser DesktopAppDisplay): each panel
// toggles on its own, and the centre control is "expand/minimise centre
// display" -- if either panel is showing it hides both, otherwise it brings
// both back.
describe('the layout controls', () => {
  it('show everything to begin with', () => {
    expect(ALL_PANELS).toEqual({ hierarchy: true, details: true });
  });

  it('hide and show the hierarchy panel on its own', () => {
    const hidden = togglePanels(ALL_PANELS, 'hierarchy');
    expect(hidden).toEqual({ hierarchy: false, details: true });
    expect(togglePanels(hidden, 'hierarchy')).toEqual(ALL_PANELS);
  });

  it('hide and show the details panel on its own', () => {
    const hidden = togglePanels(ALL_PANELS, 'details');
    expect(hidden).toEqual({ hierarchy: true, details: false });
    expect(togglePanels(hidden, 'details')).toEqual(ALL_PANELS);
  });

  it('expand the centre by hiding both panels when either is showing', () => {
    expect(togglePanels(ALL_PANELS, 'centre')).toEqual({ hierarchy: false, details: false });
    expect(togglePanels({ hierarchy: false, details: true }, 'centre')).toEqual({
      hierarchy: false,
      details: false,
    });
    expect(togglePanels({ hierarchy: true, details: false }, 'centre')).toEqual({
      hierarchy: false,
      details: false,
    });
  });

  it('restore both panels from the expanded centre', () => {
    expect(togglePanels({ hierarchy: false, details: false }, 'centre')).toEqual(ALL_PANELS);
  });

  it('never change the state they were given', () => {
    const before = { hierarchy: true, details: true };
    togglePanels(before, 'centre');
    expect(before).toEqual({ hierarchy: true, details: true });
  });
});

describe('the tour', () => {
  it('offers no video until there is a tutorial of this browser (#446)', () => {
    // The former browser's video shows the old website.
    expect(TOUR_VIDEO_URL).toBeUndefined();
  });
});

describe('the dividers, from the keyboard', () => {
  const range = { min: 0, max: 100 };
  const hierarchy = (key: string, value = 20, shift = false) =>
    dividerKeyTarget(key, shift, value, range, 'vertical', 'before');
  const details = (key: string, value = 20, shift = false) =>
    dividerKeyTarget(key, shift, value, range, 'horizontal', 'after');

  it('move the hierarchy divider a step with Left and Right', () => {
    expect(hierarchy('ArrowRight')).toBe(20 + DIVIDER_STEP);
    expect(hierarchy('ArrowLeft')).toBe(20 - DIVIDER_STEP);
  });

  it('move the details divider a step with Up and Down, Up growing the panel below', () => {
    expect(details('ArrowUp')).toBe(20 + DIVIDER_STEP);
    expect(details('ArrowDown')).toBe(20 - DIVIDER_STEP);
  });

  it('take a bigger step with Shift held', () => {
    expect(DIVIDER_SHIFT_STEP).toBeGreaterThan(DIVIDER_STEP);
    expect(hierarchy('ArrowRight', 20, true)).toBe(20 + DIVIDER_SHIFT_STEP);
    expect(details('ArrowDown', 20, true)).toBe(20 - DIVIDER_SHIFT_STEP);
  });

  it('ignore the arrows across the line, and every other key', () => {
    // Up and Down beside the hierarchy belong to the page, not the divider.
    expect(hierarchy('ArrowUp')).toBeUndefined();
    expect(details('ArrowLeft')).toBeUndefined();
    expect(hierarchy('Enter')).toBeUndefined();
    expect(details('a')).toBeUndefined();
  });

  it('go to the smallest and largest share with Home and End', () => {
    const narrow = { min: 5, max: 60 };
    expect(dividerKeyTarget('Home', false, 30, narrow, 'vertical', 'before')).toBe(5);
    expect(dividerKeyTarget('End', false, 30, narrow, 'horizontal', 'after')).toBe(60);
  });

  it('stop at either end rather than pass it', () => {
    expect(hierarchy('ArrowLeft', 1)).toBe(0);
    expect(hierarchy('ArrowRight', 99, true)).toBe(100);
    expect(details('ArrowDown', 3, true)).toBe(0);
    expect(dividerKeyTarget('ArrowUp', false, 59, { min: 5, max: 60 }, 'horizontal', 'after')).toBe(
      60
    );
  });
});

describe('a double-click on a divider', () => {
  it('puts the hierarchy back to its first width', () => {
    expect(defaultHierarchyShare(false)).toBe(20);
    // A phone opens the tree as a drawer over most of the width.
    expect(defaultHierarchyShare(true)).toBe(85);
  });

  it('puts the details panel back to its first height, more with analysis results', () => {
    expect(defaultDetailShare(false)).toBe(DEFAULT_DETAIL_SHARE);
    expect(DEFAULT_DETAIL_SHARE).toBe(20);
    expect(defaultDetailShare(true)).toBe(ANALYSIS_DETAIL_SHARE);
  });
});

// Spec 034, T028: a phone's details panel is a bottom sheet with three heights.
describe("a phone's sheet", () => {
  // 844 px less the top bar's 56: a 390 x 844 phone's split.
  const tall = sheetShares(788);

  it('peeks at its header, then half and all of the height under the top bar', () => {
    expect(tall.peek).toBeCloseTo((SHEET_PEEK_HEIGHT * 100) / 788);
    expect(tall.half).toBe(50);
    expect(tall.full).toBe(100);
  });

  it('leaves the diagram at least 80% at peek, on a screen too short for the header (SC-005)', () => {
    expect(sheetShares(200).peek).toBe(SHEET_PEEK_MAX_SHARE);
    expect(SHEET_PEEK_MAX_SHARE).toBeLessThanOrEqual(20);
    // Before the split has a height, peek is the most it may be, not Infinity.
    expect(sheetShares(0).peek).toBe(SHEET_PEEK_MAX_SHARE);
  });

  it('settles a drag at the nearest height', () => {
    expect(nearestSheetHeight(tall.peek + 1, tall)).toBe('peek');
    expect(nearestSheetHeight(30, tall)).toBe('half');
    expect(nearestSheetHeight(74, tall)).toBe('half');
    expect(nearestSheetHeight(76, tall)).toBe('full');
    expect(nearestSheetHeight(0, tall)).toBe('peek');
  });

  it('steps between the heights with the arrows, Home and End (FR-027)', () => {
    expect(sheetKeyTarget('ArrowUp', tall.peek, tall)).toBe(50);
    expect(sheetKeyTarget('ArrowUp', 50, tall)).toBe(100);
    expect(sheetKeyTarget('ArrowUp', 100, tall)).toBe(100);
    expect(sheetKeyTarget('ArrowDown', 100, tall)).toBe(50);
    expect(sheetKeyTarget('ArrowDown', 50, tall)).toBe(tall.peek);
    expect(sheetKeyTarget('ArrowDown', tall.peek, tall)).toBe(tall.peek);
    expect(sheetKeyTarget('Home', 100, tall)).toBe(tall.peek);
    expect(sheetKeyTarget('End', tall.peek, tall)).toBe(100);
  });

  it('steps from between two heights to the next in its direction', () => {
    expect(sheetKeyTarget('ArrowUp', 30, tall)).toBe(50);
    expect(sheetKeyTarget('ArrowDown', 30, tall)).toBe(tall.peek);
    // Within half a percent of a height is at it.
    expect(sheetKeyTarget('ArrowUp', 50.3, tall)).toBe(100);
  });

  it('ignores the keys a window splitter does not use', () => {
    expect(sheetKeyTarget('ArrowLeft', 50, tall)).toBeUndefined();
    expect(sheetKeyTarget('Enter', 50, tall)).toBeUndefined();
  });
});
