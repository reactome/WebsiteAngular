#!/usr/bin/env node
/**
 * The replay (spec 040 T005, contracts/replay-harness.md): every corpus case
 * sent to two AnalysisServices, A (under test) and B (the other side), and
 * their answers judged by compare.ts's rules (research R2), each side also
 * against golden when one is given.
 *
 * - Each case's submission goes to A, then its follow-ups to A with A's own
 *   token; then the same to B with B's. Sides never interleave, so that one
 *   side's load does not touch the other's timings. A side whose submission
 *   gave no token has its follow-ups marked "not sent", a difference.
 * - Over node:http, as tools/java-parity/parity.ts, one request at a time.
 * - A request goes to A or B only. What a case names for a service to fetch
 *   may be the fixture server (`--fixture`, written `{fixture}`) and nothing
 *   else: any other address-like text in a path, header or body, encoded or
 *   not, refuses the case before any of its requests is sent (hostGuard).
 * - A case's body is inline, a file of the corpus's inputs/, or one of the
 *   site's analysis examples (`examples/<name>`); `{recent-token}` is filled
 *   with a token dated a day before the run (recentToken).
 * - Each follow-up is judged against golden for the shape its own request asks
 *   (shapeOf: compare.ts's Shape), never one chosen by hand: an importable-only
 *   answer's TOTAL against golden's TOTAL-importable. Golden does not judge an
 *   imported result (a case's `golden: "imported"`); the report lists each
 *   under "Golden not judged" (NOT_IMPORTED).
 * - A follow-up that sends its case's submission again must get the side's
 *   first token back (`same-input-twice`).
 * - `llp` is judged against each pathway's routes as T007's `dump` gives them
 *   (`--routes`, readRoutes): a gate, or, with `--llp information`, reported
 *   only (T008's run of today's Java against itself, whose `llp` R2 measured
 *   changing on two pathways). Without the file the report says `llp` was not
 *   judged; it never passes in silence. `--golden` needs it: a gated run
 *   judges `llp` too.
 * - Each request is judged against its case's `expect` (status, content type,
 *   error): a gate, or, with `--expect information`, reported only, for two
 *   unfixed Javas compared with each other (T005a, T008), the corpus's expect
 *   values being the fixed Java's; the sides are judged against each other
 *   all the same. A gated run (`--golden`) judges them: usage with it.
 * - The report (data-model.md, "Comparison report") holds no answer text: a
 *   string from an answer is written as its digest, and so is any word of a
 *   path, key or message that is not one the harness or the contract knows
 *   (safeText). `--redact` also writes every token either side minted as
 *   `<token>`.
 * - Every report request (`/report/`), a submission or a follow-up, carries
 *   the human pass the candidate's gateways read (human-pass.ts), signed here
 *   with their test-only secret from REPLAY_HUMAN_SECRET.
 * - `--out` gets report.md, report.json and rows.tsv: each pathway's n, p and
 *   k as research R3 derives them from A's answers (rowsOf), checked by
 *   golden.ts's own reader before it is written, what golden.ts --from reads.
 *   With `--dump DIR` (T007's dump of the corpus's cases,
 *   deploy/analysis-export) rows.tsv is the dump's rows, golden's (research
 *   R3), and the derived rows cross-check every row they can derive
 *   (crossChecked): what does not agree, but for the two kinds of row Java's
 *   answers cannot give, is an error. With `--golden` too, golden must hold
 *   the dump's rows for each case of the run it holds (heldToDump), and a
 *   picked case with interactors on needs `--dump` beside `--golden` (usage
 *   without it, exit 3: only the dump says which pathways result.json leaves
 *   out).
 *
 * Usage:
 *   node tools/analysis-gateway/replay/replay.ts --a URL --b URL [--corpus DIR]
 *     [--only CASE]... [--family NAME]... [--except CASE]... [--golden FILE] [--tolerance 1e-10]
 *     [--routes FILE] [--dump DIR] [--llp gate|information] [--expect gate|information]
 *     [--fixture URL] [--out DIR] [--redact] [--timeout MS]
 * Exit: an error exits 2 whatever else; otherwise any difference exits 1;
 * otherwise nothing compared (no case, or a case whose two sides held nothing)
 * exits 2; otherwise 0. Usage is 3.
 */
import { createHash, createHmac } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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
  isObject,
  type Json,
  llpRule,
  goldenCases,
  type Shape,
  type Statistics,
  statisticsOf,
  statisticsOfCsv,
  statusAndType,
  strictOrder,
  tokenOf,
} from './compare.ts';
import { readRows } from './golden.ts';
import { fileInside } from './inside.ts';
import { byText, readTsv } from './tsv.ts';
import type { AnalysisResource } from '../../../projects/contract/analysis.ts';

// ---------------------------------------------------------------------------
// The corpus

/** The families of data-model.md, "Corpus case", each a folder of cases/. */
export const FAMILIES: readonly string[] = [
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

/** What an answer must be: its status, its content type as sent, and whether it is an error. */
interface Expect {
  status: number;
  contentType?: string;
  error?: boolean;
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
  /**
   * `imported`: the case imports a result, whose p-values and FDRs are the
   * file's, stored and given back, never computed, so not judged against
   * golden (research R2, "Golden and follow-ups").
   */
  golden?: 'imported';
  /**
   * The case needs the fixed Java's fetch rules (FR-025) to be answered at
   * all: today's Java waits forever on a URL that never answers. Not sent
   * with `--expect information` (two unfixed Javas), listed instead.
   */
  fixedOnly?: true;
}

/** A refusal or failure whose message is the harness's own words, never an answer's. */
class Failure extends Error {}

/**
 * Options that do not go together (contracts/replay-harness.md: usage), found
 * by replay() itself where the command line cannot tell (a picked case with
 * interactors on, read from the corpus): the command line exits 3 on it, as
 * on any other misuse, never 2.
 */
export class Usage extends Failure {}

/** Refuses an object with a field not in `known`: a misspelt one would otherwise be ignored. */
function onlyKnown(value: { [key: string]: Json }, known: readonly string[], where: string): void {
  const unknown = Object.keys(value).filter((key) => !known.includes(key));
  if (unknown.length) throw new Error(`${where}: unknown field ${unknown.join(', ')}`);
}

/** A case's `expect`, checked. */
function expectOf(value: Json | undefined, where: string): Expect {
  if (!isObject(value) || typeof value['status'] !== 'number')
    throw new Error(`${where}: expect needs a status`);
  onlyKnown(value, ['status', 'contentType', 'error'], `${where} expect`);
  const { status, contentType, error } = value;
  if (contentType !== undefined && typeof contentType !== 'string')
    throw new Error(`${where}: expect's contentType must be text`);
  if (error !== undefined && typeof error !== 'boolean')
    throw new Error(`${where}: expect's error must be true or false`);
  return {
    status,
    ...(contentType === undefined ? {} : { contentType }),
    ...(error === undefined ? {} : { error }),
  };
}

/** One request of a case file, checked: a refusal names where. */
function requestOf(value: Json | undefined, where: string, expect?: Json): CaseRequest {
  if (!isObject(value)) throw new Error(`${where} is not an object`);
  onlyKnown(value, ['method', 'path', 'headers', 'body', 'bodyFile', 'expect'], where);
  const { method = 'GET', path: at, headers = {}, body, bodyFile } = value;
  if (typeof method !== 'string' || typeof at !== 'string')
    throw new Error(`${where}: method and path must be text`);
  if (!isObject(headers)) throw new Error(`${where}: headers must be an object`);
  const texts: Record<string, string> = {};
  for (const [name, text] of Object.entries(headers)) {
    if (typeof text !== 'string') throw new Error(`${where}: headers must be text`);
    texts[name] = text;
  }
  if (
    (body !== undefined && typeof body !== 'string') ||
    (bodyFile !== undefined && typeof bodyFile !== 'string')
  )
    throw new Error(`${where}: body and bodyFile must be text`);
  if (body !== undefined && bodyFile !== undefined)
    throw new Error(`${where}: body or bodyFile, not both`);
  const wanted = expect ?? value['expect'];
  return {
    method,
    path: at,
    headers: texts,
    ...(typeof body === 'string' ? { body } : {}),
    ...(typeof bodyFile === 'string' ? { bodyFile } : {}),
    ...(wanted === undefined ? {} : { expect: expectOf(wanted, where) }),
  };
}

/** An import operation's path: the one submission an imported result comes from. */
const IMPORT = /^\/AnalysisService\/import\//;

/** A case file, checked against its place (`cases/<family>/<id>.json`) and data-model.md's fields. */
export function readCase(text: string, family: string, id: string): Case {
  const where = `case ${family}/${id}`;
  let value: Json;
  try {
    value = JSON.parse(text) as Json;
  } catch {
    throw new Error(`${where} is not JSON`);
  }
  if (!isObject(value)) throw new Error(`${where} is not an object`);
  onlyKnown(
    value,
    [
      'id',
      'family',
      'submit',
      'followUps',
      'expect',
      'exercises',
      'species',
      'golden',
      'fixedOnly',
    ],
    where
  );
  if (value['id'] !== id || value['family'] !== family)
    throw new Error(`${where}: its id and family must be its file's and folder's`);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error(`${where}: id must be kebab-case`);
  if (value['expect'] === undefined) throw new Error(`${where} has no expect`);
  if (isObject(value['submit']) && value['submit']['expect'] !== undefined)
    throw new Error(`${where}: the submission's expect is the case's`);
  const followUps = value['followUps'] ?? [];
  if (!Array.isArray(followUps)) throw new Error(`${where}: followUps must be a list`);
  const exercises = value['exercises'] ?? [];
  if (!Array.isArray(exercises) || exercises.some((tag) => typeof tag !== 'string'))
    throw new Error(`${where}: exercises must be a list of tags`);
  const species = value['species'];
  if (species !== undefined && typeof species !== 'string' && typeof species !== 'number')
    throw new Error(`${where}: species must be a name or an id`);
  const golden = value['golden'];
  if (golden !== undefined && golden !== 'imported')
    throw new Error(`${where}: golden is "imported" or absent`);
  const fixedOnly = value['fixedOnly'];
  if (fixedOnly !== undefined && fixedOnly !== true)
    throw new Error(`${where}: fixedOnly is true or absent`);
  const submit = requestOf(value['submit'], `${where} submit`, value['expect']);
  if (golden !== undefined && (family !== 'import' || !IMPORT.test(submit.path)))
    throw new Error(`${where}: golden "imported" is for an import case, submitted to /import/`);
  return {
    id,
    family,
    submit,
    followUps: followUps.map((f, i) => requestOf(f, `${where} followUps[${i}]`)),
    ...(golden === undefined ? {} : { golden }),
    ...(fixedOnly === undefined ? {} : { fixedOnly }),
  };
}

/**
 * The corpus's cases, by family then id, those `only` and `families` name (all
 * when empty), but for those `except` names (T008: the fixed rules' cases, left
 * out of a run of today's Java), which may name a case of any family. A name
 * that is no case (for `only`, none of the families picked), or that both
 * `only` and `except` give, is refused.
 */
export function readCorpus(
  dir: string,
  only: string[] = [],
  families: string[] = [],
  except: string[] = []
): Case[] {
  const both = only.filter((id) => except.includes(id));
  if (both.length) throw new Error(`--only and --except both name ${both.join(', ')}`);
  const cases: Case[] = [];
  // The ids of the families picked, and of the whole corpus: --except may name
  // a case of any family, so one list serves a run made family by family.
  const picked: string[] = [];
  const all: string[] = [];
  for (const family of FAMILIES) {
    let files: string[];
    try {
      files = readdirSync(path.join(dir, 'cases', family));
    } catch {
      continue;
    }
    const pick = !families.length || families.includes(family);
    for (const file of files.filter((f) => f.endsWith('.json')).sort()) {
      const id = file.slice(0, -'.json'.length);
      all.push(id);
      if (!pick) continue;
      picked.push(id);
      if ((only.length && !only.includes(id)) || except.includes(id)) continue;
      cases.push(readCase(readFileSync(path.join(dir, 'cases', family, file), 'utf8'), family, id));
    }
  }
  const missing = [
    ...only.filter((id) => !picked.includes(id)),
    ...except.filter((id) => !all.includes(id)),
  ];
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
 * A boolean parameter as Spring reads it: true, on, yes, 1 or false, off, no,
 * 0, in any case; anything else is not one (undefined).
 */
export function springBoolean(text: string | undefined): boolean | undefined {
  const value = text?.trim().toLowerCase();
  if (value === undefined) return undefined;
  if (['true', 'on', 'yes', '1'].includes(value)) return true;
  if (['false', 'off', 'no', '0'].includes(value)) return false;
  return undefined;
}

/**
 * What a request asks of its case's golden rows (compare.ts's Shape), from its
 * own parameters, read as Spring reads them (a parameter given twice is its
 * values joined by commas): a subset when it narrows the pathways (a page or
 * page size, `min` or `max`, `species` (T007: golden holds every species'), `includeDisease` false, one resource other than
 * TOTAL, by parameter or by a download's path, or a `/filter/` or `/page/`
 * operation); `pValue=X`, the filter; `importableOnly` true. Anything else is
 * a full answer, judged on every golden row of its case.
 */
export function shapeOf(requestPath: string): Shape {
  const url = new URL(requestPath, 'http://replay.invalid');
  const param = (name: string) =>
    url.searchParams.has(name) ? url.searchParams.getAll(name).join(',') : undefined;
  const resource =
    param('resource') ?? /\/download\/[^/]+\/pathways\/([^/]+)\//.exec(url.pathname)?.[1];
  const subset =
    ['page', 'pageSize', 'min', 'max', 'species'].some((name) => url.searchParams.has(name)) ||
    springBoolean(param('includeDisease')) === false ||
    (resource !== undefined && resource.toUpperCase() !== 'TOTAL') ||
    /\/(?:filter|page)\//.test(url.pathname);
  const filter = param('pValue');
  if (filter !== undefined && !(Number(filter) > 0 && Number(filter) <= 1))
    throw new Failure('the request asks a pValue filter that is not a p-value');
  return {
    ...(subset ? { subset } : {}),
    ...(springBoolean(param('importableOnly')) ? { importableOnly: true } : {}),
    ...(filter === undefined ? {} : { pValue: Number(filter) }),
  };
}

/** A double as Java's Double.toHexString writes it, what golden.ts's parseHexDouble reads. */
export function hexDouble(value: number): string {
  if (!Number.isFinite(value) || value < 0 || Object.is(value, -0))
    throw new Failure('a ratio is not a non-negative number');
  if (value === 0) return '0x0.0p0';
  const bits = bitsOf(value);
  const exponent = Number(bits >> 52n);
  const fraction =
    (bits & ((1n << 52n) - 1n)).toString(16).padStart(13, '0').replace(/0+$/, '') || '0';
  return exponent === 0 ? `0x0.${fraction}p-1022` : `0x1.${fraction}p${exponent - 1023}`;
}

/** A download of the stored result (`result.json`, gzipped or not), in any shape. */
export const isStoredResult = (at: string) => /\/result\.json(?:\.gz)?(?:\?|$)/.test(at);

/** rows.tsv's columns (data-model.md, "Golden row"; golden.ts's input). */
const ROW_COLUMNS = ['case', 'stId', 'resource', 'n', 'p_hex', 'k'];

/** One rows.tsv line, cells in ROW_COLUMNS's order. */
type Row = string[];

/** A found mapping download's header, as Java writes it (DownloadHelper.getIdentifiersFoundMappingCVS). */
const mappingHeader = (total: boolean) => [
  'Submitted identifier',
  'Found identifier',
  ...(total ? ['Resource'] : []),
];

/**
 * The distinct main identifiers a found mapping download
 * (`entities/found/{download}`) holds, each a (resource, id) pair, as
 * data-model.md's stored result has a main identifier: TOTAL's download holds
 * every resource's, and one id in two resources is two. With `only`, those of
 * that resource alone (of TOTAL's).
 *
 * Read as Java writes it: TOTAL's names each main identifier's resource, a
 * resource's own download holds that resource alone with no such column, and
 * every line is its cells joined by commas, unquoted (a `"` in a submitted
 * identifier is part of it). A header other than Java's for the download,
 * or a row whose cells do not fit it, is refused.
 */
function mainIdentifierPairs(csv: string, download = 'TOTAL', only?: string): Set<string> {
  const lines = csv.split('\n').map((line) => line.replace(/\r$/, ''));
  while (lines.length > 1 && lines.at(-1) === '') lines.pop();
  const [head = '', ...rows] = lines;
  // Java reads the path's resource in any case (resource.toUpperCase()).
  const total = download.toUpperCase() === 'TOTAL';
  const header = mappingHeader(total);
  if (head !== header.join(','))
    throw new Failure(`a found mapping download without Java's header, ${header.join(',')}`);
  const ids = new Set<string>();
  rows.forEach((line, i) => {
    const cells = line.split(',');
    if (cells.length !== header.length)
      throw new Failure(
        `a found mapping download's row ${i + 2} has ${cells.length} cells where Java's header has ${header.length}`
      );
    const [, main = '', of = download] = cells;
    if (main !== '' && (only === undefined || of === only)) ids.add(`${of}\t${main}`);
  });
  return ids;
}

/** How many distinct main identifiers a found mapping download holds (mainIdentifierPairs). */
export const mainIdentifiers = (csv: string, download = 'TOTAL', only?: string) =>
  mainIdentifierPairs(csv, download, only).size;

/**
 * What a stored result's pathways found through an interactor, each the
 * (resource, id) pair analysis-core's sample counts it as
 * (`EnrichmentAnalysis.analyse`): the interactor's accession (an interaction's
 * `id`) under the resource of each main identifier it interacts with. With
 * `only`, those of that resource alone. The found mapping download leaves
 * them out: it holds the entities' main identifiers alone.
 */
export function interactorIdentifiers(stored: Json, only?: string): Set<string> {
  const ids = new Set<string>();
  const pathways = isObject(stored) ? stored['pathways'] : undefined;
  for (const pathway of Array.isArray(pathways) ? pathways : []) {
    const data = isObject(pathway) ? pathway['data'] : undefined;
    const interactors = isObject(data) ? (data['interactors'] ?? []) : [];
    if (!Array.isArray(interactors))
      throw new Failure("a stored pathway's interactors are not a list");
    for (const interactor of interactors) {
      const mapsTo = isObject(interactor) ? interactor['mapsTo'] : undefined;
      if (!Array.isArray(mapsTo)) throw new Failure('a found interactor without its mapsTo');
      for (const interaction of mapsTo) {
        const id = isObject(interaction) ? interaction['id'] : undefined;
        const withs = isObject(interaction) ? interaction['interactsWith'] : undefined;
        if (typeof id !== 'string' || !Array.isArray(withs))
          throw new Failure('an interaction without its id or interactsWith');
        for (const main of withs) {
          const resource = isObject(main) ? main['resource'] : undefined;
          if (typeof resource !== 'string')
            throw new Failure('an interaction whose interactsWith has no resource');
          if (only === undefined || resource === only) ids.add(`${resource}\t${id}`);
        }
      }
    }
  }
  return ids;
}

/** What rowsOf made of one case: its rows, and the resources it could not derive n for. */
interface Derived {
  rows: Row[];
  underived: string[];
}

/**
 * Research R3's n, p and k for each pathway and resource of a stored result
 * (`result.json`), as analysis-core passes them to its binomial test (T007's
 * `dump` checks each against analysis-core's own):
 * - k its found count: `entitiesAndInteractorsFound` with interactors on, else
 *   `entitiesFound`.
 * - p its ratio: `interactorsRatio` with interactors on, else `entitiesRatio`.
 * - n the distinct main identifiers (resource, id) of the resource's found
 *   mapping download (`mappings`, by resource), with interactors on together
 *   with those found through an interactor (interactorIdentifiers), plus the
 *   not-found count.
 * - A resource the case downloaded no mapping for takes its rows of `TOTAL`'s,
 *   which holds every resource's, each row naming its own. A case that
 *   downloads both is refused if they disagree.
 * - A resource with neither, or none of whose rows TOTAL's holds, is not
 *   derived, and named (`underived`).
 * - A stored result of any other shape -- a pathway without its data or
 *   statistics, a statistics row without its numbers -- is refused, never
 *   skipped.
 */
export function rowsOf(
  caseId: string,
  stored: Json,
  mappings: ReadonlyMap<string, string>
): Derived {
  if (!isObject(stored) || !Array.isArray(stored['pathways']) || !Array.isArray(stored['notFound']))
    throw new Failure('the stored result has no pathways or notFound list');
  const summary = stored['summary'];
  if (!isObject(summary) || typeof summary['interactors'] !== 'boolean')
    throw new Failure('the stored result does not say whether interactors were on');
  const interactors = summary['interactors'];
  const notFound = stored['notFound'].length;
  const total = mappings.get('TOTAL');
  const sizes = new Map<string, number | undefined>();
  /** The resource's main identifiers: by its own download, else by TOTAL's rows of it; and its interactors. */
  const size = (resource: string) => {
    if (!sizes.has(resource)) {
      const own = mappings.get(resource);
      const inTotal =
        total === undefined
          ? undefined
          : mainIdentifierPairs(total, 'TOTAL', resource === 'TOTAL' ? undefined : resource);
      const ids =
        own === undefined || resource === 'TOTAL' ? inTotal : mainIdentifierPairs(own, resource);
      if (ids !== undefined && inTotal !== undefined && ids.size !== inTotal.size)
        throw new Failure(
          "a resource's found mapping download and TOTAL's rows of it hold different main identifiers"
        );
      const found = new Set([
        ...(ids ?? []),
        ...(interactors && ids !== undefined
          ? interactorIdentifiers(stored, resource === 'TOTAL' ? undefined : resource)
          : []),
      ]);
      // No download of its own, and none of TOTAL's rows naming it: not derived.
      sizes.set(
        resource,
        ids === undefined || (own === undefined && found.size === 0) ? undefined : found.size
      );
    }
    return sizes.get(resource);
  };
  const rows: Row[] = [];
  const underived = new Set<string>();
  for (const pathway of stored['pathways']) {
    const stId = isObject(pathway) ? pathway['stId'] : undefined;
    const data = isObject(pathway) ? pathway['data'] : undefined;
    const statistics = isObject(data) ? data['statistics'] : undefined;
    if (typeof stId !== 'string' || !Array.isArray(statistics))
      throw new Failure('a stored pathway without its stId, data or statistics');
    for (const row of statistics) {
      const resource = isObject(row) ? row['resource'] : undefined;
      const p = isObject(row) ? row[interactors ? 'interactorsRatio' : 'entitiesRatio'] : undefined;
      const k = isObject(row)
        ? row[interactors ? 'entitiesAndInteractorsFound' : 'entitiesFound']
        : undefined;
      if (typeof resource !== 'string' || typeof p !== 'number' || typeof k !== 'number')
        throw new Failure('a statistics row without its resource, found count or ratio');
      const main = size(resource);
      if (main === undefined) underived.add(resource);
      else rows.push([caseId, stId, resource, String(main + notFound), hexDouble(p), String(k)]);
    }
  }
  return { rows, underived: [...underived] };
}

/**
 * T007's `dump` of the corpus's cases (deploy/analysis-export), read whole:
 * analysis-core's own n, p and k for each case, pathway and resource
 * (`stats.tsv`, rows.tsv's columns and `entities`, the entities found in the
 * pathway), and what each case's sample holds that no pathway its
 * result.json keeps shows (`unplaced.tsv`, `case`, `resource`, `id`). Golden's
 * rows are the dump's (research R3); the answer's derivation cross-checks them.
 */
export interface Dump {
  rows: Map<string, { row: Row; entities: number }[]>;
  unplaced: Map<string, Set<string>>;
}

export function readDump(stats: string, unplaced: string): Dump {
  const dump: Dump = { rows: new Map(), unplaced: new Map() };
  for (const { line, cells } of readTsv(stats, {
    what: 'dump',
    columns: [...ROW_COLUMNS, 'entities'],
    key: ['case', 'stId', 'resource'],
  })) {
    const row = ROW_COLUMNS.map((column) => cells[column] ?? '');
    const entities = Number(cells['entities']);
    if (!Number.isInteger(entities) || entities < 0)
      throw new Error(`dump line ${line}: entities must be a whole number`);
    const [caseId = ''] = row;
    dump.rows.set(caseId, [...(dump.rows.get(caseId) ?? []), { row, entities }]);
  }
  readRows(stats);
  // analysis-core lists a case's hit pathways from a HashSet of objects hashed by
  // identity, so two dumps of one analysis.bin can list tied rows in other orders;
  // sorted, rows.tsv and golden's file are the same for the same numbers.
  const by = ({ row: [, stId = '', resource = ''] }: { row: Row }) => `${stId}\t${resource}`;
  for (const rows of dump.rows.values()) rows.sort((x, y) => byText(by(x), by(y)));
  // A header alone is an empty list: no case's sample need hold any.
  if (unplaced.trim() !== 'case\tresource\tid')
    for (const { cells } of readTsv(unplaced, {
      what: 'unplaced',
      columns: ['case', 'resource', 'id'],
      key: ['case', 'resource', 'id'],
    })) {
      const { case: caseId = '', resource = '', id = '' } = cells;
      dump.unplaced.set(caseId, (dump.unplaced.get(caseId) ?? new Set()).add(`${resource}\t${id}`));
    }
  return dump;
}

/** What the cross-check found in one case: research R3's two known reasons a row is not derivable, counted. */
export interface CrossCheck {
  /** Golden's rows for the case: the dump's. */
  rows: Row[];
  /** Derived rows equal to the dump's. */
  agree: number;
  /** The dump's rows for a pathway found through an interactor alone, which result.json leaves out. */
  interactorOnly: number;
  /** Rows whose n the answer cannot give: the sample holds identifiers result.json shows nowhere. */
  unplaced: number;
  /** The pathways result.json leaves out, so golden does not ask it for them. */
  absent: Set<string>;
}

/**
 * A case's derived rows (rowsOf) checked against the dump's, every row it can
 * derive, which must agree. Two kinds of row cannot be derived from Java's
 * answers, each recognised only when it is exactly that (research R3, T007):
 * - a pathway found through an interactor alone: no entity found in it, and
 *   result.json (`ExternalAnalysisResult`) leaves it out, so it has no row;
 * - a row whose n is short by exactly the identifiers of its resource that the
 *   sample holds and no pathway of result.json shows (a main identifier found
 *   in no hit pathway, which the found mapping download leaves out), its p
 *   and k equal; none of those identifiers may be in the downloads or the
 *   stored result's interactors.
 * Anything else that differs refuses the case.
 */
export function crossChecked(
  derived: readonly Row[],
  stored: Json,
  mappings: ReadonlyMap<string, string>,
  dump: Dump,
  caseId: string
): CrossCheck {
  const dumped = dump.rows.get(caseId);
  if (!dumped) throw new Failure('the dump holds no row for the case');
  const unplaced = dump.unplaced.get(caseId) ?? new Set<string>();
  const shown = new Set(unplaced.size ? interactorIdentifiers(stored) : []);
  for (const [resource, csv] of unplaced.size ? mappings : [])
    for (const pair of mainIdentifierPairs(csv, resource)) shown.add(pair);
  if ([...unplaced].some((pair) => shown.has(pair)))
    throw new Failure(
      "an identifier the dump says result.json shows nowhere is in the case's answers"
    );
  const inStored = new Set(
    isObject(stored) && Array.isArray(stored['pathways'])
      ? stored['pathways'].map((p) => (isObject(p) ? p['stId'] : undefined))
      : []
  );
  const key = ([, stId = '', resource = '']: Row) => `${stId} ${resource}`;
  const mine = new Map(derived.map((row) => [key(row), row]));
  const check: CrossCheck = {
    rows: [],
    agree: 0,
    interactorOnly: 0,
    unplaced: 0,
    absent: new Set(),
  };
  const differ: string[] = [];
  const said = (row: Row | undefined) => (row ? row.slice(3).join(' ') : 'none');
  for (const { row, entities } of dumped) {
    check.rows.push(row);
    const [, stId = '', resource = '', n = ''] = row;
    if (resource === 'TOTAL-importable') continue;
    const ours = mine.get(key(row));
    mine.delete(key(row));
    const short = [...unplaced].filter(
      (pair) => resource === 'TOTAL' || pair.startsWith(`${resource}\t`)
    ).length;
    if (!ours && entities === 0 && !inStored.has(stId)) {
      check.interactorOnly++;
      check.absent.add(stId);
    } else if (ours && said(ours) === said(row)) check.agree++;
    else if (
      ours &&
      ours[4] === row[4] &&
      ours[5] === row[5] &&
      short > 0 &&
      Number(ours[3]) + short === Number(n)
    )
      check.unplaced++;
    // The key is the answer's (scrubbed); the values are numbers, and the dump's own.
    else differ.push(`${safeText(key(row))}: ${said(ours)} | dump ${said(row)}`);
  }
  for (const [at, ours] of mine) differ.push(`${safeText(at)}: ${said(ours)} | dump none`);
  if (differ.length)
    throw new Failure(
      `${differ.length} of its rows (n p k) differ from the dump's: ${differ.slice(0, 3).join('; ')}`
    );
  return check;
}

/**
 * Golden and the dump are one release's numbers twice: golden is made from the
 * dump's rows (research R3). So every case of the run that golden holds must
 * have the dump's rows in golden, n, p and k alike, row for row. Golden made
 * from another dump (another release's, or an older corpus's) is refused
 * before anything is sent: its rows would otherwise be judged as the services'
 * differences. A golden file without its n, p_hex and k (golden.ts writes
 * them) cannot be held to the dump, and is refused with it.
 */
function heldToDump(goldenText: string, dump: Dump, cases: readonly Case[]): void {
  const header = goldenText.slice(0, goldenText.indexOf('\n')).split('\t');
  if (!['n', 'p_hex', 'k'].every((column) => header.includes(column)))
    throw new Failure('golden has no n, p_hex and k to hold to the dump (golden.ts writes them)');
  const inGolden = new Map<string, Set<string>>();
  for (const { cells } of readTsv(goldenText, {
    what: 'golden',
    columns: ROW_COLUMNS,
    key: ['case', 'stId', 'resource'],
  })) {
    const row = ROW_COLUMNS.map((column) => cells[column] ?? '');
    const [caseId = ''] = row;
    inGolden.set(caseId, (inGolden.get(caseId) ?? new Set()).add(row.join('\t')));
  }
  for (const { id } of cases) {
    const golden = inGolden.get(id);
    if (!golden) continue;
    const dumped = new Set((dump.rows.get(id) ?? []).map(({ row }) => row.join('\t')));
    const differ =
      [...golden].filter((row) => !dumped.has(row)).length +
      [...dumped].filter((row) => !golden.has(row)).length;
    if (differ)
      throw new Failure(
        `golden and the dump differ on case ${id} (${differ} rows): golden was not made from this dump`
      );
  }
}

/** rows.tsv's text: its header, then a line per row. */
export function rowsTsv(rows: Row[]): string {
  return `${[ROW_COLUMNS, ...rows].map((row) => row.join('\t')).join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// What the report may hold

/**
 * Names the report may write as they are: the fields of the contract's
 * answers and of the recorded ones, the downloads' columns, and the
 * harness's own words. Any other word of a path, key or message is digested.
 */
const KNOWN = new Set(
  [
    // The answers' fields (projects/contract/analysis.ts, fixtures/).
    'columnNames data dbId entities entitiesAndInteractorsCount entitiesAndInteractorsFound',
    'entitiesCount entitiesFDR entitiesFound entitiesPValue entitiesRatio exp expression',
    'expressionSummary fdr filtered found gsaMethod gsaToken id identifiersNotFound inDisease',
    'includeDisease interactors interactorsCount interactorsFound interactorsRatio llp mapsTo max',
    'min name notFound pValue pathways pathwaysFound projection ratio reactions reactionsCount',
    'reactionsFound reactionsRatio resource resourceSummary resources sampleName server species',
    'speciesID speciesSummary stId statistics summary taxID taxId text token total type version',
    'warnings curatedFound curatedTotal expNames fileName foundEntities foundInteractors ids',
    'interactorsTotal interactsWith pathway code reason messages',
    // The downloads' columns, word by word.
    'Pathway identifier name #Entities found total Entities ratio pValue FDR #Reactions',
    'Reactions Species Submitted entities Mapped Found reaction identifiers hit interactor',
    'Interacts with Identifier Resource',
    // The harness's own.
    'row header cells status content-type error kind length body before after sent FDRs A B',
  ].flatMap((line) => line.split(' '))
);

/** The contract's resources: words the report may write as they are. */
const RESOURCES: Record<AnalysisResource | 'TOTAL-importable', true> = {
  TOTAL: true,
  'TOTAL-importable': true,
  UNIPROT: true,
  ENSEMBL: true,
  CHEBI: true,
  IUPHAR: true,
  MIRBASE: true,
  NCBI_PROTEIN: true,
  EMBL: true,
  COMPOUND: true,
  PUBCHEM_COMPOUND: true,
};

/** A word that holds no answer text whatever its source: a number, a stable id, a digest key. */
const SAFE_WORD = /^(?:-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|R-[A-Z]{3,4}-\d+|[0-9a-f]{16})(?:#\d+)?$/;

/** A digest standing for some answer text: the same text, the same digest. */
const digest = (text: string) =>
  `sha256:${createHash('sha256').update(text).digest('hex').slice(0, 12)}`;

/** Whether a word from an answer may be written as it is: a stable id, a contract resource or a number. */
const harmless = (word: string) => Object.hasOwn(RESOURCES, word) || SAFE_WORD.test(word);

/**
 * A path or key built from an answer (`pathways[R-HSA-1].entities.pValue`,
 * `R-HSA-1 TOTAL fdr`), with every word that is not harmless or a name the
 * contract or the harness knows (KNOWN) written as its digest. Lower-case
 * words get no pass: an answer's own text is untrusted whatever its case.
 */
export function safeText(text: string): string {
  return text.replace(/[^\s.[\]():,;|]+/g, (word) =>
    KNOWN.has(word) || harmless(word) ? word : digest(word)
  );
}

/** `message` with each of `values` (taken from an answer) that is not harmless written as its digest. */
function scrubbed(message: string, values: Iterable<string>): string {
  let out = message;
  for (const value of new Set(values))
    if (value !== '' && !harmless(value)) out = out.replaceAll(value, digest(value));
  return out;
}

/** The rules whose values are taken from an answer, so a string among them is written as its digest. */
const BODY_RULES = new Set(['exact', 'csv', 'expression', 'body', 'token', 'llp']);
/** The words those rules write themselves. */
const OWN_WORDS = new Set(['present', 'missing', 'not in the hierarchy']);

/** A value as the report may hold it: a string from an answer as its digest and length, never itself. */
function reported(rule: string, value: Json | undefined): Json | undefined {
  if (typeof value !== 'string' || !BODY_RULES.has(rule) || OWN_WORDS.has(value)) return value;
  return `${digest(value)} (${value.length} chars)`;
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

/**
 * An error as the report may hold it: a Failure's own words, or a plain Error
 * the replay's modules throw reading the harness's own files (a case, golden,
 * the routes: they name a case, a line, a flag); else only its kind, a system
 * error's code or another error's name. JSON.parse's SyntaxError quotes the
 * text it read, so never its message. An error raised reading an answer never
 * reaches here as it was: judge words it itself (fromAnswer), and rows.tsv's
 * refusal has the answer's values scrubbed out.
 */
function kindOf(error: unknown): string {
  if (!(error instanceof Error)) return 'error';
  if ('code' in error && typeof error.code === 'string') return error.code;
  return error instanceof Failure || error.constructor === Error ? error.message : error.name;
}

/** A file a flag names, read; one that cannot be read named by its flag. */
function flagFile(flag: string, file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    throw new Failure(`${flag} ${path.basename(file)} cannot be read (${kindOf(error)})`);
  }
}

/** A compare.ts reading of an answer: its one refusal (an answer naming TOTAL-importable) in the harness's words. */
function fromAnswer<T>(read: () => T): T {
  try {
    return read();
  } catch {
    throw new Failure(
      'an answer names TOTAL-importable, which no answer names (importable-only is TOTAL)'
    );
  }
}

/**
 * Schemes refused whatever follows their colon: WHATWG's special schemes, which
 * a URL parser reads a host from even without slashes (`http:evil`), and
 * `mailto` and `gopher`, which name a host of their own.
 */
const REFUSED_SCHEMES = /^(?:https?|ftp|file|wss?|mailto|gopher)$/i;

/** Headers that name a host for the service to believe: refused naming any but the fixture's. */
const HOST_HEADERS = new Set(['host', 'x-forwarded-host', 'forwarded']);

/** `text` and what decoding its percent escapes, again and again, makes of it. */
function decodings(text: string): string[] {
  const forms = [text];
  for (let i = 0; i < 4; i++) {
    const last = forms.at(-1) ?? '';
    const next = last.replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16))
    );
    if (next === last) break;
    forms.push(next);
  }
  return forms;
}

/**
 * Whether `text` names anywhere but the fixture server. In it, and in each
 * percent-decoding of it, with ASCII tab, LF and CR taken out as a URL parser
 * takes them out, and every `<fixture origin>/` taken out next: any scheme
 * left followed by a slash or backslash, any REFUSED_SCHEMES whatever follows,
 * or two slashes or backslashes (a protocol-relative `//host`). So an `@`, `;`
 * or anything else between the fixture's origin and its slash is refused with
 * it, as is the fixture's origin itself without one.
 */
export function namesOtherHost(text: string, fixture: string | undefined): boolean {
  for (const decoded of decodings(text)) {
    let form = decoded.replace(/[\t\n\r]/g, '');
    if (fixture) form = form.replaceAll(`${fixture}/`, ' ');
    for (const [, scheme = '', next = ''] of form.matchAll(/([a-z][a-z0-9+.-]*):(.?)/gi))
      if (REFUSED_SCHEMES.test(scheme) || next === '/' || next === '\\') return true;
    if (/[/\\]{2}/.test(form)) return true;
  }
  return false;
}

/**
 * Whether a header names a host but the fixture's: Host and X-Forwarded-Host
 * by their value, Forwarded by each `host=`; with no fixture, any of them.
 */
export function headerNamesOtherHost(
  name: string,
  value: string,
  fixture: string | undefined
): boolean {
  const header = name.toLowerCase();
  if (!HOST_HEADERS.has(header)) return false;
  const own = fixture === undefined ? undefined : new URL(fixture).host;
  const hosts =
    header === 'forwarded'
      ? [...value.matchAll(/host\s*=\s*"?([^";,\s]*)/gi)].map(([, host = '']) => host)
      : value.split(',').map((host) => host.trim());
  return hosts.length === 0 || hosts.some((host) => host.toLowerCase() !== own);
}

/** One request to `base` (a path under it), within `timeout` in all, the body included. */
function send(base: string, outgoing: Outgoing, timeout: number): Promise<Answer> {
  const url = new URL(base);
  const prefix = url.pathname.replace(/\/$/, '');
  if (!/^\/(?![/\\])/.test(outgoing.path))
    throw new Failure('a request path must be a path under the base, not an address');
  const transport = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise<Answer>((resolve, reject) => {
    const req = transport(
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

/** A GET with nothing but its path. */
const get = (base: string, at: string, timeout: number) =>
  send(base, { method: 'GET', path: at, headers: {}, body: undefined }, timeout);

/** The cookie the site's gateways read as a human pass (human-pass.ts), signed with `secret`, good for an hour. */
export function humanCookie(secret: string, now = Date.now()): string {
  const signed = `replay.${now + 3_600_000}`;
  return `ra_human=${signed}.${createHmac('sha256', secret).update(signed).digest('base64url')}`;
}

/**
 * The site's analysis examples, which a case names as `bodyFile:
 * "examples/<name>"`: read where the site serves them from, so the corpus
 * holds no copy to drift (and no copy of the 2.6 MB tissue example).
 */
export const EXAMPLES = path.join(
  import.meta.dirname,
  '../../../projects/pathway-browser/src/assets/data/analysis-examples'
);

/**
 * `{recent-token}`: a token analysis-core could have made a day before the
 * run (its name `yyyyMMddHHmmss_1`, local time, Base64, URL-encoded), which no
 * service holds: Tokenizer.shouldBeAlive's "within 7 days" case, which a fixed
 * date would leave after a week.
 */
export function recentToken(now = Date.now()): string {
  const day = new Date(now - 86_400_000);
  const two = (n: number) => String(n).padStart(2, '0');
  const name =
    `${day.getFullYear()}${two(day.getMonth() + 1)}${two(day.getDate())}` +
    `${two(day.getHours())}${two(day.getMinutes())}${two(day.getSeconds())}`;
  return encodeURIComponent(Buffer.from(`${name}_1`).toString('base64'));
}

/** What one run needs to send a case. */
/**
 * A case's `bodyFile`: a file of the corpus's inputs/, or `examples/<name>`, one
 * of the site's analysis examples; undefined if it is neither (fileInside).
 * The replay sends it, and dump-cases.ts gives the exporter the same file.
 */
export function bodyFileOf(corpus: string, name: string): string | undefined {
  const example = /^examples\/(.+)$/.exec(name)?.[1];
  return fileInside(example ? EXAMPLES : path.join(corpus, 'inputs'), example ?? name);
}

/** Whether a submission's path turns interactors on, as Spring reads `interactors`. */
export const interactorsOn = (submitPath: string): boolean =>
  springBoolean(
    new URL(submitPath, 'http://case.invalid').searchParams.get('interactors') ?? undefined
  ) === true;

export interface Context {
  corpus: string;
  timeout: number;
  fixture: string | undefined;
  humanSecret: string | undefined;
}

/**
 * A case's request with `{fixture}` filled in and its body read, refused if
 * anything in it names a host but the fixture server. Every request of a
 * case is made so before any is sent.
 */
export function vetted(request: CaseRequest, context: Context): Outgoing {
  const fill = (text: string) => {
    text = text.replaceAll('{recent-token}', () => recentToken());
    if (!text.includes('{fixture}')) return text;
    if (!context.fixture) throw new Failure('the case names {fixture}, and no --fixture was given');
    return text.replaceAll('{fixture}', context.fixture);
  };
  let body: Buffer | undefined;
  if (request.bodyFile !== undefined) {
    let file: string | undefined;
    try {
      file = bodyFileOf(context.corpus, request.bodyFile);
    } catch (error) {
      throw new Failure(
        `bodyFile ${request.bodyFile} is not in the corpus inputs (${kindOf(error)})`
      );
    }
    if (!file) throw new Failure('a bodyFile must be a file in the corpus inputs');
    body = Buffer.from(fill(readFileSync(file, 'latin1')), 'latin1');
  } else if (request.body !== undefined) body = Buffer.from(fill(request.body));
  const headers = Object.fromEntries(Object.entries(request.headers).map(([k, v]) => [k, fill(v)]));
  const at = fill(request.path);
  const named = [at, ...Object.keys(headers), ...Object.values(headers), body?.toString('latin1')];
  if (
    named.some((text) => text !== undefined && namesOtherHost(text, context.fixture)) ||
    Object.entries(headers).some(([name, value]) =>
      headerNamesOtherHost(name, value, context.fixture)
    )
  )
    throw new Failure('the case names a host other than the fixture server');
  return { method: request.method, path: at, headers, body };
}

/** A request with the human pass the contract gives every report request, a submission's too. */
function passed(request: Outgoing, context: Context): Outgoing {
  if (!/\/report\//.test(request.path)) return request;
  if (!context.humanSecret) throw new Failure('a report request needs REPLAY_HUMAN_SECRET');
  return { ...request, headers: { ...request.headers, cookie: humanCookie(context.humanSecret) } };
}

/** A vetted follow-up for one side: its token in, the human pass on a report. Undefined: not sendable, no token. */
function forSide(request: Outgoing, token: string | undefined, context: Context) {
  if (request.path.includes('{token}') && token === undefined) return undefined;
  const at = token === undefined ? request.path : request.path.replaceAll('{token}', token);
  return passed({ ...request, path: at }, context);
}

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

/** One side's answers to a case, in its order (undefined: not sent, no token), and the token it minted. */
interface Side {
  answers: (Answer | undefined)[];
  token: string | undefined;
}

/** The token an answer carries, if it is JSON that holds one; any other answer is judged as it is. */
function tokenIn(answer: Answer): string | undefined {
  if (bodyKind(answer) !== 'json' || !answer.body.length) return undefined;
  try {
    return tokenOf(jsonOf(answer));
  } catch {
    return undefined;
  }
}

async function runSide(base: string, requests: Outgoing[], context: Context): Promise<Side> {
  const [submit, ...followUps] = requests;
  if (!submit) throw new Failure('a case without a submission');
  const submitted = await send(base, passed(submit, context), context.timeout);
  // Without one, the submission is judged as the answer it is, and its follow-ups go unsent.
  const token = tokenIn(submitted);
  const answers: (Answer | undefined)[] = [submitted];
  for (const followUp of followUps) {
    const outgoing = forSide(followUp, token, context);
    answers.push(outgoing ? await send(base, outgoing, context.timeout) : undefined);
  }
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
  /** What golden, though given, did not judge in this case, and why: listed, not a failure on its own. */
  notJudged: string[];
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
    routes: string | undefined;
    dump: string | undefined;
    /** The cases --except left out. */
    except: string[];
  };
  /** What failed outside any case: rows.tsv refused, the report not written. */
  errors: string[];
  cases: CaseReport[];
  floats: Floats[];
  crossings: { golden: Found[]; between: Found[] };
  ties: string[];
  llp: { judged: 'gate' | 'information' | 'not judged'; differences: Found[] };
  /** What the corpus's expect values found: a gate, or with --expect information reported only. */
  expect: { judged: Mode; differences: Found[] };
  /** With --expect information, the cases marked fixedOnly: not sent, neither compared nor passed. */
  fixedOnly: string[];
  /** How many p-values and FDRs golden judged over the run: none, with golden given, exits 2. */
  goldenJudged: number;
  /**
   * rows.tsv: how many rows; the resources not derived; with --dump, its rows
   * (the dump's) over how many cases, the derivable ones that agree with it,
   * and those not derivable, by reason (CrossCheck).
   */
  rows: {
    count: number;
    underived: string[];
    dump?: {
      cases: number;
      rows: number;
      agree: number;
      interactorOnly: number;
      unplaced: number;
    };
  };
  exit: 0 | 1 | 2;
}

/** A `/health` answer: its status, and of its JSON only what names no host (numbers, flags, release, checksum). */
interface Health {
  status?: number;
  error?: string;
  fields?: Record<string, Json>;
}

function found(differences: Difference[], exchange: string, side?: 'A' | 'B'): Found[] {
  return differences.map(({ rule, at, a, b }) => ({
    exchange,
    ...(side ? { side } : {}),
    rule,
    at: safeText(at),
    a: reported(rule, a),
    b: reported(rule, b),
  }));
}

/** How `llp` (against the routes) or the corpus's expect values are judged: as a gate, or as information. */
type Mode = 'gate' | 'information';

/** What the run judges with beyond the two answers. */
interface Judge {
  golden: ((caseId: string) => Statistics) | undefined;
  tolerance: number;
  routes: Map<string, boolean[]> | undefined;
  llp: Mode;
  expect: Mode;
  /**
   * The case's pathways found through an interactor alone, which result.json
   * leaves out (Java's ExternalAnalysisResult rule, not a difference): golden
   * does not ask a stored result for them.
   */
  absent?: Set<string>;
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
  /** What the request's expect found, either side: in `differences` too when a gate. */
  expect: Found[];
  /** The p-values and FDRs golden judged, both sides. */
  goldenJudged: number;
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
  if (expect.error !== undefined && answer.status >= 400 !== expect.error)
    differences.push({ rule: 'expect', at: 'error', a: answer.status >= 400, b: expect.error });
  return differences;
}

/** The comparisons judge adds up. */
interface Part {
  differences: Difference[];
  information: string[];
  compared: number;
  floats?: FloatSummary;
}

/**
 * Why golden does not judge an imported result (research R2, "Golden and
 * follow-ups"): its statistics are the file's, which no service computes.
 */
const NOT_IMPORTED = "an imported result: its statistics are the file's, not computed";

/** One exchange's answers. Either side's may be missing: its follow-up was not sent, having no token. */
function judge(
  caseId: string,
  request: CaseRequest,
  a: Answer | undefined,
  b: Answer | undefined,
  by: Judge
): Judged {
  const exchange = `${request.method} ${request.path}`;
  const judged: Judged = {
    differences: [],
    information: [],
    compared: 0,
    floats: { case: caseId, exchange },
    between: [],
    ordered: true,
    llp: [],
    expect: [],
    goldenJudged: 0,
  };
  if (!a || !b) {
    for (const [side, answer] of [
      ['A', a],
      ['B', b],
    ] as const)
      if (!answer)
        judged.differences.push(
          ...found(
            [{ rule: 'follow-up', at: 'sent', a: 'not sent: no token', b: 'sent' }],
            exchange,
            side
          )
        );
    return judged;
  }
  judged.expect = [
    ...found(expected(a, request.expect), exchange, 'A'),
    ...found(expected(b, request.expect), exchange, 'B'),
  ];
  judged.differences.push(
    ...found(statusAndType(a, b), exchange),
    ...(by.expect === 'gate' ? judged.expect : [])
  );
  if ((a.body.length === 0) !== (b.body.length === 0))
    judged.differences.push(
      ...found([{ rule: 'body', at: 'length', a: a.body.length, b: b.body.length }], exchange)
    );
  const kind = bodyKind(a);
  // An answer with no body (Spring's 406) is its status and content type, compared above.
  if (a.body.length === 0 && b.body.length === 0) judged.compared += 1;
  if (a.body.length === 0 || b.body.length === 0) return judged;
  if (kind !== bodyKind(b)) {
    judged.differences.push(
      ...found([{ rule: 'body', at: 'kind', a: kind, b: bodyKind(b) }], exchange)
    );
    return judged;
  }
  let left: Statistics = new Map();
  let right: Statistics = new Map();
  /**
   * One comparison's differences and count. Its information is written here
   * from its numbers, not taken as compare.ts words it: those lines carry the
   * answers' own stIds and server. No float line for answers with no statistics.
   */
  const add = (part: Part, label: string, side?: 'A' | 'B') => {
    judged.differences.push(...found(part.differences, exchange, side));
    judged.compared += part.compared;
    if (part.information.some((line) => line.startsWith('server: ')))
      judged.information.push('server: differs between the sides');
    if (!part.floats || part.floats.count === 0) return undefined;
    const floats = { ...part.floats, maxAt: safeText(part.floats.maxAt) };
    judged.information.push(`${side ? `${side} ` : ''}${label}: ${summary(floats)}`);
    return floats;
  };
  if (kind === 'json') {
    const x = jsonOf(a);
    const y = jsonOf(b);
    const between = add(
      fromAnswer(() => compareAnswers(x, y)),
      'p-values and FDRs between the sides'
    );
    if (between) judged.floats.between = between;
    left = fromAnswer(() => statisticsOf(x));
    right = fromAnswer(() => statisticsOf(y));
    judged.ordered = strictOrder(x, y);
    judged.information.unshift(`strict order: ${judged.ordered ? 'identical' : 'differs'}`);
    if (by.routes) {
      const filtered = /\/filter\/species\//.test(request.path);
      judged.llp = [
        ...found(llpRule(x, by.routes, filtered), exchange, 'A'),
        ...found(llpRule(y, by.routes, filtered), exchange, 'B'),
      ];
    }
  } else if (kind === 'csv') {
    const resource = /\/pathways\/([^/]+)\//.exec(request.path)?.[1] ?? 'TOTAL';
    const [x, y] = [a.body.toString('utf8'), b.body.toString('utf8')];
    const between = add(
      fromAnswer(() => compareCsv(x, y, resource)),
      'p-values and FDRs between the sides'
    );
    if (between) judged.floats.between = between;
    left = fromAnswer(() => statisticsOfCsv(x, resource));
    right = fromAnswer(() => statisticsOfCsv(y, resource));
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
  if (left.size || right.size)
    judged.information.push(`0.05 crossings between the sides: ${judged.between.length}`);
  if (by.llp === 'gate') judged.differences.push(...judged.llp);
  if (by.golden && (left.size || right.size)) {
    // An importable-only answer's TOTAL is judged against golden's
    // TOTAL-importable, rows.tsv's from the dump (compare.ts's goldenFor).
    const shape = shapeOf(request.path);
    const whole = by.golden(caseId);
    const truth =
      by.absent?.size && isStoredResult(request.path)
        ? new Map([...whole].filter(([key]) => !by.absent?.has(key.slice(0, key.indexOf(' ')))))
        : whole;
    const label = `p-values and FDRs against golden, within ${by.tolerance}`;
    const againstA = compareWithGolden(left, truth, shape, by.tolerance);
    const againstB = compareWithGolden(right, truth, shape, by.tolerance);
    judged.goldenJudged = againstA.compared + againstB.compared;
    const goldenA = add(againstA, label, 'A');
    const goldenB = add(againstB, label, 'B');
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
  /** Cases left out of the run, by id (T008), listed in the report. */
  except?: string[];
  golden?: string;
  tolerance?: number;
  routes?: string;
  /** T007's dump of the corpus's cases (deploy/analysis-export): rows.tsv checked against it, and its TOTAL-importable rows. */
  dump?: string;
  llp?: Mode;
  /** `information`: two unfixed Javas, the corpus's expect values (the fixed Java's) reported only. */
  expect?: Mode;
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

/** One base's `/health` and release, as the report may hold them; a side that did not answer is asked nothing more. */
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

/** A request as a key: header names in lower case and sorted, as HTTP reads them. */
const requestKey = ({ method, path: at, headers, body, bodyFile }: CaseRequest) =>
  JSON.stringify([
    method.toUpperCase(),
    at,
    Object.entries(headers)
      .map(([name, value]) => [name.toLowerCase(), value])
      .sort(([x = ''], [y = '']) => (x < y ? -1 : x > y ? 1 : 0)),
    body,
    bodyFile,
  ]);

/** Whether a follow-up sends its case's submission again (`same-input-twice`). */
export const repeats = (submit: CaseRequest, request: CaseRequest) =>
  requestKey(submit) === requestKey(request);

/** A repeated submission's answer must give the side's first token back, as Java does (T033). */
function firstToken(side: Side, answer: Answer | undefined): Difference[] {
  if (!answer || side.token === undefined || tokenIn(answer) === side.token) return [];
  return [{ rule: 'repeat', at: 'token', a: 'not the first token', b: 'the first token' }];
}

/** The resource a found mapping download was made for, from its path. */
const mappingResource = (at: string) =>
  /\/download\/[^/]+\/entities\/found\/([^/]+)\//.exec(at)?.[1];

/** Runs every case on both sides and judges them. Usage problems throw before anything is sent. */
export async function replay(options: ReplayOptions): Promise<Replay> {
  if (options.llp === 'information' && options.routes === undefined)
    throw new Usage('--llp information needs --routes');
  // A gated run judges llp too (spec.md Story 1, scenario 4): never "NOT JUDGED" beside a pass.
  if (options.golden !== undefined && options.routes === undefined)
    throw new Usage('--golden needs --routes');
  // A gated run is judged whole; the expect values are the fixed Java's, as golden is.
  if (options.expect === 'information' && options.golden !== undefined)
    throw new Usage('--expect information is for two unfixed Javas, never a run with --golden');
  const timeout = options.timeout ?? 60_000;
  const tolerance = options.tolerance ?? GOLDEN_TOLERANCE;
  const except = options.except ?? [];
  const cases = readCorpus(options.corpus, options.only, options.families, except);
  // With interactors on, result.json leaves out the pathways found through an
  // interactor alone; only the dump says which (research R3), so without it
  // golden would report each as a row missing from the answer (T008).
  const interacting = cases.find((kase) => interactorsOn(kase.submit.path));
  if (options.golden !== undefined && options.dump === undefined && interacting)
    throw new Usage(`--golden needs --dump for a case with interactors on (${interacting.id})`);
  const goldenText =
    options.golden === undefined ? undefined : flagFile('--golden', options.golden);
  // Golden read whole before anything is sent: a malformed file is an error, never a pass.
  const goldenOf = goldenText === undefined ? undefined : goldenCases(goldenText);
  const by: Judge = {
    golden:
      goldenOf === undefined
        ? undefined
        : (caseId) => {
            const known = goldenOf.get(caseId);
            if (!known) throw new Failure(`golden holds no row for case ${caseId}`);
            return known;
          },
    tolerance,
    routes:
      options.routes === undefined ? undefined : readRoutes(flagFile('--routes', options.routes)),
    llp: options.llp ?? 'gate',
    expect: options.expect ?? 'gate',
  };
  // The dump read whole before anything is sent, as golden is.
  const dump =
    options.dump === undefined
      ? undefined
      : readDump(
          flagFile('--dump', path.join(options.dump, 'stats.tsv')),
          flagFile('--dump', path.join(options.dump, 'unplaced.tsv'))
        );
  if (goldenText !== undefined && dump !== undefined) heldToDump(goldenText, dump, cases);
  const context: Context = {
    corpus: options.corpus,
    timeout,
    fixture: options.fixture === undefined ? undefined : new URL(options.fixture).origin,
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
      routes: options.routes === undefined ? undefined : path.basename(options.routes),
      dump: options.dump === undefined ? undefined : path.basename(options.dump),
      except,
    },
    errors: [],
    cases: [],
    floats: [],
    crossings: { golden: [], between: [] },
    ties: [],
    llp: { judged: by.routes ? by.llp : 'not judged', differences: [] },
    expect: { judged: by.expect, differences: [] },
    fixedOnly: [],
    goldenJudged: 0,
    rows: {
      count: 0,
      underived: [],
      ...(dump === undefined
        ? {}
        : { dump: { cases: 0, rows: 0, agree: 0, interactorOnly: 0, unplaced: 0 } }),
    },
    exit: 2,
  };
  const rows: Row[] = [];
  const tokens = new Set<string>();
  for (const kase of cases) {
    if (kase.fixedOnly && by.expect === 'information') {
      report.fixedOnly.push(kase.id);
      continue;
    }
    const entry: CaseReport = {
      id: kase.id,
      family: kase.family,
      verdict: 'error',
      compared: 0,
      differences: [],
      information: [],
      notJudged: [],
    };
    report.cases.push(entry);
    try {
      const requests = [kase.submit, ...kase.followUps];
      // Every request's hosts checked before any is sent.
      const outgoing = requests.map((request) => vetted(request, context));
      const sideA = await runSide(options.a, outgoing, context);
      const sideB = await runSide(options.b, outgoing, context);
      for (const token of [sideA.token, sideB.token]) if (token) tokens.add(token);
      const imported = kase.golden === 'imported';
      // rows.tsv's rows, from A's main stored result (never an importable-only
      // one, whatever their order) and found mapping downloads, before judging,
      // and checked against the dump's when one is given.
      let stored: Json | undefined;
      const mappings = new Map<string, string>();
      requests.forEach((request, i) => {
        const a = sideA.answers[i];
        if (a?.status !== 200) return;
        if (isStoredResult(request.path) && !shapeOf(request.path).importableOnly)
          stored = jsonOf(a);
        const resource = mappingResource(request.path);
        if (resource) mappings.set(resource, a.body.toString('utf8'));
      });
      // A refusal deriving the rows makes the case an error, but only once its
      // exchanges are judged, so that their differences are reported with it;
      // golden does not judge a case whose rows could not be read.
      let derived: Derived | undefined;
      let check: CrossCheck | undefined;
      let refused: Error | undefined;
      try {
        derived = stored === undefined || imported ? undefined : rowsOf(kase.id, stored, mappings);
        if (derived && dump && stored !== undefined)
          check = crossChecked(derived.rows, stored, mappings, dump, kase.id);
      } catch (error) {
        refused = error instanceof Error ? error : new Failure('the rows could not be derived');
      }
      if (imported && by.golden) entry.notJudged.push(NOT_IMPORTED);
      const caseBy: Judge =
        imported || refused !== undefined
          ? { ...by, golden: undefined }
          : { ...by, absent: check?.absent ?? new Set() };
      requests.forEach((request, i) => {
        const [a, b] = [sideA.answers[i], sideB.answers[i]];
        const judged = judge(kase.id, request, a, b, caseBy);
        report.goldenJudged += judged.goldenJudged;
        if (i > 0 && repeats(kase.submit, request))
          entry.differences.push(
            ...found(firstToken(sideA, a), judged.floats.exchange, 'A'),
            ...found(firstToken(sideB, b), judged.floats.exchange, 'B')
          );
        entry.differences.push(...judged.differences);
        entry.information.push(...judged.information);
        entry.compared += judged.compared;
        if (judged.floats.between || judged.floats.goldenA) report.floats.push(judged.floats);
        report.crossings.golden.push(...judged.differences.filter((d) => d.rule === 'crossing'));
        report.crossings.between.push(...judged.between);
        if (!judged.ordered) report.ties.push(`${kase.id}: ${judged.floats.exchange}`);
        report.llp.differences.push(...judged.llp);
        report.expect.differences.push(...judged.expect);
      });
      if (refused !== undefined) throw refused;
      if (derived) {
        report.rows.underived.push(
          ...derived.underived.map((resource) => `${kase.id} ${safeText(resource)}`)
        );
        rows.push(...(check?.rows ?? derived.rows));
        if (report.rows.dump && check) {
          report.rows.dump.cases++;
          report.rows.dump.rows += check.rows.length;
          report.rows.dump.agree += check.agree;
          report.rows.dump.interactorOnly += check.interactorOnly;
          report.rows.dump.unplaced += check.unplaced;
        }
      }
      const code = exitCode({ ...entry, golden: by.golden !== undefined });
      entry.verdict = code === 0 ? 'pass' : code === 1 ? 'differ' : 'nothing compared';
    } catch (error) {
      entry.verdict = 'error';
      entry.error = kindOf(error);
    }
  }
  if (rows.length)
    try {
      // golden.ts --from's own rules: no empty key, whole n and k, p in [0, 1], k at most n.
      readRows(rowsTsv(rows));
    } catch (error) {
      // Its message may quote a row's stId or resource: the answer's, so scrubbed.
      const values = rows.flatMap(([, stId = '', resource = '']) => [stId, resource]);
      report.errors.push(`rows.tsv refused: ${scrubbed(kindOf(error), values)}`);
      rows.length = 0;
    }
  report.rows.count = rows.length;
  report.exit = exitOf(
    report.cases,
    report.errors,
    by.golden !== undefined && report.goldenJudged === 0
  );
  return { report, rows, tokens: [...tokens] };
}

/**
 * The run's exit, as parity.ts's: an error (a case's, or the run's) exits 2
 * whatever else; otherwise any difference exits 1; otherwise nothing compared
 * -- no case at all, a case whose two sides held nothing, or golden given and
 * judging no statistic in the whole run -- exits 2; otherwise 0.
 */
export function exitOf(
  cases: readonly CaseReport[],
  errors: readonly string[] = [],
  goldenJudgedNothing = false
): 0 | 1 | 2 {
  if (errors.length || cases.length === 0 || cases.some((c) => c.verdict === 'error')) return 2;
  if (cases.some((c) => c.verdict === 'differ')) return 1;
  return goldenJudgedNothing || cases.some((c) => c.verdict === 'nothing compared') ? 2 : 0;
}

/** What report.md says of rows.tsv and the dump. */
const rowsDump = ({ run, rows }: Report) =>
  rows.dump
    ? `, the dump's (${run.dump}, ${rows.dump.rows} rows over ${rows.dump.cases} cases); derivable rows: ${rows.dump.agree} agree; ${rows.dump.interactorOnly + rows.dump.unplaced} not derivable, by reason: ${rows.dump.interactorOnly} a pathway found through an interactor alone (result.json leaves it out), ${rows.dump.unplaced} an n short by identifiers result.json shows nowhere`
    : ", NOT checked against T007's dump (no --dump), and no TOTAL-importable rows";

const summary = (f: FloatSummary) =>
  `${f.count} values, ${f.bitEqual} bit-equal, ${f.within} within 1e-12, max ${f.max}${f.maxAt ? ` (${f.maxAt})` : ''}`;

/** report.md: the run, each case's verdict and differences, the floats, crossings, ties, llp and rows. */
export function reportMarkdown(report: Report): string {
  const { run, llp, expect } = report;
  const notJudged = report.cases.flatMap((c) => c.notJudged.map((why) => `${c.id}: ${why}`));
  const line = (d: Found) =>
    `  - ${d.side ? `${d.side} ` : ''}${d.rule} ${d.at} (${d.exchange}): ${JSON.stringify(d.a ?? null)} | ${JSON.stringify(d.b ?? null)}`;
  const health = (h: Health) =>
    h.error
      ? `unreachable (${h.error})`
      : `${h.status}${h.fields ? ` ${JSON.stringify(h.fields)}` : ''}`;
  const llpLine =
    llp.judged === 'not judged'
      ? "NOT JUDGED (no --routes file: T007's dump)"
      : `judged against ${run.routes}, ${llp.differences.length} against the rule (${llp.judged === 'gate' ? 'a gate' : 'information, --llp information'})`;
  const expectLine =
    expect.judged === 'gate'
      ? 'a gate'
      : `information (--expect information), ${expect.differences.length} against the corpus's expect values`;
  const out = [
    '# Replay report',
    '',
    `- Date: ${run.date}`,
    `- Release: A ${run.release.a ?? 'unknown'}, B ${run.release.b ?? 'unknown'}`,
    `- Health: A ${health(run.health.a)}; B ${health(run.health.b)}`,
    `- Golden: ${run.golden ?? 'none (the floats were not gated)'}, tolerance ${run.tolerance}`,
    ...(run.golden === undefined
      ? []
      : [
          report.goldenJudged
            ? `- Golden judged ${report.goldenJudged} p-values and FDRs${notJudged.length ? `; NOT JUDGED: ${notJudged.length} (under "Golden not judged")` : ''}`
            : '- Golden JUDGED NOTHING in the whole run (exit 2)',
        ]),
    `- llp: ${llpLine}`,
    `- rows.tsv: ${report.rows.count} rows${rowsDump(report)}${report.rows.underived.length ? `; not derived, no found mapping download: ${report.rows.underived.join(', ')}` : ''}`,
    `- Expect: ${expectLine}`,
    `- Left out (--except): ${run.except.length ? run.except.join(', ') : 'none'}`,
    ...report.errors.map((error) => `- Error: ${error}`),
    `- Exit: ${report.exit}`,
    '',
    '## Cases',
    '',
  ];
  for (const c of report.cases) {
    // R2's letter: a case whose sides held nothing but a status compared nothing.
    const verdict = c.verdict === 'nothing compared' ? 'nothing compared (status only)' : c.verdict;
    out.push(
      `- ${c.family}/${c.id}: ${verdict}, ${c.compared} compared${c.error ? ` (${c.error})` : ''}`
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
  out.push('', '## llp', '', `- ${llpLine}`, ...llp.differences.map(line));
  if (expect.judged === 'information')
    out.push('', '## Expect (information)', '', `- ${expectLine}`, ...expect.differences.map(line));
  if (report.fixedOnly.length)
    out.push(
      '',
      "## Not sent: the fixed Java's rules only (--expect information)",
      '',
      ...report.fixedOnly.map((id) => `- ${id}`)
    );
  if (notJudged.length)
    out.push('', '## Golden not judged', '', ...notJudged.map((why) => `- ${why}`));
  return `${out.join('\n')}\n`;
}

/** The report's text with every token written as `<token>`, encoded once or not at all. */
export function redacted(text: string, tokens: readonly string[]): string {
  let out = text;
  for (const token of tokens) {
    let decoded = token;
    try {
      decoded = decodeURIComponent(token);
    } catch {
      // A malformed token is hidden as it came.
    }
    for (const form of new Set([token, decoded])) out = out.replaceAll(form, '<token>');
  }
  return out;
}

// Started directly rather than imported by a test (by its real path).
if (isEntry(import.meta.url)) {
  const usage: () => never = () => {
    console.error(
      'usage: replay.ts --a URL --b URL [--corpus DIR] [--only CASE]... [--family NAME]... [--except CASE]... [--golden FILE] [--tolerance 1e-10] [--routes FILE] [--dump DIR] [--llp gate|information] [--expect gate|information] [--fixture URL] [--out DIR] [--redact] [--timeout MS]'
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
        except: { type: 'string', multiple: true, default: [] },
        golden: { type: 'string' },
        tolerance: { type: 'string', default: String(GOLDEN_TOLERANCE) },
        routes: { type: 'string' },
        dump: { type: 'string' },
        llp: { type: 'string', default: 'gate' },
        expect: { type: 'string', default: 'gate' },
        fixture: { type: 'string' },
        out: { type: 'string' },
        redact: { type: 'boolean', default: false },
        timeout: { type: 'string', default: '60000' },
      },
    });
  } catch {
    usage();
  }
  if (repeated(parsed.tokens, ['only', 'family', 'except'])) usage();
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
  const { llp, expect } = values;
  if (!values.a || !values.b || !base(values.a) || !base(values.b)) usage();
  if (values.fixture !== undefined && !base(values.fixture)) usage();
  if (!(tolerance > 0 && tolerance <= GOLDEN_TOLERANCE)) usage();
  if (!Number.isInteger(timeout) || timeout <= 0) usage();
  if (values.family.some((family) => !FAMILIES.includes(family))) usage();
  if (llp !== 'gate' && llp !== 'information') usage();
  if (llp === 'information' && values.routes === undefined) usage();
  if (values.golden !== undefined && values.routes === undefined) usage();
  if (expect !== 'gate' && expect !== 'information') usage();
  if (expect === 'information' && values.golden !== undefined) usage();
  const secret = process.env['REPLAY_HUMAN_SECRET'];
  let run: Replay;
  try {
    run = await replay({
      a: values.a,
      b: values.b,
      corpus: values.corpus,
      only: values.only,
      families: values.family,
      except: values.except,
      tolerance,
      timeout,
      llp,
      expect,
      ...(values.golden === undefined ? {} : { golden: values.golden }),
      ...(values.routes === undefined ? {} : { routes: values.routes }),
      ...(values.dump === undefined ? {} : { dump: values.dump }),
      ...(values.fixture === undefined ? {} : { fixture: values.fixture }),
      ...(secret ? { humanSecret: secret } : {}),
    });
  } catch (error) {
    console.error(`replay.ts: ${kindOf(error)}`);
    process.exit(error instanceof Usage ? 3 : 2);
  }
  const hide = (text: string) => (values.redact ? redacted(text, run.tokens) : text);
  if (values.out) {
    try {
      mkdirSync(values.out, { recursive: true });
      writeFileSync(path.join(values.out, 'rows.tsv'), rowsTsv(run.rows));
      writeFileSync(
        path.join(values.out, 'report.json'),
        hide(`${JSON.stringify(run.report, null, 2)}\n`)
      );
      writeFileSync(path.join(values.out, 'report.md'), hide(reportMarkdown(run.report)));
    } catch (error) {
      // The report still goes to the terminal, saying why it is not in --out.
      run.report.errors.push(`--out not written: ${kindOf(error)}`);
      run.report.exit = 2;
    }
  }
  console.log(hide(reportMarkdown(run.report)));
  process.exit(run.report.exit);
}
