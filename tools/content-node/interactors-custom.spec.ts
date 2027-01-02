// @vitest-environment node
//
// Reading by token (spec 033 T022), through the service as it runs: the
// deployed Java service's own answers (fixtures/TokenAnswerProbe.java, run
// offline on its classes) byte for byte, for T017's converted test store and
// for custom PSICQUIC services at a stub MITAB server; T002's recorded token
// reads of uploads node parses and stores itself; the cache in front of a
// custom service; and the refusals.
//
// A custom service's address is fetched by user-address-fetch, which refuses
// loopback, where the stub is: here its fetch is replaced by a plain one that
// fails as it does (its own spec holds that it does), and one case keeps the
// real fetch, to show the service is asked through it.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import {
  type ClientRequest,
  type Server,
  createServer,
  get as httpGet,
  request as httpRequest,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ServiceReader,
  workerHolds,
  workerLimits,
  workersNow,
} from './custom-interactors-worker.ts';
import { CUSTOM } from './custom-interactors-pairs.ts';
import { detailsJson, detailsOf, entityJson } from './psicquic-answer.ts';
import { clientFor } from './psicquic-clients.ts';
import { clusterInteractions } from './psicquic-cluster.ts';
import { readMitab } from './psicquic-mitab.ts';
import type * as Mitab from './psicquic-mitab.ts';
import type * as Cluster from './psicquic-cluster.ts';
import type * as Answer from './psicquic-answer.ts';
import { parseUpload } from './custom-interactors-parse.ts';
import { storeUpload } from './custom-interactors-store.ts';
import { forgetIndex } from './psicquic-cache.ts';
import { ontologyTerms } from './psicquic-score.ts';
import { endHolds, holdWorkers, until } from './spec-support.ts';
import {
  answersHeld,
  answersHeldNow,
  customReadsNow,
  forgetUploadRate,
  interactorsCustomEndpoints,
  sharedReads,
} from './interactors-custom-endpoints.ts';
import { app } from './server.ts';
import {
  AddressRefusal,
  CONNECTION_REFUSED,
  type FetchOptions,
  REFUSAL_REASONS,
  type RefusalKind,
  answeredException,
  fetchUserAddress,
} from '../java-compat/user-address-fetch.ts';
import type * as AddressFetch from '../java-compat/user-address-fetch.ts';

vi.mock('../java-compat/user-address-fetch.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof AddressFetch>();
  return { ...actual, fetchUserAddress: vi.fn(actual.fetchUserAddress) };
});
const realFetch = (
  await vi.importActual<typeof AddressFetch>('../java-compat/user-address-fetch.ts')
).fetchUserAddress;
// Counted, to show a custom service's answer is never read, clustered, scored
// or written on the service's thread.
vi.mock('./psicquic-mitab.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof Mitab>();
  return { ...actual, readMitab: vi.fn(actual.readMitab) };
});
vi.mock('./psicquic-cluster.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof Cluster>();
  return { ...actual, clusterInteractions: vi.fn(actual.clusterInteractions) };
});
vi.mock('./psicquic-answer.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof Answer>();
  return {
    ...actual,
    detailsOf: vi.fn(actual.detailsOf),
    entityJson: vi.fn(actual.entityJson),
  };
});

const FIXTURES = new URL('fixtures/', import.meta.url);
const RECORDED = new URL('interactors-java/', FIXTURES);
/** T017's converted test store: the files node reads, of the store TokenAnswerProbe asked Java. */
const CONVERTED = path.join(
  import.meta.dirname,
  '../../deploy/java-library/convert-tokens/src/test/resources/convert-tokens/expected'
);

interface JavaAnswer {
  what: string;
  token: string;
  body: string;
  status: number;
  exception?: string;
  answer: string;
  fetched?: string[];
}
const javaAnswers = JSON.parse(
  readFileSync(new URL('custom-interactors-token-answers.json', FIXTURES), 'utf8')
) as JavaAnswer[];

/** The custom PSICQUIC services TokenAnswerProbe registered, by token: the stub's path, or nothing listening. */
const SERVICES: Record<string, string> = {
  'PSI-101': '{stub}/mint/',
  'PSI-102': '{stub}/fails/',
  'PSI-103': '{stub}/missing/',
  'PSI-104': '{stub}/unparsable/',
  'PSI-105': '{stub}/blank/',
  'PSI-106': '{stub}/score/',
  'PSI-107': '{stub}/partial/',
  'PSI-108': '{closed}/mint/',
  'PSI-109': '{stub}/georgian/',
  'PSI-110': '{stub}/refseq/',
};

const mitab = (acc: string) =>
  gunzipSync(readFileSync(new URL(`mitab/mint-${acc}.tsv.gz`, RECORDED))).toString('utf8');
const MINT = new Set(['P04637', 'Q14204', 'Q13409']);

/**
 * A large answer, made once: BioGRID's P04637 lines, each with a
 * publication of its own so none clusters with another, to 6 MB, which
 * takes over a second to read, cluster and score.
 */
const large = (() => {
  let made: Buffer | undefined;
  return () => {
    if (made) return made;
    const lines = gunzipSync(readFileSync(new URL('mitab/biogrid-P04637.tsv.gz', RECORDED)))
      .toString('utf8')
      .split('\n')
      .filter(Boolean);
    const out: string[] = [];
    for (let i = 0, size = 0; size < 6_000_000; i += 1) {
      const line = (lines[i % lines.length] ?? '').replace(/pubmed:(\d+)/, `pubmed:$1${i}`);
      out.push(line);
      size += line.length + 1;
    }
    made = Buffer.from(`${out.join('\n')}\n`);
    return made;
  };
})();

/** One line between P04637 and Q00001 with 6,000 publications, under 64 KiB. */
const crafted = () => {
  const columns = (mitab('Q13409').split('\n')[0] ?? '').split('\t');
  columns[0] = 'uniprotkb:P04637';
  columns[1] = 'uniprotkb:Q00001';
  columns[8] = Array.from({ length: 6_000 }, (_, i) => `pubmed:${String(i)}`).join('|');
  return Buffer.from(`${columns.join('\t')}\n`);
};

/** What the stub was asked, as raw paths. */
const asked: string[] = [];
/** The bytes the endless service wrote before its reader stopped it. */
let flooded = 0;
/**
 * The gated service's answers (MINT's), each held until the spec opens the
 * gate (openGate), so that a read is under way for as long as the spec
 * needs, whatever the machine's load.
 */
const gate = { open: false, held: [] as (() => void)[] };
function openGate() {
  gate.open = true;
  for (const answer of gate.held.splice(0)) answer();
}
/** The slow service's fetches in flight, and the most at once. */
let inFlight = 0;
let mostInFlight = 0;
let stub: Server;
let service: Server;
let servicePort = 0;
let stubBase = '';
let closedBase = '';

beforeAll(async () => {
  // As TokenAnswerProbe's stub serves it.
  stub = createServer((request, response) => {
    const raw = (request.url ?? '').split('?')[0] ?? '';
    asked.push(raw);
    const [, name = '', encoded = ''] = raw.split('/');
    const acc = decodeURIComponent(encoded.replace(/\+/g, ' '));
    let status = 200;
    let body = '';
    if (name === 'flood') {
      // MITAB with no end, written as fast as it is read: what was written is counted.
      const lines = Buffer.from(`${mitab('Q13409').split('\n')[0] ?? ''}\n`.repeat(64));
      const more = () => {
        while (!response.destroyed) {
          flooded += lines.length;
          if (!response.write(lines)) {
            response.once('drain', more);
            return;
          }
        }
      };
      response.on('error', () => undefined);
      more();
      return;
    }
    if (name === 'large') {
      response.end(large());
      return;
    }
    if (name === 'crafted') {
      response.end(crafted());
      return;
    }
    if (name === 'hashthenfail') {
      // An entity Java's writer fails on (an interaction id ending in `#`), and a failing fetch.
      if (acc === 'ZZZ') response.statusCode = 500;
      response.end(
        acc === 'ZZZ'
          ? ''
          : mitab('Q13409')
              .split('\n')
              .map((line) =>
                line === ''
                  ? line
                  : line
                      .split('\t')
                      .map((field, i) => (i === 13 ? 'intact:EBI-1#' : field))
                      .join('\t')
              )
              .join('\n')
      );
      return;
    }
    if (name === 'gated') {
      const answer = () => response.end(MINT.has(acc) ? mitab(acc) : '');
      response.on('error', () => undefined);
      if (gate.open) answer();
      else gate.held.push(answer);
      return;
    }
    if (name === 'mint' || name === 'partial') {
      if (name === 'partial' && acc === 'Q14204') status = 500;
      else if (MINT.has(acc)) body = mitab(acc);
    } else if (name === 'fails') status = 500;
    else if (name === 'missing') status = 404;
    else if (name === 'unparsable') body = 'P04637\tQ14204\n';
    else if (name === 'blank') {
      const text = mitab('Q13409');
      const first = text.indexOf('\n');
      body = `${text.slice(0, first + 1)}\n${text.slice(first + 1)}`;
    } else if (name === 'georgian')
      body = mitab('Q13409')
        .replaceAll(
          'psi-mi:dlrb1_human(display_long)|uniprotkb:DYNLRB1(gene name)|psi-mi:DYNLRB1(display_short)',
          'uniprotkb:ქართ(gene name)'
        )
        .replaceAll(
          'intact:EBI-372128|uniprotkb:Q5TC72|uniprotkb:Q96IV3|uniprotkb:Q9NQM2|uniprotkb:B1AKR5|ensembl:ENSP00000349679.2',
          'intact:EBI-372128'
        );
    else if (name === 'slow') {
      // Slow to answer, so reads overlap: how many are in flight at once is counted.
      inFlight += 1;
      mostInFlight = Math.max(mostInFlight, inFlight);
      setTimeout(() => {
        inFlight -= 1;
        response.end('');
      }, 200);
      return;
    } else if (name === 'refseq') {
      const [line = ''] = mitab('P04637').split('\n');
      const rest = line.split('\t').slice(4).join('\t');
      body = `refseq:NP_000537\trefseq:NP_001119584\t-\t-\t${rest}\n`;
    } else if (name === 'hashid')
      // An interaction id ending in `#`: Java's ArrayIndexOutOfBoundsException writing the answer.
      body = mitab('Q13409')
        .split('\n')
        .map((line) =>
          line === ''
            ? line
            : line
                .split('\t')
                .map((field, i) => (i === 13 ? 'intact:EBI-1#' : field))
                .join('\t')
        )
        .join('\n');
    else if (name === 'emptydb')
      // An interaction id with an empty database (`a##b`): Java's NullPointerException
      // (ResourceURL.getByName("") is null) writing the answer.
      body = mitab('Q13409')
        .split('\n')
        .map((line) =>
          line === ''
            ? line
            : line
                .split('\t')
                .map((field, i) => (i === 13 ? 'intact:EBI-1##x' : field))
                .join('\t')
        )
        .join('\n');
    else if (name === 'score')
      body = mitab('Q13409').replace('intact-miscore:0.35', 'intact-miscore:0.5x');
    else status = 404;
    response.statusCode = status;
    response.end(body);
  });
  await new Promise<void>((resolve) => stub.listen(0, '127.0.0.1', resolve));
  stubBase = `http://127.0.0.1:${String((stub.address() as AddressInfo).port)}`;
  const closed = createServer();
  await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
  closedBase = `http://127.0.0.1:${String((closed.address() as AddressInfo).port)}`;
  await new Promise<void>((resolve) => closed.close(() => resolve()));
  service = app().listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => service.once('listening', resolve));
  servicePort = (service.address() as AddressInfo).port;
});
afterAll(() => {
  stub.closeAllConnections();
  stub.close();
  service.close();
});

const placed = (text: string) =>
  text.replaceAll('{stub}', stubBase).replaceAll('{closed}', closedBase);

/**
 * When a list, a stopped fetch's failure waits in it until the spec lets it
 * go, as a fetch slow to give up mid-connection keeps its read in flight.
 */
let stopsHeld: (() => void)[] | null = null;
/**
 * The requests a case left open, ended after every case, as the workers it
 * held are timed up (endHolds): one that failed partway must not leave a
 * worker held (for the worker's whole time) or a read under way for the
 * cases after it.
 */
const openRequests: ClientRequest[] = [];

/** What the service fetched through user-address-fetch, and with what bounds. */
const fetched: { address: string; options: FetchOptions }[] = [];

/**
 * fetchUserAddress without its address check, failing as it fails: for the
 * stub on loopback. Like it, it stops reading past `maxBytes`, `too large`.
 */
function loopbackFetch(address: string, options: FetchOptions): Promise<Buffer> {
  fetched.push({ address, options });
  return new Promise<Buffer>((resolve, reject) => {
    httpGet(address, { signal: options.signal }, (response) => {
      const status = response.statusCode ?? 0;
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > options.maxBytes) {
          response.destroy();
          reject(new AddressRefusal(431, 'too large', `more than ${options.maxBytes} bytes`));
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        if (status >= 400)
          reject(
            new AddressRefusal(
              422,
              'answered',
              `answered ${status}`,
              undefined,
              answeredException(status, address)
            )
          );
        else resolve(Buffer.concat(chunks));
      });
    }).on('error', (error: Error & { code?: string }) => {
      const fail = () =>
        reject(
          new AddressRefusal(
            422,
            options.signal?.aborted ? 'cancelled' : 'unreachable',
            error.message,
            error,
            error.code === 'ECONNREFUSED' ? CONNECTION_REFUSED : undefined
          )
        );
      if (stopsHeld && options.signal?.aborted) stopsHeld.push(fail);
      else fail();
    });
  });
}

let store = '';
let cacheFolder = '';
beforeEach(() => {
  // A custom PSICQUIC service's worker is kept idle for a minute; here, a tenth of a second.
  workerLimits.serviceIdleMs = 100;
  gate.open = false;
  stopsHeld = null;
  asked.length = 0;
  fetched.length = 0;
  flooded = 0;
  vi.mocked(fetchUserAddress).mockImplementation(loopbackFetch);
  store = mkdtempSync(path.join(tmpdir(), 'custom-endpoints-store-'));
  cpSync(CONVERTED, store, { recursive: true });
  for (const [token, url] of Object.entries(SERVICES))
    writeFileSync(
      path.join(store, `${token}.json`),
      JSON.stringify({
        format: 1,
        kind: 'psicquic',
        summary: { token, name: 'placeholder' },
        url: placed(url),
      })
    );
  process.env['CUSTOM_INTERACTORS'] = store;
  forgetIndex();
});
afterEach(() => {
  // Whatever a case left waiting ends, and nothing is held from now on.
  openGate();
  for (const fail of stopsHeld?.splice(0) ?? []) fail();
  endHolds();
  for (const sent of openRequests.splice(0)) sent.destroy();
  delete process.env['CUSTOM_INTERACTORS'];
  delete process.env['PSICQUIC_CACHE'];
  rmSync(store, { recursive: true, force: true });
  if (cacheFolder) rmSync(cacheFolder, { recursive: true, force: true });
  cacheFolder = '';
  forgetIndex();
});

/** A token read as Java's recordings and probe made it: to Java's own host, so an error's url is Java's too. */
function ask(
  token: string,
  body?: string,
  contentType = 'text/plain;charset=UTF-8',
  client?: string
) {
  return new Promise<{
    status: number;
    type: string;
    body: string;
    retryAfter: string | undefined;
  }>((resolve, reject) => {
    const sent = httpRequest(
      {
        host: '127.0.0.1',
        port: servicePort,
        // A connection of its own: one kept alive from a case before may be closed as it is reused.
        agent: false,
        method: 'POST',
        path: `/ContentService/interactors/token/${token}`,
        headers: {
          host: '127.0.0.1:8080',
          ...(body === undefined ? {} : { 'content-type': contentType }),
          ...(client === undefined ? {} : { 'x-real-ip': client }),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            type: String(response.headers['content-type']),
            body: Buffer.concat(chunks).toString('utf8'),
            retryAfter: response.headers['retry-after'],
          })
        );
      }
    );
    sent.on('error', reject);
    sent.end(body === undefined ? undefined : Buffer.from(body, 'utf8'));
  });
}

/**
 * The tokens of TokenAnswerProbe's services that fail themselves (an answer
 * of 500 or 404, part of the answers failing, MITAB that is not, a blank
 * line, a score that is no number, a connection refused): Java's 500, which
 * node answers as a 502 with Java's message (declared: a third-party
 * service's failure is not the content service's).
 */
const SERVICE_FAILED = new Set([
  'PSI-102',
  'PSI-103',
  'PSI-104',
  'PSI-105',
  'PSI-106',
  'PSI-107',
  'PSI-108',
]);
const JAVA_500 = '{"code":500,"reason":"INTERNAL_SERVER_ERROR",';

/** Java's answer as node gives it: the same, but a failing service's 500 a 502. */
function nodeAnswer(java: JavaAnswer) {
  const body = placed(java.answer);
  if (!SERVICE_FAILED.has(java.token)) return { status: java.status, body };
  expect(body.startsWith(JAVA_500)).toBe(true);
  return {
    status: 502,
    body: body.replace(JAVA_500, '{"code":502,"reason":"BAD_GATEWAY",'),
  };
}

const error = (status: number, reason: string, token: string, message: string) =>
  JSON.stringify({
    code: status,
    reason,
    url: `http://127.0.0.1:8080/ContentService/interactors/token/${token}`,
    messages: [message],
    targets: null,
  });

describe("Java's own answers to a token read, byte for byte (TokenAnswerProbe)", () => {
  it('covers each kind of token, each failure, and the corpus cases T022 names', () => {
    const kinds = new Set(javaAnswers.map((a) => a.exception ?? String(a.status)));
    expect([...kinds].sort()).toEqual(
      [
        '200',
        'java.lang.ArrayIndexOutOfBoundsException',
        'java.lang.IllegalArgumentException',
        'java.lang.NullPointerException',
        'java.lang.NumberFormatException',
        'org.reactome.server.interactors.exception.CustomPsicquicInteractionClusterException',
        'org.reactome.server.service.exception.TokenNotFoundException',
      ].sort()
    );
    // Georgian, which JDK 11 does not upper-case, and an alias of quotes alone, which is then none.
    const georgian = javaAnswers.find((a) => a.body === 'O60331,Q9UBP0');
    expect(georgian?.answer).toContain('"alias":"ა"');
    expect(georgian?.answer).not.toContain('"alias":""');
    // A custom service whose interactions pass the 0.45 filter, and some that do not.
    const mint = javaAnswers.find((a) => a.token === 'PSI-101' && a.body.includes('Q13409'));
    expect(mint?.answer).toContain('"entities"');
    expect(mitab('Q13409')).toContain('intact-miscore:0.35');
  });

  for (const java of javaAnswers)
    it(`${java.what} (${java.token})`, async () => {
      const answer = await ask(java.token, java.body);
      expect({ status: answer.status, body: answer.body }).toEqual(nodeAnswer(java));
      expect(answer.type).toBe('application/json;charset=UTF-8');
      // The custom service asked for each accession in Java's order, encoded as Java encodes it.
      expect(asked).toEqual(java.fetched ?? []);
    });

  it('asks a custom service through user-address-fetch, within its bounds', async () => {
    await ask('PSI-101', 'P04637');
    expect(fetched.map((f) => [f.address, f.options.maxBytes])).toEqual([
      [`${stubBase}/mint/P04637`, 16_777_216],
    ]);
    const [first] = fetched;
    const options: FetchOptions = first?.options ?? { timeoutMs: 0, maxBytes: 0 };
    // PSICQUIC_TIMEOUT_MS, less the wait for a place in the service's lane.
    expect(options.timeoutMs).toBeGreaterThan(29_000);
    expect(options.timeoutMs).toBeLessThanOrEqual(30_000);
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("T002's recorded token reads, of uploads node parses and stores itself", () => {
  const recorded = (name: string) =>
    JSON.parse(readFileSync(new URL(`${name}.json`, RECORDED), 'utf8')) as {
      request: { path: string; body: string };
      status: number;
      body: string;
    };
  for (const kind of ['tuple', 'extended', 'psimitab'])
    it(`answers the ${kind} upload's token as Java did`, async () => {
      const upload = recorded(`upload-content-${kind}`);
      const name = new URLSearchParams(upload.request.path.split('?')[1]).get('name') ?? '';
      const stored = await storeUpload(name, null, upload.request.body, (content) =>
        parseUpload(content, ontologyTerms())
      );
      const { token } = stored.summary;
      expect(token).toBe((JSON.parse(upload.body) as { summary: { token: string } }).summary.token);
      const read = recorded(`token-${token}`);
      const answer = await ask(token, read.request.body, 'text/plain');
      expect({ status: answer.status, body: answer.body }).toEqual({
        status: read.status,
        body: read.body,
      });
    });

  it('answers an unknown token as Java did', async () => {
    const read = recorded('error-unknown-token');
    const token = read.request.path.split('/').at(-1) ?? '';
    const answer = await ask(token, read.request.body, 'text/plain');
    expect({ status: answer.status, body: answer.body }).toEqual({
      status: read.status,
      body: read.body,
    });
  });
});

describe("a custom service's answers in the PSICQUIC cache", () => {
  beforeEach(() => {
    cacheFolder = mkdtempSync(path.join(tmpdir(), 'custom-endpoints-cache-'));
    process.env['PSICQUIC_CACHE'] = cacheFolder;
    // A second token for the first service's address.
    writeFileSync(
      path.join(store, 'PSI-201.json'),
      JSON.stringify({
        format: 1,
        kind: 'psicquic',
        summary: { token: 'PSI-201', name: 'another' },
        url: `${stubBase}/mint/`,
      })
    );
  });

  it('keeps a complete answer for the address, whichever token names it', async () => {
    const first = await ask('PSI-101', 'P04637,Q14204,Q13409');
    expect(asked).toHaveLength(3);
    expect(await ask('PSI-101', 'P04637,Q14204,Q13409')).toEqual(first);
    const other = await ask('PSI-201', 'P04637,Q14204,Q13409');
    expect(asked).toHaveLength(3);
    expect(other.body).toBe(first.body.replace('"resource":"PSI-101"', '"resource":"PSI-201"'));
    // Other accessions are another answer.
    await ask('PSI-101', 'P04637');
    expect(asked).toHaveLength(4);
  });

  it('keeps no failure', async () => {
    const failed = await ask('PSI-107', 'P04637,Q14204,Q13409');
    expect(failed.status).toBe(502);
    const count = asked.length;
    expect(await ask('PSI-107', 'P04637,Q14204,Q13409')).toEqual(failed);
    expect(asked).toHaveLength(count * 2);
  });
});

describe("the bounds on a custom service's fetches", () => {
  const slow = (token: string) =>
    writeFileSync(
      path.join(store, `${token}.json`),
      JSON.stringify({
        format: 1,
        kind: 'psicquic',
        summary: { token, name: 'slow' },
        url: `${stubBase}/slow/`,
      })
    );
  beforeEach(() => {
    inFlight = 0;
    mostInFlight = 0;
    // Every read here is from one client: more at once than it may have, as many clients' would be.
    process.env['CUSTOM_PSICQUIC_READS_AT_ONCE_PER_CLIENT'] = '100';
    for (const token of ['PSI-401', 'PSI-402', 'PSI-403']) slow(token);
    writeFileSync(
      path.join(store, 'PSI-404.json'),
      JSON.stringify({
        format: 1,
        kind: 'psicquic',
        summary: { token: 'PSI-404', name: 'gated MINT' },
        url: `${stubBase}/gated/`,
      })
    );
  });

  /** A read whose visitor goes when what this gives is called. */
  function visitor(token: string, body: string) {
    const sent = httpRequest({
      host: '127.0.0.1',
      port: servicePort,
      agent: false,
      method: 'POST',
      path: `/ContentService/interactors/token/${token}`,
      headers: { 'content-type': 'text/plain' },
    });
    sent.on('error', () => undefined);
    openRequests.push(sent);
    sent.end(body);
    return () => sent.destroy();
  }
  /** Until every custom PSICQUIC read has ended, its visitors gone or answered. */
  const ended = () => until(() => customReadsNow().underWay === 0, 'every read to end');

  it("gives a visitor still waiting Java's answer when another sharing the read has gone", async () => {
    const three = 'P04637,Q14204,Q13409';
    const java = javaAnswers.find((a) => a.token === 'PSI-101' && a.body === three);
    const leave = visitor('PSI-404', three);
    await until(() => asked.length === 1, 'the read to be fetching');
    const waiting = ask('PSI-404', three);
    await until(() => customReadsNow().waiting === 2, 'a second visitor sharing it');
    leave();
    await until(() => customReadsNow().waiting === 1, 'the first visitor gone');
    openGate();
    const staying = await waiting;
    expect({ status: staying.status, body: staying.body }).toEqual({
      status: 200,
      body: java?.answer.replace('"resource":"PSI-101"', '"resource":"PSI-404"'),
    });
    // One read made for both, not one each.
    expect(asked).toHaveLength(3);
  });

  it('asks again for a visitor who arrived as the last one sharing a read left', async () => {
    const three = 'P04637,Q14204,Q13409';
    const java = javaAnswers.find((a) => a.token === 'PSI-101' && a.body === three);
    const stopping: (() => void)[] = [];
    stopsHeld = stopping;
    const leave = visitor('PSI-404', three);
    await until(() => asked.length === 1, 'the read to be fetching');
    leave();
    // The read stopped, its visitor counted out, and its fetch still in flight.
    await until(
      () => stopping.length === 1 && customReadsNow().waiting === 0,
      'the read stopped, its fetch not yet failed'
    );
    const arriving = ask('PSI-404', three);
    await until(() => customReadsNow().waiting === 1, 'a visitor arriving for it');
    stopsHeld = null;
    openGate();
    for (const fail of stopping.splice(0)) fail();
    const arrived = await arriving;
    expect({ status: arrived.status, body: arrived.body }).toEqual({
      status: 200,
      body: java?.answer.replace('"resource":"PSI-101"', '"resource":"PSI-404"'),
    });
  });

  it('stops a shared read once every visitor waiting for it has gone, and forgets it', async () => {
    const leaves = [
      visitor('PSI-404', 'A1,A2,A3,A4,A5,A6,A7,A8'),
      visitor('PSI-404', 'A1,A2,A3,A4,A5,A6,A7,A8'),
    ];
    await until(
      () => customReadsNow().waiting === 2 && asked.length === 1,
      'both visitors sharing a read that is fetching'
    );
    for (const leave of leaves) leave();
    // The gate stays shut: a read not stopped would wait at its fetch, and never end.
    await ended();
    expect(asked).toHaveLength(1);
    expect(sharedReads()).toBe(0);
  });

  it('shares nothing with visitors gone before they could count in, and keeps no read for them', async () => {
    const body = 'A1,A2,A3,A4,A5,A6,A7,A8';
    // Gone while their token was being read, or before (when, the machine's load decides):
    // none can be counted out again. The gate stays shut, so a read kept for one never ends.
    for (let i = 0; i < 20; i += 1) setTimeout(visitor('PSI-404', body), i % 4);
    await until(
      () => customReadsNow().underWay === 0 && sharedReads() === 0,
      'every read stopped and forgotten'
    );
    const before = asked.length;
    // A later visitor's read is theirs alone, shared with none kept, and stops when they go.
    const leave = visitor('PSI-404', body);
    await until(
      () => asked.length === before + 1 && customReadsNow().waiting === 1,
      'a read of its own, fetching'
    );
    leave();
    await ended();
    expect(asked).toHaveLength(before + 1);
    expect(sharedReads()).toBe(0);
  });

  it('stops at once for a visitor gone before the handler listened', async () => {
    const [endpoint] = interactorsCustomEndpoints;
    const answer = await endpoint?.handler({
      originalUrl: '/ContentService/interactors/token/PSI-401',
      get: ((name: string) => (name === 'content-type' ? 'text/plain' : undefined)) as never,
      body: Buffer.from('A1'),
      // Closed already: its 'close' has been, and will not come again.
      res: { closed: true, writableFinished: false, on: () => undefined } as never,
    });
    expect(answer?.status).toBe(500);
    expect(JSON.stringify(answer)).toContain('Error querying your PSICQUIC Resource: cancelled');
    expect(asked).toEqual([]);
  });
  afterEach(() => {
    delete process.env['PSICQUIC_PER_SERVER'];
    delete process.env['PSICQUIC_QUEUE'];
    delete process.env['CUSTOM_PSICQUIC_REQUEST_MS'];
    delete process.env['CUSTOM_PSICQUIC_READS_AT_ONCE_PER_CLIENT'];
  });

  it("takes its places in the service's lane, PSICQUIC_PER_SERVER at once for every read", async () => {
    process.env['PSICQUIC_PER_SERVER'] = '1';
    const answers = await Promise.all([
      ask('PSI-401', 'A1,A2'),
      ask('PSI-402', 'B1,B2'),
      ask('PSI-403', 'C1,C2'),
    ]);
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
    expect(asked).toHaveLength(6);
    expect(mostInFlight).toBe(1);
  });

  it('fails a fetch at once when its lane\'s queue is full: "too busy"', async () => {
    process.env['PSICQUIC_PER_SERVER'] = '1';
    process.env['PSICQUIC_QUEUE'] = '1';
    const first = ask('PSI-404', 'A1');
    await until(() => asked.length === 1, 'the first read in the one place');
    const second = ask('PSI-404', 'B1');
    // Counted in, it has asked for a place, and is queued for it.
    await until(() => customReadsNow().waiting === 2, 'the second read queued');
    // The third finds the one place taken and the one queued:
    // node's own limit, not the service's failure: the 503.
    const third = await ask('PSI-404', 'C1');
    expect({ status: third.status, body: third.body }).toEqual({
      status: 503,
      body: error(
        503,
        'SERVICE_UNAVAILABLE',
        'PSI-404',
        'Error querying your PSICQUIC Resource: too busy'
      ),
    });
    openGate();
    expect([(await first).status, (await second).status]).toEqual([200, 200]);
    expect(asked).toEqual(['/gated/A1', '/gated/B1']);
  });

  it('stops fetching at CUSTOM_PSICQUIC_REQUEST_MS: "timed out", a 504', async () => {
    process.env['CUSTOM_PSICQUIC_REQUEST_MS'] = '500';
    const answer = await ask('PSI-401', 'A1,A2,A3,A4,A5,A6,A7,A8');
    expect(answer.status).toBe(504);
    expect(answer.body).toBe(
      error(504, 'GATEWAY_TIMEOUT', 'PSI-401', 'Error querying your PSICQUIC Resource: timed out')
    );
    // 200 ms each, one after another: the third is cut short, and no more are asked.
    expect(asked.length).toBeLessThanOrEqual(3);
  });

  it('stops fetching when the visitor has gone', async () => {
    const leave = visitor('PSI-404', 'A1,A2,A3,A4,A5,A6,A7,A8');
    await until(() => asked.length === 1, 'the read to be fetching');
    leave();
    // The gate stays shut: a read not stopped would wait at its fetch, and never end.
    await ended();
    // One asked before it went, and none after.
    expect(asked).toHaveLength(1);
  });
});

describe('the refusals', () => {
  it("fetches a custom service only through user-address-fetch's checks: loopback is refused", async () => {
    vi.mocked(fetchUserAddress).mockImplementation(realFetch);
    const answer = await ask('PSI-101', 'P04637');
    expect(answer.status).toBe(502);
    expect(answer.body).toBe(
      error(
        502,
        'BAD_GATEWAY',
        'PSI-101',
        'Error querying your PSICQUIC Resource: not a public address'
      )
    );
    expect(asked).toEqual([]);
  });

  it('tells a name resolving inside as one that does not resolve, with no address or detail', async () => {
    vi.mocked(fetchUserAddress).mockImplementation(realFetch);
    const port = stubBase.split(':').at(-1) ?? '';
    writeFileSync(
      path.join(store, 'PSI-301.json'),
      JSON.stringify({
        format: 1,
        kind: 'psicquic',
        summary: { token: 'PSI-301', name: 'inside' },
        url: `http://localhost:${port}/mint/`,
      })
    );
    writeFileSync(
      path.join(store, 'PSI-302.json'),
      JSON.stringify({
        format: 1,
        kind: 'psicquic',
        summary: { token: 'PSI-302', name: 'nowhere' },
        url: `http://nowhere.invalid:${port}/mint/`,
      })
    );
    const inside = await ask('PSI-301', 'P04637');
    const nowhere = await ask('PSI-302', 'P04637');
    const message = (body: string) => (JSON.parse(body) as { messages: string[] }).messages;
    expect([inside.status, nowhere.status]).toEqual([502, 502]);
    expect([message(inside.body), message(nowhere.body)]).toEqual([
      ['Error querying your PSICQUIC Resource: java.net.UnknownHostException: localhost'],
      ['Error querying your PSICQUIC Resource: java.net.UnknownHostException: nowhere.invalid'],
    ]);
    // The envelope's own url is the request's; the message names no address of the fetch.
    expect(JSON.stringify(message(inside.body))).not.toMatch(/127\.|::1|\d/);
    expect(asked).toEqual([]);
  });

  it("answers a custom service's own failure as a bad gateway, its timing out as a gateway timeout", async () => {
    // 'cancelled' is the visitor's going, a 500 ("stops at once for a visitor gone"):
    // one still there is asked again, so it is not here.
    const kinds = (Object.keys(REFUSAL_REASONS) as RefusalKind[]).filter(
      (kind) => kind !== 'cancelled'
    );
    const statuses: Record<string, number> = {};
    for (const kind of kinds) {
      vi.mocked(fetchUserAddress).mockRejectedValueOnce(
        new AddressRefusal(kind === 'too large' ? 431 : 422, kind, `detail of ${kind}`)
      );
      const answer = await ask('PSI-101', 'P04637');
      statuses[kind] = answer.status;
      const { code, reason, messages } = JSON.parse(answer.body) as {
        code: number;
        reason: string;
        messages: string[];
      };
      expect([code, messages], kind).toEqual([
        answer.status,
        [`Error querying your PSICQUIC Resource: ${REFUSAL_REASONS[kind]}`],
      ]);
      expect(reason, kind).toBe(
        { 500: 'INTERNAL_SERVER_ERROR', 502: 'BAD_GATEWAY', 504: 'GATEWAY_TIMEOUT' }[answer.status]
      );
    }
    expect(statuses).toEqual({
      'not public': 502,
      unresolved: 502,
      unreachable: 502,
      certificate: 502,
      answered: 502,
      unreadable: 502,
      scheme: 502,
      redirects: 502,
      'too large': 502,
      'timed out': 504,
    });
  });

  it("answers a wait for a place in the service's lane that times out as a gateway timeout", async () => {
    process.env['PSICQUIC_PER_SERVER'] = '1';
    process.env['PSICQUIC_TIMEOUT_MS'] = '100';
    try {
      // The first holds the one place until the gate opens (the replaced fetch keeps no
      // deadline): the second waits for it past 100 ms.
      registered('PSI-411', `${stubBase}/gated/`);
      registered('PSI-412', `${stubBase}/gated/`);
      const first = ask('PSI-411', 'A1');
      await until(() => asked.length === 1, 'the first read in the one place');
      const late = await ask('PSI-412', 'B1');
      expect({ status: late.status, body: late.body }).toEqual({
        status: 504,
        body: error(
          504,
          'GATEWAY_TIMEOUT',
          'PSI-412',
          'Error querying your PSICQUIC Resource: timed out'
        ),
      });
      openGate();
      expect((await first).status).toBe(200);
      expect(asked).toEqual(['/gated/A1']);
    } finally {
      delete process.env['PSICQUIC_PER_SERVER'];
      delete process.env['PSICQUIC_TIMEOUT_MS'];
    }
  });

  const registered = (token: string, url: string) =>
    writeFileSync(
      path.join(store, `${token}.json`),
      JSON.stringify({ format: 1, kind: 'psicquic', summary: { token, name: 'placeholder' }, url })
    );

  it("answers data from the service that Java's answer writer fails on as a bad gateway", async () => {
    registered('PSI-601', `${stubBase}/hashid/`);
    registered('PSI-602', `${stubBase}/emptydb/`);
    expect((await ask('PSI-601', 'Q13409')).body).toBe(
      error(502, 'BAD_GATEWAY', 'PSI-601', 'Index 1 out of bounds for length 1')
    );
    expect((await ask('PSI-602', 'Q13409')).body).toBe(
      error(
        502,
        'BAD_GATEWAY',
        'PSI-602',
        'Something unexpected happened and the error has been reported.'
      )
    );
  });

  it("keeps node's own faults in the real fetch a 500, and a name that does not exist a 502", async () => {
    const failed = (code: string) => Object.assign(new Error(`query ${code}`), { code });
    const resolvers: Record<string, NonNullable<FetchOptions['resolve']>> = {
      // A fault of node's own, thrown as the fetch begins.
      fault: () => {
        throw new TypeError('a fault of our own');
      },
      emfile: () => {
        throw Object.assign(new Error('open files'), { code: 'EMFILE' });
      },
      // The service's own name server failing.
      ours: () =>
        Promise.reject(new AggregateError([failed('ECONNREFUSED'), failed('ECONNREFUSED')])),
      // The name the visitor gave does not exist.
      nxdomain: () =>
        Promise.reject(new AggregateError([failed('ENOTFOUND'), failed('ENOTFOUND')])),
    };
    registered('PSI-603', 'http://somewhere.test/');
    const answers: Record<string, [number, string]> = {};
    for (const [name, resolve] of Object.entries(resolvers)) {
      vi.mocked(fetchUserAddress).mockImplementationOnce((address, options) =>
        realFetch(address, { ...options, resolve })
      );
      const answer = await ask('PSI-603', 'P04637');
      answers[name] = [answer.status, answer.body];
    }
    expect(answers).toEqual({
      fault: [500, 'content service error'],
      emfile: [500, 'content service error'],
      ours: [500, 'content service error'],
      nxdomain: [
        502,
        error(
          502,
          'BAD_GATEWAY',
          'PSI-603',
          'Error querying your PSICQUIC Resource: java.net.UnknownHostException: somewhere.test'
        ),
      ],
    });
  });

  /** A token read straight through the handler, whose visitor goes when `leave` is called. */
  function leavingRead(token: string, body: string) {
    let close: () => void = () => undefined;
    const [endpoint] = interactorsCustomEndpoints;
    const answer = endpoint?.handler({
      originalUrl: `/ContentService/interactors/token/${token}`,
      get: ((name: string) => (name === 'content-type' ? 'text/plain' : undefined)) as never,
      body: Buffer.from(body),
      res: {
        closed: false,
        writableFinished: false,
        on: (event: string, listener: () => void) => {
          if (event === 'close') close = listener;
        },
      } as never,
    });
    return { answer, leave: () => close() };
  }

  it("keeps a read stopped between its fetches by the visitor's going a 500", async () => {
    let leave: () => void = () => undefined;
    // The first accession answered as the visitor goes: the second is never asked.
    vi.mocked(fetchUserAddress).mockImplementationOnce(() => {
      leave();
      return Promise.resolve(Buffer.from(''));
    });
    const before = vi.mocked(fetchUserAddress).mock.calls.length;
    const read = leavingRead('PSI-101', 'P04637,Q14204');
    leave = read.leave;
    const answer = await read.answer;
    expect(answer?.status).toBe(500);
    expect(JSON.stringify(answer)).toContain('Error querying your PSICQUIC Resource: cancelled');
    expect(vi.mocked(fetchUserAddress).mock.calls.length - before).toBe(1);
  });

  it("keeps a wait for a place in the lane ended by the visitor's going a 500", async () => {
    process.env['PSICQUIC_PER_SERVER'] = '1';
    try {
      registered('PSI-604', `${stubBase}/gated/`);
      registered('PSI-605', `${stubBase}/gated/`);
      // One read holds the lane's one place until the gate opens; the other waits, and its
      // visitor goes.
      const holding = ask('PSI-604', 'A1');
      await until(() => asked.length === 1, 'the first read in the one place');
      const read = leavingRead('PSI-605', 'B1');
      await until(() => customReadsNow().waiting === 2, 'the other read queued');
      read.leave();
      const answer = await read.answer;
      expect(answer?.status).toBe(500);
      expect(JSON.stringify(answer)).toContain('Error querying your PSICQUIC Resource: cancelled');
      openGate();
      expect((await holding).status).toBe(200);
      expect(asked).toEqual(['/gated/A1']);
    } finally {
      delete process.env['PSICQUIC_PER_SERVER'];
    }
  });

  it("keeps a fetch stopped by the visitor's going a 500, not the service's failure", async () => {
    let close: () => void = () => undefined;
    vi.mocked(fetchUserAddress).mockImplementationOnce(() => {
      // The visitor goes mid-fetch, and the fetch is stopped for them.
      close();
      return Promise.reject(new AddressRefusal(422, 'cancelled', 'stopped'));
    });
    const [endpoint] = interactorsCustomEndpoints;
    const answer = await endpoint?.handler({
      originalUrl: '/ContentService/interactors/token/PSI-101',
      get: ((name: string) => (name === 'content-type' ? 'text/plain' : undefined)) as never,
      body: Buffer.from('P04637'),
      res: {
        closed: false,
        writableFinished: false,
        on: (event: string, listener: () => void) => {
          if (event === 'close') close = listener;
        },
      } as never,
    });
    expect(answer?.status).toBe(500);
    expect(JSON.stringify(answer)).toContain('Error querying your PSICQUIC Resource: cancelled');
  });

  it("keeps node's own failures a 500: a fault in the fetch, a token file it cannot read", async () => {
    vi.mocked(fetchUserAddress).mockRejectedValueOnce(new TypeError('a fault of our own'));
    const fault = await ask('PSI-101', 'P04637');
    // The service's own 500, its message only in the log.
    expect([fault.status, fault.body]).toEqual([500, 'content service error']);
    writeFileSync(path.join(store, 'PSI-501.json'), '{"format":1,"kind":"psicquic"');
    const unreadable = await ask('PSI-501', 'P04637');
    expect([unreadable.status, unreadable.body]).toEqual([500, 'content service error']);
    expect(asked).toEqual([]);
  });

  it('answers 503 when the deployment has no store', async () => {
    delete process.env['CUSTOM_INTERACTORS'];
    expect((await ask('PSI-101', 'P04637')).body).toBe(
      error(
        503,
        'SERVICE_UNAVAILABLE',
        'PSI-101',
        'Custom interactors are not available on this service'
      )
    );
  });

  it('refuses what Spring refuses before the controller: a body that is not text, or none', async () => {
    const json = await ask('PSI-101', '[]', 'application/json');
    expect(json.status).toBe(415);
    const none = await ask('PSI-101', '');
    expect(none.status).toBe(422);
    expect(none.body).toContain(
      'TokenController.getInteractors(java.lang.String,java.lang.String)'
    );
    expect(asked).toEqual([]);
  });

  it('reads a token only of either form', async () => {
    writeFileSync(path.join(store, 'x.json'), '{}');
    for (const token of ['x', 'PSI-1x'])
      expect((await ask(token, 'P04637')).status, token).toBe(404);
  });
});

describe("the bounds on a custom service's answers (the review of 17 Dec 2026)", () => {
  const registered = (token: string, url: string) =>
    writeFileSync(
      path.join(store, `${token}.json`),
      JSON.stringify({ format: 1, kind: 'psicquic', summary: { token, name: 'placeholder' }, url })
    );
  const limits = { ...workerLimits, serviceIdleMs: 100 };
  const largest = answersHeld.largest;
  // The file's reads before these pass TOKEN_READ_RATE_PER_MINUTE: counted afresh.
  beforeEach(() => {
    forgetUploadRate();
    Object.assign(workerLimits, limits);
  });
  afterEach(() => {
    Object.assign(workerLimits, limits);
    answersHeld.largest = largest;
    for (const name of [
      'CUSTOM_PSICQUIC_MAX_BYTES',
      'CUSTOM_PSICQUIC_READ_MAX_BYTES',
      'CUSTOM_PSICQUIC_READS_AT_ONCE_PER_CLIENT',
      'CUSTOM_PSICQUIC_REQUEST_MS',
    ])
      delete process.env[name];
  });
  const fails = (token: string, status: number, reason: string, message: string) =>
    error(status, reason, token, `Error querying your PSICQUIC Resource: ${message}`);
  /** Until no worker is alive but those alive at `before`, or `ms` have passed: how many are. */
  async function workersBack(before: number, ms: number) {
    const until = Date.now() + ms;
    while (workersNow().alive > before && Date.now() < until)
      await new Promise((resolve) => setTimeout(resolve, 10));
    return workersNow().alive;
  }

  it('refuses an answer past CUSTOM_PSICQUIC_MAX_BYTES as too large', async () => {
    process.env['CUSTOM_PSICQUIC_MAX_BYTES'] = '1000000';
    registered('PSI-701', `${stubBase}/flood/`);
    const answer = await ask('PSI-701', 'P04637');
    expect(answer.body).toBe(fails('PSI-701', 502, 'BAD_GATEWAY', 'too large'));
    // The cap is given to the fetch. That the real fetch reads no further than
    // its cap is user-address-fetch.spec's ("stops reading an endless body");
    // here the stand-in fetch (loopbackFetch) stops as it does.
    expect(fetched.map((f) => f.options.maxBytes)).toEqual([1_000_000]);
    expect(flooded).toBeLessThan(16 * 1024 ** 2);
  });

  it("reads every answer on the read's worker: the service's thread goes on meanwhile", async () => {
    registered('PSI-702', `${stubBase}/large/`);
    registered('PSI-703', `${stubBase}/crafted/`);
    for (const [token, answer] of [
      ['PSI-702', large()],
      ['PSI-703', crafted()],
    ] as const) {
      // 6 MB took 1.5 s on this thread; the crafted line of 6,000 publications, 0.47 s:
      // none of it is read, clustered, scored or written here.
      const offThread = [
        vi.mocked(readMitab),
        vi.mocked(clusterInteractions),
        vi.mocked(detailsOf),
        vi.mocked(entityJson),
      ];
      for (const counted of offThread) counted.mockClear();
      const read = await ask(token, 'P04637');
      for (const counted of offThread) expect(counted, token).not.toHaveBeenCalled();
      // As the service's thread wrote it before (detailsJson), byte for byte.
      const details = detailsOf(
        'P04637',
        'GENERIC',
        clusterInteractions(readMitab(answer.toString('utf8')), clientFor('GENERIC').databases),
        ontologyTerms()
      );
      expect({ status: read.status, body: read.body }).toEqual({
        status: 200,
        body: detailsJson(token, [['P04637', details]], CUSTOM),
      });
    }
  });

  it('counts the ids across the entities, and writes no entity for an accession with none', async () => {
    const three = 'P04637,Q14204,Q13409';
    const java = javaAnswers.find((a) => a.token === 'PSI-101' && a.body === three);
    registered('PSI-704', `${stubBase}/mint/`);
    const answer = await ask('PSI-704', `${three},P99999`);
    expect(answer.body).toBe(java?.answer.replace('"resource":"PSI-101"', '"resource":"PSI-704"'));
  });

  it("gives Java's writer's failure only once every accession is read, as Java's order has it", async () => {
    registered('PSI-705', `${stubBase}/hashthenfail/`);
    // Q13409 first (Java's HashSet order): its entity cannot be written, then ZZZ's fetch fails.
    const answer = await ask('PSI-705', 'Q13409,ZZZ');
    expect(answer.status).toBe(502);
    expect(answer.body).toContain('Server returned HTTP response code: 500');
  });

  it('refuses a read past CUSTOM_PSICQUIC_READ_MAX_BYTES of entities as too large', async () => {
    process.env['CUSTOM_PSICQUIC_READ_MAX_BYTES'] = '20000';
    registered('PSI-706', `${stubBase}/mint/`);
    // P04637's entity is 32 KB.
    expect((await ask('PSI-706', 'P04637')).body).toBe(
      fails('PSI-706', 502, 'BAD_GATEWAY', 'too large')
    );
    expect((await ask('PSI-706', 'Q13409')).status).toBe(200);
  });

  /** Until every service worker has stopped: those of the tests before, idle for serviceIdleMs. */
  const drained = () => workersBack(0, 10_000);
  /** The service workers held from now on as each is asked for an answer, as they are held. */
  const holdServices = () => holdWorkers('started').all;

  it('keeps a worker idle for the next answer, then stops it, however the read ended', async () => {
    expect(await drained()).toBe(0);
    expect((await ask('PSI-101', 'P04637')).status).toBe(200);
    expect((await ask('PSI-104', 'P04637')).status).toBe(502);
    expect(workersNow().servicesRunning).toBe(0);
    expect(answersHeldNow()).toBe(0);
    // Idle for serviceIdleMs (100 ms), then stopped.
    expect(await workersBack(0, 10_000)).toBe(0);
  });

  it('stops the worker at once when the visitor goes while it reads', async () => {
    registered('PSI-707', `${stubBase}/mint/`);
    expect(await drained()).toBe(0);
    const held = holdServices();
    // Kept idle a minute, as deployed, and held from answering: only its stopping ends it.
    workerLimits.serviceIdleMs = 60_000;
    const sent = httpRequest({
      host: '127.0.0.1',
      port: servicePort,
      agent: false,
      method: 'POST',
      path: '/ContentService/interactors/token/PSI-707',
      headers: { 'content-type': 'text/plain' },
    });
    sent.on('error', () => undefined);
    openRequests.push(sent);
    sent.end('P04637');
    // Gone once the answer is fetched and the worker has it.
    await until(() => held.length === 1, 'the worker to have the answer');
    expect(workersNow().servicesRunning).toBe(1);
    sent.destroy();
    expect(await workersBack(0, 10_000)).toBe(0);
  });

  // Its own time: at worst four waits for the workers to drain (10 s each) and
  // three reads to their deadlines (21 s), past the cases' 60 s under load.
  it("stops a worker already reading at the read's CUSTOM_PSICQUIC_REQUEST_MS: timed out", async () => {
    registered('PSI-708', `${stubBase}/mint/`);
    // The worker is held with the answer, never answering: the read's deadline alone ends it,
    // so the 504 must come at the deadline, not before it and not long after. A deadline the
    // machine's load let pass before the worker had the answer, or an answer the load made
    // late, is tried again, longer; a deadline that is itself late is late at every length.
    let onTime = false;
    for (const ms of [1_000, 4_000, 16_000]) {
      expect(await drained()).toBe(0);
      const held = holdServices();
      process.env['CUSTOM_PSICQUIC_REQUEST_MS'] = String(ms);
      const started = Date.now();
      expect((await ask('PSI-708', 'P04637')).body).toBe(
        fails('PSI-708', 504, 'GATEWAY_TIMEOUT', 'timed out')
      );
      const took = Date.now() - started;
      expect(took).toBeGreaterThanOrEqual(ms);
      onTime = held.length === 1 && took < ms * 1.25 + 250;
      if (onTime) break;
    }
    expect(onTime).toBe(true);
    expect(await drained()).toBe(0);
  }, 120_000);

  it("answers a read past the worker's time, or its heap, as too large", async () => {
    expect(await drained()).toBe(0);
    // Held with the answer, the worker cannot answer before its time is up.
    holdServices();
    workerLimits.ms = 1;
    expect((await ask('PSI-101', 'P04637')).body).toBe(
      fails('PSI-101', 502, 'BAD_GATEWAY', 'too large')
    );
    workerHolds.at = [];
    Object.assign(workerLimits, limits);
    expect(await drained()).toBe(0);
    workerLimits.serviceHeapMb = 4;
    expect((await ask('PSI-101', 'P04637')).body).toBe(
      fails('PSI-101', 502, 'BAD_GATEWAY', 'too large')
    );
  });

  it('answers a read with no place for a worker, nor for an answer, as too busy', async () => {
    workerLimits.services = 0;
    workerLimits.waiting = 0;
    expect((await ask('PSI-101', 'P04637')).body).toBe(
      fails('PSI-101', 503, 'SERVICE_UNAVAILABLE', 'too busy')
    );
    Object.assign(workerLimits, limits);
    answersHeld.largest = 0;
    asked.length = 0;
    expect((await ask('PSI-101', 'P04637')).body).toBe(
      fails('PSI-101', 503, 'SERVICE_UNAVAILABLE', 'too busy')
    );
    // Refused before it fetched anything.
    expect(asked).toEqual([]);
  });

  it("ends a read's wait for a worker at CUSTOM_PSICQUIC_REQUEST_MS: timed out", async () => {
    workerLimits.services = 0;
    process.env['CUSTOM_PSICQUIC_REQUEST_MS'] = '500';
    expect((await ask('PSI-101', 'P04637')).body).toBe(
      fails('PSI-101', 504, 'GATEWAY_TIMEOUT', 'timed out')
    );
    expect(workersNow().servicesWaiting).toBe(0);
  });

  it('holds a place for an answer while a worker reads it, never for a read’s fetches', async () => {
    workerLimits.services = 1;
    // Were a read's fetches to hold the one place, the third would wait for it until here.
    process.env['CUSTOM_PSICQUIC_REQUEST_MS'] = '30000';
    for (const token of ['PSI-709', 'PSI-710']) registered(token, `${stubBase}/gated/`);
    // Two reads fetching, their answers held until the gate opens.
    const slowReads = [
      ask('PSI-709', 'A1', undefined, '192.0.2.1'),
      ask('PSI-710', 'B1', undefined, '192.0.2.2'),
    ];
    await until(() => asked.length === 2, 'both reads to be fetching');
    const third = await ask('PSI-101', 'P04637', undefined, '192.0.2.3');
    expect(third.status).toBe(200);
    openGate();
    expect((await Promise.all(slowReads)).map((a) => a.status)).toEqual([200, 200]);
  });

  it('gives up its wait for a worker when its read is closed: no waiter is left behind', async () => {
    workerLimits.services = 1;
    const ends = Date.now() + 60_000;
    // One read holds the one place while its worker is held with its answer.
    const workers = holdServices();
    const holding = new ServiceReader(new AbortController().signal, ends);
    const held = holding.entity('P04637', Buffer.from(mitab('P04637')));
    await until(() => workers.length === 1, 'the one place taken');
    workerHolds.at = [];
    const closed = Array.from({ length: 20 }, () => {
      const reader = new ServiceReader(new AbortController().signal, ends);
      const waiting = reader.entity('Q13409', Buffer.from(mitab('Q13409')));
      return { reader, waiting };
    });
    await until(() => workersNow().servicesWaiting === 20, 'every read waiting for the place');
    for (const { reader } of closed) reader.close();
    const ended = await Promise.allSettled(closed.map((c) => c.waiting));
    expect(ended.every((e) => e.status === 'rejected')).toBe(true);
    expect(workersNow().servicesWaiting).toBe(0);
    workers[0]?.release();
    expect((await held).json).toContain('"acc":"P04637"');
    holding.close();
  });

  it('counts a read’s entities in UTF-8 against CUSTOM_PSICQUIC_READ_MAX_BYTES', async () => {
    // Q13409's entity from this service has a Georgian alias: three bytes a letter in UTF-8.
    const whole = await ask('PSI-109', 'Q13409');
    const entity = whole.body.slice('{"resource":"PSI-109","entities":['.length, -']}'.length);
    expect(Buffer.byteLength(entity)).toBeGreaterThan(entity.length);
    process.env['CUSTOM_PSICQUIC_READ_MAX_BYTES'] = String(entity.length);
    expect((await ask('PSI-109', 'Q13409')).body).toBe(
      fails('PSI-109', 502, 'BAD_GATEWAY', 'too large')
    );
    process.env['CUSTOM_PSICQUIC_READ_MAX_BYTES'] = String(Buffer.byteLength(entity));
    expect((await ask('PSI-109', 'Q13409')).status).toBe(200);
  });

  it('lets one client have CUSTOM_PSICQUIC_READS_AT_ONCE_PER_CLIENT reads under way, then the 429', async () => {
    process.env['CUSTOM_PSICQUIC_READS_AT_ONCE_PER_CLIENT'] = '1';
    registered('PSI-708', `${stubBase}/gated/`);
    // A read from one client (an IPv6 /64) under way, its answer held until the gate opens.
    const first = ask('PSI-708', 'P04637', undefined, '2001:db8:1:2::1');
    await until(() => asked.length === 1, "the client's read to be fetching");
    // Another from the same /64: the 429; and one from another client, under way.
    const refused = await ask('PSI-708', 'Q14204', undefined, '2001:db8:1:2::2');
    const other = ask('PSI-708', 'Q13409', undefined, '192.0.2.1');
    await until(() => asked.length === 2, "the other client's read to be fetching");
    expect({ status: refused.status, body: refused.body, retryAfter: refused.retryAfter }).toEqual({
      status: 429,
      body: error(
        429,
        'TOO_MANY_REQUESTS',
        'PSI-708',
        'More than 1 custom PSICQUIC reads at once from one client; try again when one has ended'
      ),
      retryAfter: '5',
    });
    openGate();
    expect([(await first).status, (await other).status]).toEqual([200, 200]);
    // Once its read has ended, the client may read again.
    expect((await ask('PSI-708', 'Q14204', undefined, '2001:db8:1:2::2')).status).toBe(200);
  });
});
