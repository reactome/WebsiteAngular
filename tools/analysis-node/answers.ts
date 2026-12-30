/**
 * The answers every family writes, as the Java AnalysisService writes them
 * (spec 040 T029): text, its own error envelope, and Spring Boot's.
 *
 * Java's Content-Type carries `;charset=UTF-8` on every body it writes: the
 * service sets `server.servlet.encoding.force`, so its response encoding is
 * UTF-8 whatever the controller sets.
 */
import type { Answer, Request } from './endpoint.ts';
import { acceptable } from './spring.ts';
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
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
} as const;
export type ErrorStatus = keyof typeof REASONS;

/**
 * Text as Jackson writes it, which differs from JSON.stringify in one place:
 * a control character without a short escape is `\u001F`, upper-case, where
 * JSON.stringify writes `\u001f` (as content-node's answers.ts measured).
 * Only an escape is changed -- an odd run of backslashes before `u00` --
 * never a literal backslash followed by text.
 */
function javaJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /(\\+)u00([0-9a-f]{2})/g,
    (match, slashes: string, hex: string) =>
      slashes.length % 2 ? `${slashes}u00${hex.toUpperCase()}` : match
  );
}

/** An object a controller returns under `produces = "application/json"`: Jackson's compact JSON. */
export function json(value: unknown): Answer {
  return { status: 200, type: 'application/json;charset=UTF-8', body: javaJson(value) };
}

/** A String a controller returns under `produces = "text/plain"`, as Spring writes it. */
export function text(body: string): Answer {
  return { status: 200, type: 'text/plain;charset=UTF-8', body };
}

/**
 * The AnalysisService's own error envelope, as its HandlerExceptionResolver
 * writes it: AnalysisError's toString (Jackson, field order code, reason,
 * messages) through println, so a newline follows it.
 */
export function analysisError(status: ErrorStatus, messages: string[]): Answer {
  const error: AnalysisError = { code: status, reason: REASONS[status], messages };
  return {
    status,
    type: 'application/json;charset=UTF-8',
    body: `${JSON.stringify(error)}\n`,
  };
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
