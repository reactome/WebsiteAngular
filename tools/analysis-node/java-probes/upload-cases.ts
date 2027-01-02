/**
 * The synthetic uploads of spec 040 T039c's fixture (fixtures/upload-jdk11.json):
 * files to be read as operation 18 reads them, each built here byte by byte
 * (texts, gzip members and zip entries, well formed and not).
 *
 * - `node upload-cases.ts write <dir>` writes each case to `<dir>/<name>`, for
 *   UploadProbe.java to read on JDK 11;
 * - `node upload-cases.ts fixture <fixture> <probe output>` writes the fixture:
 *   what the probe said Java read of each case, and the bytes (base64) of
 *   each case up to 4 KiB (the larger ones are named by their SHA-256).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { constants, crc32, deflateRawSync, gzipSync } from 'node:zlib';

const BASE =
  '{"summary": {"type": "GSA_REGULATION", "sampleName": "synthetic"}, "pathways": [], "note": "upload"}';
const text = (value: string) => Buffer.from(value, 'utf8');

/** A little-endian field of `size` bytes. */
function le(value: number, size: number): Buffer {
  const out = Buffer.alloc(size);
  if (size === 8) out.writeBigUInt64LE(BigInt(value));
  else out.writeUIntLE(value, 0, size);
  return out;
}

/** One gzip member as GZIPInputStream reads it: its header's flags and fields, the deflated data, the trailer. */
function member(
  content: Buffer,
  options: {
    flags?: number;
    method?: number;
    extra?: Buffer;
    name?: string;
    comment?: string;
    headerCrc?: number;
    deflated?: Buffer;
    crc?: number;
    size?: number;
  } = {}
): Buffer {
  const flags =
    (options.flags ?? 0) |
    (options.extra ? 4 : 0) |
    (options.name !== undefined ? 8 : 0) |
    (options.comment !== undefined ? 16 : 0) |
    (options.headerCrc !== undefined ? 2 : 0);
  const parts: Buffer[] = [Buffer.from([0x1f, 0x8b, options.method ?? 8, flags, 0, 0, 0, 0, 0, 3])];
  if (options.extra) parts.push(le(options.extra.length, 2), options.extra);
  if (options.name !== undefined) parts.push(Buffer.from(`${options.name}\0`, 'latin1'));
  if (options.comment !== undefined) parts.push(Buffer.from(`${options.comment}\0`, 'latin1'));
  if (options.headerCrc !== undefined) {
    const header = Buffer.concat(parts);
    parts.push(le((crc32(header) & 0xffff) ^ options.headerCrc, 2));
  }
  parts.push(
    options.deflated ?? deflateRawSync(content),
    le(options.crc ?? crc32(content), 4),
    le(options.size ?? content.length, 4)
  );
  return Buffer.concat(parts);
}

/** A deflate stream of one final stored block: five bytes, then the content as it is. */
const storedBlock = (content: Buffer) =>
  Buffer.concat([
    Buffer.from([1]),
    le(content.length, 2),
    le(~content.length & 0xffff, 2),
    content,
  ]);

/** A zip entry's local header and data, as ZipInputStream reads them; `name` as bytes. */
export function entry(
  name: Buffer | string,
  content: Buffer,
  options: {
    method?: number;
    flags?: number;
    descriptor?: 'signed' | 'unsigned';
    descriptorSize?: number;
    /** The sizes and CRC in the local header even with a data descriptor. */
    sized?: boolean;
    /** The compressed size the local header gives, in place of the data's. */
    compressed?: number;
    crc?: number;
    zip64?: boolean | 'short' | 'overrun';
  } = {}
): Buffer {
  const method = options.method ?? 8;
  const data = method === 8 ? deflateRawSync(content) : content;
  const crc = options.crc ?? crc32(content);
  const nameBytes = typeof name === 'string' ? Buffer.from(name, 'utf8') : name;
  const flags = (options.flags ?? 0) | (options.descriptor ? 8 : 0);
  const sizes =
    options.descriptor && !options.sized
      ? [le(0, 4), le(0, 4), le(0, 4)]
      : options.zip64
        ? [le(crc, 4), le(0xffffffff, 4), le(0xffffffff, 4)]
        : [le(crc, 4), le(options.compressed ?? data.length, 4), le(content.length, 4)];
  const extra =
    options.zip64 === 'short'
      ? Buffer.concat([le(1, 2), le(8, 2), le(content.length, 8)])
      : options.zip64 === 'overrun'
        ? Buffer.concat([le(1, 2), le(16, 2), le(content.length, 8)])
        : options.zip64
          ? Buffer.concat([le(1, 2), le(16, 2), le(content.length, 8), le(data.length, 8)])
          : Buffer.alloc(0);
  const parts: Buffer[] = [
    le(0x04034b50, 4),
    le(20, 2),
    le(flags, 2),
    le(method, 2),
    le(0, 4),
    ...sizes,
    le(nameBytes.length, 2),
    le(extra.length, 2),
    nameBytes,
    extra,
    data,
  ];
  if (options.descriptor) {
    if (options.descriptor === 'signed') parts.push(le(0x08074b50, 4));
    parts.push(le(crc, 4), le(data.length, 4), le(options.descriptorSize ?? content.length, 4));
  }
  return Buffer.concat(parts);
}

/** The end of a zip's central directory, no entries listed: enough for Tika, and for ZipInputStream to stop. */
const END = Buffer.concat([le(0x06054b50, 4), Buffer.alloc(18)]);
const zip = (...entries: Buffer[]) => Buffer.concat([...entries, END]);

/** Bytes a text decoder and Tika's statistics both take for binary. */
const binary = Buffer.from(Array.from({ length: 600 }, (_, i) => (i * 131 + 7) % 256));
/** A text of ISO-8859-1's high letters: not UTF-8, not mostly ASCII. */
const latin1Heavy = Buffer.from(`{"note": "${'éàü'.repeat(100)}"}`, 'latin1');
/** Text past Tika's 64 KiB, with a NUL after it, which Tika never reads. */
const long = Buffer.concat([text(`{"note": "${'a'.repeat(70_000)}`), Buffer.from([0]), text('"}')]);
/** A gzip member whose deflated data ends at `end`, the 10-byte header before it (a stored block). */
const endingAt = (end: number) => {
  const content = Buffer.alloc(end - 10 - 5, 0x61);
  return member(content, { deflated: storedBlock(content) });
};
/** A next member's header alone: ten bytes, no data. */
const lonelyHeader = Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3]);

/**
 * Three members: a small one, then one whose data ends at `end` (a stored
 * block), then a lone header and four bytes: whether the header is looked
 * at depends on where the JDK's 512-byte reads fall after the second
 * member's header (#1593's review).
 */
function thirdHeaderAfter(end: number): Buffer {
  const first = gzipSync(text('{"a":'));
  const length = end - (first.length + 15);
  const content = text(`1${' '.repeat(length - 2)}}`);
  return Buffer.concat([
    first,
    member(content, { deflated: storedBlock(content) }),
    lonelyHeader,
    Buffer.alloc(4, 0x41),
  ]);
}

/** `count` gzip members of `content` each, then, if given, one of `last`. */
const members = (count: number, content: Buffer, last?: Buffer) =>
  Buffer.concat([
    ...Array.from({ length: count }, () => gzipSync(content)),
    ...(last ? [gzipSync(last)] : []),
  ]);

/**
 * A compression bomb (for the specs, not the fixture): a gzip header, then
 * `mebibytes` copies of a MiB of `fill` deflated and flushed so that each
 * inflates alone, about a kilobyte each; then, if `finished`, a final block
 * and a trailer of zeros.
 */
export function bomb(mebibytes: number, fill = 0, finished = true): Buffer {
  const mebibyte = deflateRawSync(Buffer.alloc(1024 * 1024, fill), {
    finishFlush: constants.Z_FULL_FLUSH,
  });
  const end = finished ? [Buffer.from([3, 0]), Buffer.alloc(8)] : [];
  return Buffer.concat([
    lonelyHeader,
    ...Array.from({ length: mebibytes }, () => mebibyte),
    ...end,
  ]);
}

/** The review's fuzz case 1,299 (seed 777): a stored entry whose extra field runs past the file. */
const FUZZ_STORED = Buffer.from(
  [
    '504b030414000000000000000000e6dd04e3ffffffffffffffff7a00140072c3a973756dc3a92e6a736f6e0100100043',
    '0000000000000043000000000000007b2273756d6d617279223a207b2274797065223a20224753415f524547554c4154',
    '494f4e227d2c20227061746877617973223a205b5d2c20226e6f7465223a2022227d504b050600000000000000000000',
    '0000000000000000',
  ].join(''),
  'hex'
);

export const UPLOAD_CASES: Record<string, Buffer> = {
  text: text(BASE),
  'text-bom': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), text(BASE)]),
  'text-latin1': Buffer.from(BASE.replace('upload', 'upléad'), 'latin1'),
  'text-latin1-heavy': latin1Heavy,
  'text-utf16le-bom': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(BASE, 'utf16le')]),
  'text-html': text('{"note": "<html><body>upload</body></html>"}'),
  'text-xml': text('<?xml version="1.0"?><summary/>'),
  'text-pdf': text('%PDF-1.4 {"note": "upload"}'),
  binary,
  gzip: gzipSync(text(BASE)),
  'gzip-header-fields': member(text(BASE), {
    extra: Buffer.from('ab\x02\x00xy', 'latin1'),
    name: 'result.json',
    comment: 'synthetic',
    headerCrc: 0,
  }),
  'gzip-header-crc-wrong': member(text(BASE), { headerCrc: 1 }),
  'gzip-reserved-flags': member(text(BASE), { flags: 0xe0 }),
  'gzip-method-9': member(text(BASE), { method: 9 }),
  'gzip-members': Buffer.concat([member(text(BASE.slice(0, 40))), member(text(BASE.slice(40)))]),
  'gzip-empty-member-between': Buffer.concat([
    member(text(BASE.slice(0, 40))),
    member(Buffer.alloc(0)),
    member(text(BASE.slice(40))),
  ]),
  'gzip-trailing-garbage': Buffer.concat([gzipSync(text(BASE)), text('garbage after it')]),
  'gzip-trailing-magic': Buffer.concat([gzipSync(text(BASE)), Buffer.from([0x1f, 0x8b, 7])]),
  'gzip-trailing-header-small': Buffer.concat([gzipSync(text(BASE)), lonelyHeader]),
  'gzip-trailing-header-junk': Buffer.concat([
    gzipSync(text(BASE)),
    lonelyHeader,
    Buffer.alloc(10, 0xff),
  ]),
  // The member's data ends at 510, its trailer and the header reach past the 512-byte read at 522.
  'gzip-trailing-header-straddling': Buffer.concat([endingAt(510), lonelyHeader]),
  // The same header wholly within the buffer read: not looked at.
  'gzip-trailing-header-within': Buffer.concat([endingAt(400), lonelyHeader]),
  // Ending at 1,034, the read's end: nothing in the buffer after the data, the trailer past it.
  'gzip-trailing-header-at-read-end': Buffer.concat([endingAt(1034), lonelyHeader]),
  // Another member whose header reaches past the read: read.
  'gzip-members-straddling': Buffer.concat([endingAt(510), member(text(BASE))]),
  // All in the buffer: 26 bytes after the data are not looked at, 27 are (a header, then no deflate data).
  'gzip-trailing-26': Buffer.concat([gzipSync(text(BASE)), lonelyHeader, Buffer.alloc(8, 0xff)]),
  'gzip-trailing-27': Buffer.concat([gzipSync(text(BASE)), lonelyHeader, Buffer.alloc(9, 0xff)]),
  'gzip-extra-cut-short': Buffer.from([0x1f, 0x8b, 8, 4, 0, 0, 0, 0, 0, 3, 0xff, 0x00, 1, 2]),
  'gzip-truncated': gzipSync(text(BASE)).subarray(0, 40),
  'gzip-no-trailer': gzipSync(text(BASE)).subarray(0, -8),
  'gzip-crc-wrong': member(text(BASE), { crc: 1 }),
  'gzip-size-wrong': member(text(BASE), { size: BASE.length + 1 }),
  'gzip-corrupt': member(text(BASE), { deflated: Buffer.from([0xff, 0xff, 0xff, 0xff]) }),
  'gzip-empty': gzipSync(Buffer.alloc(0)),
  'gzip-of-gzip': gzipSync(gzipSync(text(BASE))),
  'gzip-of-zip': gzipSync(zip(entry('result.json', text(BASE)))),
  'gzip-html': gzipSync(text('{"note": "<html><body>upload</body></html>"}')),
  'gzip-bom': gzipSync(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), text(BASE)])),
  'gzip-latin1': gzipSync(Buffer.from(BASE.replace('upload', 'upléad'), 'latin1')),
  'gzip-latin1-heavy': gzipSync(latin1Heavy),
  'gzip-long': gzipSync(long),
  zip: zip(entry('result.json', text(BASE))),
  'zip-stored': zip(entry('result.json', text(BASE), { method: 0 })),
  'zip-two-entries': zip(
    entry('result.json', text(BASE)),
    entry('second.json', text('{"second": true}'))
  ),
  'zip-directory-first': zip(
    entry('results/', Buffer.alloc(0), { method: 0 }),
    entry('results/result.json', text(BASE))
  ),
  'zip-empty': END,
  'zip-descriptor': zip(entry('result.json', text(BASE), { descriptor: 'signed' })),
  'zip-descriptor-unsigned': zip(entry('result.json', text(BASE), { descriptor: 'unsigned' })),
  'zip-descriptor-size-wrong': zip(
    entry('result.json', text(BASE), { descriptor: 'signed', descriptorSize: 3 })
  ),
  // Sized in the local header too: refused all the same.
  'zip-stored-descriptor-sized': zip(
    entry('result.json', text(BASE), { method: 0, descriptor: 'signed', sized: true })
  ),
  'zip-compressed-size-wrong': zip(entry('result.json', text(BASE), { compressed: 200 })),
  'zip-stored-descriptor': zip(
    entry('result.json', text(BASE), { method: 0, descriptor: 'signed' })
  ),
  'zip-encrypted': zip(entry('result.json', text(BASE), { flags: 1 })),
  'zip-bzip2': zip(entry('result.json', text(BASE), { method: 12 })),
  'zip-crc-wrong': zip(entry('result.json', text(BASE), { crc: 1 })),
  'zip-stored-crc-wrong': zip(entry('result.json', text(BASE), { method: 0, crc: 1 })),
  'zip-truncated': zip(entry('result.json', text(BASE))).subarray(0, 60),
  'zip-stored-truncated': entry('result.json', text(BASE), { method: 0 }).subarray(0, 80),
  // The descriptor's 12 bytes the file's last: readEnd reads 16.
  'zip-descriptor-unsigned-last': entry('result.json', text(BASE), { descriptor: 'unsigned' }),
  'zip-descriptor-signed-last': entry('result.json', text(BASE), { descriptor: 'signed' }),
  'zip-name-cut-short': zip(entry('result.json', text(BASE))).subarray(0, 35),
  'zip-name-not-utf8': zip(entry(Buffer.from([0x72, 0xe9, 0x73]), text(BASE))),
  'zip-name-utf8': zip(entry('résultat.json', text(BASE), { flags: 0x800 })),
  'zip-zip64': zip(entry('result.json', text(BASE), { method: 0, zip64: true })),
  // A ZIP64 field too short for both sizes: passed over, the size 0xFFFFFFFF.
  'zip-zip64-short': zip(entry('result.json', text(BASE), { method: 0, zip64: 'short' })),
  'zip-zip64-deflated': zip(entry('result.json', text(BASE), { zip64: true })),
  'zip-of-gzip': zip(entry('result.json.gz', gzipSync(text(BASE)))),
  'zip-of-zip': zip(entry('inner.zip', zip(entry('result.json', text(BASE))))),
  'zip-epub': zip(
    entry('mimetype', text('application/epub+zip'), { method: 0 }),
    entry('result.json', text(BASE))
  ),
  'zip-spanned': Buffer.concat([le(0x08074b50, 4), zip(entry('result.json', text(BASE)))]),
  'zip-latin1-heavy': zip(entry('result.json', latin1Heavy)),
  'zip-long': zip(entry('result.json', long)),
  empty: Buffer.alloc(0),
  // #1593's review: cases its mutants passed.
  'gzip-trailing-extra-past-end': Buffer.concat([
    gzipSync(text(BASE)),
    Buffer.from([0x1f, 0x8b, 8, 4, 0, 0, 0, 0, 0, 3]),
    le(100, 2),
    Buffer.alloc(20, 0x41),
  ]),
  'gzip-trailing-method-0': Buffer.concat([
    gzipSync(text('{"a":1}')),
    Buffer.from([0x1f, 0x8b, 0, 0, 0, 0, 0, 0, 0, 3]),
    text('junk-after-header-xyz'),
  ]),
  'gzip-third-header-after-1040': thirdHeaderAfter(1040),
  'gzip-third-header-after-1058': thirdHeaderAfter(1058),
  'gzip-third-header-after-1060': thirdHeaderAfter(1060),
  // A ZIP64 field that says 16 bytes where the extra holds 8: passed over.
  'zip-zip64-overrun': entry('result.json', text(BASE), { method: 0, zip64: 'overrun' }),
  'zip-zip64-overrun-empty': entry('result.json', Buffer.alloc(0), { method: 0, zip64: 'overrun' }),
  // The review's differential fuzz (its seeds 12345 and 777): an extra field past the file's end.
  'zip-fuzz-extra-past-end': Buffer.from(
    '504b03041400000008000000000000000000ffffffffffffffff0d001d0072c3a973756dc3a92e6a736f6e01001000000000000000',
    'hex'
  ),
  'zip-fuzz-stored-extra-past-end': FUZZ_STORED,
  // Empty members one after another: GZIPInputStream.read recurses once for each.
  'gzip-empty-members-4000': members(4000, Buffer.alloc(0), text(BASE)),
  'gzip-empty-members-8000': members(8000, Buffer.alloc(0), text(BASE)),
  // Members of one byte each, up to this service's bound and past it.
  'gzip-members-10000': members(10_000, text(' ')),
  'gzip-members-10001': members(10_001, text(' ')),
};

const ABOUT =
  'Spec 040 T039c: synthetic uploads (java-probes/upload-cases.ts; the bytes of those up to 4 KiB in `base64`) and what ' +
  "the AnalysisService's own AnalysisHelper read of them on JDK 11 (its class as the service's built " +
  "WEB-INF/classes has it, and analysis-service 9b147e1's source compiled afresh: the same lines; " +
  'with its WEB-INF/lib: tika-core 2.0.0, commons-io 2.11.0), UTF-8 the default ' +
  'charset, asked as operation 18 asks: the text it would import (`length` in UTF-16 units, `sha256` ' +
  "of its UTF-8 bytes, `text` itself up to 4,096 units), `unsupported` (Java's 415), or `thrown`, " +
  "another exception's class (Java's 500). `bytes` is the file's SHA-256. Measured with " +
  'tools/analysis-node/java-probes/UploadProbe.java.';

const [mode, path, probeOutput] = process.argv.slice(2);
// Run, not imported (the spec imports the cases).
const run = import.meta.filename === process.argv[1];
if (run && mode === 'write' && path) {
  mkdirSync(path, { recursive: true });
  for (const [name, bytes] of Object.entries(UPLOAD_CASES)) writeFileSync(join(path, name), bytes);
} else if (run && mode === 'fixture' && path && probeOutput) {
  const cases = readFileSync(probeOutput, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const measured = JSON.parse(line) as Record<string, unknown>;
      const bytes = UPLOAD_CASES[String(measured['case'])];
      if (!bytes) throw new Error(`no case ${String(measured['case'])}`);
      return bytes.length > 4096 ? measured : { ...measured, base64: bytes.toString('base64') };
    });
  writeFileSync(path, `${JSON.stringify({ about: ABOUT, cases }, null, 2)}\n`);
}
