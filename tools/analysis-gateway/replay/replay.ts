#!/usr/bin/env node
/**
 * The replay (spec 040 T005, contracts/replay-harness.md): every corpus case
 * sent to two AnalysisServices, A (under test) and B (the other side), and
 * their answers judged by compare.ts's rules (research R2), each side also
 * against golden when one is given.
 *
 * - Each case's submission goes to A, then its follow-ups to A with A's own
 *   token; then the same to B with B's. Sides never interleave, so that one
 *   side's load does not touch the other's timings.
 * - Over node:http, as tools/java-parity/parity.ts, one request at a time.
 * - A request goes to A or B only, and what a request names for the service
 *   to fetch (an `http(s)://` address in its path, headers or body) only to
 *   the fixture server (`--fixture`, written `{fixture}` in a case): anything
 *   else refuses the case before a byte is sent.
 * - Each follow-up is judged against golden for the shape its own request asks
 *   (shapeOf: compare.ts's Shape), never one chosen by hand.
 * - `llp` is judged against each pathway's routes as T007's `dump` gives them
 *   (`--routes`, readRoutes), and reported as information (T008: today's Java
 *   against itself exits 0 with `llp` reported). Without the file the report
 *   says `llp` was not judged; it never passes in silence.
 * - The report (data-model.md, "Comparison report") holds no answer bodies:
 *   a string taken from an answer is written as its digest, and an error as
 *   its kind or the harness's own words. `--redact` also writes every token
 *   either side minted as `<token>`.
 * - A report request (`/report/`) carries the human pass the candidate's
 *   gateways read (human-pass.ts), signed here with their test-only secret
 *   from REPLAY_HUMAN_SECRET.
 * - `--out` gets report.md, report.json and rows.tsv: each pathway's n, p and
 *   k as research R3 derives them from A's stored result (rowsOf), what
 *   golden.ts --from reads, and T007 checks against `dump`.
 *
 * Usage:
 *   node tools/analysis-gateway/replay/replay.ts --a URL --b URL [--corpus DIR]
 *     [--only CASE]... [--family NAME]... [--golden FILE] [--tolerance 1e-10]
 *     [--routes FILE] [--fixture URL] [--out DIR] [--redact] [--timeout MS]
 * Exit: an error exits 2 whatever else; otherwise any difference exits 1;
 * otherwise nothing compared (no case, or a case whose two sides held nothing)
 * exits 2; otherwise 0. Usage is 3.
 */
import { createHash, createHmac } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { isEntry } from '../../../scripts/is-entry.mjs';
import { repeated } from './cli.ts';
import {
  bitsOf,
  compareAnswers,
  compareCsv,
  compareWithGolden,
  crossings,
  decompressed,
  type Difference,
  exitCode,
  type FloatSummary,
  GOLDEN_TOLERANCE,
  type Json,
  llpRule,
  readGolden,
  type Shape,
  type Statistics,
  statisticsOf,
  statisticsOfCsv,
  statusAndType,
  strictOrder,
  tokenOf,
} from './compare.ts';
import { readTsv } from './tsv.ts';

// ---------------------------------------------------------------------------
// The corpus

/** The families of data-model.md, "Corpus case", each a folder of cases/. */
const FAMILIES = [
  'identifiers',
  'identifier',
  'mapping',
  'import',
  'species',
  'token',
  'download',
  'database',
  'report',
];

/** What an answer must be: its status, and its content type as sent. */
interface Expect {
  status: number;
  contentType?: string;
}

/** One request of a case: a path under the base, `{token}` (follow-ups) and `{fixture}` filled in. */
export interface CaseRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
  /** Inline text, or a file of the corpus's inputs/. */
  body?: string;
  bodyFile?: string;
  expect?: Expect;
}

/** A corpus case (data-model.md): a submission, its follow-ups, and what the submission must answer. */
export interface Case {
  id: string;
  family: string;
  submit: CaseRequest;
  followUps: CaseRequest[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
/** isObject for an answer's JSON, whose members stay JSON. */
const isRecord = (value: Json | undefined): value is { [key: string]: Json } => isObject(value);

/** One request of a case file, checked: a refusal names where. */
function requestOf(value: unknown, where: string, expect?: unknown): CaseRequest {
  if (!isObject(value)) throw new Error(`${where} is not an object`);
  const { method = 'GET', path: at, headers = {}, body, bodyFile } = value;
  if (typeof method !== 'string' || typeof at !== 'string')
    throw new Error(`${where}: method and path must be text`);
  if (!isObject(headers) || Object.values(headers).some((v) => typeof v !== 'string'))
    throw new Error(`${where}: headers must be text`);
  if (
    (body !== undefined && typeof body !== 'string') ||
    (bodyFile !== undefined && typeof bodyFile !== 'string')
  )
    throw new Error(`${where}: body and bodyFile must be text`);
  if (body !== undefined && bodyFile !== undefined)
    throw new Error(`${where}: body or bodyFile, not both`);
  const request: CaseRequest = {
    method,
    path: at,
    headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, String(v)])),
  };
  if (typeof body === 'string') request.body = body;
  if (typeof bodyFile === 'string') request.bodyFile = bodyFile;
  const wanted = expect ?? value['expect'];
  if (wanted !== undefined) {
    if (!isObject(wanted) || typeof wanted['status'] !== 'number')
      throw new Error(`${where}: expect needs a status`);
    const type = wanted['contentType'];
    if (type !== undefined && typeof type !== 'string')
      throw new Error(`${where}: expect's contentType must be text`);
    request.expect = {
      status: wanted['status'],
      ...(type === undefined ? {} : { contentType: type }),
    };
  }
  return request;
}

/** A case file, checked against its place: `cases/<family>/<id>.json`. */
export function readCase(text: string, family: string, id: string): Case {
  const where = `case ${family}/${id}`;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`${where} is not JSON`);
  }
  if (!isObject(value)) throw new Error(`${where} is not an object`);
  if (value['id'] !== id || value['family'] !== family)
    throw new Error(`${where}: its id and family must be its file's and folder's`);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error(`${where}: id must be kebab-case`);
  if (value['expect'] === undefined) throw new Error(`${where} has no expect`);
  const followUps = value['followUps'] ?? [];
  if (!Array.isArray(followUps)) throw new Error(`${where}: followUps must be a list`);
  return {
    id,
    family,
    submit: requestOf(value['submit'], `${where} submit`, value['expect']),
    followUps: followUps.map((f, i) => requestOf(f, `${where} followUps[${i}]`)),
  };
}

/** The corpus's cases, by family then id, those `only` and `families` name (all when empty). */
export function readCorpus(dir: string, only: string[] = [], families: string[] = []): Case[] {
  const cases: Case[] = [];
  for (const family of FAMILIES) {
    if (families.length && !families.includes(family)) continue;
    let files: string[];
    try {
      files = readdirSync(path.join(dir, 'cases', family));
    } catch {
      continue;
    }
    for (const file of files.filter((f) => f.endsWith('.json')).sort()) {
      const id = file.slice(0, -'.json'.length);
      if (only.length && !only.includes(id)) continue;
      cases.push(readCase(readFileSync(path.join(dir, 'cases', family, file), 'utf8'), family, id));
    }
  }
  const missing = only.filter((id) => !cases.some((c) => c.id === id));
  if (missing.length) throw new Error(`no case ${missing.join(', ')} in the corpus`);
  return cases;
}

// ---------------------------------------------------------------------------
// What T007's dump gives: each pathway's routes

/**
 * Each pathway's routes and their `llp` flags, as T007's `dump` will print
 * them from `analysis.bin` through analysis-core. Until that format exists,
 * a TSV of its own: columns `stId`, `route` (any text naming the route, once
 * per pathway: the dump's ancestor path) and `llp` (`true` or `false`), read
 * by the replay's one TSV reader.
 */
export function readRoutes(tsv: string): Map<string, boolean[]> {
  const routes = new Map<string, boolean[]>();
  for (const { line, cells } of readTsv(tsv, {
    what: 'routes',
    columns: ['stId', 'route', 'llp'],
    key: ['stId', 'route'],
  })) {
    const { stId = '', llp } = cells;
    if (llp !== 'true' && llp !== 'false')
      throw new Error(`routes line ${line}: llp must be true or false`);
    routes.set(stId, [...(routes.get(stId) ?? []), llp === 'true']);
  }
  return routes;
}

// ---------------------------------------------------------------------------
// The follow-up's shape, and rows.tsv

/**
 * What a request asks of its case's golden rows (compare.ts's Shape), from its
 * own parameters: a subset when it narrows the pathways (a page or page size,
 * `min` or `max`, `includeDisease=false`, one resource other than TOTAL, by
 * parameter or by a download's path, or a `/filter/` or `/page/` operation);
 * `pValue=X`, the filter; `importableOnly=true`. Anything else is a full
 * answer, judged on every golden row of its case.
 */
export function shapeOf(requestPath: string): Shape {
  const url = new URL(requestPath, 'http://replay.invalid');
  const query = url.searchParams;
  const flag = (name: string) => query.get(name)?.toLowerCase();
  const resource =
    query.get('resource') ?? /\/download\/[^/]+\/pathways\/([^/]+)\//.exec(url.pathname)?.[1];
  const subset =
    ['page', 'pageSize', 'min', 'max'].some((name) => query.has(name)) ||
    flag('includeDisease') === 'false' ||
    (resource !== undefined && resource.toUpperCase() !== 'TOTAL') ||
    /\/(?:filter|page)\//.test(url.pathname);
  const filter = query.get('pValue');
  if (filter !== null && !(Number(filter) > 0 && Number(filter) <= 1))
    throw new Error(`pValue ${filter} in the request is not a p-value`);
  return {
    ...(subset ? { subset } : {}),
    ...(flag('importableOnly') === 'true' ? { importableOnly: true } : {}),
    ...(filter === null ? {} : { pValue: Number(filter) }),
  };
}

/** A double as Java's Double.toHexString writes it, what golden.ts's parseHexDouble reads. */
export function hexDouble(value: number): string {
  if (!Number.isFinite(value) || value < 0 || Object.is(value, -0))
    throw new Error(`${value} is not a ratio`);
  if (value === 0) return '0x0.0p0';
  const bits = bitsOf(value);
  const exponent = Number(bits >> 52n);
  const fraction =
    (bits & ((1n << 52n) - 1n)).toString(16).padStart(13, '0').replace(/0+$/, '') || '0';
  return exponent === 0 ? `0x0.${fraction}p-1022` : `0x1.${fraction}p${exponent - 1023}`;
}

/** rows.tsv's columns (data-model.md, "Golden row"; golden.ts's input). */
const ROW_COLUMNS = ['case', 'stId', 'resource', 'n', 'p_hex', 'k'];

/** One rows.tsv line, cells in ROW_COLUMNS's order. */
type Row = string[];

/**
 * Research R3's n, p and k for each pathway and resource of a stored result
 * (`result.json`): k its found count (`entitiesAndInteractorsFound` with
 * interactors on, else `entitiesFound`), p its `entitiesRatio`, and n the
 * distinct main identifiers found in the resource (every resource for TOTAL)
 * -- each `mapsTo` of the pathways' found entities, and of their interactors
 * where interactors are on -- plus the not-found count. This derivation is an
 * inference: T007 checks it against analysis-core's own n in `dump`.
 */
export function rowsOf(caseId: string, stored: Json): Row[] {
  if (!isRecord(stored) || !Array.isArray(stored['pathways']) || !Array.isArray(stored['notFound']))
    throw new Error('the stored result has no pathways or notFound list');
  const summary = stored['summary'];
  const interactors = isRecord(summary) && summary['interactors'] === true;
  const notFound = stored['notFound'].length;
  const pathways = stored['pathways'].filter(isRecord);
  const byResource = new Map<string, Set<string>>();
  const all = new Set<string>();
  for (const pathway of pathways) {
    const data = pathway['data'];
    if (!isRecord(data)) continue;
    const found = [data['entities'], interactors ? data['interactors'] : undefined];
    for (const list of found)
      for (const item of Array.isArray(list) ? list : [])
        for (const main of isRecord(item) && Array.isArray(item['mapsTo']) ? item['mapsTo'] : []) {
          if (
            !isRecord(main) ||
            typeof main['resource'] !== 'string' ||
            typeof main['id'] !== 'string'
          )
            continue;
          const ids = byResource.get(main['resource']) ?? new Set<string>();
          byResource.set(main['resource'], ids.add(main['id']));
          all.add(`${main['resource']}\t${main['id']}`);
        }
  }
  const rows: Row[] = [];
  for (const pathway of pathways) {
    const { stId, data } = pathway;
    const statistics = isRecord(data) ? data['statistics'] : undefined;
    if (typeof stId !== 'string' || !Array.isArray(statistics)) continue;
    for (const row of statistics.filter(isRecord)) {
      const { resource, entitiesRatio: p } = row;
      const k = row[interactors ? 'entitiesAndInteractorsFound' : 'entitiesFound'];
      if (typeof resource !== 'string' || typeof p !== 'number' || typeof k !== 'number')
        throw new Error(`${stId}: a statistics row without its resource, found count or ratio`);
      const main = resource === 'TOTAL' ? all.size : (byResource.get(resource)?.size ?? 0);
      rows.push([caseId, stId, resource, String(main + notFound), hexDouble(p), String(k)]);
    }
  }
  return rows;
}

/** rows.tsv's text: its header, then a line per row. */
export function rowsTsv(rows: Row[]): string {
  return `${[ROW_COLUMNS, ...rows].map((row) => row.join('\t')).join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Sending

/** One answer as it came: status, content type as sent, and the body. */
interface Answer {
  status: number;
  contentType: string | undefined;
  body: Buffer;
}

/** A request ready to send to one side. */
interface Outgoing {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: Buffer | undefined;
}

/** A refusal or failure whose message is the harness's own words, never an answer's. */
class Failure extends Error {}

/**
 * An error as the report may hold it: the harness's own words (a Failure, or
 * a plain Error the replay's modules throw, which names a case, a line or a
 * pathway), or else only its kind: a system error's code, another error's
 * name. JSON.parse's SyntaxError quotes the text it read, so never its message.
 */
function kindOf(error: unknown): string {
  if (!(error instanceof Error)) return 'error';
  if ('code' in error && typeof error.code === 'string') return error.code;
  return error instanceof Failure || error.constructor === Error ? error.message : error.name;
}

/** Every `http(s)://` address in `text` whose origin is not one of `allowed`. */
export function outsideAddresses(text: string, allowed: readonly string[]): string[] {
  return [...text.matchAll(/https?:\/\/[^\s"'<>,;]+/gi)]
    .map(([address]) => {
      try {
        return new URL(address).origin;
      } catch {
        return address;
      }
    })
    .filter((origin) => !allowed.includes(origin));
}

/** One request to `base` (a path under it, never another host), within `timeout` in all. */
function send(base: string, outgoing: Outgoing, timeout: number): Promise<Answer> {
  const url = new URL(base);
  const prefix = url.pathname.replace(/\/$/, '');
  if (!outgoing.path.startsWith('/') || outgoing.path.startsWith('//'))
    throw new Failure('a request path must be a path under the base, not an address');
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise<Answer>((resolve, reject) => {
    const req = send(
      {
        hostname: url.hostname.replace(/^\[(.*)\]$/, '$1'),
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        method: outgoing.method,
        path: `${prefix}${outgoing.path}`,
        headers: {
          ...outgoing.headers,
          ...(outgoing.body ? { 'content-length': outgoing.body.length } : {}),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => {
          clearTimeout(timer);
          resolve({
            status: response.statusCode ?? 0,
            contentType: response.headers['content-type'],
            body: Buffer.concat(chunks),
          });
        });
        response.on('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
      }
    );
    const timer = setTimeout(() => req.destroy(new Failure('timeout')), timeout);
    req.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    req.end(outgoing.body);
  });
}

/** The cookie the site's gateways read as a human pass (human-pass.ts), signed with `secret`, good for an hour. */
export function humanCookie(secret: string, now = Date.now()): string {
  const signed = `replay.${now + 3_600_000}`;
  return `ra_human=${signed}.${createHmac('sha256', secret).update(signed).digest('base64url')}`;
}

/** What one run needs to send a case. */
interface Context {
  corpus: string;
  timeout: number;
  fixture: string | undefined;
  humanSecret: string | undefined;
}

/**
 * A case's request ready for one side: `{fixture}` and `{token}` filled in,
 * the body read, and nothing in it naming a host but the fixture server.
 */
function outgoingOf(request: CaseRequest, context: Context, token: string | undefined): Outgoing {
  const fill = (text: string) => {
    if (!text.includes('{fixture}')) return text;
    if (!context.fixture) throw new Failure('the case names {fixture}, and no --fixture was given');
    return text.replaceAll('{fixture}', context.fixture);
  };
  let body: Buffer | undefined;
  if (request.bodyFile !== undefined) {
    const inputs = realpathSync(path.join(context.corpus, 'inputs'));
    const file = realpathSync(path.join(inputs, request.bodyFile));
    if (!file.startsWith(inputs + path.sep))
      throw new Failure('a bodyFile must be in the corpus inputs');
    body = Buffer.from(fill(readFileSync(file, 'latin1')), 'latin1');
  } else if (request.body !== undefined) body = Buffer.from(fill(request.body));
  const headers = Object.fromEntries(Object.entries(request.headers).map(([k, v]) => [k, fill(v)]));
  let at = fill(request.path);
  const named = [at, ...Object.values(headers), body?.toString('latin1') ?? ''].join('\n');
  if (outsideAddresses(named, context.fixture ? [new URL(context.fixture).origin] : []).length)
    throw new Failure('the case names a host other than the fixture server');
  if (at.includes('{token}')) {
    if (token === undefined) throw new Failure('the submission gave no token for its follow-ups');
    at = at.replaceAll('{token}', token);
  }
  if (/\/report\//.test(at)) {
    if (!context.humanSecret) throw new Failure('a report request needs REPLAY_HUMAN_SECRET');
    headers['cookie'] = humanCookie(context.humanSecret);
  }
  return { method: request.method, path: at, headers, body };
}

/** A GET with nothing but its path. */
const get = (base: string, at: string, timeout: number) =>
  send(base, { method: 'GET', path: at, headers: {}, body: undefined }, timeout);

/** Whether a body is gzip (`result.json.gz`), by its magic bytes. */
const gzipped = (body: Buffer) => body[0] === 0x1f && body[1] === 0x8b;

/** An answer's body as JSON, or a refusal that quotes none of it. */
function jsonOf(answer: Answer): Json {
  try {
    if (gzipped(answer.body)) return decompressed(answer.body);
    return JSON.parse(answer.body.toString('utf8')) as Json;
  } catch {
    throw new Failure('an answer is not the JSON its content type says');
  }
}

/** What a body holds, by its content type and first bytes. */
function bodyKind({ contentType = '', body }: Answer): 'json' | 'csv' | 'pdf' | 'text' {
  if (gzipped(body) || /json/i.test(contentType)) return 'json';
  if (/csv/i.test(contentType)) return 'csv';
  if (/pdf/i.test(contentType)) return 'pdf';
  return 'text';
}

/** One side's answers to a case, in its order, and the token it minted. */
interface Side {
  answers: Answer[];
  token: string | undefined;
}

async function runSide(base: string, kase: Case, context: Context): Promise<Side> {
  const submitted = await send(base, outgoingOf(kase.submit, context, undefined), context.timeout);
  const token =
    bodyKind(submitted) === 'json' && submitted.body.length
      ? tokenOf(jsonOf(submitted))
      : undefined;
  const answers = [submitted];
  for (const followUp of kase.followUps)
    answers.push(await send(base, outgoingOf(followUp, context, token), context.timeout));
  return { answers, token };
}

// ---------------------------------------------------------------------------
// Judging, and the report

/** A difference as the report holds it: which exchange, which side (against golden or expect). */
interface Found extends Difference {
  exchange: string;
  side?: 'A' | 'B';
}

/** One case's place in the report. */
export interface CaseReport {
  id: string;
  family: string;
  verdict: 'pass' | 'differ' | 'nothing compared' | 'error';
  compared: number;
  differences: Found[];
  information: string[];
  error?: string;
}

/** The floats of one exchange: between the sides, and each against golden. */
interface Floats {
  case: string;
  exchange: string;
  between?: FloatSummary;
  goldenA?: FloatSummary;
  goldenB?: FloatSummary;
}

/** The comparison report (data-model.md, "Comparison report"). */
export interface Report {
  run: {
    date: string;
    a: 'A';
    b: 'B';
    release: { a: string | undefined; b: string | undefined };
    health: { a: Health; b: Health };
    golden: string | undefined;
    tolerance: number;
    routes: string;
  };
  cases: CaseReport[];
  floats: Floats[];
  crossings: { golden: Found[]; between: Found[] };
  ties: string[];
  llp: { judged: boolean; differences: Found[] };
  rows: number;
  exit: 0 | 1 | 2;
}

/** A `/health` answer: its status, and of its JSON only what names no host (numbers, flags, release, checksum). */
interface Health {
  status?: number;
  error?: string;
  fields?: Record<string, Json>;
}

/** The rules whose values are taken from an answer, so a string among them is written as its digest. */
const BODY_RULES = new Set(['exact', 'csv', 'expression', 'body']);
/** The words those rules write themselves. */
const OWN_WORDS = new Set(['present', 'missing']);

/** A value as the report may hold it: a string from an answer as its digest and length, never itself. */
function reported(rule: string, value: Json | undefined): Json | undefined {
  if (typeof value !== 'string' || !BODY_RULES.has(rule) || OWN_WORDS.has(value)) return value;
  return `sha256:${createHash('sha256').update(value).digest('hex').slice(0, 12)} (${value.length} chars)`;
}

function found(differences: Difference[], exchange: string, side?: 'A' | 'B'): Found[] {
  return differences.map(({ rule, at, a, b }) => ({
    exchange,
    ...(side ? { side } : {}),
    rule,
    at,
    a: reported(rule, a),
    b: reported(rule, b),
  }));
}

/** What the run judges with beyond the two answers. */
interface Judge {
  golden: ((caseId: string) => Statistics) | undefined;
  tolerance: number;
  routes: Map<string, boolean[]> | undefined;
}

/** The judgement of one exchange: one request's answers from A and B. */
interface Judged {
  differences: Found[];
  information: string[];
  compared: number;
  floats: Floats;
  between: Found[];
  ordered: boolean;
  llp: Found[];
}

/** The status an answer had against what its request expects. */
function expected(answer: Answer, expect: Expect | undefined): Difference[] {
  if (!expect) return [];
  const differences: Difference[] = [];
  if (answer.status !== expect.status)
    differences.push({ rule: 'expect', at: 'status', a: answer.status, b: expect.status });
  if (expect.contentType !== undefined && answer.contentType !== expect.contentType)
    differences.push({
      rule: 'expect',
      at: 'content-type',
      a: answer.contentType ?? null,
      b: expect.contentType,
    });
  return differences;
}

function judge(caseId: string, request: CaseRequest, a: Answer, b: Answer, by: Judge): Judged {
  const exchange = `${request.method} ${request.path}`;
  const judged: Judged = {
    differences: [
      ...found(statusAndType(a, b), exchange),
      ...found(expected(a, request.expect), exchange, 'A'),
      ...found(expected(b, request.expect), exchange, 'B'),
    ],
    information: [],
    compared: 0,
    floats: { case: caseId, exchange },
    between: [],
    ordered: true,
    llp: [],
  };
  if ((a.body.length === 0) !== (b.body.length === 0))
    judged.differences.push(
      ...found([{ rule: 'body', at: 'length', a: a.body.length, b: b.body.length }], exchange)
    );
  const kind = bodyKind(a);
  if (a.body.length === 0 || b.body.length === 0) return judged;
  if (kind !== bodyKind(b)) {
    judged.differences.push(
      ...found([{ rule: 'body', at: 'kind', a: kind, b: bodyKind(b) }], exchange)
    );
    return judged;
  }
  let left: Statistics = new Map();
  let right: Statistics = new Map();
  const add = (
    comparison: {
      differences: Difference[];
      information: string[];
      compared: number;
      floats?: FloatSummary;
    },
    side?: 'A' | 'B'
  ) => {
    judged.differences.push(...found(comparison.differences, exchange, side));
    judged.information.push(
      ...comparison.information.map((line) =>
        // analysis-service writes the host the request named: never into the report.
        line.startsWith('server: ')
          ? 'server: differs between the sides'
          : `${side ? `${side} ` : ''}${line}`
      )
    );
    judged.compared += comparison.compared;
    return comparison.floats;
  };
  if (kind === 'json') {
    const x = jsonOf(a);
    const y = jsonOf(b);
    const between = add(compareAnswers(x, y));
    if (between) judged.floats.between = between;
    left = statisticsOf(x);
    right = statisticsOf(y);
    judged.ordered = strictOrder(x, y);
    if (by.routes)
      judged.llp = [
        ...found(llpRule(x, by.routes), exchange, 'A'),
        ...found(llpRule(y, by.routes), exchange, 'B'),
      ];
  } else if (kind === 'csv') {
    const resource = /\/pathways\/([^/]+)\//.exec(request.path)?.[1] ?? 'TOTAL';
    const [x, y] = [a.body.toString('utf8'), b.body.toString('utf8')];
    const between = add(compareCsv(x, y, resource));
    if (between) judged.floats.between = between;
    left = statisticsOfCsv(x, resource);
    right = statisticsOfCsv(y, resource);
  } else if (kind === 'pdf') {
    // A PDF is not compared byte for byte (it carries its own date): each side's must be one.
    const pdf = (answer: Answer) => answer.body.subarray(0, 5).toString('latin1') === '%PDF-';
    if (pdf(a) !== pdf(b) || !pdf(a))
      judged.differences.push(
        ...found([{ rule: 'pdf', at: 'body', a: pdf(a), b: pdf(b) }], exchange)
      );
    judged.compared += 1;
  } else {
    const [x, y] = [a.body.toString('utf8'), b.body.toString('utf8')];
    if (x !== y)
      judged.differences.push(...found([{ rule: 'body', at: 'text', a: x, b: y }], exchange));
    if (x !== '' || y !== '') judged.compared += 1;
  }
  judged.between = found(crossings(left, right), exchange);
  if (by.golden && (left.size || right.size)) {
    const truth = by.golden(caseId);
    const shape = shapeOf(request.path);
    const goldenA = add(compareWithGolden(left, truth, shape, by.tolerance), 'A');
    const goldenB = add(compareWithGolden(right, truth, shape, by.tolerance), 'B');
    if (goldenA) judged.floats.goldenA = goldenA;
    if (goldenB) judged.floats.goldenB = goldenB;
  }
  return judged;
}

/** Everything a run takes. */
export interface ReplayOptions {
  a: string;
  b: string;
  corpus: string;
  only?: string[];
  families?: string[];
  golden?: string;
  tolerance?: number;
  routes?: string;
  fixture?: string;
  timeout?: number;
  humanSecret?: string;
}

/** What a run made: the report, rows.tsv's rows, and the tokens --redact hides. */
export interface Replay {
  report: Report;
  rows: Row[];
  tokens: string[];
}

/** One base's `/health` and release, as the report may hold them. */
async function about(
  base: string,
  timeout: number
): Promise<{ health: Health; release: string | undefined }> {
  const health: Health = {};
  let release: string | undefined;
  try {
    const answer = await get(base, '/health', timeout);
    health.status = answer.status;
    try {
      const json = JSON.parse(answer.body.toString('utf8')) as Json;
      if (isObject(json))
        health.fields = Object.fromEntries(
          Object.entries(json).filter(
            ([key, value]) =>
              typeof value === 'number' ||
              typeof value === 'boolean' ||
              (typeof value === 'string' && ['release', 'formatVersion', 'checksum'].includes(key))
          )
        );
    } catch {
      // Not JSON (Java has no /health): its status is all.
    }
    const version = await get(base, '/AnalysisService/database/version', timeout);
    const text = version.body.toString('utf8').trim();
    if (version.status === 200 && /^\d+$/.test(text)) release = text;
  } catch (error) {
    health.error = kindOf(error);
  }
  return { health, release };
}

/** Runs every case on both sides and judges them. Usage problems throw before anything is sent. */
export async function replay(options: ReplayOptions): Promise<Replay> {
  const timeout = options.timeout ?? 60_000;
  const tolerance = options.tolerance ?? GOLDEN_TOLERANCE;
  const cases = readCorpus(options.corpus, options.only, options.families);
  const goldenText =
    options.golden === undefined ? undefined : readFileSync(options.golden, 'utf8');
  const goldenOf = new Map<string, Statistics>();
  const by: Judge = {
    golden:
      goldenText === undefined
        ? undefined
        : (caseId) => {
            const known = goldenOf.get(caseId) ?? readGolden(goldenText, caseId);
            goldenOf.set(caseId, known);
            return known;
          },
    tolerance,
    routes:
      options.routes === undefined ? undefined : readRoutes(readFileSync(options.routes, 'utf8')),
  };
  const context: Context = {
    corpus: options.corpus,
    timeout,
    fixture: options.fixture,
    humanSecret: options.humanSecret,
  };
  const [aboutA, aboutB] = [await about(options.a, timeout), await about(options.b, timeout)];
  const report: Report = {
    run: {
      date: new Date().toISOString(),
      a: 'A',
      b: 'B',
      release: { a: aboutA.release, b: aboutB.release },
      health: { a: aboutA.health, b: aboutB.health },
      golden: options.golden === undefined ? undefined : path.basename(options.golden),
      tolerance,
      routes:
        options.routes === undefined
          ? 'not judged: no --routes file (T007 dump)'
          : path.basename(options.routes),
    },
    cases: [],
    floats: [],
    crossings: { golden: [], between: [] },
    ties: [],
    llp: { judged: by.routes !== undefined, differences: [] },
    rows: 0,
    exit: 2,
  };
  const rows: Row[] = [];
  const tokens = new Set<string>();
  for (const kase of cases) {
    const entry: CaseReport = {
      id: kase.id,
      family: kase.family,
      verdict: 'error',
      compared: 0,
      differences: [],
      information: [],
    };
    report.cases.push(entry);
    try {
      const sideA = await runSide(options.a, kase, context);
      const sideB = await runSide(options.b, kase, context);
      for (const token of [sideA.token, sideB.token]) if (token) tokens.add(token);
      const requests = [kase.submit, ...kase.followUps];
      requests.forEach((request, i) => {
        const [a, b] = [sideA.answers[i], sideB.answers[i]];
        if (!a || !b) throw new Failure('a side gave fewer answers than the case asked');
        const judged = judge(kase.id, request, a, b, by);
        entry.differences.push(...judged.differences);
        entry.information.push(...judged.information);
        entry.compared += judged.compared;
        if (judged.floats.between || judged.floats.goldenA) report.floats.push(judged.floats);
        report.crossings.golden.push(...judged.differences.filter((d) => d.rule === 'crossing'));
        report.crossings.between.push(...judged.between);
        if (!judged.ordered) report.ties.push(`${kase.id}: ${judged.floats.exchange}`);
        report.llp.differences.push(...judged.llp);
        if (/\/result\.json(?:\.gz)?(?:\?|$)/.test(request.path) && a.status === 200)
          rows.push(...rowsOf(kase.id, jsonOf(a)));
      });
      const code = exitCode({ ...entry, golden: by.golden !== undefined });
      entry.verdict = code === 0 ? 'pass' : code === 1 ? 'differ' : 'nothing compared';
    } catch (error) {
      entry.verdict = 'error';
      entry.error = kindOf(error);
    }
  }
  report.rows = rows.length;
  report.exit = exitOf(report.cases);
  return { report, rows, tokens: [...tokens] };
}

/**
 * The run's exit, as parity.ts's: an error exits 2 whatever else; otherwise
 * any difference exits 1; otherwise nothing compared -- no case at all, or a
 * case whose two sides held nothing -- exits 2; otherwise 0.
 */
export function exitOf(cases: readonly CaseReport[]): 0 | 1 | 2 {
  if (cases.length === 0 || cases.some((c) => c.verdict === 'error')) return 2;
  if (cases.some((c) => c.verdict === 'differ')) return 1;
  return cases.some((c) => c.verdict === 'nothing compared') ? 2 : 0;
}

const summary = (f: FloatSummary) =>
  `${f.count} values, ${f.bitEqual} bit-equal, ${f.within} within 1e-12, max ${f.max}${f.maxAt ? ` (${f.maxAt})` : ''}`;

/** report.md: the run, each case's verdict and differences, the floats, crossings, ties, llp and rows. */
export function reportMarkdown(report: Report): string {
  const { run } = report;
  const line = (d: Found) =>
    `  - ${d.side ? `${d.side} ` : ''}${d.rule} ${d.at} (${d.exchange}): ${JSON.stringify(d.a ?? null)} | ${JSON.stringify(d.b ?? null)}`;
  const health = (h: Health) =>
    h.error
      ? `unreachable (${h.error})`
      : `${h.status}${h.fields ? ` ${JSON.stringify(h.fields)}` : ''}`;
  const out = [
    '# Replay report',
    '',
    `- Date: ${run.date}`,
    `- Release: A ${run.release.a ?? 'unknown'}, B ${run.release.b ?? 'unknown'}`,
    `- Health: A ${health(run.health.a)}; B ${health(run.health.b)}`,
    `- Golden: ${run.golden ?? 'none (the floats were not gated)'}, tolerance ${run.tolerance}`,
    `- llp: ${report.llp.judged ? `judged against ${run.routes}, ${report.llp.differences.length} against the rule (information)` : `NOT JUDGED (${run.routes})`}`,
    `- rows.tsv: ${report.rows} rows (to be checked against T007's dump)`,
    `- Exit: ${report.exit}`,
    '',
    '## Cases',
    '',
  ];
  for (const c of report.cases) {
    out.push(
      `- ${c.family}/${c.id}: ${c.verdict}, ${c.compared} compared${c.error ? ` (${c.error})` : ''}`
    );
    out.push(...c.differences.map(line));
  }
  out.push('', '## Floats', '');
  for (const f of report.floats) {
    out.push(`- ${f.case}, ${f.exchange}`);
    if (f.between) out.push(`  - between the sides: ${summary(f.between)}`);
    if (f.goldenA) out.push(`  - A against golden: ${summary(f.goldenA)}`);
    if (f.goldenB) out.push(`  - B against golden: ${summary(f.goldenB)}`);
  }
  out.push(
    '',
    '## 0.05 crossings',
    '',
    `- Against golden (fail): ${report.crossings.golden.length}`
  );
  out.push(...report.crossings.golden.map(line));
  out.push(`- Between the sides (reported): ${report.crossings.between.length}`);
  out.push(...report.crossings.between.map(line));
  out.push(
    '',
    '## Tie order (information)',
    '',
    `- Exchanges whose order differs: ${report.ties.length}`
  );
  out.push(...report.ties.map((t) => `  - ${t}`));
  out.push('', '## llp (information)', '');
  if (report.llp.judged)
    out.push(
      `- Against the rule: ${report.llp.differences.length}`,
      ...report.llp.differences.map(line)
    );
  else out.push(`- Not judged: ${run.routes}`);
  return `${out.join('\n')}\n`;
}

/** The report's text with every token written as `<token>`, encoded once or not at all. */
export function redacted(text: string, tokens: readonly string[]): string {
  let out = text;
  for (const token of tokens)
    for (const form of new Set([token, decodeURIComponent(token)]))
      out = out.replaceAll(form, '<token>');
  return out;
}

// Started directly rather than imported by a test (by its real path).
if (isEntry(import.meta.url)) {
  const usage: () => never = () => {
    console.error(
      'usage: replay.ts --a URL --b URL [--corpus DIR] [--only CASE]... [--family NAME]... [--golden FILE] [--tolerance 1e-10] [--routes FILE] [--fixture URL] [--out DIR] [--redact] [--timeout MS]'
    );
    process.exit(3);
  };
  let parsed;
  try {
    parsed = parseArgs({
      tokens: true,
      options: {
        a: { type: 'string' },
        b: { type: 'string' },
        corpus: { type: 'string', default: path.join(import.meta.dirname, 'corpus') },
        only: { type: 'string', multiple: true, default: [] },
        family: { type: 'string', multiple: true, default: [] },
        golden: { type: 'string' },
        tolerance: { type: 'string', default: String(GOLDEN_TOLERANCE) },
        routes: { type: 'string' },
        fixture: { type: 'string' },
        out: { type: 'string' },
        redact: { type: 'boolean', default: false },
        timeout: { type: 'string', default: '60000' },
      },
    });
  } catch {
    usage();
  }
  if (repeated(parsed.tokens, ['only', 'family'])) usage();
  const { values } = parsed;
  const base = (text: string | undefined) => {
    try {
      const url = new URL(text ?? '');
      return (url.protocol === 'http:' || url.protocol === 'https:') && !url.search && !url.hash;
    } catch {
      return false;
    }
  };
  const tolerance = Number(values.tolerance);
  const timeout = Number(values.timeout);
  if (!values.a || !values.b || !base(values.a) || !base(values.b)) usage();
  if (values.fixture !== undefined && !base(values.fixture)) usage();
  if (!(tolerance > 0 && tolerance <= GOLDEN_TOLERANCE)) usage();
  if (!Number.isInteger(timeout) || timeout <= 0) usage();
  if (values.family.some((family) => !FAMILIES.includes(family))) usage();
  const secret = process.env['REPLAY_HUMAN_SECRET'];
  let run: Replay;
  try {
    run = await replay({
      a: values.a,
      b: values.b,
      corpus: values.corpus,
      only: values.only,
      families: values.family,
      tolerance,
      timeout,
      ...(values.golden === undefined ? {} : { golden: values.golden }),
      ...(values.routes === undefined ? {} : { routes: values.routes }),
      ...(values.fixture === undefined ? {} : { fixture: values.fixture }),
      ...(secret ? { humanSecret: secret } : {}),
    });
  } catch (error) {
    console.error(`replay.ts: ${kindOf(error)}`);
    process.exit(2);
  }
  const hide = (text: string) => (values.redact ? redacted(text, run.tokens) : text);
  const markdown = hide(reportMarkdown(run.report));
  if (values.out) {
    mkdirSync(values.out, { recursive: true });
    writeFileSync(path.join(values.out, 'report.md'), markdown);
    writeFileSync(
      path.join(values.out, 'report.json'),
      hide(`${JSON.stringify(run.report, null, 2)}\n`)
    );
    writeFileSync(path.join(values.out, 'rows.tsv'), rowsTsv(run.rows));
  }
  console.log(markdown);
  process.exit(run.report.exit);
}
