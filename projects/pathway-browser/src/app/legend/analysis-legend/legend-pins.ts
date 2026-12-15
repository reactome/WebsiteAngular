/** A mark on the analysis legend's gradient: a value, and where it sits. */
export interface LegendPin {
  value: number;
  /** Its height on the gradient, in per cent from the foot (the domain's minimum). */
  at: number;
  /** The median of the values marked, drawn apart from the rest. */
  median: boolean;
}

/**
 * Where an entity's hit values sit on the legend's gradient (#154): one pin
 * each, and one for their median when there are several, as the old browser's
 * expression legend showed for a hovered complex or set. A value outside the
 * domain sits at its end, as the diagram colours it.
 */
export function legendPins(values: readonly number[], [min, max]: readonly number[]): LegendPin[] {
  if (values.length === 0 || min === undefined || max === undefined || min === max) return [];
  const at = (value: number) => Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
  const pins = values.map((value) => ({ value, at: at(value), median: false }));
  if (values.length > 1) {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = sorted.length / 2;
    const median = Number.isInteger(middle)
      ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
      : (sorted[Math.floor(middle)] ?? 0);
    pins.push({ value: median, at: at(median), median: true });
  }
  return pins;
}
