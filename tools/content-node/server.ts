/**
 * The content service, in node: the server -- start-up, the path rules, the
 * download guard, failure answering, /health and warm-up. The endpoints are
 * the registry's (registry.ts), which assembles the families' lists (spec
 * 014); this module imports the registry and never a family.
 *
 * A gradual replacement for the Java ContentService's read surface. It exposes
 * the same paths under the same shapes, one endpoint at a time, and every one is
 * proven against the Java implementation by `diff.ts` before it is switched on
 * in `proxy.conf.js`.
 *
 * Deliberately not a rewrite in one go, and deliberately not the exporters:
 * SBML, SBGN and the PDF document come from Java libraries that carry those
 * specifications, and reimplementing them is a research project rather than a
 * port. Diagram figures already come from our own renderer.
 *
 *   NEO4J_USER=... NEO4J_PASSWORD=... npm run content:node
 *
 * Nothing points at it until a path is listed in proxy.conf.js, so running it
 * cannot affect the site.
 */
import express from 'express';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { setInterval } from 'node:timers';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, URLSearchParams } from 'node:url';
import { configured, close } from './graph.ts';
import { orcidSettings, settings } from './settings.ts';
import { defaultLabel, emptyAnswer, label, redirectLabel, setLabel } from './cache-label.ts';
import { solrConfigured } from './solr.ts';
import { storeState } from './custom-interactors-store.ts';
import { asciiDigits, javaNumeric, javaTrim } from '../java-compat/java-strings.ts';
import { javaTrimAll, present } from '../java-compat/java-numbers.ts';
import { negotiate, pathId, rawSegment } from './spring.ts';
import { deepShare, javaError, springNotFound, timedOut, unexpected } from './answers.ts';
import type { Failure } from './answers.ts';
import type { Answer, Endpoint, Request } from './endpoint.ts';
import { databaseVersion } from './release.ts';
import {
  endpoints,
  endpointsFor,
  getEndpointFor,
  isOrcidPath,
  orcidRouter,
  refreshPsicquicResources,
} from './registry.ts';
import { consumesProblem } from '../java-compat/spring-text.ts';
import { javaJson } from '../java-compat/java-json.ts';

// Node 24 has JSON.rawJSON (ES2025); TypeScript 5.9's libraries do not yet.
declare global {
  /** Text JSON.stringify writes as it is: a number too long for a double, say. */
  interface RawJson {
    readonly rawJSON: string;
  }
  interface JSON {
    rawJSON(text: string): RawJson;
  }
}

const PORT = settings.port();
const HOST = settings.host();

/** rfd-snapshot.json: the extensions Spring trusts (snapshot-rfd.ts). */
export interface RfdSnapshot {
  safe: string[];
}

/** rfd-snapshot.json's extensions, read on first use. */
let safeExtensions: Set<string> | undefined;

/**
 * The ContentService mappings whose pattern ends in a literal extension
 * (`@RequestMapping("/event/{identifier}.sbgn")` and the like, under
 * `/exporter`). Spring's safeExtension trusts the request's extension when the
 * matched pattern ends in it -- so Java marks none of these answers, errors
 * included, whatever the extension's media type (measured: Java's 404 for an
 * unknown event's `.sbgn` has no Content-Disposition).
 */
const PATTERN_EXTENSIONS: readonly (readonly [prefix: string, extension: string])[] = [
  ['/ContentService/exporter/document/event/', 'pdf'],
  ['/ContentService/exporter/diagram/', 'pptx'],
  ['/ContentService/exporter/event/', 'sbgn'],
  ['/ContentService/exporter/event/', 'sbml'],
  ['/ContentService/exporter/reaction/', 'pptx'],
  ['/ContentService/exporter/sbml/', 'xml'],
];

/** Whether the path is one of those mappings, matched with its own extension. */
function patternTrusts(path: string): boolean {
  return PATTERN_EXTENSIONS.some(
    ([prefix, extension]) =>
      path.startsWith(prefix) &&
      !path.slice(prefix.length).includes('/') &&
      path.endsWith(`.${extension}`) &&
      path.length > prefix.length + extension.length + 1
  );
}

/**
 * Whether Java would mark this answer `Content-Disposition:
 * inline;filename=f.txt` -- Spring's guard against a reflected download
 * (AbstractMessageConverterMethodProcessor.addContentDispositionHeader), on
 * every body it writes but a redirect's. The request path's last segment is
 * percent-decoded and its extension -- after the last '.' -- checked. An
 * extension Spring does not trust (rfd-snapshot.json; snapshot-rfd.ts says
 * which it does) on either is marked: a versioned id, `R-HSA-69620.5`, as
 * much as `.exe` -- unless the mapping that answers names the extension in
 * its own pattern (PATTERN_EXTENSIONS).
 */
export function downloadGuard(request: Request) {
  const uri = present(String(request.originalUrl ?? '').split('?')[0]);
  const last = uri.slice(uri.lastIndexOf('/') + 1);
  const safe = (safeExtensions ??= new Set(
    (
      JSON.parse(
        readFileSync(new URL('./rfd-snapshot.json', import.meta.url), 'utf8')
      ) as RfdSnapshot
    ).safe
  ));
  const trusted = (text: string) => {
    let decoded = text;
    try {
      decoded = decodeURIComponent(text);
    } catch {
      // Left as it came; Tomcat has refused a malformed escape before this.
    }
    const dot = decoded.lastIndexOf('.');
    if (dot === -1 || decoded.lastIndexOf('/') > dot) return true;
    const extension = decoded.slice(dot + 1);
    return javaTrimAll(extension) === '' || safe.has(extension.toLowerCase());
  };
  let path = uri;
  try {
    path = decodeURIComponent(uri);
  } catch {
    // As above.
  }
  return !trusted(last) && !patternTrusts(path);
}

/**
 * A failure Java answers in its own way, or undefined. A dbId past a long's
 * range: Java's Long.parseLong throws, naming the id as it read it (trimmed,
 * any version cut); Neo4j's toInteger refuses it the same way, which is how
 * this sees it -- on every endpoint, whatever its id rules.
 */
export function failureAnswer(request: Request, path: string, failure: Failure | undefined) {
  const tooLong = timedOut(request, failure);
  if (tooLong) return tooLong;
  if (
    failure?.code !== 'Neo.ClientError.Statement.TypeError' ||
    !/is too large$/.test(failure.message)
  )
    return undefined;
  // Java names the text it failed to parse: the id (as read: trimmed, any
  // version cut), or a query parameter that was converted the same way, such
  // as /pathways/low/entity's species. Neo4j names the digits it was given.
  const refused = failure.message.match(/integer, (\S+), is too large$/)?.[1];
  const idAt = path.split('/').indexOf('{id}');
  const candidates = [
    ...(idAt < 0 ? [] : [javaTrim(pathId(rawSegment(request, idAt))).split('.')[0] ?? '']),
    ...[...new URLSearchParams(String(request.originalUrl ?? '').split('?')[1] ?? '').values()],
  ];
  const named = candidates.find((text) => {
    const trimmed = javaTrim(text);
    return javaNumeric(trimmed) && asciiDigits(trimmed).replace(/^0+(?=\d)/, '') === refused;
  });
  if (named === undefined && idAt < 0) return undefined;
  return javaError(
    request,
    500,
    'INTERNAL_SERVER_ERROR',
    `For input string: "${named ?? candidates[0] ?? refused}"`
  );
}

/**
 * The files /health's build fingerprint hashes: the service's modules and the
 * data it answers with (schema-snapshot.json), sorted by name, whether a module
 * is `.mjs` or `.ts` (spec 013: renamed, it would drop out of the hash unseen).
 * Specs excluded.
 * They ship in the image -- the Dockerfile copies the directory -- but they are
 * not what the service does, and a fingerprint that changes when a test is
 * edited reports a deployment difference that is not one. Caught by this very
 * endpoint: adding service.spec.mjs moved the hash without changing a line the
 * service runs.
 */
export function fingerprintFiles(names: string[]) {
  return names
    .filter((name) => /\.(mjs|ts|json)$/.test(name) && !/\.(spec\.(mjs|ts)|d\.ts)$/.test(name))
    .sort();
}

/**
 * A fingerprint of the code this process is actually running.
 *
 * The image bakes these modules in, so `docker compose build` is a separate act
 * from merging and nothing connected the two: a fix could be merged and not
 * deployed, or a container could be quietly ahead of main, and the only way to
 * tell was to read the source on disk -- which is the CLI's copy, not the
 * container's, and therefore always agrees with you.
 *
 * A content hash rather than a git sha, because a sha has to be passed in at
 * build time and anything that has to be remembered eventually is not. Compare
 * it against a checkout with
 * `LC_ALL=C ls tools/content-node/*.mjs tools/content-node/*.json | grep -v spec | xargs cat | sha256sum`,
 * taking the files sorted by name, as here. The JSON is schema-snapshot.json:
 * data the service answers with, so a regenerated snapshot is a different build.
 */
function buildId() {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const names = fingerprintFiles(readdirSync(here));
    const hash = createHash('sha256');
    for (const name of names) hash.update(readFileSync(path.join(here, name)));
    return { build: hash.digest('hex').slice(0, 12), modules: names.length };
  } catch {
    // Never fail a health check over its own metadata.
    return { build: 'unknown', modules: 0 };
  }
}

const LATIN1_DISPOSITION = Symbol('latin1Disposition');

/**
 * What writeResult writes to: Express's response, as much of it as is used --
 * a spec's stand-in has no request -- marked once latin1Disposition is on.
 */
type Written = Pick<
  express.Response,
  'status' | 'type' | 'send' | 'end' | 'setHeader' | 'getHeader' | 'headersSent'
> & { req?: Request; [LATIN1_DISPOSITION]?: boolean };

/**
 * Node reads a Content-Disposition value back as UTF-8 when the head goes
 * out with a body's bytes counted (nodejs/node#46528) -- so the Latin-1 byte
 * Tomcat writes for é became U+FFFD. Decided at end(), on the bytes Node is
 * given (a 304's '' and Express's bodiless HEAD are not converted, a HEAD's
 * Buffer is): then the value goes in as its UTF-8 bytes, and comes out é as
 * long as the head is written on its own, as Latin-1 -- which it is, because
 * Express hands end() a Buffer whenever it computes an ETag. Installed once
 * per response, so a second writeResult (an error after a first) does not
 * convert twice.
 */
function latin1Disposition(response: Written) {
  if (response[LATIN1_DISPOSITION]) return;
  response[LATIN1_DISPOSITION] = true;
  // end's overloads, as one: what Express and Node hand it, passed on as given.
  const end = response.end.bind(response) as (...args: unknown[]) => express.Response;
  response.end = ((chunk?: string | Uint8Array | (() => void), ...rest: unknown[]) => {
    const encoding = (typeof rest[0] === 'string' ? rest[0] : 'utf8') as BufferEncoding;
    const bytes =
      typeof chunk === 'string'
        ? Buffer.byteLength(chunk, encoding)
        : chunk && typeof chunk !== 'function'
          ? chunk.length
          : 0;
    const value = bytes > 0 && !response.headersSent && response.getHeader('Content-Disposition');
    if (typeof value === 'string')
      response.setHeader('Content-Disposition', Buffer.from(value, 'utf8').toString('latin1'));
    return end(chunk, ...rest);
  }) as express.Response['end'];
}

/**
 * A handler's answer on the wire. Objects go out as JSON written as Jackson
 * writes it (javaJson, not res.json's JSON.stringify); strings as they are, so
 * a text/plain endpoint is not quoted into JSON; a cached endpoint's body as it
 * was serialised once; and no body at all as nothing -- as Java sends when a
 * controller returns null, where send('') would add a text/html content type
 * Java does not.
 */
export function writeResult(response: Written, result: Answer) {
  response.status(result.status);
  if (result.type) response.type(result.type);
  const body = result.body !== undefined || Boolean(result.serialised);
  for (const [name, value] of Object.entries(result.headers ?? {})) response.setHeader(name, value);
  latin1Disposition(response);
  const redirect = result.status >= 300 && result.status < 400;
  // As Spring's addContentDispositionHeader, which returns early when the answer
  // already names its own Content-Disposition (a download's `attachment`).
  if (
    body &&
    !redirect &&
    response.req &&
    downloadGuard(response.req) &&
    response.getHeader('Content-Disposition') === undefined
  )
    response.setHeader('Content-Disposition', 'inline;filename=f.txt');
  if (result.body === undefined && !result.serialised) response.end();
  else if (typeof result.body === 'string') sendText(response, result.type, result.body);
  // A figure's bytes, under the type the handler set.
  else if (Buffer.isBuffer(result.body)) response.end(result.body);
  // A body passed on as it arrives (SBML, spec 015 T065): a failure part way
  // ends the connection, so a reader never takes a cut-off file for a whole one.
  // A reader already gone leaves the body unread, which pipeline does not end:
  // it is ended here, or what it holds (a share, a connection) is never given back.
  else if (result.body instanceof Readable) {
    const body = result.body;
    pipeline(body, response as express.Response).catch(() => body.destroy());
  } else if (result.serialised) sendKept(response, result.serialised);
  else sendText(response, 'application/json', javaJson(result.body));
}

/**
 * A large kept answer's bytes, and the ETag Express gave them, made once for
 * its text rather than on every request (#952): the Reacfoam tree, over half a
 * megabyte that a handler keeps as text, was turned into bytes and hashed
 * afresh each time, a tenth of the service's time under load. Keyed by the
 * text, as handlers hand the same kept text back in a new answer each time;
 * only large ones, where the work is worth keeping, and the most recently sent
 * first, within a bound that counts the text kept as the key as well as its
 * bytes (a text's length is at least its share of memory).
 */
const KEPT_FROM = 64 * 1024;
const KEPT_UP_TO = 32 * 1024 * 1024;
/** A text's bytes, and the ETag Express gave them once sent. */
interface Kept {
  bytes: Buffer;
  /** What keeping it costs: its bytes and its text's length. */
  size: number;
  etag?: string | number | string[] | undefined;
}
const kept = new Map<string, Kept>();
let keptBytes = 0;

function keptFor(text: string): Kept {
  const known = kept.get(text);
  if (known) {
    // The most recently sent last, so the least recent goes first.
    kept.delete(text);
    kept.set(text, known);
    return known;
  }
  const bytes = Buffer.from(text, 'utf8');
  const made: Kept = { bytes, size: bytes.length + text.length };
  if (made.size > KEPT_UP_TO) return made;
  kept.set(text, made);
  keptBytes += made.size;
  for (const [oldest, { size }] of kept) {
    if (keptBytes <= KEPT_UP_TO) break;
    kept.delete(oldest);
    keptBytes -= size;
  }
  return made;
}

function sendKept(response: Written, text: string) {
  if (text.length < KEPT_FROM) return sendText(response, 'application/json', text);
  const made = keptFor(text);
  response.setHeader('Content-Type', javaContentType('application/json'));
  // A handler's own ETag stands, and is not kept for the text.
  const own = response.getHeader('ETag') !== undefined;
  // Express skips its own ETag when one is set: the one it made the first time,
  // after the length as Express writes them, so the head reads as it did.
  if (!own && made.etag !== undefined) {
    response.setHeader('Content-Length', made.bytes.length);
    response.setHeader('ETag', made.etag);
  }
  response.send(made.bytes);
  if (!own) made.etag ??= response.getHeader('ETag');
}

/**
 * Text, under its type as Java's Content-Type spells it (#953):
 * `application/json;charset=UTF-8`, not Express's `; charset=utf-8`. Handed
 * to send as bytes, which send leaves the type of alone -- a string it would
 * write its own charset into -- while still taking its length, ETag and
 * freshness, and leaving a HEAD's body out. Text with no type is left to
 * send, as before.
 */
function sendText(response: Written, type: string | undefined, text: string) {
  if (type === undefined) return void response.send(text);
  response.setHeader('Content-Type', javaContentType(type));
  response.send(Buffer.from(text, 'utf8'));
}

/** A text type as Spring writes it: the charset it names, or `;charset=UTF-8` added. */
export function javaContentType(type: string) {
  return /;\s*charset=/i.test(type) ? type : `${type};charset=UTF-8`;
}

/**
 * A POST's body, as the bytes that came: not inflated (Tomcat does not
 * inflate a request), and not refused for its type, which the handler checks
 * as Spring does. Past the endpoint's limit -- 10MB unless it sets its own
 * (`bodyLimit`) -- the rest is read and dropped, and the handler
 * answers 413, where Java would read on; no client sends that many ids.
 */
type BodyReader = (
  request: express.Request & { tooLarge?: boolean },
  response: express.Response,
  next: (failure?: unknown) => void
) => void;

const readBodyUpTo =
  (limit: number): BodyReader =>
  (request, _response, next) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) request.tooLarge = true;
      else chunks.push(chunk);
    });
    request.on('end', () => {
      request.body = Buffer.concat(chunks);
      next();
    });
    request.on('error', next);
  };

/**
 * The reader for an endpoint's POST body, at its limit: first, the
 * endpoint's `admit`, whose refusal is answered with the body unread (Node
 * discards it as it comes), and whose release is called when the response
 * closes -- answered, or the visitor gone. A body already read, by an earlier
 * POST route on the same path whose Accept refused the request, is not read
 * again (it has ended, and would be waited for forever) nor admitted twice.
 */
export const readBody =
  (endpoint: Endpoint): BodyReader =>
  (request, response, next) => {
    if (Buffer.isBuffer(request.body)) return next();
    const admitted = endpoint.admit?.(request);
    if (admitted !== undefined && typeof admitted !== 'function')
      return void writeResult(response, admitted);
    if (admitted) response.once('close', admitted);
    readBodyUpTo(endpoint.bodyLimit ?? 10 * 1024 * 1024)(request, response, next);
  };

/** The /data/query/{id}/{attribute} names node answers, by their lower case. */
const QUERY_ATTRIBUTES = new Map([
  ['stid', 'stId'],
  ['normalpathway', 'normalPathway'],
]);

export function app() {
  const server = express();
  server.disable('x-powered-by');
  // Spring matches a mapping's literal segments by case; Express, by
  // default, does not -- /search/icon/QUERY was the icon page here and an
  // icon id to Java.
  server.set('case sensitive routing', true);

  // The ORCID endpoints (spec 031): the site's own, for one signed-in
  // browser, so outside /ContentService and its CORS. The router answers
  // every request on its paths, errors included, in its own way: none
  // reaches the ContentService handlers below.
  const orcid = orcidRouter();
  server.use((request: express.Request & Request, response, next) => {
    if (isOrcidPath(request.path)) {
      orcid(request, response, next);
      return;
    }
    request.signedInOrcid = () => orcid.signedInOrcid(request);
    next();
  });

  // Readable from any origin, as Java's ContentService is: pages on other sites
  // read it -- the embeddable diagram (spec 009) asks for the species list from
  // a partner's page. The ported endpoints matched Java's bodies byte for byte
  // and still broke that, by leaving this header out. On every answer, errors
  // included, so a page elsewhere can read that a request failed; and a
  // preflight is answered the way Java answers it.
  server.use('/ContentService', (request, response, next) => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    // Not stored at the edge unless an endpoint's answer says otherwise
    // (answer()): an error, a preflight or a path no endpoint answers is
    // never kept (spec 011).
    setLabel(response, defaultLabel(String(request.originalUrl)));
    if (request.method !== 'OPTIONS') return next();
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    response.setHeader('Access-Control-Max-Age', '1');
    response.sendStatus(200);
  });

  // Before any route, as Tomcat and Spring look at a path before any
  // controller does. A slash or backslash encoded, or a raw backslash, is Tomcat's 400 -- its page
  // names the server and its version, which this does not copy -- and so is
  // a '%' not followed by two hex digits, or an encoded NUL: Tomcat cannot
  // decode the path. Not undecodable UTF-8 (%FF), which Tomcat decodes to
  // U+FFFD, nor anything in the query. A doubled slash matches no mapping,
  // which is Spring's own 404.
  server.use('/ContentService', (request, response, next) => {
    const path = present(String(request.originalUrl).split('?')[0]);
    if (/%2f|%5c|\\|%(?![0-9A-Fa-f]{2})|%00/i.test(path))
      return response
        .status(400)
        .type('text/html')
        .send(
          '<!doctype html><html lang="en"><head><title>HTTP Status 400 – Bad Request</title></head><body><h1>HTTP Status 400 – Bad Request</h1></body></html>'
        );
    if (path.includes('//')) return writeResult(response, springNotFound(request));
    // A matrix parameter (`/data;jsessionid=x/diseases`) is no URL of ours:
    // Java ignores one, but nothing sends one on purpose, and every way of
    // writing a URL is one more to cache. Spring's 404, as for any path no
    // mapping matches (decided 18 Oct 2026, spec 006 T008). An encoded ';'
    // (%3B) is part of an id, as it is to Java.
    if (path.includes(';')) return writeResult(response, springNotFound(request));
    const [head, query] = String(request.url).split(/\?(.*)/s);
    const relative = present(head);
    // Tomcat decodes the path before Spring matches it, so /icon/qu%65ry is
    // /icon/query to Java. Routing here sees letters, digits, '-', '_' and
    // '~' decoded too -- all a literal segment holds -- and handlers still
    // read ids from the path as it came.
    const routed = relative
      .replace(/%([0-9A-Fa-f]{2})/g, (escape: string, hex: string) => {
        const char = String.fromCharCode(parseInt(hex, 16));
        return /[A-Za-z0-9_~-]/.test(char) ? char : escape;
      })
      // Java's /query/{id}/{attributeName} finds the attribute's getter
      // ignoring case (ControllerUtils.getProperty); node's two are literal
      // routes, so the attribute is put in their case, a trailing slash
      // kept. Not under Java's more specific /query/enhanced/{id} and
      // /query/abridged/{id}, where that segment is an id.
      .replace(
        /^(\/data\/query\/([^/]+)\/)([^/]+)(\/?)$/,
        (path: string, head: string, id: string, attribute: string, slash: string) => {
          const name = QUERY_ATTRIBUTES.get(attribute.toLowerCase());
          if (['enhanced', 'abridged'].includes(id) || name === undefined) return path;
          return head + name + slash;
        }
      );
    // One URL per answer (spec 011): Java answers /x/ as /x, and the edge
    // would keep both. A GET or HEAD for an endpoint, slashed, is sent to
    // the URL without the slash -- the path and query as they came. Not
    // when that would not be the same request: a raw `#` would become a
    // fragment, a malformed escape would be re-encoded; those are answered
    // as before, and never stored.
    const sentUrl = String(request.originalUrl);
    if (
      (request.method === 'GET' || request.method === 'HEAD') &&
      /.\/$/.test(routed) &&
      !sentUrl.includes('#') &&
      !/%(?![0-9A-Fa-f]{2})/.test(sentUrl)
    ) {
      const endpoint = getEndpointFor(`/ContentService${routed.slice(0, -1)}`);
      if (endpoint) {
        const [sent, sentQuery] = sentUrl.split(/\?(.*)/s);
        const location =
          present(sent).slice(0, -1) + (sentQuery === undefined ? '' : `?${sentQuery}`);
        setLabel(response, redirectLabel(location));
        return response.status(301).location(location).end();
      }
    }
    request.url = routed + (query === undefined ? '' : `?${query}`);
    next();
  });

  server.get('/health', async (_request, response) => {
    // The release this process is holding, which is the one thing here that can
    // be wrong without anything looking wrong. Caches live for the life of the
    // process by agreement -- updating the database includes restarting this --
    // and a missed restart shows up as diagram, figure and icon URLs pointing at
    // the previous release's bucket prefix, silently. Reporting it makes that
    // one curl away from obvious.
    //
    // Read through the same cache the endpoint uses, so this reports what is
    // being *served* rather than what the graph currently says. A health check
    // that went straight to the database would answer correctly while every
    // other response was stale, which is the opposite of useful.
    // Whatever the version endpoint's body is, written as it is.
    let release: unknown = null;
    try {
      const answer = await databaseVersion({ params: {}, query: {} });
      release = answer.body ?? null;
    } catch {
      // A health check that fails because the graph is down is reporting the
      // wrong thing: the process is up, and that is what this answers.
    }
    response.json({
      ok: true,
      ...buildId(),
      graph: configured(),
      solr: solrConfigured(),
      release,
      // The day that release went live here, for the site's release line.
      live: settings.releaseLive(),
      endpoints: endpoints.map((e) => e.path),
    });
  });

  for (const endpoint of endpoints) {
    // The table stores the Java path with {id}; express wants :id. Keeping one
    // string means the diff harness and proxy.conf.js can address an endpoint by
    // exactly what the Java service calls it.
    const route = endpoint.path.replace(/\{(\w+)\}/g, ':$1');
    // A POST's body arrives as bytes; its handler decodes them as Java would.
    const body = endpoint.method === 'post' ? [readBody(endpoint)] : [];
    // answerWith answers every failure of the handler's; a rejection past it
    // reaches the error handler below, which Express 5 waits for.
    server[endpoint.method ?? 'get'](route, ...body, (request, response, next) =>
      answerWith(endpoint, request, response, next)
    );
  }

  // Every mapping of the path that takes the method refused the request's
  // Accept: Spring's 406, before any 405 (#953).
  server.use((request, response, next) => {
    if (!REFUSED.has(request)) return next();
    writeResult(response, notAcceptable(request));
  });

  // Any other method on these paths is Java's 405: nginx sends every method
  // here, and Express's own answer was an HTML 404. After every route, so a
  // path two templates match is answered by the one that takes the method.
  for (const endpoint of endpoints) {
    server.all(endpoint.path.replace(/\{(\w+)\}/g, ':$1'), (request, response) =>
      writeResult(
        response,
        javaError(
          request,
          405,
          'METHOD_NOT_ALLOWED',
          `Request method '${request.method}' not supported`
        )
      )
    );
  }

  // A path no mapping matches is Spring's own 404 -- JSON, not Express's
  // HTML page. Since routing is by case, /data/database/VERSION is one.
  server.use('/ContentService', (request, response) =>
    writeResult(response, springNotFound(request))
  );

  // Express decodes route parameters before any handler runs, and a segment
  // that is not valid UTF-8 (%FF) made it answer its own HTML 400 -- a stack
  // trace, NODE_ENV being unset -- where Java decodes it to U+FFFD and answers
  // as usual. Handlers read the raw path (rawSegment), so the endpoint is run
  // regardless.
  server.use(
    (
      failure: unknown,
      request: express.Request,
      response: express.Response,
      next: (failure: unknown) => void
    ) => {
      if (!(failure instanceof URIError) || response.headersSent) return next(failure);
      // The path as routing saw it, less a trailing slash, which Express
      // ignores too.
      const path = present(String(request.url).split('?')[0]).replace(/(.)\/$/, '$1');
      const matching = endpointsFor(path);
      if (matching.length === 0) return next(failure);
      // HEAD is answered as GET, as Express answers it; a method no template
      // of the path takes is Java's 405, as for a decodable id.
      const method = request.method === 'HEAD' ? 'get' : request.method.toLowerCase();
      const taking = matching.filter((each) => (each.method ?? 'get') === method);
      const [first] = taking;
      if (!first)
        return writeResult(
          response,
          javaError(
            request,
            405,
            'METHOD_NOT_ALLOWED',
            `Request method '${request.method}' not supported`
          )
        );
      // Each in turn, as the routes above are tried: one that refuses the
      // Accept hands the request on, as Spring tries its next mapping, and
      // with none left, Spring's 406 (#953). The body is read once.
      const from = (index: number): void => {
        const endpoint = taking[index];
        if (!endpoint) return void writeResult(response, notAcceptable(request));
        void answerWith(endpoint, request, response, () => from(index + 1)).catch(next);
      };
      const body: BodyReader =
        first.method === 'post' ? readBody(first) : (_request, _response, done) => done();
      body(request, response, () => from(0));
    }
  );

  // Anything else that reaches here is this service's failure: Java's
  // envelope, never Express's page with a stack trace in it.
  server.use(
    (
      failure: Failure | undefined,
      request: express.Request,
      response: express.Response,
      next: (failure: unknown) => void
    ) => {
      // Begun already: Express ends the connection, as it must.
      if (response.headersSent) return next(failure);
      console.error(`${request.path}: ${failure?.message}`);
      writeResult(response, unexpected(request));
    }
  );

  return server;
}

/** DEEP_QUERY_LIMIT when it is a whole number from 1 to 32 (the pool's default); otherwise 4. */
export function deepLimit(setting: unknown) {
  const limit = Number(setting);
  return Number.isInteger(limit) && limit >= 1 && limit <= 32 ? limit : 4;
}

const DEEP = deepShare(deepLimit(settings.deepQueryLimit()));

/** Requests a mapping has refused for their Accept, so passed to the next (#953). */
const REFUSED = new WeakSet<object>();

/** Spring's 406. */
function notAcceptable(request: Request) {
  return javaError(request, 406, 'NOT_ACCEPTABLE', 'Could not find acceptable representation');
}

/**
 * What Spring makes of a request's Accept before it runs a mapping's
 * handler (#953): as ProducesRequestCondition, against the one type the
 * mapping produces (`produces`, application/json unless it says otherwise).
 *
 *  - `run`: the handler runs; `afterwards`, the 500 Spring meets when it
 *    writes what the handler returned (negotiate's `write-failed`);
 *    `parameters`, when the type chosen carries the Accept's parameters,
 *    which the answer's type and bytes may follow (a charset), so it is
 *    never stored at the edge, which keys by URL alone.
 *  - `refused`: not this mapping -- Spring tries the next that matches the
 *    path, and with none, answers 406. A POST whose body's type the mapping
 *    does not consume either is run, for the handler's 415, which Spring
 *    answers first.
 *  - `answer`: Spring's 500 while sorting the Accept (`failed`).
 *
 * Measured on Java (27 Nov 2026): it is before the handler, so a 406 comes
 * before a 404 for an unknown id, a 400 for an unreadable parameter, and
 * whatever else the handler would find. The parameters of the type chosen
 * are not written into the answer's type here (declared), only by the two
 * routes that do it themselves.
 */
export function acceptance(
  endpoint: Pick<Endpoint, 'produces' | 'consumes'>,
  request: Request
):
  | { kind: 'run'; afterwards?: string; parameters?: true }
  | { kind: 'refused' }
  | { kind: 'answer'; answer: Answer } {
  const produced = endpoint.produces === undefined ? JSON_TYPE : endpoint.produces;
  if (produced === null) return { kind: 'run' };
  const negotiated = negotiate(request.get?.('accept'), produced);
  if (negotiated.kind === 'chosen')
    return negotiated.media.parameters.length > 0
      ? { kind: 'run', parameters: true }
      : { kind: 'run' };
  if (negotiated.kind === 'write-failed') return { kind: 'run', afterwards: negotiated.message };
  if (endpoint.consumes && consumesProblem(request.get?.('content-type'), endpoint.consumes))
    return { kind: 'run' };
  if (negotiated.kind === 'failed')
    return {
      kind: 'answer',
      answer: javaError(request, 500, 'INTERNAL_SERVER_ERROR', negotiated.message),
    };
  return { kind: 'refused' };
}

const JSON_TYPE: [string, string] = ['application', 'json'];

/**
 * One endpoint's answer to one request: its handler's result, or what a
 * failure means in Java's terms, never a stack trace.
 */
async function answerWith(
  endpoint: Endpoint,
  request: express.Request,
  response: express.Response,
  next: () => void
) {
  const accepted = acceptance(endpoint, request);
  if (accepted.kind === 'answer') return writeResult(response, accepted.answer);
  if (accepted.kind === 'refused') {
    REFUSED.add(request);
    // The next route that matches the path, as Spring tries its next mapping.
    return next();
  }
  const options = {
    afterwards: accepted.afterwards,
    byAccept: REFUSED.has(request) || accepted.parameters === true,
  };
  if (endpoint.deep) {
    if (!DEEP.enter())
      return writeResult(response, {
        ...javaError(request, 503, 'SERVICE_UNAVAILABLE', 'The service is busy; try again shortly'),
        headers: { 'Retry-After': '5' },
      });
    try {
      return await answer(endpoint, request, response, options);
    } finally {
      DEEP.leave();
    }
  }
  return answer(endpoint, request, response, options);
}

export async function answer(
  endpoint: Endpoint,
  request: express.Request,
  response: express.Response,
  {
    afterwards,
    byAccept = false,
  }: {
    /** acceptance's `afterwards`: the 500 that replaces anything the handler writes. */
    afterwards?: string | undefined;
    /**
     * Shaped by the Accept: answered for a mapping tried after another
     * refused it, or under a type carrying its parameters (label's `byAccept`).
     */
    byAccept?: boolean;
  } = {}
) {
  // The answer's caching label, from the request exactly as it was sent:
  // request.url has been rewritten for routing by now (spec 011).
  const write = (result: Answer) => {
    setLabel(
      response,
      label({
        method: request.method,
        endpoint: endpoint.path,
        originalUrl: request.originalUrl,
        status: result.status,
        empty: emptyAnswer(result),
        byAccept,
      })
    );
    writeResult(response, result);
  };
  let result: Answer | undefined;
  try {
    result = await endpoint.handler(request);
    // Spring fails writing a controller's value, not an error's answer, nor
    // nothing at all.
    if (afterwards !== undefined && writesValue(result)) {
      if (result.body instanceof Readable) result.body.destroy();
      result = javaError(request, 500, 'INTERNAL_SERVER_ERROR', afterwards);
    }
    write(result);
  } catch (caught) {
    // A body that will now never be written is ended, as above.
    if (result?.body instanceof Readable) result.body.destroy();
    const failure = caught as Failure;
    const answer = failureAnswer(request, endpoint.path, failure);
    if (answer) return write(answer);
    // The message, not a stack: this stands in for a service whose errors
    // reach real clients.
    console.error(`${endpoint.path}: ${failure.message}`);
    write({ status: 500, type: 'text/plain', body: 'content service error' });
  }
}

/** Whether an answer is a controller's value that Spring writes: a success with a body. */
function writesValue(result: Answer) {
  return (
    result.status >= 200 &&
    result.status < 300 &&
    (result.body !== undefined || Boolean(result.serialised))
  );
}

/**
 * Whether Node was started with this file, whatever it is called: the test
 * was `endsWith('service.mjs')`, which a service renamed to `.ts` (spec 013)
 * fails, so it would load, never listen, and exit 0 -- a restart loop in its
 * container. Compared after symlinks are resolved, as Node resolves its own.
 * scripts/is-entry.mjs does the same for the scripts, but the service images
 * ship only this directory.
 */
function startedDirectly() {
  const started = process.argv[1];
  try {
    return !!started && realpathSync(started) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

// Started directly rather than imported by a test.
if (startedDirectly()) {
  const server = app().listen(PORT, HOST, () => {
    console.log(`content-node listening on http://${HOST}:${PORT}`);
    // Warm the cached endpoints the way Java's @PostConstruct does, so the
    // first reader does not pay the four seconds. Failures are left to the
    // request path, which retries: warming must not be the thing that decides
    // whether the service can answer.
    // The PSICQUIC services, read now and every five minutes, as Java's
    // scheduler does.
    // A mistake of ours is logged, not left to end the process.
    const refresh = () =>
      void refreshPsicquicResources().catch((error: Error) =>
        console.error(`PSICQUIC resources: ${error.stack}`)
      );
    refresh();
    setInterval(refresh, 5 * 60 * 1000).unref();
    for (const endpoint of endpoints) {
      if (!endpoint.handler.warms) continue;
      // A warmed handler is a cached one, which reads nothing of its request.
      Promise.resolve(endpoint.handler({ params: {} })).catch((error: Error) =>
        console.error(`warming ${endpoint.path}: ${error.message}`)
      );
    }
    console.log(
      `  graph credentials: ${configured() ? 'present' : 'MISSING (set NEO4J_USER/PASSWORD)'}`
    );
    console.log(
      `  solr: ${solrConfigured() ? 'configured' : 'MISSING (set SOLR_URL/USER/PASSWORD)'}`
    );
    console.log(`  endpoints: ${endpoints.length}`);
    // ORCID's settings never reach the log, only whether they turn it on.
    const orcid = orcidSettings();
    console.log(
      `  orcid: ${orcid.enabled ? `on (${orcid.environment})` : `off (${orcid.problem})`}`
    );
    // Unset or missing, every upload and token read is the 503: say so here.
    void storeState().then((state) => console.log(`  custom interactors' store: ${state}`));
  });
  const stop = async () => {
    server.close();
    await close();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
}
