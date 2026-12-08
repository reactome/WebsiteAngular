// The smoke tests (specs/035 research R8): the first thing the pipeline asks of
// a server it has just switched, before the release checks and the load test.
// Each answers within a minute, and any failure stops the run before a person
// is asked to approve (dev) or rolls the release back (production).
//
//     SITE_ADDRESS=<origin address> node tools/release-check/smoke.ts \
//       --base https://<site> --release 99
//
// With SITE_ADDRESS, every request for the site's name goes to that address,
// as curl's --resolve does, keeping the name: its virtual host, its own links
// and the name the certificate is asked for are a reader's (research R9). An
// origin may present a certificate only the edge trusts, so certificates are
// not checked then -- and only then: against the public name they always are.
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

const TIMEOUT_MS = 60_000;
/** A pathway every release has (Apoptosis), for its Pathway Browser and detail pages. */
const PATHWAY = 'R-HSA-109581';
/** A file of the download site's that every release writes anew. */
const DOWNLOAD_FILE = 'ReactomePathways.txt';
const EXAMPLES = join(
  import.meta.dirname,
  '../../projects/pathway-browser/src/assets/data/analysis-examples'
);

function usage(message: string): never {
  console.error(`smoke: ${message}`);
  process.exit(2);
}

function option(name: string): string {
  const at = process.argv.indexOf(`--${name}`);
  const value = at > 0 ? process.argv[at + 1] : undefined;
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
  init: { method?: string; body?: string; headers?: Record<string, string> } = {}
): Promise<Answer> {
  const url = new URL(path, base);
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = send(
      url,
      {
        method: init.method ?? 'GET',
        headers: { 'User-Agent': 'reactome-release-smoke', ...init.headers },
        timeout: TIMEOUT_MS,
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
    req.on('timeout', () => req.destroy(new Error(`no answer in ${TIMEOUT_MS / 1000}s`)));
    req.on('error', reject);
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

/** A check's failure: what it says is wrong. */
class Failed extends Error {}

/** The answer to `path`, refused if it is the edge's or not a 200. */
async function ok(path: string, init?: Parameters<typeof ask>[1]): Promise<Answer> {
  const answer = await ask(path, init);
  const block = edgeBlock({ ...answer, body: answer.body.toString('utf8') });
  if (block) throw new Failed(blockedMessage(new URL(path, base).href, block));
  if (answer.status !== 200) throw new Failed(`${path} answered ${answer.status}`);
  return answer;
}

const text = async (path: string) => (await ok(path)).body.toString('utf8').trim();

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
}

const sha256 = (body: Buffer) => createHash('sha256').update(body).digest('hex');

const CHECKS: [string, () => Promise<void>][] = [
  ['home page', () => page('/')],
  ['pathway page', () => page(`/PathwayBrowser/${PATHWAY}`)],
  ['detail page', () => page(`/content/detail/${PATHWAY}`)],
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
      if (content.join(' ') !== analysis.join(' '))
        throw new Failed(
          `the content service reads ${content.join(' ')}, the analysis service ${analysis.join(' ')}`
        );
    },
  ],
  [
    'download current',
    async () => {
      const current = await ok(`/download/current/${DOWNLOAD_FILE}`);
      const numbered = await ok(`/download/${release}/${DOWNLOAD_FILE}`);
      if (numbered.body.length === 0)
        throw new Failed(`/download/${release}/${DOWNLOAD_FILE} is empty`);
      if (sha256(current.body) !== sha256(numbered.body))
        throw new Failed(
          `/download/current/${DOWNLOAD_FILE} is not release ${release}'s (${current.body.length} bytes, not ${numbered.body.length})`
        );
    },
  ],
];

const failed: string[] = [];
const where = address ? ` at ${address}` : '';
console.log(`smoke: release ${release} on ${base.origin}${where}`);
for (const [name, check] of CHECKS) {
  const started = performance.now();
  try {
    await check();
    console.log(`  ok    ${name} (${Math.round(performance.now() - started)} ms)`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    failed.push(name);
    console.log(`  FAIL  ${name}: ${reason}`);
  }
}
if (failed.length) {
  console.error(`smoke: ${failed.length} failed: ${failed.join('; ')}`);
  process.exit(1);
}
console.log(`smoke: all ${CHECKS.length} passed`);
