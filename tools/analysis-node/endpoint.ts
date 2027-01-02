/**
 * The shape the analysis service's endpoints are declared in (spec 040 T029,
 * as content-node's endpoint.ts): types only, a leaf every module may import.
 * Families declare their lists as `Endpoint[]` without importing the registry
 * that assembles them, which would be a cycle.
 */
import type { Request as ExpressRequest } from 'express';
import type { AnalysisData } from './core/data.ts';
import type { AnalysisPool } from './pool.ts';
import type { ResultStore } from './results.ts';

/** What a handler answers: a status, and the text and headers to write with it. */
export interface Answer {
  status: number;
  /** The Content-Type, as Java writes it (`text/plain;charset=UTF-8`). */
  type?: string;
  /** Absent (and no `parts`): no body at all, and no Content-Type. */
  body?: string;
  /**
   * The body in parts, in place of `body`, each written in turn and never
   * joined: a list (a download's lines, T041a), held once and its length
   * written first; or parts made as they are taken (a result file, T041b),
   * never held whole, written chunked without a length.
   */
  parts?: readonly string[] | Iterable<string>;
  /** The body as bytes, in place of `body` (a compressed download, T041b). */
  bytes?: Uint8Array;
  headers?: Record<string, string>;
}

/** The request as handlers read it: Express's, any part of which a spec may leave out. */
export type Request = Partial<ExpressRequest>;

/** What the analyses run on: the worker pool (T032) and the results folder (T033a). */
export interface Analyses {
  readonly pool: Pick<AnalysisPool, 'analyse' | 'health' | 'close'>;
  readonly results: ResultStore;
}

/**
 * What a handler is given: the data file, and the analyses' pool and results
 * folder, which a service started without them (a spec of a family that does
 * not analyse) has not got.
 */
export interface Service {
  readonly data: AnalysisData;
  readonly analyses?: Analyses | undefined;
}

/**
 * A handler: run only once the data file is loaded and accepted (the server
 * answers 503 until then), with the service it runs on.
 */
type Handler = (request: Request, service: Service) => Answer | Promise<Answer>;

/** One route the service answers. */
export interface Endpoint {
  /** The route as Java's description writes it, under /AnalysisService, `{name}` for a path variable. */
  path: string;
  /** Absent: GET (and HEAD). */
  method?: 'post';
  /** The types a POST mapping consumes, which the request's Content-Type is held to before the Accept. */
  consumes?: readonly (readonly [type: string, subtype: string])[];
  /** The one type Java's mapping produces, which the request's Accept is negotiated against first. */
  produces: readonly [type: string, subtype: string];
  /** Further types the mapping produces, any of which the Accept may take instead (operation 38's). */
  alsoProduces?: readonly (readonly [type: string, subtype: string])[];
  /** An upload's fields the handler reads (body.ts's readForm); absent, none. */
  fields?: readonly string[];
  handler: Handler;
}
