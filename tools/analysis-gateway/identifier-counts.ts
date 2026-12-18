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
 * answer with no pathways in it; on the recorded analyses it equals the rows
 * of the not-found download. An analysis run with interactors finds some
 * identifiers through an interactor alone, and the mapping leaves those out:
 * for the UniProt example (184 distinct identifiers) the mapping has 167, 4
 * were not found, and the 13 others are only in the pathways download's
 * "Submitted entities hit interactor" column. So with interactors the count
 * is of that download's two submitted columns, which hold the mapping's 167
 * and those 13.
 */
import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';

import type {
  AnalysisIdentifierCounts,
  AnalysisResource,
} from '../../projects/contract/analysis.ts';

/**
 * The resources a count is asked for by: the contract's, and no other, so a
 * request cannot make the service read a token's files under any name it
 * likes, each a count of its own pushing real ones out of the cache.
 */
const RESOURCES: Record<AnalysisResource, true> = {
  TOTAL: true,
  UNIPROT: true,
  ENSEMBL: true,
  CHEBI: true,
  IUPHAR: true,
  MIRBASE: true,
  NCBI_PROTEIN: true,
  EMBL: true,
  COMPOUND: true,
  PUBCHEM_COMPOUND: true,
};

/**
 * The route: a token as the service writes one (base64 of letters and digits,
 * its padding as `=` or `%3D`), so nothing a request sends becomes another
 * path on the service, and the resource, TOTAL if none.
 */
const ROUTE =
  /^\/AnalysisService\/token\/([A-Za-z0-9]+(?:=|%3[Dd]){0,2})\/counts(?:\/([A-Za-z_]+))?\/?$/;

/** The token and resource a request asks for, or undefined for any other request. */
export function countsRequest(
  method: string | undefined,
  url: string | undefined
): { token: string; resource: string } | undefined {
  if (method !== 'GET' && method !== 'HEAD') return undefined;
  const [, token, asked] = ROUTE.exec(String(url).split('?')[0] ?? '') ?? [];
  if (token === undefined) return undefined;
  const resource = (asked ?? 'TOTAL').toUpperCase();
  if (!Object.hasOwn(RESOURCES, resource)) return undefined;
  return { token, resource };
}

/**
 * Counts the distinct values of some of a CSV's columns, fed in pieces as it
 * arrives, `separator` splitting a field into several. Fields may be quoted
 * (a pathway's name with a comma in it). Only the values are kept, never the
 * file. Null for an answer without those columns in its header.
 */
export function columnCounter(
  columns: readonly string[],
  separator?: string
): { push(text: string): void; end(): number | null } {
  const values = new Set<string>();
  /** The wanted columns' places, once the header is read; null if it lacks one. */
  let wanted: number[] | null | undefined;
  let row: string[] = [];
  let field = '';
  let quoted = false;
  /** Just past a closing quote: another quote is an escaped one. */
  let closed = false;
  const endRow = () => {
    row.push(field);
    field = '';
    const cells = row;
    row = [];
    if (cells.length === 1 && cells[0] === '') return;
    if (wanted === undefined) {
      const places = columns.map((name) => cells.indexOf(name));
      wanted = places.includes(-1) ? null : places;
      return;
    }
    if (wanted === null) return;
    for (const place of wanted) {
      const cell = cells[place] ?? '';
      for (const value of separator === undefined ? [cell] : cell.split(separator))
        if (value !== '') values.add(value);
    }
  };
  return {
    push(text) {
      for (const c of text) {
        if (quoted) {
          if (c === '"') {
            quoted = false;
            closed = true;
          } else field += c;
          continue;
        }
        if (closed && c === '"') {
          field += '"';
          quoted = true;
          closed = false;
          continue;
        }
        closed = false;
        if (c === '"' && field === '') quoted = true;
        else if (c === ',') {
          row.push(field);
          field = '';
        } else if (c === '\n') endRow();
        else if (c !== '\r') field += c;
      }
    },
    end() {
      if (field !== '' || row.length > 0) endRow();
      return wanted ? values.size : null;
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

/** An error body the service writes is a few hundred characters; more is not one. */
const REFUSAL_LENGTH = 64 * 1024;

/**
 * GET `path` from the service and hand each piece of its 200's body to
 * `onText`. Any other status is the service's refusal (4xx) or a failure.
 */
function fetchText(
  upstream: URL,
  path: string,
  timeoutMs: number,
  deadline: AbortSignal,
  onText: (text: string) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (deadline.aborted) {
      reject(new Failed(504, 'past the deadline'));
      return;
    }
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
            if (body.length > REFUSAL_LENGTH) call.destroy(new Failed(502, 'refusal too long'));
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
    // A service answering a little at a time is never silent: the whole call
    // has a deadline too.
    const late = () => call.destroy(new Failed(504, 'past the deadline'));
    deadline.addEventListener('abort', late, { once: true });
    call.on('close', () => deadline.removeEventListener('abort', late));
    call.on('error', (error: NodeJS.ErrnoException) => {
      if (error instanceof Failed) fail(error);
      else if (error.code === 'ECONNREFUSED') fail(new Failed(503, 'nothing listening'));
      else fail(new Failed(502, error.message));
    });
    call.end();
  });
}

/**
 * The distinct submitted identifiers found, counted as the file streams: the
 * mapping's first column, or with interactors the pathways download's two
 * submitted columns (see the top of this file).
 */
async function foundIn(
  upstream: URL,
  token: string,
  resource: string,
  interactors: boolean,
  timeoutMs: number,
  deadline: AbortSignal
) {
  const counter = interactors
    ? columnCounter(['Submitted entities found', 'Submitted entities hit interactor'], ';')
    : columnCounter(['Submitted identifier']);
  await fetchText(
    upstream,
    interactors
      ? `/AnalysisService/download/${token}/pathways/${resource}/result.csv`
      : `/AnalysisService/download/${token}/entities/found/${resource}/mapping.csv`,
    timeoutMs,
    deadline,
    (text) => counter.push(text)
  );
  const found = counter.end();
  if (found === null) throw new Failed(502, 'not the download asked for');
  return found;
}

/**
 * The result's identifiersNotFound, and whether it ran with interactors, from
 * its answer with no pathways in it.
 */
async function resultOf(upstream: URL, token: string, timeoutMs: number, deadline: AbortSignal) {
  let text = '';
  await fetchText(
    upstream,
    `/AnalysisService/token/${token}?pageSize=0&page=1`,
    timeoutMs,
    deadline,
    (t) => {
      text += t;
    }
  );
  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    throw new Failed(502, 'not a result');
  }
  const record = typeof answer === 'object' && answer !== null ? answer : {};
  const notFound = 'identifiersNotFound' in record ? record.identifiersNotFound : undefined;
  const summary = 'summary' in record ? record.summary : undefined;
  const interactors =
    typeof summary === 'object' && summary !== null && 'interactors' in summary
      ? summary.interactors
      : undefined;
  if (typeof notFound !== 'number' || !Number.isInteger(notFound) || notFound < 0)
    throw new Failed(502, 'no identifiersNotFound');
  if (typeof interactors !== 'boolean') throw new Failed(502, 'no summary.interactors');
  return { notFound, interactors };
}

export interface CountsSettings {
  upstream: string;
  /** Silence from the service before a call is given up: 504. */
  timeoutMs: number;
  /** The longest a count is asked for, both calls, however steadily the service answers: 504. */
  deadlineMs: number;
  /** Counts kept, the least recently asked for dropped first. */
  cacheSize: number;
  /** Counts being asked of the service at once; past it, 503. */
  concurrent: number;
  /** Of those, the ones one client started; past it, 503 for that client. */
  perClient: number;
}

/**
 * Counts by token and resource: asked of the service once, kept, and shared
 * by requests that arrive while it is being asked. Only counts are kept; a
 * refusal or a failure is asked again next time.
 */
export function identifierCounts({
  upstream,
  timeoutMs,
  deadlineMs,
  cacheSize,
  concurrent,
  perClient,
}: CountsSettings) {
  const target = new URL(upstream);
  const kept = new Map<string, AnalysisIdentifierCounts>();
  const asking = new Map<string, Promise<Outcome>>();
  /** The counts each client started that are still being asked. */
  const started = new Map<string, number>();

  async function ask(token: string, resource: string): Promise<Outcome> {
    const deadline = AbortSignal.timeout(deadlineMs);
    try {
      // The result first: an unknown token is refused there, and it says
      // which download holds what was found.
      const { notFound, interactors } = await resultOf(target, token, timeoutMs, deadline);
      const found = await foundIn(target, token, resource, interactors, timeoutMs, deadline);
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
    /** `client` is who asks (the gateway's clientOf), for its share. */
    async get(token: string, resource: string, client: string): Promise<Outcome> {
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
      // A large analysis's download takes the service a while to write: only
      // so many at once, and only a share of them started by one client, so
      // one client asking for several large analyses cannot hold every place.
      // Joining a count already being asked costs the service nothing.
      if (!pending) {
        const mine = started.get(client) ?? 0;
        if (asking.size >= concurrent || mine >= perClient) return { kind: 'failed', status: 503 };
        started.set(client, mine + 1);
        pending = ask(token, resource).finally(() => {
          asking.delete(key);
          const left = (started.get(client) ?? 1) - 1;
          if (left > 0) started.set(client, left);
          else started.delete(client);
        });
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
          : outcome.status === 503
            ? `The analysis service is busy or cannot be reached; try again in ${retryAfter} seconds`
            : 'The analysis service gave no answer that could be counted',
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
