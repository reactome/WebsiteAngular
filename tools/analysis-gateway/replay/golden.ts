#!/usr/bin/env node
/**
 * Golden statistics (spec 040, research R3): the binomial upper tail and the
 * Benjamini-Hochberg FDR for each (case, pathway, resource), computed from the
 * n, p and k analysis-core uses, in fixed-point BigInt arithmetic carrying 80
 * significant digits. They are the one reference the services' p-values and
 * FDRs are judged against (compare.ts, againstGolden).
 *
 * - The p-value is P(X >= k), X ~ Binomial(n, p), for the exact double p.
 *   Above the mean it is the sum from k upwards; at or below it, one minus the
 *   sum from k - 1 downwards (the tail is then at least a half, since the
 *   median is at least floor(np), so nothing cancels).
 *   The first term is exact; each next term comes from the one before,
 *   t(j+1) = t(j) * (n - j)/(j + 1) * p/(1 - p).
 *   Java's edge rules (`MathUtilities.calculatePValue`), kept by the fixed Java
 *   (T015), are golden's: a ratio of 1 is a p-value of 0, and k = 0 is taken
 *   as k = 1 (so P(X >= 1), and 0 when n is 0).
 * - The FDR is BH within each (case, resource, species' hierarchy) group, one
 *   entry per pathway: per main resource, `TOTAL` (combined) and
 *   `TOTAL-importable` (combined over importable resources only), analysis-core's
 *   three lists, each built once per species' hierarchy
 *   (`HierarchiesData.setResultStatistics` loops over the hierarchies). A
 *   pathway in several places in the hierarchy is one entry: #1492 found Java
 *   entering it once per route.
 * - A pathway's hierarchy is its stable id's species (`R-MMU-…`, MMU):
 *   release 99's pathway files show no hierarchy edge between two species'
 *   pathways, and the flat exporter (T027) refuses a pathway whose routes lie in
 *   two species' hierarchies (research R3, "FDR"). With `--routes` (the dump's
 *   `routes.tsv`), golden holds a later release to it: every route of every
 *   row's pathway must start at a top-level pathway of the pathway's own
 *   species code, and every row's pathway must have a route, or nothing is
 *   written.
 *
 * Usage:
 *   node tools/analysis-gateway/replay/golden.ts --from ROWS.tsv --out GOLDEN.tsv [--routes ROUTES.tsv] [--check-with-r]
 * ROWS.tsv has the golden row's key and inputs by name (`case`, `stId`,
 * `resource`, `n`, `p_hex`, `k`; data-model.md, "Golden row"); GOLDEN.tsv adds
 * `pValue`, `fdr` and `note`. ROUTES.tsv is the dump's `routes.tsv`, read by
 * name (`stId`, `route`: the stable ids from the top-level pathway down, `/`
 * between them). `--check-with-r` checks every row with R's
 * pbinom and p.adjust in a container with no network, and writes nothing
 * unless it passes. Exit: 0 written; 1 the R check differs; 2 errors; 3 usage.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { isEntry } from '../../../scripts/is-entry.mjs';
import { FLOOR } from './compare.ts';
import { repeated } from './cli.ts';
import { byText, readTsv } from './tsv.ts';

/** Significant digits every p-value and FDR is carried to (research R3). */
const DIGITS = 80;
/** Significant digits written (data-model.md). */
const PRINTED = 26;
/** The R check's gate, relative (data-model.md, "Rules"). */
const R_TOLERANCE = 1e-12;
/**
 * Pinned by digest, so a check reruns against the same R: a tag can be pushed
 * again. Tests' "Golden statistics, checked with R" job pulls this very name.
 */
export const R_IMAGE =
  'rocker/r-ver:4.4.1@sha256:78cb94ce2db23aaaf7b546450fcf70b5a3f2ace5a9b5fa1f87217da329211312';

/** A value as `units / 10^scale`. */
interface Fixed {
  units: bigint;
  scale: number;
}

/** A pathway's stable id, whose species code names its species' hierarchy. */
const STABLE_ID = /^R-([A-Z]{3})-\d+$/;
const notStableId = (stId: string) =>
  `stId ${JSON.stringify(stId)} is not a pathway's stable id (R-XXX-123)`;

/**
 * The species' hierarchy a pathway lies in, by its stable id's species code
 * (above). Anything not a pathway's stable id is refused: its hierarchy, and
 * so its BH list, cannot be told.
 */
export function hierarchyOf(stId: string): string {
  const code = STABLE_ID.exec(stId)?.[1];
  if (code === undefined) throw new Error(notStableId(stId));
  return code;
}

/** One input row: a pathway's n, p and k in one case and resource. */
interface Row {
  case: string;
  stId: string;
  resource: string;
  n: number;
  pHex: string;
  k: number;
}

/** A golden row: an input row and its statistics, as written. */
interface GoldenRow extends Row {
  pValue: string;
  fdr: string;
  note: '' | 'underflow';
}

const ONE: Fixed = { units: 1n, scale: 0 };
const ZERO: Fixed = { units: 0n, scale: 0 };
/** Guard digits on BH's p * m / rank, so its division adds no error at 80 digits. */
const GUARD = 20;

const pow10 = (digits: number) => 10n ** BigInt(digits);

/**
 * A Java `Double.toHexString` (`0x1.fd831c1cdbed1p-11`, `0x0.0p0`) as the exact
 * fraction `num / 2^shift`. Anything else is refused, decimal text included:
 * a decimal is not the double Java used, and the tail at the 26th digit
 * depends on every bit of p. Only what toHexString writes is read: a normal
 * double `0x1.` with at most 13 hex digits (52 bits) and an exponent in
 * [-1022, 1023], a subnormal `0x0.…p-1022`, or zero; an exponent like
 * `p-99999999` would otherwise make a 2^99999999 denominator.
 */
export function parseHexDouble(text: string): { num: bigint; shift: number } {
  const match = /^0x(?:1\.([0-9a-f]{1,13})p(-?\d{1,4})|0\.([0-9a-f]{1,13})p-1022|0\.0p0)$/i.exec(
    text
  );
  const [, normal, power = '0', subnormal] = match ?? [];
  const exponent = Number(power);
  if (!match || exponent < -1022 || exponent > 1023)
    throw new Error(`p_hex ${JSON.stringify(text)} is not a hexadecimal double`);
  const fraction = normal ?? subnormal;
  if (fraction === undefined) return { num: 0n, shift: 0 };
  const num = BigInt(`0x${normal === undefined ? '0' : '1'}${fraction}`);
  const shift = (normal === undefined ? 1022 : -exponent) + 4 * fraction.length;
  return shift <= 0 ? { num: num << BigInt(-shift), shift: 0 } : { num, shift };
}

/** n choose k, exactly. */
function choose(n: number, k: number): bigint {
  const r = Math.min(k, n - k);
  let c = 1n;
  for (let i = 0; i < r; i++) c = (c * BigInt(n - i)) / BigInt(i + 1);
  return c;
}

/**
 * P(X >= k) for X ~ Binomial(n, p), p = num / 2^shift, to 80 significant
 * digits. Arguments are validated by readRows.
 */
export function upperTail(n: number, k: number, p: { num: bigint; shift: number }): Fixed {
  if (k === 0) return ONE;
  const den = 1n << BigInt(p.shift);
  const q = den - p.num;
  if (p.num === 0n) return ZERO;
  if (q === 0n) return ONE;
  const N = BigInt(n);
  const above = BigInt(k) * den > N * p.num;
  const first = above ? k : k - 1;
  // The first term, exactly: C(n, j) p^j q^(n-j) / 2^(shift n).
  const exact = choose(n, first) * p.num ** BigInt(first) * q ** BigInt(n - first);
  const bits = p.shift * n;
  // Above the mean the answer is about this term, however small: scale it to
  // 80 significant digits. At or below, the answer is at least a half, so
  // 80 decimal places are 80 significant digits.
  const below = bits - exact.toString(16).length * 4;
  const scale = above ? DIGITS + Math.max(0, Math.ceil(below * Math.log10(2))) + 2 : DIGITS + 2;
  let term = (exact * pow10(scale)) >> BigInt(bits);
  let sum = term;
  if (above) {
    // Past the mode, so the terms only fall; one that is 0 at this scale ends it.
    for (let j = first; j < n && term > 0n; j++) {
      term = (term * BigInt(n - j) * p.num) / (BigInt(j + 1) * q);
      sum += term;
    }
    return { units: sum, scale };
  }
  for (let j = first; j > 0 && term > 0n; j--) {
    term = (term * BigInt(j) * q) / (BigInt(n - j + 1) * p.num);
    sum += term;
  }
  return { units: pow10(scale) - sum, scale };
}

function compareFixed(a: Fixed, b: Fixed): number {
  const s = Math.max(a.scale, b.scale);
  const x = a.units * pow10(s - a.scale);
  const y = b.units * pow10(s - b.scale);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** A pathway's p-value in one list, and the FDR BH gives it there. */
interface Entry {
  row: Row;
  pValue: Fixed;
  fdr: Fixed;
}

/**
 * Benjamini-Hochberg over one list, as R's p.adjust(p, "BH"): sorted
 * ascending, each min(1, min over ranks r >= its own of p(r) * m / r). Tied
 * values get the same FDR whatever their order.
 */
function benjaminiHochberg(list: Entry[]): void {
  const m = BigInt(list.length);
  const descending = [...list].sort((a, b) => compareFixed(b.pValue, a.pValue));
  let running = ONE;
  descending.forEach((entry, i) => {
    const rank = BigInt(list.length - i);
    // m / rank is not a whole number: Java's int division here was #1492's first bug.
    const candidate = {
      units: (entry.pValue.units * m * pow10(GUARD)) / rank,
      scale: entry.pValue.scale + GUARD,
    };
    if (compareFixed(candidate, running) < 0) running = candidate;
    entry.fdr = running;
  });
}

/**
 * A value in Python's `{:.25E}` form, as the trials wrote golden:
 * `5.5210497924218351820768499E-23`. Rounded half up.
 */
export function scientific(value: Fixed, digits = PRINTED): string {
  if (value.units === 0n) return `0.${'0'.repeat(digits - 1)}E+0`;
  let text = value.units.toString();
  let exponent = text.length - 1 - value.scale;
  if (text.length > digits) {
    let head = BigInt(text.slice(0, digits));
    if (text.charCodeAt(digits) >= '5'.charCodeAt(0)) head += 1n;
    text = head.toString();
    if (text.length > digits) {
      text = text.slice(0, digits);
      exponent += 1;
    }
  } else text = text.padEnd(digits, '0');
  const sign = exponent < 0 ? '-' : '+';
  return `${text[0]}.${text.slice(1)}E${sign}${Math.abs(exponent)}`;
}

const COLUMNS = ['case', 'stId', 'resource', 'n', 'p_hex', 'k'] as const;

/**
 * Input rows by column name, read by the replay's one TSV reader (tsv.ts).
 * Every row needs every column: a missing n, p or k would otherwise become a
 * golden value for a question nobody asked. p is in [0, 1] and k <= n. A
 * pathway given twice in a case and resource (Java's routes) is one entry if
 * its n, p and k agree, and refused if not.
 */
export function readRows(tsv: string): Row[] {
  const rows = readTsv(tsv, {
    what: 'rows',
    columns: COLUMNS,
    key: ['case', 'stId', 'resource'],
    duplicates: 'once-if-equal',
  });
  return rows.map(({ line, cells }) => {
    const { case: caseId = '', stId = '', resource = '', n = '', p_hex: pHex = '', k = '' } = cells;
    const where = `rows line ${line}`;
    if (!STABLE_ID.test(stId)) throw new Error(`${where}: ${notStableId(stId)}`);
    if (!/^\d+$/.test(n) || !/^\d+$/.test(k))
      throw new Error(`${where}: n and k must be whole numbers`);
    const p = parseHexDouble(pHex);
    if (p.num > 1n << BigInt(p.shift)) throw new Error(`${where}: p ${pHex} is outside [0, 1]`);
    const row: Row = { case: caseId, stId, resource, n: Number(n), pHex, k: Number(k) };
    if (!Number.isSafeInteger(row.n)) throw new Error(`${where}: n (${n}) is too large`);
    if (row.k > row.n) throw new Error(`${where}: k (${k}) is more than n (${n})`);
    return row;
  });
}

/**
 * The p-value Java's test gives a row (`MathUtilities.calculatePValue`, its
 * edge rules kept by T015): 0 for a ratio of 1 (`if (ratio == 1.d) return
 * 0d`), where the tail itself is 1; and k = 0 taken as k = 1 (`success = 1`),
 * where P(X >= 0) is 1, which past the trials (n = 0) is 0.
 */
function pValueOf(row: Row): Fixed {
  const p = parseHexDouble(row.pHex);
  if (p.num === 1n << BigInt(p.shift)) return ZERO;
  const success = row.k === 0 ? 1 : row.k;
  if (success > row.n) return ZERO;
  return upperTail(row.n, success, p);
}

/**
 * Holds the rows to the rule golden's lists rest on (hierarchyOf), from the
 * dump's routes (`stId`, `route`, its stable ids from the top-level pathway
 * down): each row's pathway has a route, and every route of it starts at a
 * top-level pathway of its own species code. A later release whose pathway
 * has a child of another species fails here, rather than giving that
 * pathway's FDR from the wrong list.
 */
export function checkHierarchies(rows: readonly Row[], routesTsv: string): void {
  const tops = new Map<string, Set<string>>();
  for (const { line, cells } of readTsv(routesTsv, {
    what: 'routes',
    columns: ['stId', 'route'],
    key: ['stId', 'route'],
  })) {
    const { stId = '', route = '' } = cells;
    const top = route.split('/')[0] ?? '';
    const last = route.split('/').at(-1);
    if (last !== stId)
      throw new Error(`routes line ${line}: route ${route} does not end at ${stId}`);
    if (!STABLE_ID.test(top)) throw new Error(`routes line ${line}: ${notStableId(top)}`);
    tops.set(stId, (tops.get(stId) ?? new Set()).add(top));
  }
  const refused: string[] = [];
  for (const stId of new Set(rows.map((row) => row.stId))) {
    const own = hierarchyOf(stId);
    const from = tops.get(stId);
    if (!from) refused.push(`${stId} has no route`);
    else
      for (const top of from)
        if (hierarchyOf(top) !== own)
          refused.push(`${stId} lies under ${top}, in another species' hierarchy`);
  }
  if (refused.length)
    throw new Error(
      `${refused.length} pathways break golden's hierarchy rule: ${refused.slice(0, 5).join('; ')}`
    );
}

/**
 * Golden rows for the input rows, in their order, each list's FDRs over its
 * own pathways: one list per case, resource and species' hierarchy.
 */
export function golden(rows: Row[]): GoldenRow[] {
  const entries: Entry[] = rows.map((row) => ({ row, pValue: pValueOf(row), fdr: ONE }));
  const lists = new Map<string, Entry[]>();
  for (const entry of entries) {
    const { case: caseId, resource, stId } = entry.row;
    const key = `${caseId}\t${resource}\t${hierarchyOf(stId)}`;
    const list = lists.get(key);
    if (list) list.push(entry);
    else lists.set(key, [entry]);
  }
  for (const list of lists.values()) benjaminiHochberg(list);
  return entries.map(({ row, pValue, fdr }) => {
    const written = scientific(pValue);
    // Below compare's floor a value is not compared, and reads as 0 once it underflows a double.
    const note = Number(written) < FLOOR ? 'underflow' : '';
    return { ...row, pValue: written, fdr: scientific(fdr), note };
  });
}

/** The golden file (data-model.md, "Golden row"), as compare.ts's readGolden reads it. */
export function goldenTsv(rows: GoldenRow[]): string {
  const head = ['case', 'stId', 'resource', 'n', 'p_hex', 'k', 'pValue', 'fdr', 'note'];
  // Sorted by case, pathway and list: a golden file made from one whole run and
  // one pasted from several runs are the same file (T008's review).
  const key = (r: GoldenRow) => `${r.case}\t${r.stId}\t${r.resource}`;
  const sorted = [...rows].sort((x, y) => byText(key(x), key(y)));
  const lines = sorted.map((r) =>
    [r.case, r.stId, r.resource, r.n, r.pHex, r.k, r.pValue, r.fdr, r.note].join('\t')
  );
  return `${[head.join('\t'), ...lines].join('\n')}\n`;
}

/** R's exit when rows differ: R's own errors exit 1, and are not differences. */
const R_DIFFERS = 4;

/**
 * The cross-check: R's pbinom (TOMS 708, double precision) for each p-value
 * (Java's rules: 0 for a ratio of 1, k = 0 taken as 1), and p.adjust(.., "BH") over each (case,
 * resource, species' hierarchy) group of golden p-values for each FDR, the
 * hierarchy the stable id's species code (`R-MMU-…`, characters 3 to 5, as
 * hierarchyOf reads it), both within 1e-12 relative; a pair both below 1e-300 is not
 * compared, as compare.ts does. A cell R cannot read (NA) is a difference:
 * written as !(d <= tolerance) it was NA, which which() drops, and the row
 * passed. Golden arrives on stdin.
 */
const R_CHECK = `
g <- read.delim(file("stdin"), colClasses = "character", quote = "", na.strings = character(0))
p <- as.numeric(g$p_hex); n <- as.numeric(g$n); k <- as.numeric(g$k)
gp <- as.numeric(g$pValue); gf <- as.numeric(g$fdr)
s <- ifelse(k == 0, 1, k)
rp <- ifelse(p == 1, 0, pbinom(s - 1, n, p, lower.tail = FALSE))
rf <- ave(gp, g$case, g$resource, substr(g$stId, 3, 5), FUN = function(x) p.adjust(x, "BH"))
rel <- function(a, b) { m <- pmax(abs(a), abs(b)); ifelse(m < ${FLOOR}, 0, abs(a - b) / m) }
dp <- rel(rp, gp); df <- rel(rf, gf)
bad <- which(is.na(dp) | is.na(df) | dp > ${R_TOLERANCE} | df > ${R_TOLERANCE})
cat(sprintf("rows %d; pbinom against pValue: max rel %.3g; p.adjust against fdr: max rel %.3g\\n", nrow(g), max(dp, na.rm = TRUE), max(df, na.rm = TRUE)))
for (i in head(bad, 20)) cat(sprintf("DIFFER %s %s %s: pValue %.3g fdr %.3g\\n", g$case[i], g$stId[i], g$resource[i], dp[i], df[i]))
cat(sprintf("rows over ${R_TOLERANCE} or unreadable: %d\\n", length(bad)))
quit(status = if (length(bad) > 0) ${R_DIFFERS} else 0)
`;

/** What the R check said: whether every row passed, and its report. */
interface RCheck {
  passed: boolean;
  report: string;
}

/**
 * Runs R_CHECK on a golden file in R_IMAGE, with no network and nothing
 * mounted. R failing to run at all (no docker, no image) is an error, not a
 * difference.
 */
export function checkWithR(goldenText: string): RCheck {
  const run = spawnSync(
    'docker',
    ['run', '--rm', '-i', '--network', 'none', R_IMAGE, 'Rscript', '-e', R_CHECK],
    { input: goldenText, encoding: 'utf8', maxBuffer: 1 << 24 }
  );
  if (run.error) throw run.error;
  const report = `${run.stdout}${run.stderr}`.trim();
  if (run.status !== 0 && run.status !== R_DIFFERS)
    throw new Error(`the R check did not run (exit ${run.status}): ${report}`);
  return { passed: run.status === 0, report };
}

// Started directly rather than imported by a test (by its real path).
if (isEntry(import.meta.url)) {
  const usage: () => never = () => {
    console.error(
      'usage: golden.ts --from ROWS.tsv --out GOLDEN.tsv [--routes ROUTES.tsv] [--check-with-r]'
    );
    process.exit(3);
  };
  // Strict, as compare.ts: an unknown flag, one that takes a value given none,
  // or one given twice, is misuse.
  let parsed;
  try {
    parsed = parseArgs({
      tokens: true,
      options: {
        from: { type: 'string' },
        out: { type: 'string' },
        routes: { type: 'string' },
        'check-with-r': { type: 'boolean', default: false },
      },
    });
  } catch {
    usage();
  }
  if (repeated(parsed.tokens)) usage();
  const { from, out, routes, 'check-with-r': withR } = parsed.values;
  if (!from || !out || routes === '') usage();
  try {
    const input = readRows(readFileSync(from, 'utf8'));
    if (routes !== undefined) checkHierarchies(input, readFileSync(routes, 'utf8'));
    const rows = golden(input);
    const text = goldenTsv(rows);
    if (withR) {
      const check = checkWithR(text);
      console.log(check.report);
      if (!check.passed) {
        console.error(`golden.ts: the R check differs; ${out} not written`);
        process.exit(1);
      }
    }
    writeFileSync(out, text);
    const lists = new Set(rows.map((r) => `${r.case} ${r.resource} ${hierarchyOf(r.stId)}`));
    const underflows = rows.filter((r) => r.note === 'underflow').length;
    console.log(`${rows.length} rows in ${lists.size} lists (${underflows} underflow) -> ${out}`);
  } catch (error) {
    console.error(`golden.ts: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}
