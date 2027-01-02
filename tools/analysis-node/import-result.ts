/**
 * An imported result (spec 040 T039, contracts/operations.md 17 and 18):
 * analysis-core `74e3ffe`'s `ExternalAnalysisResult` as import-json.ts reads
 * it, checked as `ExternalAnalysisResultCheck.isValid` checks it, and stored
 * as `new AnalysisStoredResult(token, result)` makes it, in this service's
 * stored form (stored-result.ts), so every token operation reads it as it
 * reads an analysis.
 *
 * - **The check's messages** are Java's, word for word and in its order,
 *   its slips kept: the version message names the service's version first;
 *   an entity's or an interactor's values are checked by a loop that counts
 *   up the entity's number, not the value's, so it checks the first value
 *   again and again, and the entities it counts past are not checked at all.
 * - **The statistics are the file's**, bit for bit: each counter's totals,
 *   ratios, p-value, FDR and averages (`exp`) as given, a resource's under
 *   its slot and the TOTAL's under both TOTALs; what was found in it is
 *   counted from the pathway's entities, interactors and reactions, as
 *   `PathwayNodeData`'s getters count it, whatever the file's `found`s say.
 * - **As Java keeps it**: every pathway in the file's order; an identifier
 *   met twice in a pathway under one resource (or, as an interactor, at all)
 *   keeps its first values; one not found, its first; a species its first
 *   name and taxonomy id (`SpeciesNodeFactory`'s cache, as a service that has
 *   met none before); the resources named by `ResourceFactory.MAIN`, in its
 *   order; and the resource summary, each resource as the file writes it,
 *   with the pathways naming it, as `AnalysisStoredResult` counts them.
 *
 * Where Java would throw -- a member its check or its constructors use
 * missing (its NullPointerException, a 500) -- or would store what its
 * reads cannot answer (an identifier without values, a mapping to no main
 * resource, a reaction of the resource `TOTAL`), this is `NotImportable`,
 * the caller's 400 (documentation/declared-differences.md).
 */
import { JavaHashMap } from '../java-compat/java-hashmap.ts';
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
import { byCountDescending, normalised, TOTAL } from './result-summary.ts';
import {
  FORMAT,
  rowsOf,
  type StoredCounter,
  type StoredPathway,
  type StoredResult,
} from './stored-result.ts';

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
const mainId = object({ resource: text, id: text });
const values = list(double);
const identifier = object({ id: text, exp: values, mapsTo: list(mainId) });
const interactor = object({
  id: text,
  exp: values,
  mapsTo: list(object({ id: text, interactsWith: list(mainId) })),
});
/** ExternalStatistics, its members in its declaration order (the check's reflection walks them). */
const statistics = object({
  resource: text,
  entitiesCount: integer,
  entitiesFound: integer,
  entitiesRatio: double,
  entitiesPValue: double,
  entitiesFDR: double,
  interactorsCount: integer,
  interactorsFound: integer,
  interactorsRatio: double,
  entitiesAndInteractorsCount: integer,
  entitiesAndInteractorsFound: integer,
  reactionsCount: integer,
  reactionsFound: integer,
  reactionsRatio: double,
  exp: values,
});
const pathway = object({
  stId: text,
  dbId: long,
  name: text,
  species: object({ speciesID: long, taxID: text, name: text }),
  llp: flag,
  inDisease: flag,
  data: object(
    {
      entities: list(identifier),
      interactors: list(interactor),
      reactions: list(object({ resources: list(text), dbId: long, stId: text })),
      statistics: list(statistics),
    },
    ['resources']
  ),
});
/** ExternalAnalysisResult, as Jackson binds it. */
const external = object({
  // The summary's token and server are read, and replaced: the import's own.
  summary: object({
    token: text,
    version: integer,
    projection: flag,
    interactors: flag,
    type: text,
    sampleName: text,
    server: text,
    includeDisease: flag,
    gsaToken: text,
    gsaMethod: text,
  }),
  expressionSummary: object({ columnNames: list(text), min: double, max: double }, ['expValues']),
  pathways: list(pathway),
  notFound: list(identifier),
  warnings: list(text),
});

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
const mainIndexes = new Map<string, number>();
const mainIndex = (name: string) => {
  let index = mainIndexes.get(name);
  if (index === undefined) {
    index = MAIN.indexOf(normalised(name));
    // A handful of names in a real import; a file naming many more is not held on to.
    if (mainIndexes.size < 1000) mainIndexes.set(name, index);
  }
  return index;
};
/** `isValidResource`: TOTAL, or one of MAIN (its null Java's NullPointerException). */
const validResource = (name: string | null, where: string) => {
  const resource = need(name, where);
  return resource === TOTAL || mainIndex(resource) >= 0;
};

/** `ExternalExpressionSummary.isValid`. */
const within = (e: Expression, value: number) =>
  e.min !== null && e.max !== null && e.min <= value && value <= e.max;

type Values = readonly (number | null)[] | null;

/**
 * Where a values message says it is, in Java's words, which differ by
 * message: `counted` for a value there should not be or a wrong count,
 * `isNull` and `outside` for a value null or out of bounds.
 */
interface Where {
  readonly counted: string;
  readonly isNull: string;
  readonly outside: string;
}

/**
 * The values' count against the columns: Java's message where it is wrong
 * (values with no columns, or another number of them), and the checks of
 * each value are then skipped; undefined where they are to be checked.
 */
function countMessage(e: Expression, exp: Values, where: Where): string | undefined {
  const expected = e.columnNames?.length ?? 0;
  const aux = exp?.length ?? 0;
  if (expected === 0)
    return aux > 0 ? `'exp' field must not contain any value in ${where.counted}` : undefined;
  return aux === expected
    ? undefined
    : `'exp' field contains ${String(aux)} values but it must contain ${String(expected)} values in ${where.counted}`;
}

/** The value in position `k`: Java's message where it is null or out of bounds. */
const valueMessage = (e: Expression, v: number | null, k: number, where: Where) =>
  v === null
    ? `The value in position ${String(k)} in 'exp' field is null in ${where.isNull}`
    : within(e, v)
      ? undefined
      : `The value in position ${String(k)} in 'exp' field is not between the specified boundaries in ${where.outside}`;

/** The values of a pathway's statistics or of an identifier not found: each checked. */
function checkValues(e: Expression, exp: Values, where: Where, messages: string[]): void {
  const count = countMessage(e, exp, where);
  if (count !== undefined) {
    messages.push(count);
    return;
  }
  (exp ?? []).forEach((v, k) => {
    const message = valueMessage(e, v, k + 1, where);
    if (message !== undefined) messages.push(message);
  });
}

/**
 * An entity's or interactor's values as Java's loop checks them
 * (`for (int k = 1; j <= exp.size(); j++)`): the first value, once for each
 * number from the entity's up to the number of values, the entity's number
 * counting up with it. Answers the number the loop leaves.
 */
function checkLoop(
  e: Expression,
  exp: Values,
  j: number,
  what: string,
  i: number,
  messages: string[]
): number {
  const where = (n: number): Where => {
    const at = () => `${what} ${String(n)} for pathway ${String(i)}`;
    return {
      get counted() {
        return `the ${at()}`;
      },
      get isNull() {
        return at();
      },
      get outside() {
        return `of ${at()}`;
      },
    };
  };
  const count = countMessage(e, exp, where(j));
  if (count !== undefined) {
    messages.push(count);
    return j;
  }
  const first = exp?.[0] ?? null;
  for (; j <= (exp?.length ?? 0); j += 1) {
    const message = valueMessage(e, first, 1, where(j));
    if (message !== undefined) messages.push(message);
  }
  return j;
}

function checkStatistics(s: Statistics, e: Expression, i: number, messages: string[]) {
  const resource = String(s.resource);
  for (const [name, value] of Object.entries(s))
    if (name !== 'exp' && value === null)
      messages.push(
        `'${name}' not specified in the statistics (resource:${resource}) for pathway ${String(i)}`
      );
  if (s.resource !== null && !validResource(s.resource, 'resource'))
    messages.push(
      `'${resource}' in the statistics for pathway ${String(i)} is not a valid MainResource`
    );
  const statics = `the statics (resource:${resource}) for pathway ${String(i)}`;
  checkValues(
    e,
    s.exp,
    {
      counted: `the statistics (resource:${resource}) for pathway ${String(i)}`,
      isNull: statics,
      outside: statics,
    },
    messages
  );
}

/**
 * A pathway's entities or interactors as the check walks them: each one's
 * identifier, its values by Java's loop (which moves the number on, so the
 * ones it counts past are not checked), then its mappings, each by `mapping`
 * with its number and the entity's.
 */
function checkFound<M>(
  found: readonly ({ id: string | null; exp: Values; mapsTo: readonly M[] | null } | null)[],
  what: 'entity' | 'interactor',
  e: Expression,
  i: number,
  messages: string[],
  mapping: (m: M, k: string, j: string) => void
) {
  for (let j = 1; j <= found.length; j += 1) {
    const one = need(found[j - 1], what);
    if (!one.id)
      messages.push(`No identifier provided for ${what} ${String(j)} of pathway ${String(i)}`);
    j = checkLoop(e, one.exp, j, what, i, messages);
    if (!one.mapsTo?.length)
      messages.push(`No mapping provided in the ${what} ${String(j)} for pathway ${String(i)}`);
    else one.mapsTo.forEach((m, at) => mapping(m, String(at + 1), String(j)));
  }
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
  checkFound(entities, 'entity', e, i, messages, (m, k, j) => {
    const mi = need(m, 'mapping');
    if (!mi.id)
      messages.push(`Identifier 'null' for the mapping ${k} of entity ${j} for pathway ${p}`);
    if (!validResource(mi.resource, 'mapping resource'))
      messages.push(
        `'${String(mi.resource)}' for the mapping ${k} of entity ${j} for pathway ${p} is not a valid MainResource`
      );
  });
  checkFound(interactors, 'interactor', e, i, messages, (m, k, j) => {
    const interaction = need(m, 'interaction');
    if (!interaction.id)
      messages.push(`Identifier 'null' for the mapping ${k} of interactor ${j} for pathway ${p}`);
    if (!interaction.interactsWith?.length)
      messages.push(
        `No interacts with provided for mapping ${k} in the interactor ${j} for pathway ${p}`
      );
    else
      interaction.interactsWith.forEach((w, l) => {
        const mi = need(w, 'interactsWith');
        const n = String(l + 1);
        if (!mi.id)
          messages.push(
            `Identifier 'null' for the interactsWith ${n} of the maps to ${k} of entity ${j} for pathway ${p}`
          );
        if (!validResource(mi.resource, 'interactsWith resource'))
          messages.push(
            `'${String(mi.resource)}' for the interactsWith ${n} of the maps to ${k} of interactor ${j} for pathway ${p} is not a valid MainResource`
          );
      });
  });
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
        counted: `the not found entity ${i}`,
        isNull: `not found entity ${i}`,
        outside: `the not found entity ${i}`,
      },
      messages
    );
  });
  return messages.length > 0 ? { messages } : { result: x };
}

/** `AnalysisType.getType`: the type named, in any case; undefined for none. */
const analysisType = (name: string) =>
  ANALYSIS_TYPES.find((t) => t.toLowerCase() === name.toLowerCase());

/** A main resource Java keeps: its index in MAIN; NotImportable for none (Java keeps a null resource). */
function mainOf(name: string | null, where: string) {
  const r = mainIndex(need(name, where));
  if (r < 0) throw new NotImportable(`'${String(name)}' in ${where} is not a main resource`);
  return r;
}

/**
 * A row of values as a key: equal for two rows whose values are the same
 * (`Object.is`: -0 apart from 0, null kept), as a double's shortest text
 * names it exactly. A key, not a walk of the id's earlier rows, so the rows
 * are found in time linear in the entities (#1592's review: one id given
 * thousands of entities is taken by Java's check).
 */
const valuesKey = (exp: readonly (number | null)[]) =>
  exp.map((v) => (v === null ? 'null' : Object.is(v, -0) ? '-0' : String(v))).join(',');

/**
 * `new AnalysisStoredResult(token, result)` of an import its check took, in
 * the stored form, for `release`, made on `server`. NotImportable where Java
 * would throw, or keep what its reads cannot answer.
 */
export function importedResult(x: External, release: number, server: string | null): StoredResult {
  const summary = need(x.summary, 'summary');
  const e = need(x.expressionSummary, 'expression summary');
  const columnNames = need(e.columnNames, 'list of column names').map((n) =>
    need(n, 'column name')
  );
  const columns = columnNames.length;

  // A submitted identifier's row: one for each id and values met.
  const identifiers: string[] = [];
  const rowValues: (number | null)[][] = [];
  const rows = new Map<string, number>();
  const rowOf = (found: string | null, exp: readonly (number | null)[] | null, where: string) => {
    const id = need(found, where);
    const values = need(exp, `values of ${where}`);
    const key = `${id}\u0000${valuesKey(values)}`;
    let row = rows.get(key);
    if (row === undefined) {
      row = identifiers.length;
      rows.set(key, row);
      identifiers.push(id);
      rowValues.push([...values]);
    }
    return row;
  };
  const samples: [number, string][] = [];
  // A mapped identifier's row in `samples`, one table over every resource.
  const sampleKeys = MAIN.map(() => new Map<string, number>());
  const sampleRow = (r: number, id: string) => {
    let row = sampleKeys[r]?.get(id);
    if (row === undefined) {
      row = samples.length;
      sampleKeys[r]?.set(id, row);
      samples.push([r, id]);
    }
    return row;
  };
  const keyResources: string[] = [];
  const keyRow = rowsOf((r: number) => keyResources.push(MAIN[r] ?? ''));
  const names: string[] = [];
  const nameRow = rowsOf((name: string) => names.push(name));
  const reactions: [number, string][] = [];
  /** A reaction's row: one for each dbId and stId met. */
  const reactionRows = new Map<string, number>();
  const species: { dbId: number; taxId: string; name: string }[] = [];
  const speciesRows = new Map<number, number>();
  const byResource = new JavaHashMap<string, number>();

  const pathways = (x.pathways ?? []).map((found): StoredPathway => {
    const p = need(found, 'pathway');
    const data = need(p.data, 'pathway data');
    const s = need(p.species, 'species');
    const speciesId = need(s.speciesID, 'species id');
    if (!speciesRows.has(speciesId)) {
      speciesRows.set(speciesId, species.length);
      species.push({
        dbId: speciesId,
        taxId: need(s.taxID, 'taxID'),
        name: need(s.name, 'species name'),
      });
    }
    // What the pathway found: per resource, its main ids and accessions (`foundTotal`), main
    // ids, accessions, reactions; and over every resource (the TOTALs).
    const foundTotal = MAIN.map(() => new Set<string>());
    const mainIds = MAIN.map(() => new Set<string>());
    const accessions = MAIN.map(() => new Set<string>());
    const dbIds = MAIN.map(() => new Set<number>());
    const all = {
      mainIds: new Set<string>(),
      accessions: new Set<string>(),
      dbIds: new Set<number>(),
    };
    const named: string[] = [];

    // An entity met again under a resource keeps its first row (the first values).
    const keys = MAIN.map(() => new Map<string, number>());
    const triples: number[] = [];
    for (const f of need(data.entities, 'list of entities')) {
      const entity = need(f, 'entity');
      const row = rowOf(entity.id, entity.exp, 'entity');
      const id = identifiers[row] ?? '';
      for (const m of need(entity.mapsTo, 'mapping of an entity')) {
        const mi = need(m, 'mapping');
        named.push(need(mi.resource, 'mapping resource'));
        const r = mainOf(mi.resource, 'a mapping');
        const mapped = need(mi.id, 'mapped identifier');
        const first = keys[r]?.get(id) ?? row;
        keys[r]?.set(id, first);
        triples.push(first, keyRow(r), sampleRow(r, mapped));
        foundTotal[r]?.add(mapped);
        mainIds[r]?.add(mapped);
        all.mainIds.add(mapped);
      }
    }
    const quads: number[] = [];
    for (const f of data.interactors ?? []) {
      const found = need(f, 'interactor');
      const id = need(found.id, 'interactor');
      const own = rowOf(id, found.exp, 'interactor');
      for (const m of need(found.mapsTo, 'mapping of an interactor')) {
        const interaction = need(m, 'interaction');
        const accession = need(interaction.id, 'interaction');
        for (const w of need(interaction.interactsWith, 'interactsWith')) {
          const mi = need(w, 'interactsWith');
          named.push(need(mi.resource, 'interactsWith resource'));
          const r = mainOf(mi.resource, 'an interactsWith');
          quads.push(nameRow(accession), r, nameRow(need(mi.id, 'interactsWith identifier')), own);
          foundTotal[r]?.add(accession);
          accessions[r]?.add(accession);
          all.accessions.add(accession);
        }
      }
    }
    // A reaction as this pathway gives it under each resource: the first for its dbId there
    // (`MapSet.add`, an AnalysisReaction equal by dbId), its stId its own (#1596's review, F1).
    const pairs: number[] = [];
    for (const f of need(data.reactions, 'list of reactions')) {
      const rxn = need(f, 'reaction');
      const dbId = need(rxn.dbId, 'reaction');
      const stId = need(rxn.stId, 'reaction stId');
      const key = `${String(dbId)}\u0000${stId}`;
      let row = reactionRows.get(key);
      if (row === undefined) {
        row = reactions.length;
        reactionRows.set(key, row);
        reactions.push([dbId, stId]);
      }
      for (const resource of need(rxn.resources, 'reaction resources')) {
        const r = mainOf(resource, 'a reaction');
        if (dbIds[r]?.has(dbId)) continue;
        pairs.push(r, row);
        dbIds[r]?.add(dbId);
        all.dbIds.add(dbId);
      }
    }
    // `getResources` of the file's pathway, the names as written, each counted once into the
    // summary's HashMap. Its HashSet's order is not kept: names in one bucket keep the order
    // they came in in both, and the map orders the others by bucket whatever the order.
    for (const name of new Set(named)) byResource.set(name, (byResource.get(name) ?? 0) + 1);

    // The counters: the file's statistics, the last for a slot; the TOTAL's for both TOTALs.
    // The resources' in the order the file first gives them, as Java's HashMap is filled
    // (`entitiesResult`, whose order result.json's statistics follow, T041b).
    const bySlot: (Statistics | undefined)[] = [];
    const met: number[] = [];
    for (const f of need(data.statistics, 'statistics')) {
      const st = need(f, 'statistics entry');
      const resource = need(st.resource, 'statistics resource');
      if (resource === TOTAL) bySlot[0] = bySlot[1] = st;
      else {
        const slot = 2 + mainOf(resource, 'statistics');
        if (!bySlot[slot]) met.push(slot);
        bySlot[slot] = st;
      }
    }
    const countIn = <T>(slot: number, sets: Set<T>[], total: Set<T>) =>
      slot < 2 ? total.size : (sets[slot - 2]?.size ?? 0);
    const slots = [...(bySlot[0] ? [0, 1] : []), ...met];
    const counters = slots.map((slot): StoredCounter => {
      const st = need(bySlot[slot], 'statistics');
      const n = (name: Exclude<keyof Statistics, 'resource' | 'exp'>) => need(st[name], name);
      const combined =
        slot < 2
          ? foundTotal.reduce((sum, set) => sum + set.size, 0)
          : (foundTotal[slot - 2]?.size ?? 0);
      return [
        slot,
        n('entitiesCount'),
        countIn(slot, mainIds, all.mainIds),
        n('interactorsCount'),
        countIn(slot, accessions, all.accessions),
        n('entitiesAndInteractorsCount'),
        combined,
        n('reactionsCount'),
        countIn(slot, dbIds, all.dbIds),
        n('entitiesRatio'),
        n('interactorsRatio'),
        n('reactionsRatio'),
        n('entitiesPValue'),
        n('entitiesFDR'),
      ];
    });
    return {
      dbId: need(p.dbId, 'pathway dbId'),
      stId: need(p.stId, 'pathway stId'),
      name: need(p.name, 'pathway name'),
      species: speciesRows.get(speciesId) ?? 0,
      llp: need(p.llp, 'llp'),
      inDisease: need(p.inDisease, 'inDisease'),
      counters,
      found: triples,
      reactions: pairs,
      interactors: quads,
      exp:
        columns === 0
          ? []
          : slots.map((slot) => need(bySlot[slot]?.exp, 'exp').map((v) => need(v, 'average'))),
    };
  });

  // notFound: a HashSet of AnalysisIdentifier, equal by id: each id's first.
  const seen = new Set<string>();
  const notFound: number[] = [];
  for (const f of need(x.notFound, 'notFound list')) {
    const nf = need(f, 'identifier not found');
    const id = need(nf.id, 'identifier not found');
    if (seen.has(id)) continue;
    seen.add(id);
    notFound.push(rowOf(id, nf.exp, 'identifier not found'));
  }
  const type = need(analysisType(need(summary.type, 'summary type')), 'analysis type');
  return {
    format: FORMAT,
    release,
    summary: {
      type,
      projection: need(summary.projection, 'projection'),
      interactors: need(summary.interactors, 'interactors'),
      sampleName: need(summary.sampleName, 'sample name'),
      species: null,
      text: false,
      fileName: null,
      includeDisease: need(summary.includeDisease, 'includeDisease'),
      server,
      gsaToken: summary.gsaToken,
      gsaMethod: summary.gsaMethod,
    },
    projectTo: null,
    expression: { columnNames, min: e.min, max: e.max },
    warnings: x.warnings?.map((w) => need(w, 'warning')) ?? null,
    identifiers,
    values: rowValues,
    notFound,
    resources: MAIN.map((name) => ({ name, aux: false })),
    species,
    samples,
    keyResources,
    reactions,
    names,
    pathways,
    resourceSummary: byCountDescending([...byResource.entries()]),
  };
}
