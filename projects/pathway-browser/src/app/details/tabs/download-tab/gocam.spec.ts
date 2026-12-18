import { describe, expect, it } from 'vitest';
import {
  APPROVED_TOP_LEVEL_PATHWAYS,
  ancestryToFetch,
  gocamCandidate,
  gocamModelUrl,
  isApproved,
  lineagesToJudge,
} from './gocam';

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

describe('lineagesToJudge: whose ancestry decides (review of 17 Dec 2026)', () => {
  // PI Metabolism, under Metabolism (approved), draws "PIP3 activates AKT
  // signaling", a pathway of Signal Transduction, as an interacting pathway.
  const PI_METABOLISM = 'R-HSA-1483255';
  const DIAGRAM = {
    stId: PI_METABOLISM,
    lineages: [['R-HSA-1430728', 'R-HSA-556833', 'R-HSA-1483257', PI_METABOLISM]],
  };
  const AKT = 'R-HSA-1257604';
  const AKT_OWN = { stId: AKT, lineages: [['R-HSA-162582', 'R-HSA-9006925', AKT]] };

  it("judges the diagram's own pathway by the diagram's ancestry", () => {
    expect(lineagesToJudge(PI_METABOLISM, DIAGRAM, undefined)).toBe(DIAGRAM.lineages);
  });

  it('judges another pathway by its own ancestry, so an interacting one is not approved', () => {
    const lineages = lineagesToJudge(AKT, DIAGRAM, AKT_OWN);
    expect(lineages).toBe(AKT_OWN.lineages);
    expect(isApproved(lineages ?? [])).toBe(false);
  });

  it('offers nothing while its own ancestry is unknown, or loaded for another pathway', () => {
    expect(lineagesToJudge(AKT, DIAGRAM, undefined)).toBeUndefined();
    expect(lineagesToJudge(AKT, DIAGRAM, { ...AKT_OWN, stId: 'R-HSA-1' })).toBeUndefined();
  });

  it('approves a sub-pathway of the approved branch by its own ancestry', () => {
    const glycolysis = { stId: 'R-HSA-70171', lineages: [['R-HSA-1430728', 'R-HSA-70171']] };
    expect(isApproved(lineagesToJudge('R-HSA-70171', DIAGRAM, glycolysis) ?? [])).toBe(true);
  });
});

describe('the Download tab’s GO-CAM decisions (review of 17 Dec 2026)', () => {
  const DIAGRAM = { stId: 'R-HSA-1483255', lineages: [['R-HSA-1430728', 'R-HSA-1483255']] };
  const AKT = 'R-HSA-1257604';
  const AKT_OWN = { stId: AKT, lineages: [['R-HSA-162582', 'R-HSA-9006925', AKT]] };
  const BASE = '/download/current';

  it('fetches ancestry only for another, human pathway, with a diagram open', () => {
    expect(ancestryToFetch(AKT, DIAGRAM.stId)).toBe(AKT);
    // The diagram's own: its ancestry is the diagram's, already loaded.
    expect(ancestryToFetch(DIAGRAM.stId, DIAGRAM.stId)).toBeUndefined();
    // No diagram (the overview), or not loaded yet: the answer could not be used.
    expect(ancestryToFetch(AKT, undefined)).toBeUndefined();
    // Never approved: the approved list is human pathways'.
    expect(ancestryToFetch('R-MMU-1257604', DIAGRAM.stId)).toBeUndefined();
    expect(ancestryToFetch(undefined, DIAGRAM.stId)).toBeUndefined();
  });

  it("offers an interacting pathway's model only by its own ancestry: never under an approved diagram", () => {
    expect(gocamCandidate(BASE, AKT, DIAGRAM, undefined)).toBeUndefined();
    expect(gocamCandidate(BASE, AKT, DIAGRAM, AKT_OWN)).toBeUndefined();
  });

  it("offers the diagram's own model, and an approved sub-pathway's by its own ancestry", () => {
    expect(gocamCandidate(BASE, DIAGRAM.stId, DIAGRAM, undefined)).toBe(
      `${BASE}/gocam/${DIAGRAM.stId}.ttl`
    );
    const sub = { stId: 'R-HSA-70171', lineages: [['R-HSA-1430728', 'R-HSA-70171']] };
    expect(gocamCandidate(BASE, sub.stId, DIAGRAM, sub)).toBe(`${BASE}/gocam/R-HSA-70171.ttl`);
  });

  it('offers nothing without a diagram or before its ancestry loads', () => {
    expect(gocamCandidate(BASE, DIAGRAM.stId, undefined, undefined)).toBeUndefined();
    expect(
      gocamCandidate(BASE, DIAGRAM.stId, { ...DIAGRAM, lineages: undefined }, undefined)
    ).toBeUndefined();
  });
});
