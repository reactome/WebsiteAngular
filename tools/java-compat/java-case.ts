/**
 * Java's case-insensitive comparison of strings, String.CASE_INSENSITIVE_ORDER,
 * by the JVM's own case table (spec 040 T032a, research R6). Moved unchanged
 * from tools/content-node/java-text.ts. It reads case-snapshot.json with
 * node:fs, so it is not one of the browser-safe modules (boundaries.spec.ts).
 */
import { readFileSync } from 'node:fs';

/**
 * case-snapshot.json: each UTF-16 unit whose upper (or lower) case differs,
 * then that case -- unit, case, unit, case, ... (snapshot-case.ts).
 */
export interface CaseSnapshot {
  upper: number[];
  lower: number[];
}

/** case-snapshot.json, as two maps from a UTF-16 unit to its case, read on first use. */
let javaCase: { upper: Map<number, number>; lower: Map<number, number> } | undefined;

/**
 * String.CASE_INSENSITIVE_ORDER: per UTF-16 unit, equal if their upper cases
 * are, else ordered by the lower cases of those upper cases (so the long s, ſ,
 * sorts as s) -- each the JVM's Character mapping
 * (case-snapshot.json; snapshot-case.ts says why not JavaScript's).
 */
export function caseInsensitive(a: string, b: string): number {
  if (!javaCase) {
    const { upper, lower } = JSON.parse(
      readFileSync(new URL('./case-snapshot.json', import.meta.url), 'utf8')
    ) as CaseSnapshot;
    const pairs = (flat: number[]) =>
      new Map(
        flat.flatMap((unit, at) => (at % 2 ? [] : [[unit, flat[at + 1]] as [number, number]]))
      );
    javaCase = { upper: pairs(upper), lower: pairs(lower) };
  }
  const length = Math.min(a.length, b.length);
  for (let at = 0; at < length; at += 1) {
    const x = a.charCodeAt(at);
    const y = b.charCodeAt(at);
    if (x === y) continue;
    const upperX = javaCase.upper.get(x) ?? x;
    const upperY = javaCase.upper.get(y) ?? y;
    const lowerX = javaCase.lower.get(upperX) ?? upperX;
    const lowerY = javaCase.lower.get(upperY) ?? upperY;
    if (lowerX !== lowerY) return lowerX - lowerY;
  }
  return a.length - b.length;
}
