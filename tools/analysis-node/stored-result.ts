/**
 * The stored form of an analysis's result (spec 040 T033b, data-model.md
 * "Stored result"): what an `identifier`/`identifiers` operation keeps under
 * its token in the results folder (results.ts), and what the token and
 * download operations (T034, T035, T041) read back. It is
 * analysis-core's `AnalysisStoredResult` as `AnalysisHelper.analyse` saves
 * it -- the summary, the pathways hit with their counters, what was found in
 * each, the identifiers not found, the expression summary and the warnings --
 * kept as JSON, self-contained: names, species and counters are copied from
 * the data file, so a result never depends on the file's rows.
 *
 * - **A species comparison** (T038) is stored as an analysis of the
 *   species' own identifiers projected to human, its summary Java's
 *   (`SPECIES_COMPARISON`, the species, no sample name, `text` false) and
 *   no warnings (null).
 * - **The summary is the first submission's.** Java's key is the text, the
 *   projection and the interactors setting; on the same input again it reads
 *   the stored result back and answers with *its* summary
 *   (`ResultDataUtils.getAnalysisResult`): `includeDisease`, the file name and
 *   `text`, and the server, are the first submission's, though the second
 *   one's `includeDisease` still filters. The stored form keeps them, so this
 *   service answers the same way. The sample name is the text's own header,
 *   so the key decides it.
 * - **The pathways** are `getUniqueHitPathways`'s: those with a TOTAL
 *   p-value, in the projection's target species alone when projected,
 *   ordered as `PathwayNode.compareTo` orders them (the TOTAL p-value, then
 *   `getScore` and the entities found, both descending). Java
 *   takes them from a HashSet first, so its ties come in no fixed order; here
 *   they keep the data file's (research R2: tie order is information).
 * - **A counter** per slot the pathway has one in (`PathwayNodeData`'s
 *   `combinedResult`, `importableResult` and `entitiesResult`): the totals
 *   and ratios from the data file, the counts found, the p-value and the FDR
 *   from the analysis, the interactors found and the entities and
 *   interactors found together (`foundTotal`) among them (T036).
 * - **What was found** in each pathway: the submitted identifiers with the
 *   resource of the key and the main identifier each was found as
 *   (`entities`), their reactions, and, with interactors, each interactor
 *   with the main identifier it interacts with and the identifier it was
 *   found by (`interactors`). Each comes in the core's order, not the order
 *   Java's analysis met it in (T031's B-L1).
 *
 * - **Each submitted identifier's values** (T037), what its found entities,
 *   interactors and identifiers not found answer as `exp`; and each
 *   counter's averages of them (expression.ts), made once from this stored
 *   form as it is stored, so a result read back answers as the one computed
 *   did, and a read does not make them again.
 *
 * A double is kept as JSON writes it, which reads back as the same double; a
 * non-finite one, and -0.0 (which JSON writes 0), as its name. A stored
 * result is read only by a service of the same release
 * (identifiers-endpoints.ts).
 */
import type { AnalysisResult } from './core/analysis.ts';
import { PATHWAY_FLAG, PRESENT, RATIOS, TOTALS, type AnalysisData } from './core/data.ts';
import { pathwayAverages } from './expression.ts';

/**
 * The stored form's version: a file of any other is not read (NotStored),
 * so the token reads answer it as a token not held. 2 (T036) adds each
 * pathway's interactors and the `names` they name; 3 (T037a) each submitted
 * identifier's values and each counter's averages of them (`exp`); 4 (T038)
 * the summary's `species`, a species comparison's, and warnings that may be
 * none (null), as a comparison's are; 5 (T039) an imported result: the
 * summary's `gsaToken` and `gsaMethod`, any of Java's `AnalysisType`s, and
 * the resource summary the file gave (`resourceSummary`); 6 (T041a) an
 * import's reactions with the stId each pathway gave them under each
 * resource, where 5 kept the first the whole file gave a dbId; 7 (T041b) an
 * import's counters in the order its file gives the resources, where 6 kept
 * them by slot.
 */
export const FORMAT = 7;

/** `AnalysisSummary` as Java saves it, without the token (the store gives it). */
export interface StoredSummary {
  /** Java's `AnalysisType`, by name: an import may name any of them (T039). */
  readonly type: string;
  readonly projection: boolean;
  readonly interactors: boolean;
  /** The header's first name; null with no header, and for a species comparison. */
  readonly sampleName: string | null;
  /** A species comparison's species, its database id as the path gave it; null for the rest. */
  readonly species: number | null;
  /** True unless a file name was given (`TokenUtils.getAnalysisSummary`). */
  readonly text: boolean;
  /** The uploaded file's name, up to any `?`; null for text. */
  readonly fileName: string | null;
  readonly includeDisease: boolean;
  /** `getServerName`: the protocol and host the request was made to. */
  readonly server: string | null;
  /** An imported ReactomeGSA result's (T039); null for the rest. */
  readonly gsaToken: string | null;
  readonly gsaMethod: string | null;
}

/**
 * One counter slot of a pathway: the slot (`TOTAL` 0, the importable TOTAL 1,
 * main resource r at 2 + r), then totals and counts found, ratios, the
 * p-value and the FDR. A null is Java's null.
 */
export type StoredCounter = [
  slot: number,
  entitiesTotal: number,
  entitiesFound: number,
  interactorsTotal: number,
  interactorsFound: number,
  combinedTotal: number,
  combinedFound: number,
  reactionsTotal: number,
  reactionsFound: number,
  entitiesRatio: number | null,
  interactorsRatio: number | null,
  reactionsRatio: number | null,
  pValue: number | null,
  fdr: number | null,
];

export interface StoredPathway {
  readonly dbId: number;
  readonly stId: string;
  readonly name: string;
  /** A row of the result's `species`. */
  readonly species: number;
  readonly llp: boolean;
  readonly inDisease: boolean;
  /**
   * The pathway's counters: the two TOTALs first, then its main resources',
   * an analysis's by slot ascending, an import's in the order its file gives
   * them (T041b: Java's HashMap is filled in that order).
   */
  readonly counters: readonly StoredCounter[];
  /** Triples: a submitted identifier, the key's resource (`keyResources`), a `samples` row. */
  readonly found: readonly number[];
  /** Pairs: a main resource, a `reactions` row. */
  readonly reactions: readonly number[];
  /**
   * Quadruples: an interactor's accession (a row of `names`), the main
   * identifier it interacts with (a main resource and a row of `names`), a
   * submitted identifier (`PathwayNodeData.interactors`).
   */
  readonly interactors: readonly number[];
  /**
   * Each counter's expression averages, in `counters`' order (T037a): made
   * once, from this stored form, when it is stored. Empty for an analysis
   * without values.
   */
  readonly exp: readonly (readonly (number | null)[])[];
}

export interface StoredResult {
  readonly format: typeof FORMAT;
  /** The release whose data file the analysis ran on. */
  readonly release: number;
  readonly summary: StoredSummary;
  /** The projection's target species' database id; null when not projected. */
  readonly projectTo: number | null;
  readonly expression: {
    readonly columnNames: readonly string[];
    readonly min: number | null;
    readonly max: number | null;
  };
  /** The parser's warnings; null for a species comparison, whose `UserData` has none. */
  readonly warnings: readonly string[] | null;
  /** The submitted identifiers, each once, in the parser's order (a comparison's, the core's). */
  readonly identifiers: readonly string[];
  /** Each submitted identifier's values, in `identifiers`' order: a null is Java's null. */
  readonly values: readonly (readonly (number | null)[])[];
  /** Rows of `identifiers` found nowhere, in order. */
  readonly notFound: readonly number[];
  /** The main resources, in the data file's order: main resource r is counter slot 2 + r. */
  readonly resources: readonly { readonly name: string; readonly aux: boolean }[];
  readonly species: readonly {
    readonly dbId: number;
    readonly taxId: string;
    readonly name: string;
  }[];
  /** The sample's main identifiers: a main resource, and the identifier. */
  readonly samples: readonly (readonly [resource: number, id: string])[];
  /** The resources the found identifiers were found by, by name. */
  readonly keyResources: readonly string[];
  readonly reactions: readonly (readonly [dbId: number, stId: string])[];
  /** What the pathways' interactors name: accessions, and what they interact with. */
  readonly names: readonly string[];
  readonly pathways: readonly StoredPathway[];
  /**
   * An imported result's resource summary (T039), as `AnalysisStoredResult`
   * makes it from the file: each resource its entities and interactors name,
   * as written, with the pathways naming it, in Java's order, after TOTAL and
   * every pathway. Null for an analysis, whose summary is made from its counters.
   */
  readonly resourceSummary: readonly (readonly [name: string, pathways: number])[] | null;
}

/** What the operation knew of its submission, beyond the analysis. */
export interface Submitted {
  readonly identifiers: readonly string[];
  readonly summary: StoredSummary;
  readonly projectTo: number | null;
  readonly columnNames: readonly string[];
  /** Every identifier's values, in `identifiers`' order. */
  readonly values: readonly (readonly number[])[];
  readonly warnings: readonly string[] | null;
}

/** `ExpressionBoundaries`: the least and greatest value submitted, as Java's loop finds them. */
function bounds(values: readonly (readonly number[])[]) {
  let min: number | null = null;
  let max: number | null = null;
  for (const row of values)
    for (const value of row) {
      if (min === null || max === null) {
        [min, max] = [value, value];
        continue;
      }
      if (value < min) min = value;
      else if (value > max) max = value;
    }
  return { min, max };
}

/** Java's `Double.compareTo`: NaN above everything, -0.0 below 0.0. */
export function compareDoubles(a: number, b: number): number {
  if (a < b) return -1;
  if (a > b) return 1;
  if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1;
  if (Number.isNaN(b)) return -1;
  return Object.is(a, b) ? 0 : Object.is(a, -0) ? -1 : 1;
}

/** Column indices of a StoredCounter. */
export const C = {
  slot: 0,
  entitiesTotal: 1,
  entitiesFound: 2,
  interactorsTotal: 3,
  interactorsFound: 4,
  combinedTotal: 5,
  combinedFound: 6,
  reactionsTotal: 7,
  reactionsFound: 8,
  entitiesRatio: 9,
  interactorsRatio: 10,
  reactionsRatio: 11,
  pValue: 12,
  fdr: 13,
} as const;

const AUX_KIND = 2;

/** A table's row for each key, the key added (by `add`) the first time it is asked for. */
export function rowsOf<K>(add: (key: K) => void): (key: K) => number {
  const rows = new Map<K, number>();
  return (key) => {
    let row = rows.get(key);
    if (row === undefined) {
      row = rows.size;
      rows.set(key, row);
      add(key);
    }
    return row;
  };
}
const total = (name: (typeof TOTALS)[number]) => TOTALS.indexOf(name);
const ratio = (name: (typeof RATIOS)[number]) => RATIOS.indexOf(name);

/** The stored form of one analysis over `data`. */
export function storedResult(
  data: AnalysisData,
  analysis: AnalysisResult,
  submitted: Submitted
): StoredResult {
  const s = data.sections;
  const { slots, mainResources } = data;
  const resources = Array.from({ length: mainResources }, (_, r) => ({
    name: data.string(s['resources.name'][r] ?? 0),
    aux: s['resources.kind'][r] === AUX_KIND,
  }));

  // Tables of what the pathways name, each entry once, in first use.
  const species: { dbId: number; taxId: string; name: string }[] = [];
  const keyResources: string[] = [];
  const reactions: [number, string][] = [];
  const names: string[] = [];
  const speciesRow = rowsOf((own: number) =>
    species.push({
      dbId: s['species.dbId'][own] ?? 0,
      taxId: data.string(s['species.taxId'][own] ?? 0),
      name: data.string(s['species.name'][own] ?? 0),
    })
  );
  const keyRow = rowsOf((key: number) =>
    keyResources.push(data.string(s['resources.name'][key] ?? 0))
  );
  const nameRow = rowsOf((name: number) => names.push(data.string(name)));
  const reactionRow = rowsOf((reaction: number) =>
    reactions.push([
      s['reactions.dbId'][reaction] ?? 0,
      data.string(s['reactions.stId'][reaction] ?? 0),
    ])
  );

  const samples = Array.from(analysis.sampleResource, (resource, i): [number, string] => [
    resource,
    data.string(analysis.sampleId[i] ?? 0),
  ]);

  const pathways: StoredPathway[] = [];
  const scores: number[] = [];
  analysis.pathways.forEach((row, index) => {
    const pValue = analysis.pValue[index * slots];
    // setHitPathways: a pathway without a TOTAL p-value is not kept.
    if (pValue === undefined || Number.isNaN(pValue)) return;
    // getUniqueHitPathways(speciesNode): projected, only the target species' pathways (a
    // small molecule, in every species, hits the others' too).
    const own = s['pathways.species'][row] ?? 0;
    if (submitted.projectTo !== null && s['species.dbId'][own] !== submitted.projectTo) return;
    const counters: StoredCounter[] = [];
    for (let slot = 0; slot < slots; slot += 1) {
      const present = s['pathways.present'][row * slots + slot] ?? 0;
      if ((present & PRESENT.counter) === 0) continue;
      const totals = (name: (typeof TOTALS)[number]) =>
        s['pathways.totals'][(row * slots + slot) * TOTALS.length + total(name)] ?? 0;
      const ratioOf = (name: (typeof RATIOS)[number], bit: number) =>
        (present & bit) === 0
          ? null
          : (s['pathways.ratios'][(row * slots + slot) * RATIOS.length + ratio(name)] ?? 0);
      const at = index * slots + slot;
      const p = analysis.pValue[at] ?? Number.NaN;
      const q = analysis.fdr[at] ?? Number.NaN;
      const entitiesFound = analysis.entitiesFound[at] ?? 0;
      counters.push([
        slot,
        totals('entities'),
        entitiesFound,
        totals('interactors'),
        analysis.interactorsFound[at] ?? 0,
        totals('entitiesAndInteractors'),
        analysis.combinedFound[at] ?? 0,
        totals('reactions'),
        analysis.reactionsFound[at] ?? 0,
        ratioOf('entities', PRESENT.entities),
        ratioOf('interactors', PRESENT.interactors),
        ratioOf('reactions', PRESENT.reactions),
        Number.isNaN(p) ? null : p,
        Number.isNaN(q) ? null : q,
      ]);
    }
    const foundFrom = analysis.foundOffsets[index] ?? 0;
    const foundTo = analysis.foundOffsets[index + 1] ?? 0;
    const found: number[] = [];
    for (let i = foundFrom; i < foundTo; i += 3) {
      const key = analysis.found[i + 1] ?? 0;
      found.push(analysis.found[i] ?? 0, keyRow(key), analysis.found[i + 2] ?? 0);
    }
    const reactionFrom = analysis.reactionOffsets[index] ?? 0;
    const reactionTo = analysis.reactionOffsets[index + 1] ?? 0;
    const hit: number[] = [];
    for (let i = reactionFrom; i < reactionTo; i += 2) {
      const reaction = analysis.reactions[i + 1] ?? 0;
      hit.push(analysis.reactions[i] ?? 0, reactionRow(reaction));
    }
    const interactors: number[] = [];
    const quads = analysis.interactors.subarray(
      analysis.interactorOffsets[index] ?? 0,
      analysis.interactorOffsets[index + 1] ?? 0
    );
    for (let i = 0; i < quads.length; i += 4) {
      const accession = s['interactors.accession'][quads[i] ?? 0] ?? 0;
      interactors.push(
        nameRow(accession),
        quads[i + 1] ?? 0,
        nameRow(quads[i + 2] ?? 0),
        quads[i + 3] ?? 0
      );
    }
    const flags = s['pathways.flags'][row] ?? 0;
    // PathwayNodeData.getScore for the TOTAL counter: its fields set by setResultStatistics.
    const entities = counters[0]?.[C.entitiesTotal] ?? 0;
    const reactionTotal = counters[0]?.[C.reactionsTotal] ?? 0;
    scores.push(
      0.75 * ((analysis.reactionsFound[index * slots] ?? 0) / reactionTotal) +
        0.25 * ((analysis.entitiesFound[index * slots] ?? 0) / entities)
    );
    pathways.push({
      dbId: s['pathways.dbId'][row] ?? 0,
      stId: data.string(s['pathways.stId'][row] ?? 0),
      name: data.string(s['pathways.name'][row] ?? 0),
      species: speciesRow(own),
      llp: (flags & PATHWAY_FLAG.llp) !== 0,
      inDisease: (flags & PATHWAY_FLAG.inDisease) !== 0,
      counters,
      found,
      reactions: hit,
      interactors,
      exp: [],
    });
  });

  // PathwayNode.compareTo: the TOTAL p-value, then the score and the entities found, descending.
  // Ties keep the data file's order (Array.prototype.sort is stable).
  const pOf = (i: number) => pathways[i]?.counters[0]?.[C.pValue] ?? Number.NaN;
  const foundOf = (i: number) => pathways[i]?.counters[0]?.[C.entitiesFound] ?? 0;
  const order = pathways
    .map((_, i) => i)
    .sort(
      (a, b) =>
        compareDoubles(pOf(a), pOf(b)) ||
        compareDoubles(scores[b] ?? 0, scores[a] ?? 0) ||
        foundOf(b) - foundOf(a)
    );

  const result: StoredResult = {
    format: FORMAT,
    release: data.header.release,
    summary: submitted.summary,
    projectTo: submitted.projectTo,
    expression: { columnNames: submitted.columnNames, ...bounds(submitted.values) },
    warnings: submitted.warnings,
    identifiers: submitted.identifiers,
    values: submitted.values,
    notFound: Array.from(analysis.notFound),
    resources,
    species,
    samples,
    keyResources,
    reactions,
    names,
    pathways: order.flatMap((i) => pathways[i] ?? []),
    resourceSummary: null,
  };
  if (submitted.columnNames.length === 0) return result;
  return {
    ...result,
    pathways: result.pathways.map((pathway) => ({
      ...pathway,
      exp: pathwayAverages(
        result,
        pathway,
        pathway.counters.map((counter) => counter[C.slot])
      ),
    })),
  };
}

/** The stored form's bytes: JSON, a non-finite double and -0.0 written as their names. */
export function encodeStored(result: StoredResult): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify(result, (_key, value: unknown) =>
      typeof value !== 'number'
        ? value
        : Object.is(value, -0)
          ? '-0'
          : Number.isFinite(value)
            ? value
            : String(value)
    )
  );
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
/** The columns of a counter that hold a Double. */
const DOUBLES = [C.entitiesRatio, C.interactorsRatio, C.reactionsRatio, C.pValue, C.fdr] as const;
/** A double as encodeStored writes it: a number, or a non-finite one's or -0.0's name. */
const double = (value: unknown): number | null | undefined =>
  value === null || typeof value === 'number'
    ? value
    : value === 'NaN' || value === 'Infinity' || value === '-Infinity' || value === '-0'
      ? Number(value)
      : undefined;
/** A row of doubles as encodeStored writes them. */
const isDoubles = (row: unknown) =>
  Array.isArray(row) && row.every((cell: unknown) => double(cell) !== undefined);
const doubles = (row: readonly unknown[]) => row.map((cell) => double(cell) ?? null);
const isCounter = (value: unknown): value is StoredCounter =>
  Array.isArray(value) &&
  value.length === C.fdr + 1 &&
  value.every((cell: unknown, at) =>
    at < C.entitiesRatio ? typeof cell === 'number' : double(cell) !== undefined
  );
const isPathway = (value: unknown): value is StoredPathway =>
  isObject(value) &&
  typeof value['dbId'] === 'number' &&
  typeof value['stId'] === 'string' &&
  Array.isArray(value['counters']) &&
  value['counters'].every(isCounter) &&
  Array.isArray(value['found']) &&
  Array.isArray(value['reactions']) &&
  Array.isArray(value['interactors']) &&
  Array.isArray(value['exp']) &&
  value['exp'].every(isDoubles);
const isStored = (value: unknown): value is StoredResult =>
  isObject(value) &&
  value['format'] === FORMAT &&
  isObject(value['summary']) &&
  isObject(value['expression']) &&
  (value['warnings'] === null || Array.isArray(value['warnings'])) &&
  ['identifiers', 'notFound', 'resources', 'species', 'samples', 'keyResources', 'names'].every(
    (name) => Array.isArray(value[name])
  ) &&
  Array.isArray(value['pathways']) &&
  value['pathways'].every(isPathway) &&
  Array.isArray(value['values']) &&
  value['values'].every(isDoubles) &&
  (value['resourceSummary'] === null || Array.isArray(value['resourceSummary']));

/** What decodeStored throws for bytes that are not a stored form of this format. */
export class NotStored extends Error {}

/** A stored form read back; one of another format, or not one at all, throws NotStored. */
export function decodeStored(bytes: Uint8Array): StoredResult {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new NotStored('not JSON');
  }
  if (!isStored(value)) throw new NotStored('not a stored result of this service');
  // Each counter's averages, or none: a row of every column, or empty (nothing in the slot).
  const columns = value.expression.columnNames.length;
  for (const { exp, counters } of value.pathways)
    if (
      exp.length > 0 &&
      (exp.length !== counters.length ||
        exp.some((row) => row.length > 0 && row.length !== columns))
    )
      throw new NotStored('averages that do not fit the counters and columns');
  // The doubles a counter, a row of values or the expression summary may hold, by name where JSON has none.
  for (const pathway of value.pathways)
    for (const counter of pathway.counters)
      for (const at of DOUBLES) counter[at] = double(counter[at]) ?? null;
  const { expression } = value;
  return {
    ...value,
    pathways: value.pathways.map((pathway) => ({ ...pathway, exp: pathway.exp.map(doubles) })),
    values: value.values.map(doubles),
    expression: {
      ...expression,
      min: double(expression.min) ?? null,
      max: double(expression.max) ?? null,
    },
  };
}
