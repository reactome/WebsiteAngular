/**
 * The flat analysis data file (spec 040 T027, contracts/data-file.md), read
 * from the bytes a source hands over: each section a typed-array view on them,
 * copied nowhere, so the service's workers share one SharedArrayBuffer.
 *
 * It refuses a file, saying which check failed and why, when its magic or
 * format version is unknown, its release is not the one configured, its
 * digest is not the one the source took, or its sections do not fit together
 * (a section missing, unknown, of another type, out of bounds or unaligned; a
 * table's columns of different lengths; a list's offsets not running from 0 to
 * its values' length). Indices inside the sections are not checked here.
 *
 * Browser-safe (FR-029): no Node API. Text is decoded from a copy, never from
 * a view on shared memory, which some browsers' TextDecoder refuses.
 */
import type { DataSource } from './source.ts';

/** The first eight bytes of every data file. */
const MAGIC = 'RANLYS01';
/** The format version this reader knows: every file it accepts is of this version. */
export const FORMAT_VERSION = 1;
/** The magic, the version and the header's length. */
const PREFIX = 16;

/**
 * Every section of version 1, and its element type. A variable-length list is
 * `<name>.offsets` (one more than its rows, into the values) and
 * `<name>.values`; a list of pairs holds two values per pair.
 */
const SECTIONS = {
  'resources.name': 'u32',
  'resources.kind': 'u8',
  'species.dbId': 'f64',
  'species.name': 'u32',
  'species.taxId': 'u32',
  'pathways.species': 'u32',
  'pathways.dbId': 'f64',
  'pathways.stId': 'u32',
  'pathways.name': 'u32',
  'pathways.flags': 'u8',
  'pathways.present': 'u8',
  'pathways.totals': 'u32',
  'pathways.ratios': 'f64',
  'pathways.ancestors.offsets': 'u32',
  'pathways.ancestors.values': 'u32',
  'reactions.dbId': 'f64',
  'reactions.stId': 'u32',
  'entities.species': 'i32',
  'entities.resource': 'u32',
  'entities.mainId': 'u32',
  'entities.projection.offsets': 'u32',
  'entities.projection.values': 'u32',
  'entities.pathways.offsets': 'u32',
  'entities.pathways.values': 'u32',
  'entities.reactions.offsets': 'u32',
  'entities.reactions.values': 'u32',
  'identifiers.keys': 'u8',
  'identifiers.keyOffsets': 'u32',
  'identifiers.entities.offsets': 'u32',
  'identifiers.entities.values': 'u32',
  'interactors.keys': 'u8',
  'interactors.keyOffsets': 'u32',
  'interactors.entities.offsets': 'u32',
  'interactors.entities.values': 'u32',
  'interactors.accession': 'u32',
  'interactors.pathways.offsets': 'u32',
  'interactors.pathways.values': 'u32',
  'interactors.with.offsets': 'u32',
  'interactors.with.values': 'u32',
  'interactors.reactions.offsets': 'u32',
  'interactors.reactions.values': 'u32',
  'strings.offsets': 'u32',
  'strings.values': 'u8',
} as const;

type SectionName = keyof typeof SECTIONS;
/** The variable-length lists: each `<name>.offsets` and `<name>.values`. */
type ListName = SectionName extends infer N ? (N extends `${infer L}.offsets` ? L : never) : never;
type ElementType = (typeof SECTIONS)[SectionName];
type ViewOf<T extends ElementType> = T extends 'u8'
  ? Uint8Array
  : T extends 'i32'
    ? Int32Array
    : T extends 'u32'
      ? Uint32Array
      : Float64Array;

/** Every section, as a view of its type. */
type Sections = { readonly [N in SectionName]: ViewOf<(typeof SECTIONS)[N]> };

const SIZE: Record<ElementType, number> = { u8: 1, i32: 4, u32: 4, f64: 8 };

/** `pathways.flags`. */
export const PATHWAY_FLAG = { inDisease: 1, llp: 2, multiRoute: 4 } as const;
/** `pathways.present`, per counter slot: the counter exists, and each ratio is not null. */
export const PRESENT = { counter: 1, entities: 2, interactors: 4, reactions: 8 } as const;
/** `resources.kind`. */
const RESOURCE_KIND = { other: 0, main: 1, aux: 2 } as const;
/**
 * Each pathway's counter slots are TOTAL, the importable-only TOTAL, then each
 * main resource in `resources` order; each slot has these totals and ratios.
 */
export const TOTALS = ['entities', 'interactors', 'entitiesAndInteractors', 'reactions'] as const;
export const RATIOS = ['entities', 'interactors', 'reactions'] as const;

/** Why a file was refused. */
export type Refusal = 'magic' | 'version' | 'release' | 'checksum' | 'layout';

/** A file the reader refuses, and which check refused it. */
export class DataFileError extends Error {
  readonly refusal: Refusal;
  constructor(refusal: Refusal, message: string) {
    super(`the analysis data file is refused (${refusal}): ${message}`);
    this.name = 'DataFileError';
    this.refusal = refusal;
  }
}

/** The header's JSON, as written. */
export interface Header {
  readonly release: number;
  readonly analysisCore: string;
  readonly written: string;
  readonly sha256: string;
  readonly sections: readonly {
    readonly name: string;
    readonly type: string;
    readonly offset: number;
    readonly length: number;
  }[];
}

/** A data file that passed every check. */
export interface AnalysisData {
  readonly header: Header;
  readonly sections: Sections;
  /** The main resources (kind main or aux), which come first in `resources`. */
  readonly mainResources: number;
  /** Counter slots per pathway: TOTAL, importable-only TOTAL, each main resource. */
  readonly slots: number;
  /** The string table's entry. */
  string(index: number): string;
}

const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

const u32At = (bytes: Uint8Array, at: number) =>
  new DataView(bytes.buffer, bytes.byteOffset + at, 4).getUint32(0, true);

/**
 * Where the sections start, from the file's first sixteen bytes: every byte
 * from here on is what the digest covers. Refused if they are not a data
 * file's.
 */
export function bodyStart(prefix: Uint8Array): number {
  if (prefix.length < PREFIX || ascii(prefix, 0, 8) !== MAGIC)
    throw new DataFileError('magic', `it does not start with ${MAGIC}`);
  return PREFIX + u32At(prefix, 12);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isHeader = (value: unknown): value is Header =>
  isRecord(value) &&
  isCount(value['release']) &&
  typeof value['analysisCore'] === 'string' &&
  typeof value['written'] === 'string' &&
  typeof value['sha256'] === 'string' &&
  Array.isArray(value['sections']) &&
  value['sections'].every(
    (s: unknown) =>
      isRecord(s) &&
      typeof s['name'] === 'string' &&
      typeof s['type'] === 'string' &&
      isCount(s['offset']) &&
      isCount(s['length'])
  );

/** The header's JSON, its shape checked. */
function header(text: string): Header {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new DataFileError('layout', 'its header is not JSON');
  }
  if (!isHeader(parsed)) throw new DataFileError('layout', 'its header is not a data file header');
  return parsed;
}

/**
 * Each section as a view on the file's bytes. The digest covers the sections,
 * not the header, so the header's table is held to the one layout the
 * exporter writes: every section of version 1, once, in this file's order,
 * each starting where the one before ends (on the next 8-byte boundary), the
 * first at 0 and the last ending at the file's end. A table that names
 * sections in another place, or of another length, is refused.
 */
function views(bytes: Uint8Array, start: number, entries: Header['sections']): Sections {
  const names = Object.keys(SECTIONS);
  if (entries.map((e) => e.name).join(',') !== names.join(','))
    throw new DataFileError('layout', 'its sections are not version 1’s, each once, in order');
  const found = new Map<string, Uint8Array | Int32Array | Uint32Array | Float64Array>();
  let next = 0;
  for (const { name, type, offset, length } of entries) {
    const expected = (SECTIONS as Record<string, ElementType | undefined>)[name] ?? 'u8';
    if (type !== expected)
      throw new DataFileError('layout', `${name} is ${type}, where version 1 has ${expected}`);
    if (offset !== next)
      throw new DataFileError('layout', `${name} starts at ${offset}, not at ${next}`);
    const at = bytes.byteOffset + start + offset;
    if (at % 8 !== 0) throw new DataFileError('layout', `${name} is not on an 8-byte boundary`);
    const end = offset + length * SIZE[expected];
    if (start + end > bytes.length)
      throw new DataFileError('layout', `${name} runs past the end of the file`);
    next = Math.ceil(end / 8) * 8;
    if (name === names.at(-1) && start + end !== bytes.length)
      throw new DataFileError('layout', `${name} ends before the end of the file`);
    const view =
      expected === 'u8'
        ? new Uint8Array(bytes.buffer, at, length)
        : expected === 'i32'
          ? new Int32Array(bytes.buffer, at, length)
          : expected === 'u32'
            ? new Uint32Array(bytes.buffer, at, length)
            : new Float64Array(bytes.buffer, at, length);
    found.set(name, view);
  }
  return Object.fromEntries(found) as unknown as Sections;
}

/**
 * A list's offsets: one more than its rows (when the rows are known), running
 * in order from 0 to the end of its values, each at a pair's start for a list
 * of pairs.
 */
function offsetsFit(name: string, offsets: Uint32Array, end: number, rows?: number, pairs = false) {
  if (offsets.length === 0) throw new DataFileError('layout', `${name}: no offsets at all`);
  if (rows !== undefined && offsets.length !== rows + 1)
    throw new DataFileError('layout', `${name}: ${offsets.length} offsets for ${rows} rows`);
  let before = 0;
  for (let i = 0; i < offsets.length; i += 1) {
    const at = offsets[i] ?? 0;
    if ((i === 0 && at !== 0) || at < before || (pairs && at % 2 !== 0))
      throw new DataFileError('layout', `${name}: its offsets do not run in order from 0`);
    before = at;
  }
  if (before !== end)
    throw new DataFileError('layout', `${name}: its offsets end at ${before}, not ${end}`);
}

/** The tables' columns of equal length, and each list's offsets running over its values. */
function fit(s: Sections): { mainResources: number; slots: number } {
  const same = (what: string, expected: number, ...columns: SectionName[]) => {
    for (const column of columns)
      if (s[column].length !== expected)
        throw new DataFileError(
          'layout',
          `${column} has ${s[column].length} rows, where ${what} has ${expected}`
        );
  };
  const list = (name: ListName, rows: number, pairs = false) =>
    offsetsFit(name, s[`${name}.offsets`], s[`${name}.values`].length, rows, pairs);

  const resources = s['resources.name'].length;
  same('resources', resources, 'resources.kind');
  if (s['resources.kind'].some((kind) => kind > RESOURCE_KIND.aux))
    throw new DataFileError('layout', 'a resource of a kind version 1 has not got');
  let mainResources = 0;
  while (mainResources < resources && s['resources.kind'][mainResources] !== RESOURCE_KIND.other)
    mainResources += 1;
  for (let i = mainResources; i < resources; i += 1)
    if (s['resources.kind'][i] !== RESOURCE_KIND.other)
      throw new DataFileError('layout', 'a main resource after the other resources');
  const slots = 2 + mainResources;

  same('species', s['species.dbId'].length, 'species.name', 'species.taxId');
  const pathways = s['pathways.dbId'].length;
  same(
    'pathways',
    pathways,
    'pathways.species',
    'pathways.stId',
    'pathways.name',
    'pathways.flags'
  );
  same('the pathways’ counter slots', pathways * slots, 'pathways.present');
  same('the pathways’ totals', pathways * slots * TOTALS.length, 'pathways.totals');
  same('the pathways’ ratios', pathways * slots * RATIOS.length, 'pathways.ratios');
  list('pathways.ancestors', pathways);
  same('reactions', s['reactions.dbId'].length, 'reactions.stId');
  const entities = s['entities.species'].length;
  same('entities', entities, 'entities.resource', 'entities.mainId');
  list('entities.projection', entities, true);
  list('entities.pathways', entities);
  list('entities.reactions', s['entities.pathways.values'].length);
  for (const prefix of ['identifiers', 'interactors'] as const) {
    const keyOffsets = s[`${prefix}.keyOffsets`];
    offsetsFit(`${prefix}.keys`, keyOffsets, s[`${prefix}.keys`].length);
    list(`${prefix}.entities`, keyOffsets.length - 1, true);
  }
  const interactors = s['interactors.accession'].length;
  list('interactors.pathways', interactors);
  list('interactors.with', s['interactors.pathways.values'].length, true);
  list('interactors.reactions', s['interactors.pathways.values'].length);
  offsetsFit('strings', s['strings.offsets'], s['strings.values'].length);
  return { mainResources, slots };
}

/**
 * The data file a source handed over, for the release the service is
 * configured with. Refused, with a DataFileError saying which check failed,
 * unless every check passes.
 */
export function readData(source: DataSource, release: number): AnalysisData {
  const { bytes } = source;
  const start = bodyStart(bytes);
  const version = u32At(bytes, 8);
  if (version !== FORMAT_VERSION)
    throw new DataFileError(
      'version',
      `format version ${version}, where this reader knows ${FORMAT_VERSION}`
    );
  if (start > bytes.length) throw new DataFileError('layout', 'its header runs past its end');
  let text: string;
  try {
    // A copy, which TextDecoder takes in every browser.
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.slice(PREFIX, start));
  } catch {
    throw new DataFileError('layout', 'its header is not UTF-8');
  }
  const parsed = header(text);
  if (parsed.release !== release)
    throw new DataFileError(
      'release',
      `it is release ${parsed.release}'s, where the service is configured for release ${release}`
    );
  if (!/^[0-9a-f]{64}$/.test(source.sha256) || parsed.sha256 !== source.sha256)
    throw new DataFileError(
      'checksum',
      `its sections' SHA-256 is ${source.sha256}, where its header says ${parsed.sha256}`
    );
  const sections = views(bytes, start, parsed.sections);
  const { mainResources, slots } = fit(sections);
  const offsets = sections['strings.offsets'];
  const values = sections['strings.values'];
  const decoder = new TextDecoder('utf-8');
  return {
    header: parsed,
    sections,
    mainResources,
    slots,
    string(index) {
      const from = offsets[index];
      const to = offsets[index + 1];
      if (from === undefined || to === undefined)
        throw new RangeError(`no string ${index} in the data file`);
      return decoder.decode(values.slice(from, to));
    },
  };
}
