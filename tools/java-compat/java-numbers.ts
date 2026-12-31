/**
 * Integer and Long parsing as Java and Spring do it (spec 040 T033d):
 * NumberUtils.parseNumber, Integer.decode, Integer.parseInt and
 * Character.digit, with Spring's StringUtils.trimAllWhitespace they read
 * through, and `present`, which the Spring bindings over them use. Moved
 * unchanged from tools/content-node/java-text.ts. Browser-safe
 * (boundaries.spec.ts), so the analysis service can bind its Integer
 * parameters with them as well (spec 040 T033b-2).
 */
import { JAVA_WHITESPACE_RANGES, asciiDigits } from './java-strings.ts';

/** A java.lang.NumberFormatException, carrying Java's message. */
export class JavaNumberFormat extends Error {}

const JAVA_WHITESPACE = new RegExp(
  `[${JAVA_WHITESPACE_RANGES.map(
    ([from, to]) => `${String.fromCharCode(from)}-${String.fromCharCode(to)}`
  ).join('')}]`,
  'g'
);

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
