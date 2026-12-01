// @vitest-environment node
//
// Bytes decoded as the Java ContentService decodes them (spec 033 T024's
// fourth review): every case in fixtures/java-decoding.json and
// fixtures/java-decoding-short.jsonl.gz, each with the text JDK 11 gave
// (fixtures/DecodeProbe.java, recorded by record-decoding.ts, which also
// runs the differential fuzz): as `new String` reads it (a form field,
// javaDecode) and as an InputStreamReader does (a text/plain body,
// plainText; an uploaded file, javaUtf8).
import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { javaDecode, plainText } from './body.ts';
import { javaUtf8 } from './java-text.ts';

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

  it('refuses past ASCII in a multi-byte charset Node cannot read as the JDK does, and reads ASCII', () => {
    expect(javaDecode(Buffer.from([0xd6, 0xd0]), 'GBK')).toBeUndefined();
    expect(javaDecode(Buffer.from([0x6b, 0x94]), 'EUC-KR')).toBeUndefined();
    expect(plainText(Buffer.from([0x82, 0xa0]), 'text/plain;charset=Shift_JIS')).toBeUndefined();
    expect(javaDecode(Buffer.from('name x', 'latin1'), 'Big5')).toBe('name x');
  });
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
          const { javaDecode, plainText } = await import(${JSON.stringify(new URL('body.ts', import.meta.url).href)});
          const { javaUtf8 } = await import(${JSON.stringify(new URL('java-text.ts', import.meta.url).href)});
          const { readForm } = await import(${JSON.stringify(new URL('multipart.ts', import.meta.url).href)});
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
    const read = readForm(body, 'multipart/form-data; boundary=B');
    return read.form.names[0].length;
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
