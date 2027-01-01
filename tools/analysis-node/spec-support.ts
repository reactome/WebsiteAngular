/**
 * What the analysis service's specs share (spec 040): a data file of version
 * 1 built from a small model, laid out as the exporter lays one out (the
 * section table read from its fixture), and read back through the core's
 * reader, for what the exporter's own fixture lacks. Only specs import this
 * (boundaries.spec.ts).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRESENT, RATIOS, TOTALS, readData, type AnalysisData } from './core/data.ts';

/** The exporter's fixture, which `FlatTest` holds to what it writes. */
const FIXTURE = join(
  import.meta.dirname,
  '../../deploy/analysis-export/src/test/resources/fixture.flat'
);

/** A section as the exporter's table names it. */
interface SectionEntry {
  name: string;
  type: 'u8' | 'i32' | 'u32' | 'f64';
}
let table: SectionEntry[] | undefined;

/** The exporter's section table, from its fixture: names, types and order (read once). */
function sectionTable(): SectionEntry[] {
  if (table === undefined) {
    const fixture = readFileSync(FIXTURE);
    const header = fixture.subarray(16, 16 + fixture.readUInt32LE(12)).toString();
    table = (JSON.parse(header) as { sections: SectionEntry[] }).sections;
  }
  return table;
}

/** mulberry32: a small seeded generator, uniform in [0, 1), so a spec's random cases repeat. */
export function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A pathway's place and counters; a slot named in `counters` has its counter, every ratio set. */
interface PathwayModel {
  readonly species?: number;
  readonly ancestors?: readonly number[];
  readonly counters?: Readonly<
    Record<number, readonly [entities: number, interactors: number, reactions: number]>
  >;
  /** A slot's totals (0 where not given). */
  readonly totals?: Readonly<
    Record<
      number,
      readonly [entities: number, interactors: number, combined: number, reactions: number]
    >
  >;
}

/** A data file's content, by rows of its tables. */
export interface Model {
  readonly resources: readonly (readonly [name: string, kind: number])[];
  readonly species: readonly number[];
  /** Each species' taxonomy id and name; `tax <dbId>` and `species <dbId>` unless given. */
  readonly speciesTaxIds?: readonly string[];
  readonly speciesNames?: readonly string[];
  /** The pathways' database ids, and optionally each one's place and counters. */
  readonly pathways: readonly number[];
  readonly pathwayModels?: readonly PathwayModel[];
  /** The reactions' database ids. */
  readonly reactions?: readonly number[];
  readonly entities: readonly {
    readonly species: number;
    readonly resource: number;
    readonly mainId: string;
    readonly projection?: readonly (readonly [species: number, entity: number])[];
    /** The pathways it is in, each with its reactions there (rows of `reactions`). */
    readonly pathways?: readonly (readonly [pathway: number, reactions: readonly number[]])[];
  }[];
  readonly keys: Readonly<Record<string, readonly (readonly [resource: number, entity: number])[]>>;
  readonly interactorKeys: Readonly<
    Record<string, readonly (readonly [resource: number, interactor: number])[]>
  >;
  readonly interactors: readonly {
    readonly accession: string;
    /** Each pathway it is in: what it interacts with there, and its reactions there (none unless given). */
    readonly pathways: readonly {
      pathway: number;
      with: readonly (readonly [number, string])[];
      reactions?: readonly number[];
    }[];
  }[];
}

/** A data file of version 1 holding `model`, for release 99. */
export function dataFile(model: Model): AnalysisData {
  return readData(dataSource(model), 99);
}

/** `model`'s data file as the service's source hands one over (a pool's too): on a SharedArrayBuffer. */
export function dataSource(model: Model): { bytes: Uint8Array; sha256: string } {
  const strings: string[] = [];
  const index = new Map<string, number>();
  const string = (text: string) => {
    if (!index.has(text)) index.set(text, strings.push(text) - 1);
    return index.get(text) ?? 0;
  };
  const columns: Record<string, number[]> = {};
  const list = (name: string, rows: readonly (readonly number[])[]) => {
    const offsets = [0];
    const values: number[] = [];
    for (const r of rows) offsets.push(values.push(...r));
    columns[`${name}.offsets`] = offsets;
    columns[`${name}.values`] = values;
  };
  const keys = (name: string, record: Model['keys']) => {
    const sorted = Object.keys(record).sort((a, b) =>
      Buffer.compare(Buffer.from(a), Buffer.from(b))
    );
    const bytes = sorted.map((key) => [...Buffer.from(key)]);
    columns[`${name}.keys`] = bytes.flat();
    columns[`${name}.keyOffsets`] = [0];
    for (const key of bytes)
      columns[`${name}.keyOffsets`]?.push(
        (columns[`${name}.keyOffsets`]?.at(-1) ?? 0) + key.length
      );
    list(
      `${name}.entities`,
      sorted.map((key) => (record[key] ?? []).flat())
    );
  };
  const slots = 2 + model.resources.filter(([, kind]) => kind !== 0).length;
  const pathway = (p: number): PathwayModel => model.pathwayModels?.[p] ?? {};
  const perSlot = <T>(make: (p: number, slot: number) => T[]) =>
    model.pathways.flatMap((_, p) =>
      Array.from({ length: slots }, (__, slot) => make(p, slot)).flat()
    );
  const counter = (p: number, slot: number) => pathway(p).counters?.[slot];
  Object.assign(columns, {
    'resources.name': model.resources.map(([name]) => string(name)),
    'resources.kind': model.resources.map(([, kind]) => kind),
    'species.dbId': model.species,
    'species.name': model.species.map((id, s) =>
      string(model.speciesNames?.[s] ?? `species ${id}`)
    ),
    'species.taxId': model.species.map((id, s) => string(model.speciesTaxIds?.[s] ?? `tax ${id}`)),
    'pathways.species': model.pathways.map((_, p) => pathway(p).species ?? 0),
    'pathways.dbId': model.pathways,
    'pathways.stId': model.pathways.map((id) => string(`R-HSA-${id}`)),
    'pathways.name': model.pathways.map((id) => string(`pathway ${id}`)),
    'pathways.flags': model.pathways.map(() => 0),
    'pathways.present': perSlot((p, slot) => [
      counter(p, slot) || slot < 2
        ? PRESENT.counter | PRESENT.entities | PRESENT.interactors | PRESENT.reactions
        : 0,
    ]),
    'pathways.totals': perSlot((p, slot) => [
      ...(pathway(p).totals?.[slot] ?? TOTALS.map(() => 0)),
    ]),
    'pathways.ratios': perSlot((p, slot) => [...(counter(p, slot) ?? RATIOS.map(() => 0))]),
    'reactions.dbId': model.reactions ?? [],
    'reactions.stId': (model.reactions ?? []).map((id) => string(`R-HSA-${id}`)),
    'entities.species': model.entities.map((e) => e.species),
    'entities.resource': model.entities.map((e) => e.resource),
    'entities.mainId': model.entities.map((e) => string(e.mainId)),
  });
  list(
    'pathways.ancestors',
    model.pathways.map((_, p) => pathway(p).ancestors ?? [])
  );
  list(
    'entities.projection',
    model.entities.map((e) => (e.projection ?? []).flat())
  );
  list(
    'entities.pathways',
    model.entities.map((e) => (e.pathways ?? []).map(([p]) => p))
  );
  list(
    'entities.reactions',
    model.entities.flatMap((e) => (e.pathways ?? []).map(([, reactions]) => reactions))
  );
  keys('identifiers', model.keys);
  keys('interactors', model.interactorKeys);
  columns['interactors.accession'] = model.interactors.map((i) => string(i.accession));
  const rows = model.interactors.flatMap((i) => i.pathways);
  list(
    'interactors.pathways',
    model.interactors.map((i) => i.pathways.map((p) => p.pathway))
  );
  list(
    'interactors.with',
    rows.map((p) => p.with.flatMap(([resource, id]) => [resource, string(id)]))
  );
  list(
    'interactors.reactions',
    rows.map((p) => p.reactions ?? [])
  );
  const text = strings.map((s) => [...Buffer.from(s)]);
  columns['strings.values'] = text.flat();
  columns['strings.offsets'] = [0];
  for (const s of text)
    columns['strings.offsets'].push((columns['strings.offsets'].at(-1) ?? 0) + s.length);

  const typed = { u8: Uint8Array, i32: Int32Array, u32: Uint32Array, f64: Float64Array };
  const sections: { name: string; type: string; offset: number; length: number }[] = [];
  const parts: Buffer[] = [];
  let offset = 0;
  for (const { name, type } of sectionTable()) {
    const values = columns[name];
    if (!values) throw new Error(`no ${name}`);
    const bytes = Buffer.from(new typed[type](values).buffer);
    const start = Math.ceil(offset / 8) * 8;
    parts.push(Buffer.alloc(start - offset), bytes);
    sections.push({ name, type, offset: start, length: values.length });
    offset = start + bytes.length;
  }
  const body = Buffer.concat(parts);
  const sha256 = createHash('sha256').update(body).digest('hex');
  let header = JSON.stringify({
    release: 99,
    analysisCore: 'test',
    written: 'test',
    sha256,
    sections,
  });
  header += ' '.repeat((8 - ((16 + header.length) % 8)) % 8);
  const prefix = Buffer.alloc(16);
  prefix.write('RANLYS01');
  prefix.writeUInt32LE(1, 8);
  prefix.writeUInt32LE(header.length, 12);
  const file = Buffer.concat([prefix, Buffer.from(header), body]);
  const bytes = new Uint8Array(new SharedArrayBuffer(file.length));
  bytes.set(file);
  return { bytes, sha256 };
}

/** The exporter's fixture, as the service's source hands it over: on a SharedArrayBuffer, its digest taken honestly. */
export function fixtureSource(): { bytes: Uint8Array; sha256: string } {
  const file = readFileSync(FIXTURE);
  const bytes = new Uint8Array(new SharedArrayBuffer(file.length));
  bytes.set(file);
  return {
    bytes,
    sha256: createHash('sha256')
      .update(file.subarray(16 + file.readUInt32LE(12)))
      .digest('hex'),
  };
}
