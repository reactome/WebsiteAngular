/**
 * The `identifiers` family (spec 040 T033b, contracts/operations.md 5-8):
 * what the AnalysisService's IdentifiersController (analysis-service
 * `9b147e1`) answers for identifiers posted to it, analysed by the worker
 * pool (T032), kept in the results folder (T033a) and answered through
 * result-summary.ts. This first part answers operation 6,
 * `POST /identifiers/projection`; operations 3-5, 7 and 8 and the `species`,
 * `page`, `pageSize`, `min` and `max` parameters are T033b's second part
 * (tasks.md).
 *
 * In the order Spring and the controller run:
 *
 * 1. the body (a text/plain one missing is Spring's 400), then each
 *    parameter as Spring binds it, in the method's order: `interactors`,
 *    `pageSize`, `page`, `sortBy`, `order`, `resource`, `pValue` (1 by
 *    default), `includeDisease` (true by default), `min`, `max`,
 *    `importableOnly`; one Spring cannot convert is its 400;
 * 2. `getUserData`: the parser's errors, 400 (T030);
 * 3. a flag that trims to nothing, Spring's null `Boolean`, which Java unboxes
 *    into its 500: here Spring's 400, as the mapping family declares; and a
 *    `resource` that names no resource, 400 (FR-024, the owner, 25 Dec 2026;
 *    today's Java takes any text);
 * 4. `AnalysisHelper.analyse`: the same input -- the text, the projection's
 *    target and the interactors setting (results.ts's key) -- gets its held
 *    result back, read through the store (a file removed by hand, one it
 *    cannot read or decode, or another release's is analysed again);
 *    otherwise it is analysed, projected to human (48887), and kept;
 * 5. `filterPathways` and `getResultSummary` (result-summary.ts).
 *
 * The summary kept is the first submission's, as Java's (stored-result.ts).
 * A pool that cannot take the analysis is the service's 503.
 */
import { analysisError, jsonAnswer, springError } from './answers.ts';
import { textBody } from './body.ts';
import { speciesRow } from './core/mapping.ts';
import {
  expressionColumnNames,
  parseSubmission,
  sampleName,
  SubmissionError,
} from './core/parse.ts';
import type { AnalysisData } from './core/data.ts';
import type { Analyses, Answer, Endpoint, Request, Service } from './endpoint.ts';
import { PoolUnavailable } from './pool.ts';
import { resultAnswer, resourceName, type ResultQuery } from './result-summary.ts';
import { resultKey, TokenRefused } from './results.ts';
import { booleanWithDefault, doubleWithDefault, hasText } from './spring.ts';
import {
  decodeStored,
  encodeStored,
  NotStored,
  storedResult,
  type StoredResult,
  type StoredSummary,
} from './stored-result.ts';
import { servletParameters } from '../java-compat/servlet-parameters.ts';

const JSON_TYPE = ['application', 'json'] as const;
const TEXT = ['text', 'plain'] as const;
/** SpeciesNodeFactory.HUMAN_DB_ID. */
const HUMAN = 48887;
/** The Integer parameters T033b's second part reads, once java-compat holds Spring's Integer. */
const INTEGERS = ['pageSize', 'page', 'min', 'max'];

/** The query's parameters as Spring binds them, or the answer for one it cannot. */
interface Parameters {
  readonly interactors: boolean | null;
  readonly includeDisease: boolean | null;
  readonly importableOnly: boolean | null;
  readonly query: Omit<ResultQuery, 'includeDisease' | 'importableOnly'>;
}

function parameters(request: Request): Parameters | Answer {
  const url = String(request.originalUrl ?? '');
  const query = servletParameters(url.includes('?') ? url.slice(url.indexOf('?') + 1) : '');
  const values = (name: string) => query.get(name) ?? [];
  // A String: repeated values arrive joined by ',', as Spring binds a String[] to a
  // String (content-node's exporters-endpoints.ts); absent or one empty value, the default.
  const text = (name: string): string | null => {
    const given = values(name);
    return given.length > 1 ? given.join(',') : given[0] || null;
  };
  const interactors = booleanWithDefault(values('interactors'));
  if (interactors === undefined) return springError(request, 400);
  for (const name of INTEGERS)
    if (hasText(values(name)))
      return analysisError(501, [`This service does not read ${name} yet`]);
  const pValue = doubleWithDefault(values('pValue'), 1);
  if (pValue === undefined) return springError(request, 400);
  const includeDisease = booleanWithDefault(values('includeDisease'), true);
  if (includeDisease === undefined) return springError(request, 400);
  const importableOnly = booleanWithDefault(values('importableOnly'));
  if (importableOnly === undefined) return springError(request, 400);
  return {
    interactors,
    includeDisease,
    importableOnly,
    query: {
      resource: text('resource') ?? 'TOTAL',
      pValue,
      min: null,
      max: null,
      sortBy: text('sortBy'),
      order: text('order'),
      page: null,
      pageSize: null,
    },
  };
}

/** Whether a resource names one: TOTAL, or one of the data file's, by `getResource`'s name (FR-024). */
function namesResource(data: AnalysisData, resource: string): boolean {
  const name = resourceName(resource);
  if (name === 'TOTAL') return true;
  const names = data.sections['resources.name'];
  for (let r = 0; r < names.length; r += 1) if (data.string(names[r] ?? 0) === name) return true;
  return false;
}

/** `getServerName`: the protocol, made https by a `supports-ssl: true` header, and the host. */
function serverName(request: Request): string | null {
  const host = request.hostname;
  if (!host) return null;
  const ssl = (request.get?.('supports-ssl') ?? '').toLowerCase() === 'true';
  const protocol = request.protocol ?? 'http';
  return `${ssl && !protocol.endsWith('s') ? `${protocol}s` : protocol}://${host}`;
}

/**
 * The read failures that say the held file itself is unusable -- the folder
 * will not let it be read, or it is no file -- not that the service is
 * short of something for a moment (EMFILE, ENOMEM, EAGAIN, EINTR), which
 * would lose a good result if it were discarded.
 */
const UNUSABLE = new Set(['EACCES', 'EPERM', 'EIO', 'EISDIR']);
const unusable = (failure: unknown) =>
  failure instanceof Error && 'code' in failure && UNUSABLE.has(String(failure.code));

/**
 * A held result read back, or undefined where it is gone, unusable (UNUSABLE),
 * not a stored form of this format, or another release's: as Java's analyse,
 * which analyses again when it cannot read the result back. Any other failure
 * is the service's own, its 500, and the result stays held.
 */
async function readHeld(analyses: Analyses, token: string, release: number) {
  let stored: StoredResult | undefined;
  try {
    stored = decodeStored(await analyses.results.read(token));
  } catch (failure) {
    // Removed meanwhile, or by hand: not held, so nothing to discard.
    if (failure instanceof TokenRefused) return undefined;
    if (!(failure instanceof NotStored) && !unusable(failure)) throw failure;
  }
  if (stored?.release === release) return stored;
  // The store stops holding it, so the input is analysed again under a new token.
  await analyses.results.discard(token);
  return undefined;
}

/**
 * The result held for `key`, read through the store, or a new analysis kept
 * under a new token. A result the store no longer has (removed by hand, or
 * by the bound since it was found) is analysed again, and so is one it cannot
 * read (a file the folder will not let it read, or another format) or of
 * another release than the data file's, which the store stops holding.
 * Any other failure to read it is the service's 500, and it stays held.
 */
async function held(
  analyses: Analyses,
  release: number,
  key: string,
  analyse: () => Promise<StoredResult>
): Promise<{ token: string; stored: StoredResult }> {
  const found = await analyses.results.find(key);
  const stored = found === undefined ? undefined : await readHeld(analyses, found, release);
  if (found !== undefined && stored) return { token: found, stored };
  const fresh = await analyse();
  return { token: await analyses.results.put(key, encodeStored(fresh)), stored: fresh };
}

/** Posted text analysed (5, 6). */
const fromText =
  (projection: boolean) =>
  async (request: Request, { data, analyses }: Service): Promise<Answer> => {
    const text = textBody(request);
    if (typeof text !== 'string') return text;
    const bound = parameters(request);
    if ('status' in bound) return bound;
    let submission;
    try {
      submission = parseSubmission(text);
    } catch (failure) {
      if (failure instanceof SubmissionError) return analysisError(400, [...failure.messages]);
      throw failure;
    }
    const { interactors, includeDisease, importableOnly, query } = bound;
    if (interactors === null || includeDisease === null || importableOnly === null)
      return springError(request, 400);
    if (!namesResource(data, query.resource))
      return analysisError(400, [`'${query.resource}' is not a resource`]);
    if (!analyses) return analysisError(503, ['the analyses are not started']);

    const projectTo = projection ? HUMAN : null;
    const identifiers = submission.identifiers.map(({ id }) => id);
    const columnNames = expressionColumnNames(submission);
    const summary: StoredSummary = {
      type: columnNames.length === 0 ? 'OVERREPRESENTATION' : 'EXPRESSION',
      projection,
      interactors,
      sampleName: sampleName(submission),
      text: true,
      fileName: null,
      includeDisease,
      server: serverName(request),
    };
    const analyse = async () => {
      const species = projectTo === null ? undefined : speciesRow(data, projectTo);
      if (projectTo !== null && species === undefined)
        throw new Error(`the data file has no species ${projectTo}`);
      const analysis = await analyses.pool.analyse({ identifiers, species });
      return storedResult(data, analysis, {
        identifiers,
        summary,
        projectTo,
        columnNames: [...columnNames],
        values: submission.identifiers.map(({ exp }) => exp),
        warnings: [...submission.warnings],
      });
    };
    try {
      const { token, stored } = await held(
        analyses,
        data.header.release,
        resultKey(text, projectTo, interactors),
        analyse
      );
      return jsonAnswer(resultAnswer(token, stored, { ...query, includeDisease, importableOnly }));
    } catch (failure) {
      if (failure instanceof PoolUnavailable)
        return { ...analysisError(503, [failure.message]), headers: { 'Retry-After': '10' } };
      throw failure;
    }
  };

export const identifiersEndpoints: Endpoint[] = [
  {
    path: '/AnalysisService/identifiers/projection',
    method: 'post',
    consumes: TEXT,
    produces: JSON_TYPE,
    handler: fromText(true),
  },
];
