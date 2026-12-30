/**
 * The `mapping` family (spec 040 T031, contracts/operations.md 11-14): what
 * the AnalysisService's MappingController (analysis-service `9b147e1`)
 * answers for identifiers posted as text or uploaded as a file, mapped as
 * they are or projected to human. The two by address (15, 16) are T040's.
 *
 * Each runs as Java's does, in the order Spring resolves its arguments and
 * the controller then runs:
 *
 * 1. the body: a text/plain one missing is Spring's 400; for an upload, a
 *    `file` part missing is Spring's 400 (MissingServletRequestPartException);
 * 2. `interactors`, then `importableOnly`: a value Spring cannot read as a
 *    Boolean is its 400;
 * 3. `AnalysisHelper.getUserData`: an empty file is 415 (UnsupportedMediaType,
 *    no message), then the parser's errors, 400 (T030);
 * 4. `getMapping`, projected to human (`SpeciesNodeFactory.getHumanNode`,
 *    48887) for the `projection` routes (core/mapping.ts). A flag that trims
 *    to nothing (`interactors=%20`) was converted to `null`, which Java
 *    unboxes here into a NullPointerException, its 500; here it is Spring's
 *    400, a caller's wrong input (documentation/declared-differences.md).
 *
 * Java asks Apache Tika whether an uploaded file is text and refuses one it
 * is not (415): not ported here (tasks.md's T031 record).
 */
import { analysisError, json, springError } from './answers.ts';
import { fileText, readForm, textBody } from './body.ts';
import { mapIdentifiers, speciesRow } from './core/mapping.ts';
import { parseSubmission, SubmissionError } from './core/parse.ts';
import type { AnalysisData } from './core/data.ts';
import type { Answer, Endpoint, Request } from './endpoint.ts';
import { booleanParameter } from './spring.ts';
import type { AnalysisMappedEntity } from '../../projects/contract/analysis.ts';

const JSON_TYPE = ['application', 'json'] as const;
const TEXT = ['text', 'plain'] as const;
const UPLOAD = ['multipart', 'form-data'] as const;
/** SpeciesNodeFactory.HUMAN_DB_ID. */
const HUMAN = 48887;
/** A species row no entity is in. */
const NO_SPECIES = -2;

/** A query parameter's values, as Express's query parser gives them. */
function queryValues(request: Request, name: string): string[] {
  const value: unknown = request.query?.[name];
  if (typeof value === 'string') return [value];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** The two flags as Spring converted them: a Boolean each, `null` for one that trimmed to nothing. */
interface Flags {
  interactors: boolean | null;
  importableOnly: boolean | null;
}

/**
 * `interactors` and `importableOnly`, from the query and, for an upload, its
 * fields (DefaultMultipartHttpServletRequest: the fields' values first), or
 * Spring's 400 for one it cannot read.
 */
function flags(request: Request, fields?: ReadonlyMap<string, readonly string[]>): Flags | Answer {
  const read = (name: string) =>
    booleanParameter([...(fields?.get(name) ?? []), ...queryValues(request, name)]);
  const interactors = read('interactors');
  const importableOnly = read('importableOnly');
  if (interactors === undefined || importableOnly === undefined) return springError(request, 400);
  return { interactors, importableOnly };
}

/** `getUserData`, then `getMapping`: the answer for a submission's text. */
function mapping(
  request: Request,
  data: AnalysisData,
  text: string,
  projection: boolean,
  { interactors, importableOnly }: Flags
): Answer {
  let identifiers: string[];
  try {
    identifiers = parseSubmission(text).identifiers.map(({ id }) => id);
  } catch (failure) {
    if (failure instanceof SubmissionError) return analysisError(400, [...failure.messages]);
    throw failure;
  }
  // getMapping's boolean parameters: Java unboxes a null into its 500 (declared: 400).
  if (interactors === null || importableOnly === null) return springError(request, 400);
  const options = { interactors, importableOnly };
  // Projected in a release without human, an entity with a species maps to nothing.
  const species = projection ? (speciesRow(data, HUMAN) ?? NO_SPECIES) : undefined;
  return json(
    mapIdentifiers(data, identifiers, { ...options, species }) satisfies AnalysisMappedEntity[]
  );
}

/** A text/plain mapping (11, 12). */
const fromText =
  (projection: boolean) =>
  (request: Request, data: AnalysisData): Answer => {
    const text = textBody(request);
    if (typeof text !== 'string') return text;
    const options = flags(request);
    return 'status' in options ? options : mapping(request, data, text, projection, options);
  };

/** An uploaded file's mapping (13, 14). */
const fromUpload =
  (projection: boolean) =>
  (request: Request, data: AnalysisData): Answer => {
    const form = readForm(request);
    if ('status' in form) return form;
    const file = form.files.get('file');
    if (file === undefined) return springError(request, 400);
    const options = flags(request, form.fields);
    if ('status' in options) return options;
    if (file.length === 0) return analysisError(415, []);
    return mapping(request, data, fileText(file), projection, options);
  };

export const mappingEndpoints: Endpoint[] = [
  {
    path: '/AnalysisService/mapping/',
    method: 'post',
    consumes: TEXT,
    produces: JSON_TYPE,
    handler: fromText(false),
  },
  {
    path: '/AnalysisService/mapping/projection',
    method: 'post',
    consumes: TEXT,
    produces: JSON_TYPE,
    handler: fromText(true),
  },
  {
    path: '/AnalysisService/mapping/form',
    method: 'post',
    consumes: UPLOAD,
    produces: JSON_TYPE,
    handler: fromUpload(false),
  },
  {
    path: '/AnalysisService/mapping/form/projection',
    method: 'post',
    consumes: UPLOAD,
    produces: JSON_TYPE,
    handler: fromUpload(true),
  },
];
