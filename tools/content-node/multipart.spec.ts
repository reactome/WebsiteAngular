// @vitest-environment node
//
// The multipart reader (java-compat's multipart.ts) against the Java ContentService's own
// multipart resolver (spec 033 T024): every case in
// fixtures/multipart-java.json, each with the verdict
// fixtures/MultipartProbe.java gave on the deployed libraries, recorded by
// record-multipart.ts, which also runs the differential fuzz.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { multipartBoundary, readForm, readMultipart } from '../java-compat/multipart.ts';
import { type ProbeView, nodeView } from './multipart-java-view.ts';

const recorded = JSON.parse(
  readFileSync(new URL('fixtures/multipart-java.json', import.meta.url), 'utf8')
) as {
  cases: { label: string; type: string; query: string | null; body: string; java: ProbeView }[];
};

describe('a multipart body, as the Java service’s multipart resolver reads it', () => {
  it('holds the cases a review has raised', () => {
    const labels = recorded.cases.map((c) => c.label);
    for (const label of [
      'a tab in a filename* value',
      'a header name among blanks and tabs',
      'a quoted boundary holding =',
      'a non-ASCII boundary, one byte',
      'a part whose headers pass 10,240 bytes',
      'LF alone after the first delimiter',
      'name* alone',
      'an escaped quote',
      'an unescaped quote inside a value',
      'text after a closing quote',
      'blanks inside an unquoted value',
      'no ; between parameters',
      'a folded Content-Disposition',
      'the boundary given twice, the last taken',
    ])
      expect(labels).toContain(label);
    expect(recorded.cases.length).toBeGreaterThan(100);
  });

  it.each(recorded.cases.map((c) => [c.label, c] as const))('%s', (_, c) => {
    const node = nodeView(c.type, c.query, Buffer.from(c.body, 'base64'));
    // A charset node cannot read as Java does: node's own 415, declared.
    if (c.label.startsWith('node refuses: ')) expect(node).toBe('unreadable');
    // A type that is not multipart never reaches the resolver.
    else if (!c.java.multipart) expect(node).toMatchObject({ multipart: false });
    else expect(node).toEqual(c.java);
  });

  it('names the first charset it cannot read, an encoded name before a name field', () => {
    const named = (label: string) => {
      const found = recorded.cases.find((c) => c.label === label);
      if (!found) throw new Error(`no case ${label}`);
      return readForm(Buffer.from(found.body, 'base64'), found.type, ['name']);
    };
    // The refusal, and the form beside it with its file: nothing else.
    for (const [label, charset] of [
      ['node refuses: file names in two charsets it cannot read', 'x-Johab'],
      ['node refuses: a name field in GBK and a file name in EUC-KR it cannot read', 'EUC-KR'],
      ['node refuses: a name field in GBK, a byte the JDK reads otherwise', 'GBK'],
    ] as const) {
      const read = named(label);
      expect(Object.keys(read).sort(), label).toEqual(['form', 'unreadable']);
      expect('unreadable' in read && read.unreadable, label).toBe(charset);
      expect('form' in read && read.form.file, label).toBeTruthy();
    }
  });

  describe('the fields asked for', () => {
    const TYPE = 'multipart/form-data; boundary=B';
    const field = (name: string, value: Buffer, charset?: string) =>
      Buffer.concat([
        Buffer.from(
          `--B\r\nContent-Disposition: form-data; name="${name}"\r\n` +
            (charset ? `Content-Type: text/plain; charset=${charset}\r\n` : '') +
            '\r\n'
        ),
        value,
        Buffer.from('\r\n'),
      ]);
    const file = Buffer.from(
      '--B\r\nContent-Disposition: form-data; name="file"; filename="f.txt"\r\n\r\nP00001\r\n'
    );
    const end = Buffer.from('--B--\r\n');
    // Bytes GBK's decoder in the JDK reads otherwise than node can show it does.
    const gbk = Buffer.from([0x81, 0x30]);

    it('decodes only the fields asked for: one not asked for is neither read nor refused', () => {
      const body = Buffer.concat([field('x', gbk, 'GBK'), end]);
      expect(readForm(body, TYPE, ['name'])).toEqual({ form: { fields: new Map(), file: null } });
    });

    it('gives the form with the refusal, the file found and the readable values in order', () => {
      const body = Buffer.concat([
        field('name', Buffer.from('a')),
        field('name', gbk, 'GBK'),
        field('name', Buffer.from('b')),
        file,
        end,
      ]);
      const start = body.indexOf('P00001');
      expect(readForm(body, TYPE, ['name'])).toEqual({
        unreadable: 'GBK',
        form: {
          fields: new Map([['name', ['a', 'b']]]),
          file: { fileName: 'f.txt', start, end: start + 6 },
        },
      });
    });

    it('decodes each field asked for in its own part’s charset', () => {
      const body = Buffer.concat([
        field('name', Buffer.from('é', 'latin1'), 'ISO-8859-1'),
        field('x', Buffer.from('é', 'utf8'), 'UTF-8'),
        end,
      ]);
      expect(readForm(body, TYPE, ['name', 'x'])).toEqual({
        form: {
          fields: new Map([
            ['name', ['é']],
            ['x', ['é']],
          ]),
          file: null,
        },
      });
    });
  });

  it('takes the last boundary, as ISO-8859-1 bytes, `?` past them', () => {
    expect(multipartBoundary('multipart/form-data; boundary=a; boundary=b')).toEqual(
      Buffer.from('b')
    );
    expect(multipartBoundary('multipart/form-data; boundary=a; boundary')).toBeNull();
    expect(multipartBoundary('multipart/form-data; boundary="=?UTF-8?B?4oKs?="')).toEqual(
      Buffer.from('?')
    );
    expect(multipartBoundary('multipart/form-data; boundary=é')).toEqual(Buffer.from([0xe9]));
  });
});

describe('a crafted body of 50 MB, the most an upload may be', () => {
  const MB50 = 50 * 1024 * 1024;
  /** `unit` repeated to 50 MB, then `tail`. */
  const fill = (unit: string, tail: string) => {
    const bytes = Buffer.from(unit, 'latin1');
    const count = Math.floor((MB50 - tail.length) / bytes.length);
    return Buffer.concat([Buffer.alloc(bytes.length * count, bytes), Buffer.from(tail, 'latin1')]);
  };
  const FORM = 'multipart/form-data; boundary=B';
  const part = (headers: string) => `--B\r\n${headers}\r\n\r\n\r\n`;
  const bodies: [label: string, type: string, body: () => Buffer][] = [
    ['empty parts, 4.7 million of them', FORM, () => fill('\r\n--B\r\n\r\n\r\n', '\r\n--B--')],
    // The second review's quadratic trim: blanks around header names.
    [
      'header names among 10 KB of blanks',
      FORM,
      () =>
        fill(part(`${' '.repeat(5050)}Content-Disposition${' '.repeat(5050)}: form-data`), '--B--'),
    ],
    [
      '10 KB of parameters in each part',
      FORM,
      () => fill(part(`Content-Disposition: form-data${'; x=1'.repeat(2030)}`), '--B--'),
    ],
    [
      '10 KB of RFC 2047 words in each file name',
      FORM,
      () =>
        fill(
          part(
            `Content-Disposition: form-data; name="n"; filename="${'=?UTF-8?Q?a?= '.repeat(700)}"`
          ),
          '--B--'
        ),
    ],
    [
      '10 KB of escaped quotes in each value',
      FORM,
      () => fill(part(`Content-Disposition: form-data; name="${'\\"'.repeat(5050)}"`), '--B--'),
    ],
    [
      'folded lines in each part',
      FORM,
      () => fill(part(`Content-Disposition: form-data;${'\r\n x=1;'.repeat(1400)}`), '--B--'),
    ],
    [
      'a delimiter almost matched over and over, a boundary of 4,001 bytes',
      `multipart/form-data; boundary=${'a'.repeat(4000)}b`,
      () =>
        Buffer.concat([
          Buffer.from(`--${'a'.repeat(4000)}b\r\nContent-Disposition: form-data; name="f"\r\n\r\n`),
          Buffer.alloc(MB50, `\r\n--${'a'.repeat(3990)}`),
        ]),
    ],
  ];

  // Wall-clock time, so with room for a loaded machine: a limit of 30 s failed
  // pre-push runs while other work shared the host. The reading it guards
  // against takes hours, so two minutes tells the two apart as surely
  // (the describe allows each case 300 s).
  const LIMIT_MS = 120_000;

  it.each(bodies)('reads %s in time linear in its size', (_, type, make) => {
    const body = make();
    const started = performance.now();
    const read = readForm(body, type, ['name']);
    const took = performance.now() - started;
    expect(read).toBeDefined();
    // Measured at 0.2 to 8 s on the development host; a reading quadratic in
    // the body (the second review's trim took 24 s for 2 MB) takes hours.
    expect(took).toBeLessThan(LIMIT_MS);
  });

  it('reads each part’s headers once, however many delimiters precede them', () => {
    // `--B` over and over: each a delimiter with no line end, so no part.
    const body = Buffer.alloc(MB50, '--B');
    const started = performance.now();
    expect(readMultipart(body, FORM)).toEqual({ read: true });
    // Measured at a millisecond; each part's headers looked for again at
    // every delimiter (16 million of them) takes about six minutes. 15 s is
    // room for a busy machine, and still catches far less than that.
    expect(performance.now() - started).toBeLessThan(15_000);
  });
}, 300_000);
