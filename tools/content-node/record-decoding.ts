/**
 * Node's charset decoding (java-compat's java-charsets.ts javaDecode and
 * java-decoding.ts javaUtf8)
 * against the JDK 11 the Java ContentService runs on (spec 033 T024's fourth
 * review): fixtures/DecodeProbe.java decodes each input as `new String`
 * (a form field: javaDecode), and as commons-io's IOUtils.toString (an
 * uploaded file) and Spring's StreamUtils.copyToString (a text/plain body:
 * spring-text.ts's plainText), both through an InputStreamReader, which must agree.
 *
 *   JAVA=<a JDK 11 java> JAVAC=<javac> LIB=<the service's WEB-INF/lib> \
 *     node tools/content-node/record-decoding.ts record
 *     node tools/content-node/record-decoding.ts fuzz <count> [seed]
 *     node tools/content-node/record-decoding.ts multibyte
 *
 * `record` writes fixtures/java-decoding.json (the cases below, labelled)
 * and fixtures/java-decoding-short.jsonl.gz (every short sequence of the
 * bytes and UTF-16 units that decoders split on), each with Java's text as
 * `new String` reads it and, where it differs, as a stream reads it, which
 * java-decoding.spec.ts holds node to. `fuzz` decodes
 * `count` random inputs in random charsets of the JVM's through both and
 * prints each that splits them; node refusing a charset it cannot read as
 * Java does (undefined: its own 415) is counted, not a split. Its inputs
 * are short, 0 to 13 bytes; long bodies are `multibyte`'s.
 *
 * `multibyte` (T024's fifth review) reads every byte, every two bytes and
 * every longer form of the multi-byte charsets TextDecoder also reads
 * through both, and writes what java-multibyte.ts may read
 * (charset-multibyte.json), every sequence where the two differ
 * (fixtures/java-multibyte-differences.json.gz), and the JDK's text for a
 * body of every unit and for 300 random bodies per charset, up to 24 KB
 * (multibyte-samples.ts), as hashes (fixtures/java-multibyte.json).
 *
 * WHEN TO RUN IT: `record` after a case is added; `fuzz` after any change
 * to a decoder; `multibyte` after a JDK or Node upgrade, which
 * java-decoding.spec.ts then fails on if TextDecoder reads otherwise.
 * None sends a request to any service.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  KINDS,
  type Kind,
  kindBytes,
  multibyteSamples,
  random,
  samplesHash,
  unitBytes,
} from './multibyte-samples.ts';
import { javaDecode } from '../java-compat/java-charsets.ts';
import { plainText } from '../java-compat/spring-text.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'fixtures/java-decoding.json');
const SHORT = path.join(HERE, 'fixtures/java-decoding-short.jsonl.gz');
const MULTIBYTE_DATA = path.join(HERE, '../java-compat/charset-multibyte.json');
const MULTIBYTE_DIFFERENCES = path.join(HERE, 'fixtures/java-multibyte-differences.json.gz');
const MULTIBYTE_FIXTURE = path.join(HERE, 'fixtures/java-multibyte.json');

/** An input: the charset Java is asked for, and the bytes in hexadecimal. */
interface Input {
  charset: string;
  hex: string;
}
interface Labelled extends Input {
  label: string;
}

const h = (...bytes: number[]) => Buffer.from(bytes).toString('hex');
const ascii = (text: string) => Buffer.from(text, 'latin1').toString('hex');

/** The labelled cases: every kind of malformed input, and well-formed ones beside them. */
const UTF8: [string, string][] = [
  ['ASCII', ascii('P04637\tQ14204\n')],
  ['two, three and four bytes', h(0xc3, 0xa9, 0xe4, 0xb8, 0xad, 0xf0, 0x9f, 0x98, 0x80)],
  ['a byte-order mark, kept', h(0xef, 0xbb, 0xbf, 0x41)],
  ['an encoded high surrogate', h(0xed, 0xa0, 0x80)],
  ['an encoded low surrogate', h(0xed, 0xbf, 0xbf)],
  ['an encoded pair', h(0xed, 0xa0, 0x80, 0xed, 0xb0, 0x80)],
  [
    "the fourth review's upload",
    ascii('P04637\tQ14204\nP04637\tX') + h(0xed, 0xa0, 0xbd, 0xed, 0xb8, 0x80, 0x0a),
  ],
  ['an overlong NUL, two bytes', h(0xc0, 0x80)],
  ['an overlong, C1', h(0xc1, 0xbf)],
  ['an overlong, three bytes', h(0xe0, 0x80, 0x80)],
  ['an overlong, three bytes, the last', h(0xe0, 0x9f, 0xbf)],
  ['an overlong, four bytes', h(0xf0, 0x80, 0x80, 0x80)],
  ['an overlong, four bytes, the last', h(0xf0, 0x8f, 0xbf, 0xbf)],
  ['past U+10FFFF', h(0xf4, 0x90, 0x80, 0x80)],
  ['F5, past F4', h(0xf5, 0x80, 0x80, 0x80)],
  ['F7', h(0xf7, 0xbf, 0xbf, 0xbf)],
  ['F8, a five-byte form', h(0xf8, 0x88, 0x80, 0x80, 0x80)],
  ['FC, a six-byte form', h(0xfc, 0x84, 0x80, 0x80, 0x80, 0x80)],
  ['FE and FF', h(0xfe, 0xff, 0x41)],
  ['a four-byte sequence, then a malformed byte', h(0xf0, 0x9f, 0x98, 0x80, 0xff)],
  ['a lone continuation byte', h(0x41, 0x80, 0x42)],
  ['continuation bytes in a run', h(0x80, 0xbf, 0x80)],
  ['a two-byte lead at the end', h(0x41, 0xc3)],
  ['a three-byte lead and one at the end', h(0x41, 0xe2, 0x82)],
  ['a three-byte lead alone at the end', h(0x41, 0xe2)],
  ['a four-byte lead and two at the end', h(0x41, 0xf0, 0x9f, 0x98)],
  ['a four-byte lead and one at the end', h(0x41, 0xf0, 0x9f)],
  ['a two-byte lead before ASCII', h(0xc3, 0x28)],
  ['a three-byte lead cut by ASCII', h(0xe2, 0x82, 0x28)],
  ['a four-byte lead cut by ASCII after two', h(0xf0, 0x9f, 0x28)],
  ['a four-byte lead cut by ASCII after three', h(0xf0, 0x9f, 0x98, 0x28)],
  ['E0 then a byte below A0', h(0xe0, 0x9f, 0x41)],
  ['ED then a byte past 9F, cut', h(0xed, 0xa0, 0x41)],
  ['F0 then a byte below 90, cut', h(0xf0, 0x8f, 0x41)],
  ['F4 then a byte past 8F, cut', h(0xf4, 0x90, 0x41)],
  ['an encoded surrogate at the end, cut', h(0x41, 0xed, 0xa0)],
  ['F4 90 at the end', h(0xf4, 0x90)],
  ['F0 80 at the end', h(0xf0, 0x80)],
  ['E0 80 at the end', h(0xe0, 0x80)],
  ['mixed, as a file name', ascii('a') + h(0xc3, 0x28, 0xed, 0xa0, 0x80) + ascii('.txt')],
  [
    'mixed: every kind in a row',
    h(0xc0, 0x80, 0xed, 0xa0, 0x80, 0xf4, 0x90, 0x80, 0x80, 0xff, 0xe2, 0x82, 0xc3, 0xa9),
  ],
];

const UTF16: [string, string, string][] = [
  ['UTF-16', 'a mark, big-endian', h(0xfe, 0xff, 0x00, 0x41)],
  ['UTF-16', 'a mark, little-endian', h(0xff, 0xfe, 0x41, 0x00)],
  ['UTF-16', 'no mark: big-endian', h(0x00, 0x41, 0x00, 0x42)],
  ['UTF-16', 'a mark, then a mark kept', h(0xfe, 0xff, 0xfe, 0xff)],
  ['UTF-16', 'a reversed mark after the first unit', h(0x00, 0x41, 0xff, 0xfe)],
  ['UTF-16', 'a pair', h(0xd8, 0x3d, 0xde, 0x00)],
  ['UTF-16', "the review's high surrogate then another unit", h(0xd8, 0xe0, 0x99, 0xd3)],
  ['UTF-16', 'a high surrogate then a high surrogate', h(0xd8, 0x00, 0xd8, 0x00, 0xdc, 0x00)],
  ['UTF-16', 'a high surrogate then ASCII', h(0xd8, 0x00, 0x00, 0x41, 0x00, 0x42)],
  ['UTF-16', 'a high surrogate then a reversed mark', h(0xd8, 0x00, 0xff, 0xfe)],
  ['UTF-16', 'a lone low surrogate', h(0x00, 0x41, 0xdc, 0x00, 0x00, 0x42)],
  ['UTF-16', 'a high surrogate at the end', h(0x00, 0x41, 0xd8, 0x00)],
  ['UTF-16', 'a high surrogate and an odd byte at the end', h(0x00, 0x41, 0xd8, 0x00, 0x41)],
  ['UTF-16', 'an odd byte at the end', h(0x00, 0x41, 0x42)],
  ['UTF-16', 'one byte', h(0x41)],
  [
    'UTF-16',
    'a little-endian mark, then a high surrogate and a unit',
    h(0xff, 0xfe, 0x00, 0xd8, 0x41, 0x00),
  ],
  ['UTF-16BE', 'a mark kept as a character', h(0xfe, 0xff, 0x00, 0x41)],
  ['UTF-16BE', 'a reversed mark first', h(0xff, 0xfe, 0x00, 0x41)],
  ['UTF-16BE', "the review's high surrogate then another unit", h(0xd8, 0xe0, 0x99, 0xd3)],
  ['UTF-16BE', 'a high surrogate at the end, an odd byte', h(0xd8, 0x00, 0x41)],
  ['UTF-16LE', 'a mark kept as a character', h(0xff, 0xfe, 0x41, 0x00)],
  ['UTF-16LE', 'a reversed mark first', h(0xfe, 0xff, 0x41, 0x00)],
  ['UTF-16LE', 'a high surrogate then another unit', h(0xe0, 0xd8, 0xd3, 0x99)],
  ['UTF-16LE', 'a pair', h(0x3d, 0xd8, 0x00, 0xde)],
  ['x-UTF-16LE-BOM', 'no mark: little-endian', h(0x41, 0x00)],
  ['x-UTF-16LE-BOM', 'a big-endian mark', h(0xfe, 0xff, 0x00, 0x41)],
  ['UTF-32', 'a mark, big-endian', h(0, 0, 0xfe, 0xff, 0, 0, 0, 0x41)],
  ['UTF-32', 'a mark, little-endian', h(0xff, 0xfe, 0, 0, 0x41, 0, 0, 0)],
  ['UTF-32', 'past U+10FFFF', h(0, 0x11, 0, 0)],
  ['UTF-32', 'a surrogate', h(0, 0, 0xd8, 0)],
  ['UTF-32', 'a short last group', h(0, 0, 0, 0x41, 0, 0)],
  ['UTF-32', 'a pair', h(0, 1, 0xf6, 0)],
  ['UTF-32', 'U+FFFF, the last of the first plane', h(0, 0, 0xff, 0xff)],
  ['UTF-32', 'U+10000, the first past it', h(0, 1, 0, 0)],
  ['UTF-32LE', 'a big-endian mark first', h(0, 0, 0xfe, 0xff, 0x41, 0, 0, 0)],
];

/**
 * Multi-byte charsets outside the UTF family, and what Java makes of them:
 * node reads the units it and TextDecoder read alike (java-compat's java-multibyte.ts)
 * and refuses the rest; ISO-2022-JP past ASCII.
 */
const MULTI: [string, string, string][] = [
  ['EUC-KR', "the review's file name", h(0x6b, 0x94)],
  ['EUC-KR', 'ASCII', ascii('P04637 x')],
  ['GBK', 'a character', h(0xd6, 0xd0)],
  ['GBK', 'ASCII', ascii('name')],
  ['GB18030', 'a four-byte character', h(0x81, 0x30, 0x81, 0x30)],
  ['GB2312', 'a byte cut', h(0xd6)],
  ['Big5', 'a character', h(0xa4, 0xa4)],
  ['Big5-HKSCS', 'a byte cut', h(0x41, 0xa4)],
  ['Shift_JIS', 'a character', h(0x82, 0xa0)],
  ['Shift_JIS', 'a backslash and a tilde', ascii('\\~')],
  ['windows-31j', 'a character', h(0x82, 0xa0)],
  ['EUC-JP', 'a character', h(0xa4, 0xa2)],
  ['x-windows-949', 'a character', h(0xb0, 0xa1)],
  ['ISO-2022-JP', 'an escape', h(0x1b, 0x24, 0x42, 0x24, 0x22, 0x1b, 0x28, 0x42)],
  ['windows-1252', 'a single-byte charset, read by its table', h(0x80, 0x81, 0xe9)],
  ['GBK', "the fifth review's ids", ascii('R-HSA-69620,') + h(0xc4, 0xe3, 0xba, 0xc3)],
  ['GBK', '80: the JDK replaces it, TextDecoder reads U+20AC', h(0x41, 0x80, 0x42)],
  ['GBK', 'a lead before a byte no trail', h(0x81, 0x7f, 0x41)],
  ['GBK', 'a lead at the end', h(0x41, 0xd6)],
  [
    'GB18030',
    'a 2005 mapping, U+E81E to the JDK, U+9FB4 to TextDecoder',
    h(0x82, 0x35, 0x90, 0x37),
  ],
  ['GB18030', 'a two-byte and a four-byte character', h(0xd6, 0xd0, 0x81, 0x30, 0x81, 0x30)],
  ['GB18030', 'a supplementary character', h(0x95, 0x32, 0x82, 0x36)],
  ['Shift_JIS', '7F: DEL to the JDK, U+001A to TextDecoder', h(0x41, 0x7f)],
  ['Shift_JIS', 'a half-width katakana', h(0xb1)],
  ['EUC-KR', "UHC's extension: TextDecoder reads it, the JDK does not", h(0x81, 0x41)],
  ['EUC-KR', 'a character', h(0xb0, 0xa1)],
  ['x-windows-949', "UHC's extension", h(0x81, 0x41)],
  ['Big5', "HKSCS's extension: TextDecoder reads it, the JDK's Big5 does not", h(0x87, 0x40)],
  ['Big5-HKSCS', 'a character', h(0x88, 0x40)],
  ['EUC-JP', 'JIS X 0212, three bytes', h(0x8f, 0xb0, 0xa1)],
  [
    'EUC-JP',
    '8F before two malformed bytes: the JDK takes all three, TextDecoder one',
    h(0x8f, 0x00, 0x00),
  ],
  ['EUC-JP', 'half-width katakana, two bytes', h(0x8e, 0xb1)],
  ['EUC-JP', 'a lead other than 8F before a JIS X 0212 pair', h(0xad, 0xb0, 0xa1)],
];

const LABELLED: Labelled[] = [
  ...UTF8.map(([label, hex]) => ({ label: `UTF-8: ${label}`, charset: 'UTF-8', hex })),
  ...[...UTF16, ...MULTI].map(([charset, label, hex]) => ({
    label: `${charset}: ${label}`,
    charset,
    hex,
  })),
];

/** Every sequence of `pieces` up to `most` long. */
function sequences<T>(pieces: T[], most: number): T[][] {
  const out: T[][] = [[]];
  let last: T[][] = [[]];
  for (let length = 1; length <= most; length += 1) {
    last = last.flatMap((sequence) => pieces.map((piece) => [...sequence, piece]));
    out.push(...last);
  }
  return out;
}

/**
 * The short inputs: every UTF-8 sequence of up to three of the bytes that
 * decide a UTF-8 decoder's path, and of four of fewer; every UTF-16
 * sequence of up to three units that decide UTF-16's, in either order, with
 * and without an odd byte after.
 */
function shortInputs(): Input[] {
  const decisive = [
    0x00, 0x41, 0x7f, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0, 0xc1, 0xc2, 0xdf, 0xe0, 0xe1, 0xed,
    0xef, 0xf0, 0xf4, 0xf5, 0xf8, 0xff,
  ];
  const fewer = [0x41, 0x80, 0x90, 0xa0, 0xbf, 0xe0, 0xed, 0xf0, 0xf4];
  const utf8 = [
    ...sequences(decisive, 3).slice(1),
    ...sequences(fewer, 4).filter((s) => s.length === 4),
  ].map((bytes) => ({ charset: 'UTF-8', hex: h(...bytes) }));
  const units = [0x0041, 0x00e9, 0xd800, 0xdbff, 0xdc00, 0xdfff, 0xfeff, 0xfffe, 0xffff];
  const utf16: Input[] = [];
  for (const charset of ['UTF-16', 'UTF-16BE', 'UTF-16LE', 'x-UTF-16LE-BOM'])
    for (const sequence of sequences(units, 3))
      for (const little of [false, true])
        for (const odd of [[], [0x41]]) {
          const bytes = sequence.flatMap((unit) =>
            little ? [unit & 0xff, unit >> 8] : [unit >> 8, unit & 0xff]
          );
          utf16.push({ charset, hex: h(...bytes, ...odd) });
        }
  return [...utf8, ...utf16];
}

/**
 * Java's text for an input, as UTF-16 units in hexadecimal (four digits a
 * unit): as `new String` reads it, and as a stream does where that differs;
 * null where Java has no such charset.
 */
type JavaText = { string: string; stream?: string } | null;

/** The probe, compiled once a run into a folder removed at exit: its java and classpath. */
let probe: { java: string; classpath: string; dir: string } | undefined;
function compiled() {
  if (probe) return probe;
  const { JAVA, JAVAC, LIB } = process.env;
  if (!JAVA || !JAVAC || !LIB) {
    console.error('JAVA (a JDK 11 java), JAVAC and LIB (the service WEB-INF/lib) are needed');
    process.exit(2);
  }
  const dir = mkdtempSync(path.join(tmpdir(), 'record-decoding-'));
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  const classpath = [path.join(LIB, '*'), dir].join(path.delimiter);
  execFileSync(JAVAC, [
    '--release',
    '11',
    '-cp',
    classpath,
    '-d',
    dir,
    path.join(HERE, 'fixtures/DecodeProbe.java'),
  ]);
  probe = { java: JAVA, classpath, dir };
  return probe;
}

/** Java's text for each input (DecodeProbe). */
function java(inputs: Input[]): JavaText[] {
  const { java: JAVA, classpath, dir } = compiled();
  const input = path.join(dir, 'cases.txt');
  writeFileSync(input, inputs.map((c) => `${c.charset}\t${c.hex}\n`).join(''));
  const out = execFileSync(JAVA, ['-cp', classpath, 'DecodeProbe', input], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 1 << 30,
  });
  const lines = out.split('\n').filter((line) => line.startsWith('{'));
  if (lines.length !== inputs.length)
    throw new Error(`the probe answered ${String(lines.length)} of ${String(inputs.length)}`);
  return lines.map((line, at) => {
    const view = JSON.parse(line) as {
      unsupported?: true;
      string: string;
      stream: string;
      spring: string;
    };
    if (view.unsupported) return null;
    // Both streams are InputStreamReaders, which node takes as one.
    if (view.spring !== view.stream)
      throw new Error(`IOUtils and StreamUtils differ on ${JSON.stringify(inputs[at])}`);
    return view.string === view.stream
      ? { string: view.string }
      : { string: view.string, stream: view.stream };
  });
}

const unitsOf = (text: string) => {
  let hex = '';
  for (let at = 0; at < text.length; at += 1)
    hex += text.charCodeAt(at).toString(16).padStart(4, '0');
  return hex;
};

/** Node's text for an input in the probe's terms; `unreadable` where node refuses it. */
function nodeText(input: Input): JavaText | 'unreadable' {
  const bytes = Buffer.from(input.hex, 'hex');
  const string = javaDecode(bytes, input.charset);
  if (string === undefined) return 'unreadable';
  if (string === null) return null;
  const stream = plainText(bytes, `text/plain;charset=${input.charset}`);
  if (stream === undefined) return 'unreadable';
  return stream === string
    ? { string: unitsOf(string) }
    : { string: unitsOf(string), stream: unitsOf(stream) };
}

const same = (node: JavaText | 'unreadable', java: JavaText | undefined) =>
  node === 'unreadable' || JSON.stringify(node) === JSON.stringify(java);

/**
 * The JDK's text for every input of a kind (DecodeProbe --enumerate), in
 * order: as `new String` reads it, and as a stream does.
 */
function enumerate(charset: string, kind: string): { string: string; stream: string }[] {
  const { java: JAVA, classpath } = compiled();
  const out = execFileSync(JAVA, ['-cp', classpath, 'DecodeProbe', '--enumerate', charset, kind], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 1 << 30,
  });
  return out
    .split('\n')
    .slice(0, -1)
    .map((line) => {
      const [string = '', stream = string] = line.split('\t');
      return { string, stream };
    });
}

/** Whether units in hexadecimal hold U+FFFD. */
const replaced = (units: string) => {
  for (let at = 0; at < units.length; at += 4) if (units.startsWith('fffd', at)) return true;
  return false;
};

/** The multi-byte charsets TextDecoder reads as well as the JDK (by a name or alias), and its name. */
function multibyteCharsets(): { name: string; decoder: string }[] {
  const { charsets } = JSON.parse(
    readFileSync(path.join(HERE, '../java-compat/charset-snapshot.json'), 'utf8')
  ) as { charsets: { name: string; aliases: string[]; table?: string }[] };
  return charsets.flatMap((charset) => {
    if (charset.table) return [];
    for (const name of [charset.name, ...charset.aliases]) {
      let encoding: string;
      try {
        encoding = new TextDecoder(name).encoding;
      } catch {
        continue;
      }
      // The UTF family node reads by the JDK's rules; ISO-2022-JP keeps a
      // state from escape to escape, so is read only as ASCII (readerFor).
      if (encoding.startsWith('utf-') || encoding === 'replacement' || encoding === 'iso-2022-jp')
        return [];
      return [{ name: charset.name, decoder: name }];
    }
    return [];
  });
}

/** The longer kinds of sequence each decoder has, by TextDecoder's encoding: EUC-JP's 8F, GB18030's four bytes. */
const LONGER: Record<string, Kind[]> = { 'euc-jp': ['3-8f'], gb18030: ['3-gb', '4-gb'] };

/** Runs over sorted keys: the gap from the last run's end, then the run's length. */
function runs(keys: number[]): number[] {
  const out: number[] = [];
  let end = 0;
  for (let at = 0; at < keys.length;) {
    const start = keys[at] as number;
    let length = 1;
    while (keys[at + length] === start + length) length += 1;
    out.push(start - end, length);
    end = start + length;
    at += length;
  }
  return out;
}

/** A text's units' SHA-256, its first 12 digits: what the fixture keeps of the JDK's longer answers. */
const sha = (units: string) => createHash('sha256').update(units).digest('hex').slice(0, 12);

/** A sequence's three readings: the JDK's `new String` and stream, and TextDecoder's (`node`). */
interface Readings {
  string: string;
  stream: string;
  node: string;
}
const alike = (r: Readings) => r.string === r.stream && r.stream === r.node;
const allReplaced = (r: Readings) => replaced(r.string) && replaced(r.stream) && replaced(r.node);

/** How the readings of a sequence differ, or undefined where they agree. */
function howDiffer(r: Readings): string | undefined {
  if (alike(r)) return undefined;
  if (r.string !== r.stream) return 'string and stream';
  if (!replaced(r.string) && !replaced(r.node)) return 'mapped otherwise';
  if (!replaced(r.string)) return 'the JDK only';
  if (!replaced(r.node)) return 'TextDecoder only';
  return 'malformed, replaced otherwise';
}

/** The keys a unit list's runs hold (java-compat's java-multibyte.ts). */
function keysOf(list: number[]): number[] {
  const keys: number[] = [];
  let key = 0;
  for (let at = 0; at + 1 < list.length; at += 2) {
    key += list[at] as number;
    for (const end = key + (list[at + 1] as number); key < end; key += 1) keys.push(key);
  }
  return keys;
}

/** Random bodies per charset, and their seed: a few thousand in all. */
const SAMPLES = 300;

/**
 * `multibyte`: every byte, every two bytes, and each charset's longer forms
 * (EUC-JP's 8F and any two bytes, 65,536; GB18030's three- and four-byte
 * ranges, 158,760 and 1,587,600), each read by the JDK (`new String` and a
 * stream) and by TextDecoder. Writes the singles and units both read alike
 * (charset-multibyte.json, for java-multibyte.ts), every sequence where the
 * readings differ with the JDK's text (fixtures/java-multibyte-differences.json.gz),
 * and the JDK's text, as a SHA-256, for one body of every single and unit
 * and for random bodies (multibyte-samples.ts; fixtures/java-multibyte.json).
 */
function recordMultibyte() {
  const data: Record<
    string,
    { decoder: string; singles: string; units: Record<string, number[]> }
  > = {};
  const differences: Record<string, unknown> = {};
  const report: string[] = [];
  for (const { name, decoder } of multibyteCharsets()) {
    const td = new TextDecoder(decoder);
    const kinds: Kind[] = ['1', '2', ...(LONGER[td.encoding] ?? [])];
    const read = new Map<string, Readings[]>();
    for (const kind of kinds) {
      const jdk = enumerate(name, kind);
      if (jdk.length !== KINDS[kind])
        throw new Error(`${name} ${kind}: the probe answered ${String(jdk.length)}`);
      read.set(
        kind,
        jdk.map((java, at) => ({
          ...java,
          node: unitsOf(td.decode(Uint8Array.from(kindBytes(kind, at)))),
        }))
      );
    }
    const reading = (kind: string, at: number) => {
      const found = read.get(kind)?.[at];
      if (!found) throw new Error(`${name}: no reading ${kind} ${String(at)}`);
      return found;
    };
    // A single: read alone alike, and whatever byte follows, its text then that byte's.
    const singles: number[] = [];
    for (let b1 = 0; b1 < 256; b1 += 1) {
      const alone = reading('1', b1);
      let free = alike(alone);
      for (let b2 = 0; free && b2 < 256; b2 += 1) {
        const pair = reading('2', (b1 << 8) | b2);
        const after = reading('1', b2);
        free =
          pair.string === alone.string + after.string &&
          pair.stream === alone.stream + after.stream &&
          pair.node === alone.node + after.node;
      }
      if (free) singles.push(b1);
    }
    // A unit: read alike, with no U+FFFD, and every shorter start of it
    // replaced by every reader, so no reader takes a part of it for a character.
    const unit = (r: Readings, starts: Readings[]) =>
      alike(r) && !replaced(r.string) && starts.every(allReplaced);
    const units: Record<string, number[]> = {};
    const twos: number[] = [];
    for (let key = 0; key < 0x10000; key += 1)
      if (!singles.includes(key >> 8) && unit(reading('2', key), [reading('1', key >> 8)]))
        twos.push(key);
    units['2'] = runs(twos);
    if (read.has('3-8f')) {
      const keys: number[] = [];
      for (let key = 0; key < 0x10000; key += 1)
        if (unit(reading('3-8f', key), [reading('1', 0x8f), reading('2', 0x8f00 | (key >> 8))]))
          keys.push(key);
      units['3'] = runs(keys);
    }
    if (read.has('4-gb')) {
      const keys: number[] = [];
      for (let key = 0; key < 126 * 10 * 126 * 10; key += 1) {
        const [b1, b2] = unitBytes(4, key) as [number, number];
        if (
          unit(reading('4-gb', key), [
            reading('1', b1),
            reading('2', (b1 << 8) | b2),
            reading('3-gb', Math.floor(key / 10)),
          ])
        )
          keys.push(key);
      }
      units['4'] = runs(keys);
    }
    let bits = '';
    for (let at = 0; at < 32; at += 1) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit += 1) if (singles.includes(at * 8 + bit)) byte |= 1 << bit;
      bits += byte.toString(16).padStart(2, '0');
    }
    data[name] = { decoder, singles: bits, units };

    // Every sequence the readings differ on, by kind and how, as runs over
    // its place in the kind; the JDK's text where it has no U+FFFD.
    const tally: Record<string, number> = {};
    let total = 0;
    const byKind: Record<string, Record<string, number[]>> = {};
    const texts: Record<string, string | [string, string]> = {};
    for (const kind of kinds) {
      const found: Record<string, number[]> = {};
      for (let at = 0; at < KINDS[kind]; at += 1) {
        const bytes = kindBytes(kind, at);
        const r = reading(kind, at);
        const how = howDiffer(r);
        if (how) {
          total += 1;
          tally[how] = (tally[how] ?? 0) + 1;
          (found[how] ??= []).push(at);
          if (!replaced(r.string) || !replaced(r.stream))
            texts[h(...bytes)] = r.stream === r.string ? r.string : [r.string, r.stream];
        }
      }
      byKind[kind] = Object.fromEntries(
        Object.entries(found).map(([how, list]) => [how, runs(list)])
      );
    }
    differences[name] = { kinds: byKind, java: texts };
    const kept = Object.entries(units).reduce((sum, [, list]) => sum + keysOf(list).length, 0);
    report.push(
      `${name} (${td.encoding}): ${String(singles.length)} singles, ${String(kept)} units read; ${String(total)} sequences differ ${JSON.stringify(tally)}`
    );
  }
  writeFileSync(
    MULTIBYTE_DATA,
    `${JSON.stringify(
      {
        about:
          'record-decoding.ts multibyte: the bytes (singles) and units each JDK 11 charset and TextDecoder read alike (java-multibyte.ts)',
        icu: process.versions['icu'],
        charsets: data,
      },
      null,
      1
    )}\n`
  );
  writeFileSync(
    MULTIBYTE_DIFFERENCES,
    gzipSync(`${JSON.stringify({ probe: 'fixtures/DecodeProbe.java', charsets: differences })}\n`, {
      level: 9,
    })
  );

  // One body of every single and unit per charset, and random bodies: the JDK's text, as hashes.
  const bodies: { charset: string; bytes: Buffer }[] = [];
  const samples: Record<string, { seed: number; inputs: string }> = {};
  Object.entries(data).forEach(([name, { singles, units }], index) => {
    const every: number[] = [];
    for (let byte = 0; byte < 256; byte += 1)
      if (
        (Number.parseInt(singles.slice(2 * (byte >> 3), 2 * (byte >> 3) + 2), 16) >> (byte & 7)) &
        1
      )
        every.push(byte);
    for (const [length, list] of Object.entries(units))
      for (const key of keysOf(list)) every.push(...unitBytes(Number(length) as 2 | 3 | 4, key));
    bodies.push({ charset: name, bytes: Buffer.from(every) });
    const seed = 1000 + index;
    const drawn = multibyteSamples(name, SAMPLES, seed);
    samples[name] = { seed, inputs: samplesHash(drawn) };
    for (const sample of drawn) bodies.push({ charset: name, bytes: sample.bytes });
  });
  const answers = java(bodies.map((b) => ({ charset: b.charset, hex: b.bytes.toString('hex') })));
  // Each answer as its hash, and the stream's after a `/` where it differs.
  const hashes = new Map<string, string[]>();
  bodies.forEach((body, at) => {
    const answer = answers[at];
    if (!answer) throw new Error(`no answer for ${body.charset}`);
    const list = hashes.get(body.charset) ?? [];
    list.push(
      answer.stream === undefined
        ? sha(answer.string)
        : `${sha(answer.string)}/${sha(answer.stream)}`
    );
    hashes.set(body.charset, list);
  });
  const charsets = Object.fromEntries(
    Object.entries(samples).map(([name, { seed, inputs }]) => {
      const [every, ...drawn] = hashes.get(name) ?? [];
      return [name, { every, seed, inputs, java: drawn.join(' ') }];
    })
  );
  writeFileSync(
    MULTIBYTE_FIXTURE,
    `${JSON.stringify({ probe: 'fixtures/DecodeProbe.java', samples: SAMPLES, charsets })}\n`
  );
  for (const line of report) console.log(line);
}

const [mode, countText = '5000', seedText = '1'] = process.argv.slice(2);
if (mode === 'record') {
  const labelled = java(LABELLED);
  const cases = LABELLED.map((c, at) => ({ ...c, java: labelled[at] }));
  writeFileSync(OUT, `${JSON.stringify({ probe: 'fixtures/DecodeProbe.java', cases }, null, 1)}\n`);
  const short = shortInputs();
  const shortJava = java(short);
  writeFileSync(
    SHORT,
    gzipSync(
      short.map((c, at) => `${JSON.stringify([c.charset, c.hex, shortJava[at]])}\n`).join('')
    )
  );
  const all = [...cases, ...short.map((c, at) => ({ ...c, label: c.hex, java: shortJava[at] }))];
  const split = all.filter((c) => !same(nodeText(c), c.java));
  console.log(
    `${OUT}: ${String(cases.length)} cases; ${SHORT}: ${String(short.length)}; ${String(split.length)} split`
  );
  for (const c of split.slice(0, 40)) console.log(JSON.stringify({ ...c, node: nodeText(c) }));
} else if (mode === 'fuzz') {
  const next = random(Number(seedText));
  const { charsets } = JSON.parse(
    readFileSync(path.join(HERE, '../java-compat/charset-snapshot.json'), 'utf8')
  ) as { charsets: { name: string }[] };
  const names = charsets.map((c) => c.name);
  const favoured = ['UTF-8', 'UTF-16', 'UTF-16BE', 'UTF-16LE', 'x-UTF-16LE-BOM', 'UTF-32'];
  const bytesOf = () => {
    const length = Math.floor(next() * 14);
    const bias = [
      0x00, 0x0a, 0x41, 0x80, 0xa0, 0xbf, 0xc3, 0xd8, 0xdc, 0xe0, 0xed, 0xf0, 0xfe, 0xff,
    ];
    return Array.from({ length }, () =>
      next() < 0.5 ? (bias[Math.floor(next() * bias.length)] as number) : Math.floor(next() * 256)
    );
  };
  const inputs: Input[] = Array.from({ length: Number(countText) }, () => {
    const pool = next() < 0.5 ? favoured : names;
    return { charset: pool[Math.floor(next() * pool.length)] as string, hex: h(...bytesOf()) };
  });
  const views = java(inputs);
  let split = 0;
  let unreadable = 0;
  const byCharset = new Map<string, number>();
  inputs.forEach((c, at) => {
    const node = nodeText(c);
    if (node === 'unreadable') {
      unreadable += 1;
      return;
    }
    if (same(node, views[at])) return;
    split += 1;
    byCharset.set(c.charset, (byCharset.get(c.charset) ?? 0) + 1);
    if (split <= 20) console.log(JSON.stringify({ ...c, java: views[at], node }));
  });
  for (const [charset, count] of byCharset) console.log(`${String(count).padStart(6)}  ${charset}`);
  console.log(
    `${String(inputs.length)} inputs (seed ${seedText}): ${String(split)} split, ${String(unreadable)} node refused as unreadable`
  );
} else if (mode === 'multibyte') {
  recordMultibyte();
} else {
  console.error('record, multibyte, or fuzz <count> [seed]');
  process.exit(2);
}
