// @vitest-environment node
//
// The contract's analysis types against what the AnalysisService really answers
// (spec 010 Story 5; every JSON operation, spec 040 T026). Every answer the
// end-to-end recordings and tools/analysis-types/recorded hold is compiled as a
// value of the type `AnalysisRoutes` gives its operation, so a field the type
// does not declare, a field it requires that an answer lacks, or a value of the
// wrong kind is a compile error here rather than a guess in the code that
// reads it.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AnalysisResult, AnalysisRoutes } from '../../projects/contract/analysis.ts';
import type { HarEntry } from '../api-types/answers.ts';
import {
  compileAnswers,
  describe as describeProblem,
  optionalFields,
  ROOT,
  type Answer,
} from '../api-types/compile.ts';

const HARS = path.join(ROOT, 'e2e', 'har');
const RECORDED = path.join(import.meta.dirname, 'recorded');
const CONTRACT = path.join(ROOT, 'projects/contract/analysis.ts');
const REPORT_CONTRACT = path.join(ROOT, 'projects/contract/analysis-report.ts');

/**
 * The contract's operations, every one: the compiler holds this to
 * `AnalysisRoutes`, a key missing or extra failing the type check.
 */
const OPERATIONS = {
  'GET /AnalysisService/identifier/{id}': true,
  'GET /AnalysisService/identifier/{id}/projection': true,
  'POST /AnalysisService/identifiers/': true,
  'POST /AnalysisService/identifiers/projection': true,
  'POST /AnalysisService/identifiers/form': true,
  'POST /AnalysisService/identifiers/form/projection': true,
  'POST /AnalysisService/identifiers/url': true,
  'POST /AnalysisService/identifiers/url/projection': true,
  'POST /AnalysisService/mapping/': true,
  'POST /AnalysisService/mapping/projection': true,
  'POST /AnalysisService/mapping/form': true,
  'POST /AnalysisService/mapping/form/projection': true,
  'POST /AnalysisService/mapping/url': true,
  'POST /AnalysisService/mapping/url/projection': true,
  'POST /AnalysisService/import/': true,
  'POST /AnalysisService/import/form': true,
  'POST /AnalysisService/import/url': true,
  'GET /AnalysisService/species/homoSapiens/{species}': true,
  'GET /AnalysisService/token/{token}': true,
  'GET /AnalysisService/token/{token}/filter/species/{species}': true,
  'POST /AnalysisService/token/{token}/filter/pathways': true,
  'GET /AnalysisService/token/{token}/resources': true,
  'GET /AnalysisService/token/{token}/notFound': true,
  'GET /AnalysisService/token/{token}/page/{pathway}': true,
  'GET /AnalysisService/token/{token}/pathways/binned': true,
  'POST /AnalysisService/token/{token}/found/all': true,
  'GET /AnalysisService/token/{token}/found/all/{pathway}': true,
  'GET /AnalysisService/token/{token}/found/entities/{pathway}': true,
  'GET /AnalysisService/token/{token}/found/interactors/{pathway}': true,
  'GET /AnalysisService/token/{token}/reactions/{pathway}': true,
  'POST /AnalysisService/token/{token}/reactions/pathways': true,
  'GET /AnalysisService/download/{token}/result.json': true,
  'GET /AnalysisService/token/{token}/counts/{resource}': true,
} satisfies Record<keyof AnalysisRoutes, true>;

/** The operations answering a result: the compiler holds this to every one. */
type ResultOperation = {
  [K in keyof AnalysisRoutes]: AnalysisRoutes[K] extends AnalysisResult ? K : never;
}[keyof AnalysisRoutes];
const RESULTS = {
  'GET /AnalysisService/identifier/{id}': true,
  'GET /AnalysisService/identifier/{id}/projection': true,
  'POST /AnalysisService/identifiers/': true,
  'POST /AnalysisService/identifiers/projection': true,
  'POST /AnalysisService/identifiers/form': true,
  'POST /AnalysisService/identifiers/form/projection': true,
  'POST /AnalysisService/identifiers/url': true,
  'POST /AnalysisService/identifiers/url/projection': true,
  'GET /AnalysisService/species/homoSapiens/{species}': true,
  'GET /AnalysisService/token/{token}': true,
} satisfies Record<ResultOperation, true>;

/** The operations whose answer names an analysis type, its own or its summary's. */
type TypedOperation = {
  [K in keyof AnalysisRoutes]: AnalysisRoutes[K] extends
    { type: string } | { summary: { type: string } }
    ? K
    : never;
}[keyof AnalysisRoutes];
const TYPED = {
  ...RESULTS,
  'POST /AnalysisService/import/': true,
  'POST /AnalysisService/import/form': true,
  'POST /AnalysisService/import/url': true,
  'GET /AnalysisService/token/{token}/filter/species/{species}': true,
  'GET /AnalysisService/download/{token}/result.json': true,
} satisfies Record<TypedOperation, true>;

/** The type an answer of `operation` is compiled as. */
const typeOf = (operation: keyof AnalysisRoutes) => `AnalysisRoutes[${JSON.stringify(operation)}]`;

/** An operation's path as a pattern: each `{name}` one segment, the trailing slash optional. */
const pattern = (template: string) =>
  new RegExp(
    `^${template
      .replace(/\/$/, '')
      .replace(/[.*+?^$()|[\]\\]/g, '\\$&')
      .replace(/\{[^}]+\}/g, '[^/]+')}/?$`
  );

/**
 * What each answer with a 200 is, by method and path: its operation's type,
 * and pdf-export's 202 while the report is made (spec 031), which
 * report-download.ts reads.
 */
const READ_AS: [method: string, pattern: RegExp, type: string][] = [
  ...Object.keys(OPERATIONS).map((operation): [string, RegExp, string] => {
    const [method = '', template = ''] = operation.split(' ');
    return [method, pattern(template), typeOf(operation as keyof AnalysisRoutes)];
  }),
  ['GET', /^\/AnalysisService\/report\/[^/]+\/[^/]+\/[^/]+\.pdf$/, 'AnalysisReportAccepted'],
];

/** Every error answer is Java's envelope or Spring's. */
const ERROR = 'AnalysisError | AnalysisSpringError';

/** What an answer at `route` with `status` is read as; throws where two operations claim it. */
function readAs(method: string, pathname: string, status = 200): string | undefined {
  const kinds = READ_AS.filter(([m, p]) => m === method && p.test(pathname));
  if (kinds.length > 1) throw new Error(`${method} ${pathname} is ${kinds.length} operations`);
  if (!kinds[0]) return undefined;
  return status === 200 || status === 202 ? kinds[0][2] : ERROR;
}

/** Each distinct recorded answer with the type it is read as. */
function recordedAnswers(dir = HARS): Answer[] {
  const answers = new Map<string, Answer>();
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.har'))) {
    const har = JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as {
      log: { entries: HarEntry[] };
    };
    for (const { request, response } of har.log.entries) {
      const file = response.content?._file;
      if (response.status !== 200 || !file) continue;
      const route = new URL(request.url, 'http://x').pathname;
      const type = readAs(request.method, route);
      if (!type) continue;
      const body = readFileSync(path.join(dir, file), 'utf8');
      const key = createHash('sha1').update(type).update(body).digest('hex').slice(0, 10);
      answers.set(key, { key, route: `${request.method} ${route}`, source: name, type, body });
    }
  }
  // The kinds of analysis the recordings never run, recorded by record.ts.
  for (const name of readdirSync(RECORDED).filter((f) => f.endsWith('.json'))) {
    const recorded = JSON.parse(readFileSync(path.join(RECORDED, name), 'utf8')) as {
      route: string;
      status?: number;
      answer: unknown;
    }[];
    for (const { route, status, answer } of recorded) {
      const [method, url] = route.split(' ');
      if (!method || !url) throw new Error(`${name}: "${route}" is not "<method> <url>"`);
      const pathname = new URL(url, 'http://x').pathname;
      const type = readAs(method, pathname, status);
      if (!type) throw new Error(`${name}: nothing reads ${route}`);
      const body = JSON.stringify(answer);
      const key = createHash('sha1').update(type).update(body).digest('hex').slice(0, 10);
      answers.set(key, { key, route: `${method} ${pathname}`, source: name, type, body });
    }
  }
  return [...answers.values()];
}

/** The problems found compiling `answers`, one line each, with where. */
const HEADER =
  `import type { AnalysisError, AnalysisRoutes, AnalysisSpringError } from ${JSON.stringify(CONTRACT)};\n` +
  `import type { AnalysisReportAccepted } from ${JSON.stringify(REPORT_CONTRACT)};`;
const typeProblems = (answers: Answer[]) => compileAnswers(answers, HEADER).map(describeProblem);

/**
 * Optional fields every recorded object of their type has, and why each is
 * optional all the same. Any other optional field is left out of at least
 * one recorded answer.
 */
const OPTIONAL_UNSEEN: Record<string, string> = {
  'AnalysisReportAccepted.status': 'absent from a pdf-export before its spec 002 T029',
  'AnalysisReportStatus.estimate': 'absent until past reports give an estimate',
  // Measured on Java's own classes (spec 040 T041b, analysis-node/fixtures/result-json-jdk11.json).
  'AnalysisStoredResult.warnings': "absent from a species comparison's result.json",
  'AnalysisStoredSummary.sampleName': "absent from a species comparison's result.json",
  'AnalysisStoredSummary.server': 'absent where Java could not read the request URL',
};

/** The optional fields no recorded answer leaves out. */
const neverAbsent = (answers: Answer[]) =>
  [...optionalFields(answers, HEADER)]
    .filter(([, absent]) => absent === 0)
    .map(([name]) => name)
    .sort();

/** The analysis type an answer read as a result says it is. */
const summaryType = (a: Answer) => (JSON.parse(a.body) as AnalysisResult).summary.type;

/** The analysis type an answer names, where its operation's answers name one. */
const typedTypes = new Set(Object.keys(TYPED).map((r) => typeOf(r as TypedOperation)));
function analysisType(a: Answer): string | undefined {
  if (!typedTypes.has(a.type)) return undefined;
  const body = JSON.parse(a.body) as { type?: string; summary?: { type: string } };
  return body.summary?.type ?? body.type;
}

/** Whether an answer is read as a result. */
const resultTypes = new Set(Object.keys(RESULTS).map((r) => typeOf(r as ResultOperation)));
const isResult = (a: Answer) => resultTypes.has(a.type);

/** The first answer read as `type`, which every test here needs one of. */
function firstOf(answers: Answer[], type: string): Answer {
  const found = answers.find((a) => a.type === type);
  if (!found) throw new Error(`no recorded answer is read as ${type}`);
  return found;
}

describe('the analysis model against recorded answers', () => {
  const answers = recordedAnswers();

  it('has an answer for every operation, an error, and every kind of analysis', () => {
    const covered = new Set(answers.map((a) => a.type));
    const types = [...READ_AS.map(([, , type]) => type), ERROR];
    expect(types.filter((type) => !covered.has(type))).toEqual([]);
    const kinds = new Set(answers.filter(isResult).map(summaryType));
    expect([...kinds].sort()).toEqual(['EXPRESSION', 'OVERREPRESENTATION', 'SPECIES_COMPARISON']);
  });

  it('names only analysis types the site knows', async () => {
    // `type` is typed `Type | string` on purpose, so an unknown type degrades
    // rather than breaks; the compile check cannot see it, so this does, for
    // every answer that names one.
    const { ANALYSIS_TYPES } =
      await import('../../projects/pathway-browser/src/app/model/analysis-types.ts');
    const known: readonly string[] = ANALYSIS_TYPES;
    const named = answers.filter((a) => analysisType(a) !== undefined);
    // Every operation whose answer names one: results, imports, a species filter, a stored result.
    expect(new Set(named.map((a) => a.type))).toEqual(typedTypes);
    const unknown = named
      .filter((a) => !known.includes(analysisType(a) ?? ''))
      .map((a) => `${a.route}: ${analysisType(a) ?? ''}`);
    expect(unknown).toEqual([]);
  });

  it('describes every recorded answer exactly', () => {
    expect(typeProblems(answers)).toEqual([]);
  }, 60_000);

  it('marks a field optional only where an answer leaves it out, or says why', () => {
    expect(neverAbsent(answers)).toEqual(Object.keys(OPTIONAL_UNSEEN).sort());
  }, 60_000);

  it('notices an answer without a field the site reads', () => {
    const result = firstOf(answers, typeOf('GET /AnalysisService/token/{token}'));
    const body = JSON.parse(result.body) as { summary: Partial<AnalysisResult['summary']> };
    delete body.summary.token;
    const problems = typeProblems([{ ...result, key: 'mutated', body: JSON.stringify(body) }]);
    expect(problems.join('\n')).toMatch(/'token' is missing/);
  }, 60_000);

  it('notices a field the type does not declare', () => {
    const found = firstOf(
      answers,
      typeOf('GET /AnalysisService/token/{token}/found/all/{pathway}')
    );
    const body = { ...(JSON.parse(found.body) as object), undeclared: 1 };
    const problems = typeProblems([{ ...found, key: 'mutated', body: JSON.stringify(body) }]);
    expect(problems.join('\n')).toMatch(/undeclared\W{0,3} does not exist/);
  }, 60_000);

  it('notices a field renamed', () => {
    // A stored result's statistics, which only the download writes.
    const stored = firstOf(answers, typeOf('GET /AnalysisService/download/{token}/result.json'));
    const body = stored.body.replace('"entitiesFDR":', '"entitiesFdr":');
    expect(body).not.toBe(stored.body);
    const problems = typeProblems([{ ...stored, key: 'mutated', body }]).join('\n');
    expect(problems).toMatch(/entitiesFdr\W{0,3} does not exist/);
  }, 60_000);

  it('reads every recorded route as one operation alone', () => {
    expect(() => readAs('GET', '/AnalysisService/token/T/found/all/R-HSA-1')).not.toThrow();
    expect(readAs('GET', '/AnalysisService/token/T/')).toBe(
      typeOf('GET /AnalysisService/token/{token}')
    );
    expect(readAs('GET', '/AnalysisService/download/T/result.json.gz')).toBeUndefined();
    expect(readAs('GET', '/AnalysisService/token/T', 410)).toBe(ERROR);
  });
});
