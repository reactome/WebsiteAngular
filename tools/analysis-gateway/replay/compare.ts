#!/usr/bin/env node
/**
 * The comparison rules of spec 040 (research R2), one function each, by which
 * two AnalysisService answers, or an answer and golden, are judged. The replay
 * (contracts/replay-harness.md) applies them to every case; this script
 * applies them to one pair of saved answers.
 *
 * - exactFields: everything but the floats, ratios, `llp` and the token is
 *   equal, the pathway set (by stable id) first.
 * - ratioBits: entity, interactor and reaction ratios are bit-equal.
 * - againstGolden: p-values and FDRs within 1e-10 relative of golden, pairs
 *   both below 1e-300 ignored.
 * - crossings: no pathway on a different side of 0.05 (a gate against golden;
 *   reported between the sides).
 * - expressionValues: `exp` averages within 1e-12 relative between the sides.
 * - tieGroups: within each run of equal p-values, the same set of pathways.
 *   The strict order is information only (strictOrder).
 * - llpRule: `llp` if any of the pathway's routes in the hierarchy is, never
 *   against the other side.
 * - csvRows: the CSV header and rows equal, numbers as values.
 * - decompressed: `result.json.gz` read as the JSON it holds, then judged as
 *   a token's answer.
 * - statusAndType: status and content type equal.
 * - tokenFormat: each side's token is analysis-core's (never compared: each
 *   side mints its own).
 *
 * floatSummary is the information R2 asks for beside them: how many values
 * are bit-equal, how many within 1e-12, and the largest difference.
 *
 * Usage:
 *   node tools/analysis-gateway/replay/compare.ts A.json B.json|golden.tsv [--case ID] [--tolerance 1e-10]
 *   node tools/analysis-gateway/replay/compare.ts A.csv B.csv
 * A JSON answer may be gzipped (`result.json.gz`). Exit: 0 pass;
 * 1 differences; 2 errors or nothing compared; 3 usage.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { isEntry } from '../../../scripts/is-entry.mjs';

/** A parsed JSON value. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** One thing a rule found: the rule, where, and each side's value. */
export interface Difference {
  rule: string;
  at: string;
  a?: Json | undefined;
  b?: Json | undefined;
}

/** The gate R2 sets for p-values and FDRs against golden, relative. */
export const GOLDEN_TOLERANCE = 1e-10;
/** Below this on both sides a pair is not compared: the tail has underflowed. */
export const FLOOR = 1e-300;
/** The threshold a reader acts on. */
export const SIGNIFICANCE = 0.05;
/** Expression averages between the sides, and the "within" share of floatSummary. */
export const SIDES_TOLERANCE = 1e-12;

const isObject = (value: Json | undefined): value is { [key: string]: Json } =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The relative difference of two numbers: 0 when equal, else |a - b| over the larger magnitude. */
export function relative(a: number, b: number): number {
  if (a === b) return 0;
  return Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b));
}

/** A double's 64 bits, so that bit-equality is what is compared, -0 and NaN included. */
function bitsOf(value: number): bigint {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  return view.getBigUint64(0);
}

// ---------------------------------------------------------------------------
// An answer as its leaves

/**
 * The key an array's element is known by: its `stId` (pathways, reactions),
 * else its `resource` (per-resource statistics), when every element has one;
 * else its index. Keyed, a list compares by membership, not by position, so
 * a pathway out of place is a tie-order question, not a hundred differences.
 */
function keysOf(items: Json[]): string[] {
  for (const field of ['stId', 'resource']) {
    const keys = items.map((item) =>
      isObject(item) && typeof item[field] === 'string' ? item[field] : undefined
    );
    if (keys.every((key) => key !== undefined)) {
      const seen = new Map<string, number>();
      return keys.map((key) => {
        const n = (seen.get(key) ?? 0) + 1;
        seen.set(key, n);
        return n === 1 ? key : `${key}#${n}`;
      });
    }
  }
  return items.map((_, i) => String(i));
}

/**
 * Every leaf of an answer by its path, `pathways[R-HSA-…].entities.pValue`.
 * A keyed element is a leaf of its own too, holding its key, so an element
 * missing on one side is one difference rather than one per field. An empty
 * list or object is a leaf, so `[]` against a missing field is seen.
 */
export function leaves(value: Json, at = '', into = new Map<string, Json>()): Map<string, Json> {
  if (Array.isArray(value)) {
    if (value.length === 0) into.set(at, []);
    const keys = keysOf(value);
    const keyed = keys.some((key, i) => key !== String(i));
    value.forEach((item, i) => {
      const path = `${at}[${keys[i] ?? i}]`;
      if (keyed) into.set(path, keys[i] ?? i);
      leaves(item, path, into);
    });
  } else if (isObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) into.set(at, {});
    for (const [key, item] of entries) leaves(item, at ? `${at}.${key}` : key, into);
  } else into.set(at, value);
  return into;
}

/** Which rule judges a leaf, by the name of the field it is in. */
type Kind = 'exact' | 'ratio' | 'float' | 'expression' | 'llp' | 'token';

function kindOf(path: string): Kind {
  if (/(^|\.)exp(\[|$)/.test(path)) return 'expression';
  const field = /(?:^|\.)([^.[\]]+)(?:\[[^\]]*\])*$/.exec(path)?.[1] ?? '';
  if (field === 'token') return 'token';
  if (field === 'llp') return 'llp';
  if (/ratio$/i.test(field)) return 'ratio';
  if (/(pvalue|fdr)$/i.test(field)) return 'float';
  return 'exact';
}

/**
 * The leaves of one kind on either side, as [path, a, b]. A leaf under a
 * keyed element missing on one side is left out: exactFields reports the
 * element once.
 */
function pairs(a: Json, b: Json, kind: Kind): [string, Json | undefined, Json | undefined][] {
  const left = leaves(a);
  const right = leaves(b);
  const missing = [...left.keys(), ...right.keys()].filter(
    (path) => /\]$/.test(path) && left.has(path) !== right.has(path)
  );
  const under = (path: string) => missing.some((m) => path !== m && path.startsWith(m));
  const paths = new Set([...left.keys(), ...right.keys()]);
  return [...paths]
    .filter((path) => kindOf(path) === kind && !under(path))
    .sort()
    .map((path) => [path, left.get(path), right.get(path)]);
}

// ---------------------------------------------------------------------------
// The rules

/**
 * R2 "Equal": status aside, every field but the floats, ratios, `llp` and the
 * token -- the not-found count and list, `pathwaysFound`, the pathway set,
 * every count, `name`, `species`, `inDisease`, `dbId`, the summaries, the
 * warnings. A token's answer and a decompressed `result.json.gz` alike.
 */
export function exactFields(a: Json, b: Json): Difference[] {
  return pairs(a, b, 'exact')
    .filter(([, x, y]) => JSON.stringify(x) !== JSON.stringify(y))
    .map(([at, x, y]) => ({ rule: 'exact', at, a: x, b: y }));
}

/** R2: entity, interactor and reaction ratios bit-equal, both sides reading the same release. */
export function ratioBits(a: Json, b: Json): Difference[] {
  return pairs(a, b, 'ratio')
    .filter(([, x, y]) =>
      typeof x === 'number' && typeof y === 'number' ? bitsOf(x) !== bitsOf(y) : x !== y
    )
    .map(([at, x, y]) => ({ rule: 'ratio', at, a: x, b: y }));
}

/** R2: `exp` averages within 1e-12 relative between the sides (the same doubles, summed in another order). */
export function expressionValues(a: Json, b: Json, tolerance = SIDES_TOLERANCE): Difference[] {
  return pairs(a, b, 'expression')
    .filter(([, x, y]) =>
      typeof x === 'number' && typeof y === 'number'
        ? relative(x, y) > tolerance
        : JSON.stringify(x) !== JSON.stringify(y)
    )
    .map(([at, x, y]) => ({ rule: 'expression', at, a: x, b: y }));
}

/** One pathway's p-value and FDR for one resource. */
export interface Statistic {
  pValue: number;
  fdr: number;
}

/** p-values and FDRs by `<stId> <resource>`, from an answer or from golden. */
export type Statistics = Map<string, Statistic>;

/** An answer's pathways in its order, each by its stable id; what has none is not a pathway. */
function pathwaysOf(answer: Json): { stId: string; pathway: { [key: string]: Json } }[] {
  const pathways = isObject(answer) ? answer['pathways'] : undefined;
  if (!Array.isArray(pathways)) return [];
  return pathways.flatMap((pathway) =>
    isObject(pathway) && typeof pathway['stId'] === 'string'
      ? [{ stId: pathway['stId'], pathway }]
      : []
  );
}

/**
 * The p-values and FDRs an answer holds, by pathway and resource: a token's
 * answer has one resource per pathway (`entities`), a stored result
 * (`result.json`) each resource's (`data.statistics`).
 */
export function statisticsOf(answer: Json): Statistics {
  const found: Statistics = new Map();
  const add = (stId: string, row: Json | undefined, p: string, f: string) => {
    if (!isObject(row)) return;
    const resource = row['resource'];
    const pValue = row[p];
    const fdr = row[f];
    if (typeof resource === 'string' && typeof pValue === 'number' && typeof fdr === 'number')
      found.set(`${stId} ${resource}`, { pValue, fdr });
  };
  for (const { stId, pathway } of pathwaysOf(answer)) {
    add(stId, pathway['entities'], 'pValue', 'fdr');
    const data = pathway['data'];
    const rows = isObject(data) ? data['statistics'] : undefined;
    if (Array.isArray(rows))
      for (const row of rows) add(stId, row, 'entitiesPValue', 'entitiesFDR');
  }
  return found;
}

/**
 * Golden rows (data-model.md, "Golden row") as Statistics: columns `case`,
 * `stId`, `resource`, `pValue`, `fdr` by name, one case's rows. With no case
 * named, the file must hold only one.
 */
export function readGolden(tsv: string, caseId?: string): Statistics {
  const [head = '', ...lines] = tsv.trimEnd().split('\n');
  const columns = head.split('\t');
  const column = (name: string) => {
    const at = columns.indexOf(name);
    if (at === -1) throw new Error(`golden has no column ${name}`);
    return at;
  };
  const [c, s, r, p, f] = ['case', 'stId', 'resource', 'pValue', 'fdr'].map(column);
  const rows = lines.map((line) => line.split('\t'));
  const cases = new Set(rows.map((row) => row[c ?? 0]));
  if (caseId === undefined && cases.size > 1)
    throw new Error(`golden holds ${cases.size} cases: name one with --case`);
  const golden: Statistics = new Map();
  for (const row of rows) {
    if (caseId !== undefined && row[c ?? 0] !== caseId) continue;
    golden.set(`${row[s ?? 0]} ${row[r ?? 0]}`, {
      pValue: Number(row[p ?? 0]),
      fdr: Number(row[f ?? 0]),
    });
  }
  return golden;
}

/** The resources an answer reports statistics for: golden's other resources are not its to answer. */
function resourcesOf(statistics: Statistics): Set<string> {
  return new Set([...statistics.keys()].map((key) => key.slice(key.indexOf(' ') + 1)));
}

/**
 * R2: each p-value and FDR within `tolerance` relative of golden, a pair both
 * below 1e-300 ignored. A pathway golden has and the answer not, or the
 * reverse, is a difference: golden is made from the same case.
 */
export function againstGolden(
  answer: Statistics,
  golden: Statistics,
  tolerance = GOLDEN_TOLERANCE
): Difference[] {
  const found: Difference[] = [];
  const resources = resourcesOf(answer);
  for (const key of golden.keys()) {
    if (!resources.has(key.slice(key.indexOf(' ') + 1))) continue;
    if (!answer.has(key)) found.push({ rule: 'golden', at: key, b: 'in golden only' });
  }
  for (const [key, mine] of answer) {
    const theirs = golden.get(key);
    if (!theirs) {
      found.push({ rule: 'golden', at: key, a: 'not in golden' });
      continue;
    }
    for (const field of ['pValue', 'fdr'] as const) {
      const x = mine[field];
      const y = theirs[field];
      if (x < FLOOR && y < FLOOR) continue;
      if (relative(x, y) > tolerance)
        found.push({ rule: 'golden', at: `${key} ${field}`, a: x, b: y });
    }
  }
  return found;
}

/**
 * R2: a pathway whose p-value or FDR is on a different side of 0.05 on the two
 * sides. Against golden each one fails; between two services each is reported.
 */
export function crossings(a: Statistics, b: Statistics): Difference[] {
  const found: Difference[] = [];
  for (const [key, mine] of a) {
    const theirs = b.get(key);
    if (!theirs) continue;
    for (const field of ['pValue', 'fdr'] as const)
      if (mine[field] < SIGNIFICANCE !== theirs[field] < SIGNIFICANCE)
        found.push({ rule: 'crossing', at: `${key} ${field}`, a: mine[field], b: theirs[field] });
  }
  return found;
}

/** What R2 reports of the floats beside the gates: how many, how many bit-equal, within 1e-12, and the largest difference. */
export interface FloatSummary {
  count: number;
  bitEqual: number;
  within: number;
  max: number;
  maxAt: string;
}

/** floatSummary over the p-values and FDRs the two hold in common, pairs both below 1e-300 counted as within. */
export function floatSummary(a: Statistics, b: Statistics): FloatSummary {
  const summary: FloatSummary = { count: 0, bitEqual: 0, within: 0, max: 0, maxAt: '' };
  for (const [key, mine] of a) {
    const theirs = b.get(key);
    if (!theirs) continue;
    for (const field of ['pValue', 'fdr'] as const) {
      const x = mine[field];
      const y = theirs[field];
      summary.count++;
      if (bitsOf(x) === bitsOf(y)) summary.bitEqual++;
      const difference = x < FLOOR && y < FLOOR ? 0 : relative(x, y);
      if (difference <= SIDES_TOLERANCE) summary.within++;
      if (difference > summary.max)
        Object.assign(summary, { max: difference, maxAt: `${key} ${field}` });
    }
  }
  return summary;
}

/**
 * An answer's pathways in its order, cut into runs of equal p-value (as the
 * answer reports it, for `resource`), each run's members sorted.
 */
function runsOf(answer: Json, resource: string): string[][] {
  const statistics = statisticsOf(answer);
  const runs: string[][] = [];
  let last: number | undefined;
  for (const { stId, pathway } of pathwaysOf(answer)) {
    const pValue =
      statistics.get(`${stId} ${resource}`)?.pValue ??
      (isObject(pathway['entities']) ? pathway['entities']['pValue'] : undefined);
    const run = runs.at(-1);
    if (run && pValue === last) run.push(stId);
    else runs.push([stId]);
    last = typeof pValue === 'number' ? pValue : undefined;
  }
  return runs.map((run) => run.sort());
}

/**
 * R2: the pathways in order, within each run of equal p-values the same set.
 * Java orders a tie by a HashSet's order, so the order within a run is not
 * judged (strictOrder reports it).
 */
export function tieGroups(a: Json, b: Json, resource = 'TOTAL'): Difference[] {
  const left = runsOf(a, resource);
  const right = runsOf(b, resource);
  const found: Difference[] = [];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const x = left[i]?.join(' ');
    const y = right[i]?.join(' ');
    if (x !== y) found.push({ rule: 'ties', at: `run ${i + 1}`, a: x, b: y });
  }
  return found;
}

/** Information only: whether the two list their pathways in the very same order. */
export function strictOrder(a: Json, b: Json): boolean {
  const order = (answer: Json) => pathwaysOf(answer).map(({ stId }) => stId);
  return JSON.stringify(order(a)) === JSON.stringify(order(b));
}

/**
 * R2: a pathway is `llp` if any of its routes in the release's hierarchy is
 * (`routes`: each pathway's routes' flags), judged against that rule, never
 * against the other side. A pathway the hierarchy does not hold is a
 * difference too.
 */
export function llpRule(
  answer: Json,
  routes: ReadonlyMap<string, readonly boolean[]>
): Difference[] {
  const found: Difference[] = [];
  for (const { stId, pathway } of pathwaysOf(answer)) {
    const flags = routes.get(stId);
    const expected = flags ? flags.some(Boolean) : 'not in the hierarchy';
    if (pathway['llp'] !== expected)
      found.push({
        rule: 'llp',
        at: `pathways[${stId}].llp`,
        a: pathway['llp'] ?? null,
        b: expected,
      });
  }
  return found;
}

/** RFC 4180 CSV, as analysis-service writes it: quoted cells may hold commas, quotes and line breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) rows.push([...row, cell]);
  return rows;
}

const numeric = (cell: string) => cell.trim() !== '' && Number.isFinite(Number(cell));

/**
 * R2: the CSV header equal, and its rows by their first cell (the pathway or
 * identifier), each cell equal: numbers as values (`1.0E-4` is `0.0001`),
 * text as it is. The p-value and FDR columns are the floats the JSON holds,
 * and are judged by the float rules, not here.
 */
export function csvRows(a: string, b: string): Difference[] {
  const [headA = [], ...rowsA] = parseCsv(a);
  const [headB = [], ...rowsB] = parseCsv(b);
  const found: Difference[] = [];
  if (headA.join(',') !== headB.join(','))
    return [{ rule: 'csv', at: 'header', a: headA.join(','), b: headB.join(',') }];
  const floats = new Set(
    headA.flatMap((name, i) => (/(pvalue|fdr)$/i.test(name.trim()) ? [i] : []))
  );
  const byKey = (rows: string[][]) => new Map(rows.map((row) => [row[0] ?? '', row]));
  const left = byKey(rowsA);
  const right = byKey(rowsB);
  for (const key of new Set([...left.keys(), ...right.keys()])) {
    const x = left.get(key);
    const y = right.get(key);
    if (!x || !y) {
      found.push({
        rule: 'csv',
        at: `row ${key}`,
        a: x ? 'present' : 'missing',
        b: y ? 'present' : 'missing',
      });
      continue;
    }
    headA.forEach((name, i) => {
      if (floats.has(i)) return;
      const p = x[i] ?? '';
      const q = y[i] ?? '';
      const same = numeric(p) && numeric(q) ? Number(p) === Number(q) : p === q;
      if (!same) found.push({ rule: 'csv', at: `row ${key} ${name}`, a: p, b: q });
    });
  }
  return found;
}

/**
 * R2: `result.json.gz` decompressed, then judged as the token's answer: the
 * gzip header (a time, the writer's OS) is not part of the answer.
 */
export function decompressed(body: Uint8Array): Json {
  return JSON.parse(gunzipSync(body).toString('utf8')) as Json;
}

/** One answer's status and content type, as sent. */
export interface Exchange {
  status: number;
  contentType: string | undefined;
}

/** R2: status and content type equal, the content type exactly as sent. */
export function statusAndType(a: Exchange, b: Exchange): Difference[] {
  const found: Difference[] = [];
  if (a.status !== b.status) found.push({ rule: 'status', at: 'status', a: a.status, b: b.status });
  if (a.contentType !== b.contentType)
    found.push({
      rule: 'content type',
      at: 'content-type',
      a: a.contentType ?? null,
      b: b.contentType ?? null,
    });
  return found;
}

/**
 * R2: the token is not compared, but its format is checked: analysis-core's
 * Tokenizer, a name `yyyyMMddHHmmss_<n>` Base64-encoded, URL-encoded as
 * analysis-service hands it out.
 */
export function tokenFormat(token: string): Difference[] {
  let text = token;
  try {
    for (
      let decoded = decodeURIComponent(text);
      decoded !== text;
      decoded = decodeURIComponent(text)
    )
      text = decoded;
  } catch {
    return [{ rule: 'token', at: 'token', a: token, b: 'URL-encoded' }];
  }
  const name = /^[A-Za-z0-9+/]+={0,2}$/.test(text)
    ? Buffer.from(text, 'base64').toString('utf8')
    : '';
  return /^\d{14}_\d+$/.test(name)
    ? []
    : [{ rule: 'token', at: 'token', a: token, b: 'yyyyMMddHHmmss_n' }];
}

/** The token an answer carries, from its summary. */
export function tokenOf(answer: Json): string | undefined {
  const summary = isObject(answer) ? answer['summary'] : undefined;
  const token = isObject(summary) ? summary['token'] : undefined;
  return typeof token === 'string' ? token : undefined;
}

// ---------------------------------------------------------------------------
// One pair of saved answers

/** What compare makes of one pair: the gates' differences, the information, and whether anything was compared. */
export interface Comparison {
  differences: Difference[];
  information: string[];
  compared: number;
}

/** A FloatSummary as one line of the report. */
function described({ count, bitEqual, within, max, maxAt }: FloatSummary): string {
  return `${count}, bit-equal ${bitEqual}, within ${SIDES_TOLERANCE} ${within}, max ${max}${maxAt ? ` (${maxAt})` : ''}`;
}

/** A saved JSON answer, gzipped or not. */
function readAnswer(file: string): Json {
  const bytes = readFileSync(file);
  return bytes[0] === 0x1f && bytes[1] === 0x8b
    ? decompressed(bytes)
    : (JSON.parse(bytes.toString('utf8')) as Json);
}

/** Two token answers (or stored results) by every rule but `llp`, which needs the hierarchy. */
export function compareAnswers(a: Json, b: Json): Comparison {
  const tokens = [tokenOf(a), tokenOf(b)].flatMap((token) =>
    token === undefined ? [] : tokenFormat(token)
  );
  const left = statisticsOf(a);
  const right = statisticsOf(b);
  const floats = floatSummary(left, right);
  const crossed = crossings(left, right);
  return {
    differences: [
      ...exactFields(a, b),
      ...ratioBits(a, b),
      ...expressionValues(a, b),
      ...tieGroups(a, b),
      ...tokens,
    ],
    information: [
      `strict order: ${strictOrder(a, b) ? 'identical' : 'differs'}`,
      `p-values and FDRs: ${described(floats)}`,
      `0.05 crossings between the sides: ${crossed.length}${crossed.length ? ` (${crossed.map((d) => d.at).join(', ')})` : ''}`,
    ],
    compared: leaves(a).size + leaves(b).size,
  };
}

/** An answer against golden: within the tolerance, and no 0.05 crossing. */
export function compareWithGolden(
  a: Json,
  golden: Statistics,
  tolerance = GOLDEN_TOLERANCE
): Comparison {
  const mine = statisticsOf(a);
  const floats = floatSummary(mine, golden);
  return {
    differences: [...againstGolden(mine, golden, tolerance), ...crossings(mine, golden)],
    information: [`p-values and FDRs against golden: ${described(floats)}`],
    compared: floats.count,
  };
}

/** The exit code a comparison earns: 2 when nothing was compared, 1 on any difference, else 0. */
export function exitCode({ differences, compared }: Comparison): 0 | 1 | 2 {
  if (compared === 0) return 2;
  return differences.length ? 1 : 0;
}

// Started directly rather than imported by a test (by its real path).
if (isEntry(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name: string) => {
    const at = args.indexOf(`--${name}`);
    if (at === -1) return undefined;
    const value = args[at + 1];
    args.splice(at, 2);
    return value;
  };
  const usage: () => never = () => {
    console.error(
      'usage: compare.ts A.json B.json|golden.tsv [--case ID] [--tolerance 1e-10]  |  compare.ts A.csv B.csv'
    );
    process.exit(3);
  };
  const caseId = option('case');
  const tolerance = Number(option('tolerance') ?? GOLDEN_TOLERANCE);
  const [fileA, fileB] = args;
  if (args.length !== 2 || !fileA || !fileB || !(tolerance > 0)) usage();
  let comparison: Comparison;
  try {
    if (fileA.endsWith('.csv') !== fileB.endsWith('.csv')) usage();
    if (fileB.endsWith('.csv')) {
      const a = readFileSync(fileA, 'utf8');
      const b = readFileSync(fileB, 'utf8');
      comparison = {
        differences: csvRows(a, b),
        information: [],
        compared: parseCsv(a).length + parseCsv(b).length,
      };
    } else if (fileB.endsWith('.tsv'))
      comparison = compareWithGolden(
        readAnswer(fileA),
        readGolden(readFileSync(fileB, 'utf8'), caseId),
        tolerance
      );
    else comparison = compareAnswers(readAnswer(fileA), readAnswer(fileB));
  } catch (error) {
    console.error(`compare.ts: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  for (const d of comparison.differences)
    console.log(`DIFFER ${d.rule} ${d.at}: ${JSON.stringify(d.a)} | ${JSON.stringify(d.b)}`);
  for (const line of comparison.information) console.log(`info   ${line}`);
  const code = exitCode(comparison);
  console.log(['PASS', 'DIFFER', 'NOTHING COMPARED'][code]);
  process.exit(code);
}
