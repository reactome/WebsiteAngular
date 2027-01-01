/**
 * Text written as Jackson writes JSON (spec 040 T032a, research R6). Moved
 * unchanged from tools/content-node/answers.ts.
 *
 * Browser-safe: no `node:` or built-in module and no Node global (Buffer,
 * process), so an analysis can run it in a browser as well (spec 040 FR-029);
 * boundaries.spec.ts holds that.
 */

/**
 * Text as Jackson writes it, which differs from JSON.stringify in its
 * escapes' hex, upper-case where JSON.stringify writes lower: a control
 * character without a short escape (`\u001F`), and a lone surrogate
 * (`\uD83D`, measured on jackson-databind 2.13.4.2, spec 040 T039; an
 * imported result's text can hold one). Only an escape is changed -- an odd
 * run of backslashes before `u` -- never a literal backslash followed by text.
 */
export function javaJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /(\\+)u(00[0-9a-f]{2}|d[89a-f][0-9a-f]{2})/g,
    (match: string, slashes: string, hex: string) =>
      slashes.length % 2 ? `${slashes}u${hex.toUpperCase()}` : match
  );
}
