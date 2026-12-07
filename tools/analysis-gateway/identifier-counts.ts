/**
 * How many of an analysis's submitted identifiers were found (spec 034, the
 * phone's results summary): `GET /AnalysisService/token/{token}/counts/{resource}`,
 * answered here, not by the AnalysisService, which has no such operation.
 *
 * The phone used to download the whole identifier mapping,
 * `/download/{token}/entities/found/TOTAL/mapping.csv`, to count its first
 * column: a row for every identifier found and every identifier it maps to,
 * so a large dataset made a large file for one number. Here the file is read
 * from the service on this machine as it streams, counted, and only the count
 * is kept, once per token and resource.
 *
 * `notFound` is the result's `identifiersNotFound`, read from the token's
 * answer with no pathways in it. On four recorded analyses it equals the rows
 * of the not-found download (46, 1063, 4 and 46), and for the gene-name
 * example (231 lines, one repeated) found and not found are 184 and 46: every
 * distinct identifier submitted, each counted once.
 */
import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';

import type { AnalysisIdentifierCounts } from '../../projects/contract/analysis.ts';

/** The route: the token as sent (still percent-encoded), and the resource, TOTAL if none. */
const ROUTE = /^\/AnalysisService\/token\/([A-Za-z0-9%_.~=-]+)\/counts(?:\/([A-Za-z0-9_]+))?\/?$/;

/** The token and resource a request asks for, or undefined for any other request. */
export function countsRequest(
  method: string | undefined,
  url: string | undefined
): { token: string; resource: string } | undefined {
  if (method !== 'GET' && method !== 'HEAD') return undefined;
  const match = ROUTE.exec(String(url).split('?')[0] ?? '');
  if (!match) return undefined;
  return { token: match[1] as string, resource: (match[2] ?? 'TOTAL').toUpperCase() };
}

/**
 * Counts the distinct submitted identifiers of an identifier mapping CSV, fed
 * in pieces as it arrives: a header, `Submitted identifier,Found identifier…`,
 * then a row per identifier found and per identifier it maps to, the
 * submitted one first. Only the first column's values are kept, never the file.
 */
export function submittedCounter(): { push(text: string): void; end(): number | null } {
  const submitted = new Set<string>();
  let rest = '';
  /** Undefined until the first line is whole; then whether it is the mapping's header. */
  let isMapping: boolean | undefined;
  const line = (text: string) => {
    const row = text.endsWith('\r') ? text.slice(0, -1) : text;
    if (isMapping === undefined) {
      isMapping = row.startsWith('Submitted identifier,');
      return;
    }
    if (!isMapping || row === '') return;
    const comma = row.indexOf(',');
    submitted.add(comma === -1 ? row : row.slice(0, comma));
  };
  return {
    push(text) {
      const lines = (rest + text).split('\n');
      rest = lines.pop() ?? '';
      for (const each of lines) line(each);
    },
    end() {
      if (rest !== '') line(rest);
      rest = '';
      return isMapping ? submitted.size : null;
    },
  };
}

/** What asking the service came to. */
export type Outcome =
  | { kind: 'counts'; counts: AnalysisIdentifierCounts }
  /** The service's own refusal (an unknown token's 404), passed on as it came. */
  | { kind: 'refused'; status: number; contentType: string; body: string }
  /** 502: a wrong answer or a failed one; 503: nothing listening; 504: no answer in time. */
  | { kind: 'failed'; status: 502 | 503 | 504 };

/** A failure of a call, as the status the reader is given. */
class Failed extends Error {
  readonly status: 502 | 503 | 504;
  constructor(status: 502 | 503 | 504, message: string) {
    super(message);
    this.status = status;
  }
}
class Refused extends Error {
  readonly outcome: Extract<Outcome, { kind: 'refused' }>;
  constructor(outcome: Extract<Outcome, { kind: 'refused' }>) {
    super(`refused with ${outcome.status}`);
    this.outcome = outcome;
  }
}

/** An error body the service writes is a few hundred bytes; more is not one. */
const REFUSAL_BYTES = 64 * 1024;

/**
 * GET `path` from the service and hand each piece of its 200's body to
 * `onText`. Any other status is the service's refusal (4xx) or a failure.
 */
function fetchText(
  upstream: URL,
  path: string,
  timeoutMs: number,
  onText: (text: string) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const fail = (error: Error) => reject(error);
    const call = httpRequest(
      { host: upstream.hostname, port: upstream.port, method: 'GET', path },
      (answer: IncomingMessage) => {
        answer.setEncoding('utf8');
        const status = answer.statusCode ?? 502;
        if (status === 200) {
          answer.on('data', (text: string) => onText(text));
          answer.on('end', () => resolve());
        } else if (status >= 400 && status < 500) {
          let body = '';
          answer.on('data', (text: string) => {
            body += text;
            if (body.length > REFUSAL_BYTES) call.destroy(new Failed(502, 'refusal too long'));
          });
          answer.on('end', () =>
            reject(
              new Refused({
                kind: 'refused',
                status,
                contentType: answer.headers['content-type'] ?? 'application/json',
                body,
              })
            )
          );
        } else {
          answer.resume();
          reject(new Failed(status === 503 ? 503 : 502, `the service answered ${status}`));
        }
        answer.on('error', fail);
      }
    );
    call.setTimeout(timeoutMs, () => call.destroy(new Failed(504, 'no answer in time')));
    call.on('error', (error: NodeJS.ErrnoException) => {
      if (error instanceof Failed) fail(error);
      else if (error.code === 'ECONNREFUSED') fail(new Failed(503, 'nothing listening'));
      else fail(new Failed(502, error.message));
    });
    call.end();
  });
}

/** Counts the mapping's submitted identifiers as it streams. */
async function foundIn(upstream: URL, token: string, resource: string, timeoutMs: number) {
  const counter = submittedCounter();
  await fetchText(
    upstream,
    `/AnalysisService/download/${token}/entities/found/${resource}/mapping.csv`,
    timeoutMs,
    (text) => counter.push(text)
  );
  const found = counter.end();
  if (found === null) throw new Failed(502, 'not an identifier mapping');
  return found;
}

/** The result's identifiersNotFound, from its answer with no pathways in it. */
async function notFoundIn(upstream: URL, token: string, timeoutMs: number) {
  let text = '';
  await fetchText(upstream, `/AnalysisService/token/${token}?pageSize=0&page=1`, timeoutMs, (t) => {
    text += t;
  });
  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    throw new Failed(502, 'not a result');
  }
  const value =
    typeof answer === 'object' && answer !== null && 'identifiersNotFound' in answer
      ? answer.identifiersNotFound
      : undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0)
    throw new Failed(502, 'no identifiersNotFound');
  return value;
}

export interface CountsSettings {
  upstream: string;
  /** Silence from the service before a call is given up: 504. */
  timeoutMs: number;
  /** Counts kept, the least recently asked for dropped first. */
  cacheSize: number;
}

/**
 * Counts by token and resource: asked of the service once, kept, and shared
 * by requests that arrive while it is being asked. Only counts are kept; a
 * refusal or a failure is asked again next time.
 */
export function identifierCounts({ upstream, timeoutMs, cacheSize }: CountsSettings) {
  const target = new URL(upstream);
  const kept = new Map<string, AnalysisIdentifierCounts>();
  const asking = new Map<string, Promise<Outcome>>();

  async function ask(token: string, resource: string): Promise<Outcome> {
    try {
      const [found, notFound] = await Promise.all([
        foundIn(target, token, resource, timeoutMs),
        notFoundIn(target, token, timeoutMs),
      ]);
      return { kind: 'counts', counts: { found, notFound } };
    } catch (error) {
      if (error instanceof Refused) return error.outcome;
      return { kind: 'failed', status: error instanceof Failed ? error.status : 502 };
    }
  }

  return {
    /** How many are kept now. */
    get size() {
      return kept.size;
    },
    async get(token: string, resource: string): Promise<Outcome> {
      // The token as Java reads it: `%3D` and `=` name the same analysis.
      let key: string;
      try {
        key = `${decodeURIComponent(token)} ${resource}`;
      } catch {
        key = `${token} ${resource}`;
      }
      const counts = kept.get(key);
      if (counts) {
        kept.delete(key);
        kept.set(key, counts);
        return { kind: 'counts', counts };
      }
      let pending = asking.get(key);
      if (!pending) {
        pending = ask(token, resource).finally(() => asking.delete(key));
        asking.set(key, pending);
      }
      const outcome = await pending;
      if (outcome.kind === 'counts' && !kept.has(key)) {
        kept.set(key, outcome.counts);
        while (kept.size > cacheSize) {
          const oldest = kept.keys().next();
          if (oldest.done) break;
          kept.delete(oldest.value);
        }
      }
      return outcome;
    },
  };
}

const REASONS = { 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout' } as const;

/** An outcome written as the answer, in the service's error envelope where it failed. */
export function answerCounts(
  res: ServerResponse,
  outcome: Outcome,
  { head, retryAfter }: { head: boolean; retryAfter: number }
): void {
  if (res.headersSent || res.destroyed) return;
  let status: number;
  let body: string;
  const headers: Record<string, string> = { 'Access-Control-Allow-Origin': '*' };
  if (outcome.kind === 'counts') {
    status = 200;
    body = JSON.stringify(outcome.counts);
    headers['Content-Type'] = 'application/json;charset=UTF-8';
  } else if (outcome.kind === 'refused') {
    status = outcome.status;
    body = outcome.body;
    headers['Content-Type'] = outcome.contentType;
    headers['Cache-Control'] = 'no-store';
  } else {
    status = outcome.status;
    body = JSON.stringify({
      code: status,
      reason: REASONS[outcome.status],
      messages: [
        outcome.status === 504
          ? 'The analysis service did not answer in time'
          : 'The analysis service cannot be reached',
      ],
    });
    headers['Content-Type'] = 'application/json';
    headers['Cache-Control'] = 'no-store';
    if (status === 503) headers['Retry-After'] = String(retryAfter);
  }
  headers['Content-Length'] = String(Buffer.byteLength(body));
  res.writeHead(status, headers);
  res.end(head ? undefined : body);
}
