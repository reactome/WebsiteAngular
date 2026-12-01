/**
 * Node's charset decoding (body.ts's javaDecode, java-text's javaUtf8)
 * against the JDK 11 the Java ContentService runs on (spec 033 T024's fourth
 * review): fixtures/DecodeProbe.java decodes each input as `new String`
 * (a form field: javaDecode), and as commons-io's IOUtils.toString (an
 * uploaded file) and Spring's StreamUtils.copyToString (a text/plain body:
 * plainText), both through an InputStreamReader, which must agree.
 *
 *   JAVA=<a JDK 11 java> JAVAC=<javac> LIB=<the service's WEB-INF/lib> \
 *     node tools/content-node/record-decoding.ts record
 *     node tools/content-node/record-decoding.ts fuzz <count> [seed]
 *
 * `record` writes fixtures/java-decoding.json (the cases below, labelled)
 * and fixtures/java-decoding-short.jsonl.gz (every short sequence of the
 * bytes and UTF-16 units that decoders split on), each with Java's text as
 * `new String` reads it and, where it differs, as a stream reads it, which
 * java-decoding.spec.ts holds node to. `fuzz` decodes
 * `count` random inputs in random charsets of the JVM's through both and
 * prints each that splits them; node refusing a charset it cannot read as
 * Java does (undefined: its own 415) is counted, not a split.
 *
 * WHEN TO RUN IT: `record` after a case is added; `fuzz` after any change
 * to a decoder. Neither sends a request to any service.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { javaDecode, plainText } from './body.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'fixtures/java-decoding.json');
const SHORT = path.join(HERE, 'fixtures/java-decoding-short.jsonl.gz');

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
  ['UTF-32LE', 'a big-endian mark first', h(0, 0, 0xfe, 0xff, 0x41, 0, 0, 0)],
];

/** Multi-byte charsets node does not read past ASCII (readerFor), and what Java makes of them. */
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

/** Java's text for each input (DecodeProbe). */
function java(inputs: Input[]): JavaText[] {
  const { JAVA, JAVAC, LIB } = process.env;
  if (!JAVA || !JAVAC || !LIB) {
    console.error('JAVA (a JDK 11 java), JAVAC and LIB (the service WEB-INF/lib) are needed');
    process.exit(2);
  }
  const dir = mkdtempSync(path.join(tmpdir(), 'record-decoding-'));
  try {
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
    const input = path.join(dir, 'cases.txt');
    writeFileSync(input, inputs.map((c) => `${c.charset}\t${c.hex}\n`).join(''));
    const out = execFileSync(JAVA, ['-cp', classpath, 'DecodeProbe', input], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      maxBuffer: 1 << 28,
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
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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

/** A small seeded generator (mulberry32), so a run can be repeated. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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
    readFileSync(path.join(HERE, 'charset-snapshot.json'), 'utf8')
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
} else {
  console.error('record, or fuzz <count> [seed]');
  process.exit(2);
}
