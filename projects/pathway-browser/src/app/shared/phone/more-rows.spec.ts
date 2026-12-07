import { describe, expect, it } from 'vitest';
import { firstRows, moreRowsLabel, PREVIEW_ROWS } from './more-rows';

describe('a long list on a phone', () => {
  it('shows its first five rows', () => {
    expect(PREVIEW_ROWS).toBe(5);
    expect(firstRows(['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(firstRows(['a', 'b'])).toEqual(['a', 'b']);
  });

  it('says how many more rows there are, and how to go back', () => {
    expect(moreRowsLabel(30, false)).toBe('25 more rows');
    expect(moreRowsLabel(6, false)).toBe('1 more row');
    expect(moreRowsLabel(30, true)).toBe('Show the first 5 rows');
  });
});
