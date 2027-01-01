/**
 * The `identifier` and `identifiers` operations (spec 040 T033b,
 * contracts/operations.md 3-8): what the AnalysisService's
 * IdentifierController and IdentifiersController (analysis-service
 * `9b147e1`) answer for one identifier in the path (3, 4), identifiers
 * posted as text (5, 6) or uploaded as a file (7, 8), each analysed by the
 * worker pool (T032), kept in the results folder (T033a) and answered through
 * result-summary.ts; the `projection` routes projected to human, the others
 * in every species. The two by address (9, 10) are T040's.
 *
 * In the order Spring and the controller run:
 *
 * 1. the input: a text/plain body missing, or an upload's `file` part, is
 *    Spring's 400; the path's `{id}` decoded as Tomcat decodes it; then each
 *    parameter as Spring binds it, in the method's order: `interactors`,
 *    `species` (operations 3, 4, 5 and 7), `pageSize`, `page`, `sortBy`,
 *    `order`, `resource`, `pValue` (1 by default), `includeDisease` (true by
 *    default), `min`, `max`, `importableOnly`; one Spring cannot convert is
 *    its 400; the Integers (`required = false`, no default) null when absent
 *    or converted to null. An upload's fields come before the query's
 *    values, as DefaultMultipartHttpServletRequest gives them;
 * 2. `getUserData`: an uploaded file Tika does not call text, an empty one
 *    among them, 415 (no message); the parser's errors, 400 (T030);
 * 3. `getSpeciesList` (species-list.ts): a database id past a Long, Java's
 *    500, is the caller's 400 here (declared);
 * 4. the upload's file name (`getOriginalFilename`, then the summary's
 *    `split("\\?")[0]`): one holding a NUL, or made of `?` alone, Java's 500,
 *    is the caller's 400 here (declared); a flag that trims to nothing,
 *    Spring's null `Boolean`, which Java unboxes into its 500: here Spring's
 *    400, as the mapping family declares; and a `resource` that names no
 *    resource, 400 (FR-024, the owner, 25 Dec 2026; today's Java takes any
 *    text);
 * 5. `AnalysisHelper.analyse`: the same input -- the text, the projection's
 *    target and the interactors setting (results.ts's key, the same whether
 *    the text was posted, uploaded or in the path, as Java's MD5 of the text
 *    is) -- gets its held result back, read through the store (a file
 *    removed by hand, one it cannot read or decode, or another release's is
 *    analysed again); otherwise it is analysed, projected to human (48887)
 *    or not, and kept;
 * 6. `filterPathways` and `getResultSummary` (result-summary.ts); a page
 *    that would start before the first pathway, Java's 500 (`List.get`),
 *    is the caller's 400 here (FR-024; declared).
 *
 * The summary kept is the first submission's, as Java's (stored-result.ts):
 * its `text` or upload's file name, `includeDisease` and server. Two
 * requests for one input analysed at once differ (declared): Java
 * answers each with its own analysis and summary, either under one shared
 * token, where the last to save overwrites the result, or, when both read
 * Tokenizer's map before either writes it, under a token each, the map
 * keeping the last; here the first to write
 * keeps it, and the other is answered from what it kept, so an answer is
 * always what its token holds.
 * A pool that cannot take the analysis is the service's 503.
 */
import { analysisError, jsonAnswer, springError } from './answers.ts';
import { acceptedFile, fileText, readForm, textBody, unreadableForm } from './body.ts';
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
import { PageOutOfRange, resultAnswer, resourceName, type ResultQuery } from './result-summary.ts';
import { resultKey, TokenRefused } from './results.ts';
import { SpeciesPastLong, speciesList } from './species-list.ts';
import { booleanWithDefault, doubleWithDefault, rawPath } from './spring.ts';
import {
  decodeStored,
  encodeStored,
  NotStored,
  storedResult,
  type StoredResult,
  type StoredSummary,
} from './stored-result.ts';
import { originalFilename } from '../java-compat/multipart.ts';
import { javaUtf8 } from '../java-compat/java-decoding.ts';
import { javaSplit } from '../java-compat/java-strings.ts';
import { servletParameters } from '../java-compat/servlet-parameters.ts';
import { springIntegerWithDefault } from '../java-compat/spring-binding.ts';

const JSON_TYPE = ['application', 'json'] as const;
const TEXT = ['text', 'plain'] as const;
const UPLOAD = ['multipart', 'form-data'] as const;
/** Operations 3 and 4's path, up to `{id}`. */
const IDENTIFIER = '/AnalysisService/identifier/';
/** SpeciesNodeFactory.HUMAN_DB_ID. */
const HUMAN = 48887;

/** The parameters as Spring binds them, or the answer for one it cannot. */
interface Parameters {
  readonly interactors: boolean | null;
  readonly includeDisease: boolean | null;
  readonly importableOnly: boolean | null;
  /** The `species` String, for the operations that take one; otherwise null. */
  readonly species: string | null;
  readonly query: Omit<ResultQuery, 'includeDisease' | 'importableOnly' | 'species'>;
}

/**
 * The parameters in the method's order, from the query as Tomcat parses it
 * and, for an upload, its fields first (`fields`). `species` only where the
 * method declares it.
 */
function parameters(
  request: Request,
  takesSpecies: boolean,
  fields?: ReadonlyMap<string, readonly string[]>
): Parameters | Answer {
  const url = String(request.originalUrl ?? '');
  const query = servletParameters(url.includes('?') ? url.slice(url.indexOf('?') + 1) : '');
  const values = (name: string) => [...(fields?.get(name) ?? []), ...(query.get(name) ?? [])];
  // A String: repeated values arrive joined by ',', as Spring binds a String[] to a
  // String (content-node's exporters-endpoints.ts); absent or one empty value, the default.
  const text = (name: string): string | null => {
    const given = values(name);
    return given.length > 1 ? given.join(',') : given[0] || null;
  };
  // An `Integer` with `required = false` and no default: absent, or converted to null, is null.
  const integer = (name: string) => springIntegerWithDefault(values(name), null);
  const interactors = booleanWithDefault(values('interactors'));
  if (interactors === undefined) return springError(request, 400);
  const species = takesSpecies ? text('species') : null;
  const pageSize = integer('pageSize');
  if (pageSize.error !== undefined) return springError(request, 400);
  const page = integer('page');
  if (page.error !== undefined) return springError(request, 400);
  const pValue = doubleWithDefault(values('pValue'), 1);
  if (pValue === undefined) return springError(request, 400);
  const includeDisease = booleanWithDefault(values('includeDisease'), true);
  if (includeDisease === undefined) return springError(request, 400);
  const min = integer('min');
  if (min.error !== undefined) return springError(request, 400);
  const max = integer('max');
  if (max.error !== undefined) return springError(request, 400);
  const importableOnly = booleanWithDefault(values('importableOnly'));
  if (importableOnly === undefined) return springError(request, 400);
  return {
    interactors,
    includeDisease,
    importableOnly,
    species,
    query: {
      resource: text('resource') ?? 'TOTAL',
      pValue,
      min: min.value,
      max: max.value,
      sortBy: text('sortBy'),
      order: text('order'),
      page: page.value,
      pageSize: pageSize.value,
    },
  };
}

/** The fields an upload's parameters are read from (the server asks readForm for them). */
const UPLOAD_FIELDS = [
  'interactors',
  'species',
  'pageSize',
  'page',
  'sortBy',
  'order',
  'resource',
  'pValue',
  'includeDisease',
  'min',
  'max',
  'importableOnly',
] as const;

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
  const bytes = encodeStored(fresh);
  // Another request for the same input may have kept its result meanwhile: `put` then
  // gives its token, and the answer is what it kept, as a later read of the token is
  // (Java answers its own analysis here; declared). Gone or unreadable, it is put again.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { token, wrote } = await analyses.results.put(key, bytes);
    if (wrote) return { token, stored: fresh };
    const kept = await readHeld(analyses, token, release);
    if (kept) return { token, stored: kept };
  }
  throw new Error('the results folder gave a token for this input it could not read three times');
}

/**
 * The upload's file name as the summary keeps it: `getOriginalFilename`
 * (after its last `/` or `\\`), then `TokenUtils.getAnalysisSummary` (none,
 * or empty, a text summary: null) and AnalysisSummary's
 * `fileName.split("\\?")[0]`. Undefined where Java throws, its 500: a name
 * holding a NUL (InvalidFileNameException), or one of `?` alone, which the
 * split leaves nothing of (ArrayIndexOutOfBoundsException).
 */
function summaryFileName(name: string): string | null | undefined {
  const original = originalFilename(name);
  if (typeof original !== 'string') return undefined;
  return original === '' ? null : javaSplit(original, '?')[0];
}

/**
 * A path segment percent-decoded as Spring decodes a path variable
 * (StringUtils.uriDecode): the bytes read as UTF-8, each malformed sequence
 * U+FFFD, where decodeURIComponent would throw.
 */
function pathDecoded(segment: string): string {
  const bytes: number[] = [];
  for (let at = 0; at < segment.length; at += 1) {
    const escape = /^%([0-9A-Fa-f]{2})/.exec(segment.slice(at, at + 3));
    if (escape?.[1]) {
      bytes.push(parseInt(escape[1], 16));
      at += 2;
    } else {
      const char = String.fromCodePoint(segment.codePointAt(at) ?? 0);
      bytes.push(...Buffer.from(char, 'utf8'));
      at += char.length - 1;
    }
  }
  return javaUtf8(bytes);
}

/** What an operation binds, and whether it projects. */
interface Operation {
  /** Projected to human (the `projection` routes). */
  readonly projection: boolean;
  /** Whether the method declares `species`. */
  readonly species: boolean;
}

/** What was submitted: the text, and the upload's file name (undefined for none). */
interface Input {
  readonly text: string;
  readonly fileName?: string;
}

/** `getUserData`, `getSpeciesList`, then `analyse`, `filterPathways` and `getResultSummary`. */
async function analysed(
  request: Request,
  { data, analyses }: Service,
  { projection }: Operation,
  input: Input,
  bound: Parameters
): Promise<Answer> {
  let submission;
  try {
    submission = parseSubmission(input.text);
  } catch (failure) {
    if (failure instanceof SubmissionError) return analysisError(400, [...failure.messages]);
    throw failure;
  }
  let species;
  try {
    species = speciesList(data, bound.species);
  } catch (failure) {
    if (failure instanceof SpeciesPastLong) return analysisError(400, [failure.message]);
    throw failure;
  }
  const fileName = input.fileName === undefined ? null : summaryFileName(input.fileName);
  if (fileName === undefined)
    return analysisError(400, ['the file name must hold no NUL and more than `?`']);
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
    text: fileName === null,
    fileName,
    includeDisease,
    server: serverName(request),
  };
  const analyse = async () => {
    const target = projectTo === null ? undefined : speciesRow(data, projectTo);
    if (projectTo !== null && target === undefined)
      throw new Error(`the data file has no species ${projectTo}`);
    const analysis = await analyses.pool.analyse({ identifiers, species: target });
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
      resultKey(input.text, projectTo, interactors),
      analyse
    );
    return jsonAnswer(
      resultAnswer(token, stored, { ...query, includeDisease, importableOnly, species })
    );
  } catch (failure) {
    if (failure instanceof PoolUnavailable)
      return { ...analysisError(503, [failure.message]), headers: { 'Retry-After': '10' } };
    if (failure instanceof PageOutOfRange) return analysisError(400, [failure.message]);
    throw failure;
  }
}

/** Posted text analysed (5, 6). */
const fromText =
  (operation: Operation) =>
  async (request: Request, service: Service): Promise<Answer> => {
    const text = textBody(request);
    if (typeof text !== 'string') return text;
    const bound = parameters(request, operation.species);
    if ('status' in bound) return bound;
    return analysed(request, service, operation, { text }, bound);
  };

/**
 * One identifier in the path analysed (3, 4): `{id}` as Spring hands it
 * over, the raw segment decoded as Tomcat decodes it (the server has
 * answered Tomcat's 400 for an escape it cannot, and a raw `;`).
 */
const fromPath =
  (operation: Operation) =>
  async (request: Request, service: Service): Promise<Answer> => {
    // The segment after the route's own prefix, whatever form the request's target took.
    const path = rawPath(String(request.originalUrl ?? ''));
    const segment = path.startsWith(IDENTIFIER)
      ? (path.slice(IDENTIFIER.length).split('/')[0] ?? '')
      : '';
    const bound = parameters(request, operation.species);
    if ('status' in bound) return bound;
    return analysed(request, service, operation, { text: pathDecoded(segment) }, bound);
  };

/** An uploaded file analysed (7, 8), its name in the summary. */
const fromUpload =
  (operation: Operation) =>
  async (request: Request, service: Service): Promise<Answer> => {
    const form = readForm(request, UPLOAD_FIELDS);
    if ('status' in form) return form;
    // Java decodes every field, then asks for the file: its 400 before node's own 415.
    if (form.file === null) return springError(request, 400);
    if (form.unreadable !== undefined) return unreadableForm(form.unreadable);
    const bound = parameters(request, operation.species, form.fields);
    if ('status' in bound) return bound;
    if (!acceptedFile(form.file)) return analysisError(415, []);
    const input = { text: fileText(form.file), fileName: form.fileName };
    return analysed(request, service, operation, input, bound);
  };

const JSON_ANSWER = { produces: JSON_TYPE } as const;
const POSTED = { method: 'post', consumes: TEXT, ...JSON_ANSWER } as const;
const UPLOADED = {
  method: 'post',
  consumes: UPLOAD,
  fields: UPLOAD_FIELDS,
  ...JSON_ANSWER,
} as const;

export const identifiersEndpoints: Endpoint[] = [
  {
    path: '/AnalysisService/identifier/{id}',
    ...JSON_ANSWER,
    handler: fromPath({ projection: false, species: true }),
  },
  {
    path: '/AnalysisService/identifier/{id}/projection',
    ...JSON_ANSWER,
    handler: fromPath({ projection: true, species: true }),
  },
  {
    path: '/AnalysisService/identifiers/',
    ...POSTED,
    handler: fromText({ projection: false, species: true }),
  },
  {
    path: '/AnalysisService/identifiers/projection',
    ...POSTED,
    handler: fromText({ projection: true, species: false }),
  },
  {
    path: '/AnalysisService/identifiers/form',
    ...UPLOADED,
    handler: fromUpload({ projection: false, species: true }),
  },
  {
    path: '/AnalysisService/identifiers/form/projection',
    ...UPLOADED,
    handler: fromUpload({ projection: true, species: false }),
  },
];
