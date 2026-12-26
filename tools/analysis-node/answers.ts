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

/** What Java answers for its own fault: the resolver's 500, with its message. */
export const unexpected = () =>
  analysisError(500, [
    'Please get in touch with our help desk (help@reactome.org) for more details about this problem',
  ]);

/**
 * Spring Boot's own error answer, for what never reaches a controller: no
 * mapping for the path (404), one that refuses the method (405) or the
 * request's Accept (406). BasicErrorController writes its JSON when the Accept
 * takes application/json, and nothing at all when it does not (an image's
 * Accept), as content-node measured on the ContentService (its spring.ts,
 * errorPage). The timestamp is Jackson's for a Date, in UTC.
 */
export function springError(request: Request, status: 404 | 405 | 406): Answer {
  if (!acceptable(request.get?.('accept'), ['application', 'json'])) return { status };
  const error: AnalysisSpringError = {
    timestamp: new Date().toISOString().replace(/Z$/, '+00:00'),
    status,
    error: REASONS[status],
    path: String(request.originalUrl ?? '').split('?')[0] ?? '',
  };
  return { status, type: 'application/json;charset=UTF-8', body: JSON.stringify(error) };
}
