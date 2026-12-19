// The smoke tests (specs/035 research R8): the first thing the pipeline asks of
// a server it has just switched, before the release checks and the load test.
// Each request has SMOKE_REQUEST_MS (30 s) to answer whole, the run
// SMOKE_RUN_MS (3 min), and the day the release went live SMOKE_LIVE_WAIT_MS (70 s)
// to appear; a site that cannot be reached at all fails the first
// check and the rest are not tried. Any failure stops the pipeline before a
// person is asked to approve (dev) or rolls the release back (production).
//
//     SITE_ADDRESS=<origin address> node tools/release-check/smoke.ts \
//       --base https://<site> --release 99 [--target dev|production|release-server]
//
// `--target` is production unless given; `release-server` is the release
// server's own site, checked in full before anything moves (the release checks
// pipeline, T057, passes it).
//
// On every target, the four calls ReactomeGSA makes to deliver a result, sent
// as its workers send them, with a Python client's user agent, which a site's
// automation rule must let through (deploy/nginx/common/gsa-automation-exemption.conf,
// specs/035 T014), and the delivered result then read back as the site reads
// it. ReactomeGSA delivers to the site it is asked for: beta's results through
// dev's name, the release server's to that site (#1462), production's to
// production. They gate dev's run and the release server's; on production a
// problem is a WARN line, never a rollback.
//
// With SITE_ADDRESS, every request for the site's name goes to that address,
// as curl's --resolve does, keeping the name: its virtual host, its own links
// and the name the certificate is asked for are a reader's (research R9). An
// origin may present a certificate only the edge trusts, so certificates are
// not checked then -- and only then: against the public name they always are.
//
// /download/ may answer the file itself (production proxies the download
// site) or redirect to the download site (the release server does, specs/032
// D5): a redirect is followed only to DOWNLOAD_SITE (https://download.reactome.org
// unless set), and the file it gives is checked as one served would be.
//
// React-to-Me, the chat, is checked on every target: its guest app's page (or
// the human check's, where a reader without its cookie is sent), and its
// status, which must name the release's embeddings, holding documents. Its
// checks gate the run only with `--target release-server`; elsewhere a problem
// is printed as a WARN line and fails nothing, so neither stops dev's run nor
// rolls production back.
//
// An answer that is the edge's page rather than the site's (edge-block.ts)
// fails its check saying so, rather than whatever the check expected. Exits 1
// naming each failed check, 2 on a usage error. Run from the commit's checkout:
// the analysis examples are the site's own (`assets/data/analysis-examples`).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { join } from 'node:path';
import { blockedMessage, edgeBlock } from './edge-block.ts';

/** A whole answer's time, and the whole run's: deadlines, not idle times. */
const REQUEST_MS = milliseconds('SMOKE_REQUEST_MS', 30_000);
const RUN_MS = milliseconds('SMOKE_RUN_MS', 180_000);
const run = AbortSignal.timeout(RUN_MS);
/** A pathway every release has (Apoptosis), for its Pathway Browser and detail pages. */
const PATHWAY = 'R-HSA-109581';
/** A file of the download site's that every release writes anew. */
const DOWNLOAD_FILE = 'ReactomePathways.txt';
/** Where /download/ may redirect: the download site, and nowhere else. */
const DOWNLOAD_SITE = new URL(process.env['DOWNLOAD_SITE'] || 'https://download.reactome.org');
const EXAMPLES = join(
  import.meta.dirname,
  '../../projects/pathway-browser/src/assets/data/analysis-examples'
);

function usage(message: string): never {
  console.error(`smoke: ${message}`);
  process.exit(2);
}

/** A setting in milliseconds: a whole number above 0 that a timer can hold (2^31 - 1), else a usage error. */
function milliseconds(name: string, fallback: number): number {
  const given = process.env[name];
  if (given === undefined || given === '') return fallback;
  if (!/^[1-9][0-9]{0,9}$/.test(given) || Number(given) > 2_147_483_647)
    usage(`${name} must be a whole number of milliseconds, at most 2147483647`);
  return Number(given);
}

// --base and --release, each once, --target at most once, and nothing else.
const ARGS = process.argv.slice(2);
for (let index = 0; index < ARGS.length; index += 2) {
  const name = ARGS[index] ?? '';
  const value = ARGS[index + 1];
  if (name !== '--base' && name !== '--release' && name !== '--target') usage(`unexpected ${name}`);
  if (value === undefined || value.startsWith('--')) usage(`${name} has no value`);
  if (ARGS.indexOf(name) !== index) usage(`${name} given twice`);
}

function option(name: string): string {
  const at = ARGS.indexOf(`--${name}`);
  const value = at >= 0 ? ARGS[at + 1] : undefined;
  if (value === undefined) usage(`--${name} is required`);
  return value;
}

const base = (() => {
  try {
    return new URL(option('base'));
  } catch {
    return usage('--base is not an address');
  }
})();
const release = option('release');
const target = ARGS.includes('--target') ? option('target') : 'production';
if (target !== 'dev' && target !== 'production' && target !== 'release-server')
  usage(`--target ${target} is not dev, production or release-server`);
if (!/^[1-9][0-9]{0,3}$/.test(release)) usage(`--release ${release} is not a release number`);
const address = process.env['SITE_ADDRESS'] || undefined;
if (address !== undefined && !isIP(address))
  usage(`SITE_ADDRESS must be an IP address, not ${address}`);

/** Lookups of the site's name answer the address; nothing else is asked. */
const lookup: LookupFunction | undefined =
  address === undefined
    ? undefined
    : (hostname, options, callback) => {
        if (hostname.toLowerCase() !== base.hostname.toLowerCase()) {
          callback(new Error(`not the site's name: ${hostname}`), '', 0);
          return;
        }
        const family = isIP(address);
        if (options.all) callback(null, [{ address, family }]);
        else callback(null, address, family);
      };

interface Answer {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

/** One request to the site, by its name; redirects are not followed. */
function ask(
  path: string,
  init: { method?: string; body?: string | Buffer; headers?: Record<string, string> } = {}
): Promise<Answer> {
  const url = new URL(path, base);
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = send(
      url,
      {
        method: init.method ?? 'GET',
        headers: { 'User-Agent': 'reactome-release-smoke', ...init.headers },
        signal: AbortSignal.any([run, AbortSignal.timeout(REQUEST_MS)]),
        ...(lookup ? { lookup, rejectUnauthorized: false } : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: flatten(res.headers),
            body: Buffer.concat(chunks),
          })
        );
        res.on('error', reject);
      }
    );
    req.on('error', (error) =>
      reject(
        error.name === 'AbortError'
          ? new Error(
              run.aborted
                ? `the run passed its ${RUN_MS / 1000} s`
                : `no whole answer in ${REQUEST_MS / 1000} s`
            )
          : error
      )
    );
    req.end(init.body);
  });
}

function flatten(headers: IncomingHttpHeaders): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [
      name,
      Array.isArray(value) ? value.join(', ') : (value ?? ''),
    ])
  );
}

/** A check's failure: what it says is wrong of an answer the site gave. */
class Failed extends Error {}

const CONNECTION = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
]);
/** Whether `error` is a connection never made or an answer never had, not a refusal of one. */
function cannotConnect(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (/^(no whole answer|the run passed)/.test(error.message)) return true;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && CONNECTION.has(code)) return true;
  return error instanceof AggregateError && error.errors.some(cannotConnect);
}

/** What went wrong, said: a refused connection to a name with two addresses has no message. */
function reason(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const code = (error as { code?: unknown }).code;
  const inner = error instanceof AggregateError ? error.errors.map(reason).join('; ') : '';
  return error.message || inner || (typeof code === 'string' ? code : error.name);
}

/** The answer to `path`, refused if it is the edge's or not a 200. */
async function ok(path: string, init?: Parameters<typeof ask>[1]): Promise<Answer> {
  const answer = await ask(path, init);
  const block = edgeBlock({ ...answer, body: answer.body.toString('utf8') });
  if (block) throw new Failed(blockedMessage(new URL(path, base).href, block));
  if (answer.status !== 200) throw new Failed(`${path} answered ${answer.status}`);
  return answer;
}

const text = async (path: string) => (await ok(path)).body.toString('utf8').trim();

/**
 * A file under /download/: answered by the site, or by the download site it
 * redirects to (the release server's way, specs/032 D5). A redirect anywhere
 * else, or one whose file is not there, fails.
 */
async function downloaded(path: string): Promise<Buffer> {
  const answer = await ask(path);
  const block = edgeBlock({ ...answer, body: answer.body.toString('utf8') });
  if (block) throw new Failed(blockedMessage(new URL(path, base).href, block));
  if (answer.status === 200) return answer.body;
  if (![301, 302, 303, 307, 308].includes(answer.status))
    throw new Failed(`${path} answered ${answer.status}`);
  const location = answer.headers['location'];
  if (!location) throw new Failed(`${path} answered ${answer.status} with no Location`);
  const to = new URL(location, new URL(path, base));
  if (to.origin !== DOWNLOAD_SITE.origin)
    throw new Failed(`${path} redirects to ${to.origin}, not the download site`);
  const file = await fetch(to, {
    redirect: 'manual',
    headers: { 'User-Agent': 'reactome-release-smoke' },
    signal: AbortSignal.any([run, AbortSignal.timeout(REQUEST_MS)]),
  });
  if (file.status !== 200)
    throw new Failed(`${path} redirects to ${to.href}, which answered ${file.status}`);
  return Buffer.from(await file.arrayBuffer());
}

async function json(path: string, init?: Parameters<typeof ask>[1]): Promise<unknown> {
  const body = (await ok(path, init)).body.toString('utf8');
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new Failed(`${path} did not answer JSON`);
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A page of the site: its own shell, not another server's page or the edge's. */
async function page(path: string): Promise<void> {
  const body = (await ok(path)).body.toString('utf8');
  if (!body.includes('<app-root')) throw new Failed(`${path} is not the site's page`);
}

/** An analysis of one of the site's examples, which must find something. */
async function analyse(example: string, interactors = false): Promise<void> {
  const data = readFileSync(join(EXAMPLES, `${example}.tsv`), 'utf8');
  const path =
    '/AnalysisService/identifiers/projection?pageSize=1&page=1' +
    (interactors ? '&interactors=true' : '');
  const result = await json(path, {
    method: 'POST',
    body: data,
    headers: { 'Content-Type': 'text/plain' },
  });
  const found = isRecord(result) ? result['pathwaysFound'] : undefined;
  if (typeof found !== 'number' || found < 1)
    throw new Failed(
      `the ${example} example found no identifiers (pathwaysFound ${String(found)})`
    );
  const summary = isRecord(result) ? result['summary'] : undefined;
  if (interactors && !(isRecord(summary) && summary['interactors'] === true))
    throw new Failed(`the ${example} example ran without interactors`);
}

/** The user agent ReactomeGSA's workers send: a Python client's. */
const GSA_AGENT = 'python-requests/2.32.3';

/**
 * ReactomeGSA's four calls (on dev, to dev's name: deploy/nginx/dev.conf), each
 * as its workers make it: identifiers mapped and analysed, the result
 * downloaded, and a result imported, which is how a finished analysis is
 * delivered; then the delivered result opened as the site opens one.
 */
async function gsaCalls(): Promise<void> {
  const headers = { 'User-Agent': GSA_AGENT };
  const data = readFileSync(join(EXAMPLES, 'uniprot.tsv'), 'utf8');
  const result = await json('/AnalysisService/identifiers/projection?pageSize=1&page=1', {
    method: 'POST',
    body: data,
    headers: { ...headers, 'Content-Type': 'text/plain' },
  });
  const summary = isRecord(result) ? result['summary'] : undefined;
  const token = isRecord(summary) ? summary['token'] : undefined;
  if (typeof token !== 'string' || !/^[\w%=-]+$/.test(token))
    throw new Failed('the identifiers projection gave no token');
  await json('/AnalysisService/mapping/projection/', {
    method: 'POST',
    body: data,
    headers: { ...headers, 'Content-Type': 'text/plain' },
  });
  const stored = (await ok(`/AnalysisService/download/${token}/result.json`, { headers })).body;
  const boundary = `smoke${createHash('sha256').update(token).digest('hex').slice(0, 16)}`;
  const form = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="result.json"\r\n` +
        'Content-Type: application/json\r\n\r\n'
    ),
    stored,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const imported = await json('/AnalysisService/import/form', {
    method: 'POST',
    body: form,
    headers: { ...headers, 'Content-Type': `multipart/form-data; boundary=${boundary}` },
  });
  const delivered = isRecord(imported) ? imported['token'] : undefined;
  if (typeof delivered !== 'string') throw new Failed('the imported result gave no token');
  await openAsTheSite(delivered);
}

/**
 * A delivered result, opened as the site opens one: the site's request, not
 * ReactomeGSA's, so with no user agent of its own and not one of the paths the
 * automation rule exempts. A delivery the site cannot open is the failure
 * readers see ("not available on this server", #1462).
 */
async function openAsTheSite(token: string): Promise<void> {
  const opened = await json(
    `/AnalysisService/token/${encodeURIComponent(token)}?pageSize=1&page=1`
  );
  const summary = isRecord(opened) ? opened['summary'] : undefined;
  if (!isRecord(summary)) throw new Failed('the imported result cannot be read back');
}

/** React-to-Me's guest app, which needs no account. */
const CHAT = '/chat/guest/';
/** The chat's status (reactome_chatbot spec 016 T032): the embeddings it answers from. */
const CHAT_STATUS = `${CHAT}api/status`;

/**
 * The chat's page: its own, not the site's shell (which answers any address
 * the routes do not send elsewhere). A reader without the human check's cookie
 * is redirected to the check's page, which is the chat's too, so one redirect
 * within the chat is followed.
 */
async function chatPage(): Promise<void> {
  let path = CHAT;
  const first = await ask(path);
  if ([301, 302, 303, 307, 308].includes(first.status)) {
    const to = new URL(first.headers['location'] ?? '', new URL(path, base));
    if (to.hostname !== base.hostname || !to.pathname.startsWith(CHAT))
      throw new Failed(`${CHAT} redirects to ${to.href}, outside the chat`);
    path = to.pathname + to.search;
  }
  const answer = await ok(path);
  const type = answer.headers['content-type'] ?? '';
  if (!type.startsWith('text/html'))
    throw new Failed(`${path} is not a page (${type || 'no type'})`);
  if (answer.body.toString('utf8').includes('<app-root'))
    throw new Failed(`${path} is the site's page, not the chat's`);
}

/**
 * The embeddings the chat answers from: the release's, holding documents. The
 * status answers 503 when its reactome bundle is unusable, saying why in the
 * bundle's entry; a chat image older than the status answers its own page for
 * the address (or 404), not JSON. The User Guide's bundle may be an older
 * release's, as the guide is not rebuilt every release, so only its error is
 * checked.
 */
async function chatEmbeddings(): Promise<void> {
  const answer = await ask(CHAT_STATUS);
  const body = answer.body.toString('utf8');
  const block = edgeBlock({ ...answer, body });
  if (block) throw new Failed(blockedMessage(new URL(CHAT_STATUS, base).href, block));
  const old = 'a chat image without its status address';
  if (answer.status === 404) throw new Failed(`${CHAT_STATUS} answered 404: ${old}`);
  if (answer.status !== 200 && answer.status !== 503)
    throw new Failed(`${CHAT_STATUS} answered ${answer.status}`);
  let status: unknown;
  try {
    status = JSON.parse(body) as unknown;
  } catch {
    throw new Failed(`${CHAT_STATUS} answered ${answer.status} without JSON: ${old}`);
  }
  const embeddings = isRecord(status) ? status['embeddings'] : undefined;
  const bundle = (name: string) => (isRecord(embeddings) ? embeddings[name] : undefined);
  const reactome = bundle('reactome');
  const error = isRecord(reactome) ? reactome['error'] : undefined;
  const documents = isRecord(reactome) ? reactome['documents'] : undefined;
  const empty = typeof documents !== 'number' || documents < 1;
  if (answer.status === 503) {
    const why = !isRecord(reactome)
      ? 'no reactome bundle'
      : typeof error === 'string'
        ? `reactome bundle ${error}`
        : empty
          ? 'reactome bundle empty'
          : 'no reason given';
    throw new Failed(`the chat's status answered 503: ${why}`);
  }
  if (!isRecord(reactome)) throw new Failed("the chat's status names no reactome bundle");
  if (typeof error === 'string') throw new Failed(`the chat's reactome bundle reports "${error}"`);
  const served = reactome['release'];
  if (served !== Number(release))
    throw new Failed(`the chat serves release ${String(served)}'s embeddings, not ${release}`);
  if (empty) throw new Failed("the chat's reactome embeddings hold no documents");
  const guide = bundle('userguide');
  if (isRecord(guide) && typeof guide['error'] === 'string')
    throw new Failed(`the chat's userguide bundle reports "${guide['error']}"`);
}

/**
 * The day the release went live (specs/035 T084): the switch that just ran wrote it,
 * content-node reports it, and the site's server puts it in every page as
 * `window.__RELEASE_LIVE`. The page must name the release served; without it the
 * site shows the day the graph was built.
 */
async function releaseLiveOnce(): Promise<void> {
  const body = (await ok('/')).body.toString('utf8');
  const said = /<script>window\.__RELEASE_LIVE=(\{[^<]*\});<\/script>/.exec(body)?.[1];
  if (!said) throw new Failed('the home page carries no day the release went live');
  let live: unknown;
  try {
    live = JSON.parse(said);
  } catch {
    throw new Failed(`the home page's day the release went live is not JSON: ${said}`);
  }
  const date = isRecord(live) ? live['date'] : undefined;
  const of = isRecord(live) ? live['release'] : undefined;
  if (of !== release || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw new Failed(
      `the home page's day the release went live is ${said}, not release ${release}'s`
    );
}

/**
 * Asked again until SMOKE_LIVE_WAIT_MS (70 s) has passed: the site's server asks
 * content-node for the day, which the switch has just recreated, and keeps a
 * failed ask for a few seconds.
 */
const LIVE_WAIT_MS = milliseconds('SMOKE_LIVE_WAIT_MS', 70_000);
async function releaseLive(): Promise<void> {
  const until = performance.now() + LIVE_WAIT_MS;
  for (;;) {
    try {
      return await releaseLiveOnce();
    } catch (error) {
      if (!(error instanceof Failed) || run.aborted || performance.now() >= until) throw error;
      await new Promise((resolve) => setTimeout(resolve, Math.min(5_000, LIVE_WAIT_MS / 10)));
    }
  }
}

const LIVE_CHECK = 'the day the release went live';
const CHAT_CHECK = 'React-to-Me, the chat';
const CHAT_EMBEDDINGS_CHECK = 'React-to-Me’s embeddings';
const GSA_CHECK = 'ReactomeGSA’s calls, as its workers send them';
/**
 * The checks that only warn: the chat's, but on the release server's site;
 * ReactomeGSA's delivery and the day the release went live on production, where
 * a failed smoke test rolls the release back and neither is worth that.
 */
const WARN_ONLY: ReadonlySet<string> = new Set([
  ...(target === 'release-server' ? [] : [CHAT_CHECK, CHAT_EMBEDDINGS_CHECK]),
  ...(target === 'production' ? [GSA_CHECK, LIVE_CHECK] : []),
]);

const sha256 = (body: Buffer) => createHash('sha256').update(body).digest('hex');

// Not on the release server: no switch moves it, so it has no day.
const LIVE_CHECKS: [string, () => Promise<void>][] =
  target === 'release-server' ? [] : [[LIVE_CHECK, releaseLive]];

const CHECKS: [string, () => Promise<void>][] = [
  ['home page', () => page('/')],
  // The site answers its shell for any route of its own, so the pathway itself is
  // asked of the content service.
  [
    'pathway page',
    async () => {
      await page(`/PathwayBrowser/${PATHWAY}`);
      const pathway = await json(`/ContentService/data/query/${PATHWAY}`);
      const name = isRecord(pathway) ? pathway['displayName'] : undefined;
      if (name !== 'Apoptosis') throw new Failed(`${PATHWAY} is ${String(name)}, not Apoptosis`);
    },
  ],
  ['detail page', () => page(`/content/detail/${PATHWAY}`)],
  ...LIVE_CHECKS,
  [
    'content service release',
    async () => {
      const served = await text('/ContentService/data/database/version');
      if (served !== release) throw new Failed(`it serves ${served.slice(0, 40)}, not ${release}`);
    },
  ],
  [
    'search',
    async () => {
      const result = await json('/ContentService/search/query?query=apoptosis&cluster=true');
      const matches = isRecord(result) ? result['numberOfMatches'] : undefined;
      if (typeof matches !== 'number' || matches < 1)
        throw new Failed('a search for apoptosis found nothing');
    },
  ],
  ['analysis, UniProt example', () => analyse('uniprot')],
  ['analysis, microarray example', () => analyse('microarray')],
  ['analysis, with interactors', () => analyse('uniprot', true)],
  [
    'database agreement',
    async () => {
      // Only the content service reports a checksum, so the two are compared by
      // the database's name and release (research R2).
      const content = [
        await text('/ContentService/data/database/name'),
        await text('/ContentService/data/database/version'),
      ];
      const analysis = [
        await text('/AnalysisService/database/name'),
        await text('/AnalysisService/database/version'),
      ];
      // A name, not an empty one: two services both answering nothing agree.
      if (!content[0]) throw new Failed('the content service names no database');
      if (content.join(' ') !== analysis.join(' '))
        throw new Failed(
          `the content service reads ${content.join(' ')}, the analysis service ${analysis.join(' ')}`
        );
    },
  ],
  [
    'download current',
    async () => {
      const current = { body: await downloaded(`/download/current/${DOWNLOAD_FILE}`) };
      const numbered = { body: await downloaded(`/download/${release}/${DOWNLOAD_FILE}`) };
      if (numbered.body.length === 0)
        throw new Failed(`/download/${release}/${DOWNLOAD_FILE} is empty`);
      // The file itself, a pathway on its first line, not a page both paths
      // would answer alike (the site's shell, an error page).
      if (!/^R-[A-Z]{3}-\d+\t/.test(numbered.body.toString('utf8')))
        throw new Failed(`/download/${release}/${DOWNLOAD_FILE} is not a list of pathways`);
      if (sha256(current.body) !== sha256(numbered.body))
        throw new Failed(
          `/download/current/${DOWNLOAD_FILE} is not release ${release}'s (${current.body.length} bytes, not ${numbered.body.length})`
        );
    },
  ],
  // Every target runs the chat: production's, the release server's and dev's
  // nginx each route /chat/ to it (dev's is the host's, shared with beta). Only
  // the release server's site gates on it (WARN_ONLY): the chat's switch to a
  // release's embeddings is its own (reactome_chatbot spec 016), on its own
  // timing, and must not stop dev's run or roll production back.
  [CHAT_CHECK, chatPage],
  [CHAT_EMBEDDINGS_CHECK, chatEmbeddings],
  [GSA_CHECK, gsaCalls],
];

const failed: string[] = [];
const warned: string[] = [];
const where = address ? ` at ${address}` : '';
console.log(`smoke: release ${release} on ${base.origin}${where}`);
// Set when the site could not be reached at all: the rest would each wait as long.
let unreachable = '';
for (const [name, check] of CHECKS) {
  const started = performance.now();
  if (unreachable) {
    failed.push(name);
    console.log(`  FAIL  ${name}: not tried, ${unreachable}`);
    continue;
  }
  try {
    await check();
    console.log(`  ok    ${name} (${Math.round(performance.now() - started)} ms)`);
  } catch (error) {
    if (WARN_ONLY.has(name)) {
      warned.push(name);
      console.log(`  WARN  ${name}: ${reason(error)}`);
    } else {
      failed.push(name);
      console.log(`  FAIL  ${name}: ${reason(error)}`);
    }
    // Only a connection that could not be made, or an answer that never came: a
    // certificate refused, say, is that check's failure, and the rest are tried.
    if (
      !(error instanceof Failed) &&
      failed.length === 1 &&
      name === CHECKS[0]?.[0] &&
      cannotConnect(error)
    )
      unreachable = `the site could not be reached (${reason(error)})`;
    if (run.aborted) unreachable = `the run passed its ${RUN_MS / 1000} s`;
  }
}
if (failed.length) {
  console.error(`smoke: ${failed.length} failed: ${failed.join('; ')}`);
  process.exit(1);
}
console.log(
  warned.length
    ? `smoke: ${CHECKS.length - warned.length} passed, ${warned.length} only warned: ${warned.join('; ')}`
    : `smoke: all ${CHECKS.length} passed`
);
