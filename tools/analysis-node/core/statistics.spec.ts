// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FLOOR } from '../../analysis-gateway/replay/compare.ts';
import {
  golden,
  parseHexDouble,
  scientific,
  upperTail as goldenTail,
} from '../../analysis-gateway/replay/golden.ts';
import { hexDouble } from '../../analysis-gateway/replay/replay.ts';
import { random } from '../spec-support.ts';
import { benjaminiHochberg, pValue, upperTail } from './statistics.ts';

/**
 * The statistics (spec 040 T032) against golden.ts, the replay's reference
 * (research R3: 80-digit arithmetic, cross-checked with R), on seeded random
 * questions: the same seed gives the same questions on every run.
 */

/** The gate between the services and golden (research R2). */
const TOLERANCE = 1e-10;

/** Golden's P(X >= k), as a double. */
const truth = (n: number, p: number, k: number) =>
  Number(scientific(goldenTail(n, k, parseHexDouble(hexDouble(p)))));

/** Relative difference, 0 where both are below compare.ts's floor (as the replay judges). */
const relative = (a: number, b: number) => {
  const m = Math.max(Math.abs(a), Math.abs(b));
  return m < FLOOR ? 0 : Math.abs(a - b) / m;
};

/**
 * Random questions shaped as an analysis asks them: n a sample size up to
 * 20,000, p a ratio from 1e-6 up, k anywhere from 1 to well past the mean, so
 * the tails run from about 1 down to the floor.
 */
function questions(seed: number, count: number): [n: number, p: number, k: number][] {
  const next = random(seed);
  return Array.from({ length: count }, () => {
    const n = Math.floor(Math.exp(next() * Math.log(20_000))) + 1;
    const p = Math.exp(next() * Math.log(1e-6));
    const spread = Math.sqrt(n * p * (1 - p));
    const k = 1 + Math.floor(next() * Math.min(n, Math.ceil(n * p + 12 * spread + 12)));
    return [n, p, k];
  });
}

describe('the upper tail', () => {
  // Seen failing: 1 - cdf, `1 - betainc(p, k, n - k + 1, true, true)`, in
  // place of the tail (worst 1, every value below about 1e-16 lost).
  it('is golden’s on 10,000 random (n, p, k), within 1e-10', { timeout: 300_000 }, () => {
    let worst = 0;
    let smallest = 1;
    for (const [n, p, k] of questions(32, 10_000)) {
      const expected = truth(n, p, k);
      const difference = relative(upperTail(n, p, k), expected);
      if (difference > TOLERANCE) expect.fail(`n ${n}, p ${hexDouble(p)}, k ${k}: ${difference}`);
      worst = Math.max(worst, difference);
      smallest = Math.min(smallest, expected);
    }
    // The questions reach the deep tail, where 1 - cdf has no digits left.
    expect(smallest).toBeLessThan(1e-50);
    expect(worst).toBeLessThan(TOLERANCE);
  });
});

describe('the p-value', () => {
  it('keeps Java’s edge rules: a ratio of 1 is 0, k = 0 is k = 1, k past n is 0', () => {
    expect(pValue(1, 10, 3)).toBe(0);
    expect(pValue(0.2, 10, 0)).toBe(pValue(0.2, 10, 1));
    expect(pValue(0.2, 10, 1)).toBeCloseTo(1 - 0.8 ** 10, 15);
    expect(pValue(0.2, 3, 4)).toBe(0);
    expect(pValue(0, 10, 1)).toBe(0);
  });

  // Colt's 1 - cdf gave 0 here; the fixed Java's test case (T015).
  it('gives the deep tail its digits: n = 10, k = 10, p = 0.00869', () => {
    expect(relative(pValue(0.00869, 10, 10), 0.00869 ** 10)).toBeLessThan(1e-13);
  });
});

describe('the FDR', () => {
  /** Golden's FDRs for one list of (n, p, k), each row a pathway. */
  const goldenFdrs = (rows: [number, number, number][]) =>
    golden(
      rows.map(([n, p, k], i) => ({
        case: 'c',
        stId: `R-HSA-${i}`,
        resource: 'TOTAL',
        n,
        pHex: hexDouble(p),
        k,
      }))
    ).map((row) => Number(row.fdr));

  // Seen failing: Java's `size / (i + 1)` in int (#1492's first defect).
  it('is golden’s BH, within 1e-10, on random lists with ties', () => {
    const next = random(7);
    for (let list = 0; list < 25; list += 1) {
      const rows = questions(100 + list, 5 + Math.floor(next() * 200));
      // Some pathways twice over: equal p-values, which BH gives equal FDRs.
      for (let i = 0; i < rows.length; i += 5) rows[i] = rows[0] ?? [1, 0.5, 1];
      const fdr = benjaminiHochberg(
        rows.map(([n, p, k], i) => ({ pValue: pValue(p, n, k), dbId: i }))
      );
      goldenFdrs(rows).forEach((expected, i) => {
        const difference = relative(fdr[i] ?? Number.NaN, expected);
        if (!(difference <= TOLERANCE)) expect.fail(`list ${list}, row ${i}: ${difference}`);
      });
    }
  });

  it('takes the fixed Java’s steps: the last its p-value, each before min(p * (size / (i + 1)), the next)', () => {
    const p = [0.3, 0.01, 0.04, 0.03, 0.01];
    const fdr = benjaminiHochberg(p.map((pValue, dbId) => ({ pValue, dbId })));
    // Sorted 0.01, 0.01, 0.03, 0.04, 0.3; size 5.
    const sorted = [0.3];
    for (const [i, value] of [0.04, 0.03, 0.01, 0.01].entries())
      sorted.unshift(Math.min(value * (5 / (3 - i + 1)), sorted[0] ?? 1));
    expect([...fdr]).toEqual([sorted[4], sorted[0], sorted[3], sorted[2], sorted[1]]);
    // Equal p-values, equal FDRs, whatever their database ids.
    expect(fdr[1]).toBe(fdr[4]);
    expect([...benjaminiHochberg([])]).toEqual([]);
    expect([...benjaminiHochberg([{ pValue: 0.2, dbId: 1 }])]).toEqual([0.2]);
  });
});
