/**
 * The shape the content service's endpoints are declared in (spec 014,
 * data-model.md): types only, a leaf every module may import. Families
 * declare their lists as `Endpoint[]`, and `cached` (answers) returns a
 * `Handler`, without importing the registry that assembles the families --
 * which would be a cycle.
 */
import type { Request as ExpressRequest } from 'express';

/** What a handler answers: a status, and the body and headers to write with it. */
export interface Answer {
  status: number;
  type?: string;
  body?: unknown;
  serialised?: string;
  headers?: Record<string, string>;
}

/** A handler, and whether it is called once at start (`cached` sets it). */
// An answer, or a promise of one: the server awaits either.
export type Handler = ((request: Request) => Answer | Promise<Answer>) & { warms?: boolean };

/**
 * The request as handlers read it: Express's, any part of which may be
 * absent -- specs call handlers with a stand-in carrying only what each reads,
 * and the warm-up with `{ params: {} }` -- with readBody's mark on a body too
 * large to read, and, from the ORCID router, the iD of the browser's live
 * ORCID session when the request comes from the site's own origin (spec 031
 * FR-039), asked for only by the endpoint that needs it.
 */
export type Request = Partial<ExpressRequest> & {
  tooLarge?: boolean;
  signedInOrcid?: () => string | undefined;
};

/**
 * What `admit` makes of a request before its body is read: an answer that
 * refuses it, or what lets it go again once its answer has gone.
 */
export type Admitted = Answer | (() => void);

/** One route the service answers (spec 014, research R4: the fields the 88 use). */
export interface Endpoint {
  /** The route under /ContentService, `{name}` for a path variable. */
  path: string;
  handler: Handler;
  /** Absent: GET (and HEAD). */
  method?: 'post';
  /** The id the parity harness and the invalid-input corpus fill `{id}` with. */
  sample?: string;
  /** Values for path variables other than `{id}`. */
  samplePath?: Record<string, string>;
  /** A POST's body for the harness. */
  sampleBody?: string;
  /** The harness uses only `sample`, never the ids it is given. */
  samplesOnly?: boolean;
  /** Differences from Java this endpoint declares; the harness reports them as intended. */
  differs?: RegExp[];
  /**
   * Where Java answers this route, when node's is named otherwise (the
   * species overview's search, Java's /search/fireworks): the harness asks
   * Java there. A route with no variables.
   */
  javaPath?: string;
  // Function properties, not methods: a method's parameter is checked
  // bivariantly, so `(java: SomeShape[]) => …` would pass for `unknown` and
  // claim a shape nothing checks. Java's JSON comes in unknown; an endpoint
  // that assumes its shape says so with a cast where it reads it.
  /** A transformation of Java's answer this endpoint's answer is meant to equal. */
  normalise?: (java: unknown) => unknown;
  /** The key a list's items are compared by when their order is not part of the answer. */
  unordered?: (item: unknown) => unknown;
  /** The most a POST's body may hold, in bytes; past it, `tooLarge` (10MB unless set). */
  bodyLimit?: number;
  /**
   * Run before a POST's body is read: an answer refuses the request there,
   * its body never held; a function lets it in, and is called when the
   * answer has gone or the visitor has (spec 033 T023: the uploads' rate
   * and their bytes in memory).
   */
  admit?: (request: Request) => Admitted;
  /** A deep query: it takes a share of the pool (the deep-query limit). */
  deep?: boolean;
  /**
   * The type Java's mapping produces, which the request's Accept is
   * negotiated against before the handler runs (#953): absent,
   * application/json, as most of Java's mappings say; `null` for a mapping
   * that names none, or a route that is not Java's.
   */
  produces?: [type: string, subtype: string] | null;
  /**
   * The body types Java's mapping consumes, for a POST: a request that
   * neither Accept nor its Content-Type fits is Spring's 415, not its 406.
   */
  consumes?: [type: string, subtype: string][];
}
