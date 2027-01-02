/**
 * The addresses of spec 040 T040's fixture (fixtures/url-jdk11.json): what
 * operations 9, 10, 15, 16 and 19 fetch, each served on 127.0.0.1 by the
 * servers here as a third party might answer it (redirects, errors, a
 * server that never answers, one past the size limit, compressed or
 * non-UTF-8 bodies, a certificate nobody signed).
 *
 * - `node url-cases.ts serve <dir>` starts the servers, writes
 *   `<dir>/cases.tsv` (each case's operation, name and address) for
 *   UrlProbe.java to fetch on JDK 11, and serves until stopped;
 * - `node url-cases.ts fixture <fixture> <probe output>` writes the fixture:
 *   what the probe said Java made of each case.
 *
 * analysis-node's url-endpoints.spec.ts starts the same servers and asks
 * each case of the Node service.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { createServer as createTcp, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

/** The upload limit, Java's CommonsMultipartResolver's 50 MB. */
const LIMIT = 52_428_800;
/** An identifier list the fixture's data file knows. */
const IDENTIFIERS = 'P00001\nP00002\n';
/**
 * An import's text: import-jdk11.json's `ora` case, which the service
 * imports (the probe keeps the text Java read; what Java makes of it is that
 * fixture's).
 */
const IMPORT =
  (
    JSON.parse(readFileSync(new URL('../fixtures/import-jdk11.json', import.meta.url), 'utf8')) as {
      cases: { case: string; text?: string }[];
    }
  ).cases.find((c) => c.case === 'ora')?.text ?? '';

/** A body of `size` bytes: the identifiers, then line feeds. */
const padded = (size: number) =>
  Buffer.concat([Buffer.from(IDENTIFIERS), Buffer.alloc(size - IDENTIFIERS.length, 0x0a)]);

/** The servers' answers, by path. */
function answer(request: IncomingMessage, response: ServerResponse, https: string) {
  const path = (request.url ?? '').split('?')[0] ?? '';
  const text = (body: string | Buffer, type = 'text/plain') =>
    response.writeHead(200, { 'Content-Type': type }).end(body);
  const redirect = /^\/redirect\/(\d+)$/.exec(path);
  const status = /^\/status\/(\d+)$/.exec(path);
  if (path === '/ok' || path === '/dir/ids.txt') text(IDENTIFIERS);
  else if (path === '/octet') text(IDENTIFIERS, 'application/octet-stream');
  else if (path === '/untyped') response.writeHead(200).end(IDENTIFIERS);
  else if (path === '/gzip-encoded')
    response
      .writeHead(200, { 'Content-Type': 'text/plain', 'Content-Encoding': 'gzip' })
      .end(gzipSync(IDENTIFIERS));
  else if (path === '/latin1')
    text(Buffer.from('P00001 caf\u00e9\n', 'latin1'), 'text/plain;charset=ISO-8859-1');
  else if (path === '/utf16')
    text(Buffer.from(`\ufeff${IDENTIFIERS}`, 'utf16le'), 'text/plain;charset=UTF-16');
  else if (redirect) response.writeHead(Number(redirect[1]), { Location: '/ok' }).end();
  else if (path === '/redirect-https') response.writeHead(302, { Location: `${https}/ok` }).end();
  else if (path === '/redirect-loop') response.writeHead(302, { Location: '/redirect-loop' }).end();
  else if (path === '/redirect-nowhere') response.writeHead(301).end(IDENTIFIERS);
  else if (status)
    response.writeHead(Number(status[1]), { 'Content-Type': 'text/plain' }).end('no');
  else if (path === '/empty') text('');
  else if (path === '/no-content') response.writeHead(204).end();
  else if (path === '/declared-large') {
    response.writeHead(200, { 'Content-Length': String(LIMIT + 1) });
    response.write(IDENTIFIERS);
    setTimeout(() => response.destroy(), 2_000).unref();
  } else if (path === '/at-limit') text(padded(LIMIT));
  else if (path === '/past-limit') text(padded(LIMIT + 1));
  else if (path === '/stall') {
    response.writeHead(200, { 'Content-Type': 'text/plain' });
    response.write('P0');
  } else if (path === '/never') return;
  else if (path === '/cut') {
    response.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': '100' });
    response.write(IDENTIFIERS, () => response.destroy());
  } else if (path === '/reset') request.socket.destroy();
  else if (path === '/import.json') text(IMPORT, 'application/json');
  else if (path === '/import.gz') text(gzipSync(IMPORT), 'application/gzip');
  else response.writeHead(404).end();
}

/**
 * The raw server's answers, by the request line's path: a 200 whose body
 * breaks (reset part way through a Content-Length body, a chunk size that is
 * no number, a chunked body closed before its last chunk), or, for any other
 * path, an answer that is not HTTP at all.
 */
function rawAnswer(socket: Socket) {
  socket.once('data', (data: Buffer) => {
    const path = /^GET (\S+)/.exec(data.toString('latin1'))?.[1] ?? '';
    const ok = 'HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n';
    const chunked = `${ok}Transfer-Encoding: chunked\r\n\r\n7\r\nP00001\n\r\n`;
    if (path === '/reset-mid-body') {
      socket.write(`${ok}Content-Length: 100\r\n\r\nP00001\n`);
      setTimeout(() => socket.resetAndDestroy(), 200);
    } else if (path === '/bad-chunk') socket.end(`${chunked}zz\r\n`);
    else if (path === '/chunked-early') socket.end(chunked);
    else socket.end('NOT HTTP AT ALL\r\n\r\n');
  });
}

/** One case: the operation it is asked of (identifiers, 9, or import, 19) and its address. */
interface UrlCase {
  op: 'identifiers' | 'import';
  name: string;
  address: string;
}

/** The running servers: their origins, the cases' addresses, and how to stop them. */
export interface CaseServers {
  http: string;
  https: string;
  /** A server that answers what is not HTTP. */
  raw: string;
  /** A port nothing listens on. */
  refused: string;
  cases: UrlCase[];
  close: () => Promise<void>;
}

const listening = (server: Server) =>
  new Promise<string>((ready) =>
    server.listen(0, '127.0.0.1', () =>
      ready(`127.0.0.1:${String((server.address() as AddressInfo).port)}`)
    )
  );

/** Starts the servers on 127.0.0.1, with a certificate of their own for https (`openssl`). */
export async function startCaseServers(): Promise<CaseServers> {
  const folder = mkdtempSync(join(tmpdir(), 'url-cases-'));
  execFileSync(
    'openssl',
    [
      ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1'],
      ...['-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'],
      ...['-keyout', join(folder, 'key.pem'), '-out', join(folder, 'cert.pem')],
    ],
    { stdio: 'ignore' }
  );
  const key = readFileSync(join(folder, 'key.pem'));
  const cert = readFileSync(join(folder, 'cert.pem'));
  rmSync(folder, { recursive: true, force: true });
  const sockets = new Set<Socket>();
  const track = (server: Server) => {
    server.on('connection', (socket: Socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
    return server;
  };
  let httpsOrigin = '';
  const http = track(createServer((q, s) => answer(q, s, httpsOrigin)));
  const https = track(createHttps({ key, cert }, (q, s) => answer(q, s, httpsOrigin)));
  const raw = track(createTcp(rawAnswer));
  const closed = createTcp();
  const httpHost = await listening(http);
  httpsOrigin = `https://${await listening(https)}`;
  const rawHost = await listening(raw);
  const refused = await listening(closed);
  await new Promise<void>((done) => closed.close(() => done()));
  const origin = `http://${httpHost}`;
  const ids = (name: string, address: string): UrlCase => ({ op: 'identifiers', name, address });
  const cases: UrlCase[] = [
    ids('ok', `${origin}/ok`),
    ids('octet-stream', `${origin}/octet`),
    ids('untyped', `${origin}/untyped`),
    ids('gzip-encoded', `${origin}/gzip-encoded`),
    ids('latin1', `${origin}/latin1`),
    ids('utf16', `${origin}/utf16`),
    ...[301, 302, 303, 307, 308].map((code) =>
      ids(`redirect-${String(code)}`, `${origin}/redirect/${String(code)}`)
    ),
    ids('redirect-to-https', `${origin}/redirect-https`),
    ids('redirect-loop', `${origin}/redirect-loop`),
    ids('redirect-nowhere', `${origin}/redirect-nowhere`),
    ...[400, 404, 410, 500, 503].map((code) =>
      ids(`status-${String(code)}`, `${origin}/status/${String(code)}`)
    ),
    ids('empty', `${origin}/empty`),
    ids('no-content', `${origin}/no-content`),
    ids('declared-large', `${origin}/declared-large`),
    ids('at-limit', `${origin}/at-limit`),
    ids('past-limit', `${origin}/past-limit`),
    ids('stall', `${origin}/stall`),
    ids('never', `${origin}/never`),
    ids('cut-short', `${origin}/cut`),
    ids('reset', `${origin}/reset`),
    ids('not-http', `http://${rawHost}/ok`),
    ids('refused', `http://${refused}/ok`),
    ids('reset-mid-body', `http://${rawHost}/reset-mid-body`),
    ids('bad-chunk', `http://${rawHost}/bad-chunk`),
    ids('chunked-early', `http://${rawHost}/chunked-early`),
    ids('https-unsigned', `${httpsOrigin}/ok`),
    ids('file-name', `${origin}/dir/ids.txt?x=1#y`),
    ids('blank-around', `  ${origin}/ok \t`),
    ids('upper-scheme', `HTTP://${httpHost}/ok`),
    ids('not-an-address', 'not an address'),
    ids('unknown-scheme', `gopher://${httpHost}/ok`),
    ids('ftp', `ftp://${refused}/ok`),
    ids('mailto', 'mailto:someone'),
    ids('file', 'file:///dev/null'),
    { op: 'import', name: 'import-json', address: `${origin}/import.json` },
    { op: 'import', name: 'import-gzip', address: `${origin}/import.gz` },
    { op: 'import', name: 'import-404', address: `${origin}/status/404` },
    { op: 'import', name: 'import-empty', address: `${origin}/empty` },
    { op: 'import', name: 'import-reset-mid-body', address: `http://${rawHost}/reset-mid-body` },
  ];
  const stop = (server: Server) => new Promise<void>((done) => server.close(() => done()));
  return {
    http: httpHost,
    https: httpsOrigin.slice('https://'.length),
    raw: rawHost,
    refused,
    cases,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await Promise.all([stop(http), stop(https), stop(raw)]);
    },
  };
}

/** What Java made of one case (UrlProbe.java's line), as the fixture keeps it. */
export interface JavaUrlCase {
  case: string;
  op: 'identifiers' | 'import';
  /** The answer's status: 200 where Java read the content. */
  status: number;
  /** The exception Java threw, its class; absent for content read. */
  thrown?: string;
  /** The MD5 of the text read (UserData's input MD5) for identifiers; its SHA-256 for an import. */
  digest?: string;
  /** getFileNameFromURL's file name, for identifiers read. */
  fileName?: string;
  /** Java was still fetching when the probe stopped waiting. */
  hung?: true;
}

const ABOUT =
  'What the AnalysisService made of each address of url-cases.ts, served on 127.0.0.1: its own ' +
  "AnalysisHelper (analysis-service 9b147e1's source compiled afresh, with analysis-core 74e3ffe's " +
  "InputUtils and the service's WEB-INF/lib) on JDK 11.0.33, UTF-8 the default charset, a 6 GB heap " +
  '(with 2 GB, at-limit and past-limit were an OutOfMemoryError, a 500; the process took 5.6 GB), ' +
  'asked as operations 9, 10, 15 and 16 ask (getUserDataFromURL, getFileNameFromURL) or as 19 asks ' +
  "(getAnalysisResultFromURL, its text kept): `status` Java's answer (200 the content read), " +
  "`thrown` the exception's class, `digest` the input's MD5 (identifiers) or the text's SHA-256 " +
  '(import), `hung` still fetching after 20 s. The four bodies that break after a 200 ' +
  '(reset-mid-body, bad-chunk, chunked-early, import-reset-mid-body) were measured later with a 2 GB ' +
  'heap, twice, the same lines, with cut-short, reset and not-http again, unchanged. Measured with ' +
  'tools/analysis-node/java-probes/UrlProbe.java.';

const [mode, path, probeOutput] = process.argv.slice(2);
// Run, not imported (the spec imports the servers).
const run = import.meta.filename === process.argv[1];
if (run && mode === 'serve' && path) {
  const servers = await startCaseServers();
  const lines = servers.cases.map(({ op, name, address }) => `${op}\t${name}\t${address}`);
  writeFileSync(join(path, 'cases.tsv'), `${lines.join('\n')}\n`);
  console.log(`serving ${String(servers.cases.length)} cases; cases.tsv written`);
} else if (run && mode === 'fixture' && path && probeOutput) {
  const cases = readFileSync(probeOutput, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as JavaUrlCase);
  writeFileSync(path, `${JSON.stringify({ about: ABOUT, cases }, null, 2)}\n`);
} else if (run) {
  console.error('usage: url-cases.ts serve <dir> | fixture <fixture> <probe output>');
  process.exit(3);
}
