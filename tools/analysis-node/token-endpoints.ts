/**
 * The token reads (spec 040 T034-T036, contracts/operations.md 21-33): what the
 * AnalysisService's TokenController (analysis-service `9b147e1`) answers
 * from a result kept in the results folder (results.ts) -- the result
 * filtered, sorted and paged (21), a species' pathways (22), the pathways a
 * list names (23), the resources (24), the identifiers not found (25), the
 * page a pathway is on (26) and the pathways binned by size (27) -- through
 * analysis-core `74e3ffe`'s AnalysisStoredResult (result-summary.ts).
 *
 * In the order Spring and the controller run:
 *
 * 1. each parameter as Spring binds it, in the method's order; one Spring
 *    cannot convert is its 400; then a text/plain body (23), missing
 *    Spring's 400;
 * 2. what the controller reads before the token: `getSpeciesList` (21, 23,
 *    27) or `getSpecies` (22), a database id past a Long the caller's 400
 *    (declared); `getInputIdentifiers` (23), a body whose `=` leaves nothing
 *    after it the caller's 400 (declared); a `binSize` or `pValue` that
 *    trims to nothing, which operation 27 unboxes, the caller's 400
 *    (declared);
 * 3. the token (`TokenUtils.getFromToken`): one that cannot be decoded 400
 *    (T020's rule), one not held 410 within its 7 days, else 404
 *    (results.ts). A held file the service can no longer read (another
 *    stored format, a file the folder will not let it read) is discarded
 *    and answered as a token not held (declared). A result of another
 *    release than the data file's is answered as stored, as Java answers
 *    one: the stored form is self-contained;
 * 4. a flag that trims to nothing (`importableOnly`), which Java unboxes,
 *    Spring's 400 (declared, as operations 3-8); a species the path names
 *    that is not found, Java's 500, 404 (declared); a `resource` that names
 *    none, 400 (FR-024, as operations 3-8);
 * 5. the answer; a page that would start before the first pathway (21, 25)
 *    or a `pageSize` of 0 for a pathway found (26), Java's 500, the caller's
 *    400 (declared).
 *
 * `includeDisease` has no default here: absent, the result's own, and given,
 * the answer's summary says it (21), as the controller sets it.
 */
import { analysisError, jsonAnswer, RawJson, springError } from './answers.ts';
import { textBody } from './body.ts';
import type { Answer, Endpoint, Request, Service } from './endpoint.ts';
import {
  foundAllAnswer,
  foundAllListAnswer,
  foundEntitiesAnswer,
  foundInteractorsAnswer,
  foundReactionsAnswer,
} from './found-summary.ts';
import { readStored } from './held.ts';
import {
  binnedAnswer,
  namesResource,
  notFoundAnswer,
  PageOutOfRange,
  pageOf,
  PageSizeZero,
  pathwaysAnswer,
  resourcesAnswer,
  resultAnswer,
  speciesFilteredAnswer,
} from './result-summary.ts';
import { tokenName, TokenRefused } from './results.ts';
import { SpeciesPastLong, speciesList, speciesOf } from './species-list.ts';
import {
  booleanOrNull,
  booleanWithDefault,
  doubleWithDefault,
  parameterValues,
  pathVariable,
  springText,
} from './spring.ts';
import type { StoredResult } from './stored-result.ts';
import { javaParseInt } from '../java-compat/java-numbers.ts';
import { javaSplit, javaTrim } from '../java-compat/java-strings.ts';
import { springIntegerWithDefault } from '../java-compat/spring-binding.ts';
import { tokenFor } from '../java-compat/analysis-token.ts';

const TOKEN = '/AnalysisService/token/{token}';

/** A refusal the controller's own steps make, answered in Java's envelope. */
class Refused extends Error {
  readonly answer: Answer;
  constructor(answer: Answer) {
    super(answer.body ?? String(answer.status));
    this.answer = answer;
  }
}

/**
 * The parameters, each as Spring binds its declared type; every one it
 * cannot convert is the same 400, so the order among them shows nowhere.
 */
function binder(request: Request) {
  const values = parameterValues(request);
  const check = <T>(bound: T | undefined): T => {
    if (bound === undefined) throw new Refused(springError(request, 400));
    return bound;
  };
  const integer = (name: string, fallback: number | null = null) => {
    const bound = springIntegerWithDefault(values(name), fallback);
    return check(bound.error === undefined ? bound.value : undefined);
  };
  const pValue = () => check(doubleWithDefault(values('pValue'), 1));
  const includeDisease = () => check(booleanOrNull(values('includeDisease')));
  const resource = () => springText(values('resource')) ?? 'TOTAL';
  return {
    /** A `String` with no default. */
    text: (name: string) => springText(values(name)),
    integer,
    pValue,
    includeDisease,
    /** `resource`: `defaultValue = "TOTAL"`. */
    resource,
    /** `importableOnly`: `defaultValue = "false"`; null where it trims to nothing. */
    importableOnly: () => check(booleanWithDefault(values('importableOnly'))),
    /** What operations 21, 23 and 26 pass filterPathways. */
    filters: () => ({
      resource: resource(),
      pValue: pValue(),
      includeDisease: includeDisease(),
      min: integer('min'),
      max: integer('max'),
      importableOnly: check(booleanWithDefault(values('importableOnly'))),
    }),
  };
}
type Binder = ReturnType<typeof binder>;
type Filters = ReturnType<Binder['filters']>;

/** What an operation's steps are given: the request, the service, and its path's variables. */
interface Context {
  readonly request: Request;
  readonly service: Service;
  readonly variable: (name: string) => string;
}

/** What filterPathways is not asked for by operations 32 and 33: no species, sort or page. */
const UNPAGED = { species: null, sortBy: null, order: null, page: null, pageSize: null } as const;

/** `importableOnly`, which Java unboxes after the token: its null Spring's 400 here (declared). */
function unboxed(request: Request, flag: boolean | null): boolean {
  if (flag === null) throw new Refused(springError(request, 400));
  return flag;
}

/** A `resource` that names none: 400 (FR-024), after the token. */
function resourceChecked({ data }: Service, resource: string): void {
  if (!namesResource(data, resource))
    throw new Refused(analysisError(400, [`'${resource}' is not a resource`]));
}

/** `includeDisease`, the result's own where not given, and the rest checked. */
function filters({ request, service }: Context, stored: StoredResult, bound: Filters) {
  const importableOnly = unboxed(request, bound.importableOnly);
  resourceChecked(service, bound.resource);
  return {
    ...bound,
    importableOnly,
    includeDisease: bound.includeDisease ?? stored.summary.includeDisease,
  };
}

/**
 * A token operation at `TOKEN + suffix`: its steps before the token
 * (`before`), the held result (`TokenUtils.getFromToken`), then the answer.
 * Each refusal in Java's envelope; a token's as results.ts gives it, with no
 * message (ResourceGoneException, ResourceNotFoundException).
 */
function tokenRead<T>(
  suffix: string,
  before: (p: Binder, context: Context) => T,
  answer: (stored: StoredResult, bound: T, context: Context & { token: string }) => Answer,
  more: Partial<Endpoint> = {}
): Endpoint {
  const path = TOKEN + suffix;
  const handler = async (request: Request, service: Service): Promise<Answer> => {
    const context = {
      request,
      service,
      variable: (name: string) => pathVariable(path, request, name),
    };
    try {
      const bound = before(binder(request), context);
      const { analyses } = service;
      if (!analyses) return analysisError(503, ['the analyses are not started']);
      const token = context.variable('token');
      const stored = await readStored(analyses.results, token);
      if (!stored) {
        // Discarded (held.ts): read again, the store refuses it as a token not held.
        await analyses.results.read(token);
        throw new Error('a discarded result was read back');
      }
      return answer(stored, bound, { ...context, token });
    } catch (failure) {
      if (failure instanceof Refused) return failure.answer;
      if (failure instanceof TokenRefused) return analysisError(failure.status, []);
      if (
        failure instanceof PageOutOfRange ||
        failure instanceof PageSizeZero ||
        failure instanceof SpeciesPastLong
      )
        return analysisError(400, [failure.message]);
      throw failure;
    }
  };
  return { path, produces: ['application', 'json'], ...more, handler };
}

/**
 * `AnalysisHelper.getInputIdentifiers`: the text after a `=` (the second
 * part of `split("=")`, nothing after it Java's 500, the caller's 400 here),
 * each line's `,`-separated values trimmed; one starting `R-` kept as it is,
 * any other as `Long.valueOf` reads it, and one it cannot read dropped.
 */
function inputIdentifiers(input: string): string[] {
  let text = input;
  if (text.includes('=')) {
    const after = javaSplit(text, '=')[1];
    if (after === undefined)
      throw new Refused(analysisError(400, ['the identifiers must follow the `=`']));
    text = after;
  }
  const ids: string[] = [];
  for (const line of javaSplit(text, '\n')) {
    if (line === '') continue;
    for (const value of javaSplit(line, ',')) {
      const id = javaTrim(value);
      if (id.startsWith('R-')) ids.push(id);
      else
        try {
          ids.push(String(javaParseInt(id, 10, 64)));
        } catch {
          // Not a database id: left out, as Java leaves it.
        }
    }
  }
  return ids;
}

/** What the controller answers for nothing found: its ResourceNotFoundException, 404 with no message. */
function foundOr404(answer: RawJson | undefined): Answer {
  if (!answer) throw new Refused(analysisError(404, []));
  return jsonAnswer(answer);
}

/** The text/plain body (23, 28, 33), as Spring binds it: missing, its 400. */
function body(request: Request): string {
  const input = textBody(request);
  if (typeof input !== 'string') throw new Refused(input);
  return input;
}

/** 32's and 33's answer: `filterPathways`, then `getFoundReactions` of the pathways named. */
function reactions(
  stored: StoredResult,
  bound: { ids: string[]; filters: Filters },
  context: Context
): Answer {
  const query = filters(context, stored, bound.filters);
  return jsonAnswer(foundReactionsAnswer(stored, { ...UNPAGED, ...query }, bound.ids));
}

export const tokenEndpoints: Endpoint[] = [
  // 21: TokenController.getToken (lines 41-75).
  tokenRead(
    '',
    (p, { service }) => {
      const species = p.text('species');
      const pageSize = p.integer('pageSize');
      const page = p.integer('page');
      const sortBy = p.text('sortBy');
      const order = p.text('order');
      const filtersBound = p.filters();
      const list = speciesList(service.data, species);
      return { species: list, filters: filtersBound, sortBy, order, page, pageSize };
    },
    (stored, bound, context) => {
      const query = filters(context, stored, bound.filters);
      // The controller sets the summary's includeDisease to the one given; the
      // summary's token is the one minted, whatever spelling asked for it.
      const summary = { ...stored.summary, includeDisease: query.includeDisease };
      const token = tokenFor(tokenName(context.token));
      return jsonAnswer(resultAnswer(token, { ...stored, summary }, { ...bound, ...query }));
    }
  ),
  // 22: TokenController.filterBySpecies (lines 121-137).
  tokenRead(
    '/filter/species/{species}',
    (p, { service, variable }) => {
      const name = variable('species');
      const sortBy = p.text('sortBy');
      const order = p.text('order');
      const resource = p.resource();
      const importableOnly = p.importableOnly();
      // getSpecies runs before the token: a database id past a Long is its 400 there.
      const species = speciesOf(service.data, name);
      return { name, species, sortBy, order, resource, importableOnly };
    },
    (stored, bound, { request, service }) => {
      // Java's `s.getDbId()` of a species not found: its NullPointerException, a 500.
      if (!bound.species)
        throw new Refused(analysisError(404, [`'${bound.name}' is not a species`]));
      const importableOnly = unboxed(request, bound.importableOnly);
      resourceChecked(service, bound.resource);
      const query = { ...bound, importableOnly };
      return jsonAnswer(speciesFilteredAnswer(stored, query, bound.species.dbId));
    }
  ),
  // 23: TokenController.filterByPathways (lines 83-115).
  tokenRead(
    '/filter/pathways',
    (p, { request, service }) => {
      const species = p.text('species');
      const filtersBound = p.filters();
      const input = body(request);
      const list = speciesList(service.data, species);
      return { filters: filtersBound, species: list, ids: inputIdentifiers(input) };
    },
    (stored, bound, context) => {
      const query = filters(context, stored, bound.filters);
      const all = { ...query, species: bound.species, sortBy: null, order: null };
      return jsonAnswer(pathwaysAnswer(stored, { ...all, page: null, pageSize: null }, bound.ids));
    },
    { method: 'post', consumes: [['text', 'plain']] }
  ),
  // 24: TokenController.getResources (lines 376-381).
  tokenRead(
    '/resources',
    () => undefined,
    (stored) => jsonAnswer(resourcesAnswer(stored))
  ),
  // 25: TokenController.getNotFoundIdentifiers (lines 288-298).
  tokenRead(
    '/notFound',
    (p) => {
      const pageSize = p.integer('pageSize');
      return { pageSize, page: p.integer('page') };
    },
    (stored, { pageSize, page }) => jsonAnswer(notFoundAnswer(stored, pageSize, page))
  ),
  // 26: TokenController.getPageOfPathway (lines 146-178).
  tokenRead(
    '/page/{pathway}',
    (p, { variable }) => {
      const pageSize = p.integer('pageSize');
      const sortBy = p.text('sortBy');
      const order = p.text('order');
      return { pathway: variable('pathway'), pageSize, sortBy, order, filters: p.filters() };
    },
    (stored, bound, context) => {
      const query = filters(context, stored, bound.filters);
      const page = pageOf(stored, { ...bound, ...query }, bound.pathway);
      return jsonAnswer(new RawJson(String(page)));
    }
  ),
  // 27: TokenController.getPathwaysBinnedBySize (lines 388-410).
  tokenRead(
    '/pathways/binned',
    (p, { service }) => {
      const resource = p.resource();
      const binSize = p.integer('binSize', 100);
      const named = p.text('species');
      const pValue = p.pValue();
      const includeDisease = p.includeDisease();
      const species = speciesList(service.data, named);
      // `Math.max(binSize, 100)` unboxes a null, before the token: Java's 500.
      if (binSize === null) throw new Refused(analysisError(400, ['binSize must be a number']));
      return { resource, binSize: Math.max(binSize, 100), species, pValue, includeDisease };
    },
    (stored, { pValue, ...bound }, { service }) => {
      // `getBinnedPathwaySize`'s `double pValue` unboxes a null, after the token: Java's 500.
      if (pValue === null) throw new Refused(analysisError(400, ['pValue must be a number']));
      resourceChecked(service, bound.resource);
      const includeDisease = bound.includeDisease ?? stored.summary.includeDisease;
      return jsonAnswer(binnedAnswer(stored, { ...bound, pValue, includeDisease }));
    }
  ),
  // 28: TokenController.getTokenHitEntitiesPathways (lines 205-220): every stored pathway.
  tokenRead(
    '/found/all',
    (p, { request }) => {
      const input = body(request);
      const resource = p.resource();
      return { ids: inputIdentifiers(input), resource };
    },
    (stored, { ids, resource }, { service }) => {
      resourceChecked(service, resource);
      return foundOr404(foundAllListAnswer(stored, ids, resource));
    },
    { method: 'post', consumes: [['text', 'plain']] }
  ),
  // 29: TokenController.getTokenHitEntitiesPathway (lines 186-197): every stored pathway.
  tokenRead(
    '/found/all/{pathway}',
    (p, { variable }) => ({ pathway: variable('pathway'), resource: p.resource() }),
    (stored, { pathway, resource }, { service }) => {
      resourceChecked(service, resource);
      return foundOr404(foundAllAnswer(stored, pathway, resource));
    }
  ),
  // 30: TokenController.getTokenIdentifiersPathway (lines 228-243), and the hidden,
  // deprecated `/summary/{pathway}` (lines 250-255), which calls it with the same parameters;
  // 31: getTokenInteractorsPathway (lines 263-279), bound alike. Both read every stored pathway.
  ...(
    [
      ['/found/entities/{pathway}', foundEntitiesAnswer],
      ['/summary/{pathway}', foundEntitiesAnswer],
      ['/found/interactors/{pathway}', foundInteractorsAnswer],
    ] as const
  ).map(([suffix, answered]) =>
    tokenRead(
      suffix,
      (p, { variable }) => {
        const pathway = variable('pathway');
        const page = p.integer('page');
        const pageSize = p.integer('pageSize');
        return { pathway, page, pageSize, resource: p.resource() };
      },
      (stored, { pathway, ...query }, { service }) => {
        resourceChecked(service, query.resource);
        const answer = answered(stored, pathway, query);
        // A page not within the list: `filter` returns null, which Spring writes as nothing.
        return answer === null ? { status: 200 } : foundOr404(answer);
      }
    )
  ),
  // 32: TokenController.getTokenFilterPathwayReactions (lines 306-332).
  tokenRead(
    '/reactions/{pathway}',
    (p, { variable }) => ({ ids: [variable('pathway')], filters: p.filters() }),
    reactions
  ),
  // 33: TokenController.getTokenFilterPathwaysReactions (lines 340-369).
  tokenRead(
    '/reactions/pathways',
    (p, { request }) => {
      const input = body(request);
      const filtersBound = p.filters();
      return { ids: inputIdentifiers(input), filters: filtersBound };
    },
    reactions,
    { method: 'post', consumes: [['text', 'plain']] }
  ),
];
