import { describe, expect, it } from 'vitest';
import { counted, foundOfSubmitted, rankOf } from './phone-results';

describe('foundOfSubmitted', () => {
  it('says how many of the identifiers submitted were found', () => {
    // The gene-name example: 230 distinct identifiers, 184 found, 46 not.
    expect(foundOfSubmitted({ found: 184, notFound: 46 })).toBe('184 of 230 identifiers found');
    expect(foundOfSubmitted({ found: 20, notFound: 0 })).toBe('20 of 20 identifiers found');
    expect(foundOfSubmitted({ found: 1, notFound: 0 })).toBe('1 of 1 identifier found');
    expect(foundOfSubmitted({ found: 2961, notFound: 1063 })).toBe(
      '2,961 of 4,024 identifiers found'
    );
  });

  it('says what to check when none was found', () => {
    expect(foundOfSubmitted({ found: 0, notFound: 20 })).toBe(
      '0 of 20 identifiers found. Check the identifier type'
    );
  });

  it('says nothing when nothing was counted', () => {
    expect(foundOfSubmitted({ found: 0, notFound: 0 })).toBeNull();
  });
});

describe('counted', () => {
  it('says one without a plural, and groups thousands', () => {
    expect(counted(1, 'pathway')).toBe('1 pathway');
    expect(counted(0, 'identifier')).toBe('0 identifiers');
    expect(counted(1323, 'pathway')).toBe('1,323 pathways');
  });
});

describe('rankOf', () => {
  it('ranks a row by its page and its place on it', () => {
    expect(rankOf(0, 20, 0)).toBe(1);
    expect(rankOf(0, 20, 19)).toBe(20);
    expect(rankOf(2, 20, 4)).toBe(45);
  });
});
