/**
 * Java's text and number semantics, as the content service reproduces them
 * (spec 014, research R1 layer 1): case folding by Java's own table, String's
 * trims and split, Integer and Long parsing, the hashes Java's collections
 * order by. Moved unchanged from service.ts.
 */
import { isUtf8 } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { JavaHashMap } from './java-hashmap.ts';

/**
 * case-snapshot.json: each UTF-16 unit whose upper (or lower) case differs,
 * then that case -- unit, case, unit, case, ... (snapshot-case.ts).
 */
export interface CaseSnapshot {
  upper: number[];
  lower: number[];
}

/** case-snapshot.json, as two maps from a UTF-16 unit to its case, read on first use. */
let javaCase: { upper: Map<number, number>; lower: Map<number, number> } | undefined;

/**
 * String.CASE_INSENSITIVE_ORDER: per UTF-16 unit, equal if their upper cases
 * are, else ordered by the lower cases of those upper cases (so the long s, ſ,
 * sorts as s) -- each the JVM's Character mapping
 * (case-snapshot.json; snapshot-case.ts says why not JavaScript's).
 */
export function caseInsensitive(a: string, b: string): number {
  if (!javaCase) {
    const { upper, lower } = JSON.parse(
      readFileSync(new URL('./case-snapshot.json', import.meta.url), 'utf8')
    ) as CaseSnapshot;
    const pairs = (flat: number[]) =>
      new Map(
        flat.flatMap((unit, at) => (at % 2 ? [] : [[unit, flat[at + 1]] as [number, number]]))
      );
    javaCase = { upper: pairs(upper), lower: pairs(lower) };
  }
  const length = Math.min(a.length, b.length);
  for (let at = 0; at < length; at += 1) {
    const x = a.charCodeAt(at);
    const y = b.charCodeAt(at);
    if (x === y) continue;
    const upperX = javaCase.upper.get(x) ?? x;
    const upperY = javaCase.upper.get(y) ?? y;
    const lowerX = javaCase.lower.get(upperX) ?? upperX;
    const lowerY = javaCase.lower.get(upperY) ?? upperY;
    if (lowerX !== lowerY) return lowerX - lowerY;
  }
  return a.length - b.length;
}

/** Long.hashCode, as an int: the value's two halves XORed. */
function longHash(value: number) {
  const big = BigInt.asUintN(64, BigInt(value));
  return Number(BigInt.asIntN(32, big ^ (big >> 32n)));
}

/**
 * graph-core's DatabaseObject.hashCode: dbId, then stId, then displayName,
 * 31 apart, 0 for a missing one. Equal objects (the same three) are one.
 */
function databaseObjectHash({
  dbId,
  stId,
  displayName,
}: {
  dbId: number | null;
  stId: string | null;
  displayName: string | null;
}) {
  let result = dbId == null ? 0 : longHash(dbId);
  result = (Math.imul(31, result) + (stId == null ? 0 : JavaHashMap.stringHash(stId))) | 0;
  return (
    (Math.imul(31, result) + (displayName == null ? 0 : JavaHashMap.stringHash(displayName))) | 0
  );
}

/** A java.util.HashSet of DatabaseObjects, in its iteration order. */
export function databaseObjectSet<T extends { properties: Record<string, unknown> }>(
  objects: T[]
): T[] {
  const byKey = new Map<string, T>();
  const keyOf = (object: T) => {
    const { dbId, stId, displayName } = object.properties;
    return JSON.stringify([dbId ?? null, stId ?? null, displayName ?? null]);
  };
  const set = new JavaHashMap<string, boolean>({
    hash: (key: string) => {
      // As keyOf wrote them: the graph's dbId, stId and displayName, or null.
      const [dbId, stId, displayName] = JSON.parse(key) as [
        number | null,
        string | null,
        string | null,
      ];
      return databaseObjectHash({ dbId, stId, displayName });
    },
  });
  for (const object of objects) {
    const key = keyOf(object);
    if (!byKey.has(key)) byKey.set(key, object);
    set.set(key, true);
  }
  // Every key in the set was put in byKey first.
  return [...set.keys()].map((key) => byKey.get(key) as T);
}

/**
 * Java's String.trim: every character up to U+0020 off both ends, control
 * characters included, and nothing above it -- a no-break space stays.
 */
export function javaTrim(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) <= 0x20) start += 1;
  while (end > start && text.charCodeAt(end - 1) <= 0x20) end -= 1;
  return text.slice(start, end);
}

/**
 * StringUtils.isNumeric, which Java's id and species readers use: non-empty,
 * and every UTF-16 unit a decimal digit. Per unit rather than per code point,
 * because that is what Java tests -- a digit outside the BMP (U+1D7CF) is a
 * surrogate pair to it, and neither half is a digit.
 */
export function javaNumeric(text: string): boolean {
  if (text.length === 0) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (!/\p{Nd}/u.test(String.fromCharCode(text.charCodeAt(i)))) return false;
  }
  return true;
}

/**
 * A run of digits from any script, as ASCII. Unicode keeps each script's
 * digits in contiguous runs from 0 to 9, some runs back to back, so a digit's
 * value is its distance from the start of its run, modulo ten.
 */
export function asciiDigits(digits: string): string {
  const isDigit = (code: number) => /\p{Nd}/u.test(String.fromCodePoint(code));
  return [...digits]
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      let first = code;
      while (isDigit(first - 1)) first -= 1;
      return String((code - first) % 10);
    })
    .join('');
}

/** Whether this machine stores a UTF-16 unit's low byte first, as Buffer's utf16le reads it. */
const LITTLE_ENDIAN = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1;

/**
 * UTF-16 units as a string, built in pieces: a string grown a character at
 * a time is a chain of millions of small strings, which for 50 MB of text
 * passes a worker's heap (T024's fourth review).
 */
export function unitsText(units: Uint16Array): string {
  // A few units, as most are (an encoded word, a field): one call, no buffer.
  if (units.length <= 256) return String.fromCharCode(...units);
  if (LITTLE_ENDIAN)
    return Buffer.from(units.buffer, units.byteOffset, units.byteLength).toString('utf16le');
  let text = '';
  for (let at = 0; at < units.length; at += 8192)
    text += String.fromCharCode(...units.subarray(at, at + 8192));
  return text;
}
/**
 * Bytes to text as the JDK's UTF-8 decoder (sun.nio.cs.UTF_8: `new String`,
 * InputStreamReader, Tomcat's reading of a path) does with malformed input
 * replaced: each malformed sequence one U+FFFD, its length by the JDK's
 * rules -- an encoded surrogate (ED A0 80) is one, where the WHATWG decoder
 * Node uses makes three -- and an incomplete sequence at the end one more.
 * Well-formed bytes, which both decoders read alike, are read by Node's.
 * Linear, and built as units, never a character at a time.
 */
export function javaUtf8(input: ArrayLike<number>): string {
  const bytes = input instanceof Uint8Array ? input : Uint8Array.from(input);
  if (isUtf8(bytes))
    return Buffer.isBuffer(bytes)
      ? bytes.toString('utf8')
      : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString('utf8');
  // Every read below is inside `bytes`: each branch checks how many are left.
  const byte = (at: number) => bytes[at] as number;
  const continuation = (b: number) => (b & 0xc0) === 0x80;
  const malformed3 = (b1: number, b2: number) =>
    (b1 === 0xe0 && (b2 & 0xe0) === 0x80) || !continuation(b2);
  const malformed4 = (b1: number, b2: number) =>
    b1 > 0xf4 ||
    (b1 === 0xf0 && (b2 < 0x90 || b2 > 0xbf)) ||
    (b1 === 0xf4 && (b2 & 0xf0) !== 0x80) ||
    !continuation(b2);
  // No byte gives more than one unit: a four-byte sequence gives two.
  const units = new Uint16Array(bytes.length + 1);
  let size = 0;
  let at = 0;
  while (at < bytes.length) {
    const b1 = byte(at);
    const left = bytes.length - at;
    if (b1 < 0x80) {
      units[size++] = b1;
      at += 1;
    } else if (b1 >= 0xc2 && b1 <= 0xdf) {
      if (left < 2) break;
      if (!continuation(byte(at + 1))) {
        units[size++] = 0xfffd;
        at += 1;
        continue;
      }
      units[size++] = ((b1 & 0x1f) << 6) | (byte(at + 1) & 0x3f);
      at += 2;
    } else if (b1 >= 0xe0 && b1 <= 0xef) {
      if (left < 3) {
        if (left > 1 && malformed3(b1, byte(at + 1))) {
          units[size++] = 0xfffd;
          at += 1;
          continue;
        }
        break;
      }
      const [b2, b3] = [byte(at + 1), byte(at + 2)];
      if (malformed3(b1, b2) || !continuation(b3)) {
        units[size++] = 0xfffd;
        at += malformed3(b1, b2) ? 1 : 2;
        continue;
      }
      const char = ((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      units[size++] = char >= 0xd800 && char <= 0xdfff ? 0xfffd : char;
      at += 3;
    } else if (b1 >= 0xf0 && b1 <= 0xf7) {
      if (left < 4) {
        if (b1 > 0xf4 || (left > 1 && malformed4(b1, byte(at + 1)))) {
          units[size++] = 0xfffd;
          at += 1;
          continue;
        }
        if (left > 2 && !continuation(byte(at + 2))) {
          units[size++] = 0xfffd;
          at += 2;
          continue;
        }
        break;
      }
      const [b2, b3, b4] = [byte(at + 1), byte(at + 2), byte(at + 3)];
      const point = ((b1 & 0x07) << 18) | ((b2 & 0x3f) << 12) | ((b3 & 0x3f) << 6) | (b4 & 0x3f);
      if (
        !continuation(b2) ||
        !continuation(b3) ||
        !continuation(b4) ||
        point < 0x10000 ||
        point > 0x10ffff
      ) {
        units[size++] = 0xfffd;
        at += malformed4(b1, b2) ? 1 : !continuation(b3) ? 2 : 3;
        continue;
      }
      units[size++] = 0xd7c0 + (point >> 10);
      units[size++] = 0xdc00 | (point & 0x3ff);
      at += 4;
    } else {
      units[size++] = 0xfffd;
      at += 1;
    }
  }
  // What is left is an incomplete sequence: one replacement for all of it.
  if (at < bytes.length) units[size++] = 0xfffd;
  return unitsText(units.subarray(0, size));
}

/** A java.lang.NumberFormatException, carrying Java's message. */
export class JavaNumberFormat extends Error {}

/**
 * Character.isWhitespace as the service's JVM has it: the space,
 * line and paragraph separators but the no-break ones, and the ASCII controls
 * \t-\r and \u001C-\u001F.
 */
const JAVA_WHITESPACE_RANGES: [number, number][] = [
  [0x09, 0x0d],
  [0x1c, 0x20],
  [0x1680, 0x1680],
  [0x2000, 0x2006],
  [0x2008, 0x200a],
  [0x2028, 0x2029],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
];
const JAVA_WHITESPACE = new RegExp(
  `[${JAVA_WHITESPACE_RANGES.map(
    ([from, to]) => `${String.fromCharCode(from)}-${String.fromCharCode(to)}`
  ).join('')}]`,
  'g'
);

/** Character.isWhitespace(char) for one UTF-16 code unit, as JAVA_WHITESPACE. */
export function isJavaWhitespace(code: number): boolean {
  return JAVA_WHITESPACE_RANGES.some(([from, to]) => code >= from && code <= to);
}

/**
 * An element a loop's bound says is there, which noUncheckedIndexedAccess
 * cannot see. Absent, this service has a bug: thrown, not read as undefined.
 */
export function present<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('read past the end of a list');
  return value;
}

/** Spring's StringUtils.trimAllWhitespace. */
export function javaTrimAll(text: string): string {
  return text.replace(JAVA_WHITESPACE, '');
}

/**
 * NumberUtils.parseNumber(text, Integer.class), or Long.class for 64 bits:
 * Integer's as a number, Long's as a bigint.
 */
export function javaParseInteger(text: string, bits?: 32): number;

export function javaParseInteger(text: string, bits: 64): bigint;

export function javaParseInteger(text: string, bits = 32): number | bigint {
  const trimmed = javaTrimAll(text);
  const at = trimmed.startsWith('-') ? 1 : 0;
  const hex =
    trimmed.startsWith('0x', at) || trimmed.startsWith('0X', at) || trimmed.startsWith('#', at);
  const value = hex ? javaDecode(trimmed, bits) : javaParseInt(trimmed, 10, bits);
  return bits === 32 ? Number(value) : value;
}

/** Integer.decode, or Long.decode, as far as parseNumber reaches it. */
function javaDecode(text: string, bits: number): bigint {
  if (text === '') throw new JavaNumberFormat('Zero length string');
  let index = 0;
  let radix = 10;
  const negative = text[0] === '-';
  if (negative || text[0] === '+') index += 1;
  if (text.startsWith('0x', index) || text.startsWith('0X', index)) {
    index += 2;
    radix = 16;
  } else if (text.startsWith('#', index)) {
    index += 1;
    radix = 16;
  } else if (text.startsWith('0', index) && text.length > 1 + index) {
    index += 1;
    radix = 8;
  }
  if (text.startsWith('-', index) || text.startsWith('+', index)) {
    throw new JavaNumberFormat('Sign character in wrong position');
  }
  const rest = text.slice(index);
  try {
    const result = javaParseInt(rest, radix, bits);
    return negative ? BigInt.asIntN(bits, -result) : result;
  } catch (failure) {
    if (!(failure instanceof JavaNumberFormat)) throw failure;
    // Java retries with the sign attached, for the one value that needs it
    // (-0x80000000), and that attempt's message is the one reported.
    return javaParseInt(negative ? `-${rest}` : rest, radix, bits);
  }
}

/**
 * Integer.parseInt(text, radix), or Long.parseLong for 64 bits, as the
 * service's JVM has them, per UTF-16 unit. A bigint either way.
 */
export function javaParseInt(text: string, radix: number, bits: number): bigint {
  const refuse = (): never => {
    throw new JavaNumberFormat(`For input string: "${text}"`);
  };
  if (text.length === 0) refuse();
  const min = -(1n << BigInt(bits - 1));
  let i = 0;
  let negative = false;
  let limit = min + 1n;
  // Not empty: refused above.
  if (text.charAt(0) < '0') {
    if (text.charAt(0) === '-') {
      negative = true;
      limit = min;
    } else if (text.charAt(0) !== '+') refuse();
    if (text.length === 1) refuse();
    i += 1;
  }
  const base = BigInt(radix);
  const multmin = limit / base;
  let result = 0n;
  while (i < text.length) {
    const digit = javaDigit(text.charAt(i), radix);
    i += 1;
    if (digit < 0 || result < multmin) refuse();
    result *= base;
    if (result < limit + BigInt(digit)) refuse();
    result -= BigInt(digit);
  }
  return negative ? result : -result;
}

/**
 * Character.digit(char, radix): a decimal digit of any script, and for hex the
 * Latin letters A-F in either case, fullwidth ones included.
 */
function javaDigit(char: string, radix: number): number {
  const code = char.charCodeAt(0);
  if (radix === 16) {
    for (const start of [0x41, 0x61, 0xff21, 0xff41]) {
      if (code >= start && code <= start + 5) return code - start + 10;
    }
  }
  if (!/\p{Nd}/u.test(char)) return -1;
  const value = Number(asciiDigits(char));
  return value < radix ? value : -1;
}

/** String.split on a literal or a pattern, as Java's: trailing empty strings removed. */
export function javaSplit(text: string, separator: string | RegExp): string[] {
  const parts = text.split(separator);
  // No separator at all is the text itself, even empty; otherwise every
  // trailing empty string goes, so "," is nothing at all.
  if (parts.length === 1) return parts;
  while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop();
  return parts;
}

/** A java.util.HashSet of these strings, added in this order, as its iteration order. */
export function hashSetOf(items: Iterable<string>) {
  const map = new JavaHashMap();
  for (const item of items) map.set(item, true);
  return map;
}

/** A header value as Tomcat writes it: past Latin-1 a '?', a control character a space. */
export function tomcatHeader(text: string) {
  return [...text]
    .map((char) => {
      // One character of the text, so it has a code point.
      const code = char.codePointAt(0) as number;
      if (code > 0xff) return '?';
      return (code < 0x20 && char !== '\t') || code === 0x7f ? ' ' : char;
    })
    .join('');
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * java.util.Base64.getDecoder().decode(String), as Java 11 decodes it: the
 * text taken as ISO-8859-1 bytes (a character past it is '?'), padding
 * optional, and Java's IllegalArgumentException messages for the rest,
 * thrown as errors carrying them -- which the content service answers as a
 * 500. analysis-core reads a token with it (Tokenizer.getName).
 */
export function javaBase64Decode(text: string): Uint8Array {
  // String.getBytes(ISO_8859_1): signed bytes, as Java's messages print them.
  const src = [...text].flatMap((char) => {
    const code = char.codePointAt(0) as number;
    // Past Latin-1 a '?'; a surrogate pair is one character to Java's encoder.
    return [code > 0xff ? 0x3f : code];
  });
  const sl = src.length;
  if (sl === 0) return new Uint8Array(0);
  if (sl < 2) throw new Error('Input byte[] should at least have 2 bytes for base64 bytes');
  let paddings = 0;
  if (src[sl - 1] === 0x3d) {
    paddings++;
    if (src[sl - 2] === 0x3d) paddings++;
  }
  if (paddings === 0 && (sl & 3) !== 0) paddings = 4 - (sl & 3);
  const out = new Uint8Array(3 * Math.trunc((sl + 3) / 4) - paddings);
  let dp = 0;
  let bits = 0;
  let shiftto = 18;
  let sp = 0;
  while (sp < sl) {
    const byte = src[sp++] as number;
    const b = byte === 0x3d ? -2 : BASE64.indexOf(String.fromCharCode(byte));
    if (b < 0) {
      if (b === -2) {
        if ((shiftto === 6 && (sp === sl || src[sp++] !== 0x3d)) || shiftto === 18)
          throw new Error('Input byte array has wrong 4-byte ending unit');
        break;
      }
      // Integer.toString of the signed byte, in hex.
      const signed = byte > 0x7f ? byte - 0x100 : byte;
      throw new Error(`Illegal base64 character ${signed.toString(16)}`);
    }
    bits |= b << shiftto;
    shiftto -= 6;
    if (shiftto < 0) {
      out[dp++] = (bits >> 16) & 0xff;
      out[dp++] = (bits >> 8) & 0xff;
      out[dp++] = bits & 0xff;
      shiftto = 18;
      bits = 0;
    }
  }
  if (shiftto === 6) out[dp++] = (bits >> 16) & 0xff;
  else if (shiftto === 0) {
    out[dp++] = (bits >> 16) & 0xff;
    out[dp++] = (bits >> 8) & 0xff;
  } else if (shiftto === 12) throw new Error('Last unit does not have enough valid bits');
  if (sp < sl) throw new Error(`Input byte array has incorrect ending byte at ${sp}`);
  return dp === out.length ? out : out.slice(0, dp);
}

/**
 * Double.parseDouble's value for a text it reads, or undefined where it
 * throws NumberFormatException: surrounding characters up to U+0020 trimmed,
 * a sign, then NaN, Infinity, ASCII decimal digits with an optional point
 * and exponent, or a hexadecimal significand with its binary exponent --
 * those two with an optional f, F, d or D after.
 */
export function javaParseDouble(text: string): number | undefined {
  const trimmed = javaTrim(text);
  const match =
    /^([+-]?)(?:(NaN)|(Infinity)|((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)[fFdD]?|0[xX]([0-9a-fA-F]*)(?:\.([0-9a-fA-F]*))?[pP]([+-]?\d+)[fFdD]?)$/.exec(
      trimmed
    );
  if (!match) return undefined;
  const [, sign, nan, infinity, decimal, whole = '', fraction = '', exponent = '0'] = match;
  const negative = sign === '-' ? -1 : 1;
  if (nan) return NaN;
  if (infinity) return negative * Infinity;
  if (decimal !== undefined) return negative * Number(decimal);
  if (whole === '' && fraction === '') return undefined;
  const significand = Number.parseInt(`${whole}${fraction}` || '0', 16) / 16 ** fraction.length;
  return negative * significand * 2 ** Number(exponent);
}

/**
 * java.net.URLDecoder.decode(s, "UTF-8"), which content-service applies to
 * /pathways/top's species on top of the servlet's own decoding: '+' is a
 * space, runs of %XX are bytes decoded as UTF-8 (javaUtf8), and a '%' with
 * fewer than two characters after it, or two that Integer.parseInt(…, 16)
 * refuses, throws Java's own message -- which Java answers as a 500.
 * parseInt takes a sign, so '%-1' is the "negative value" error and '%+F' is
 * 0x0F, as in Java; its digits are Character.digit's.
 */
export function javaUrlDecode(text: string) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '+') {
      out += ' ';
      i += 1;
    } else if (c === '%') {
      const bytes: number[] = [];
      while (i + 2 < text.length && text[i] === '%') {
        bytes.push(javaHexByte(text.slice(i + 1, i + 3)));
        i += 3;
      }
      if (i < text.length && text[i] === '%') {
        throw new Error('URLDecoder: Incomplete trailing escape (%) pattern');
      }
      out += javaUtf8(Uint8Array.from(bytes));
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/** Integer.parseInt(two, 16) as URLDecoder uses it, with its messages. */
function javaHexByte(two: string) {
  const digit = (ch: string) => {
    if (/^[0-9a-fA-F]$/.test(ch)) return parseInt(ch, 16);
    const code = ch.charCodeAt(0);
    // Fullwidth A-F and a-f, which Character.digit accepts.
    if (code >= 0xff21 && code <= 0xff26) return code - 0xff21 + 10;
    if (code >= 0xff41 && code <= 0xff46) return code - 0xff41 + 10;
    if (javaNumeric(ch)) return Number(asciiDigits(ch));
    return -1;
  };
  const refuse = (index: number) =>
    new Error(
      `URLDecoder: Illegal hex characters in escape (%) pattern - Error at index ${index} in: "${two}"`
    );
  let sign = 1;
  let start = 0;
  if (two[0] === '-' || two[0] === '+') {
    sign = two[0] === '-' ? -1 : 1;
    start = 1;
  }
  let value = 0;
  for (let k = start; k < two.length; k += 1) {
    // k is below the length.
    const d = digit(two[k] as string);
    if (d < 0) throw refuse(k);
    value = value * 16 + d;
  }
  value *= sign;
  if (value < 0) {
    throw new Error('URLDecoder: Illegal hex characters in escape (%) pattern - negative value');
  }
  return value;
}
