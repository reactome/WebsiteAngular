/**
 * The statistics of an overrepresentation analysis (spec 040 T032, research
 * R4 and R5): the binomial p-value and the Benjamini-Hochberg FDR, in the
 * fixed Java's steps.
 *
 * - **The p-value** is `MathUtilities.calculatePValue` with the direct upper
 *   tail the fixed Java takes (T015: Commons Statistics'
 *   `BinomialDistribution(n, p).survivalProbability(k - 1)`, in place of
 *   analysis-core `74e3ffe`'s `1 - Colt cdf(k - 1)`, which loses every digit
 *   below about 1e-16). The tail P(X >= k) is the regularized incomplete beta
 *   I_p(k, n - k + 1), stdlib's `betainc` (research R5: within 2.5e-13 of
 *   golden on every row). Java's edge rules are kept (T015): a ratio of 1 is a
 *   p-value of 0, and k = 0 is taken as 1; past the trials (k > n) the tail is
 *   0, as `survivalProbability` gives it.
 * - **The FDR** is `HierarchiesData.setFDRWithBenjaminiHochberg` with fix (a)
 *   (analysis-core #15: `(double) size / (i + 1)`, not `int` division) and fix
 *   (d)'s order (equal p-values by database id), over a list holding each
 *   pathway once (fix (b)): sorted ascending, the last FDR its p-value, each
 *   one before `min(p * (size / (i + 1)), the next FDR)`, in that order of
 *   operations, so that the same p-values give the fixed Java's FDRs bit for
 *   bit.
 *
 * Browser-safe (FR-029): no Node API; stdlib's `betainc` is the one package
 * the core imports (core/boundaries.spec.ts).
 */
import betainc from '@stdlib/math-base-special-betainc';

/**
 * P(X >= k) for X ~ Binomial(n, p): I_p(k, n - k + 1), for whole numbers
 * 1 <= k <= n and p in [0, 1].
 */
export function upperTail(n: number, p: number, k: number): number {
  return betainc(p, k, n - k + 1, true, false);
}

/**
 * The p-value Java gives a pathway found `k` times in a sample of `n`, where
 * `ratio` of the species' identifiers lie in it (`calculatePValue(ratio,
 * sampleSize, success)`, with the fixed Java's tail).
 */
export function pValue(ratio: number, n: number, k: number): number {
  if (ratio === 1) return 0;
  const success = k === 0 ? 1 : k;
  if (success > n) return 0;
  return upperTail(n, ratio, success);
}

const compare = (a: number, b: number) => (a < b ? -1 : a > b ? 1 : 0);

/** One pathway in one BH list: its p-value, and its database id for ties. */
export interface Ranked {
  readonly pValue: number;
  readonly dbId: number;
}

/**
 * Each entry's FDR, in the entries' order: Benjamini-Hochberg over the list
 * as the fixed Java computes it (above). Each pathway is one entry.
 */
export function benjaminiHochberg(entries: readonly Ranked[]): Float64Array {
  const size = entries.length;
  const order = entries
    .map((entry, index) => ({ ...entry, index }))
    .sort((a, b) => compare(a.pValue, b.pValue) || compare(a.dbId, b.dbId));
  const fdr = new Float64Array(size);
  const last = order.at(-1);
  if (last === undefined) return fdr;
  let right = last.pValue;
  fdr[last.index] = right;
  for (let i = size - 2; i >= 0; i -= 1) {
    const entry = order[i];
    if (entry === undefined) continue;
    right = Math.min(entry.pValue * (size / (i + 1)), right);
    fdr[entry.index] = right;
  }
  return fdr;
}
