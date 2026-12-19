import { describe, expect, it } from 'vitest';
import { shownReleaseDate } from './release-date';

/** A day as the page shows it: the reader's own calendar day, wherever they are. */
const day = (date: Date | undefined) =>
  date && [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-');

describe('the release date the site shows', () => {
  const live = { release: '99', date: '2026-12-18' };

  it('is the day the release went live on this deployment, when the server says it', () => {
    expect(day(shownReleaseDate('2026-12-12', '99', live))).toBe('2026-12-18');
    expect(day(shownReleaseDate(undefined, '99', live))).toBe('2026-12-18');
  });

  it("is the graph's date when the day said is another release's", () => {
    // A rollback to a release that went live before the day was recorded, or a
    // server whose graph is not the release its settings name.
    expect(day(shownReleaseDate('2026-09-10', '98', live))).toBe('2026-9-10');
  });

  it("is the graph's date when the server says nothing, or nothing of the right form", () => {
    for (const said of [
      undefined,
      null,
      '2026-12-18',
      { release: 99, date: '2026-12-18' },
      { release: '99' },
      { release: '99', date: '18 Dec 2026' },
      { release: '99', date: '2026-12-18T00:00:00Z' },
    ])
      expect(day(shownReleaseDate('2026-12-12', '99', said))).toBe('2026-12-12');
  });

  it('is nothing until the database says which release it is', () => {
    expect(shownReleaseDate(undefined, '', live)).toBeUndefined();
    expect(shownReleaseDate(undefined, '99', undefined)).toBeUndefined();
    expect(shownReleaseDate('not a date', '99', undefined)).toBeUndefined();
  });
});
