/**
 * What Spring makes of a request's Accept (spec 040 T029), as far as the
 * analysis service's answers need it: whether a mapping's one produced type
 * is acceptable, which Spring decides before the controller runs (a 406
 * comes before anything the handler would find), and whether Spring Boot's
 * error controller can write its JSON.
 *
 * Simpler than content-node's measured negotiation (its spring.ts): qualities
 * are not read, as Spring ignores them in deciding compatibility, and an
 * Accept part that is no media type makes the request not acceptable, as
 * Spring's parse fails. What content-node measured beyond that (a quality
 * Spring cannot parse as a 500, the Whitelabel page for a browser's Accept)
 * is T043's to measure on the AnalysisService.
 */
import { javaTrim } from '../java-compat/java-strings.ts';

/** A media range's type and subtype, in lower case. */
type Range = readonly [type: string, subtype: string];

/** The Accept header's media ranges; none given is every type; undefined, a part Spring cannot read. */
function ranges(header: string | undefined): Range[] | undefined {
  const parts = (header ?? '')
    .split(',')
    .map((part) => (part.split(';')[0] ?? '').trim().toLowerCase())
    .filter((part) => part !== '');
  if (parts.length === 0) return [['*', '*']];
  const read: Range[] = [];
  for (const part of parts) {
    // MimeTypeUtils reads a lone `*` as every type.
    if (part === '*') read.push(['*', '*']);
    else {
      const match = /^([^\s/]+)\/([^\s/]+)$/.exec(part);
      if (!match?.[1] || !match[2]) return undefined;
      read.push([match[1], match[2]]);
    }
  }
  return read;
}

const compatible = ([type, subtype]: Range, [wantType, wantSubtype]: Range) =>
  (type === '*' || wantType === '*' || type === wantType) &&
  (subtype === '*' || wantSubtype === '*' || subtype === wantSubtype);

/** Whether a request with this Accept may be answered with `produced`; otherwise Spring's 406. */
export function acceptable(header: string | undefined, produced: Range): boolean {
  const want: Range = [produced[0].toLowerCase(), produced[1].toLowerCase()];
  return ranges(header)?.some((range) => compatible(range, want)) ?? false;
}

/** A request's Content-Type as Spring reads it: type, subtype and parameters (names in lower case), or undefined. */
export interface ContentType {
  readonly type: string;
  readonly subtype: string;
  readonly parameters: ReadonlyMap<string, string>;
}

/**
 * The Content-Type, as MimeTypeUtils parses it for a mapping's `consumes`:
 * none is `application/octet-stream`; undefined where Spring's parse fails
 * (InvalidMediaTypeException), which it answers as 415. A parameter with no
 * `=` is passed over, as MimeTypeUtils passes it (`text/plain;` is
 * `text/plain`); a value loses one pair of quotes.
 */
export function contentType(header: string | undefined): ContentType | undefined {
  const [range = '', ...parameters] = (header ?? 'application/octet-stream').split(';');
  const match = /^([^\s/]+)\/([^\s/]+)$/.exec(range.trim());
  if (!match?.[1] || !match[2]) return undefined;
  const read = new Map<string, string>();
  for (const parameter of parameters) {
    const at = parameter.indexOf('=');
    if (at < 0) continue;
    const value = parameter.slice(at + 1).trim();
    read.set(
      parameter.slice(0, at).trim().toLowerCase(),
      /^".*"$/.test(value) && value.length > 1 ? value.slice(1, -1) : value
    );
  }
  return { type: match[1].toLowerCase(), subtype: match[2].toLowerCase(), parameters: read };
}

/** The charsets this service reads, by every name and alias JDK 11 gives them (`Charset.aliases`). */
const CHARSET_NAMES: Record<string, JavaCharset> = Object.fromEntries(
  (
    [
      ['UTF-8', 'UTF-8,UTF8,unicode-1-1-utf-8'],
      [
        'ISO-8859-1',
        'ISO-8859-1,819,8859_1,IBM-819,IBM819,ISO8859-1,ISO8859_1,ISO_8859-1,ISO_8859-1:1987,' +
          'ISO_8859_1,cp819,csISOLatin1,iso-ir-100,l1,latin1',
      ],
      [
        'US-ASCII',
        'US-ASCII,646,ANSI_X3.4-1968,ANSI_X3.4-1986,ASCII,IBM367,ISO646-US,ISO_646.irv:1991,' +
          'ascii7,cp367,csASCII,default,iso-ir-6,iso_646.irv:1983,us',
      ],
    ] as const
  ).flatMap(([charset, names]) => names.split(',').map((name) => [name.toLowerCase(), charset]))
);
export type JavaCharset = 'UTF-8' | 'ISO-8859-1' | 'US-ASCII';

/**
 * The charset a Content-Type names, UTF-8 where it names none (Spring Boot
 * forces the request's encoding); undefined for one this service does not
 * read (Charset.forName's names are not case-sensitive).
 */
export function charsetOf(read: ContentType): JavaCharset | undefined {
  const name = read.parameters.get('charset');
  return name === undefined ? 'UTF-8' : CHARSET_NAMES[name.toLowerCase()];
}

/**
 * Whether a mapping that consumes `consumed` takes a request of this
 * Content-Type (ConsumesRequestCondition: the consumed type includes the
 * request's, so a wildcard in the request's does not match); otherwise
 * Spring's 415, which it decides before the Accept's 406 and before the body
 * is read. A charset Spring cannot parse fails that match; so, here, does one
 * the JDK reads but this service does not (a declared difference).
 */
export function consumable(header: string | undefined, consumed: Range): boolean {
  const read = contentType(header);
  return (
    read?.type === consumed[0] && read.subtype === consumed[1] && charsetOf(read) !== undefined
  );
}

/** Spring's StringToBooleanConverter's words, after String.trim and toLowerCase. */
const TRUE = new Set(['true', 'on', 'yes', '1']);
const FALSE = new Set(['false', 'off', 'no', '0']);

/**
 * A `Boolean` request parameter with `defaultValue = "false"`, as Spring
 * converts it: absent, or one empty value, is the default; otherwise its
 * first value (ArrayToObjectConverter), trimmed as String.trim trims, one of
 * the converter's words in any case. `null` where it trims to nothing
 * (StringToBooleanConverter's null), `undefined` where it is no word
 * (Spring's 400, a MethodArgumentTypeMismatchException).
 */
export function booleanParameter(values: readonly string[]): boolean | null | undefined {
  const [first] = values;
  if (first === undefined || (values.length === 1 && first === '')) return false;
  const word = javaTrim(first).toLowerCase();
  if (word === '') return null;
  return TRUE.has(word) ? true : FALSE.has(word) ? false : undefined;
}
