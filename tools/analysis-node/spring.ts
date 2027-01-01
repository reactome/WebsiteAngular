/**
 * What Spring makes of a request's Accept and its flags (spec 040 T029), as far as the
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
 * is T043's to measure on the AnalysisService. The Content-Type and the
 * flags are read through java-compat, as content-node reads them
 * (spring-text.ts, spring-binding.ts; spec 040 T032a).
 */
import type { Request } from './endpoint.ts';
import { javaUtf8 } from '../java-compat/java-decoding.ts';
import { javaTrimAll } from '../java-compat/java-numbers.ts';
import { servletParameters } from '../java-compat/servlet-parameters.ts';
import { springBoolean } from '../java-compat/spring-binding.ts';
import { javaParseDouble } from '../java-compat/java-strings.ts';

/**
 * The request's path as sent, undecoded and without its query: an
 * absolute-form target's scheme and authority (`GET http://host/x`, which
 * Tomcat, and Express, route by its path) taken off.
 */
export const rawPath = (url: string): string =>
  url.replace(/^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*/, '').split('?')[0] ?? '';

/**
 * A path segment percent-decoded as Spring decodes a path variable
 * (StringUtils.uriDecode): the bytes read as UTF-8, each malformed sequence
 * U+FFFD, where decodeURIComponent would throw.
 */
function pathDecoded(segment: string): string {
  const bytes: number[] = [];
  for (let at = 0; at < segment.length; at += 1) {
    const escape = /^%([0-9A-Fa-f]{2})/.exec(segment.slice(at, at + 3));
    if (escape?.[1]) {
      bytes.push(parseInt(escape[1], 16));
      at += 2;
    } else {
      const char = String.fromCodePoint(segment.codePointAt(at) ?? 0);
      bytes.push(...Buffer.from(char, 'utf8'));
      at += char.length - 1;
    }
  }
  return javaUtf8(bytes);
}

/**
 * The `{name}` of a route (`/AnalysisService/token/{token}/page/{pathway}`)
 * as Spring hands it to the controller: the request's path as sent (the
 * server has answered Tomcat's 400 for an escape it cannot read, and a raw
 * `;`), its segment at the template's place -- a path variable is one
 * segment (server.ts) -- decoded as Spring decodes one.
 */
export function pathVariable(route: string, request: Request, name: string): string {
  const at = route.split('/').indexOf(`{${name}}`);
  const segment = rawPath(String(request.originalUrl ?? '')).split('/')[at];
  return pathDecoded(at < 0 ? '' : (segment ?? ''));
}

/**
 * A request's values for each parameter name: an upload's fields first, as
 * DefaultMultipartHttpServletRequest gives them, then the query as Tomcat
 * parses it.
 */
export function parameterValues(
  request: Request,
  fields?: ReadonlyMap<string, readonly string[]>
): (name: string) => string[] {
  const url = String(request.originalUrl ?? '');
  const query = servletParameters(url.includes('?') ? url.slice(url.indexOf('?') + 1) : '');
  return (name) => [...(fields?.get(name) ?? []), ...(query.get(name) ?? [])];
}

/**
 * A `String` request parameter: several values joined by `,`, as Spring
 * binds a String[] to a String (content-node's exporters-endpoints.ts);
 * absent or one empty value null, for the caller's default.
 */
export const springText = (values: string[]): string | null =>
  values.length > 1 ? values.join(',') : values[0] || null;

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

/**
 * A `Boolean` request parameter with a `defaultValue` (`"false"` unless
 * given), as Spring binds it: absent, or one empty value, is the default
 * (AbstractNamedValueMethodArgumentResolver); otherwise Spring's converter,
 * then its editor (java-compat's springBoolean). `null` where the value
 * trims to nothing (StringToBooleanConverter's null), `undefined` where
 * both refuse it (Spring's 400, a MethodArgumentTypeMismatchException).
 */
export function booleanWithDefault(values: string[], fallback = false): boolean | null | undefined {
  if (values.length === 0 || (values.length === 1 && values[0] === '')) return fallback;
  return booleanOrNull(values);
}

/**
 * A `Boolean` request parameter with no default, as Spring binds it: absent,
 * empty, or trimming to nothing, null (the controller reads the result's
 * own); `undefined` where Spring cannot convert it (its 400).
 */
export function booleanOrNull(values: string[]): boolean | null | undefined {
  const bound = springBoolean(values);
  return bound.error === undefined ? (bound.value ?? null) : undefined;
}

/**
 * A `Double` request parameter with a `defaultValue`, as Spring binds it, by
 * the steps content-node measured for an `Integer` (java-compat's
 * spring-binding.ts, springIntegerWithDefault): none, or one empty value, is the default; an
 * empty first value converts to null; otherwise the first value through
 * StringToNumberConverterFactory (NumberUtils.parseNumber: every white space
 * taken out, java-compat's javaTrimAll, then Double.valueOf), and failing that every value joined by
 * `,` through the CustomNumberEditor, which reads one with no text as null.
 * `undefined` where both refuse it: Spring's 400.
 */
export function doubleWithDefault(values: string[], fallback: number): number | null | undefined {
  if (values.length === 0 || (values.length === 1 && values[0] === '')) return fallback;
  const [first = ''] = values;
  if (first === '') return null;
  const converted = javaParseDouble(javaTrimAll(first));
  if (converted !== undefined) return converted;
  const joined = javaTrimAll(values.join(','));
  return joined === '' ? null : javaParseDouble(joined);
}

/** `getServerName`: the protocol, made https by a `supports-ssl: true` header, and the host. */
export function serverName(request: Request): string | null {
  const host = request.hostname;
  if (!host) return null;
  const ssl = (request.get?.('supports-ssl') ?? '').toLowerCase() === 'true';
  const protocol = request.protocol ?? 'http';
  return `${ssl && !protocol.endsWith('s') ? `${protocol}s` : protocol}://${host}`;
}
