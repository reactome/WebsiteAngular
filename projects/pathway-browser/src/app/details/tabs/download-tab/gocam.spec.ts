import { describe, expect, it } from 'vitest';
import { APPROVED_TOP_LEVEL_PATHWAYS, gocamModelUrl, isApproved } from './gocam';

const METABOLISM = 'R-HSA-1430728';
const GLYCOLYSIS = ['R-HSA-1430728', 'R-HSA-71387', 'R-HSA-70326', 'R-HSA-70171'];
const APOPTOSIS = ['R-HSA-5357801', 'R-HSA-109581'];

describe('GO-CAM models (spec 039)', () => {
  it('approves Metabolism, and only Metabolism, for now', () => {
    expect(APPROVED_TOP_LEVEL_PATHWAYS).toEqual([METABOLISM]);
  });

  it('approves a pathway under an approved top-level pathway', () => {
    expect(isApproved([GLYCOLYSIS])).toBe(true);
  });

  it('approves the approved top-level pathway itself', () => {
    expect(isApproved([[METABOLISM]])).toBe(true);
  });

  it('does not approve a pathway whose only top-level ancestor is not approved', () => {
    expect(isApproved([APOPTOSIS])).toBe(false);
  });

  it('approves a pathway reached through two parents when either path is approved', () => {
    expect(isApproved([APOPTOSIS, GLYCOLYSIS])).toBe(true);
    expect(isApproved([GLYCOLYSIS, APOPTOSIS])).toBe(true);
  });

  it('reads only where a path starts: an approved id further down is not its top', () => {
    expect(isApproved([['R-HSA-1643685', METABOLISM, 'R-HSA-5619115']])).toBe(false);
  });

  it('does not approve an inferred pathway, even under Metabolism', () => {
    expect(isApproved([['R-MMU-1430728', 'R-MMU-71387', 'R-MMU-70326', 'R-MMU-70171']])).toBe(
      false
    );
  });

  it('does not approve a pathway with no ancestry', () => {
    expect(isApproved([])).toBe(false);
    expect(isApproved([[]])).toBe(false);
  });

  it("is the release's model, by stable id, under the site's download address", () => {
    expect(gocamModelUrl('/download/current', 'R-HSA-70171')).toBe(
      '/download/current/gocam/R-HSA-70171.ttl'
    );
  });
});
