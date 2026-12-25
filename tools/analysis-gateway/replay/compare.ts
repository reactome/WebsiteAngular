#!/usr/bin/env node
/**
 * The comparison rules of spec 040 (research R2), one function each, by which
 * two AnalysisService answers, or an answer and golden, are judged. The replay
 * (contracts/replay-harness.md) applies them to every case; this script
 * applies them to one pair of saved answers.
 *
 * - exactFields: everything but the floats' values, ratios, `llp`, the token,
 *   the server and Spring's error `timestamp` is equal, the pathway set (by
 *   stable id) first; a float or timestamp present, absent or null on one side
 *   only is a difference here.
 * - sameStatistics: each side has a p-value and FDR for the same pathways and
 *   resources.
 * - ratioBits: entity, interactor and reaction ratios are bit-equal.
 * - againstGolden: p-values and FDRs within 1e-10 relative of golden, pairs
 *   both below 1e-300 ignored; a subset answer judged on its own rows, an
 *   importable-only one against `TOTAL-importable` (Shape).
 * - crossings: no pathway on a different side of 0.05 (a gate against golden;
 *   reported between the sides).
 * - expressionValues: `exp` averages within 1e-12 relative between the sides.
 * - tieGroups: no two pathways that both sides order strictly (their p-values
 *   differ on each side) are in opposite orders. The order within a tie, or
 *   among pathways with no p-value, is information only (strictOrder).
 * - llpRule: `llp` if any of the pathway's routes in the hierarchy is, never
 *   against the other side.
 * - csvRows: the CSV header and rows equal, numbers as values; its p-value and
 *   FDR columns read by statisticsOfCsv for the float rules.
 * - decompressed: `result.json.gz` read as the JSON it holds, then judged as
 *   a token's answer.
 * - statusAndType: status and content type equal.
 * - tokens: both sides carry a token or neither, and each is analysis-core's
 *   (never compared: each side mints its own).
 *
 * floatSummary is the information R2 asks for beside them: how many values
 * are bit-equal, how many within 1e-12, and the largest difference.
 *
 * Usage:
 *   node tools/analysis-gateway/replay/compare.ts A.json|A.csv B.json|B.csv|golden.tsv
 *     [--case ID] [--tolerance 1e-10] [--resource TOTAL] [--subset] [--importable-only]
 *     [--p-value X]
 * A JSON answer may be gzipped (`result.json.gz`); `--resource` names a CSV's
 * resource. Against golden, `--subset` says the answer holds only some of the
 * case's rows (a page, a `pValue` filter, a resource) and `--importable-only`
 * that it is an importable-only follow-up, and `--p-value X` that it is
 * filtered at X (Shape). Exit: an error exits 2 whatever else; otherwise any
 * difference exits 1; otherwise nothing compared (both sides held nothing)
 * exits 2; otherwise 0. Usage is 3: an unknown flag, one given twice or given
 * no value, a tolerance looser than 1e-10, `--resource TOTAL-importable`.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { isEntry } from '../../../scripts/is-entry.mjs';
import { repeated } from './cli.ts';
import { readTsv, type TsvShape } from './tsv.ts';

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

/**
 * Lists Java fills by iterating a hash set, whose order means nothing and a
 * Node service cannot reproduce (research R2): a pathway's found entities and
 * interactors, and an identifier's `mapsTo`. They compare as multisets,
 * duplicates counted. Every other list keeps its order: `notFound` (input
 * order), `warnings`, expression `columnNames` and `exp` (column order);
 * pathways, reactions and per-resource statistics are keyed by id instead.
 */
const UNORDERED = new Set(['entities', 'interactors', 'mapsTo']);

/** The CSV columns that hold such a list, `;`-joined. */
const UNORDERED_CSV = new Set([
  'Submitted entities found',
  'Mapped entities',
  'Found reaction identifiers',
  'Submitted entities hit interactor',
  'Interacts with',
]);

export const isObject = (value: Json | undefined): value is { [key: string]: Json } =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The relative difference of two numbers: 0 when equal, else |a - b| over the larger magnitude (NaN if either is). */
export function relative(a: number, b: number): number {
  if (a === b) return 0;
  return Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b));
}

/** A double's 64 bits, so that bit-equality is what is compared, -0 and NaN included. */
export function bitsOf(value: number): bigint {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  return view.getBigUint64(0);
}

/** The name of the field a path ends in: `entities` for `pathways[R-HSA-1].data.entities[3]`. */
const fieldOf = (path: string) => /(?:^|\.)([^.[\]]+)(?:\[[^\]]*\])*$/.exec(path)?.[1] ?? '';

// ---------------------------------------------------------------------------
// An answer as its leaves

/**
 * A value as text that does not depend on what R2 leaves aside: object keys
 * sorted, unordered lists sorted, `exp` left out (expressionValues judges it
 * within its tolerance).
 */
function canonical(value: Json, field = ''): string {
  if (Array.isArray(value)) {
    const items = value.map((item) => canonical(item));
    if (UNORDERED.has(field)) items.sort();
    return `[${items.join(',')}]`;
  }
  if (isObject(value))
    return `{${Object.keys(value)
      .filter((key) => key !== 'exp')
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key] ?? null, key)}`)
      .join(',')}}`;
  return JSON.stringify(value);
}

/** Each key once: a second occurrence gets `#2`, and so on. */
function counted(keys: string[]): string[] {
  const seen = new Map<string, number>();
  return keys.map((key) => {
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return n === 1 ? key : `${key}#${n}`;
  });
}

/**
 * The key each of a list's elements is known by: in an unordered list, its
 * content; else its `stId` (pathways, reactions) or its `resource`
 * (per-resource statistics), when every element has one; else its index.
 * Keyed, a list compares by membership, not by position, so a pathway out of
 * place is a tie-order question, not a hundred differences.
 */
function keysOf(items: Json[], field: string): string[] | undefined {
  if (UNORDERED.has(field))
    return counted(
      items.map((item) => createHash('sha256').update(canonical(item)).digest('hex').slice(0, 16))
    );
  for (const name of ['stId', 'resource']) {
    const keys = items.map((item) =>
      isObject(item) && typeof item[name] === 'string' ? item[name] : undefined
    );
    if (keys.every((key) => key !== undefined)) return counted(keys);
  }
  return undefined;
}

/**
 * Every leaf of an answer by its path, `pathways[R-HSA-…].entities.pValue`.
 * A keyed element is a leaf of its own too, holding its key (an unordered
 * list's element, its content), so an element missing on one side is one
 * difference rather than one per field. An empty list or object is a leaf,
 * so `[]` against a missing field is seen.
 */
export function leaves(value: Json, at = '', into = new Map<string, Json>()): Map<string, Json> {
  if (Array.isArray(value)) {
    if (value.length === 0) into.set(at, []);
    const field = fieldOf(at);
    const keys = keysOf(value, field);
    value.forEach((item, i) => {
      const key = keys?.[i];
      const path = `${at}[${key ?? i}]`;
      if (key !== undefined) into.set(path, UNORDERED.has(field) ? canonical(item) : key);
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
type Kind = 'exact' | 'ratio' | 'float' | 'expression' | 'llp' | 'token' | 'server' | 'volatile';

/**
 * Where an answer's server is: in its summary, or at its top for an answer
 * that is a summary (Java's AnalysisSummary, as an import is answered).
 */
const serverAt = (answer: Json) =>
  isObject(answer) && !isObject(answer['summary']) && typeof answer['token'] === 'string'
    ? 'server'
    : 'summary.server';

function kindOf(path: string, server = 'summary.server'): Kind {
  if (/(^|\.)exp(\[|$)/.test(path)) return 'expression';
  // analysis-service writes the host the request named (AnalysisHelper.getServerName).
  if (path === server) return 'server';
  // Spring Boot's error envelope says when it was written: its presence is compared, not its value.
  if (path === 'timestamp') return 'volatile';
  const field = fieldOf(path);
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
  const server = serverAt(a) === serverAt(b) ? serverAt(a) : 'summary.server';
  return [...paths]
    .filter((path) => kindOf(path, server) === kind && !under(path))
    .sort()
    .map((path) => [path, left.get(path), right.get(path)]);
}

/** A leaf's type, `missing` when absent: what a float must agree on before its value is judged. */
const typeOf = (value: Json | undefined) =>
  value === undefined ? 'missing' : value === null ? 'null' : typeof value;

// ---------------------------------------------------------------------------
// The rules

/**
 * R2 "Equal": status aside, every field but the floats' values, ratios, `llp`,
 * the token, the server and Spring's error `timestamp` -- the not-found count
 * and list, `pathwaysFound`, the pathway set, every count, `name`, `species`,
 * `inDisease`, `dbId`, the summaries, the warnings. A p-value or FDR must be on both sides and of one
 * type: its value is the float rules', its presence is this one's, and so is
 * the timestamp's. A token's answer and a decompressed `result.json.gz` alike.
 */
export function exactFields(a: Json, b: Json): Difference[] {
  const values = pairs(a, b, 'exact').filter(([, x, y]) => JSON.stringify(x) !== JSON.stringify(y));
  const typed = (kind: Kind) => pairs(a, b, kind).filter(([, x, y]) => typeOf(x) !== typeOf(y));
  return [...values, ...typed('float'), ...typed('volatile')].map(([at, x, y]) => ({
    rule: 'exact',
    at,
    a: x,
    b: y,
  }));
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
        ? !(relative(x, y) <= tolerance)
        : JSON.stringify(x) !== JSON.stringify(y)
    )
    .map(([at, x, y]) => ({ rule: 'expression', at, a: x, b: y }));
}

/**
 * One pathway's p-value and FDR for one resource, and, where the answer or
 * golden gives them, the found count and ratio the test was made with (k and
 * p: golden's `k` and `p_hex`, T007), which golden judges exactly.
 */
export interface Statistic {
  pValue: number;
  fdr: number;
  found?: number;
  ratio?: number;
}

/** p-values and FDRs by `<stId> <resource>`, from an answer, a CSV or golden. */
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
 * (`result.json`) each resource's (`data.statistics`). A row without numbers
 * for both is left out, which sameStatistics and exactFields report.
 */
/**
 * The resource no answer names: an importable-only answer calls its combined
 * list `TOTAL` (golden's `TOTAL-importable`, read so by goldenFor), so a
 * `TOTAL-importable` row in an answer is refused rather than judged.
 */
const IMPORTABLE = 'TOTAL-importable';

export function statisticsOf(answer: Json): Statistics {
  const found: Statistics = new Map();
  const add = (stId: string, row: Json | undefined, names: readonly string[]) => {
    if (!isObject(row)) return;
    const [pValue, fdr, count, ratio] = names.map((name) => row[name]);
    const resource = row['resource'];
    if (resource === IMPORTABLE)
      throw new Error(`${stId}: an answer never names ${IMPORTABLE} (importable-only is TOTAL)`);
    if (typeof resource === 'string' && typeof pValue === 'number' && typeof fdr === 'number')
      found.set(`${stId} ${resource}`, {
        pValue,
        fdr,
        ...(typeof count === 'number' ? { found: count } : {}),
        ...(typeof ratio === 'number' ? { ratio } : {}),
      });
  };
  // A stored result's columns for k and p are the interactors' with interactors on, as the
  // token answer's `found` and `ratio` are already (analysis-core's EntityStatistics).
  const summary = isObject(answer) ? answer['summary'] : undefined;
  const interactors = isObject(summary) && summary['interactors'] === true;
  const stored = [
    'entitiesPValue',
    'entitiesFDR',
    interactors ? 'entitiesAndInteractorsFound' : 'entitiesFound',
    interactors ? 'interactorsRatio' : 'entitiesRatio',
  ];
  for (const { stId, pathway } of pathwaysOf(answer)) {
    add(stId, pathway['entities'], ['pValue', 'fdr', 'found', 'ratio']);
    const data = pathway['data'];
    const rows = isObject(data) ? data['statistics'] : undefined;
    if (Array.isArray(rows)) for (const row of rows) add(stId, row, stored);
  }
  return found;
}

/** A CSV cell that holds a finite number. */
const numeric = (cell: string) => cell.trim() !== '' && Number.isFinite(Number(cell));

/**
 * The p-values and FDRs a pathways CSV holds (`Entities pValue`,
 * `Entities FDR`), by pathway and the resource the download was made for.
 * A row without numbers for both is left out; csvRows reports it.
 * `TOTAL-importable` is refused: an importable-only download's list is `TOTAL`.
 */
export function statisticsOfCsv(text: string, resource = 'TOTAL'): Statistics {
  if (resource === IMPORTABLE)
    throw new Error(`a CSV is never ${IMPORTABLE}'s (importable-only is TOTAL)`);
  const [head = [], ...rows] = parseCsv(text);
  const column = (name: string) => head.indexOf(name);
  const [s, p, f] = ['Pathway identifier', 'Entities pValue', 'Entities FDR'].map(column);
  // With interactors on, its found count and ratio are the entities' alone, not the test's k
  // and p (DownloadHelper), so they are judged only without (no interactor columns).
  const [k, r] = head.includes('#Interactors found')
    ? [-1, -1]
    : ['#Entities found', 'Entities ratio'].map(column);
  const found: Statistics = new Map();
  if (s === undefined || p === undefined || f === undefined || [s, p, f].includes(-1)) return found;
  for (const row of rows) {
    const [stId = '', pValue = '', fdr = ''] = [row[s], row[p], row[f]];
    const [count = '', ratio = ''] = [row[k ?? -1], row[r ?? -1]];
    if (stId && numeric(pValue) && numeric(fdr))
      found.set(`${stId} ${resource}`, {
        pValue: Number(pValue),
        fdr: Number(fdr),
        ...(numeric(count) ? { found: Number(count) } : {}),
        ...(numeric(ratio) ? { ratio: Number(ratio) } : {}),
      });
  }
  return found;
}

/** A golden file's shape, for the replay's one TSV reader. */
const GOLDEN: TsvShape = {
  what: 'golden',
  columns: ['case', 'stId', 'resource', 'pValue', 'fdr'],
  key: ['case', 'stId', 'resource'],
};

/**
 * Every case's golden rows (data-model.md, "Golden row") as Statistics, the
 * whole file read and checked, so a malformed file is refused before anything
 * is judged: columns `case`, `stId`, `resource`, `pValue`, `fdr` by name (and
 * `k`, `p_hex` where golden.ts wrote them), read by the replay's one TSV
 * reader (tsv.ts: no key twice, none empty, no short row, no blank line). A
 * p-value or FDR that is empty or not a finite number is refused: golden is
 * the reference, and a value read as 0 or NaN would pass or fail for nothing.
 * A file with no row is refused too (research R2).
 */
export function goldenCases(tsv: string): Map<string, Statistics> {
  // The file read once, every case's rows at a time: read again for each case,
  // a release's file (110,059 rows, 40 cases) took half a minute.
  const golden = new Map<string, Statistics>();
  // Golden as golden.ts writes it also holds each row's k and p (`k`, `p_hex`).
  const inputs = tsv.slice(0, tsv.indexOf('\n')).split('\t');
  const kp = inputs.includes('k') && inputs.includes('p_hex');
  for (const { line, cells } of readTsv(tsv, {
    ...GOLDEN,
    columns: [...GOLDEN.columns, ...(kp ? ['k', 'p_hex'] : [])],
  })) {
    const {
      case: id = '',
      stId,
      resource,
      pValue = '',
      fdr = '',
      k = '',
      p_hex: ratio = '',
    } = cells;
    if (!numeric(pValue) || !numeric(fdr))
      throw new Error(`golden line ${line}: pValue and fdr must be numbers`);
    const rows = golden.get(id) ?? new Map<string, Statistic>();
    golden.set(id, rows);
    rows.set(`${stId} ${resource}`, {
      pValue: Number(pValue),
      fdr: Number(fdr),
      ...(kp ? { found: Number(k), ratio: fromHexDouble(ratio, line) } : {}),
    });
  }
  return golden;
}

/**
 * One case's golden rows, the whole file read and checked as goldenCases
 * reads it. With no case named, the file must hold only one; a case named
 * must have rows.
 */
export function readGolden(tsv: string, caseId?: string): Statistics {
  const cases = goldenCases(tsv);
  if (caseId === undefined && cases.size > 1)
    throw new Error(`golden holds ${cases.size} cases: name one with --case`);
  const golden = caseId === undefined ? [...cases.values()][0] : cases.get(caseId);
  if (!golden) throw new Error(`golden holds no row for case ${caseId}`);
  return golden;
}

/** A double as Java's Double.toHexString writes it (golden's `p_hex`), read exactly. */
export function fromHexDouble(text: string, line = 0): number {
  const match = /^0x([01])\.([0-9a-f]+)p(-?\d+)$/.exec(text);
  if (!match) throw new Error(`golden line ${line}: p_hex is not a hexadecimal double`);
  const [, lead = '', fraction = '', exponent = ''] = match;
  // The mantissa is at most 53 bits, exact as a Number; each power of two scales it exactly.
  const mantissa = Number(BigInt(`0x${lead}${fraction}`));
  const shift = Number(exponent) - 4 * fraction.length;
  return shift < -1000 ? mantissa * 2 ** (shift + 600) * 2 ** -600 : mantissa * 2 ** shift;
}

/**
 * Each side has statistics for the same pathways and resources: a p-value or
 * FDR missing, null or not a number on one side is a difference, not a pair
 * left out of the float rules.
 */
export function sameStatistics(a: Statistics, b: Statistics): Difference[] {
  const found: Difference[] = [];
  for (const key of new Set([...a.keys(), ...b.keys()]))
    if (a.has(key) !== b.has(key))
      found.push({
        rule: 'statistics',
        at: key,
        a: a.has(key) ? 'present' : 'missing',
        b: b.has(key) ? 'present' : 'missing',
      });
  return found;
}

/** The resources an answer reports statistics for: golden's other resources are not its to answer. */
function resourcesOf(statistics: Statistics): Set<string> {
  return new Set([...statistics.keys()].map((key) => key.slice(key.indexOf(' ') + 1)));
}

/**
 * What a follow-up asks of a case (data-model.md, "Corpus case"), which
 * decides how golden, keyed by case, judges its answer.
 */
export interface Shape {
  /**
   * A page, a `pValue` filter or one `resource`: the answer holds some of the
   * case's rows, and is judged only on those. Golden's other rows are not
   * reported, as they are for a full answer.
   */
  subset?: boolean;
  /** `importableOnly=true`: the answer's `TOTAL` is golden's `TOTAL-importable` list. */
  importableOnly?: boolean;
  /**
   * `pValue=X`, the filter: every golden row below X (by the tolerance) must be
   * in the answer, and no answer row may be above it. Golden's rows above X
   * are not the answer's to hold.
   */
  pValue?: number;
}

/**
 * Golden as a follow-up of this shape must read it: for `importableOnly`,
 * `TOTAL-importable` rows as `TOTAL` (and golden's `TOTAL` left aside).
 */
function goldenFor(golden: Statistics, { importableOnly = false }: Shape = {}): Statistics {
  if (!importableOnly) return golden;
  const read: Statistics = new Map();
  for (const [key, value] of golden) {
    const at = key.indexOf(' ');
    const resource = key.slice(at + 1);
    if (resource === 'TOTAL') continue;
    read.set(resource === 'TOTAL-importable' ? `${key.slice(0, at)} TOTAL` : key, value);
  }
  return read;
}

/**
 * R2: each p-value and FDR within `tolerance` relative of golden, a pair both
 * below 1e-300 ignored. A pathway the answer has and golden not is a
 * difference; one golden has and a full answer not is too, golden being made
 * from the same case, but not for a subset answer (Shape), which holds only
 * some of the case's rows, nor, under a `pValue` filter, for a golden row not
 * below it; and a row above the filter is a difference. `golden` is already
 * read for the shape (goldenFor).
 */
export function againstGolden(
  answer: Statistics,
  golden: Statistics,
  tolerance = GOLDEN_TOLERANCE,
  { subset = false, pValue }: Pick<Shape, 'subset' | 'pValue'> = {}
): Difference[] {
  const found: Difference[] = [];
  const resources = resourcesOf(answer);
  const below = (x: number) => pValue === undefined || x < pValue * (1 - tolerance);
  for (const [key, theirs] of subset ? [] : golden) {
    if (!resources.has(key.slice(key.indexOf(' ') + 1)) || !below(theirs.pValue)) continue;
    if (!answer.has(key))
      found.push({
        rule: 'golden',
        at: key,
        b: pValue === undefined ? 'in golden only' : `in golden only, below pValue ${pValue}`,
      });
  }
  if (pValue !== undefined)
    for (const [key, mine] of answer)
      // Written so that NaN fails.
      if (!(mine.pValue <= pValue * (1 + tolerance)))
        found.push({ rule: 'golden', at: `${key} pValue`, a: mine.pValue, b: `above ${pValue}` });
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
      // Written so that NaN fails: NaN <= tolerance is false.
      if (!(relative(x, y) <= tolerance))
        found.push({ rule: 'golden', at: `${key} ${field}`, a: x, b: y });
    }
    // k and p, exactly: the test golden made is the one the answer reports.
    for (const field of ['found', 'ratio'] as const) {
      const [x, y] = [mine[field], theirs[field]];
      if (x !== undefined && y !== undefined && !Object.is(x, y))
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

/** An answer's pathways in its order, each with its p-value for `resource` (undefined if it has none). */
function orderOf(answer: Json, resource: string): { stId: string; pValue: number | undefined }[] {
  const statistics = statisticsOf(answer);
  return pathwaysOf(answer).map(({ stId, pathway }) => {
    const entities = pathway['entities'];
    const own = isObject(entities) ? entities['pValue'] : undefined;
    const pValue = statistics.get(`${stId} ${resource}`)?.pValue ?? own;
    return { stId, pValue: typeof pValue === 'number' ? pValue : undefined };
  });
}

/**
 * R2's order rule, pair by pair: two pathways both sides order strictly --
 * their p-values differ on each side, or one has none -- must be in the
 * same order on both. Java orders a tie by a HashSet's order, so a pair tied
 * on either side is not judged (strictOrder reports the order as a whole);
 * nor is a pair with no p-value on either pathway, having nothing to order by
 * (a token read for a resource that is not one: Java sorts by TOTAL's, which
 * the answer does not show).
 * Each pair out of order is one difference: a p-value a unit off on one side
 * breaks a tie there and nothing else.
 */
export function tieGroups(a: Json, b: Json, resource = 'TOTAL'): Difference[] {
  const right = orderOf(b, resource);
  const position = new Map(right.map(({ stId }, i) => [stId, i]));
  const theirs = new Map(right.map(({ stId, pValue }) => [stId, pValue]));
  const common = orderOf(a, resource).filter(({ stId }) => position.has(stId));
  const found: Difference[] = [];
  common.forEach((x, i) => {
    for (const y of common.slice(i + 1)) {
      // Equal p-values, or none on either, are a tie.
      if (x.pValue === y.pValue || theirs.get(x.stId) === theirs.get(y.stId)) continue;
      if ((position.get(x.stId) ?? 0) > (position.get(y.stId) ?? 0))
        found.push({
          rule: 'order',
          at: `${x.stId} before ${y.stId}`,
          a: 'before',
          b: 'after',
        });
    }
  });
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
 * difference too, and so is a pathway without `llp`, except in the species
 * filter's answer (`speciesFiltered`: SpeciesFilteredResult gives none). The routes come from the exporter's `dump` (T007), read
 * from `analysis.bin` through analysis-core: taken from the Node service's
 * own data file, Node's `llp` would be checked against its own input.
 */
export function llpRule(
  answer: Json,
  routes: ReadonlyMap<string, readonly boolean[]>,
  speciesFiltered = false
): Difference[] {
  const found: Difference[] = [];
  for (const { stId, pathway } of pathwaysOf(answer)) {
    // The species filter's pathways carry no llp to judge (T008); in every
    // other answer a pathway without it is a difference.
    if (speciesFiltered && !('llp' in pathway)) continue;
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

/** A CSV's data rows by their first cell, a repeated one counted (`R-HSA-1#2`). */
function csvByKey(text: string): Map<string, string[]> {
  const [, ...rows] = parseCsv(text);
  const keys = counted(rows.map((row) => row[0] ?? ''));
  return new Map(rows.map((row, i) => [keys[i] ?? '', row]));
}

/** Whether two cells of a column are equal, by what the column holds. */
function sameCell(name: string, p: string, q: string): boolean {
  // A p-value or FDR: both numbers or both empty; the value is the float rules'.
  if (/(pvalue|fdr)$/i.test(name.trim()))
    return numeric(p) && numeric(q) ? true : p === '' && q === '';
  if (UNORDERED_CSV.has(name))
    return p.split(';').sort().join(';') === q.split(';').sort().join(';');
  // An identifier is text (`09606` is not `9606`).
  if (/identifier/i.test(name)) return p === q;
  return numeric(p) && numeric(q) ? Number(p) === Number(q) : p === q;
}

/**
 * R2: the CSV header equal, and its rows by their first cell (the pathway or
 * identifier, a repeated one counted), each row as long, each cell equal:
 * numbers as values (`1.0E-4` is `0.0001`), identifiers and other text as
 * they are, `;`-joined hash-ordered lists as multisets. The p-value and FDR
 * columns must hold numbers on both sides or be empty on both; their values
 * are judged by the float rules, through statisticsOfCsv.
 */
export function csvRows(a: string, b: string): Difference[] {
  const [headA = []] = parseCsv(a);
  const [headB = []] = parseCsv(b);
  if (headA.join(',') !== headB.join(','))
    return [{ rule: 'csv', at: 'header', a: headA.join(','), b: headB.join(',') }];
  const left = csvByKey(a);
  const right = csvByKey(b);
  const found: Difference[] = [];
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
    if (x.length !== y.length || x.length !== headA.length) {
      found.push({ rule: 'csv', at: `row ${key} cells`, a: x.length, b: y.length });
      continue;
    }
    headA.forEach((name, i) => {
      const p = x[i] ?? '';
      const q = y[i] ?? '';
      if (!sameCell(name, p, q)) found.push({ rule: 'csv', at: `row ${key} ${name}`, a: p, b: q });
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
 * Tokenizer, a name `yyyyMMddHHmmss_<n>` Base64-encoded, then URL-encoded
 * once, as analysis-service hands it out. Decoded once, it must encode back
 * to itself, so neither a raw nor a doubly encoded token passes.
 */
export function tokenFormat(token: string): Difference[] {
  const refused = [{ rule: 'token', at: 'token', a: token, b: 'yyyyMMddHHmmss_n, encoded once' }];
  let decoded: string;
  try {
    decoded = decodeURIComponent(token);
  } catch {
    return refused;
  }
  if (encodeURIComponent(decoded) !== token || !/^[A-Za-z0-9+/]+={0,2}$/.test(decoded))
    return refused;
  const name = Buffer.from(decoded, 'base64').toString('utf8');
  return /^\d{14}_\d+$/.test(name) ? [] : refused;
}

/**
 * The token an answer carries: from its summary, or, an answer that is a
 * summary (Java's ImporterController answers an import with its
 * AnalysisSummary), from its top.
 */
export function tokenOf(answer: Json): string | undefined {
  if (!isObject(answer)) return undefined;
  const summary = answer['summary'];
  const token = isObject(summary) ? summary['token'] : answer['token'];
  return typeof token === 'string' ? token : undefined;
}

/** R2's token rule for two answers: both carry one or neither does, and each is well formed. */
export function tokens(a: Json, b: Json): Difference[] {
  const left = tokenOf(a);
  const right = tokenOf(b);
  if ((left === undefined) !== (right === undefined))
    return [
      {
        rule: 'token',
        at: 'summary.token',
        a: left === undefined ? 'missing' : 'present',
        b: right === undefined ? 'missing' : 'present',
      },
    ];
  return [left, right].flatMap((token) => (token === undefined ? [] : tokenFormat(token)));
}

// ---------------------------------------------------------------------------
// One pair of saved answers

/**
 * What compare makes of one pair: the gates' differences, the information,
 * how much was compared (the leaves, rows or golden values the two sides held),
 * and whether golden was a gate.
 */
export interface Comparison {
  differences: Difference[];
  information: string[];
  compared: number;
  golden: boolean;
  /** The floats' summary (between the sides, or against golden), for a report to hold as numbers. */
  floats?: FloatSummary;
}

/** A FloatSummary as one line of the report. */
function described({ count, bitEqual, within, max, maxAt }: FloatSummary): string {
  return `${count}, bit-equal ${bitEqual}, within ${SIDES_TOLERANCE} ${within}, max ${max}${maxAt ? ` (${maxAt})` : ''}`;
}

/** The floats between two sides, reported: never a gate between services (R2). */
function betweenSides(a: Statistics, b: Statistics, floats: FloatSummary): string[] {
  const crossed = crossings(a, b);
  return [
    `p-values and FDRs: ${described(floats)}`,
    `0.05 crossings between the sides: ${crossed.length}${crossed.length ? ` (${crossed.map((d) => d.at).join(', ')})` : ''}`,
  ];
}

/** A saved JSON answer, gzipped or not. */
function readAnswer(file: string): Json {
  const bytes = readFileSync(file);
  return bytes[0] === 0x1f && bytes[1] === 0x8b
    ? decompressed(bytes)
    : (JSON.parse(bytes.toString('utf8')) as Json);
}

/** The kinds of leaf compareAnswers judges: `llp` needs the hierarchy, the server is information. */
const JUDGED = new Set<Kind>(['exact', 'float', 'ratio', 'expression', 'token']);

/**
 * The leaves either side holds that a rule here judges and that hold
 * something (not an empty list or object, not a bare `null`), by path: what
 * was compared. Two answers holding nothing, `{}`, `null` or
 * `{"pathways":[]}`, compare nothing; a mapping answer or an all-not-found
 * one holds its identifiers and counts.
 */
function heldLeaves(a: Json, b: Json): number {
  const held = new Set<string>();
  for (const answer of [a, b]) {
    const server = serverAt(answer);
    for (const [path, value] of leaves(answer))
      if (
        path !== '' &&
        JUDGED.has(kindOf(path, server)) &&
        (typeof value !== 'object' || value === null)
      )
        held.add(path);
  }
  return held.size;
}

/**
 * Two answers by every rule but `llp`, which needs the hierarchy: a token's
 * answer, a stored result, or any other JSON answer (a mapping, the
 * `database` operations), whose leaves exactFields judges.
 */
export function compareAnswers(a: Json, b: Json): Comparison {
  const left = statisticsOf(a);
  const right = statisticsOf(b);
  const floats = floatSummary(left, right);
  const servers = [a, b].map((answer) => {
    if (!isObject(answer)) return undefined;
    const summary = answer['summary'];
    if (serverAt(answer) === 'server') return answer['server'];
    return isObject(summary) ? summary['server'] : undefined;
  });
  return {
    differences: [
      ...exactFields(a, b),
      ...sameStatistics(left, right),
      ...ratioBits(a, b),
      ...expressionValues(a, b),
      ...tieGroups(a, b),
      ...tokens(a, b),
    ],
    information: [
      `strict order: ${strictOrder(a, b) ? 'identical' : 'differs'}`,
      ...betweenSides(left, right, floats),
      ...(servers[0] === servers[1]
        ? []
        : [`server: ${JSON.stringify(servers[0])} | ${JSON.stringify(servers[1])}`]),
    ],
    compared: heldLeaves(a, b),
    golden: false,
    floats,
  };
}

/** Two CSV downloads: their rows, and their p-values and FDRs as statistics. */
export function compareCsv(a: string, b: string, resource = 'TOTAL'): Comparison {
  const left = statisticsOfCsv(a, resource);
  const right = statisticsOfCsv(b, resource);
  const floats = floatSummary(left, right);
  return {
    differences: [...csvRows(a, b), ...sameStatistics(left, right)],
    information: betweenSides(left, right, floats),
    compared: new Set([...csvByKey(a).keys(), ...csvByKey(b).keys()]).size,
    golden: false,
    floats,
  };
}

/**
 * An answer's statistics (from JSON or a CSV) against golden, read for the
 * follow-up's shape (Shape): within the tolerance, and no 0.05 crossing.
 */
export function compareWithGolden(
  mine: Statistics,
  golden: Statistics,
  shape: Shape = {},
  tolerance = GOLDEN_TOLERANCE
): Comparison {
  const truth = goldenFor(golden, shape);
  const floats = floatSummary(mine, truth);
  return {
    differences: [...againstGolden(mine, truth, tolerance, shape), ...crossings(mine, truth)],
    information: [`p-values and FDRs against golden, within ${tolerance}: ${described(floats)}`],
    compared: floats.count,
    golden: true,
    floats,
  };
}

/**
 * The exit code a comparison earns, as parity.ts's: an error (thrown, before
 * this) exits 2 whatever else; otherwise any difference exits 1; otherwise
 * nothing compared (both sides held nothing) exits 2; otherwise 0.
 */
export function exitCode({ differences, compared }: Comparison): 0 | 1 | 2 {
  if (differences.length) return 1;
  return compared === 0 ? 2 : 0;
}

/** The verdict's line: a pass with no golden says so, since the floats' values were then not gated. */
export function verdictLine(comparison: Comparison): string {
  const code = exitCode(comparison);
  if (code === 0) return comparison.golden ? 'PASS' : 'PASS (no golden gate)';
  return code === 1 ? 'DIFFER' : 'NOTHING COMPARED';
}

// Started directly rather than imported by a test (by its real path).
if (isEntry(import.meta.url)) {
  const usage: () => never = () => {
    console.error(
      'usage: compare.ts A.json|A.csv B.json|B.csv|golden.tsv [--case ID] [--tolerance 1e-10] [--resource TOTAL] [--subset] [--importable-only] [--p-value X]'
    );
    process.exit(3);
  };
  // Strict: an unknown flag, one that takes a value given none, or one given
  // twice, is misuse.
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      tokens: true,
      options: {
        case: { type: 'string' },
        resource: { type: 'string', default: 'TOTAL' },
        tolerance: { type: 'string', default: String(GOLDEN_TOLERANCE) },
        subset: { type: 'boolean', default: false },
        'importable-only': { type: 'boolean', default: false },
        'p-value': { type: 'string' },
      },
    });
  } catch {
    usage();
  }
  if (repeated(parsed.tokens)) usage();
  const { values, positionals: args } = parsed;
  const { case: caseId, resource } = values;
  const tolerance = Number(values.tolerance);
  const pValue = values['p-value'] === undefined ? undefined : Number(values['p-value']);
  const shape: Shape = {
    subset: values.subset,
    importableOnly: values['importable-only'],
    ...(pValue === undefined ? {} : { pValue }),
  };
  const [fileA, fileB] = args;
  // A tolerance looser than R2's gate is not the gate.
  if (args.length !== 2 || !fileA || !fileB || !(tolerance > 0 && tolerance <= GOLDEN_TOLERANCE))
    usage();
  if (pValue !== undefined && !(pValue > 0 && pValue <= 1)) usage();
  if (resource === IMPORTABLE) usage();
  const csvA = fileA.endsWith('.csv');
  if (!fileB.endsWith('.tsv') && csvA !== fileB.endsWith('.csv')) usage();
  // The shape is golden's to read: between two answers it means nothing.
  if (!fileB.endsWith('.tsv') && (shape.subset || shape.importableOnly || pValue !== undefined))
    usage();
  let comparison: Comparison;
  try {
    if (fileB.endsWith('.tsv')) {
      const mine = csvA
        ? statisticsOfCsv(readFileSync(fileA, 'utf8'), resource)
        : statisticsOf(readAnswer(fileA));
      comparison = compareWithGolden(
        mine,
        readGolden(readFileSync(fileB, 'utf8'), caseId),
        shape,
        tolerance
      );
    } else if (csvA)
      comparison = compareCsv(readFileSync(fileA, 'utf8'), readFileSync(fileB, 'utf8'), resource);
    else comparison = compareAnswers(readAnswer(fileA), readAnswer(fileB));
  } catch (error) {
    console.error(`compare.ts: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  for (const d of comparison.differences)
    console.log(`DIFFER ${d.rule} ${d.at}: ${JSON.stringify(d.a)} | ${JSON.stringify(d.b)}`);
  for (const line of comparison.information) console.log(`info   ${line}`);
  console.log(verdictLine(comparison));
  process.exit(exitCode(comparison));
}
