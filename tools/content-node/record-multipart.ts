/**
 * The multipart reader (java-compat's multipart.ts) against the Java ContentService's own
 * multipart resolver (spec 033 T024): fixtures/MultipartProbe.java, run on
 * JDK 11 with the deployed service's libraries and Tomcat's servlet API,
 * reads each request as WebConfig's CommonsMultipartResolver does.
 *
 *   JAVA=<a JDK 11 java> JAVAC=<javac> LIB=<the service's WEB-INF/lib> \
 *   SERVLET=<Tomcat's servlet-api.jar> \
 *     node tools/content-node/record-multipart.ts record
 *     node tools/content-node/record-multipart.ts fuzz <count> [seed]
 *
 * `record` writes fixtures/multipart-java.json: every case below with
 * Java's verdict, which multipart.spec.ts holds node's reader to. `fuzz`
 * sends `count` random requests (Content-Dispositions, header blocks,
 * boundaries and bodies made from the pieces that have split the two
 * readers before) through both, and prints each that splits them: the
 * differential check, kept beside the probe; nothing is written.
 *
 * WHEN TO RUN IT: `record` after a case is added; `fuzz` after any change
 * to multipart.ts. Neither sends a request to any service.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type ProbeView, nodeView, same } from './multipart-java-view.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'fixtures/multipart-java.json');

/** A request: its Content-Type, query (null for none) and body, each as bytes in a latin1 string. */
interface Case {
  label: string;
  type: string;
  query: string | null;
  body: string;
}

const B = 'XB';
const FORM = `multipart/form-data; boundary=${B}`;
const MIXED = 'multipart/mixed; boundary=XB';
const CONTENT = 'P1\tP2';
/** A body of parts, each its header lines and content, closed by the end delimiter. */
const parts = (...each: [headers: string, content: string][]) =>
  `${each.map(([headers, content]) => `--${B}\r\n${headers}\r\n\r\n${content}\r\n`).join('')}--${B}--\r\n`;
/** A body of one `file` part with these Content-Disposition parameters. */
const fileWith = (parameters: string) =>
  parts([`Content-Disposition: form-data; ${parameters}`, CONTENT]);
/** The start of a part of type multipart/mixed, for the field `f`. */
const MIXED_PART = `--${B}\r\nContent-Disposition: form-data; name="f"\r\nContent-Type: multipart/mixed; boundary=YB\r\n\r\n`;
/** A file part's header lines, padded so that with their CRLFCRLF they are `bytes` long. */
const sizedHeaders = (bytes: number) => {
  const start = `Content-Disposition: form-data; name="file"; filename="h.txt"\r\nX-Long: `;
  return `${start}${'a'.repeat(bytes - start.length - 4)}`;
};
const utf8 = (text: string) => Buffer.from(text, 'utf8').toString('latin1');

/** Every input a review has found splitting the readers, and their neighbours. */
const CASES: Case[] = [
  // The first review's: a tab in a `filename*` value.
  [
    'a tab in a filename* value',
    FORM,
    fileWith(`name="file"; filename="a.txt"; filename*=UTF-8''b\tfilename=evil.txt`),
  ],
  ['filename* alone', FORM, fileWith(`name="file"; filename*=UTF-8''b.txt`)],
  [
    'filename* before filename',
    FORM,
    fileWith(`name="file"; filename*=UTF-8''b.txt; filename="a.txt"`),
  ],
  [
    'filename* in ISO-8859-1',
    FORM,
    fileWith(`name="file"; filename="a.txt"; filename*=ISO-8859-1''b.txt`),
  ],
  ['FileName* in another case', FORM, fileWith(`name="file"; FileName*=UTF-8''b.txt`)],
  // name* and other x* attributes.
  ['name* alone', FORM, fileWith(`name*=UTF-8''file; filename="a.txt"`)],
  ['name and name*', FORM, fileWith(`name="file"; name*=UTF-8''other; filename="a.txt"`)],
  [
    'x* in a charset Java does not have',
    FORM,
    fileWith(`name="file"; foo*=bogus''x; filename="a.txt"`),
  ],
  // Header names padded with blanks and tabs.
  [
    'a header name among blanks and tabs',
    FORM,
    parts([`\t Content-Disposition \t: form-data; name="file"; filename="t.txt"`, CONTENT]),
  ],
  [
    'a header name in upper case',
    FORM,
    parts([`CONTENT-DISPOSITION: form-data; name="file"; filename="u.txt"`, CONTENT]),
  ],
  [
    'two Content-Dispositions, the first read',
    FORM,
    parts([
      `Content-Disposition: form-data; name="file"; filename="1.txt"\r\nContent-Disposition: form-data; name="file"; filename="2.txt"`,
      CONTENT,
    ]),
  ],
  [
    'a header line with no colon',
    FORM,
    parts([
      `Nothing here\r\nContent-Disposition: form-data; name="file"; filename="c.txt"`,
      CONTENT,
    ]),
  ],
  [
    'a lone LF inside the headers',
    FORM,
    parts([`X-A: 1\nContent-Disposition: form-data; name="file"; filename="lf.txt"`, CONTENT]),
  ],
  [
    'a CR inside a header value',
    FORM,
    parts([`Content-Disposition: form-data; name="file"; filename="c\rr.txt"`, CONTENT]),
  ],
  // Boundaries.
  [
    'a quoted boundary holding =',
    'multipart/form-data; boundary="q=1234"',
    fileWith(`name="file"; filename="q.txt"`).replaceAll(`--${B}`, '--q=1234'),
  ],
  [
    'the boundary given twice, the last taken',
    `multipart/form-data; boundary=AA; boundary=${B}`,
    fileWith(`name="file"; filename="d.txt"`),
  ],
  [
    'the boundary given twice, the first taken by a reader that takes the first',
    `multipart/form-data; boundary=${B}; boundary=AA`,
    fileWith(`name="file"; filename="d.txt"`).replaceAll(`--${B}`, '--AA'),
  ],
  [
    'a boundary given again with no value',
    `multipart/form-data; boundary=${B}; boundary`,
    fileWith(`name="file"; filename="d.txt"`),
  ],
  [
    'a non-ASCII boundary, one byte',
    'multipart/form-data; boundary=\u00e9',
    fileWith(`name="file"; filename="e.txt"`).replaceAll(`--${B}`, '--\u00e9'),
  ],
  [
    'a non-ASCII boundary sent as UTF-8',
    `multipart/form-data; boundary=${utf8('\u00e9')}`,
    fileWith(`name="file"; filename="e.txt"`).replaceAll(`--${B}`, `--${utf8('\u00e9')}`),
  ],
  [
    'a boundary in an encoded word',
    'multipart/form-data; boundary="=?UTF-8?B?WEI=?="',
    fileWith(`name="file"; filename="w.txt"`),
  ],
  [
    'the parameters split on a comma first',
    `multipart/form-data, boundary=${B}`,
    fileWith(`name="file"; filename="k.txt"`),
  ],
  [
    'a comma after a semicolon',
    `multipart/form-data; charset=utf-8, boundary=${B}`,
    fileWith(`name="file"; filename="k.txt"`),
  ],
  [
    'a boundary of 4,091 bytes',
    `multipart/form-data; boundary=${'b'.repeat(4091)}`,
    fileWith(`name="file"; filename="l.txt"`).replaceAll(`--${B}`, `--${'b'.repeat(4091)}`),
  ],
  [
    'a boundary of 4,092 bytes',
    `multipart/form-data; boundary=${'b'.repeat(4092)}`,
    fileWith(`name="file"; filename="l.txt"`).replaceAll(`--${B}`, `--${'b'.repeat(4092)}`),
  ],
  ['no boundary', 'multipart/form-data', fileWith(`name="file"; filename="n.txt"`)],
  [
    'an empty boundary',
    'multipart/form-data; boundary=',
    fileWith(`name="file"; filename="n.txt"`),
  ],
  [
    'an empty quoted boundary',
    'multipart/form-data; boundary=""',
    fileWith(`name="file"; filename="n.txt"`),
  ],
  // commons-fileupload's 500s.
  [
    'a part whose headers pass 10,240 bytes',
    FORM,
    parts([
      `Content-Disposition: form-data; name="file"; filename="h.txt"\r\nX-Long: ${'a'.repeat(10_300)}`,
      CONTENT,
    ]),
  ],
  [
    'a part whose headers are 10,240 bytes, their CRLFCRLF among them',
    FORM,
    parts([sizedHeaders(10_240), CONTENT]),
  ],
  ['a part whose headers are 10,241 bytes', FORM, parts([sizedHeaders(10_241), CONTENT])],
  [
    'LF alone after the first delimiter',
    FORM,
    `--${B}\nContent-Disposition: form-data; name="file"; filename="lf.txt"\r\n\r\n${CONTENT}\r\n--${B}--\r\n`,
  ],
  [
    'LF alone after a later delimiter',
    FORM,
    `--${B}\r\nContent-Disposition: form-data; name="name"\r\n\r\nq\r\n--${B}\nContent-Disposition: form-data; name="file"; filename="lf.txt"\r\n\r\n${CONTENT}\r\n--${B}--`,
  ],
  [
    'a file part not ended',
    FORM,
    `--${B}\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\n${CONTENT}`,
  ],
  ['a part with no name not ended', FORM, `--${B}\r\nContent-Type: text/plain\r\n\r\n${CONTENT}`],
  ['headers not ended', FORM, `--${B}\r\nContent-Disposition: form-data; name="file"`],
  [
    'a CR before the headers end',
    FORM,
    `--${B}\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\r\n\r\n${CONTENT}\r\n--${B}--`,
  ],
  [
    'text after the delimiter',
    FORM,
    `--${B}zz\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\n${CONTENT}\r\n--${B}--`,
  ],
  [
    'a preamble holding the boundary with text after it',
    FORM,
    `preamble --${B}x\r\n${fileWith(`name="file"; filename="p.txt"`)}`,
  ],
  [
    'a preamble and an epilogue',
    FORM,
    `preamble\r\n${fileWith(`name="file"; filename="p.txt"`)}epilogue\r\n--${B}\r\n`,
  ],
  // ParameterParser against other readers.
  ['an escaped quote', FORM, fileWith(`name="file"; filename="a\\"b.txt"`)],
  [
    'an escaped quote before filename*',
    FORM,
    fileWith(`name="file"; filename="a\\"; filename*=UTF-8''e.txt; z="q"`),
  ],
  ['an unescaped quote inside a value', FORM, fileWith(`name="file"; filename="a"b".txt"`)],
  ['a quote opened inside an unquoted value', FORM, fileWith(`name="file"; filename=a"b;c".txt`)],
  ['text after a closing quote', FORM, fileWith(`name="file"; filename="a.txt"junk`)],
  ['blanks inside an unquoted value', FORM, fileWith(`name="file"; filename=a b.txt`)],
  ['no ; between parameters', FORM, fileWith(`name="file" filename="a.txt"`)],
  ['no ; before filename*', FORM, fileWith(`name="file"; filename="a.txt" filename*=UTF-8''b.txt`)],
  ['a quoted ; inside the file name', FORM, fileWith(`name="file"; filename="a; filename*=b"`)],
  [
    'a folded Content-Disposition',
    FORM,
    parts([`Content-Disposition: form-data; name="file";\r\n filename="fold.txt"`, CONTENT]),
  ],
  [
    'a Content-Disposition folded with a tab',
    FORM,
    parts([`Content-Disposition: form-data;\r\n\tname="file";\r\n\t filename="tab.txt"`, CONTENT]),
  ],
  [
    'a fold that starts a part',
    FORM,
    parts([` Content-Disposition: form-data; name="file"; filename="s.txt"`, CONTENT]),
  ],
  [
    'form-data in any case',
    FORM,
    parts([`Content-Disposition: FORM-DATA; NAME="file"; FILENAME="up.txt"`, CONTENT]),
  ],
  [
    'form-data as a prefix',
    FORM,
    fileWith(`name="file"; filename="x.txt"`).replace('form-data;', 'form-database;'),
  ],
  [
    'attachment, no field name',
    FORM,
    parts([`Content-Disposition: attachment; name="file"; filename="att.txt"`, CONTENT]),
  ],
  ['a filename with no value', FORM, fileWith(`name="file"; filename`)],
  ['an empty filename', FORM, fileWith(`name="file"; filename=""`)],
  ['a file name padded with blanks', FORM, fileWith(`name="file"; filename="  pad.txt  "`)],
  [
    'a file name padded with ideographic and no-break spaces',
    FORM,
    utf8(fileWith(`name="file"; filename=\u3000a.txt\u00a0`)),
  ],
  ['a field name padded inside its quotes', FORM, fileWith(`name=" file "; filename="f.txt"`)],
  ['a Windows path', FORM, fileWith(`name="file"; filename="C:\\dir\\w.txt"`)],
  ['a Unix path', FORM, fileWith(`name="file"; filename="/dir/u.txt"`)],
  ['a NUL in the file name', FORM, fileWith(`name="file"; filename="a\0b.txt"`)],
  ['a file name in UTF-8', FORM, utf8(fileWith(`name="file"; filename="t024-\u00e9\u4e2d.txt"`))],
  [
    'a file name in malformed UTF-8',
    FORM,
    fileWith(`name="file"; filename="a\xc3(\xed\xa0\x80.txt"`),
  ],
  // RFC 2047, which MimeUtility decodes in every value.
  ['an encoded file name, B', FORM, fileWith(`name="file"; filename="=?UTF-8?B?w6kudHh0?="`)],
  [
    'an encoded file name, Q',
    FORM,
    fileWith(`name="file"; filename="=?ISO-8859-1?Q?caf=E9_b.txt?="`),
  ],
  ['an encoded field name', FORM, fileWith(`name="=?UTF-8?Q?file?="; filename="q.txt"`)],
  [
    'two encoded words and a blank',
    FORM,
    fileWith(`name="file"; filename="=?UTF-8?Q?a?= =?UTF-8?Q?b?= c.txt"`),
  ],
  [
    'an encoded word in lower-case b',
    FORM,
    fileWith(`name="file"; filename="=?UTF-8?b?w6kudHh0?="`),
  ],
  [
    'an encoded word with bad padding',
    FORM,
    fileWith(`name="file"; filename="=?UTF-8?B?w6k=dHh0?="`),
  ],
  ['an encoded word cut short', FORM, fileWith(`name="file"; filename="=?UTF-8?B?w6kud?="`)],
  [
    'an encoded word in an unknown charset',
    FORM,
    fileWith(`name="file"; filename="=?bogus?B?w6kudHh0?= x"`),
  ],
  ['an encoded word with no charset', FORM, fileWith(`name="file"; filename="=??B?QQ==?="`)],
  [
    'an encoded word in an illegal charset name',
    FORM,
    fileWith(`name="file"; filename="=?-x?B?QQ==?="`),
  ],
  [
    'an encoded word with text after it',
    FORM,
    fileWith(`name="file"; filename="=?UTF-8?Q?ab?=cd.txt"`),
  ],
  [
    'an encoded word, MIME name us-ascii',
    FORM,
    fileWith(`name="file"; filename="=?us-ascii?Q?=E9.txt?="`),
  ],
  [
    'an encoded word in UTF-8 that is malformed',
    FORM,
    fileWith(`name="file"; filename="=?utf8?Q?=ED=A0=80.txt?="`),
  ],
  [
    'an encoded word whose padding starts a chunk',
    FORM,
    fileWith(`name="file"; filename="=?UTF-8?B?=QQQ?="`),
  ],
  [
    'an encoded word with data after padding',
    FORM,
    fileWith(`name="file"; filename="=?UTF-8?B?QQ=Q?="`),
  ],
  [
    'an encoded word padded, then more',
    FORM,
    fileWith(`name="file"; filename="=?UTF-8?B?QQ==QQ==?="`),
  ],
  ['a bad Q escape', FORM, fileWith(`name="file"; filename="=?UTF-8?Q?=G1.txt?="`)],
  // The form's fields, as Spring reads them.
  [
    'a name field and the query',
    FORM,
    parts(
      [`Content-Disposition: form-data; name="name"`, 'form'],
      [`Content-Disposition: form-data; name="file"; filename="a.txt"`, CONTENT]
    ),
    'name=query',
  ],
  [
    'a name field in ISO-8859-1',
    FORM,
    parts(
      [
        `Content-Disposition: form-data; name="name"\r\nContent-Type: text/plain; charset=ISO-8859-1`,
        'caf\u00e9',
      ],
      [`Content-Disposition: form-data; name="file"; filename="a.txt"`, CONTENT]
    ),
  ],
  [
    'a name field in UTF-8',
    FORM,
    utf8(
      parts(
        [`Content-Disposition: form-data; name="name"`, 'caf\u00e9'],
        [`Content-Disposition: form-data; name="file"; filename="a.txt"`, CONTENT]
      )
    ),
  ],
  [
    'a field in an unknown charset',
    FORM,
    parts(
      [
        `Content-Disposition: form-data; name="other"\r\nContent-Type: text/plain; charset=bogus`,
        'x',
      ],
      [`Content-Disposition: form-data; name="file"; filename="a.txt"`, CONTENT]
    ),
  ],
  [
    'a field of a type MediaType refuses',
    FORM,
    parts(
      [`Content-Disposition: form-data; name="name"\r\nContent-Type: textplain`, 'x'],
      [`Content-Disposition: form-data; name="file"; filename="a.txt"`, CONTENT]
    ),
  ],
  [
    'a file of a type MediaType refuses',
    FORM,
    parts([
      `Content-Disposition: form-data; name="file"; filename="a.txt"\r\nContent-Type: textplain`,
      CONTENT,
    ]),
  ],
  [
    'a name field with an empty Content-Type',
    FORM,
    parts(
      [`Content-Disposition: form-data; name="name"\r\nContent-Type:`, 'empty'],
      [`Content-Disposition: form-data; name="file"; filename="a.txt"`, CONTENT]
    ),
  ],
  [
    'a name field whose Content-Type is an ideographic space',
    FORM,
    utf8(
      parts(
        [`Content-Disposition: form-data; name="name"\r\nContent-Type: \u3000`, 'wide'],
        [`Content-Disposition: form-data; name="file"; filename="a.txt"`, CONTENT]
      )
    ),
  ],
  [
    'two names',
    FORM,
    parts(
      [`Content-Disposition: form-data; name="name"`, 'one'],
      [`Content-Disposition: form-data; name="name"`, 'two'],
      [`Content-Disposition: form-data; name="file"; filename="a.txt"`, CONTENT]
    ),
  ],
  [
    'two files, the first taken',
    FORM,
    parts(
      [`Content-Disposition: form-data; name="file"; filename="1.txt"`, 'P3\tP4'],
      [`Content-Disposition: form-data; name="file"; filename="2.txt"`, CONTENT]
    ),
  ],
  [
    'a file field with no file name, then a file',
    FORM,
    parts(
      [`Content-Disposition: form-data; name="file"`, 'field'],
      [`Content-Disposition: form-data; name="file"; filename="2.txt"`, CONTENT]
    ),
  ],
  [
    'an empty file',
    FORM,
    parts([`Content-Disposition: form-data; name="file"; filename="e.txt"`, '']),
  ],
  // A part of type multipart/mixed, read into.
  [
    'a mixed part holding the file',
    FORM,
    `--${B}\r\nContent-Disposition: form-data; name="file"\r\nContent-Type: multipart/mixed; boundary=YB\r\n\r\n--YB\r\nContent-Disposition: attachment; filename="in.txt"\r\n\r\n${CONTENT}\r\n--YB--\r\n--${B}--\r\n`,
  ],
  [
    'a mixed part with a boundary of another length',
    FORM,
    `--${B}\r\nContent-Disposition: form-data; name="file"\r\nContent-Type: multipart/mixed; boundary=YYY\r\n\r\n--YYY\r\nContent-Disposition: attachment; filename="in.txt"\r\n\r\n${CONTENT}\r\n--YYY--\r\n--${B}--\r\n`,
  ],
  [
    'a mixed part with no boundary',
    FORM,
    `--${B}\r\nContent-Disposition: form-data; name="file"\r\nContent-Type: multipart/mixed\r\n\r\nx\r\n--${B}--\r\n`,
  ],
  [
    'a mixed part, then a file after it',
    FORM,
    `--${B}\r\nContent-Disposition: form-data; name="other"\r\nContent-Type: multipart/mixed; boundary=YB\r\n\r\n--YB\r\nContent-Disposition: attachment; filename="in.txt"\r\n\r\nzz\r\n--YB--\r\n--${B}\r\nContent-Disposition: form-data; name="file"; filename="after.txt"\r\n\r\n${CONTENT}\r\n--${B}--\r\n`,
  ],
  ['a mixed part whose delimiter ends the body', FORM, `${MIXED_PART}--YB`],
  ['a mixed part whose delimiter and a byte end the body', FORM, `${MIXED_PART}--YBx`],
  [
    'a mixed part never delimited, the body ending in a delimiter and LF',
    FORM,
    `${MIXED_PART}abcdefgh--XB\n`,
  ],
  [
    'a mixed part never delimited, the body ending in a delimiter',
    FORM,
    `${MIXED_PART}abc\r\n--XB`,
  ],
  ['a mixed part never delimited, the body a delimiter and LF', FORM, `${MIXED_PART}--XB\n`],
  ['a mixed part ended, the body too', FORM, `${MIXED_PART}--YB--`],
  [
    'a mixed part not ended',
    FORM,
    `--${B}\r\nContent-Disposition: form-data; name="file"\r\nContent-Type: multipart/mixed; boundary=YB\r\n\r\n--YB\r\nContent-Disposition: attachment; filename="in.txt"\r\n\r\n${CONTENT}`,
  ],
  // Other multipart types: read first, then the mapping's 415.
  ['mixed: read', MIXED, `--XB\r\nContent-Type: text/plain\r\n\r\nhello\r\n--XB--\r\n`],
  [
    'mixed: not ended',
    MIXED,
    `--XB\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\nP1\tP2\n`,
  ],
  ['mixed: not multipart at all', MIXED, 'not multipart at all'],
  ['mixed: empty', MIXED, ''],
  [
    'mixed: no boundary',
    'multipart/mixed',
    `--XB\r\nContent-Type: text/plain\r\n\r\nhello\r\n--XB--\r\n`,
  ],
  [
    'mixed: headers too long',
    MIXED,
    `--XB\r\nX-Long: ${'a'.repeat(10_300)}\r\n\r\nhello\r\n--XB--\r\n`,
  ],
  [
    'mixed: a field of a type MediaType refuses',
    MIXED,
    `--XB\r\nContent-Disposition: form-data; name="a"\r\nContent-Type: nope\r\n\r\nhello\r\n--XB--\r\n`,
  ],
  [
    'related: read',
    'multipart/related; boundary=XB',
    `--XB\r\nContent-Type: text/plain\r\n\r\n\r\n--XB--`,
  ],
  // The fourth review's: charsets, and file contents decoded as IOUtils does.
  ['a lone quote as the file name', FORM, fileWith(`name="file"; filename="`)],
  ['an encoded word in lower-case q', FORM, fileWith(`name="file"; filename="=?UTF-8?q?ab?=.txt"`)],
  [
    'a name field in a quoted charset, "utf-16"',
    FORM,
    parts(
      [
        `Content-Disposition: form-data; name="name"\r\nContent-Type: text/plain; charset="utf-16"`,
        '\0q',
      ],
      [`Content-Disposition: form-data; name="file"; filename="a.txt"`, CONTENT]
    ),
  ],
  [
    'a name field in UTF-16, a high surrogate then another unit',
    FORM,
    parts(
      [
        `Content-Disposition: form-data; name="name"\r\nContent-Type: text/plain; charset=UTF-16`,
        '\0q\xd8\xe0\x99\xd3',
      ],
      [`Content-Disposition: form-data; name="file"; filename="a.txt"`, CONTENT]
    ),
  ],
  [
    'a name field in UTF-16LE, a lone low surrogate and an odd byte',
    FORM,
    parts(
      [
        `Content-Disposition: form-data; name="name"\r\nContent-Type: text/plain; charset=UTF-16LE`,
        'q\0\x00\xdcr',
      ],
      [`Content-Disposition: form-data; name="file"; filename="a.txt"`, CONTENT]
    ),
  ],
  [
    'a file of malformed UTF-8: encoded surrogates',
    FORM,
    fileWith(`name="file"; filename="m.txt"`).replace(
      CONTENT,
      'P04637\tQ14204\nP04637\tX\xed\xa0\xbd\xed\xb8\x80\n'
    ),
  ],
  [
    'a file of malformed UTF-8: overlongs, past F4, cut at the end',
    FORM,
    fileWith(`name="file"; filename="m.txt"`).replace(
      CONTENT,
      'P1\tP2\xc0\x80\xf4\x90\x80\x80\xf5\xf0\x9f\x98'
    ),
  ],
  [
    'a name field in GBK, ASCII',
    FORM,
    parts(
      [
        `Content-Disposition: form-data; name="name"\r\nContent-Type: text/plain; charset=GBK`,
        'ascii',
      ],
      [`Content-Disposition: form-data; name="file"; filename="a.txt"`, CONTENT]
    ),
  ],
  [
    'a name field in GBK, past ASCII',
    FORM,
    parts(
      [
        `Content-Disposition: form-data; name="name"\r\nContent-Type: text/plain; charset=GBK`,
        '\xd6\xd0',
      ],
      [`Content-Disposition: form-data; name="file"; filename="a.txt"`, CONTENT]
    ),
  ],
  [
    'node refuses: a name field in GBK, a byte the JDK reads otherwise',
    FORM,
    parts(
      [
        `Content-Disposition: form-data; name="name"\r\nContent-Type: text/plain; charset=GBK`,
        'a\x80',
      ],
      [`Content-Disposition: form-data; name="file"; filename="a.txt"`, CONTENT]
    ),
  ],
  [
    'node refuses: an EUC-KR file name, past ASCII',
    FORM,
    fileWith(`name="file"; filename="=?euc-kr?Q?=6B=94?="`),
  ],
  [
    'an EUC-KR file name, a character',
    FORM,
    fileWith(`name="file"; filename="=?euc-kr?Q?=B0=A1?="`),
  ],
  [
    'node refuses: file names in two charsets it cannot read',
    FORM,
    parts(
      [`Content-Disposition: form-data; name="x"; filename="=?x-Johab?Q?=88=61?="`, 'x'],
      [`Content-Disposition: form-data; name="file"; filename="=?euc-kr?Q?=6B=94?="`, CONTENT]
    ),
  ],
  [
    'node refuses: a name field in GBK and a file name in EUC-KR it cannot read',
    FORM,
    parts(
      [
        `Content-Disposition: form-data; name="name"\r\nContent-Type: text/plain; charset=GBK`,
        'a\x80',
      ],
      [`Content-Disposition: form-data; name="file"; filename="=?euc-kr?Q?=6B=94?="`, CONTENT]
    ),
  ],
  [
    'an EUC-KR file name, past ASCII, its part never ended: Java’s 500 all the same',
    FORM,
    `--${B}\r\nContent-Disposition: form-data; name="file"; filename="=?euc-kr?Q?=6B=94?="\r\n\r\n${CONTENT}`,
  ],
  [
    'a GBK name field, past ASCII, then a field of a type MediaType refuses',
    FORM,
    parts(
      [
        `Content-Disposition: form-data; name="name"\r\nContent-Type: text/plain; charset=GBK`,
        '\xd6\xd0',
      ],
      [`Content-Disposition: form-data; name="other"\r\nContent-Type: textplain`, 'x'],
      [`Content-Disposition: form-data; name="file"; filename="a.txt"`, CONTENT]
    ),
  ],
  [
    'a boundary ending in U+00A0',
    'multipart/form-data; boundary=XB\xa0',
    fileWith(`name="file"; filename="n.txt"`).replaceAll(`--${B}`, `--${B}\xa0`),
  ],
  [
    'a boundary ending in U+00A0, the body delimited without it',
    'multipart/form-data; boundary=XB\xa0',
    fileWith(`name="file"; filename="n.txt"`),
  ],
  [
    'a type starting with U+00A0',
    '\xa0multipart/form-data; boundary=XB',
    fileWith(`name="file"; filename="n.txt"`),
  ],
  // Spec 040 T030b: the charset is the last parameter spelt exactly
  // `charset`, kept where a later `Charset` replaces it among the parameters.
  ...[
    'charset=ISO-8859-1;Charset=UTF-8',
    'Charset=UTF-8;charset=ISO-8859-1',
    'charset=UTF-8;Charset=ISO-8859-1',
    'Charset=ISO-8859-1',
    'charset=ISO-8859-1;CHARSET=UTF-16;x=y',
    'charset="ISO-8859-1";Charset=UTF-8',
    'charset=ISO-8859-1;charset=UTF-8',
    'charset=ISO-8859-1;Charset=bogus',
    'charset=bogus;Charset=UTF-8',
  ].map((parameters) => [
    `a name field in text/plain;${parameters}`,
    FORM,
    utf8(
      parts(
        [
          `Content-Disposition: form-data; name="name"\r\nContent-Type: text/plain;${parameters}`,
          'café',
        ],
        [`Content-Disposition: form-data; name="file"; filename="a.txt"`, CONTENT]
      )
    ),
  ]),
].map(([label = '', type = '', body = '', query = null]) => ({ label, type, query, body }));

/** A small seeded generator (mulberry32), so a run can be repeated. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  return { next, pick };
}

/** Pieces the fuzz builds requests from: those that have split readers, and the bytes around them. */
const NAMES = [
  'name',
  'filename',
  'filename*',
  'name*',
  'NAME',
  'FileName',
  ' filename',
  'filename ',
  'x',
  'x*',
  'file\tname',
  '',
];
const VALUES = [
  '"file"',
  'file',
  '"name"',
  '"a.txt"',
  'a.txt',
  '""',
  '"a\\"b"',
  '"a\\\\"',
  '"a"b"',
  'a b',
  "UTF-8''b.txt",
  "UTF-8''b\tc",
  "ISO-8859-1''%E9",
  '"=?UTF-8?B?w6k=?="',
  '=?UTF-8?Q?a_b?=',
  '"=?bogus?Q?x?="',
  '"=?UTF-8?B?w6k?="',
  '"x;y"',
  '"x,y"',
  '"C:\\\\d\\\\w.txt"',
  '"/d/u.txt"',
  '\u00e9',
  '\u3000a\u3000',
  '\u00a0a\u00a0',
  '"\0"',
  '"',
  '\\',
  ';',
  '=',
  '"=?UTF-8?Q?=E9?="',
  // The fourth review's: encoded words in charsets node reads, and in some it does not.
  '"=?euc-kr?Q?=6B=94?="',
  '"=?GBK?B?1tA=?="',
  '"=?shift_jis?Q?=82=A0?="',
  '"=?big5?Q?=A4=A4a?="',
  '"=?UTF-16?Q?=D8=00=00A?="',
  '"=?utf-16le?B?AADcQQ==?="',
  '"=?UTF-8?Q?=ED=A0=80=C0=80?="',
  '"=?windows-1252?Q?=80=81?="',
  '=?utf-8?q?ab?=',
  '"=?gbk?Q?ascii?="',
];
const SEPARATORS = ['; ', ';', ' ', '', ';\t', ' ;', ';;', ',', '\r\n ', '\r\n\t', '\t'];
const DISPOSITIONS = [
  'form-data',
  'FORM-DATA',
  'form-data ',
  'attachment',
  'inline',
  'form-database',
  '',
  ' form-data',
];
const HEADER_NAMES = [
  'Content-Disposition',
  'content-disposition',
  ' Content-Disposition',
  'Content-Disposition\t',
  'Content-Type',
  'X-A',
];
const TYPES = [
  'text/plain',
  'text/plain; charset=ISO-8859-1',
  'text/plain; charset=UTF-16',
  'text/plain; charset="utf-16"',
  'text/plain; charset=UTF-16LE',
  'text/plain; charset=UTF-16BE',
  'text/plain; charset=x-UTF-16LE-BOM',
  'text/plain; charset=UTF-32',
  'text/plain; charset=GBK',
  'text/plain; charset=Shift_JIS',
  'text/plain; charset=EUC-KR',
  'text/plain; charset=windows-1252',
  'text/plain; charset=CESU-8',
  'text/plain; charset=bogus',
  'text/plain; charset=ISO-8859-1; Charset=UTF-8',
  'text/plain; Charset=UTF-16; charset=ISO-8859-1',
  'text/plain; CHARSET=ISO-8859-1',
  'textplain',
  'multipart/mixed; boundary=YB',
  'multipart/mixed',
  '',
];
const BOUNDARIES = ['XB', 'XB', 'q=1', '\u00e9', 'a b', '"XB"', 'X', 'YB', '=?UTF-8?Q?XB?='];

/** The bytes a mutation puts in: those the readers split on, and a few others. */
const MUTATIONS = [
  '\r',
  '\n',
  '\r\n',
  '-',
  '--',
  '"',
  ';',
  ',',
  '\\',
  '=',
  '?',
  '=?',
  '?=',
  ' ',
  '\t',
  '\0',
  '\xc3',
  '\xe9',
  '\xed\xa0\x80',
  '\xd8',
  '\xf4\x90',
  'X',
  'B',
  ':',
  '*',
];

/** Raw bytes in a fuzz body's text: each byte a character of U+F700 to U+F7FF, which no piece holds otherwise. */
const raw = (hex: string) =>
  String.fromCharCode(...Array.from(Buffer.from(hex, 'hex'), (byte) => 0xf700 + byte));

/** A fuzz body as bytes in a latin1 string: its text in UTF-8, its raw bytes (raw) as themselves. */
function rawBytes(text: string): string {
  return text
    .split(/([\uf700-\uf7ff]+)/)
    .map((piece, at) =>
      at % 2
        ? String.fromCharCode(...Array.from(piece, (char) => char.charCodeAt(0) - 0xf700))
        : Buffer.from(piece, 'utf8').toString('latin1')
    )
    .join('');
}

/** A recorded case with a few bytes of its type or body replaced, inserted or removed. */
function mutated(r: ReturnType<typeof random>, index: number): Case {
  const base = r.pick(CASES.filter((c) => c.body.length < 2000));
  const change = (text: string) => {
    let changed = text;
    const count = 1 + Math.floor(r.next() * 3);
    for (let i = 0; i < count; i += 1) {
      const at = Math.floor(r.next() * (changed.length + 1));
      const cut = r.next() < 0.5 ? Math.floor(r.next() * 3) : 0;
      changed =
        changed.slice(0, at) + (r.next() < 0.8 ? r.pick(MUTATIONS) : '') + changed.slice(at + cut);
    }
    return changed;
  };
  const inType = r.next() < 0.2;
  return {
    label: `mutated ${String(index)} of ${base.label}`,
    type: inType ? change(base.type) : base.type,
    query: base.query,
    body: inType ? base.body : change(base.body),
  };
}

/** A random request, made of the pieces above or mutated from a recorded case, fixed by the generator. */
function fuzzCase(r: ReturnType<typeof random>, index: number): Case {
  if (r.next() < 0.3) return mutated(r, index);
  const boundary = r.pick(BOUNDARIES);
  const plain = boundary.replaceAll('"', '');
  const typeParameters = r.pick([
    `; boundary=${boundary}`,
    `; boundary=${boundary}`,
    `; boundary=${boundary}`,
    `, boundary=${boundary}`,
    `; boundary=${boundary}; boundary=${r.pick(BOUNDARIES)}`,
    `;boundary=${boundary};charset=utf-8`,
    `; charset=utf-8, boundary=${boundary}`,
  ]);
  const type = `${r.pick(['multipart/form-data', 'multipart/form-data', 'Multipart/Form-Data', 'multipart/mixed'])}${typeParameters}`;
  const disposition = () => {
    let text = r.pick(DISPOSITIONS);
    const count = Math.floor(r.next() * 3);
    for (let i = 0; i < count; i += 1)
      text += `${r.pick(SEPARATORS)}${r.pick(NAMES)}=${r.pick(VALUES)}`;
    if (r.next() < 0.8)
      text += `${r.pick(['; ', '; ', ';', r.pick(SEPARATORS)])}name=${r.pick(['"file"', '"file"', '"name"', 'file'])}`;
    if (r.next() < 0.7)
      text += `${r.pick(['; ', '; ', r.pick(SEPARATORS)])}filename=${r.pick(VALUES)}`;
    return text;
  };
  const part = () => {
    const headers: string[] = [];
    const count = 1 + Math.floor(r.next() * 3);
    for (let i = 0; i < count; i += 1) {
      const name = i === 0 && r.next() < 0.7 ? 'Content-Disposition' : r.pick(HEADER_NAMES);
      headers.push(
        `${name}:${r.pick([' ', '', '\t'])}${name.toLowerCase().includes('type') ? r.pick(TYPES) : name.toLowerCase().includes('disp') ? disposition() : 'v'}`
      );
    }
    const end = r.pick(['\r\n', '\r\n', '\r\n', '\r\n', '\n', '\r\r\n']);
    const content = r.pick([
      'P1\tP2',
      '',
      'name',
      // Raw bytes (rawBytes): malformed UTF-8, surrogates in UTF-16 either way round, a multi-byte character.
      `P1\tX${raw('eda0bdedb880')}\n`,
      `P1\t${raw('c080f4908080f5')}`,
      `P1\tP2${raw('f09f98')}`,
      `${raw('80bf')}P1\tP2`,
      raw('d8e099d3'),
      raw('fffe00d8'),
      raw('feffd800dc00'),
      raw('00dc4100'),
      raw('d6d0a4a4'),
      raw('8140e9'),
      `P1\tP2${raw('c3a9e4b8ad')}`,
      '--YB\r\nContent-Disposition: attachment; filename="n.txt"\r\n\r\nP5\tP6\r\n--YB--',
      `x\r\n--${plain}y`,
    ]);
    return `--${plain}${end}${headers.join('\r\n')}\r\n\r\n${content}\r\n`;
  };
  let body = r.next() < 0.1 ? 'preamble\r\n' : '';
  const count = 1 + Math.floor(r.next() * 3);
  for (let i = 0; i < count; i += 1) body += part();
  body += r.pick([`--${plain}--\r\n`, `--${plain}--`, '', `--${plain}`, `--${plain}\n`]);
  // Characters past latin1 go as UTF-8, as a browser sends them; raw bytes as themselves.
  return {
    label: `fuzz ${String(index)}`,
    type: Buffer.from(type, 'utf8').toString('latin1'),
    query: r.next() < 0.2 ? 'name=q' : null,
    body: rawBytes(body),
  };
}

/** Java's verdict for each request, from one run of the probe. */
function java(cases: Case[]): ProbeView[] {
  const { JAVA, JAVAC, LIB, SERVLET } = process.env;
  if (!JAVA || !JAVAC || !LIB || !SERVLET) {
    console.error(
      'JAVA (a JDK 11 java), JAVAC, LIB (the service WEB-INF/lib) and SERVLET (servlet-api.jar) are needed'
    );
    process.exit(2);
  }
  const dir = mkdtempSync(path.join(tmpdir(), 'record-multipart-'));
  try {
    const classpath = [path.join(LIB, '*'), SERVLET, dir].join(path.delimiter);
    execFileSync(JAVAC, [
      '--release',
      '11',
      '-cp',
      classpath,
      '-d',
      dir,
      path.join(HERE, 'fixtures/MultipartProbe.java'),
    ]);
    const hex = (text: string) => Buffer.from(text, 'latin1').toString('hex');
    const input = path.join(dir, 'cases.txt');
    writeFileSync(
      input,
      cases
        .map((c) => `${hex(c.type)}\n${c.query === null ? '' : hex(c.query)}\n${hex(c.body)}\n`)
        .join('')
    );
    const temp = path.join(dir, 'tmp');
    mkdirSync(temp);
    const out = execFileSync(
      JAVA,
      [`-Djava.io.tmpdir=${temp}`, '-cp', classpath, 'MultipartProbe', 'batch', input],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 1 << 28,
      }
    );
    const views = out
      .split('\n')
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line) as ProbeView);
    if (views.length !== cases.length)
      throw new Error(`the probe answered ${String(views.length)} of ${String(cases.length)}`);
    return views;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const [mode, countText = '2000', seedText = '1'] = process.argv.slice(2);
if (mode === 'record') {
  const views = java(CASES);
  const recorded = CASES.map((c, at) => ({
    label: c.label,
    type: c.type,
    query: c.query,
    body: Buffer.from(c.body, 'latin1').toString('base64'),
    java: views[at],
  }));
  writeFileSync(
    OUT,
    `${JSON.stringify({ probe: 'fixtures/MultipartProbe.java', cases: recorded }, null, 1)}\n`
  );
  const split = recorded.filter(
    (c) => !same(nodeView(c.type, c.query, Buffer.from(c.body, 'base64')), c.java)
  );
  console.log(`${OUT}: ${String(recorded.length)} cases, ${String(split.length)} split`);
  for (const c of split) console.log(c.label);
} else if (mode === 'fuzz') {
  const r = random(Number(seedText));
  const cases = Array.from({ length: Number(countText) }, (_, at) => fuzzCase(r, at));
  const views = java(cases);
  let split = 0;
  let unreadable = 0;
  /** Java's verdicts by kind, so a run shows what it reached. */
  const kinds = new Map<string, number>();
  cases.forEach((c, at) => {
    const view = views[at];
    const kind =
      view === undefined || view.resolved === 'ok'
        ? `ok, ${view?.file ? 'a file' : 'no file'}${view?.name ? ' and a name' : ''}`
        : `${view.resolved.class}: ${String(view.resolved.message)
            .replace(/^Failed to parse multipart servlet request; nested exception is /, '')
            .slice(0, 70)}`;
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    const node = nodeView(c.type, c.query, Buffer.from(c.body, 'latin1'));
    if (node === 'unreadable') {
      unreadable += 1;
      return;
    }
    if (same(node, views[at])) return;
    split += 1;
    if (split <= 20)
      console.log(
        JSON.stringify({ type: c.type, query: c.query, body: c.body, java: views[at], node })
      );
  });
  for (const [kind, count] of [...kinds].sort((a, b) => b[1] - a[1]))
    console.log(`${String(count).padStart(6)}  ${kind}`);
  console.log(
    `${String(cases.length)} requests (seed ${seedText}): ${String(split)} split, ${String(unreadable)} node refused as unreadable`
  );
} else {
  console.error('record, or fuzz <count> [seed]');
  process.exit(2);
}
