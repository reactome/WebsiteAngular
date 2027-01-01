// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { shouldBeAlive, tokenFor, tokenName, tokenNameAt } from './analysis-token.ts';

/**
 * analysis-core's token (Tokenizer, 74e3ffe; spec 040 T033c): the name and
 * its spellings, reading one back, and the 7-day rule.
 */

/** Runs `check` with the process's time zone set to `zone`, then puts it back. */
function inZone(zone: string, check: () => void) {
  const was = process.env['TZ'];
  process.env['TZ'] = zone;
  try {
    check();
  } finally {
    if (was === undefined) delete process.env['TZ'];
    else process.env['TZ'] = was;
  }
}

describe('a token', () => {
  it("is Tokenizer.getToken's: yyyyMMddHHmmss_N in local time, Base64, URL-encoded", () => {
    // A token Java minted, recorded from today's Java (tools/analysis-types/recorded/expression.json):
    // a counter above 9, so one padding character.
    expect(tokenFor(tokenNameAt(new Date(2026, 9, 19, 19, 52, 57), 33))).toBe(
      'MjAyNjEwMTkxOTUyNTdfMzM%3D'
    );
    // Made by hand in Java's format for 1 Jan 2020, counter 1: two padding characters.
    expect(tokenFor(tokenNameAt(new Date(2020, 0, 1, 0, 0, 0), 1))).toBe(
      'MjAyMDAxMDEwMDAwMDBfMQ%3D%3D'
    );
    // Local time, not UTC: noon in London's summer is 11:00 UTC.
    inZone('Europe/London', () => {
      const noon = new Date(2026, 6, 1, 12, 0, 0);
      expect(noon.getTimezoneOffset()).toBe(-60);
      expect(tokenNameAt(noon, 7)).toBe('20260701120000_7');
    });
  });

  it('is read as Tokenizer.getName reads it, with the canonical spelling the AnalysisService is asked with', () => {
    expect(tokenName('MjAyNjEwMTkxOTUyNTdfMzM%3D')).toEqual({
      canonical: 'MjAyNjEwMTkxOTUyNTdfMzM=',
      name: '20261019195257_33',
    });
    // URL-decoded until it no longer changes: encoded again in a path.
    expect(tokenName('MjAyMDAxMDEwMDAwMDBfMQ%253D%253D').name).toBe('20200101000000_1');
    expect(tokenName('MjAyMDAxMDEwMDAwMDBfMQ').canonical).toBe('MjAyMDAxMDEwMDAwMDBfMQ==');
    // Java's decoder ignores unused trailing bits: `M/` opens what `Mw` opens.
    expect(tokenName('M/').canonical).toBe(tokenName('Mw').canonical);
    // What getName cannot decode throws, as Java's decoders do.
    for (const bad of ['!!!!', 'MjAy%', 'MjAy%zz']) expect(() => tokenName(bad)).toThrow();
  });
});

describe('the 7-day rule', () => {
  const now = new Date(2026, 11, 31, 12, 0, 0);

  it('holds a name dated at most 7 whole days ago alive, as Days.daysBetween counts', () => {
    expect(shouldBeAlive('20261224120000_1', now)).toBe(true);
    expect(shouldBeAlive('20261223120001_1', now)).toBe(true);
    expect(shouldBeAlive('20261223120000_1', now)).toBe(false);
    // Tomorrow's: a negative count, within 7.
    expect(shouldBeAlive('20270101120000_1', now)).toBe(true);
    // Not a date before an underscore.
    expect(shouldBeAlive('20261230120000', now)).toBe(false);
    expect(shouldBeAlive('2026-12-30_1', now)).toBe(false);
    expect(shouldBeAlive('2026123012000_1', now)).toBe(false);
  });

  it('counts days in local time, across a change of the clocks', () => {
    inZone('Europe/London', () => {
      // The clocks go forward on 29 Mar 2026: 8 local days back is 8 days less an hour.
      const after = new Date(2026, 2, 29, 12, 0, 0);
      // The zone took: in UTC both rules agree, and the case would prove nothing.
      expect(after.getTimezoneOffset()).toBe(-60);
      expect(new Date(2026, 2, 21, 12, 0, 0).getTimezoneOffset()).toBe(0);
      expect(shouldBeAlive('20260321120000_1', after)).toBe(false);
      expect(shouldBeAlive('20260321120001_1', after)).toBe(true);
      // And back: the clocks go back on 25 Oct 2026, so 8 local days are 8 days and an
      // hour. 17 Oct 12:30 is 7 local days and 23½ hours before, 8 days by the hour.
      const autumn = new Date(2026, 9, 25, 12, 0, 0);
      expect(autumn.getTimezoneOffset()).toBe(0);
      expect(new Date(2026, 9, 17, 12, 30, 0).getTimezoneOffset()).toBe(-60);
      expect(shouldBeAlive('20261017123000_1', autumn)).toBe(true);
      expect(shouldBeAlive('20261017120000_1', autumn)).toBe(false);
    });
  });
});
