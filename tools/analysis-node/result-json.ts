/**
 * The whole result as a file (spec 040 T041b, contracts/operations.md 37 and
 * 38): analysis-core `74e3ffe`'s `ExternalAnalysisResult` of a stored
 * result, as analysis-service `9b147e1`'s DownloadController writes it, in
 * parts made as they are taken, never joined: the file may be far larger than
 * the result (an accession shared by n interactors is written n times n).
 *
 * - **Two writers.** Operation 37 returns the object to Spring's converter,
 *   whose mapper (WebConfig's) leaves a null member out and writes with
 *   Jackson's UTF-8 generator, every surrogate an escape of its own
 *   (`jacksonUtf8`). Operation 38's DownloadHelper writes it with a plain
 *   `new ObjectMapper()`, a null member `null`, into a String that
 *   `getBytes()` makes UTF-8, a surrogate pair its character and a lone one
 *   `?` (`javaEncoded`). Numbers as Jackson writes an Integer, a Long and a
 *   Double (`javaDouble`: `1.0E-5`, `-0.0`, `"NaN"` quoted).
 * - **The members** in Jackson's order for each class, its fields'
 *   (measured, fixtures/result-json-jdk11.json). The summary has no
 *   `species`, so a species comparison's is written without it; its
 *   `version` is the service's release.
 * - **The pathways** in the stored order, each with an entity left, as
 *   `ExternalAnalysisResult`'s loop keeps them. Under `importableOnly` (37
 *   alone) what an auxiliary resource found is left out (the entities'
 *   mappings, the interactors' main identifiers, the reactions and the
 *   resources' statistics), the TOTAL's statistics are the importable
 *   counter's, and an identifier found in no pathway left is added to those
 *   not found.
 * - **The counts found** are counted from what the pathway found, as
 *   `PathwayNodeData`'s getters count them; the totals, ratios, p-value, FDR
 *   and averages are the counter's.
 * - **The orders** are Java's maps' (kryo-order.ts): the pathway's maps as
 *   Kryo reads them back, and the maps `getExternalInteractors` and
 *   `getExternalReactions` make fresh (an interactor by its submitted id's
 *   `String.hashCode`, a reaction by its database id's `Long.hashCode`; a
 *   reaction's stId the first met for its dbId, in the resources' order).
 *   Java's interactions are shared: one per accession, its main identifiers
 *   every one met under it, written in full wherever it is named.
 */
import { JavaHashMap } from '../java-compat/java-hashmap.ts';
import { javaDouble } from '../java-compat/java-double.ts';
import { jacksonUtf8, javaJson } from '../java-compat/java-json.ts';
import { javaEncoded } from './answers.ts';
import { longHash } from './core/mapping.ts';
import { expressionValues } from './expression.ts';
import {
  countersRead,
  entitiesRead,
  hash31,
  hashSet,
  interactorsRead,
  reactionsRead,
  stringHash,
} from './kryo-order.ts';
import { count, counterOf, notFoundRead, nullable } from './result-summary.ts';
import { C, type StoredPathway, type StoredResult } from './stored-result.ts';
import type {
  AnalysisStoredEntity,
  AnalysisStoredInteractor,
  AnalysisStoredPathway,
  AnalysisStoredResult,
  AnalysisStoredStatistics,
  AnalysisStoredSummary,
} from '../../projects/contract/analysis.ts';

type MainId = AnalysisStoredEntity['mapsTo'][number];
type Interaction = AnalysisStoredInteractor['mapsTo'][number];
type Reaction = AnalysisStoredPathway['data']['reactions'][number];

/** How one of the two writers writes a text, and whether it writes a null member. */
interface Writer {
  readonly text: (value: string) => string;
  readonly nulls: boolean;
}
/** Operation 37's: Spring's converter, NON_NULL, Jackson's UTF-8 generator. */
const SPRING: Writer = { text: jacksonUtf8, nulls: false };
/** Operation 38's: a plain mapper's String, made UTF-8 by `getBytes()`. */
const PLAIN: Writer = { text: (value) => javaJson(javaEncoded(value)), nulls: true };

/** A member's value, already written; null for Java's null. */
type Written = string | null;

/** An object's members in order, each named as the contract's type names it. */
type Members<T> = readonly (readonly [name: keyof T & string, value: Written])[];
function object<T>(w: Writer, members: Members<T>): string {
  let out = '';
  for (const [name, value] of members)
    if (value !== null || w.nulls) out += `${out ? ',' : ''}"${name}":${value ?? 'null'}`;
  return `{${out}}`;
}
/**
 * An object whose last member is written after it, in pieces: its head, to
 * that member's name (given as its opening, `[`), its `}` left off.
 */
const opened = <T>(w: Writer, members: Members<T>) => object<T>(w, members).slice(0, -1);
const list = (items: readonly string[]) => `[${items.join(',')}]`;
const nullableText = (w: Writer, value: string | null) => (value === null ? null : w.text(value));
const double = (value: number | null) => (value === null ? null : javaDouble(value));
const doubles = (values: readonly (number | null)[]) =>
  list(values.map((value) => double(value) ?? 'null'));

/** What a pathway found under one main resource (a row of the result's), or over several. */
interface Found {
  /** Main identifiers' ids (`getFoundEntities`). */
  readonly mains: Set<string>;
  /** Interactors' accessions (`getInteractorsFound`). */
  readonly accessions: Set<string>;
  /** Both (`foundTotal`). */
  readonly total: Set<string>;
  /** Reactions' database ids (`getReactions`). */
  readonly dbIds: Set<number>;
}
const found = (): Found => ({
  mains: new Set(),
  accessions: new Set(),
  total: new Set(),
  dbIds: new Set(),
});

/** What recurs in every pathway that found it, each written once for the whole file. */
interface Rows {
  /** A submitted identifier's id, and its values. */
  readonly id: (identifier: number) => string;
  readonly values: (identifier: number) => string;
  /** A main identifier (a `samples` row), as `ExternalMainIdentifier`. */
  readonly main: (sample: number) => string;
  /** A main identifier an interactor interacts with (a resource, a `names` row), likewise. */
  readonly interactedWith: (resource: number, name: number) => string;
}
function rowsOf(w: Writer, result: StoredResult): Rows {
  const once = (write: (row: number) => string) => {
    const written: (string | undefined)[] = [];
    return (row: number) => (written[row] ??= write(row));
  };
  const mainId = (resource: number, id: string) =>
    object<MainId>(w, [
      ['resource', w.text(result.resources[resource]?.name ?? '')],
      ['id', w.text(id)],
    ]);
  const names = result.names.length;
  const interactedWith = once((key) =>
    mainId(Math.trunc(key / names), result.names[key % names] ?? '')
  );
  return {
    interactedWith: (resource, name) => interactedWith(resource * names + name),
    id: once((row) => w.text(result.identifiers[row] ?? '')),
    values: once((row) => doubles(result.values[row] ?? [])),
    main: once((row) => mainId(...(result.samples[row] ?? [0, '']))),
  };
}

/** One pathway's `ExternalPathwayNodeData`, with the ids of what it kept (for `importableOnly`'s not found). */
function pathwayData(
  w: Writer,
  result: StoredResult,
  pathway: StoredPathway,
  importable: boolean,
  rows: Rows
) {
  const kept = (r: number) => !importable || !result.resources[r]?.aux;
  const resourceOf = (r: number) => result.resources[r]?.name ?? '';
  const name = (row: number) => result.names[row] ?? '';
  // Each resource's, made when something is first counted under it.
  const byResource: (Found | undefined)[] = [];
  const tally = (r: number, what: keyof Found, value: string | number) =>
    ((byResource[r] ??= found())[what] as Set<string | number>).add(value);

  // getExternalEntities: each key's main identifiers, those of a kept resource.
  const entityIds: string[] = [];
  const entities: string[] = [];
  for (const [identifier, samples] of entitiesRead(result, pathway)) {
    const mapsTo: string[] = [];
    for (const sample of samples) {
      const [r, id] = result.samples[sample] ?? [0, ''];
      tally(r, 'mains', id);
      tally(r, 'total', id);
      if (kept(r)) mapsTo.push(rows.main(sample));
    }
    if (mapsTo.length === 0) continue;
    entityIds.push(result.identifiers[identifier] ?? '');
    entities.push(
      object<AnalysisStoredEntity>(w, [
        ['id', rows.id(identifier)],
        ['exp', rows.values(identifier)],
        ['mapsTo', list(mapsTo)],
      ])
    );
  }

  // getExternalInteractors: an interactor per submitted id, an interaction per accession, shared.
  const interactors = new JavaHashMap<string, { identifier: number; accessions: string[] }>({
    hash: stringHash,
  });
  const interactions = new Map<string, string[]>();
  for (const [[r, main], met] of interactorsRead(result, pathway)) {
    for (const [, accession] of met) {
      tally(r, 'accessions', name(accession));
      tally(r, 'total', name(accession));
    }
    if (!kept(r)) continue;
    const mainId = rows.interactedWith(r, main);
    for (const [identifier, row] of met) {
      const id = result.identifiers[identifier] ?? '';
      const accession = name(row);
      const interactor = interactors.get(id) ?? { identifier, accessions: [] };
      interactors.set(id, interactor);
      const interaction = interactions.get(accession) ?? [];
      interactions.set(accession, interaction);
      interaction.push(mainId);
      interactor.accessions.push(accession);
    }
  }
  const interactionJson = new Map(
    [...interactions].map(([accession, mains]) => [
      accession,
      object<Interaction>(w, [
        ['id', w.text(accession)],
        ['interactsWith', list(mains)],
      ]),
    ])
  );

  // getExternalReactions: a reaction per dbId, the first met; each resource it was met under.
  const reactions = new JavaHashMap<number, { row: number; resources: string[] }>({
    hash: longHash,
  });
  for (const [r, reactionRows] of reactionsRead(result, pathway))
    for (const row of reactionRows) {
      const dbId = result.reactions[row]?.[0] ?? 0;
      tally(r, 'dbIds', dbId);
      if (!kept(r)) continue;
      const reaction = reactions.get(dbId) ?? { row, resources: [] };
      reactions.set(dbId, reaction);
      reaction.resources.push(resourceOf(r));
    }

  // The statistics: the TOTAL's where it has a p-value, then each resource's with one.
  const statistics: string[] = [];
  if (nullable(counterOf(pathway, 0), C.pValue) !== null) {
    const slot = importable ? 1 : 0;
    const f = totalOf(byResource, kept);
    statistics.push(statisticsJson(w, result, pathway, 'TOTAL', slot, f));
    for (const slot of countersRead(result, pathway)) {
      const r = slot - 2;
      if (nullable(counterOf(pathway, slot), C.pValue) === null || !kept(r)) continue;
      const f = byResource[r] ?? found();
      statistics.push(statisticsJson(w, result, pathway, resourceOf(r), slot, f));
    }
  }

  const reactionsJson = [...reactions.values()].map(({ row, resources }) => {
    const [dbId, stId] = result.reactions[row] ?? [0, ''];
    return object<Reaction>(w, [
      ['resources', list(resources.map((r) => w.text(r)))],
      ['dbId', String(dbId)],
      ['stId', w.text(stId)],
    ]);
  });

  // In pieces: each interactor names its interactions in full, so one accession shared by
  // n interactors is written n times over, n main identifiers each (Java's shape). Nothing
  // of a pathway is joined past one entity, interactor head or interaction.
  type Data = AnalysisStoredPathway['data'];
  function* data(): Generator<string> {
    yield opened<Data>(w, [
      ['entities', list(entities)],
      ['interactors', '['],
    ]);
    let first = true;
    for (const { identifier, accessions } of interactors.values()) {
      yield (
        (first ? '' : ',') +
        opened<AnalysisStoredInteractor>(w, [
          ['id', rows.id(identifier)],
          ['exp', rows.values(identifier)],
          ['mapsTo', '['],
        ])
      );
      for (const [at, accession] of accessions.entries())
        yield (at === 0 ? '' : ',') + (interactionJson.get(accession) ?? '');
      yield ']}';
      first = false;
    }
    yield (
      '],' +
      object<Data>(w, [
        ['reactions', list(reactionsJson)],
        ['statistics', list(statistics)],
      ]).slice(1)
    );
  }
  return { data, entityIds };
}

/**
 * The TOTAL's counts found, over the kept resources: the main identifiers,
 * accessions and reactions each once; `foundTotal`'s sets summed, not merged.
 */
function totalOf(byResource: readonly (Found | undefined)[], kept: (r: number) => boolean): Found {
  const sum = found();
  byResource.forEach((f, r) => {
    if (!f || !kept(r)) return;
    for (const what of ['mains', 'accessions', 'dbIds'] as const)
      for (const value of f[what]) (sum[what] as Set<string | number>).add(value);
    for (const value of f.total) sum.total.add(`${String(r)}\u0000${value}`);
  });
  return sum;
}

/** `ExternalStatistics` of a counter slot, its counts found those given. */
function statisticsJson(
  w: Writer,
  result: StoredResult,
  pathway: StoredPathway,
  resource: string,
  slot: number,
  f: Found
): string {
  const counter = counterOf(pathway, slot);
  const integer = (at: Parameters<typeof count>[1]) => String(count(counter, at));
  const ratio = (at: Parameters<typeof nullable>[1]) => double(nullable(counter, at));
  return object<AnalysisStoredStatistics>(w, [
    ['resource', w.text(resource)],
    ['entitiesCount', integer(C.entitiesTotal)],
    ['entitiesFound', String(f.mains.size)],
    ['entitiesRatio', ratio(C.entitiesRatio)],
    ['entitiesPValue', ratio(C.pValue)],
    ['entitiesFDR', ratio(C.fdr)],
    ['interactorsCount', integer(C.interactorsTotal)],
    ['interactorsFound', String(f.accessions.size)],
    ['interactorsRatio', ratio(C.interactorsRatio)],
    ['entitiesAndInteractorsCount', integer(C.combinedTotal)],
    ['entitiesAndInteractorsFound', String(f.total.size)],
    ['reactionsCount', integer(C.reactionsTotal)],
    ['reactionsFound', String(f.dbIds.size)],
    ['reactionsRatio', ratio(C.reactionsRatio)],
    ['exp', doubles(expressionValues(result, pathway, slot))],
  ]);
}

/**
 * `getAnalysisIdentifiers`, less every entity kept: the identifiers found in
 * no pathway under a kept resource, added to those not found under
 * `importableOnly`. The keys of `getFoundEntitiesMap` (every pathway's, a
 * fresh MapSet), their identifiers a fresh HashSet, then a HashSet of
 * `ExternalIdentifier` (hashed `Objects.hash(id)`).
 */
function foundElsewhere(result: StoredResult, kept: ReadonlySet<string>): number[] {
  const keys = new JavaHashMap<string, number>({
    hash: (key) => {
      const [resource = '', id = ''] = key.split('\u0000');
      return hash31(stringHash(resource), stringHash(id));
    },
  });
  for (const pathway of result.pathways)
    for (const [identifier, , key] of entitiesRead(result, pathway))
      keys.computeIfAbsent(
        `${result.keyResources[key] ?? ''}\u0000${result.identifiers[identifier] ?? ''}`,
        () => identifier
      );
  const first = new Map<string, number>();
  for (const identifier of keys.values()) {
    const id = result.identifiers[identifier] ?? '';
    if (!first.has(id)) first.set(id, identifier);
  }
  const ids = hashSet(hashSet(first.keys(), stringHash), (id) => hash31(1, stringHash(id)));
  return ids.filter((id) => !kept.has(id)).map((id) => first.get(id) ?? 0);
}

function* parts(
  w: Writer,
  token: string,
  version: number,
  result: StoredResult,
  importable: boolean
): Generator<string> {
  const { summary, expression } = result;
  yield `{"summary":${object<AnalysisStoredSummary>(w, [
    ['token', w.text(token)],
    ['version', String(version)],
    ['projection', String(summary.projection)],
    ['interactors', String(summary.interactors)],
    ['type', w.text(summary.type)],
    ['sampleName', nullableText(w, summary.sampleName)],
    ['server', nullableText(w, summary.server)],
    ['includeDisease', String(summary.includeDisease)],
    ['gsaToken', nullableText(w, summary.gsaToken)],
    ['gsaMethod', nullableText(w, summary.gsaMethod)],
  ])},"expressionSummary":${object<AnalysisStoredResult['expressionSummary']>(w, [
    ['columnNames', list(expression.columnNames.map((n) => w.text(n)))],
    ['min', double(expression.min)],
    ['max', double(expression.max)],
  ])},"pathways":[`;
  const rows = rowsOf(w, result);
  const keptIds = new Set<string>();
  let first = true;
  for (const pathway of result.pathways) {
    const { data, entityIds } = pathwayData(w, result, pathway, importable, rows);
    if (entityIds.length === 0) continue;
    for (const id of entityIds) keptIds.add(id);
    const species = result.species[pathway.species];
    yield (
      (first ? '' : ',') +
      opened<AnalysisStoredPathway>(w, [
        ['stId', w.text(pathway.stId)],
        ['dbId', String(pathway.dbId)],
        ['name', w.text(pathway.name)],
        [
          'species',
          object<AnalysisStoredPathway['species']>(w, [
            ['speciesID', String(species?.dbId ?? 0)],
            ['taxID', w.text(species?.taxId ?? '')],
            ['name', w.text(species?.name ?? '')],
          ]),
        ],
        ['llp', String(pathway.llp)],
        ['inDisease', String(pathway.inDisease)],
        ['data', ''],
      ])
    );
    yield* data();
    yield '}';
    first = false;
  }
  // The identifiers not found, as the stored set is read back; with importableOnly, then
  // those found only under an auxiliary resource, their mapping none (null).
  const notFound = notFoundRead(result).map(([, row]) => row);
  if (importable) notFound.push(...foundElsewhere(result, keptIds));
  yield '],"notFound":[';
  for (const [at, row] of notFound.entries())
    yield (
      (at === 0 ? '' : ',') +
      object<AnalysisStoredEntity>(w, [
        ['id', rows.id(row)],
        ['exp', rows.values(row)],
        ['mapsTo', null],
      ])
    );
  const warnings = result.warnings && list(result.warnings.map((warning) => w.text(warning)));
  yield `]${w.nulls || warnings !== null ? `,"warnings":${warnings ?? 'null'}` : ''}}`;
}

/** Pieces joined into parts of at least `size` characters, so a part is neither a piece nor the file. */
function* batched(pieces: Iterable<string>, size = 65_536): Generator<string> {
  let part = '';
  for (const piece of pieces) {
    part += piece;
    if (part.length >= size) {
      yield part;
      part = '';
    }
  }
  if (part) yield part;
}

/**
 * How many main identifiers the interactions of a result write: an
 * accession met under n (main identifier, interactor) pairs of a pathway is
 * written in full by each of them, n times n (before `importableOnly`). A
 * file past RESULT_FILE_LIMIT of them is refused (download-endpoints.ts).
 */
export function interactionsWritten(result: StoredResult): number {
  let written = 0;
  for (const { interactors } of result.pathways) {
    // Quadruples: an accession, the main identifier (a resource and an id), a submitted identifier.
    const pairs = new Map<number, Set<string>>();
    for (let i = 0; i + 3 < interactors.length; i += 4) {
      const accession = interactors[i] ?? 0;
      const met = pairs.get(accession) ?? new Set<string>();
      pairs.set(accession, met);
      met.add(
        `${String(interactors[i + 1])},${String(interactors[i + 2])},${String(interactors[i + 3])}`
      );
    }
    for (const met of pairs.values()) written += met.size * met.size;
  }
  return written;
}

/** The interactions' main identifiers a result file may write (about 35 bytes each): 5,000,000. */
export const RESULT_FILE_LIMIT = 5_000_000;

/**
 * Operation 37: the result as Spring's converter writes it, `importableOnly`
 * or not, in parts of 64 KB or so, made as they are taken.
 */
export const resultJson = (
  token: string,
  version: number,
  result: StoredResult,
  importableOnly: boolean
) => batched(parts(SPRING, token, version, result, importableOnly));

/**
 * Operation 38's text, before it is compressed: as DownloadHelper's mapper
 * writes it, made part by part as the compressor takes it, never held whole.
 */
export const resultJsonText = (token: string, version: number, result: StoredResult) =>
  batched(parts(PLAIN, token, version, result, false));
