// @vitest-environment node
//
// Bytes decoded as the Java ContentService decodes them (spec 033 T024's
// fourth review): every case in fixtures/java-decoding.json and
// fixtures/java-decoding-short.jsonl.gz, each with the text JDK 11 gave
// (fixtures/DecodeProbe.java, recorded by record-decoding.ts, which also
// runs the differential fuzz): as `new String` reads it (a form field,
// javaDecode) and as an InputStreamReader does (a text/plain body,
// plainText; an uploaded file, javaUtf8).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import type * as Charsets from '../java-compat/java-charsets.ts';
import type * as SpringText from '../java-compat/spring-text.ts';
import { javaUtf8 } from '../java-compat/java-decoding.ts';
import {
  type Kind,
  kindBytes,
  multibyteSamples,
  samplesHash,
  unitBytes,
} from './multibyte-samples.ts';
import { javaDecode } from '../java-compat/java-charsets.ts';
import { plainText } from '../java-compat/spring-text.ts';

type JavaText = { string: string; stream?: string } | null;
interface Case {
  label: string;
  charset: string;
  hex: string;
  java: JavaText;
}

const labelled = (
  JSON.parse(readFileSync(new URL('fixtures/java-decoding.json', import.meta.url), 'utf8')) as {
    cases: Case[];
  }
).cases;
const short = gunzipSync(
  readFileSync(new URL('fixtures/java-decoding-short.jsonl.gz', import.meta.url))
)
  .toString('utf8')
  .split('\n')
  .filter((line) => line !== '')
  .map((line) => {
    const [charset, hex, java] = JSON.parse(line) as [string, string, JavaText];
    return { label: hex, charset, hex, java };
  });

const units = (text: string | null | undefined) => {
  if (text == null) return text;
  let hex = '';
  for (let at = 0; at < text.length; at += 1)
    hex += text.charCodeAt(at).toString(16).padStart(4, '0');
  return hex;
};

/** Node's text in the probe's terms: `new String`'s, a stream's where it differs; `unreadable` for node's own 415. */
function nodeText(c: Case): JavaText | 'unreadable' {
  const bytes = Buffer.from(c.hex, 'hex');
  const string = javaDecode(bytes, c.charset);
  if (string === undefined) return 'unreadable';
  if (string === null) return null;
  const stream = plainText(bytes, `text/plain;charset=${c.charset}`);
  if (stream === undefined) return 'unreadable';
  return stream === string
    ? { string: units(string) as string }
    : { string: units(string) as string, stream: units(stream) as string };
}

/** The UTF family, which node always reads, exactly. */
const EXACT = /^(UTF-8|UTF-16(BE|LE)?|x-UTF-16LE-BOM|UTF-32(BE|LE)?)$/i;

describe('bytes decoded as JDK 11 decodes them (DecodeProbe)', () => {
  it('holds the cases the review raised', () => {
    const byLabel = new Map(labelled.map((c) => [c.label, c]));
    // ED A0 80 and the like: one U+FFFD each, where Node's decoder makes three.
    expect(byLabel.get('UTF-8: an encoded high surrogate')?.java).toEqual({ string: 'fffd' });
    expect(byLabel.get('UTF-8: an encoded pair')?.java).toEqual({ string: 'fffdfffd' });
    // A high surrogate and a unit that is not low: one U+FFFD for both.
    expect(byLabel.get("UTF-16: the review's high surrogate then another unit")?.java).toEqual({
      string: 'fffd',
    });
    expect(byLabel.get("EUC-KR: the review's file name")?.java).toEqual({ string: '006bfffd' });
    expect(short.length).toBeGreaterThan(30_000);
  });

  it.each(labelled.map((c) => [c.label, c] as const))('%s', (_, c) => {
    const node = nodeText(c);
    if (EXACT.test(c.charset)) expect(node).toEqual(c.java);
    // Past ASCII in a multi-byte charset node refuses (its own 415); else Java's text.
    else if (node !== 'unreadable') expect(node).toEqual(c.java);
    else
      expect(
        Buffer.from(c.hex, 'hex').some(
          (byte) => !(byte >= 0x20 && byte <= 0x7e) && ![9, 10, 13].includes(byte)
        )
      ).toBe(true);
  });

  it('reads every short sequence of the bytes and units decoders split on as Java does', () => {
    const split = short.filter((c) => JSON.stringify(nodeText(c)) !== JSON.stringify(c.java));
    expect(split.slice(0, 5)).toEqual([]);
  });

  it('reads an uploaded file as IOUtils.toString does (javaUtf8), well-formed or not', () => {
    for (const c of [...labelled, ...short].filter((each) => each.charset === 'UTF-8'))
      expect([c.label, units(javaUtf8(Buffer.from(c.hex, 'hex')))]).toEqual([
        c.label,
        c.java?.stream ?? c.java?.string,
      ]);
  });

  it('reads a multi-byte charset where TextDecoder reads as the JDK does, and refuses the rest', () => {
    // The fifth review's body: Java reads it, so node must.
    expect(
      plainText(
        Buffer.concat([Buffer.from('R-HSA-69620,'), Buffer.from('c4e3bac3', 'hex')]),
        'text/plain;charset=GBK'
      )
    ).toBe('R-HSA-69620,\u4f60\u597d');
    expect(javaDecode(Buffer.from([0xd6, 0xd0]), 'GBK')).toBe('\u4e2d');
    expect(plainText(Buffer.from([0x82, 0xa0]), 'text/plain;charset=Shift_JIS')).toBe('\u3042');
    // 80: U+FFFD to the JDK, U+20AC to TextDecoder.
    expect(javaDecode(Buffer.from([0x41, 0x80]), 'GBK')).toBeUndefined();
    // A lead at the end, which TextDecoder reads as UHC's.
    expect(javaDecode(Buffer.from([0x6b, 0x94]), 'EUC-KR')).toBeUndefined();
    expect(javaDecode(Buffer.from('name x', 'latin1'), 'Big5')).toBe('name x');
    // A lead other than 8F before a three-byte unit's last two: not a unit (the JDK: two U+FFFD).
    expect(javaDecode(Buffer.from('adb0a1', 'hex'), 'EUC-JP')).toBeUndefined();
    expect(javaDecode(Buffer.from('8fb0a1', 'hex'), 'EUC-JP')).toBe('\u4e02');
    // Stateful: ASCII only, as before.
    expect(javaDecode(Buffer.from('1b2442242a1b2842', 'hex'), 'ISO-2022-JP')).toBeUndefined();
  });
});

/** A text's units' SHA-256, its first 12 digits, as record-decoding.ts keeps the JDK's. */
const hashOf = (text: string) =>
  createHash('sha256')
    .update(units(text) ?? '')
    .digest('hex')
    .slice(0, 12);

describe('the multi-byte charsets TextDecoder also reads (java-multibyte.ts)', () => {
  it('refuses past ASCII, and still reads ASCII, under another ICU than the one recorded', async () => {
    const icu = Object.getOwnPropertyDescriptor(process.versions, 'icu');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    Object.defineProperty(process.versions, 'icu', { ...icu, value: '0.0' });
    try {
      vi.resetModules();
      const fresh: typeof Charsets = await import('../java-compat/java-charsets.ts');
      const freshText: typeof SpringText = await import('../java-compat/spring-text.ts');
      expect(fresh.javaDecode(Buffer.from([0xd6, 0xd0]), 'GBK')).toBeUndefined();
      expect(
        freshText.plainText(Buffer.from('c4e3', 'hex'), 'text/plain;charset=GBK')
      ).toBeUndefined();
      expect(fresh.javaDecode(Buffer.from('R-HSA-1'), 'GBK')).toBe('R-HSA-1');
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      if (icu) Object.defineProperty(process.versions, 'icu', icu);
      warn.mockRestore();
      vi.resetModules();
    }
  });

  const data = (
    JSON.parse(
      readFileSync(new URL('../java-compat/charset-multibyte.json', import.meta.url), 'utf8')
    ) as {
      charsets: Record<string, { singles: string; units: Record<string, number[]> }>;
    }
  ).charsets;
  const recorded = JSON.parse(
    readFileSync(new URL('fixtures/java-multibyte.json', import.meta.url), 'utf8')
  ) as {
    samples: number;
    charsets: Record<string, { every: string; seed: number; inputs: string; java: string }>;
  };
  const differences = (
    JSON.parse(
      gunzipSync(
        readFileSync(new URL('fixtures/java-multibyte-differences.json.gz', import.meta.url))
      ).toString('utf8')
    ) as {
      charsets: Record<
        string,
        {
          kinds: Record<string, Record<string, number[]>>;
          java: Record<string, string | [string, string]>;
        }
      >;
    }
  ).charsets;
  const NAMES = [
    'Big5',
    'Big5-HKSCS',
    'EUC-JP',
    'EUC-KR',
    'GB18030',
    'GB2312',
    'GBK',
    'Shift_JIS',
    'windows-31j',
    'x-windows-949',
  ];
  /** The keys a list of runs holds. */
  const keysOf = (list: number[]) => {
    const keys: number[] = [];
    let key = 0;
    for (let at = 0; at + 1 < list.length; at += 2) {
      key += list[at] as number;
      for (const end = key + (list[at + 1] as number); key < end; key += 1) keys.push(key);
    }
    return keys;
  };
  /** Node's two readings: `new String`'s (javaDecode) and a stream's (plainText). */
  const read = (bytes: Buffer, charset: string) => ({
    string: javaDecode(bytes, charset),
    stream: plainText(bytes, `text/plain;charset=${charset}`),
  });

  it('holds every charset the JDK and TextDecoder both read but the UTF family and ISO-2022-JP', () => {
    expect(Object.keys(data).sort()).toEqual(NAMES);
    expect(Object.keys(recorded.charsets).sort()).toEqual(NAMES);
    expect(Object.keys(differences).sort()).toEqual(NAMES);
  });

  it.each(NAMES)(
    'reads a body of every byte and unit %s reads alike as the JDK does',
    (charset) => {
      const { singles, units } = data[charset] as {
        singles: string;
        units: Record<string, number[]>;
      };
      const every: number[] = [];
      for (let byte = 0; byte < 256; byte += 1)
        if (
          (Number.parseInt(singles.slice(2 * (byte >> 3), 2 * (byte >> 3) + 2), 16) >> (byte & 7)) &
          1
        )
          every.push(byte);
      for (const [length, list] of Object.entries(units))
        for (const key of keysOf(list)) every.push(...unitBytes(Number(length) as 2 | 3 | 4, key));
      const { string, stream } = read(Buffer.from(every), charset);
      const [java, javaStream = java] = recorded.charsets[charset]?.every.split('/') ?? [];
      expect(string).toBeDefined();
      expect([hashOf(string ?? ''), hashOf(stream ?? '')]).toEqual([java, javaStream]);
    }
  );

  it.each(NAMES)(
    'refuses, or reads as the JDK does, every sequence %s and TextDecoder read otherwise',
    (charset) => {
      const { kinds, java } = differences[charset] ?? { kinds: {}, java: {} };
      let walked = 0;
      for (const [kind, hows] of Object.entries(kinds))
        for (const list of Object.values(hows))
          for (const at of keysOf(list)) {
            const bytes = Buffer.from(kindBytes(kind as Kind, at));
            const text = java[bytes.toString('hex')];
            const [string, stream = string] = typeof text === 'string' ? [text] : (text ?? []);
            const node = read(bytes, charset);
            walked += 1;
            // Node's text would be TextDecoder's, which is not the JDK's: refused.
            if (node.string !== undefined || node.stream !== undefined)
              expect([bytes.toString('hex'), units(node.string), units(node.stream)]).toEqual([
                bytes.toString('hex'),
                string,
                stream,
              ]);
          }
      expect(walked).toBeGreaterThan(1000);
    }
  );

  it.each(NAMES)(
    'reads %s random bodies, long ones past the stream buffer too, as the JDK does or refuses them',
    (charset) => {
      const {
        seed,
        inputs,
        java: answers,
      } = recorded.charsets[charset] ?? {
        seed: 0,
        inputs: '',
        java: '',
      };
      const samples = answers.split(' ').map((answer) => answer.split('/'));
      const drawn = multibyteSamples(charset, recorded.samples, seed);
      // The same bodies the JDK read.
      expect(samplesHash(drawn)).toBe(inputs);
      expect(drawn).toHaveLength(samples.length);
      let read = 0;
      let long = 0;
      drawn.forEach(({ bytes, clean }, at) => {
        const [java, javaStream = java] = samples[at] ?? [];
        const string = javaDecode(bytes, charset);
        const stream = plainText(bytes, `text/plain;charset=${charset}`);
        // Both readings or neither.
        expect(string === undefined).toBe(stream === undefined);
        if (clean) expect(string).toBeDefined();
        if (string == null || stream === undefined) return;
        read += 1;
        if (bytes.length > 8192) long += 1;
        expect([at, hashOf(string), hashOf(stream)]).toEqual([at, java, javaStream]);
      });
      expect(read).toBeGreaterThan(samples.length / 2);
      expect(long).toBeGreaterThan(5);
    }
  );
});

describe('a 50 MB text, the most an upload may hold', () => {
  const MB50 = 50 * 1024 * 1024;
  /**
   * Decoded on a worker whose heap is `heapMb`, as an upload's is bounded:
   * how long it took, or that the heap ran out. The bytes are made there,
   * outside the heap, so only the decoding's own strings count.
   */
  const decodedOn = (heapMb: number, code: string) =>
    new Promise<{ ms: number; length: number } | 'out of memory'>((resolve, reject) => {
      const worker = new Worker(
        `
        const { parentPort } = require('node:worker_threads');
        (async () => {
          const { javaDecode } = await import(${JSON.stringify(new URL('../java-compat/java-charsets.ts', import.meta.url).href)});
          const { plainText } = await import(${JSON.stringify(new URL('../java-compat/spring-text.ts', import.meta.url).href)});
          const { javaUtf8 } = await import(${JSON.stringify(new URL('../java-compat/java-decoding.ts', import.meta.url).href)});
          const { readForm } = await import(${JSON.stringify(new URL('../java-compat/multipart.ts', import.meta.url).href)});
          const MB50 = ${String(MB50)};
          const started = performance.now();
          const length = ${code};
          parentPort.postMessage({ ms: performance.now() - started, length });
        })();
        `,
        { eval: true, resourceLimits: { maxOldGenerationSizeMb: heapMb } }
      );
      worker.once('message', resolve);
      worker.once('error', (error: Error & { code?: string }) =>
        error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? resolve('out of memory') : reject(error)
      );
    });

  /** A form whose `name` field is ~50 MB of `fill`, its part's type `type`, and no file. */
  const nameForm = (fill: string, type: string) => `(() => {
    const head = Buffer.from('--B\\r\\nContent-Disposition: form-data; name="name"\\r\\n${type}\\r\\n');
    const tail = Buffer.from('\\r\\n--B--\\r\\n');
    const unit = Buffer.from(${JSON.stringify(fill)}, 'hex');
    const body = Buffer.concat([head, Buffer.alloc(Math.floor(MB50 / unit.length) * unit.length, unit), tail]);
    const read = readForm(body, 'multipart/form-data; boundary=B', ['name']);
    return read.form.fields.get('name')[0].length;
  })()`;

  // The review's case: 49 MB of ASCII ran a 1,664 MB worker out of heap
  // after 18.7 s, built a character at a time. The budget: 5 s on a
  // worker of 512 MB, a third of an upload's.
  const BUDGET_MS = 5_000;
  const HEAP_MB = 512;

  it.each([
    ['ASCII in UTF-8', '41', ''],
    ['malformed UTF-8, read the JDK’s way', '41eda080', ''],
    ['UTF-16', '0041', 'Content-Type: text/plain; charset=UTF-16\\r\\n'],
    ['ISO-8859-1, by its table', 'e9', 'Content-Type: text/plain; charset=ISO-8859-1\\r\\n'],
  ])(
    'reads a `name` field of 50 MB of %s within the budget',
    async (_, fill, type) => {
      const done = await decodedOn(HEAP_MB, nameForm(fill, type));
      expect(done).not.toBe('out of memory');
      expect(done).toMatchObject({ length: expect.any(Number) as number });
      if (done !== 'out of memory') expect(done.ms).toBeLessThan(BUDGET_MS);
    },
    120_000
  );

  it.each([
    ['UTF-8, malformed', `javaUtf8(Buffer.alloc(MB50, Buffer.from('41eda080', 'hex'))).length`],
    [
      'UTF-16 as a stream',
      `plainText(Buffer.alloc(MB50, Buffer.from('d83dde00', 'hex')), 'text/plain;charset=UTF-16').length`,
    ],
    ['UTF-32', `javaDecode(Buffer.alloc(MB50, Buffer.from('00000041', 'hex')), 'UTF-32').length`],
    [
      'CESU-8',
      `javaDecode(Buffer.alloc(MB50 - (MB50 % 3), Buffer.from('41c3a9', 'hex')), 'CESU-8').length`,
    ],
    ['a shifting charset of ASCII', `javaDecode(Buffer.alloc(MB50, 'a'), 'GBK').length`],
    [
      'GBK past ASCII, walked then read by TextDecoder',
      `plainText(Buffer.alloc(MB50, Buffer.from('d6d041', 'hex')), 'text/plain;charset=GBK').length`,
    ],
    [
      "GB18030's four-byte characters",
      `javaDecode(Buffer.alloc(MB50, Buffer.from('81308130', 'hex')), 'GB18030').length`,
    ],
  ])(
    'decodes 50 MB of %s within the budget',
    async (_, code) => {
      const done = await decodedOn(HEAP_MB, code);
      expect(done).not.toBe('out of memory');
      if (done !== 'out of memory') expect(done.ms).toBeLessThan(BUDGET_MS);
    },
    120_000
  );
});
