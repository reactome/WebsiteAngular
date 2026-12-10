import { describe, expect, it } from 'vitest';
import type { OrcidJob } from '../../../../../../../contract/orcid.ts';
import type { SimpleEvent } from '../../../../../model/person.model';
import { claimCounts, confirmation, type Lists, summaryLines } from './claim';

// Spec 031 FR-032, FR-033, FR-035, FR-042: what a claim's buttons and
// confirmation count, and what its summary says.

const event = (stId: string): SimpleEvent => ({
  dbId: Number(stId.replace(/\D/g, '')),
  stId,
  displayName: stId,
  dateTime: '2020-01-01',
  authorDbId: 1,
  labels: [],
});

// US2 scenario 7: 3 pathways authored and 2 reviewed, one of them among the 3.
const lists: Lists = {
  authoredPathways: ['R-HSA-1', 'R-HSA-2', 'R-HSA-3'].map(event),
  reviewedPathways: ['R-HSA-3', 'R-HSA-4'].map(event),
  authoredReactions: ['R-HSA-10'].map(event),
  reviewedReactions: [],
};
const ALL = [
  'authored-pathways',
  'reviewed-pathways',
  'authored-reactions',
  'reviewed-reactions',
] as const;

describe('claimCounts (C28)', () => {
  it('counts an event both authored and reviewed once', () => {
    expect(claimCounts(lists, ALL)).toEqual({ pathways: 4, reactions: 1 });
  });

  it("counts a narrower button's whole list", () => {
    expect(claimCounts(lists, ['reviewed-pathways'])).toEqual({ pathways: 2, reactions: 0 });
  });
});

describe('confirmation (C30)', () => {
  it('says both counts for all, and only the one that is not 0', () => {
    expect(confirmation(lists, ALL)).toBe(
      '4 pathways and 1 reaction will be added to your ORCID record.'
    );
    expect(confirmation({ ...lists, authoredReactions: [] }, ALL)).toBe(
      '4 pathways will be added to your ORCID record.'
    );
  });

  it('names the list of a narrower button', () => {
    expect(confirmation(lists, ['authored-pathways'])).toBe(
      '3 authored pathways will be added to your ORCID record.'
    );
    expect(confirmation(lists, ['authored-reactions'])).toBe(
      '1 authored reaction will be added to your ORCID record.'
    );
  });
});

describe('summaryLines (C32)', () => {
  const job: OrcidJob = {
    kind: 'claim',
    state: 'finished',
    total: 12,
    done: 12,
    added: 9,
    alreadyPresent: 3,
    removed: 0,
    alreadyGone: 0,
    failed: 0,
  };

  it('labels every count, and leaves "Not added" out at 0 (US2 scenario 10)', () => {
    expect(summaryLines(job)).toEqual([
      { label: 'Works sent', count: 12 },
      { label: 'Added to your ORCID record', count: 9 },
      { label: 'Already in your record', count: 3 },
    ]);
    expect(summaryLines({ ...job, failed: 2 }).at(-1)).toEqual({ label: 'Not added', count: 2 });
  });

  it("says a removal's counts", () => {
    expect(summaryLines({ ...job, kind: 'remove', removed: 5, alreadyGone: 1, failed: 1 })).toEqual(
      [
        { label: 'Removed', count: 5 },
        { label: 'Already gone', count: 1 },
        { label: 'Not removed', count: 1 },
      ]
    );
  });
});
