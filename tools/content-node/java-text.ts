/**
 * Java's text and number semantics, as the content service reproduces them
 * (spec 014, research R1 layer 1): case folding by Java's own table, Spring's
 * whitespace trim, Integer and Long parsing, the hashes Java's collections
 * order by. Moved unchanged from service.ts. String.trim and split, Double's
 * grammar, and Base64, UTF-8 and URL decoding, which an analysis needs too,
 * moved on to tools/java-compat (spec 040 T025).
 */
import { readFileSync } from 'node:fs';
import { JavaHashMap } from '../java-compat/java-hashmap.ts';
import { asciiDigits } from '../java-compat/java-strings.ts';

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
