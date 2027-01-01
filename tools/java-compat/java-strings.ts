/**
 * Java's String and number text as the parsers read and write it (spec 040
 * T025, research R6): String.trim and split, StringUtils.isNumeric,
 * Double.parseDouble's grammar (Double.valueOf's too), java.util.Base64's
 * decoder, MessageFormat's grouped numbers and Character.isWhitespace (T032a),
 * moved unchanged from tools/content-node (java-text.ts,
 * custom-interactors-parse.ts); and, for analysis-core's input parser (T030),
 * regex's \s, StringTokenizer and commons-lang3's escapeJava.
 *
 * Browser-safe: no `node:` or built-in module and no Node global (Buffer,
 * process), so an analysis can run it in a browser as well (spec 040 FR-029);
 * boundaries.spec.ts holds that.
 */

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

/** String.split on a literal or a pattern, as Java's: trailing empty strings removed. */
export function javaSplit(text: string, separator: string | RegExp): string[] {
  const parts = text.split(separator);
  // No separator at all is the text itself, even empty; otherwise every
  // trailing empty string goes, so "," is nothing at all.
  if (parts.length === 1) return parts;
  while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop();
  return parts;
}

/**
 * java.util.regex's `\s` without UNICODE_CHARACTER_CLASS, as the body of a
 * character class: the ASCII whitespace alone, vertical tab included. A
 * JavaScript `\s` also takes a no-break space, a byte order mark and the
 * other Unicode spaces, which Java leaves in the text.
 */
export const JAVA_SPACE = ' \\t\\n\\x0B\\f\\r';

/**
 * java.util.StringTokenizer's tokens, with its default delimiters (space, tab,
 * newline, carriage return and form feed: not the vertical tab): every run of
 * other characters, in order, nothing trimmed.
 */
export function javaTokens(text: string): string[] {
  return text.split(/[ \t\n\r\f]+/).filter((token) => token !== '');
}

/** commons-lang3's escapes for the control characters it names. */
const JAVA_ESCAPES: Readonly<Record<string, string>> = {
  '"': '\\"',
  '\\': '\\\\',
  '\b': '\\b',
  '\n': '\\n',
  '\t': '\\t',
  '\f': '\\f',
  '\r': '\\r',
};

/**
 * commons-lang3 3.12's StringEscapeUtils.escapeJava: a quote and a backslash
 * escaped, five control characters by their letters, and every other UTF-16
 * unit below U+0020 or above U+007F as `\uXXXX` in capitals. A character
 * outside the BMP is its two surrogates' escapes, as JavaUnicodeEscaper writes
 * it; a slash and DEL stay as they are.
 */
export function escapeJava(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    const char = text.charAt(i);
    const named = JAVA_ESCAPES[char];
    if (named !== undefined) out += named;
    else if (unit < 0x20 || unit > 0x7f)
      out += `\\u${unit.toString(16).toUpperCase().padStart(4, '0')}`;
    else out += char;
  }
  return out;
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
  return (
    negative * hexDouble(BigInt(`0x${whole}${fraction}`), Number(exponent) - 4 * fraction.length)
  );
}

/**
 * significand × 2^exponent rounded once to the nearest double, ties to even,
 * as FloatingDecimal.parseHexString does: subnormals down to 2^-1074, and
 * Infinity past the largest double. Exact in BigInt, so no step on the way
 * overflows or underflows.
 */
function hexDouble(significand: bigint, exponent: number): number {
  if (significand === 0n) return 0;
  const bits = significand.toString(2).length;
  const top = bits - 1 + exponent; // the leading bit's power of two
  if (top > 1024) return Infinity;
  if (top < -1076) return 0;
  // The last bit kept: 52 below the leading one, or 2^-1074 for a subnormal.
  const last = Math.max(top - 52, -1074);
  const drop = last - exponent;
  let kept = drop > 0 ? significand >> BigInt(drop) : significand << BigInt(-drop);
  if (drop > 0) {
    const rest = significand - (kept << BigInt(drop));
    const half = 1n << BigInt(drop - 1);
    if (rest > half || (rest === half && (kept & 1n) === 1n)) kept += 1n;
  }
  // At most 2^53 times a power of two: one exact multiplication, or Infinity.
  return Number(kept) * 2 ** last;
}

type MessageArgument = number | string | string[] | null;

/** A number as NumberFormat.getInstance writes it in English: grouped, at most three decimals. */
function javaNumber(value: number): string {
  const [whole = '', fraction = ''] = Math.abs(value).toFixed(3).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ',');
  const decimals = fraction.replace(/0+$/, '');
  return `${value < 0 ? '-' : ''}${grouped}${decimals ? `.${decimals}` : ''}`;
}

/**
 * java.text.MessageFormat.format for Response's patterns, which have no
 * quotes and no format types: a number through NumberFormat, a list as
 * List.toString, null as "null", text as it is.
 */
export function messageFormat(pattern: string, ...args: MessageArgument[]): string {
  return pattern.replace(/\{(\d+)\}/g, (placeholder, index: string) => {
    const i = Number(index);
    if (i >= args.length) return placeholder;
    const arg = args[i];
    if (arg === null || arg === undefined) return 'null';
    if (typeof arg === 'number') return javaNumber(arg);
    if (Array.isArray(arg)) return `[${arg.join(', ')}]`;
    return arg;
  });
}

/**
 * Character.isWhitespace as the service's JVM has it: the space,
 * line and paragraph separators but the no-break ones, and the ASCII controls
 * \t-\r and \u001C-\u001F.
 */
export const JAVA_WHITESPACE_RANGES: [number, number][] = [
  [0x09, 0x0d],
  [0x1c, 0x20],
  [0x1680, 0x1680],
  [0x2000, 0x2006],
  [0x2008, 0x200a],
  [0x2028, 0x2029],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
];

/**
 * Character.isWhitespace(char) for one UTF-16 code unit, by the ranges
 * java-numbers.ts's JAVA_WHITESPACE (javaTrimAll) is built from.
 */
export function isJavaWhitespace(code: number): boolean {
  return JAVA_WHITESPACE_RANGES.some(([from, to]) => code >= from && code <= to);
}
