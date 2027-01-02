/**
 * The species comparison (spec 040 T038, contracts/operations.md 20):
 * what the AnalysisService's SpeciesController answers for
 * `/species/homoSapiens/{species}` (analysis-service `9b147e1`,
 * `compareHomoSapiensTo`, lines 31-58, and `AnalysisHelper.compareSpecies`,
 * lines 135-161; analysis-core `74e3ffe`, `SpeciesComparison` and
 * `TokenUtils.getFakedMD5`). The species' own identifiers are analysed as
 * a submission projected to human, kept as the identifiers operations keep
 * theirs (held.ts), and read back by every token operation.
 *
 * In the order Spring and the controller run:
 *
 * 1. each parameter as Spring binds it, in the method's order: `{species}`
 *    a `Long` (NumberUtils.parseNumber: white space taken out, `0x` or `#`
 *    hexadecimal), then `pageSize`, `page` (Integers, no default),
 *    `sortBy`, `order`, `resource` (`TOTAL`), `pValue` (1), `min`, `max`
 *    (Integers) and `importableOnly` (false); one Spring cannot convert is
 *    its 400. A `{species}` that trims to nothing, which Spring's editor
 *    converts to null and answers with its 500 (MissingPathVariableException
 *    after conversion, DefaultHandlerExceptionResolver in spring-webmvc
 *    5.3.24), is Spring's 400 here (declared);
 * 2. `compareSpecies`: the same comparison again (Tokenizer's key,
 *    `SPECIES_COMPARISON48887-<species>`, projected, no interactors:
 *    results.ts's `comparisonKey`) gets its held result back, under its
 *    token; otherwise `getSyntheticUserData`: a species with no hierarchy
 *    in the data file is 404 (`SpeciesNotFoundException`, then
 *    `ResourceNotFoundException`, Java's envelope with no message), and the
 *    main identifiers of the species' own entities (core/mapping.ts's
 *    `comparedIdentifiers`) are analysed projected to human (`speciesFrom`,
 *    48887), without interactors, under the summary Java makes
 *    (`SPECIES_COMPARISON`, the species, `text` false, no sample name, the
 *    disease included) and with no warnings, as `UserData`'s three-argument
 *    constructor leaves them;
 * 3. `filterPathways(resource, pValue, true, min, max, importableOnly)` and
 *    `getResultSummary` (result-summary.ts), the disease always included.
 *    A flag that trims to nothing, which Java unboxes into its 500 (after
 *    the analysis), is Spring's 400 here, before it, as the identifiers
 *    operations declare; a `resource` that names none is 400 (FR-024); a
 *    page before the first pathway 400 (declared).
 *
 * The species is found before the held result is looked for, where Java
 * looks first; the two agree, as a held comparison is of a species the
 * data file has (a result of another release is analysed again, held.ts).
 */
import { analysisError, jsonAnswer, springError } from './answers.ts';
import { comparedIdentifiers, comparedSpecies, HUMAN, speciesRow } from './core/mapping.ts';
import type { Answer, Endpoint, Request, Service } from './endpoint.ts';
import { held } from './held.ts';
import { PoolUnavailable } from './pool.ts';
import { namesResource, PageOutOfRange, resultAnswer } from './result-summary.ts';
import { comparisonKey } from './results.ts';
import {
  booleanWithDefault,
  doubleWithDefault,
  parameterValues,
  pathVariable,
  serverName,
  springText,
} from './spring.ts';
import { storedResult, type StoredSummary } from './stored-result.ts';
import { JavaNumberFormat, javaParseInteger } from '../java-compat/java-numbers.ts';
import { springIntegerWithDefault } from '../java-compat/spring-binding.ts';

const ROUTE = '/AnalysisService/species/homoSapiens/{species}';

/** `@PathVariable Long species`, as Spring converts it; undefined where it cannot (its 400). */
function speciesId(text: string): bigint | undefined {
  try {
    return javaParseInteger(text, 64);
  } catch (failure) {
    if (failure instanceof JavaNumberFormat) return undefined;
    throw failure;
  }
}

/** `compareHomoSapiensTo`: the comparison's result, filtered and paged. */
async function compareHomoSapiensTo(
  request: Request,
  { data, analyses }: Service
): Promise<Answer> {
  const species = speciesId(pathVariable(ROUTE, request, 'species'));
  if (species === undefined) return springError(request, 400);
  const values = parameterValues(request);
  const text = (name: string) => springText(values(name));
  // An `Integer` with `required = false` and no default: absent, or converted to null, is null.
  const integer = (name: string) => springIntegerWithDefault(values(name), null);
  const pageSize = integer('pageSize');
  const page = integer('page');
  const sortBy = text('sortBy');
  const order = text('order');
  const resource = text('resource') ?? 'TOTAL';
  const pValue = doubleWithDefault(values('pValue'), 1);
  const min = integer('min');
  const max = integer('max');
  const importableOnly = booleanWithDefault(values('importableOnly'));
  if (
    pageSize.error !== undefined ||
    page.error !== undefined ||
    pValue === undefined ||
    min.error !== undefined ||
    max.error !== undefined ||
    importableOnly === undefined
  )
    return springError(request, 400);

  // A Long past a double's exact integers, or negative, is no species the data file holds.
  const dbId = species >= 0n && species <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(species) : -1;
  const row = comparedSpecies(data, dbId);
  if (row === undefined) return analysisError(404, []);
  if (importableOnly === null) return springError(request, 400);
  if (!namesResource(data, resource))
    return analysisError(400, [`'${resource}' is not a resource`]);
  if (!analyses) return analysisError(503, ['the analyses are not started']);

  const summary: StoredSummary = {
    type: 'SPECIES_COMPARISON',
    projection: false,
    interactors: false,
    sampleName: null,
    species: dbId,
    text: false,
    fileName: null,
    includeDisease: true,
    server: serverName(request),
    gsaToken: null,
    gsaMethod: null,
  };
  const analyse = async () => {
    // Walked only when the comparison is not held already.
    const identifiers = comparedIdentifiers(data, row);
    const human = speciesRow(data, HUMAN);
    if (human === undefined) throw new Error(`the data file has no species ${String(HUMAN)}`);
    const analysis = await analyses.pool.analyse({ identifiers, species: human });
    return storedResult(data, analysis, {
      identifiers,
      summary,
      projectTo: HUMAN,
      columnNames: [],
      values: identifiers.map(() => []),
      warnings: null,
    });
  };
  try {
    const { token, stored } = await held(
      analyses,
      data.header.release,
      comparisonKey(HUMAN, dbId),
      analyse
    );
    return jsonAnswer(
      resultAnswer(token, stored, {
        resource,
        pValue,
        includeDisease: true,
        min: min.value,
        max: max.value,
        importableOnly,
        sortBy,
        order,
        page: page.value,
        pageSize: pageSize.value,
        species: null,
      })
    );
  } catch (failure) {
    if (failure instanceof PoolUnavailable)
      return { ...analysisError(503, [failure.message]), headers: { 'Retry-After': '10' } };
    if (failure instanceof PageOutOfRange) return analysisError(400, [failure.message]);
    throw failure;
  }
}

export const speciesEndpoints: Endpoint[] = [
  {
    path: ROUTE,
    produces: ['application', 'json'],
    handler: compareHomoSapiensTo,
  },
];
