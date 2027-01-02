/**
 * What an uploaded file is, as the Java ContentService sniffs it before it
 * takes a custom interactor upload by form or address (spec 033 T023):
 * CustomInteractorManager asks Apache Tika 2.0.0's DefaultDetector over
 * MimeTypes.getDefaultMimeTypes(), with no file name, and takes only a type
 * containing `text/plain` or `text/csv`; anything else is its 415.
 *
 * Written for this repository from Tika's behaviour (tika-core 2.0.0, the
 * deployed jar), with its magics as Tika itself holds them
 * (tika-magic.json, written by snapshot-tika-magic.ts on JDK 11). What
 * decides the answer:
 *
 * - **Only the first 64 KiB are read** (MimeTypes.getMinLength). An empty
 *   file is application/octet-stream.
 * - **The magics** are tried in Tika's order (priority, then size, type and
 *   text); the first that holds names the type. A match compares its masked
 *   bytes at each offset of its range, ASCII letters folded when it ignores
 *   case, the window past the file's end read as zeros; it needs the file
 *   to reach its first offset and, but for a regular expression, its whole
 *   pattern from there. A regular expression is matched from each offset of
 *   its range over the next 8 KiB read as ISO-8859-1. A match whose own type
 *   is application/octet-stream never holds.
 * - **XML** (application/xml): when the parser cannot reach a root element,
 *   it is HTML if an HTML magic holds, else text/plain; when it can, it is an
 *   XML type, never text.
 * - **No magic**: text/plain when the bytes are mostly ASCII (control
 *   characters other than tab, line feed, form feed, carriage return and
 *   escape under 2%, and printable ASCII with those over 90%) or look like
 *   UTF-8 (lead bytes and continuation bytes within three of each other),
 *   else application/octet-stream.
 *
 * Not matched, and declared: whether an XML file's root element can be
 * reached is judged by a reading of the declaration, comments, processing
 * instructions, a document type (its internal subset skimmed, not parsed)
 * and the root's start tag, with XML 1.0's fifth-edition names, where Java
 * runs its SAX parser over the bytes; they agree on every case in
 * fixtures/tika-cases.json, and differ, if at all, only for a file that
 * begins as XML, which is no interactor file.
 *
 * Moved unchanged from tools/content-node, where its specs, its snapshot
 * script and fixtures/tika-cases.json stay, to be shared with the analysis
 * service (spec 040 T032a). It reads tika-magic.json beside it with node:fs,
 * so it is not one of the browser-safe modules (boundaries.spec.ts).
 */
import { readFileSync } from 'node:fs';

/** One magic match, as Tika's MagicDetector holds it. */
interface Match {
  match: string;
  begin: number;
  end: number;
  length: number;
  ignoreCase: boolean;
  regex?: string;
  pattern?: string;
  mask?: string;
}

/** A compiled match: its bytes, or its expression in JavaScript's terms. */
interface Compiled {
  readonly source: Match;
  readonly pattern: Uint8Array;
  readonly mask: Uint8Array;
  readonly regex: RegExp | null;
}
type Tree = Compiled | { and: Tree[] } | { or: Tree[] } | { min: number; of: Tree[] };

const OCTET_STREAM = 'application/octet-stream';
/** What Tika reads of a file: its first 64 KiB (MimeTypes.getMinLength). */
export const SNIFFED_BYTES = 64 * 1024;

/**
 * Tika's regular expressions, as Java reads them, in JavaScript's terms:
 * Java's `.` without (?s) is any character but \n, \r and U+0085 (the
 * text is ISO-8859-1, so U+2028 and U+2029 never occur); its `\s` is
 * [ \t\n\x0B\f\r]; and its `\b` after a word character a place where no
 * letter, digit or `_` follows (Character.isLetterOrDigit, here over
 * ISO-8859-1), or the region's end. A pattern not in this table stops the
 * module loading: a new one needs its translation checked against Java.
 */
const SPACE = String.raw`[ \t\n\x0B\f\r]`;
const NOT_WORD = String.raw`(?![A-Za-z0-9_\xAA\xB5\xBA\xC0-\xD6\xD8-\xF6\xF8-\xFF])`;
/** Each Java pattern, and its source and flags in JavaScript (sticky: matched from where it is put). */
const TRANSLATIONS: [java: string, source: string, flags: string][] = [
  [
    String.raw`(?s)^[\x02\x03\x30\x31\x32\x43\x63\x83\x8B\xCB\xF5\xE5\xFB].[\x01-\x0C][\x01-\x1F].{4}(?:.[^\x00]|[\x41-\xFF].)(?:[^\x00\x01].|.[^\x00]).{31}(?<=[\x00][^\x00]{0,10})[A-Z@+]`,
    String.raw`^[\x02\x03\x30\x31\x32\x43\x63\x83\x8B\xCB\xF5\xE5\xFB].[\x01-\x0C][\x01-\x1F].{4}(?:.[^\x00]|[\x41-\xFF].)(?:[^\x00\x01].|.[^\x00]).{31}(?<=[\x00][^\x00]{0,10})[A-Z@+]`,
    'sy',
  ],
  [
    String.raw`.*[\x54\x52\x55\x45\x56\x49\x53\x49\x4F\x4E\x2D\x58\x46\x49\x4C\x45\x2E\x00]`,
    String.raw`[^\n\r\x85]*[\x54\x52\x55\x45\x56\x49\x53\x49\x4F\x4E\x2D\x58\x46\x49\x4C\x45\x2E\x00]`,
    'y',
  ],
  [
    // Its last character is NUL itself, as Tika's decoding of `\x00` leaves it.
    `${String.raw`(?s)^([\x05-\x0F])[\x00\x20-\x7E]{10}.{43}\1`}${String.fromCharCode(0)}`,
    String.raw`^([\x05-\x0F])[\x00\x20-\x7E]{10}.{43}\1\x00`,
    'sy',
  ],
  [
    String.raw`(?s)^\x0D.{51}\x0C\x00\x0D\x00\x0E`,
    String.raw`^\x0D.{51}\x0C\x00\x0D\x00\x0E`,
    'sy',
  ],
  [String.raw`(?s)^\x44\x43.\x01`, String.raw`^\x44\x43.\x01`, 'sy'],
  [
    String.raw`(?s)^(?:\s*//[^\n]*` + '\n' + String.raw`){1,10}\s*(?:strict\s+)?(?:di)?graph\b`,
    `^(?:${SPACE}*//[^\\n]*\\n){1,10}${SPACE}*(?:strict${SPACE}+)?(?:di)?graph${NOT_WORD}`,
    'sy',
  ],
  [
    String.raw`(?s)^\s*/\*.{0,1024}?\*/\s*(?:strict\s+)?(?:di)?graph\b`,
    `^${SPACE}*/\\*.{0,1024}?\\*/${SPACE}*(?:strict${SPACE}+)?(?:di)?graph${NOT_WORD}`,
    'sy',
  ],
  [
    String.raw`(?s)^\s*(?:strict\s+)?(?:di)?graph\b`,
    `^${SPACE}*(?:strict${SPACE}+)?(?:di)?graph${NOT_WORD}`,
    'sy',
  ],
  ['(X|DKIM|ARC)-', '(X|DKIM|ARC)-', 'y'],
  [String.raw`JAVA PROFILE \d\.\d\.\d\u0000`, String.raw`JAVA PROFILE \d\.\d\.\d\x00`, 'y'],
  [String.raw`JAVA PROFILE \d\.\d\.\d,`, String.raw`JAVA PROFILE \d\.\d\.\d,`, 'y'],
  [
    String.raw`function [a-zA-Z][A-Za-z0-9_]{0,62}[\r\n]`,
    String.raw`function [a-zA-Z][A-Za-z0-9_]{0,62}[\r\n]`,
    'y',
  ],
  [
    String.raw`function [a-zA-Z][A-Za-z0-9_]{0,62}\s*=`,
    `function [a-zA-Z][A-Za-z0-9_]{0,62}${SPACE}*=`,
    'y',
  ],
];
const REGEXES = new Map(
  TRANSLATIONS.map(([java, source, flags]) => [java, new RegExp(source, flags)])
);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function compile(clause: unknown): Tree {
  if (!isRecord(clause)) throw new Error('tika-magic.json: a clause that is not an object');
  for (const key of ['and', 'or', 'of'] as const) {
    const list = clause[key];
    if (Array.isArray(list)) {
      const trees = list.map(compile);
      if (key === 'and') return { and: trees };
      if (key === 'or') return { or: trees };
      const min = clause['min'];
      if (typeof min !== 'number')
        throw new Error('tika-magic.json: a min-should-match with no min');
      return { min, of: trees };
    }
  }
  const { match, begin, end, length, ignoreCase, regex, pattern, mask } = clause;
  if (
    typeof match !== 'string' ||
    typeof begin !== 'number' ||
    typeof end !== 'number' ||
    typeof length !== 'number' ||
    typeof ignoreCase !== 'boolean'
  )
    throw new Error('tika-magic.json: a malformed match');
  const source: Match = { match, begin, end, length, ignoreCase };
  if (typeof regex === 'string') {
    const compiled = REGEXES.get(regex);
    if (!compiled || ignoreCase)
      throw new Error(`tika-magic.json: no translation for ${JSON.stringify(regex)}`);
    return {
      source: { ...source, regex },
      pattern: new Uint8Array(),
      mask: new Uint8Array(),
      regex: compiled,
    };
  }
  if (typeof pattern !== 'string' || typeof mask !== 'string')
    throw new Error('tika-magic.json: a match with no pattern');
  return {
    source,
    pattern: Buffer.from(pattern, 'hex'),
    mask: Buffer.from(mask, 'hex'),
    regex: null,
  };
}

interface CompiledMagic {
  readonly type: string;
  readonly tree: Tree;
}
let magics: CompiledMagic[] | undefined;

/** tika-magic.json's magics, compiled on first use. */
function magicList(): CompiledMagic[] {
  if (magics) return magics;
  const read: unknown = JSON.parse(
    readFileSync(new URL('./tika-magic.json', import.meta.url), 'utf8')
  );
  const list = isRecord(read) && Array.isArray(read['magics']) ? read['magics'] : null;
  if (!list) throw new Error('tika-magic.json holds no magics');
  magics = list.map((magic: unknown) => {
    if (!isRecord(magic) || typeof magic['type'] !== 'string')
      throw new Error('tika-magic.json: a magic with no type');
    return { type: magic['type'], tree: compile(magic['clause']) };
  });
  return magics;
}

/** MagicDetector.detect, true where it names its type. */
function matches(compiled: Compiled, data: Uint8Array): boolean {
  const { begin, end, length, ignoreCase, match } = compiled.source;
  // MagicMatch takes octet-stream for "no match", whatever named it.
  if (match === OCTET_STREAM) return false;
  // Skipping to the first offset fails on a shorter file.
  if (data.length < begin) return false;
  const range = end - begin;
  if (compiled.regex) {
    // The window, past the file's end zeros, read as ISO-8859-1.
    const window = new Uint8Array(length + range);
    window.set(data.subarray(begin, begin + window.length));
    const text = Buffer.from(window).toString('latin1');
    for (let i = 0; i <= range; i += 1) {
      const regex = compiled.regex;
      regex.lastIndex = 0;
      if (regex.test(text.slice(i, i + length))) return true;
    }
    return false;
  }
  if (data.length < begin + length) return false;
  for (let i = 0; i <= range; i += 1) {
    let all = true;
    for (let j = 0; all && j < length; j += 1) {
      let masked = (data[begin + i + j] ?? 0) & (compiled.mask[j] ?? 0xff);
      // Character.toLowerCase of a sign-extended byte: only ASCII letters change.
      if (ignoreCase && masked >= 0x41 && masked <= 0x5a) masked += 0x20;
      all = masked === compiled.pattern[j];
    }
    if (all) return true;
  }
  return false;
}

function holds(tree: Tree, data: Uint8Array): boolean {
  if ('and' in tree) return tree.and.every((clause) => holds(clause, data));
  if ('or' in tree) return tree.or.some((clause) => holds(clause, data));
  if ('of' in tree) {
    let count = 0;
    for (const clause of tree.of) if (holds(clause, data) && ++count >= tree.min) return true;
    return false;
  }
  return matches(tree, data);
}

/** TextDetector over the bytes read: Tika's TextStatistics. */
function textType(data: Uint8Array): string {
  const counts = new Array<number>(256).fill(0);
  for (const byte of data) counts[byte] = (counts[byte] ?? 0) + 1;
  const count = (from: number, to: number) => {
    let total = 0;
    for (let i = from; i < to; i += 1) total += counts[i] ?? 0;
    return total;
  };
  const total = data.length;
  const control = count(0, 0x20);
  const safe = [0x09, 0x0a, 0x0d, 0x0c, 0x1b].reduce((sum, byte) => sum + (counts[byte] ?? 0), 0);
  const ascii = count(0x20, 0x80);
  const mostlyAscii =
    total > 0 && (control - safe) * 100 < total * 2 && (ascii + safe) * 100 > total * 90;
  const leading = [count(0xc0, 0xe0), count(0xe0, 0xf0), count(0xf0, 0xf8)];
  let utf8 = ascii;
  let expected = 0;
  leading.forEach((n, i) => {
    utf8 += n;
    expected += (i + 1) * n;
  });
  const continuation = count(0x80, 0xc0);
  // Tika also asks that no byte from 0xf8 be counted, over a range it writes
  // as 0xf80 to 0x100: empty, so never refused for it.
  const looksUtf8 =
    utf8 > 0 &&
    continuation <= expected &&
    continuation >= expected - 3 &&
    (control - safe) * 100 < utf8 * 2;
  return mostlyAscii || looksUtf8 ? 'text/plain' : OCTET_STREAM;
}

// ------------------------------------------------------------------- XML

/** Whether every character is XML 1.0's Char: tab, line feed, carriage return, and from space up but surrogates alone, U+FFFE and U+FFFF. */
function xmlChars(text: string): boolean {
  for (const c of text) {
    const code = c.codePointAt(0) ?? 0;
    if (
      code < 0x20
        ? code !== 0x09 && code !== 0x0a && code !== 0x0d
        : code >= 0xd800 && code <= 0xdfff
    )
      return false;
    if (code === 0xfffe || code === 0xffff) return false;
  }
  return true;
}
/** XML 1.0's (fifth edition) NameStartChar, colon aside, as code point ranges. */
const NAME_START: [number, number][] = [
  [0x41, 0x5a],
  [0x5f, 0x5f],
  [0x61, 0x7a],
  [0xc0, 0xd6],
  [0xd8, 0xf6],
  [0xf8, 0x2ff],
  [0x370, 0x37d],
  [0x37f, 0x1fff],
  [0x200c, 0x200d],
  [0x2070, 0x218f],
  [0x2c00, 0x2fef],
  [0x3001, 0xd7ff],
  [0xf900, 0xfdcf],
  [0xfdf0, 0xfffd],
  [0x10000, 0xeffff],
];
/** And the further characters of NameChar. */
const NAME_MORE: [number, number][] = [
  [0x2d, 0x2e],
  [0x30, 0x39],
  [0xb7, 0xb7],
  [0x300, 0x36f],
  [0x203f, 0x2040],
];
const within = (ranges: [number, number][], code: number) =>
  ranges.some(([low, high]) => code >= low && code <= high);

/** The XML name (a colon allowed anywhere; namespaces are checked apart) at `at`, or null. */
function nameAt(text: string, at: number): string | null {
  let end = at;
  for (const c of text.slice(at)) {
    const code = c.codePointAt(0) ?? 0;
    const allowed =
      code === 0x3a || within(NAME_START, code) || (end > at && within(NAME_MORE, code));
    if (!allowed) break;
    end += c.length;
  }
  return end > at ? text.slice(at, end) : null;
}
const XML_SPACE = /[ \t\r\n]+/y;

/** Charsets whose bytes below 0x80 are ASCII, read here as ISO-8859-1 (names as an XML declaration may give them). */
const SINGLE_BYTE = /^(?:ISO[-_]?8859[-_]\d+|LATIN\d|L\d|WINDOWS-125\d|CP125\d)$/;

/**
 * The text the parser reads, and whether a prefix of it was read from the
 * bytes without a fault: the declared encoding (UTF-8 when none), after any
 * byte-order mark; or null when the parser cannot read it at all. A fault
 * past the root's start tag is never reached: the parser stops there.
 */
function xmlText(data: Uint8Array): { text: string; sound: (length: number) => boolean } | null {
  const bytes = Buffer.from(data);
  const utf16 = (encoding: 'utf-16be' | 'utf-16le', from: number) => {
    const text = new TextDecoder(encoding).decode(bytes.subarray(from));
    // A lone surrogate is a character XML refuses, read as U+FFFD: not judged.
    return { text, sound: () => true };
  };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return utf16('utf-16be', 2);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return utf16('utf-16le', 2);
  if (bytes[0] === 0x00 && bytes[1] === 0x3c && bytes[2] === 0x00 && bytes[3] === 0x3f)
    return utf16('utf-16be', 0);
  if (bytes[0] === 0x3c && bytes[1] === 0x00 && bytes[2] === 0x3f && bytes[3] === 0x00)
    return utf16('utf-16le', 0);
  const from = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const body = bytes.subarray(from);
  // The declaration is ASCII in any of the encodings read here.
  const head = body.subarray(0, 200).toString('latin1');
  const declared = /^<\?xml[ \t\r\n][^>]*?encoding[ \t\r\n]*=[ \t\r\n]*(["'])([^"']*)\1/.exec(head);
  const encoding = (declared?.[2] ?? 'UTF-8').toUpperCase();
  if (encoding === 'UTF-8' || encoding === 'UTF8') {
    const text = body.toString('utf8');
    // Read without a fault where the text's own bytes are the file's.
    return {
      text,
      sound: (length) => {
        const prefix = Buffer.from(text.slice(0, length), 'utf8');
        return prefix.equals(body.subarray(0, prefix.length));
      },
    };
  }
  const text = body.toString('latin1');
  if (encoding === 'US-ASCII' || encoding === 'ASCII')
    return { text, sound: (length) => body.subarray(0, length).every((byte) => byte < 0x80) };
  if (SINGLE_BYTE.test(encoding)) return { text, sound: () => true };
  return null;
}

/**
 * Whether Tika's XmlRootExtractor finds a root element: the parser reads
 * the prolog and the whole of the root's start tag without a fatal error.
 */
export function hasXmlRoot(data: Uint8Array): boolean {
  const read = xmlText(data);
  if (read === null) return false;
  const { text } = read;
  let at = 0;
  const space = () => {
    XML_SPACE.lastIndex = at;
    const found = XML_SPACE.exec(text);
    if (!found) return false;
    at += found[0].length;
    return true;
  };
  const name = () => {
    const found = nameAt(text, at);
    if (found !== null) at += found.length;
    return found;
  };
  const literal = (word: string) => {
    if (!text.startsWith(word, at)) return false;
    at += word.length;
    return true;
  };
  const quoted = () => {
    const quote = text[at];
    if (quote !== '"' && quote !== "'") return null;
    const close = text.indexOf(quote, at + 1);
    if (close === -1) return null;
    const value = text.slice(at + 1, close);
    at = close + 1;
    return value;
  };
  const chars = (from: number, to: number) => xmlChars(text.slice(from, to));
  const entities = new Set(['lt', 'gt', 'amp', 'apos', 'quot']);
  let externalSubset = false;
  /** The parameter entities declared: their text, or undefined for an external one. */
  const parameters = new Map<string, string | undefined>();

  // The declaration.
  if (/^<\?xml[ \t\r\n]/.test(text)) {
    at = 5;
    space();
    if (!literal('version')) return false;
    space();
    if (!literal('=')) return false;
    space();
    const version = quoted();
    if (version !== '1.0' && version !== '1.1') return false;
    let spaced = space();
    if (spaced && text.startsWith('encoding', at)) {
      at += 8;
      space();
      if (!literal('=')) return false;
      space();
      if (!/^[A-Za-z][A-Za-z0-9._-]*$/.test(quoted() ?? '')) return false;
      spaced = space();
    }
    if (spaced && text.startsWith('standalone', at)) {
      at += 10;
      space();
      if (!literal('=')) return false;
      space();
      const standalone = quoted();
      if (standalone !== 'yes' && standalone !== 'no') return false;
      space();
    }
    if (!literal('?>')) return false;
  }
  let doctype = false;
  for (;;) {
    space();
    if (text.startsWith('<!--', at)) {
      const close = text.indexOf('--', at + 4);
      if (close === -1 || text[close + 2] !== '>' || !chars(at + 4, close)) return false;
      at = close + 3;
    } else if (text.startsWith('<?', at)) {
      at += 2;
      const target = name();
      if (!target || target.toLowerCase() === 'xml' || target.includes(':')) return false;
      const close = text.indexOf('?>', at);
      if (close === -1) return false;
      if (close > at && !/^[ \t\r\n]/.test(text.slice(at, close))) return false;
      if (!chars(at, close)) return false;
      at = close + 2;
    } else if (text.startsWith('<!DOCTYPE', at)) {
      if (doctype) return false;
      doctype = true;
      at += 9;
      if (!space() || !name()) return false;
      const before = at;
      if (space()) {
        if (literal('SYSTEM')) {
          if (!space() || quoted() === null) return false;
          externalSubset = true;
        } else if (literal('PUBLIC')) {
          if (!space()) return false;
          const id = quoted();
          if (id === null || !/^[ \r\na-zA-Z0-9\-'()+,./:=?;!*#@$_%]*$/.test(id)) return false;
          if (!space() || quoted() === null) return false;
          externalSubset = true;
        } else at = before;
      }
      space();
      if (text[at] === '[') {
        // Skimmed: its end, past quoted text and comments, and the general entities it declares.
        at += 1;
        for (;;) {
          if (at >= text.length) return false;
          if (text[at] === ']') break;
          if (text.startsWith('<!--', at)) {
            const close = text.indexOf('-->', at + 4);
            if (close === -1) return false;
            at = close + 3;
          } else if (text[at] === '"' || text[at] === "'") {
            if (quoted() === null) return false;
          } else if (text.startsWith('<!ENTITY', at)) {
            at += 8;
            space();
            if (text[at] === '%') {
              at += 1;
              space();
              const declared = name();
              space();
              const value = text[at] === '"' || text[at] === "'" ? quoted() : null;
              if (declared) parameters.set(declared, value ?? undefined);
            } else {
              const declared = name();
              if (declared) entities.add(declared);
            }
          } else if (text[at] === '%') {
            // A parameter entity: its text, when declared here, must be declarations.
            at += 1;
            const reference = name();
            if (!reference || text[at] !== ';') return false;
            at += 1;
            const value = parameters.get(reference);
            if (value === undefined) externalSubset = true;
            else if (!/^[ \t\r\n]*(?:<[!?]|$)/.test(value)) return false;
          } else at += 1;
        }
        at += 1;
        space();
      }
      if (!literal('>')) return false;
    } else break;
  }

  // The root's start tag.
  if (!literal('<')) return false;
  const element = name();
  if (!element) return false;
  const attributes = new Map<string, string>();
  for (;;) {
    const spaced = space();
    if (text.startsWith('/>', at) || text[at] === '>') break;
    if (!spaced) return false;
    const attribute = name();
    if (!attribute || attributes.has(attribute)) return false;
    space();
    if (!literal('=')) return false;
    space();
    const value = quoted();
    if (value === null || value.includes('<') || !xmlChars(value)) return false;
    for (const reference of value.matchAll(/&([^;]*);|&/g)) {
      const ref = reference[1];
      if (ref === undefined) return false;
      const numeric = /^#(?:x([0-9a-fA-F]+)|([0-9]+))$/.exec(ref);
      if (numeric) {
        const code = numeric[1] ? parseInt(numeric[1], 16) : Number(numeric[2]);
        if (code > 0x10ffff || !xmlChars(String.fromCodePoint(code))) return false;
      } else if (!entities.has(ref) && !externalSubset) return false;
    }
    attributes.set(attribute, value);
  }
  // Namespaces: one colon at most, between two parts, and each prefix bound.
  const bound = new Set(['xml']);
  for (const [attribute, value] of attributes) {
    if (attribute.startsWith('xmlns:')) {
      if (value === '' || attribute === 'xmlns:xmlns') return false;
      bound.add(attribute.slice(6));
    }
  }
  const qualified = (qname: string) => {
    // A leading colon names no prefix.
    const parts = (qname.startsWith(':') ? qname.slice(1) : qname).split(':');
    if (parts.length === 1) return true;
    if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
    return parts[0] === 'xmlns' || bound.has(parts[0]);
  };
  if (!qualified(element) || element.startsWith('xmlns:')) return false;
  if (!text.startsWith('/>', at) && text[at] !== '>') return false;
  at += text[at] === '>' ? 1 : 2;
  return [...attributes.keys()].every(qualified) && read.sound(at);
}

/** The type Tika's detector names for these bytes. */
export function sniffedType(content: Uint8Array): string {
  const data = content.subarray(0, SNIFFED_BYTES);
  if (data.length === 0) return OCTET_STREAM;
  const list = magicList();
  const first = list.find((magic) => holds(magic.tree, data));
  if (!first) return textType(data);
  if (first.type !== 'application/xml') return first.type;
  if (hasXmlRoot(data)) return 'application/xml';
  return list.some((magic) => magic.type === 'text/html' && holds(magic.tree, data))
    ? 'text/html'
    : 'text/plain';
}

/** isAcceptedContentType: a type naming text/plain or text/csv. */
export function acceptedUpload(content: Uint8Array): boolean {
  const type = sniffedType(content);
  return type.includes('text/plain') || type.includes('text/csv');
}
