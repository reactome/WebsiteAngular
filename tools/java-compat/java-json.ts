/**
 * Text written as Jackson writes JSON (spec 040 T032a, research R6). Moved
 * unchanged from tools/content-node/answers.ts; jacksonUtf8 moved unchanged
 * from tools/content-node/interactors-custom-endpoints.ts (spec 040 T039b,
 * which measured it again on jackson-databind 2.13.4.2 for the analysis
 * service's answers).
 *
 * Browser-safe: no `node:` or built-in module and no Node global (Buffer,
 * process), so an analysis can run it in a browser as well (spec 040 FR-029);
 * boundaries.spec.ts holds that.
 */

/**
 * Text as Jackson writes it, which differs from JSON.stringify in one place:
 * a control character without a short escape is `\u001F`, upper-case, where
 * JSON.stringify writes `\u001f`. Only an escape is changed -- an odd run of
 * backslashes before `u00` -- never a literal backslash followed by text.
 */
export function javaJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /(\\+)u00([0-9a-f]{2})/g,
    (match: string, slashes: string, hex: string) =>
      slashes.length % 2 ? `${slashes}u00${hex.toUpperCase()}` : match
  );
}

/**
 * A value as Jackson's UTF-8 generator writes it, which Spring's message
 * converter writes an answer with: JSON.stringify's, an escape's hex in
 * upper case, and every surrogate, paired or not, an escape of its own
 * (`😀`), as psicquic-answer writes its strings.
 */
export const jacksonUtf8 = (value: unknown) =>
  JSON.stringify(value)
    .replace(/(\\+)u([0-9a-f]{4})/g, (match, slashes: string, hex: string) =>
      slashes.length % 2 ? `${slashes}u${hex.toUpperCase()}` : match
    )
    .replace(/[\ud800-\udfff]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).toUpperCase()}`);
