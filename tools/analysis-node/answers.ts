/**
 * The answers every family writes, as the Java AnalysisService writes them
 * (spec 040 T029): text, its own error envelope, and Spring Boot's. A value
 * is written as Spring's converter writes it, by Jackson's UTF-8 generator
 * (jacksonUtf8: every surrogate an escape of its own, T039b).
 *
 * Java's Content-Type carries `;charset=UTF-8` on every body it writes: the
 * service sets `server.servlet.encoding.force`, so its response encoding is
 * UTF-8 whatever the controller sets.
 */
import type { Answer, Request } from './endpoint.ts';
import { acceptable } from './spring.ts';
import { javaDouble } from '../java-compat/java-double.ts';
import { jacksonUtf8, javaJson } from '../java-compat/java-json.ts';
import type { AnalysisError, AnalysisSpringError } from '../../projects/contract/analysis.ts';

/** The statuses this service answers with, and Spring's HttpStatus reason phrase for each. */
const REASONS = {
  400: 'Bad Request',
  404: 'Not Found',
  405: 'Method Not Allowed',
  406: 'Not Acceptable',
  410: 'Gone',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  431: 'Request Header Fields Too Large',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
} as const;
export type ErrorStatus = keyof typeof REASONS;

/** An object a controller returns under `produces = "application/json"`: Jackson's compact JSON. */
export function json(value: unknown): Answer {
  return { status: 200, type: 'application/json;charset=UTF-8', body: jacksonUtf8(value) };
}

/** Text already written as JSON, for nonNullJson. */
export class RawJson {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}

/**
 * One member of T for nonNullJson: a name T has, with a value of T's type for
 * it, one left out (null or undefined), or JSON already written; and whether
 * it is a Java Double.
 */
export type JsonMember<T> = {
  [K in keyof T & string]-?: [name: K, value: T[K] | null | undefined | RawJson, double?: boolean];
}[keyof T & string];

/**
 * A Java object as the service's NON_NULL mapper writes it (WebConfig,
 * `spring.jackson.default-property-inclusion=non_null`): the members in
 * order, a null left out, an empty text or list kept. A `double` member is
 * written as Java writes a Double (JDK 11's `Double.toString`: `1.0`,
 * `1.1102230246251565E-16`). Given the type the reader reads it as, each
 * member's name and value are checked against it.
 */
export function nonNullJson<T>(members: JsonMember<T>[]): RawJson {
  const out: string[] = [];
  for (const [name, value, double] of members) {
    if (value === null || value === undefined) continue;
    const written =
      value instanceof RawJson
        ? value.text
        : double && typeof value === 'number'
          ? javaDouble(value)
          : jacksonUtf8(value);
    out.push(`${jacksonUtf8(name)}:${written}`);
  }
  return new RawJson(`{${out.join(',')}}`);
}

/** A list written as Jackson writes it, each item already written. */
export const jsonList = (items: readonly RawJson[]) =>
  new RawJson(`[${items.map((item) => item.text).join(',')}]`);

/** A list of Java Doubles, as Jackson writes it. */
export const doubleList = (values: readonly (number | null)[]) =>
  new RawJson(`[${values.map((v) => (v === null ? 'null' : javaDouble(v))).join(',')}]`);

/** JSON already written, as the 200 a controller returns it with. */
export const jsonAnswer = (body: RawJson): Answer => ({
  status: 200,
  type: 'application/json;charset=UTF-8',
  body: body.text,
});

/** A String a controller returns under `produces = "text/plain"`, as Spring writes it. */
export function text(body: string): Answer {
  return { status: 200, type: 'text/plain;charset=UTF-8', body };
}

/** A UTF-16 unit that is half of no pair. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** A text as Java's UTF-8 encoders write it (Tomcat's C2BConverter, a FileWriter): a lone surrogate `?`. */
export const javaEncoded = (text: string) => text.replace(LONE_SURROGATE, '?');

/**
 * The AnalysisService's own error envelope, as its HandlerExceptionResolver
 * writes it: AnalysisError's toString (Jackson, field order code, reason,
 * messages) through println, so a newline follows it.
 */
export function analysisError(status: ErrorStatus, messages: string[]): Answer {
  // toString is Jackson's writeValueAsString, which leaves a surrogate as it is, and the
  // response's writer (Tomcat's C2BConverter) writes a lone one `?`: both measured (T039b).
  const written = messages.map(javaEncoded);
  const error: AnalysisError = { code: status, reason: REASONS[status], messages: written };
  return { status, type: 'application/json;charset=UTF-8', body: `${javaJson(error)}\n` };
}

/**
 * Commons-fileupload's refusal of an upload past CommonsMultipartResolver's
 * 50 MB (`WebConfig`): HandlerExceptionResolverImpl's 413, its message in
 * whole megabytes.
 */
export const UPLOAD_LIMIT = 52_428_800;
export const tooLarge = () =>
  analysisError(413, [
    `Maximum upload size of ${Math.floor(UPLOAD_LIMIT / 1024 / 1024)} MB per attachment exceeded`,
  ]);

/** What Java answers for its own fault: the resolver's 500, with its message. */
export const unexpected = () =>
  analysisError(500, [
    'Please get in touch with our help desk (help@reactome.org) for more details about this problem',
  ]);

/**
 * Spring Boot's own error answer, for what never reaches a controller: no
 * mapping for the path (404), one that refuses the method (405), the
 * request's Accept (406) or its Content-Type (415); or for what Spring's
 * DefaultHandlerExceptionResolver refuses on the way to it (400: a body or a
 * part required and missing, a parameter it cannot convert). BasicErrorController writes its JSON when the Accept
 * takes application/json, and nothing at all when it does not (an image's
 * Accept), as content-node measured on the ContentService (its spring.ts,
 * errorPage). The timestamp is Jackson's for a Date, in UTC.
 */
export function springError(request: Request, status: 400 | 404 | 405 | 406 | 415): Answer {
  if (!acceptable(request.get?.('accept'), ['application', 'json'])) return { status };
  const error: AnalysisSpringError = {
    timestamp: new Date().toISOString().replace(/Z$/, '+00:00'),
    status,
    error: REASONS[status],
    path: String(request.originalUrl ?? '').split('?')[0] ?? '',
  };
  return { status, type: 'application/json;charset=UTF-8', body: JSON.stringify(error) };
}
