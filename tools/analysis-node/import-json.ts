/**
 * An imported result's JSON read as analysis-core's InputUtils reads it
 * (spec 040 T039): a plain `new ObjectMapper()` of jackson-databind 2.13.4.2
 * binding `ExternalAnalysisResult` (analysis-core `74e3ffe`). Each rule here
 * was measured on JDK 11 with those classes compiled unchanged (T039's record):
 *
 * - **The text**: strict JSON (no comments, single quotes, leading zeros,
 *   `NaN` tokens, raw control characters in a string or a byte order mark),
 *   one value read and whatever follows it left unread. A member given
 *   twice is bound from the last alone, where Jackson binds each in turn, so
 *   that a first it cannot bind refuses the import (declared, T039b).
 * - **Each member** by the classes' properties, case as written; one they
 *   have not got refused (FAIL_ON_UNKNOWN_PROPERTIES), but `expValues` and
 *   `resources`, which they ignore (`@JsonIgnore`). A member absent and one
 *   null are both null.
 * - **Coercions**, Jackson 2.13's defaults: a text member takes any scalar,
 *   a number as written; an Integer or Long a whole number in its range, a
 *   number with a fraction cut toward zero, or a text that Java's
 *   `parseInt`/`parseLong` reads once trimmed; a Double any number, or a text
 *   `parseDouble` reads (`INF` and `-INF` as well), once trimmed; a Boolean
 *   `true` or `false`, a whole number (0 false, any other true), or the text
 *   `true`, `True`, `TRUE` or their `false`s, trimmed. A text that trims to
 *   nothing, or to `null` (Jackson's `_checkTextualNull`; `NULL` is refused),
 *   is null for these four. A list only an array, an object only an object.
 *
 * What Jackson refuses is the service's 400, as Java's DataFormatException
 * is; its message is this reader's own, not Jackson's (declared).
 */
import { JavaNumberFormat, javaParseInt } from '../java-compat/java-numbers.ts';
import { javaParseDouble, javaTrim } from '../java-compat/java-strings.ts';

/** What Jackson refuses: the import's 400, with this reader's message. */
export class NotImportable extends Error {}

/** A JSON number as written, and whether it has a fraction or an exponent (Jackson's float token). */
class JsonNumber {
  readonly text: string;
  readonly float: boolean;
  constructor(text: string) {
    this.text = text;
    this.float = /[.eE]/.test(text);
  }
}

/** A JSON value, its numbers as written. */
type Node =
  null | boolean | string | JsonNumber | readonly Node[] | { readonly [name: string]: Node };

const isMembers = (node: unknown): node is { readonly [name: string]: unknown } =>
  typeof node === 'object' &&
  node !== null &&
  !Array.isArray(node) &&
  !(node instanceof JsonNumber);

/** A JSON number, read where the parser is (sticky): a fraction or an exponent makes it a float. */
const NUMBER = /-?(?:0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/y;

/** The space JSON allows between tokens (sticky). */
const SPACE = /[ \t\n\r]*/y;
/** A run of a text's characters that stand for themselves (sticky). */
// eslint-disable-next-line no-control-regex -- the control characters are what ends a run
const PLAIN = /[^"\\\u0000-\u001f]*/y;
const ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  '\\': '\\',
  '/': '/',
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
};

/** The first JSON value of `text`, strictly as jackson-core 2.13 reads it; the rest unread. */
function parseFirst(text: string): Node {
  let at = 0;
  const fail = (why: string): never => {
    throw new NotImportable(`The import is not JSON this service reads: ${why} at character ${at}`);
  };
  const space = () => {
    SPACE.lastIndex = at;
    SPACE.test(text);
    at = SPACE.lastIndex;
  };
  const string = (): string => {
    at += 1;
    let out = '';
    for (;;) {
      PLAIN.lastIndex = at;
      const run = PLAIN.exec(text)?.[0] ?? '';
      out += run;
      at += run.length;
      const c = text.charAt(at);
      if (at >= text.length) fail('a text not closed');
      at += 1;
      if (c === '"') return out;
      if (c !== '\\') fail('a control character not escaped');
      const e = text.charAt(at);
      at += 1;
      const short = ESCAPES[e];
      if (short !== undefined) out += short;
      else if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(at, at + 4))) {
        out += String.fromCharCode(parseInt(text.slice(at, at + 4), 16));
        at += 4;
      } else fail('an escape JSON has not got');
    }
  };
  const value = (): Node => {
    space();
    const c = text.charAt(at);
    if (c === '{') {
      at += 1;
      const members: Record<string, Node> = {};
      space();
      if (text.charAt(at) === '}') {
        at += 1;
        return members;
      }
      for (;;) {
        space();
        if (text.charAt(at) !== '"') fail('a member name expected');
        const name = string();
        space();
        if (text.charAt(at) !== ':') fail("a ':' expected");
        at += 1;
        // A name met again: the last, as Jackson keeps it (defineProperty, for `__proto__` too).
        Object.defineProperty(members, name, {
          value: value(),
          enumerable: true,
          configurable: true,
          writable: true,
        });
        space();
        const next = text.charAt(at);
        at += 1;
        if (next === '}') return members;
        if (next !== ',') fail("a ',' or '}' expected");
      }
    }
    if (c === '[') {
      at += 1;
      const items: Node[] = [];
      space();
      if (text.charAt(at) === ']') {
        at += 1;
        return items;
      }
      for (;;) {
        items.push(value());
        space();
        const next = text.charAt(at);
        at += 1;
        if (next === ']') return items;
        if (next !== ',') fail("a ',' or ']' expected");
      }
    }
    if (c === '"') return string();
    NUMBER.lastIndex = at;
    const number = NUMBER.exec(text);
    if (number && !/^[0-9.]/.test(text.charAt(at + number[0].length))) {
      at += number[0].length;
      return new JsonNumber(number[0]);
    }
    for (const [word, node] of [
      ['true', true],
      ['false', false],
      ['null', null],
    ] as const)
      if (text.startsWith(word, at) && !/[\w$]/.test(text.charAt(at + word.length))) {
        at += word.length;
        return node;
      }
    return fail(at >= text.length ? 'no value' : 'a value expected');
  };
  return value();
}

/** A member's value bound to its type, or null; `name` is the member's, for a refusal. */
type Bind<T> = (node: unknown, name: string) => T | null;

const refuse = (name: string, what: string): never => {
  throw new NotImportable(`'${name}' in the import cannot be read as ${what}`);
};

/**
 * A number JSON.parse read, where its text decides what Jackson makes of it
 * (as text, as a Boolean, or a zero's sign): the text is read again by
 * parseFirst, which keeps every number as written.
 */
class NeedsSource extends Error {}

/**
 * Whether the text being read may hold a whole `-0` (or `-0` in a text, which is taken for one):
 * set by readJson for the text it binds, which it reads at once, so no other text's is read.
 */
let wholeMinusZero = false;

/** A String: any scalar, a number as written. */
export const text: Bind<string> = (node, name) => {
  if (node === null || typeof node === 'string') return node;
  if (node instanceof JsonNumber) return node.text;
  if (typeof node === 'number') throw new NeedsSource();
  return typeof node === 'boolean' ? String(node) : refuse(name, 'text');
};

/** Integer (32 bits) or Long (64): the value, as a number; a Long past a double's exact integers refused. */
const whole = (bits: 32 | 64): Bind<number> => {
  const kind = bits === 32 ? 'an Integer' : 'a Long';
  const max = 2 ** (bits - 1);
  return (node, name) => {
    let value: number;
    if (node === null) return null;
    const number = node instanceof JsonNumber ? Number(node.text) : node;
    if (typeof number === 'number') {
      // A fraction is cut toward zero, within the range; a whole number (as JSON.parse
      // reads `1e2` or `1.0` too, which Jackson takes alike) must be within it.
      const float = node instanceof JsonNumber ? node.float : !Number.isInteger(number);
      if (
        float
          ? !(number >= -max && number <= max - (bits === 32 ? 1 : 0))
          : number < -max || number >= max
      )
        return refuse(name, kind);
      value = Math.trunc(number) + 0;
    } else if (typeof node === 'string') {
      const trimmed = javaTrim(node);
      if (trimmed === '' || trimmed === 'null') return null;
      try {
        value = Number(javaParseInt(trimmed, 10, bits));
      } catch (failure) {
        if (!(failure instanceof JavaNumberFormat)) throw failure;
        return refuse(name, kind);
      }
    } else return refuse(name, kind);
    // Java's Long is exact; a number is not past 2^53, which no database id reaches.
    return Number.isSafeInteger(value) ? value : refuse(name, `${kind} this service holds`);
  };
};
export const integer = whole(32);
export const long = whole(64);

/** Double: any number (a whole `-0` is 0.0), or a text parseDouble reads, trimmed (`INF`, `-INF` too). */
export const double: Bind<number> = (node, name) => {
  if (node === null) return null;
  if (node instanceof JsonNumber) return node.float ? Number(node.text) : Number(node.text) + 0;
  if (typeof node === 'number') {
    // JSON.parse reads `-0` and `-0.0` alike; Jackson's whole `-0` is 0.0.
    if (Object.is(node, -0) && wholeMinusZero) throw new NeedsSource();
    return node;
  }
  if (typeof node !== 'string') return refuse(name, 'a Double');
  const trimmed = javaTrim(node);
  if (trimmed === '' || trimmed === 'null') return null;
  if (trimmed === 'INF') return Infinity;
  if (trimmed === '-INF') return -Infinity;
  return javaParseDouble(trimmed) ?? refuse(name, 'a Double');
};

/** Boolean: `true`, `false`, a whole number (0 false), or their texts, trimmed. */
export const flag: Bind<boolean> = (node, name) => {
  if (node === null || typeof node === 'boolean') return node;
  if (node instanceof JsonNumber && !node.float) return BigInt(node.text) !== 0n;
  // A whole number JSON.parse read may have been written `1.0`, which Jackson refuses.
  if (typeof node === 'number' && Number.isInteger(node)) throw new NeedsSource();
  if (typeof node !== 'string') return refuse(name, 'a Boolean');
  const trimmed = javaTrim(node);
  if (trimmed === '' || trimmed === 'null') return null;
  if (['true', 'True', 'TRUE'].includes(trimmed)) return true;
  if (['false', 'False', 'FALSE'].includes(trimmed)) return false;
  return refuse(name, 'a Boolean');
};

/** A List: an array, each element bound (a null element kept). */
export const list =
  <T>(item: Bind<T>): Bind<(T | null)[]> =>
  (node, name) =>
    node === null
      ? null
      : Array.isArray(node)
        ? node.map((element: unknown) => item(element, name))
        : refuse(name, 'a list');

/** What an object's binders bind: each member's value, or null. */
type Bound<S> = { readonly [K in keyof S]: S[K] extends Bind<infer T> ? T | null : never };

/**
 * An object of one of the classes: each of its members bound by its binder
 * in `members`; a member the class has not got refused, but the ignored ones.
 */
export const object = <S extends Record<string, Bind<unknown>>>(
  members: S,
  ignored: readonly string[] = []
): Bind<Bound<S>> => {
  // In the members' order, which checkStatistics' messages follow.
  const entries = Object.entries(members);
  return (node, name) => {
    if (node === null) return null;
    if (!isMembers(node)) return refuse(name, 'an object');
    for (const member of Object.keys(node))
      if (!Object.hasOwn(members, member) && !ignored.includes(member))
        refuse(member, `a member of ${name || 'the result'}`);
    const bound: Record<string, unknown> = {};
    for (const [member, bind] of entries) {
      const found = Object.hasOwn(node, member) ? node[member] : undefined;
      bound[member] = found === undefined ? null : bind(found, member);
    }
    // Each member of S is bound above by its own binder, which TypeScript cannot follow.
    return bound as Bound<S>;
  };
};

/**
 * The import's text read as `bind` (the root), or NotImportable: by
 * JSON.parse where the text is one JSON value and nothing after it, and no
 * number's text matters (NeedsSource), else by parseFirst.
 */
export function readJson<T>(input: string, bind: Bind<T>): T | null {
  let root: unknown;
  wholeMinusZero = /-0(?![\d.eE])/.test(input);
  try {
    root = JSON.parse(input);
  } catch {
    return bind(exactly(input), '');
  }
  try {
    return bind(root, '');
  } catch (failure) {
    if (failure instanceof NeedsSource) return bind(exactly(input), '');
    throw failure;
  }
}

/**
 * parseFirst, a text nested past its stack refused. Jackson refuses such nesting
 * where it binds a member (its type does not take it), but skips an ignored
 * member's children in a loop and takes them: a text JSON.parse cannot read
 * (one with text after it) nested so deep under `expValues` or `resources` is
 * refused here and taken by Java (declared, T039b).
 */
function exactly(input: string): unknown {
  try {
    return parseFirst(input);
  } catch (failure) {
    if (failure instanceof RangeError) throw new NotImportable('The import is nested too deeply');
    throw failure;
  }
}
