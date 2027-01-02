/**
 * The analysis service, in Node (spec 040 T029, research R6): the server --
 * start-up, /health, Spring's answers for what no controller sees, and
 * failure answering. The endpoints are the registry's (registry.ts), which
 * assembles the families' lists; this module imports the registry and never a
 * family, as content-node's server does.
 *
 *   ANALYSIS_DATA_FILE=analysis_v99.flat ANALYSIS_RELEASE=99 node tools/analysis-node/server.ts
 *
 * It answers the AnalysisService's operations under /AnalysisService, each as
 * Java does, once the data file is loaded and accepted, the results folder
 * (ANALYSIS_RESULTS_FOLDER) open and the analysis workers started
 * (data-state.ts); until then, every operation is a 503 and /health says why. Nothing routes to it:
 * the candidate slot reaches it through its own gateway (docker-compose.yml).
 */
import express from 'express';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { analysisError, springError, tooLarge, unexpected } from './answers.ts';
import { BodyTooLarge, isUpload, rawBody, readForm } from './body.ts';
import { FORMAT_VERSION } from './core/data.ts';
import { loadData } from './data-state.ts';
import type { DataState } from './data-state.ts';
import type { Answer, Endpoint } from './endpoint.ts';
import { endpoints } from './registry.ts';
import { settings } from './settings.ts';
import { acceptable, rawPath } from './spring.ts';
import { consumesProblem } from '../java-compat/spring-text.ts';

/** Tomcat's 400 page, as content-node serves it: without the server's name and version. */
const TOMCAT_BAD_REQUEST =
  '<!doctype html><html lang="en"><head><title>HTTP Status 400 – Bad Request</title></head><body><h1>HTTP Status 400 – Bad Request</h1></body></html>';

/** Why the service is not ready yet, in words. */
const why = (state: Exclude<DataState, { kind: 'ready' }>) =>
  state.kind === 'loading' ? 'the analysis data file is loading' : state.message;

/**
 * What /health answers (FR-028): ready or not, and the release, format
 * version and checksum of the data file being served, which a replay's
 * report records (replay.ts). Not ready, the file's are null, and `problem`
 * and `message` say why.
 */
export function health(state: DataState) {
  // The pool, once started, can still be left with no worker (pool.ts).
  const pool = state.kind === 'ready' ? state.analyses?.pool.health : undefined;
  if (state.kind === 'ready' && pool?.available === false)
    return {
      ready: false,
      release: state.data.header.release,
      formatVersion: null,
      checksum: null,
      problem: 'pool',
      message: pool.problem ?? 'the analysis pool is unavailable',
      endpoints: endpoints.length,
    };
  if (state.kind === 'ready') {
    const { header } = state.data;
    return {
      ready: true,
      release: header.release,
      formatVersion: FORMAT_VERSION,
      checksum: header.sha256,
      analysisCore: header.analysisCore,
      endpoints: endpoints.length,
    };
  }
  return {
    ready: false,
    release: state.release ?? null,
    formatVersion: null,
    checksum: null,
    problem: state.kind === 'loading' ? 'loading' : state.problem,
    message: why(state),
    endpoints: endpoints.length,
  };
}

/** An answer on the wire: its bytes as given, under its type exactly as Java spells it. */
function write(response: express.Response, answer: Answer) {
  response.status(answer.status);
  for (const [name, value] of Object.entries(answer.headers ?? {})) response.setHeader(name, value);
  if (answer.parts)
    return void writeParts(response, answer.type, answer.parts).catch(() => response.destroy());
  if (answer.bytes) {
    if (answer.type) response.setHeader('Content-Type', answer.type);
    const { buffer, byteOffset, byteLength } = answer.bytes;
    return void response.send(Buffer.from(buffer, byteOffset, byteLength));
  }
  if (answer.body === undefined) return void response.end();
  if (answer.type) response.setHeader('Content-Type', answer.type);
  // Bytes, which Express sends without writing its own charset into the type.
  response.send(Buffer.from(answer.body, 'utf8'));
}

/** What writeParts writes to: as much of Express's response as it uses. */
export interface PartsResponse {
  readonly req: { readonly method: string };
  readonly destroyed: boolean;
  setHeader(name: string, value: string): unknown;
  write(chunk: string, encoding: 'utf8'): boolean;
  cork(): void;
  uncork(): void;
  end(): unknown;
  on(event: 'drain' | 'close', listener: () => void): unknown;
  off(event: 'drain' | 'close', listener: () => void): unknown;
}

/** How much is written before the service answers what else is waiting. */
const YIELD_EVERY = 65_536;

/**
 * A body in parts, as UTF-8: a list's length first (Java's file has one;
 * parts made as they are taken have none, and go chunked, as Java writes a
 * JSON answer), then each part as the client takes it (`drain`), none for a
 * HEAD; a client gone meanwhile (`close`) is written no more. Every 64 KB or
 * so the service answers what else is waiting (`setImmediate`), so a large
 * body does not hold it.
 */
export async function writeParts(
  response: PartsResponse,
  type: string | undefined,
  parts: readonly string[] | Iterable<string>
) {
  if (type) response.setHeader('Content-Type', type);
  // A list of lines is corked, so they go out in batches, not a write each. Parts made as
  // they are taken are large already, and are not: a chunked response starts corked, and
  // one more cork would hold back the `drain` it waits for.
  const lines = Array.isArray(parts);
  if (lines) {
    let length = 0;
    for (const part of parts as readonly string[]) length += Buffer.byteLength(part, 'utf8');
    response.setHeader('Content-Length', String(length));
  }
  if (response.req.method === 'HEAD') return void response.end();
  const cork = () => lines && response.cork();
  const uncork = () => lines && response.uncork();
  cork();
  let since = 0;
  for (const part of parts) {
    if (response.destroyed) return;
    since += part.length;
    if (!response.write(part, 'utf8')) {
      uncork();
      await drained(response);
      cork();
    } else if (since >= YIELD_EVERY) {
      uncork();
      await new Promise((resolve) => setImmediate(resolve));
      cork();
    }
    if (since >= YIELD_EVERY) since = 0;
  }
  uncork();
  response.end();
}

/** When the client has taken what was written, or has gone. */
const drained = (response: PartsResponse) =>
  new Promise<void>((resolve) => {
    const done = () => {
      response.off('drain', done);
      response.off('close', done);
      resolve();
    };
    response.on('drain', done);
    response.on('close', done);
  });

/**
 * One endpoint's answer, in Spring's order: an upload that commons-fileupload
 * refuses first (DispatcherServlet resolves it before it looks for the
 * handler); then Spring's 415, if the mapping does not consume the request's
 * Content-Type; its 406, if the Accept refuses what the mapping produces;
 * then 503 while the data is not ready; then the handler's. A rejection
 * reaches the error handler (Express 5 waits for the promise).
 */
async function answer(
  endpoint: Endpoint,
  request: express.Request,
  response: express.Response,
  state: DataState
) {
  if (isUpload(request)) {
    const form = readForm(request, endpoint.fields ?? []);
    if ('status' in form) return write(response, form);
  }
  if (
    endpoint.consumes &&
    consumesProblem(
      request.get('content-type'),
      endpoint.consumes.map(([type, subtype]) => [type, subtype])
    )
  )
    return write(response, springError(request, 415));
  const accept = request.get('accept');
  if (![endpoint.produces, ...(endpoint.alsoProduces ?? [])].some((p) => acceptable(accept, p)))
    return write(response, springError(request, 406));
  if (state.kind !== 'ready')
    return write(response, {
      ...analysisError(503, [why(state)]),
      headers: { 'Retry-After': '10' },
    });
  write(response, await endpoint.handler(request, { data: state.data, analyses: state.analyses }));
}

/**
 * The methods Spring allows on a path, as its OPTIONS and 405 name them: every
 * mapping whose pattern the path matches (`/token/T/reactions/pathways` is
 * both operation 33's POST and operation 32's GET), HEAD after a GET, in
 * the registry's order (the order of two mappings' methods is not measured).
 */
function allowed(matches: (path: string) => boolean) {
  const methods = new Set(
    endpoints
      .filter((e) => matches(e.path))
      .flatMap((e) => (e.method === 'post' ? ['POST'] : ['GET', 'HEAD']))
  );
  return [...methods, 'OPTIONS'].join(',');
}

/** The service, answering from whatever `state` says when each request comes. */
export function app(state: () => DataState) {
  const server = express();
  server.disable('x-powered-by');
  // Java writes no ETag; Express would, on every body.
  server.disable('etag');
  // Spring matches a mapping's literal segments by case; Express, by default, does not.
  server.set('case sensitive routing', true);
  // Spring's trailing-slash match adds a slash to a mapping, never takes one
  // away: `/database/name/` is `/database/name`, but `/mapping` is not `/mapping/`.
  server.set('strict routing', true);
  const spellings = (path: string) => (path.endsWith('/') ? [path] : [path, `${path}/`]);
  // A path variable is one segment, matched undecoded (the handler decodes it as
  // Spring does, where Express's decoding would throw on an escape that is not UTF-8).
  // A variable that is a whole segment is not empty; one within a segment (`{filename}.csv`)
  // may be, as Spring's RegexPathElement `(.*)` takes it.
  const segment = (part: string) =>
    /^\{\w+\}$/.test(part)
      ? '[^/]+'
      : part
          .split(/\{\w+\}/)
          .map((text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('[^/]*');
  const route = (path: string) =>
    path.includes('{')
      ? new RegExp(`^${path.split('/').map(segment).join('/')}/?$`)
      : spellings(path);

  server.get(spellings('/health'), (_request, response) => {
    const said = health(state());
    response.status(said.ready ? 200 : 503).json(said);
  });

  // Before anything of Java's sees the path, as Tomcat reads it first: an encoded
  // slash or backslash, a raw backslash, an escape that is not two hex digits, or an
  // encoded NUL is Tomcat's 400 (its HTML page, as content-node measured it on the
  // same Tomcat, without the server's name). Before the CORS header too: Tomcat's
  // answer never reaches Java's CorsFilter, and carries none (measured 1 Jan 2027).
  server.use('/AnalysisService', (request, response, next) => {
    if (/%2f|%5c|\\|%(?![0-9A-Fa-f]{2})|%00/i.test(rawPath(request.originalUrl)))
      return void response.status(400).type('text/html').send(TOMCAT_BAD_REQUEST);
    next();
  });

  // Readable from any origin, as Java's CorsFilter makes it, errors included;
  // a preflight is given its headers too, and then answered as any OPTIONS.
  server.use('/AnalysisService', (request, response, next) => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    if (request.method === 'OPTIONS' && request.get('access-control-request-method')) {
      response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE');
      response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      response.setHeader('Access-Control-Max-Age', '1');
    }
    next();
  });

  // A matrix parameter (`/x;y/`), which Spring would ignore, is its 404 here, as the
  // ContentService's node decided (documentation/declared-differences.md), with the
  // CORS header as any of Spring's; an encoded `;` (%3B) is part of a segment.
  server.use('/AnalysisService', (request, response, next) => {
    if (rawPath(request.originalUrl).includes(';'))
      return write(response, springError(request, 404));
    next();
  });

  for (const endpoint of endpoints) {
    const handle = (request: express.Request, response: express.Response) =>
      answer(endpoint, request, response, state());
    if (endpoint.method === 'post') server.post(route(endpoint.path), rawBody, handle);
    else server.get(route(endpoint.path), handle);
  }
  // Each path's route, made once, for what a request's path matches.
  const routes = new Map(endpoints.map((e) => [e.path, route(e.path)]));
  const matching = (request: express.Request) => (path: string) => {
    const spelt = routes.get(path) ?? [];
    return Array.isArray(spelt) ? spelt.includes(request.path) : spelt.test(request.path);
  };
  for (const path of new Set(endpoints.map((e) => e.path))) {
    server.options(route(path), (request, response) =>
      write(response, { status: 200, headers: { Allow: allowed(matching(request)) } })
    );
    // Any other method on the path: Spring's 405, naming those it allows.
    server.all(route(path), (request, response) => {
      const refused = springError(request, 405);
      write(response, { ...refused, headers: { Allow: allowed(matching(request)) } });
    });
  }

  // A path no mapping matches: Spring Boot's 404, not Express's HTML page.
  server.use((request, response) => write(response, springError(request, 404)));

  // Anything else that reaches here is this service's fault: Java's 500, in
  // its envelope, and the message to the log, never a stack trace to the caller.
  server.use(
    (
      failure: unknown,
      request: express.Request,
      response: express.Response,
      next: (failure: unknown) => void
    ) => {
      if (response.headersSent) return next(failure);
      // A body past the upload limit: commons-fileupload's 413.
      if (failure instanceof BodyTooLarge) return write(response, tooLarge());
      console.error(`${request.path}: ${failure instanceof Error ? failure.message : 'failed'}`);
      write(response, unexpected());
    }
  );
  return server;
}

/** Whether Node was started with this file (as content-node's server tells), not a spec's import. */
function startedDirectly() {
  const started = process.argv[1];
  try {
    return !!started && realpathSync(started) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (startedDirectly()) {
  const release = settings.release();
  let state: DataState = { kind: 'loading', release };
  const server = app(() => state).listen(settings.port(), settings.host(), () =>
    console.log(`analysis-node listening on http://${settings.host()}:${settings.port()}`)
  );
  void loadData(settings.dataFile(), release, settings.problem(), {
    folder: settings.resultsFolder(),
    bound: settings.resultsBound(),
  }).then((loaded) => {
    state = loaded;
    console.log(
      loaded.kind === 'ready'
        ? `  data: release ${loaded.data.header.release}, ${loaded.data.header.sha256}`
        : `  NOT READY: ${why(loaded)}`
    );
  });
  const stop = () =>
    server.close(() => {
      const closing = state.kind === 'ready' ? state.analyses?.pool.close() : undefined;
      void Promise.resolve(closing).finally(() => process.exit(0));
    });
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
