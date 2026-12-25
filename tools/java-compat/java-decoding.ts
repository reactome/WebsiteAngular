/**
 * Bytes and escapes decoded as Java decodes them (spec 040 T025, research
 * R6): the JDK's UTF-8 decoder and java.net.URLDecoder. Moved unchanged from
 * tools/content-node/java-text.ts. It uses Node's Buffer, so it is not one
 * of the browser-safe modules (boundaries.spec.ts).
 */
import { isUtf8 } from 'node:buffer';
import { asciiDigits, javaNumeric } from './java-strings.ts';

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
