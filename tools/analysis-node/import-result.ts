/**
 * An imported result, read and checked (spec 040 T039a, contracts/operations.md
 * 17 and 18): analysis-core `74e3ffe`'s `ExternalAnalysisResult` as InputUtils'
 * Jackson binds it (import-json.ts), and checked as
 * `ExternalAnalysisResultCheck.isValid` checks it. Storing it, and operation 17
 * itself, are T039b's.
 *
 * - **The check's messages** are Java's, word for word and in its order,
 *   its slips kept: the version message names the service's version first;
 *   an entity's or an interactor's values are checked by a loop that counts
 *   up the entity's number, not the value's, so it checks the first value
 *   again and again, and the entities it counts past are not checked at all;
 *   `'isDisease'` missing is said twice.
 * - **Where Java throws** -- a member its check dereferences missing, its
 *   NullPointerException (a 500 in the service) -- this is `NotImportable`,
 *   the caller's 400.
 *
 * Each measured on JDK 11 with analysis-core's classes compiled unchanged
 * (fixtures/import-jdk11.json).
 */
import {
  double,
  flag,
  integer,
  list,
  long,
  NotImportable,
  object,
  readJson,
  text,
} from './import-json.ts';
import { normalised, TOTAL } from './result-summary.ts';

/** `ResourceFactory.MAIN`: the resources an import may name (`getMainResource`). */
const MAIN = ['UNIPROT', 'ENSEMBL', 'MIRBASE', 'CHEBI', 'IUPHAR', 'NCBI_NUCLEOTIDE'];
const ANALYSIS_TYPES = [
  'SPECIES_COMPARISON',
  'OVERREPRESENTATION',
  'EXPRESSION',
  'GSA_REGULATION',
  'GSA_STATISTICS',
  'GSVA',
];
const STID = /^R-[A-Z]{3}-[0-9]+(\.[0-9]+)?$/;
/** ExternalStatistics' members but `exp`, in its declaration order (the check's reflection walks them). */
const STATISTICS = [
  'resource',
  'entitiesCount',
  'entitiesFound',
  'entitiesRatio',
  'entitiesPValue',
  'entitiesFDR',
  'interactorsCount',
  'interactorsFound',
  'interactorsRatio',
  'entitiesAndInteractorsCount',
  'entitiesAndInteractorsFound',
  'reactionsCount',
  'reactionsFound',
  'reactionsRatio',
] as const;

const mainId = object(['resource', 'id'], (m) => ({
  resource: m(text, 'resource'),
  id: m(text, 'id'),
}));
const values = list(double);
const identifier = object(['id', 'exp', 'mapsTo'], (m) => ({
  id: m(text, 'id'),
  exp: m(values, 'exp'),
  mapsTo: m(list(mainId), 'mapsTo'),
}));
const interactor = object(['id', 'exp', 'mapsTo'], (m) => ({
  id: m(text, 'id'),
  exp: m(values, 'exp'),
  mapsTo: m(
    list(
      object(['id', 'interactsWith'], (n) => ({
        id: n(text, 'id'),
        interactsWith: n(list(mainId), 'interactsWith'),
      }))
    ),
    'mapsTo'
  ),
}));
const statistics = object([...STATISTICS, 'exp'], (m) => ({
  resource: m(text, 'resource'),
  entitiesCount: m(integer, 'entitiesCount'),
  entitiesFound: m(integer, 'entitiesFound'),
  entitiesRatio: m(double, 'entitiesRatio'),
  entitiesPValue: m(double, 'entitiesPValue'),
  entitiesFDR: m(double, 'entitiesFDR'),
  interactorsCount: m(integer, 'interactorsCount'),
  interactorsFound: m(integer, 'interactorsFound'),
  interactorsRatio: m(double, 'interactorsRatio'),
  entitiesAndInteractorsCount: m(integer, 'entitiesAndInteractorsCount'),
  entitiesAndInteractorsFound: m(integer, 'entitiesAndInteractorsFound'),
  reactionsCount: m(integer, 'reactionsCount'),
  reactionsFound: m(integer, 'reactionsFound'),
  reactionsRatio: m(double, 'reactionsRatio'),
  exp: m(values, 'exp'),
}));
/** ExternalAnalysisResult, as Jackson binds it. */
const external = object(
  ['summary', 'expressionSummary', 'pathways', 'notFound', 'warnings'],
  (m) => ({
    summary: m(
      object(
        [
          'token',
          'version',
          'projection',
          'interactors',
          'type',
          'sampleName',
          'server',
          'includeDisease',
          'gsaToken',
          'gsaMethod',
        ],
        (n) => ({
          version: n(integer, 'version'),
          projection: n(flag, 'projection'),
          interactors: n(flag, 'interactors'),
          type: n(text, 'type'),
          sampleName: n(text, 'sampleName'),
          includeDisease: n(flag, 'includeDisease'),
          gsaToken: n(text, 'gsaToken'),
          gsaMethod: n(text, 'gsaMethod'),
          // token and server are read, and replaced: the import's own.
          token: n(text, 'token'),
          server: n(text, 'server'),
        })
      ),
      'summary'
    ),
    expressionSummary: m(
      object(
        ['columnNames', 'min', 'max'],
        (n) => ({
          columnNames: n(list(text), 'columnNames'),
          min: n(double, 'min'),
          max: n(double, 'max'),
        }),
        ['expValues']
      ),
      'expressionSummary'
    ),
    pathways: m(
      list(
        object(['stId', 'dbId', 'name', 'species', 'llp', 'inDisease', 'data'], (n) => ({
          stId: n(text, 'stId'),
          dbId: n(long, 'dbId'),
          name: n(text, 'name'),
          species: n(
            object(['speciesID', 'taxID', 'name'], (o) => ({
              speciesID: o(long, 'speciesID'),
              taxID: o(text, 'taxID'),
              name: o(text, 'name'),
            })),
            'species'
          ),
          llp: n(flag, 'llp'),
          inDisease: n(flag, 'inDisease'),
          data: n(
            object(
              ['entities', 'interactors', 'reactions', 'statistics'],
              (o) => ({
                entities: o(list(identifier), 'entities'),
                interactors: o(list(interactor), 'interactors'),
                reactions: o(
                  list(
                    object(['resources', 'dbId', 'stId'], (p) => ({
                      resources: p(list(text), 'resources'),
                      dbId: p(long, 'dbId'),
                      stId: p(text, 'stId'),
                    }))
                  ),
                  'reactions'
                ),
                statistics: o(list(statistics), 'statistics'),
              }),
              ['resources']
            ),
            'data'
          ),
        }))
      ),
      'pathways'
    ),
    notFound: m(list(identifier), 'notFound'),
    warnings: m(list(text), 'warnings'),
  })
);

type External = NonNullable<ReturnType<typeof external>>;
type Expression = NonNullable<External['expressionSummary']>;
type Statistics = NonNullable<ReturnType<typeof statistics>>;

/** The import's text as InputUtils' Jackson binds it (null for `null`); NotImportable where it refuses it. */
export const readImport = (json: string) => readJson(json, external);

/** A member Java dereferences: its NullPointerException, here the caller's 400. */
function need<T>(value: T | null | undefined, where: string): T {
  if (value === null || value === undefined)
    throw new NotImportable(`The import has no ${where}, which analysis-core needs`);
  return value;
}

/** `ResourceFactory.getMainResource`'s index in MAIN; -1 for none. */
/** `isValidResource`: TOTAL, or one of MAIN (its null Java's NullPointerException). */
const validResource = (name: string | null, where: string) => {
  const resource = need(name, where);
  return resource === TOTAL || MAIN.includes(normalised(resource));
};

/** `ExternalExpressionSummary.isValid`. */
const within = (e: Expression, value: number) =>
  e.min !== null && e.max !== null && e.min <= value && value <= e.max;

/** The values check of an entity, an interactor or an identifier not found: Java's messages, with its `kind`. */
function checkValues(
  e: Expression,
  exp: readonly (number | null)[] | null,
  say: {
    none: string;
    count: (aux: number, expected: number) => string;
    value: (k: number, v: number | null) => string | undefined;
  },
  messages: string[]
): void {
  const expected = e.columnNames?.length ?? 0;
  if (expected === 0) {
    if (exp !== null && exp.length > 0) messages.push(say.none);
    return;
  }
  const aux = exp === null ? 0 : exp.length;
  if (aux !== expected) {
    messages.push(say.count(aux, expected));
    return;
  }
  (exp ?? []).forEach((v, k) => {
    const message = say.value(k + 1, v);
    if (message !== undefined) messages.push(message);
  });
}

/**
 * An entity's or interactor's values as Java's loop checks them
 * (`for (int k = 1; j <= exp.size(); j++)`): the first value, once for each
 * number from the entity's up to the number of values, the entity's number
 * counting up with it. Answers the messages and the number the loop leaves.
 */
function checkLoop(
  e: Expression,
  exp: readonly (number | null)[] | null,
  j: number,
  what: string,
  i: number
): { messages: string[]; j: number } {
  const expected = e.columnNames?.length ?? 0;
  if (expected === 0)
    return {
      messages:
        exp !== null && exp.length > 0
          ? [
              `'exp' field must not contain any value in the ${what} ${String(j)} for pathway ${String(i)}`,
            ]
          : [],
      j,
    };
  const aux = exp === null ? 0 : exp.length;
  if (aux !== expected)
    return {
      messages: [
        `'exp' field contains ${String(aux)} values but it must contain ${String(expected)} values in the ${what} ${String(j)} for pathway ${String(i)}`,
      ],
      j,
    };
  const messages: string[] = [];
  const first = exp?.[0] ?? null;
  for (; j <= aux; j += 1)
    if (first === null)
      messages.push(
        `The value in position 1 in 'exp' field is null in ${what} ${String(j)} for pathway ${String(i)}`
      );
    else if (!within(e, first))
      messages.push(
        `The value in position 1 in 'exp' field is not between the specified boundaries in of ${what} ${String(j)} for pathway ${String(i)}`
      );
  return { messages, j };
}

function checkStatistics(s: Statistics, e: Expression, i: number, messages: string[]) {
  const resource = String(s.resource);
  for (const name of STATISTICS)
    if (s[name] === null)
      messages.push(
        `'${name}' not specified in the statistics (resource:${resource}) for pathway ${String(i)}`
      );
  if (s.resource !== null && !validResource(s.resource, 'resource'))
    messages.push(
      `'${resource}' in the statistics for pathway ${String(i)} is not a valid MainResource`
    );
  const where = `the statics (resource:${resource}) for pathway ${String(i)}`;
  checkValues(
    e,
    s.exp,
    {
      none: `'exp' field must not contain any value in the statistics (resource:${resource}) for pathway ${String(i)}`,
      count: (aux, n) =>
        `'exp' field contains ${String(aux)} values but it must contain ${String(n)} values in the statistics (resource:${resource}) for pathway ${String(i)}`,
      value: (k, v) =>
        v === null
          ? `The value in position ${String(k)} in 'exp' field is null in ${where}`
          : within(e, v)
            ? undefined
            : `The value in position ${String(k)} in 'exp' field is not between the specified boundaries in ${where}`,
    },
    messages
  );
}

type Data = NonNullable<NonNullable<NonNullable<External['pathways']>[number]>['data']>;

function checkData(data: Data, e: Expression, i: number, messages: string[]) {
  const p = String(i);
  const stats = data.statistics;
  if (stats === null || stats.length === 0)
    messages.push(`'statistics' not found for pathway ${p}`);
  else {
    const resources = new Set<string | null>();
    for (const s of stats) {
      const statistic = need(s, 'statistics entry');
      checkStatistics(statistic, e, i, messages);
      resources.add(statistic.resource);
    }
    if (resources.size < 2)
      messages.push(`'statistics' for pathway ${p} contains less than 2 entries`);
    else if (!resources.has(TOTAL))
      messages.push(`'statistics' for pathway ${p} is missing the resource 'TOTAL'`);
  }
  const entities = data.entities ?? [];
  const interactors = data.interactors ?? [];
  if (entities.length === 0 && interactors.length === 0)
    messages.push(`No hit entities nor interactors reported for pathway ${p}`);
  for (let j = 1; j <= entities.length; j += 1) {
    const entity = need(entities[j - 1], 'entity');
    if (!entity.id) messages.push(`No identifier provided for entity ${String(j)} of pathway ${p}`);
    const loop = checkLoop(e, entity.exp, j, 'entity', i);
    for (const message of loop.messages) messages.push(message);
    j = loop.j;
    if (!entity.mapsTo?.length)
      messages.push(`No mapping provided in the entity ${String(j)} for pathway ${p}`);
    else
      entity.mapsTo.forEach((m, at) => {
        const mi = need(m, 'mapping');
        const k = String(at + 1);
        if (!mi.id)
          messages.push(
            `Identifier 'null' for the mapping ${k} of entity ${String(j)} for pathway ${p}`
          );
        if (!validResource(mi.resource, 'mapping resource'))
          messages.push(
            `'${String(mi.resource)}' for the mapping ${k} of entity ${String(j)} for pathway ${p} is not a valid MainResource`
          );
      });
  }
  for (let j = 1; j <= interactors.length; j += 1) {
    const found = need(interactors[j - 1], 'interactor');
    if (!found.id)
      messages.push(`No identifier provided for interactor ${String(j)} of pathway ${p}`);
    const loop = checkLoop(e, found.exp, j, 'interactor', i);
    for (const message of loop.messages) messages.push(message);
    j = loop.j;
    if (!found.mapsTo?.length)
      messages.push(`No mapping provided in the interactor ${String(j)} for pathway ${p}`);
    else
      found.mapsTo.forEach((m, at) => {
        const interaction = need(m, 'interaction');
        const k = String(at + 1);
        if (!interaction.id)
          messages.push(
            `Identifier 'null' for the mapping ${k} of interactor ${String(j)} for pathway ${p}`
          );
        if (!interaction.interactsWith?.length)
          messages.push(
            `No interacts with provided for mapping ${k} in the interactor ${String(j)} for pathway ${p}`
          );
        else
          interaction.interactsWith.forEach((w, l) => {
            const mi = need(w, 'interactsWith');
            const n = String(l + 1);
            if (!mi.id)
              messages.push(
                `Identifier 'null' for the interactsWith ${n} of the maps to ${k} of entity ${String(j)} for pathway ${p}`
              );
            if (!validResource(mi.resource, 'interactsWith resource'))
              messages.push(
                `'${String(mi.resource)}' for the interactsWith ${n} of the maps to ${k} of interactor ${String(j)} for pathway ${p} is not a valid MainResource`
              );
          });
      });
  }
  const reactions = data.reactions ?? [];
  if (reactions.length === 0) messages.push(`'reactions' not found for pathway ${p}`);
  reactions.forEach((r, at) => {
    const rxn = need(r, 'reaction');
    const j = String(at + 1);
    if (rxn.dbId === null)
      messages.push(`No identifier provided for reaction ${j} of pathway ${p}`);
    if (!rxn.stId) messages.push(`No stable identifier provided for reaction ${j} of pathway ${p}`);
    else if (!STID.test(rxn.stId))
      messages.push(
        `'${rxn.stId}' stId provided for reaction ${j} of pathway ${p} is a wrong stable identifier`
      );
    if (!rxn.resources?.length)
      messages.push(`No resources provided for reaction ${j} of pathway ${p}`);
    else
      for (const resource of rxn.resources)
        if (!validResource(resource, 'reaction resource'))
          messages.push(
            `'${String(resource)}' is not a valid resources for reaction ${j} of pathway ${p}`
          );
  });
}

/**
 * The import's text read as InputUtils' Jackson binds it, then checked as
 * `ExternalAnalysisResultCheck.isValid` checks it against the data's release:
 * the result, or Java's messages, in its order. NotImportable where Jackson
 * refuses it, or where the check throws its NullPointerException.
 */
export function checkImport(
  json: string,
  release: number
): { result: External } | { messages: string[] } {
  const x = need(readImport(json), 'result');
  const messages: string[] = [];
  const summary = need(x.summary, 'summary');
  if (summary.version === null) messages.push("No version provided in the 'summary'");
  else if (summary.version !== release)
    messages.push(
      `The version of the provided result (${String(release)}) does not match with that of the analysis service (${String(summary.version)})`
    );
  if (summary.sampleName === null) messages.push('The summary does no contain the sample name');
  if (summary.interactors === null)
    messages.push(
      'The summary does no have indication of whether interactors where taken into account'
    );
  if (summary.projection === null)
    messages.push(
      'The summary does no have indication of whether there was projection to human when the analysis was performed'
    );
  if (analysisType(need(summary.type, 'summary type')) === undefined)
    messages.push('The provided analysis type is not supported');

  const e = need(x.expressionSummary, 'expression summary');
  if (e.columnNames?.length) {
    if (e.min === null) messages.push("No 'min' value provided in the expression summary");
    if (e.max === null) messages.push("No 'max' value provided in the expression summary");
    if (e.min !== null && e.max !== null && e.min > e.max)
      messages.push(
        "Wrong values for 'min' and 'max' in the expression summary (min is greater than max)"
      );
  }

  (x.pathways ?? []).forEach((found, at) => {
    const pathway = need(found, 'pathway');
    const i = at + 1;
    if (pathway.dbId === null)
      messages.push(`No database identifier 'dbId' provided for pathway ${String(i)}`);
    if (pathway.stId === null)
      messages.push(`No stable identifier 'stId0 provided for pathway ${String(i)}`);
    else if (!STID.test(pathway.stId))
      messages.push(
        `'${pathway.stId}' stId provided for pathway ${String(i)} is a wrong stable identifier`
      );
    // Java checks it twice.
    if (pathway.inDisease === null)
      messages.push(
        `'isDisease' not specified for pathway ${String(i)}`,
        `'isDisease' not specified for pathway ${String(i)}`
      );
    checkData(need(pathway.data, 'pathway data'), e, i, messages);
    const species = need(pathway.species, 'species');
    for (const name of ['speciesID', 'taxID', 'name'] as const)
      if (species[name] === null)
        messages.push(`'${name}' not specified in the species for pathway ${String(i)}`);
  });

  need(x.notFound, 'notFound list').forEach((found, at) => {
    const nf = need(found, 'identifier not found');
    const i = String(at + 1);
    if (!nf.id) messages.push(`'id' field not specified for the not found entity ${i}`);
    checkValues(
      e,
      nf.exp,
      {
        none: `'exp' field must not contain any value in the not found entity ${i}`,
        count: (aux, n) =>
          `'exp' field contains ${String(aux)} values but it must contain ${String(n)} values in the not found entity ${i}`,
        value: (k, v) =>
          v === null
            ? `The value in position ${String(k)} in 'exp' field is null in not found entity ${i}`
            : within(e, v)
              ? undefined
              : `The value in position ${String(k)} in 'exp' field is not between the specified boundaries in the not found entity ${i}`,
      },
      messages
    );
  });
  return messages.length > 0 ? { messages } : { result: x };
}

/** `AnalysisType.getType`: the type named, in any case; undefined for none. */
const analysisType = (name: string) =>
  ANALYSIS_TYPES.find((t) => t.toLowerCase() === name.toLowerCase());
