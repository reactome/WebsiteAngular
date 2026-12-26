// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DataFileError,
  PATHWAY_FLAG,
  PRESENT,
  RATIOS,
  TOTALS,
  readData,
  type AnalysisData,
  type Header,
  type Refusal,
} from './data.ts';
import type { DataSource } from './source.ts';

/**
 * The flat data file's reader (spec 040 T027), on the fixture the exporter
 * writes from the release FlatTest makes (deploy/analysis-export): human and
 * mouse, R-HSA-3 on two routes, an orthologue, a ChEBI entity with no species,
 * an entity in a pathway no hierarchy holds, and an interactor.
 */
// A Uint8Array, whose slice() copies, not the Buffer readFileSync gives, whose slice() is a view.
const FIXTURE = new Uint8Array(
  readFileSync(join(__dirname, '../../../deploy/analysis-export/src/test/resources/fixture.flat'))
);

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const headerLength = (file: Uint8Array) =>
  new DataView(file.buffer, file.byteOffset).getUint32(12, true);

/** A source as the service's is: the bytes on a SharedArrayBuffer, the body's digest taken honestly. */
function source(file: Uint8Array): DataSource {
  const bytes = new Uint8Array(new SharedArrayBuffer(file.length));
  bytes.set(file);
  return { bytes, sha256: sha256(file.subarray(16 + headerLength(file))) };
}

/** The fixture's header and body, to build a file of another shape from. */
function parts(file: Uint8Array): { header: Header; body: Uint8Array } {
  const length = headerLength(file);
  const header = JSON.parse(new TextDecoder().decode(file.subarray(16, 16 + length))) as Header;
  return { header, body: file.slice(16 + length) };
}

/** A file from a header and a body, the header's digest the body's (as the exporter writes it). */
function build(header: Header, body: Uint8Array, version = 1): Uint8Array {
  // ASCII, so a character is a byte: spaces after it to the 8-byte boundary.
  const json = JSON.stringify({ ...header, sha256: sha256(body) });
  const text = new TextEncoder().encode(json + ' '.repeat((8 - ((16 + json.length) % 8)) % 8));
  const file = new Uint8Array(16 + text.length + body.length);
  file.set(new TextEncoder().encode('RANLYS01'));
  const view = new DataView(file.buffer);
  view.setUint32(8, version, true);
  view.setUint32(12, text.length, true);
  file.set(text, 16);
  file.set(body, 16 + text.length);
  return file;
}

function refusal(file: Uint8Array, release = 99, digest?: string): Refusal | 'read' {
  try {
    readData(digest === undefined ? source(file) : { ...source(file), sha256: digest }, release);
    return 'read';
  } catch (e) {
    if (e instanceof DataFileError) return e.refusal;
    throw e;
  }
}

const strings = (data: AnalysisData, column: Uint32Array) =>
  Array.from(column, (i) => data.string(i));

/** A list's rows, each as its values. */
function rows(offsets: Uint32Array, values: Uint32Array): number[][] {
  return Array.from({ length: offsets.length - 1 }, (_, i) => [
    ...values.subarray(offsets[i], offsets[i + 1]),
  ]);
}
const pairs = (row: number[]) =>
  Array.from({ length: row.length / 2 }, (_, i) => [row[2 * i], row[2 * i + 1]]);

describe('the flat data file', () => {
  const data = readData(source(FIXTURE), 99);
  const s = data.sections;

  it('reads its header, as written, every section a view on the shared bytes', () => {
    expect(data.header).toMatchObject({ release: 99, analysisCore: 'fixture' });
    expect(data.header.written).toBe('2026-12-26T00:00:00Z');
    for (const view of Object.values(s)) expect(view.buffer).toBeInstanceOf(SharedArrayBuffer);
    expect(data.mainResources).toBe(10);
    expect(data.slots).toBe(12);
  });

  it('reads the resources, species and reactions tables', () => {
    expect(strings(data, s['resources.name'])).toEqual([
      'UNIPROT',
      'ENSEMBL',
      'MIRBASE',
      'CHEBI',
      'IUPHAR',
      'NCBI_NUCLEOTIDE',
      'NCBI_PROTEIN',
      'EMBL',
      'COMPOUND',
      'PUBCHEM_COMPOUND',
      'HGNC',
    ]);
    expect([...s['resources.kind']]).toEqual([1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 0]);
    expect([...s['species.dbId']]).toEqual([48887, 48892]);
    expect(strings(data, s['species.name'])).toEqual(['Homo sapiens', 'Mus musculus']);
    expect(strings(data, s['species.taxId'])).toEqual(['9606', '10090']);
    // Each entity's reactions are 100 + its pathway's id in FlatTest's release.
    expect([...s['reactions.dbId']]).toEqual([101, 102, 103, 110, 1099]);
    expect(strings(data, s['reactions.stId'])).toEqual([
      'R-HSA-101',
      'R-HSA-102',
      'R-HSA-103',
      'R-HSA-110',
      'R-HSA-1099',
    ]);
  });

  it('reads one row per pathway, R-HSA-3 one row for its two routes', () => {
    expect([...s['pathways.dbId']]).toEqual([1, 2, 3, 10]);
    expect(strings(data, s['pathways.stId'])).toEqual([
      'R-HSA-1',
      'R-HSA-2',
      'R-HSA-3',
      'R-MMU-10',
    ]);
    expect(data.string(s['pathways.name'][2] ?? -1)).toBe('Pathway R-HSA-3');
    expect([...s['pathways.species']]).toEqual([0, 0, 0, 1]);
    expect([...s['pathways.flags']]).toEqual([
      0,
      PATHWAY_FLAG.inDisease,
      PATHWAY_FLAG.llp | PATHWAY_FLAG.multiRoute,
      PATHWAY_FLAG.llp,
    ]);
    // R-HSA-3's ancestors over both routes: R-HSA-1 and R-HSA-2.
    expect(rows(s['pathways.ancestors.offsets'], s['pathways.ancestors.values'])).toEqual([
      [],
      [],
      [0, 1],
      [],
    ]);
  });

  it('reads the counters analysis-core loaded, by slot', () => {
    const slot = (pathway: number, n: number) => pathway * data.slots + n;
    const total = (pathway: number, n: number, what: (typeof TOTALS)[number]) =>
      s['pathways.totals'][slot(pathway, n) * TOTALS.length + TOTALS.indexOf(what)];
    const ratio = (pathway: number, n: number, what: (typeof RATIOS)[number]) =>
      s['pathways.ratios'][slot(pathway, n) * RATIOS.length + RATIOS.indexOf(what)];
    // R-HSA-3 holds P00001 and, as an interactor of it, Q99999. Human holds four
    // entities (P00001, P00002, P00004, 15377), five with Q99999, and three
    // reactions (101, 102, 103).
    expect(total(2, 0, 'entities')).toBe(1);
    expect(total(2, 0, 'entitiesAndInteractors')).toBe(2);
    expect(total(2, 0, 'reactions')).toBe(1);
    expect(ratio(2, 0, 'entities')).toBe(1 / 4);
    expect(ratio(2, 0, 'interactors')).toBe(2 / 5);
    expect(ratio(2, 0, 'reactions')).toBe(1 / 3);
    // UNIPROT, its first main resource: three human UniProt entities.
    expect(ratio(2, 2, 'entities')).toBe(1 / 3);
    const all = PRESENT.counter | PRESENT.entities | PRESENT.interactors | PRESENT.reactions;
    expect(s['pathways.present'][slot(2, 0)]).toBe(all);
    expect(s['pathways.present'][slot(2, 2)]).toBe(all);
    // No ChEBI counter in R-HSA-3: absent, every ratio null.
    expect(s['pathways.present'][slot(2, 5)]).toBe(0);
  });

  it('reads the entities: species, main identifier, projection and pathways', () => {
    expect(strings(data, s['entities.mainId'])).toEqual([
      '15377',
      'P00001',
      'P00002',
      'P00004',
      'Q00005',
    ]);
    expect([...s['entities.species']]).toEqual([-1, 0, 0, 0, 1]);
    expect([...s['entities.resource']]).toEqual([3, 0, 0, 0, 0]);
    // Q00005 (mouse) is inferred from P00001 (human), and P00001 to it.
    expect(
      rows(s['entities.projection.offsets'], s['entities.projection.values']).map(pairs)
    ).toEqual([[], [[1, 4]], [], [], [[0, 1]]]);
    // P00004's pathway 999, which no hierarchy holds, is not written.
    expect(rows(s['entities.pathways.offsets'], s['entities.pathways.values'])).toEqual([
      [0, 3],
      [2],
      [0],
      [1],
      [3],
    ]);
    expect(rows(s['entities.reactions.offsets'], s['entities.reactions.values'])).toEqual([
      [0],
      [3],
      [2],
      [0],
      [1],
      [3],
    ]);
  });

  it('reads the identifier keys, sorted, each with its (resource, entity) pairs', () => {
    const keys = rows(s['identifiers.keyOffsets'], new Uint32Array(s['identifiers.keys'])).map(
      (row) => String.fromCharCode(...row)
    );
    expect(keys).toEqual(['15377', 'GENE1', 'P00001', 'P00002', 'P00004', 'Q00005']);
    expect(
      rows(s['identifiers.entities.offsets'], s['identifiers.entities.values']).map(pairs)
    ).toEqual([[[3, 0]], [[10, 1]], [[0, 1]], [[0, 2]], [[0, 3]], [[0, 4]]]);
  });

  it('reads the interactors: keys, accession, and per pathway what each interacts with', () => {
    expect(String.fromCharCode(...s['interactors.keys'])).toBe('Q99999');
    expect(
      rows(s['interactors.entities.offsets'], s['interactors.entities.values']).map(pairs)
    ).toEqual([[[0, 0]]]);
    expect(strings(data, s['interactors.accession'])).toEqual(['Q99999']);
    expect(rows(s['interactors.pathways.offsets'], s['interactors.pathways.values'])).toEqual([
      [2],
    ]);
    const [[resource, id] = []] = pairs(
      rows(s['interactors.with.offsets'], s['interactors.with.values'])[0] ?? []
    );
    expect([resource, data.string(id ?? -1)]).toEqual([0, 'P00001']);
    expect(rows(s['interactors.reactions.offsets'], s['interactors.reactions.values'])).toEqual([
      [2],
    ]);
  });
});

describe('the reader refuses', () => {
  // Seen failing (T027): each of the checks below removed from data.ts in
  // turn, and the file it refuses then loaded.
  it('a file whose digest is not its header’s: one byte of a section changed', () => {
    const file = FIXTURE.slice();
    file[file.length - 1] = (file.at(-1) ?? 0) ^ 1;
    expect(refusal(file)).toBe('checksum');
    expect(refusal(FIXTURE, 99, 'not a digest')).toBe('checksum');
  });

  it('another release’s file', () => {
    expect(refusal(FIXTURE, 100)).toBe('release');
    expect(() => readData(source(FIXTURE), 100)).toThrow(
      "the analysis data file is refused (release): it is release 99's, where the service is configured for release 100"
    );
  });

  it('a format version it does not know, and a file that is not one', () => {
    const { header, body } = parts(FIXTURE);
    expect(refusal(build(header, body, 2))).toBe('version');
    expect(refusal(build(header, body, 1))).toBe('read');
    const file = FIXTURE.slice();
    file[0] = 0x58;
    expect(refusal(file)).toBe('magic');
    expect(refusal(FIXTURE.subarray(0, 10))).toBe('magic');
  });

  it('sections that do not fit together', () => {
    const { header, body } = parts(FIXTURE);
    const change = (name: string, to: Partial<Header['sections'][number]>) => ({
      ...header,
      sections: header.sections.map((s) => (s.name === name ? { ...s, ...to } : s)),
    });
    const last = header.sections.at(-1);
    expect(last?.name).toBe('strings.values');
    expect(refusal(build(change('strings.values', { length: 1 << 20 }), body))).toBe('layout');
    expect(refusal(build(change('species.dbId', { offset: 68 }), body))).toBe('layout');
    expect(refusal(build(change('species.dbId', { type: 'u32' }), body))).toBe('layout');
    expect(refusal(build(change('species.dbId', { name: 'species.other' }), body))).toBe('layout');
    expect(
      refusal(
        build(
          { ...header, sections: header.sections.filter((s) => s.name !== 'reactions.stId') },
          body
        )
      )
    ).toBe('layout');
    // One entity's projection offset changed: its offsets no longer run in order.
    const at = header.sections.find((s) => s.name === 'entities.projection.offsets');
    const broken = body.slice();
    new DataView(broken.buffer, broken.byteOffset).setUint32((at?.offset ?? 0) + 4, 9, true);
    expect(refusal(build(header, broken))).toBe('layout');
    // A table's columns of different lengths.
    expect(refusal(build(change('pathways.flags', { length: 3 }), body))).toBe('layout');
    // Not JSON at all.
    const garbled = FIXTURE.slice();
    garbled[16] = 0x20;
    garbled[17] = 0x7b;
    expect(refusal(garbled)).toBe('layout');
  });
});
