/**
 * Java's charsets as the content service's JVM has them (spec 040 T032a,
 * research R6): Charset.forName's names (charset-snapshot.json) and the
 * JDK's decoders, as `new String` and InputStreamReader read bytes, and
 * StringHttpMessageConverter's encoding of printable ASCII. Moved unchanged
 * from tools/content-node/body.ts. It reads its snapshot with node:fs and
 * uses Node's Buffer, so it is not one of the browser-safe modules
 * (boundaries.spec.ts).
 */
import { readFileSync } from 'node:fs';
import { javaUtf8, unitsText } from './java-decoding.ts';
import { multibyteText } from './java-multibyte.ts';

/** charset-snapshot.json (snapshot-charsets.ts): a charset as the service's JVM has it. */
interface JavaCharset {
  name: string;
  aliases: string[];
  encode: 'ascii' | { prefix: string; chars: string[] } | null;
  table?: string;
  unread?: number[];
  low?: string;
}

let charsets: Map<string, JavaCharset> | undefined;

/**
 * The charset Charset.forName finds for a name -- its canonical name or any
 * alias, in any case -- or undefined where Java has none: Java's names, as
 * measured (charset-snapshot.json), not TextDecoder's.
 */
export function javaCharset(name: string): JavaCharset | undefined {
  charsets ??= new Map(
    (
      JSON.parse(readFileSync(new URL('./charset-snapshot.json', import.meta.url), 'utf8')) as {
        charsets: JavaCharset[];
      }
    ).charsets.flatMap((charset) =>
      [charset.name, ...charset.aliases].map((key): [string, JavaCharset] => [
        key.toLowerCase(),
        charset,
      ])
    )
  );
  return charsets.get(name.toLowerCase());
}

export function knownCharset(name: string) {
  return javaCharset(name) !== undefined;
}

/**
 * The bytes StringHttpMessageConverter writes a text of printable ASCII in,
 * in a charset mediaType has taken, as measured on Java (charset-snapshot.json):
 * the text's own bytes, or each character's after the bytes every write
 * starts with (a byte-order mark); undefined where the JVM has no encoder
 * for it (ISO-2022-CN reads only), which is Java's 500.
 */
export function encodeText(text: string, charset: string): Buffer | undefined {
  const found = javaCharset(charset);
  if (!found?.encode) return undefined;
  if (found.encode === 'ascii') return Buffer.from(text, 'latin1');
  const { prefix, chars } = found.encode;
  return Buffer.from(
    prefix +
      Array.from(text, (char) => {
        const bytes = chars[char.charCodeAt(0) - 0x20];
        if (bytes === undefined) throw new Error(`not printable ASCII: ${JSON.stringify(char)}`);
        return bytes;
      }).join(''),
    'hex'
  );
}

type Decoder = (body: Buffer) => string;
/** A decoder, and whether it reads as InputStreamReader does (`stream`) or as `new String` does. */
type Exact = (body: Buffer, stream: boolean) => string;

/** The bytes `low` gives, by their place in it: 0x20 to 0x7E, then tab, CR and LF. */
const LOW = new Map(
  [...Array.from({ length: 0x5f }, (_, i) => i + 0x20), 9, 13, 10].map((byte, at) => [byte, at])
);

/**
 * The JDK decoders this repeats exactly, by canonical name: the UTF family.
 * x-UTF-16LE-BOM reads a mark either way and is little-endian without one;
 * the UTF-32 -BOM variants read as their order does. UTF-8 by the JDK's own
 * decoder (javaUtf8), whose replacements differ from Node's.
 */
const EXACT: Record<string, Exact> = {
  'UTF-8': javaUtf8,
  'UTF-16': (body, stream) => utf16(body, undefined, false, stream),
  'UTF-16BE': (body) => utf16(body, 'be'),
  'UTF-16LE': (body) => utf16(body, 'le'),
  'x-UTF-16LE-BOM': (body, stream) => utf16(body, undefined, true, stream),
  'UTF-32': (body) => utf32(body, undefined),
  'UTF-32BE': (body) => utf32(body, 'be'),
  'UTF-32LE': (body) => utf32(body, 'le'),
  'X-UTF-32BE-BOM': (body) => utf32(body, 'be'),
  'X-UTF-32LE-BOM': (body) => utf32(body, 'le'),
};

/**
 * Bytes as `new String(bytes, name)` reads them on the service's JVM, a
 * malformed sequence U+FFFD: null where Java has no charset of that name
 * (its UnsupportedEncodingException), undefined where this cannot read
 * these bytes as Java would (readerFor).
 */
export function javaDecode(bytes: Buffer, name: string): string | null | undefined {
  const charset = javaCharset(name);
  if (!charset) return null;
  return readerFor(charset, bytes)?.(bytes);
}

/** The canonical name of the charset Charset.forName finds for `name`, or undefined. */
export function javaCharsetName(name: string): string | undefined {
  return javaCharset(name)?.name;
}

/**
 * How to read a body in a Java charset, or undefined where this cannot read
 * it as Java does, from what was measured on Java (charset-snapshot.json).
 * The UTF family by the JDK's rules (EXACT), CESU-8 where well-formed; a
 * single-byte charset by its table, exactly, and a shifting EBCDIC one the
 * same way while no shift-out byte comes; and in any other charset, a body
 * of printable ASCII, tab, CR and LF by what each of those bytes reads as
 * (no escape or shift in it to change a stateful charset's state); and
 * past those, in a multi-byte charset TextDecoder also reads (GBK, Big5,
 * EUC-KR, Shift_JIS and the like, but stateful ISO-2022-JP), a body made
 * only of the units the JDK and TextDecoder were found to read alike, by
 * TextDecoder (java-multibyte.ts; the two differ elsewhere: a mapping, a
 * replacement, how far a malformed sequence reaches). Otherwise undefined,
 * which the callers answer with node's own 415. Each reading is linear,
 * and builds its text as units (unitsText).
 * `stream`: as an InputStreamReader reads the body (Spring's text/plain),
 * not as `new String` (a form field); they differ only in UTF-16 (utf16).
 */
export function readerFor(charset: JavaCharset, body: Buffer, stream = false): Decoder | undefined {
  const exact = EXACT[charset.name];
  if (exact) return (bytes) => exact(bytes, stream);
  if (charset.name === 'CESU-8') {
    const text = cesu8(body);
    return text === undefined ? undefined : () => text;
  }
  const { table, unread = [] } = charset;
  if (table && !body.some((byte) => unread.includes(byte)))
    return (bytes) =>
      mapped(
        bytes,
        codesOf(charset, 'table', (byte) => table.charCodeAt(byte))
      );
  const { low } = charset;
  if (low && body.every((byte) => LOW.has(byte)))
    return (bytes) =>
      mapped(
        bytes,
        codesOf(charset, 'low', (byte) => low.charCodeAt(LOW.get(byte) ?? 0))
      );
  const text = multibyteText(charset.name, body);
  return text === undefined ? undefined : () => text;
}

/** Each charset's unit for every byte, by its table or its `low`, made once. */
const CODES = new Map<string, Uint16Array>();
function codesOf(charset: JavaCharset, by: 'table' | 'low', code: (byte: number) => number) {
  const key = `${by} ${charset.name}`;
  let codes = CODES.get(key);
  if (!codes) {
    codes = new Uint16Array(256);
    for (let byte = 0; byte < 256; byte += 1) codes[byte] = code(byte);
    CODES.set(key, codes);
  }
  return codes;
}

/** Each byte as one unit, by `codes`: in a loop, as TypedArray.from would first list them all. */
function mapped(bytes: Buffer, codes: Uint16Array): string {
  const units = new Uint16Array(bytes.length);
  for (let at = 0; at < bytes.length; at += 1) units[at] = codes[bytes[at] as number] as number;
  return unitsText(units);
}

/**
 * A well-formed CESU-8 body as the JDK's decoder reads it -- UTF-8 whose
 * characters past U+FFFF are their two surrogates, three bytes each --
 * or undefined for one that is not well-formed, whose replacements this
 * does not repeat: a stray or missing continuation byte, an overlong form,
 * a four-byte sequence, a surrogate without its pair.
 */
function cesu8(body: Buffer): string | undefined {
  const units = new Uint16Array(body.length);
  let size = 0;
  const continuation = (at: number) => at < body.length && ((body[at] as number) & 0xc0) === 0x80;
  for (let at = 0; at < body.length;) {
    const lead = body[at] as number;
    if (lead < 0x80) {
      units[size++] = lead;
      at += 1;
    } else if (lead >= 0xc2 && lead <= 0xdf && continuation(at + 1)) {
      units[size++] = ((lead & 0x1f) << 6) | ((body[at + 1] as number) & 0x3f);
      at += 2;
    } else if (
      lead >= 0xe0 &&
      lead <= 0xef &&
      continuation(at + 1) &&
      continuation(at + 2) &&
      !(lead === 0xe0 && (body[at + 1] as number) < 0xa0)
    ) {
      units[size++] =
        ((lead & 0x0f) << 12) |
        (((body[at + 1] as number) & 0x3f) << 6) |
        ((body[at + 2] as number) & 0x3f);
      at += 3;
    } else return undefined;
  }
  // A lone surrogate Java writes out as '?' somewhere on the way: not repeated.
  for (let at = 0; at < size; at += 1) {
    const unit = units[at] as number;
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = at + 1 < size ? (units[at + 1] as number) : 0;
      if (next < 0xdc00 || next > 0xdfff) return undefined;
      at += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) return undefined;
  }
  return unitsText(units.subarray(0, size));
}

/**
 * The JDK's UTF-16 decoders (sun.nio.cs.UnicodeDecoder), as `new String`
 * and InputStreamReader run them, malformed input replaced. With no order
 * given, the first two bytes, if a byte-order mark, decide it and are
 * dropped (U+FFFE little-endian), and without one it is big-endian
 * (little-endian for x-UTF-16LE-BOM, `little`); with an order, a mark is a
 * character. Then, unit by unit: a reversed mark (U+FFFE) is malformed, two
 * bytes; a high surrogate takes the next unit with it, a pair if it is a
 * low surrogate, else four malformed bytes, one U+FFFD; a lone low surrogate
 * is two. Whatever is left at the end, an odd byte or a high surrogate with
 * or without one, is one U+FFFD for all of it -- except read as a stream
 * (`stream`): JDK 11's StreamDecoder resets the decoder at the end of the
 * stream and decodes what is left afresh, so with no order given it is read
 * again by its own first bytes or the default order, whatever the mark at
 * the start said (FF FE 00 D8 is U+00D8, not U+FFFD; DecodeProbe).
 */
function utf16(
  body: Buffer,
  order: 'be' | 'le' | undefined,
  littleByDefault = false,
  stream = false
): string {
  // Every read below is inside `body`: each checks the length first.
  const byte = (at: number) => body[at] as number;
  let at = 0;
  let little = order === 'le' || littleByDefault;
  if (order === undefined && body.length >= 2) {
    if (byte(0) === 0xfe && byte(1) === 0xff) {
      at = 2;
      little = false;
    } else if (byte(0) === 0xff && byte(1) === 0xfe) {
      at = 2;
      little = true;
    }
  }
  const unitAt = (from: number) =>
    little ? byte(from) | (byte(from + 1) << 8) : (byte(from) << 8) | byte(from + 1);
  const isLow = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;
  const units = new Uint16Array(Math.ceil(body.length / 2));
  let size = 0;
  while (body.length - at >= 2) {
    const unit = unitAt(at);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      // Too few bytes for its pair: what is left is one replacement, below.
      if (body.length - at < 4) break;
      const next = unitAt(at + 2);
      if (isLow(next)) {
        units[size++] = unit;
        units[size++] = next;
      } else units[size++] = 0xfffd;
      at += 4;
    } else {
      units[size++] = isLow(unit) || unit === 0xfffe ? 0xfffd : unit;
      at += 2;
    }
  }
  if (at < body.length) {
    if (stream && order === undefined)
      return unitsText(units.subarray(0, size)) + utf16(body.subarray(at), order, littleByDefault);
    units[size++] = 0xfffd;
  }
  return unitsText(units.subarray(0, size));
}

/**
 * The JDK's UTF-32 decoders: a leading byte-order mark is dropped -- and,
 * with no order given, decides it (big-endian without one) -- unless it is
 * the other order's mark; a value past U+10FFFF, or a short last group, is
 * U+FFFD. A surrogate's value is that unit, alone, as the JDK leaves it
 * (DecodeProbe).
 */
function utf32(body: Buffer, order: 'be' | 'le' | undefined): string {
  let at = 0;
  let little = order === 'le';
  if (body.length >= 4) {
    const first = body.readUInt32BE(0);
    if (first === 0xfeff && order !== 'le') {
      at = 4;
      little = false;
    } else if (first === 0xfffe0000 && order !== 'be') {
      at = 4;
      little = true;
    }
  }
  const units = new Uint16Array(Math.ceil(body.length / 2));
  let size = 0;
  for (; at + 3 < body.length; at += 4) {
    const point = little ? body.readUInt32LE(at) : body.readUInt32BE(at);
    if (point > 0x10ffff) units[size++] = 0xfffd;
    else if (point > 0xffff) {
      units[size++] = 0xd7c0 + (point >> 10);
      units[size++] = 0xdc00 | (point & 0x3ff);
    } else units[size++] = point;
  }
  if (at < body.length) units[size++] = 0xfffd;
  return unitsText(units.subarray(0, size));
}
