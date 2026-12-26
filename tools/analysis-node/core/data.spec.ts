// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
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

/**
 * A file from a header and a body, the header's digest the body's (as the
 * exporter writes it) unless given, and spaces after the header to the 8-byte
 * boundary, or `misalign` bytes past it.
 */
function build(
  header: Header,
  body: Uint8Array,
  { version = 1, sha = sha256(body), misalign = 0 } = {}
): Uint8Array {
  // ASCII, so a character is a byte.
  const json = JSON.stringify({ ...header, sha256: sha });
  const pad = ((8 - ((16 + json.length) % 8)) % 8) + misalign;
  const text = new TextEncoder().encode(json + ' '.repeat(pad));
  const file = new Uint8Array(16 + text.length + body.length);
  file.set(new TextEncoder().encode('RANLYS01'));
  const view = new DataView(file.buffer);
  view.setUint32(8, version, true);
  view.setUint32(12, text.length, true);
  file.set(text, 16);
  file.set(body, 16 + text.length);
  return file;
}

type Column = Uint8Array | Int32Array | Uint32Array | Float64Array;
const COLUMN = { u8: Uint8Array, i32: Int32Array, u32: Uint32Array, f64: Float64Array } as const;
const isType = (type: string): type is keyof typeof COLUMN => type in COLUMN;

/** The fixture's sections, each a copy, by name. */
function columns(): Record<string, Column> {
  const { header, body } = parts(FIXTURE);
  return Object.fromEntries(
    header.sections.map(({ name, type, offset, length }) => {
      if (!isType(type)) throw new Error(type);
      const column = new COLUMN[type](length);
      new Uint8Array(column.buffer).set(body.subarray(offset, offset + column.byteLength));
      return [name, column];
    })
  );
}

/**
 * A file made as the exporter makes one, from the fixture's sections changed
 * by `edit`: each section in the header's order, on the next 8-byte boundary.
 */
function craft(edit: (c: Record<string, Column>) => void, tail = 0): Uint8Array {
  const { header } = parts(FIXTURE);
  const c = columns();
  edit(c);
  const sections: Header['sections'][number][] = [];
  let at = 0;
  for (const { name, type } of header.sections) {
    const column = c[name] ?? new Uint8Array(0);
    sections.push({ name, type, offset: at, length: column.length });
    at = Math.ceil((at + column.byteLength) / 8) * 8;
  }
  const last = sections.at(-1);
  const end = last ? last.offset + (c[last.name]?.byteLength ?? 0) : 0;
  const body = new Uint8Array(end + tail);
  for (const { name, offset } of sections) {
    const column = c[name];
    if (column)
      body.set(new Uint8Array(column.buffer, column.byteOffset, column.byteLength), offset);
  }
  return build({ ...header, sections }, body);
}

/** A column of the same type as another, with these values. */
function remake(like: Column | undefined, values: number[]): Column {
  if (like instanceof Uint8Array) return Uint8Array.from(values);
  if (like instanceof Int32Array) return Int32Array.from(values);
  if (like instanceof Uint32Array) return Uint32Array.from(values);
  if (like instanceof Float64Array) return Float64Array.from(values);
  throw new Error('no such column');
}

/** A column with one more value at its end. */
const plus = (column: Column | undefined, value: number) =>
  remake(column, [...(column ?? []), value]);

/** What the reader says of a file: "refusal: message", or "read". Any other error fails the spec. */
function why(file: Uint8Array, release = 99, digest?: string): string {
  try {
    readData(digest === undefined ? source(file) : { ...source(file), sha256: digest }, release);
    return 'read';
  } catch (e) {
    if (e instanceof DataFileError) return `${e.refusal}: ${e.message.replace(/^.*?\): /, '')}`;
    throw e;
  }
}
const refusal = (file: Uint8Array, release = 99, digest?: string): Refusal | 'read' =>
  why(file, release, digest).split(':')[0] as Refusal | 'read';

// TextDecoder as some browsers have it: refusing a view on shared memory,
// which Node's accepts. The reader must decode from a copy (research R6).
// Stubbed as the module loads, before any describe reads the fixture.
class BrowserDecoder extends TextDecoder {
  override decode(input?: AllowSharedBufferSource, options?: TextDecodeOptions): string {
    const buffer = ArrayBuffer.isView(input) ? input.buffer : input;
    if (buffer instanceof SharedArrayBuffer) throw new TypeError('a view on a SharedArrayBuffer');
    return super.decode(input, options);
  }
}
vi.stubGlobal('TextDecoder', BrowserDecoder);
afterAll(() => vi.unstubAllGlobals());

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
  // Seen failing (T027 and its review): each check below removed from data.ts
  // in turn, from a kept copy, and its case then read the file or failed
  // otherwise. Each case names the one check that refuses it.
  it('a file whose digest is not its header’s', () => {
    const file = FIXTURE.slice();
    file[file.length - 1] = (file.at(-1) ?? 0) ^ 1;
    expect(refusal(file)).toBe('checksum');
    expect(refusal(FIXTURE, 99, 'not a digest')).toBe('checksum');
    // A header and a source agreeing on what is not a SHA-256.
    const { header, body } = parts(FIXTURE);
    expect(refusal(build(header, body, { sha: 'zz' }), 99, 'zz')).toBe('checksum');
  });

  it('another release’s file', () => {
    expect(why(FIXTURE, 100)).toBe(
      "release: it is release 99's, where the service is configured for release 100"
    );
  });

  it('a format version it does not know, and a file that is not one', () => {
    const { header, body } = parts(FIXTURE);
    expect(refusal(build(header, body, { version: 2 }))).toBe('version');
    expect(refusal(build(header, body))).toBe('read');
    expect(refusal(craft(() => {}))).toBe('read');
    const file = FIXTURE.slice();
    file[0] = 0x58;
    expect(refusal(file)).toBe('magic');
    expect(refusal(FIXTURE.subarray(0, 10))).toBe('magic');
  });

  describe('a header that is not one', () => {
    it('not UTF-8', () => {
      const file = FIXTURE.slice();
      file[20] = 0xff;
      expect(why(file)).toBe('layout: its header is not UTF-8');
    });
    it('not JSON', () => {
      const file = FIXTURE.slice();
      file[16] = 0x20;
      file[17] = 0x7b;
      expect(why(file)).toBe('layout: its header is not JSON');
    });
    it('a release or an offset that is not a count', () => {
      const { header, body } = parts(FIXTURE);
      const notHeader = 'layout: its header is not a data file header';
      expect(why(build({ ...header, release: 99.5 }, body))).toBe(notHeader);
      const [first, ...rest] = header.sections;
      if (!first) throw new Error('no sections');
      expect(why(build({ ...header, sections: [{ ...first, offset: 0.5 }, ...rest] }, body))).toBe(
        notHeader
      );
    });
    it('longer than the file', () => {
      const file = FIXTURE.slice();
      new DataView(file.buffer).setUint32(12, file.length, true);
      expect(why(file)).toBe('layout: its header runs past its end');
    });
  });

  describe('a section table other than the exporter’s', () => {
    const { header, body } = parts(FIXTURE);
    const moved = (edits: Record<string, Partial<Header['sections'][number]>>) =>
      build(
        {
          ...header,
          sections: header.sections.map((s) => (edits[s.name] ? { ...s, ...edits[s.name] } : s)),
        },
        body
      );
    const offset = (name: string) => header.sections.find((s) => s.name === name)?.offset ?? -1;

    it('two sections’ offsets swapped, or one moved (the digest covers neither)', () => {
      expect(
        why(
          moved({
            'species.name': { offset: offset('species.taxId') },
            'species.taxId': { offset: offset('species.name') },
          })
        )
      ).toMatch(/^layout: species\.name starts at \d+, not at \d+$/);
      expect(why(moved({ 'pathways.totals': { offset: offset('pathways.totals') + 8 } }))).toMatch(
        /^layout: pathways\.totals starts at/
      );
    });

    it('a section twice, missing, unknown, or out of order', () => {
      const notOurs = 'layout: its sections are not version 1’s, each once, in order';
      const [a, b, ...rest] = header.sections;
      if (!a || !b) throw new Error('no sections');
      const table = (sections: Header['sections']) => build({ ...header, sections }, body);
      expect(why(table([a, a, b, ...rest]))).toBe(notOurs);
      expect(why(table([a, ...rest]))).toBe(notOurs);
      expect(why(table([a, { ...b, name: 'resources.other' }, ...rest]))).toBe(notOurs);
      expect(why(table([b, a, ...rest]))).toBe(notOurs);
    });

    it('a section of another type', () => {
      expect(why(moved({ 'species.dbId': { type: 'u32' } }))).toBe(
        'layout: species.dbId is u32, where version 1 has f64'
      );
    });

    it('a section running past the file’s end', () => {
      expect(why(moved({ 'species.name': { length: 1 << 20 } }))).toBe(
        'layout: species.name runs past the end of the file'
      );
    });

    it('bytes after the last section', () => {
      expect(why(craft(() => {}, 8))).toBe(
        'layout: strings.values ends before the end of the file'
      );
    });

    it('sections off an 8-byte boundary, caught by the check, not by a typed array', () => {
      expect(why(build(header, body, { misalign: 4 }))).toBe(
        'layout: resources.name is not on an 8-byte boundary'
      );
    });
  });

  describe('sections that do not fit together', () => {
    it('a table’s columns of different lengths', () => {
      const shorter = (name: string) =>
        craft((c) => {
          c[name] = c[name]?.slice(0, -1) ?? new Uint8Array(0);
        });
      expect(why(shorter('species.name'))).toBe(
        'layout: species.name has 1 rows, where species has 2'
      );
      expect(why(shorter('pathways.flags'))).toMatch(/^layout: pathways\.flags has 3 rows/);
      expect(why(shorter('pathways.present'))).toMatch(/^layout: pathways\.present has 47 rows/);
      expect(why(shorter('pathways.ratios'))).toMatch(/^layout: pathways\.ratios has 143 rows/);
    });

    it('a resource of an unknown kind, or a main resource after the others', () => {
      expect(
        why(
          craft((c) => {
            c['resources.kind'] = Uint8Array.from([1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 9]);
          })
        )
      ).toBe('layout: a resource of a kind version 1 has not got');
      // PUBCHEM_COMPOUND marked other and HGNC auxiliary: nine main resources
      // by the first count, eleven counter slots, the pathways' made to fit.
      const file = craft((c) => {
        c['resources.kind'] = Uint8Array.from([1, 1, 1, 1, 1, 1, 2, 2, 2, 0, 2]);
        const drop = (column: Column | undefined, per: number) =>
          remake(
            column,
            Array.from(column ?? []).filter((_, i) => i % (12 * per) < 11 * per)
          );
        c['pathways.present'] = drop(c['pathways.present'], 1);
        c['pathways.totals'] = drop(c['pathways.totals'], TOTALS.length);
        c['pathways.ratios'] = drop(c['pathways.ratios'], RATIOS.length);
      });
      expect(why(file)).toBe('layout: a main resource after the other resources');
    });

    it('a list with offsets for more rows than it has', () => {
      const one = (name: string) =>
        craft((c) => {
          const offsets = c[`${name}.offsets`];
          c[`${name}.offsets`] = plus(offsets, offsets?.at(-1) ?? 0);
        });
      expect(why(one('pathways.ancestors'))).toBe(
        'layout: pathways.ancestors: 6 offsets for 4 rows'
      );
      expect(why(one('entities.reactions'))).toBe(
        'layout: entities.reactions: 8 offsets for 6 rows'
      );
      expect(why(one('interactors.with'))).toBe('layout: interactors.with: 3 offsets for 1 rows');
    });

    it('a list whose offsets end before its values do', () => {
      const file = craft((c) => {
        c['pathways.ancestors.values'] = plus(c['pathways.ancestors.values'], 0);
      });
      expect(why(file)).toBe('layout: pathways.ancestors: its offsets end at 2, not 3');
      const strings = craft((c) => {
        c['strings.values'] = plus(c['strings.values'], 0x41);
      });
      expect(why(strings)).toMatch(/^layout: strings: its offsets end at \d+, not \d+$/);
    });

    it('offsets not starting at 0, running back, or splitting a pair', () => {
      const offsets = (name: string, values: number[]) =>
        craft((c) => {
          c[`${name}.offsets`] = Uint32Array.from(values);
        });
      const inOrder = (name: string) => `layout: ${name}: its offsets do not run in order from 0`;
      // pathways.ancestors' offsets are [0, 0, 0, 2, 2]; entities.projection's [0, 0, 2, 2, 2, 4].
      expect(why(offsets('pathways.ancestors', [0, 0, 0, 2, 2]))).toBe('read');
      expect(why(offsets('pathways.ancestors', [1, 1, 1, 2, 2]))).toBe(
        inOrder('pathways.ancestors')
      );
      expect(why(offsets('pathways.ancestors', [0, 0, 2, 0, 2]))).toBe(
        inOrder('pathways.ancestors')
      );
      expect(why(offsets('entities.projection', [0, 0, 1, 2, 2, 4]))).toBe(
        inOrder('entities.projection')
      );
    });

    it('a list with no offsets at all, even an empty one', () => {
      const keys = craft((c) => {
        c['identifiers.keys'] = new Uint8Array(0);
        c['identifiers.keyOffsets'] = new Uint32Array(0);
        c['identifiers.entities.offsets'] = new Uint32Array(0);
        c['identifiers.entities.values'] = new Uint32Array(0);
      });
      expect(why(keys)).toBe('layout: identifiers.keys: no offsets at all');
      const strings = craft((c) => {
        c['strings.offsets'] = new Uint32Array(0);
        c['strings.values'] = new Uint8Array(0);
      });
      expect(why(strings)).toBe('layout: strings: no offsets at all');
    });
  });
});
