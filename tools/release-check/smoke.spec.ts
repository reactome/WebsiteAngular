// @vitest-environment node
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * The smoke tests (specs/035 T007, research R8) against a stand-in for a site:
 * a local server that answers as a switched server would, or wrong in one way
 * a case asks for. The script is run as the pipeline runs it, under a name
 * that resolves nowhere, with SITE_ADDRESS pointing it here: a request that
 * went by DNS, or lost the name, would not be answered.
 */
const NAME = 'site.example';

/** What the stand-in answers; each case changes one thing. */
interface Site {
  contentRelease: string;
  analysisRelease: string;
  /** The database's name, as both services report it. */
  databaseName: string;
  pathwaysFound: number;
  current: string;
  /** The release's own folder's file. */
  numbered: string;
  /** The download site without the release's folders: its 404 for each file. */
  downloadMissing: boolean;
  /** The edge refusing /download/ alone. */
  downloadEdge: boolean;
  edge: boolean;
  /** The home page the site's own shell; when not, another server's page. */
  homeShell: boolean;
  pathway: string;
  interactors: boolean;
  /** The home page sent a byte at a time, slower than a request may take. */
  slow: boolean;
  /** ReactomeGSA's paths refused to a Python client's user agent, as the automation rule would. */
  gsaBlocked: boolean;
  /** A delivered result the site cannot open: its token answers 410. */
  gsaUnreadable: boolean;
  /** A delivered result read back with no summary. */
  gsaNoSummary: boolean;
  /**
   * Where /download/ redirects, as the release server's nginx does, or null to
   * answer the files itself as production's proxy does: `local` for the
   * stand-in download site (this server at 127.0.0.1), or any other origin.
   */
  downloadRedirect: string | null;
  /** The chat's status, as its answer's code and body. */
  chatStatus: { status: number; body: string };
  /** /chat/ sent to the chat; when not, the site's shell answers it, as for any unrouted address. */
  chatRouted: boolean;
  /** Where the chat sends a reader without the human check's cookie. */
  chatRedirect: string;
  /** The day-it-went-live line the home page carries (specs/035 T084), or none. */
  releaseLive: string;
  /** How many home pages are sent without that line first, as while content-node restarts. */
  releaseLiveAfter: number;
}

/** The chat's status as reactome_chatbot writes it. */
const chatStatus = (reactome: Record<string, unknown>, status = 200, guide: object = {}) => ({
  status,
  body: JSON.stringify({
    embeddings: { reactome, userguide: { release: 95, documents: 789, ...guide } },
  }),
});
/** ReactomePathways.txt's first line, as a release writes it, and an older release's. */
const PATHWAYS_99 = 'R-HSA-109581\tApoptosis (99)\tHomo sapiens\n';
const PATHWAYS_98 = 'R-HSA-109581\tApoptosis (98)\tHomo sapiens\n';
const RIGHT: Site = {
  contentRelease: '99',
  analysisRelease: '99',
  databaseName: 'graph.db',
  pathwaysFound: 12,
  current: PATHWAYS_99,
  numbered: PATHWAYS_99,
  downloadMissing: false,
  downloadEdge: false,
  edge: false,
  homeShell: true,
  pathway: 'Apoptosis',
  interactors: true,
  slow: false,
  gsaBlocked: false,
  gsaUnreadable: false,
  gsaNoSummary: false,
  downloadRedirect: null,
  chatStatus: chatStatus({ release: 99, documents: 123456 }),
  chatRouted: true,
  chatRedirect: `https://${NAME}/chat/guest/verify_captcha_page`,
  releaseLive: '<script>window.__RELEASE_LIVE={"release":"99","date":"2026-12-18"};</script>',
  releaseLiveAfter: 0,
};
/** Home pages sent in this run. */
let homePages = 0;
let site: Site = RIGHT;
const asked: string[] = [];
/** The user agent each of ReactomeGSA's calls came with. */
const gsaAgents: string[] = [];

function answer(req: IncomingMessage, res: ServerResponse) {
  const path = req.url ?? '';
  asked.push(`${req.method} ${path}`);
  const send = (status: number, body: string, type = 'text/plain') => {
    res.writeHead(status, { 'Content-Type': type });
    res.end(body);
  };
  // The stand-in download site, asked by its address: the release's folder.
  // The stand-in download site, asked by its address: the staged release's
  // folder, which /download/current/ names, and the release's own.
  if (req.headers.host?.split(':')[0] === '127.0.0.1') {
    if (site.downloadMissing) return send(404, '<html>404 Not Found</html>', 'text/html');
    if (path === '/staged/ReactomePathways.txt') return send(200, site.current);
    if (path === '/99/ReactomePathways.txt') return send(200, site.numbered);
  }
  if (req.headers.host?.split(':')[0] !== NAME) return send(421, 'not this name');
  if (site.downloadRedirect !== null && path.startsWith('/download/')) {
    const origin =
      site.downloadRedirect === 'local' ? `http://127.0.0.1:${port}` : site.downloadRedirect;
    const folder = path.startsWith('/download/current/') ? 'staged' : '99';
    res.writeHead(302, { Location: `${origin}/${folder}/${path.split('/').pop() ?? ''}` });
    res.end();
    return;
  }
  if (site.edge || (site.downloadEdge && path.startsWith('/download/')))
    return res
      .writeHead(403, { Server: 'cloudflare', 'Content-Type': 'text/html' })
      .end('<p>Cloudflare Ray ID: 0</p>');
  if (site.slow && path === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    const timer = setInterval(() => res.write('<'), 300);
    setTimeout(() => (clearInterval(timer), res.end('app-root>')), 6000);
    return;
  }
  const gsa =
    /^\/AnalysisService\/(identifiers\/projection\?|mapping\/projection\/$|import\/form$|download\/x\/result\.json$)/.test(
      path
    );
  if (gsa) gsaAgents.push(`${req.method} ${path.split('?')[0]} ${req.headers['user-agent']}`);
  if (gsa && site.gsaBlocked && /python-requests/.test(req.headers['user-agent'] ?? ''))
    return send(403, '<html>403 Forbidden</html>', 'text/html');
  if (
    req.method === 'POST' &&
    /^\/AnalysisService\/(mapping\/projection\/|import\/form)$/.test(path)
  ) {
    const type = req.headers['content-type'] ?? '';
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      if (path.endsWith('/mapping/projection/'))
        return send(200, JSON.stringify([{ identifier: 'P1' }]), 'application/json');
      // A result imported whole, as the download gave it, in a form's file field.
      if (
        !type.startsWith('multipart/form-data') ||
        !body.includes('name="file"') ||
        !body.includes('{"stored":true}')
      )
        return send(415, 'not a result');
      send(200, JSON.stringify({ token: 'y' }), 'application/json');
    });
    return;
  }
  if (path === '/AnalysisService/download/x/result.json')
    return send(200, '{"stored":true}', 'application/json');
  // The delivered result, opened as the site opens one.
  if (path.startsWith('/AnalysisService/token/y?'))
    return site.gsaUnreadable
      ? send(410, JSON.stringify({ code: 410, reason: 'GONE' }), 'application/json')
      : send(
          200,
          JSON.stringify(site.gsaNoSummary ? { pathways: [] } : { summary: { token: 'y' } }),
          'application/json'
        );
  if (path === '/ContentService/data/query/R-HSA-109581')
    return send(200, JSON.stringify({ displayName: site.pathway }), 'application/json');
  // The chat sends a reader without the human check's cookie to the check's
  // page, by the public name, as its server does.
  if (!site.chatRouted && path.startsWith('/chat/'))
    return send(200, '<html><app-root></app-root></html>', 'text/html');
  if (path === '/chat/guest/') {
    res.writeHead(307, { Location: site.chatRedirect });
    res.end();
    return;
  }
  if (path === '/chat/guest/verify_captcha_page')
    return send(200, '<html><div class="cf-turnstile"></div></html>', 'text/html; charset=utf-8');
  if (path === '/chat/guest/api/status') {
    const { status, body } = site.chatStatus;
    return send(status, body, body.startsWith('{') ? 'application/json' : 'text/html');
  }
  if (path === '/' && !site.homeShell)
    return send(200, '<html>Welcome to nginx!</html>', 'text/html');
  if (path === '/')
    return send(
      200,
      `<html><head>${homePages++ < site.releaseLiveAfter ? '' : site.releaseLive}</head><app-root></app-root></html>`,
      'text/html'
    );
  if (/^\/(PathwayBrowser\/|content\/detail\/|$)/.test(path))
    return send(200, '<html><app-root></app-root></html>', 'text/html');
  const routes: Record<string, string> = {
    '/ContentService/data/database/version': site.contentRelease,
    '/ContentService/data/database/name': site.databaseName,
    '/AnalysisService/database/version': site.analysisRelease,
    '/AnalysisService/database/name': site.databaseName,
    '/download/current/ReactomePathways.txt': site.current,
    '/download/99/ReactomePathways.txt': site.numbered,
  };
  const known = routes[path];
  if (known !== undefined) return send(200, known);
  if (path.startsWith('/ContentService/search/query?'))
    return send(200, JSON.stringify({ results: [{}], numberOfMatches: 5 }), 'application/json');
  if (req.method === 'POST' && path.startsWith('/AnalysisService/identifiers/projection?')) {
    req.resume();
    req.on('end', () =>
      send(
        200,
        JSON.stringify({
          pathwaysFound: site.pathwaysFound,
          summary: {
            token: 'x',
            interactors: site.interactors && path.includes('interactors=true'),
          },
        }),
        'application/json'
      )
    );
    return;
  }
  send(404, 'not found');
}

let server: Server;
let port = 0;
/** The same stand-in over TLS, with a certificate made here that nothing trusts. */
let tls: Server | undefined;
let tlsPort = 0;
const keys = mkdtempSync(join(tmpdir(), 'smoke-tls-'));
beforeAll(async () => {
  server = createServer(answer);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
  execFileSync(
    'openssl',
    [
      ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1'],
      ...['-subj', `/CN=${NAME}`, '-addext', `subjectAltName=DNS:${NAME},IP:127.0.0.1`],
      ...['-keyout', join(keys, 'key.pem'), '-out', join(keys, 'cert.pem')],
    ],
    { stdio: 'ignore' }
  );
  const secure = createTlsServer(
    { key: readFileSync(join(keys, 'key.pem')), cert: readFileSync(join(keys, 'cert.pem')) },
    answer
  );
  tls = secure;
  await new Promise<void>((resolve) => secure.listen(0, '127.0.0.1', resolve));
  tlsPort = (secure.address() as AddressInfo).port;
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  const started = tls;
  if (started) await new Promise<void>((resolve) => started.close(() => resolve()));
  rmSync(keys, { recursive: true, force: true });
});

/** The script run against the stand-in, asynchronously: the stand-in answers from this process. */
function smoke(
  changes: Partial<Site> = {},
  // The wait for the day short: a case where it never appears would wait the minute.
  env: Record<string, string> = { SITE_ADDRESS: '127.0.0.1', SMOKE_LIVE_WAIT_MS: '600' },
  base = `http://${NAME}:${port}`,
  more: string[] = []
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  site = { ...RIGHT, ...changes };
  homePages = 0;
  asked.length = 0;
  gsaAgents.length = 0;
  const child = spawn(
    process.execPath,
    [join(__dirname, 'smoke.ts'), '--base', base, '--release', '99', ...more],
    {
      env: { PATH: process.env['PATH'] ?? '', ...env },
    }
  );
  // A run that hangs is ended before the case's own time is up.
  const hung = setTimeout(() => child.kill(), 45_000);
  child.on('close', () => clearTimeout(hung));
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  return new Promise((resolve) =>
    child.on('close', (status) => resolve({ status, stdout, stderr }))
  );
}

/** The run on the release server's own site, where the chat's checks gate. */
const onReleaseServer = (changes: Partial<Site>) =>
  smoke(changes, undefined, undefined, ['--target', 'release-server']);

/** The names of the checks the run failed, from its last line. */
const failedIn = (stderr: string) =>
  /smoke: \d+ failed: (.*)$/m.exec(stderr)?.[1]?.split('; ') ?? [];

describe('the smoke tests', () => {
  it('pass against a site serving the release, asked under its own name', async () => {
    const { status, stdout, stderr } = await smoke();
    expect(status, stdout + stderr).toBe(0);
    expect(stdout).toMatch(/smoke: all 14 passed/);
    // The three analyses, and ReactomeGSA's three posts: on every target now.
    expect(asked.filter((line) => line.startsWith('POST'))).toHaveLength(6);
    expect(asked).toContain(
      'POST /AnalysisService/identifiers/projection?pageSize=1&page=1&interactors=true'
    );
  });

  it('fail on the previous release, naming the checks', async () => {
    const { status, stdout, stderr } = await smoke({ contentRelease: '98' });
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['content service release', 'database agreement']);
    expect(stdout).toMatch(/FAIL {2}content service release: it serves 98, not 99/);
  });

  it('fail when /download/current/ serves another file than the release’s folder', async () => {
    const { status, stdout, stderr } = await smoke({ current: PATHWAYS_98 });
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['download current']);
    expect(stdout).toMatch(/\/download\/current\/ReactomePathways\.txt is not release 99's/);
  });

  it('follow /download/ redirecting to the download site, as the release server does', async () => {
    const env = { SITE_ADDRESS: '127.0.0.1', DOWNLOAD_SITE: `http://127.0.0.1:${port}` };
    const { status, stderr } = await smoke({ downloadRedirect: 'local' }, env);
    expect(failedIn(stderr)).toEqual([]);
    expect(status).toBe(0);
    // Followed, and the file it gives still checked against the release's.
    const stale = await smoke({ downloadRedirect: 'local', current: PATHWAYS_98 }, env);
    expect(failedIn(stale.stderr)).toEqual(['download current']);
  });

  it('fail when the download site lacks the release’s folders, its two 404s alike', async () => {
    const env = { SITE_ADDRESS: '127.0.0.1', DOWNLOAD_SITE: `http://127.0.0.1:${port}` };
    const { status, stdout, stderr } = await smoke(
      { downloadRedirect: 'local', downloadMissing: true },
      env
    );
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['download current']);
    expect(stdout).toMatch(/\/staged\/ReactomePathways\.txt, which answered 404/);
  });

  it('fail when the release’s file is empty, or not a list of pathways, both paths alike', async () => {
    const empty = await smoke({ current: '', numbered: '' });
    expect(failedIn(empty.stderr)).toEqual(['download current']);
    expect(empty.stdout).toMatch(/\/download\/99\/ReactomePathways\.txt is empty/);
    const page = '<html><app-root></app-root></html>';
    const shell = await smoke({ current: page, numbered: page });
    expect(failedIn(shell.stderr)).toEqual(['download current']);
    expect(shell.stdout).toMatch(/ReactomePathways\.txt is not a list of pathways/);
  });

  it('say the edge blocked /download/, not what it answered', async () => {
    const { status, stdout, stderr } = await smoke({ downloadEdge: true });
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['download current']);
    expect(stdout).toMatch(/FAIL {2}download current: This run was blocked by the site's edge/);
  });

  it('fail when the home page is not the site’s own', async () => {
    const { status, stdout, stderr } = await smoke({ homeShell: false });
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['home page']);
    expect(stdout).toMatch(/FAIL {2}home page: \/ is not the site's page/);
  });

  it('fail when /download/ redirects anywhere but the download site', async () => {
    const { status, stdout, stderr } = await smoke({
      downloadRedirect: 'http://elsewhere.example',
    });
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['download current']);
    expect(stdout).toMatch(/redirects to http:\/\/elsewhere\.example, not the download site/);
  });

  it('fail when an analysis finds no identifiers', async () => {
    const { status, stderr } = await smoke({ pathwaysFound: 0 });
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual([
      'analysis, UniProt example',
      'analysis, microarray example',
      'analysis, with interactors',
    ]);
  });

  it('fail when the analysis service reads another release than the content service', async () => {
    const { status, stdout, stderr } = await smoke({ analysisRelease: '98' });
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['database agreement']);
    expect(stdout).toMatch(/content service reads graph\.db 99, the analysis service graph\.db 98/);
  });

  it('fail when both services name no database', async () => {
    const { status, stdout, stderr } = await smoke({ databaseName: '' });
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['database agreement']);
    expect(stdout).toMatch(/the content service names no database/);
  });

  it('say the edge blocked them, rather than what they expected', async () => {
    const { status, stdout } = await smoke({ edge: true });
    expect(status).toBe(1);
    expect(stdout).toMatch(/FAIL {2}home page: This run was blocked by the site's edge/);
  });

  it('fail when the pathway is not the one asked for', async () => {
    const { status, stdout, stderr } = await smoke({ pathway: 'Something else' });
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['pathway page']);
    expect(stdout).toMatch(/R-HSA-109581 is Something else, not Apoptosis/);
  });

  it('fail when the analysis with interactors ran without them', async () => {
    const { status, stderr } = await smoke({ interactors: false });
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['analysis, with interactors']);
  });

  it('check the chat’s page, following its human check’s redirect within the chat', async () => {
    const { status, stdout, stderr } = await smoke();
    expect(status, stdout + stderr).toBe(0);
    expect(asked).toEqual(
      expect.arrayContaining([
        'GET /chat/guest/',
        'GET /chat/guest/verify_captcha_page',
        'GET /chat/guest/api/status',
      ])
    );
  });

  it('on the release server, fail when the chat redirects outside the chat', async () => {
    for (const away of [`https://${NAME}/elsewhere/`, 'https://elsewhere.example/chat/guest/']) {
      const { status, stdout, stderr } = await onReleaseServer({ chatRedirect: away });
      expect([away, status]).toEqual([away, 1]);
      expect(failedIn(stderr)).toEqual(['React-to-Me, the chat']);
      expect(stdout).toContain(`/chat/guest/ redirects to ${away}, outside the chat`);
    }
  });

  it('on the release server, fail when the chat serves another release’s embeddings', async () => {
    const { status, stdout, stderr } = await onReleaseServer({
      chatStatus: chatStatus({ release: 98, documents: 123456 }),
    });
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['React-to-Me’s embeddings']);
    expect(stdout).toMatch(/the chat serves release 98's embeddings, not 99/);
  });

  it('on the release server, fail when the chat’s embeddings hold no documents', async () => {
    const { status, stdout, stderr } = await onReleaseServer({
      chatStatus: chatStatus({ release: 99, documents: 0 }),
    });
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['React-to-Me’s embeddings']);
    expect(stdout).toMatch(/the chat's reactome embeddings hold no documents/);
  });

  it('on the release server, fail when the chat’s status answers 503, saying why', async () => {
    const missing = await onReleaseServer({
      chatStatus: chatStatus({ release: 99, error: 'missing' }, 503),
    });
    expect(missing.status).toBe(1);
    expect(failedIn(missing.stderr)).toEqual(['React-to-Me’s embeddings']);
    expect(missing.stdout).toMatch(/the chat's status answered 503: reactome bundle missing/);
    // As the chat answers with no bundle installed at all.
    const none = await onReleaseServer({
      chatStatus: { status: 503, body: JSON.stringify({ embeddings: {} }) },
    });
    expect(none.stdout).toMatch(/the chat's status answered 503: no reactome bundle/);
  });

  it('on the release server, fail when the User Guide’s bundle cannot be read, whatever its release', async () => {
    const older = await onReleaseServer({
      chatStatus: chatStatus({ release: 99, documents: 1 }, 200, { release: 90 }),
    });
    expect(older.status, older.stdout).toBe(0);
    const { status, stdout, stderr } = await onReleaseServer({
      chatStatus: chatStatus({ release: 99, documents: 1 }, 200, {
        documents: undefined,
        error: 'unreadable',
      }),
    });
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['React-to-Me’s embeddings']);
    expect(stdout).toMatch(/the chat's userguide bundle reports "unreadable"/);
  });

  it('on the release server, fail when the chat has no status address, as an image older than it', async () => {
    const missing = await onReleaseServer({ chatStatus: { status: 404, body: 'Not Found' } });
    expect(missing.status).toBe(1);
    expect(failedIn(missing.stderr)).toEqual(['React-to-Me’s embeddings']);
    expect(missing.stdout).toMatch(
      /\/chat\/guest\/api\/status answered 404: a chat image without its status address/
    );
    // What such an image answers in fact: its own page, for any address it lacks.
    const page = await onReleaseServer({
      chatStatus: { status: 200, body: '<!DOCTYPE html><title>React-to-Me</title>' },
    });
    expect(failedIn(page.stderr)).toEqual(['React-to-Me’s embeddings']);
    expect(page.stdout).toMatch(/answered 200 without JSON: a chat image without its status/);
  });

  it('on the release server, fail when /chat/ is not sent to the chat, and the site’s own page answers', async () => {
    const { status, stdout, stderr } = await onReleaseServer({ chatRouted: false });
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['React-to-Me, the chat', 'React-to-Me’s embeddings']);
    expect(stdout).toMatch(/\/chat\/guest\/ is the site's page, not the chat's/);
  });

  it('on the release server, pass a chat serving the release', async () => {
    const { status, stdout, stderr } = await onReleaseServer({});
    expect(status, stdout + stderr).toBe(0);
    expect(stdout).toMatch(/smoke: all 13 passed/);
  });

  for (const target of ['production', 'dev']) {
    it(`on ${target}, only warn of the chat, failing nothing`, async () => {
      const { status, stdout, stderr } = await smoke(
        { chatStatus: chatStatus({ release: 98, documents: 123456 }) },
        undefined,
        undefined,
        ['--target', target]
      );
      expect(status, stdout + stderr).toBe(0);
      expect(stdout).toMatch(
        /\n {2}WARN {2}React-to-Me’s embeddings: the chat serves release 98's embeddings, not 99\n/
      );
      expect(stdout).toMatch(/smoke: \d+ passed, 1 only warned: React-to-Me’s embeddings$/m);
      // And without a target, as production.
      if (target === 'production') {
        const plain = await smoke({ chatRouted: false });
        expect(plain.status, plain.stdout).toBe(0);
        expect(plain.stdout).toMatch(
          /WARN {2}React-to-Me, the chat: \/chat\/guest\/ is the site's page/
        );
      }
    });
  }

  it('skip the certificate check with SITE_ADDRESS only', async () => {
    const mapped = await smoke({}, { SITE_ADDRESS: '127.0.0.1' }, `https://${NAME}:${tlsPort}`);
    expect(mapped.status, mapped.stdout).toBe(0);
    // Without SITE_ADDRESS the certificate is checked, and one nothing trusts is
    // refused; by address, so no name is resolved (the certificate names it too).
    const named = await smoke({}, {}, `https://127.0.0.1:${tlsPort}`);
    expect(named.status).toBe(1);
    expect(named.stdout).toMatch(/FAIL {2}home page: .*self-signed certificate/);
    // A refused certificate is that check's failure, not an unreachable site: the
    // rest are tried.
    expect(named.stdout).not.toMatch(/not tried/);
    expect(asked).toEqual([]);
  });

  it('give an answer that trickles in its time, not the whole run', async () => {
    const started = performance.now();
    const { status, stdout } = await smoke(
      { slow: true },
      { SITE_ADDRESS: '127.0.0.1', SMOKE_REQUEST_MS: '1000' }
    );
    expect(status).toBe(1);
    expect(stdout).toMatch(/FAIL {2}home page: no whole answer in 1 s/);
    expect(stdout).toMatch(/FAIL {2}search: not tried, the site could not be reached/);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it('try nothing more when the site cannot be reached', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const dead = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const { status, stdout, stderr } = await smoke(
      {},
      { SITE_ADDRESS: '127.0.0.1' },
      `http://${NAME}:${dead}`
    );
    expect(status).toBe(1);
    expect(failedIn(stderr)).toHaveLength(14);
    expect(stdout).toMatch(/FAIL {2}home page: .*ECONNREFUSED/);
    expect(stdout.match(/not tried/g)).toHaveLength(13);
  });

  it('refuse a setting that is not a time, an unknown option, and an option without its value', async () => {
    expect((await smoke({}, { SITE_ADDRESS: '127.0.0.1', SMOKE_REQUEST_MS: '-1' })).status).toBe(2);
    // Beyond what a timer holds: it would fire at once.
    expect(
      (await smoke({}, { SITE_ADDRESS: '127.0.0.1', SMOKE_RUN_MS: '2147483648' })).status
    ).toBe(2);
    for (const args of [
      ['--base', `http://${NAME}:${port}`, '--release', '99', '--verbose', 'x'],
      ['--base', '--release', '99'],
      ['--base', `http://${NAME}:${port}`, '--release', '99', '--release', '98'],
    ]) {
      const child = spawn(process.execPath, [join(__dirname, 'smoke.ts'), ...args]);
      expect(await new Promise((resolve) => child.on('close', resolve)), args.join(' ')).toBe(2);
    }
  });

  it('on dev, send ReactomeGSA’s four calls as its workers do, and pass', async () => {
    const { status, stdout, stderr } = await smoke({}, undefined, undefined, ['--target', 'dev']);
    expect(status, stdout + stderr).toBe(0);
    expect(stdout).toMatch(/smoke: all 14 passed/);
    // Each of the four, not only the first, with a Python client's user agent.
    expect(gsaAgents.filter((line) => /python-requests\/\S+$/.test(line))).toEqual([
      'POST /AnalysisService/identifiers/projection python-requests/2.32.3',
      'POST /AnalysisService/mapping/projection/ python-requests/2.32.3',
      'GET /AnalysisService/download/x/result.json python-requests/2.32.3',
      'POST /AnalysisService/import/form python-requests/2.32.3',
    ]);
    for (const call of [
      'POST /AnalysisService/mapping/projection/',
      'GET /AnalysisService/download/x/result.json',
      'POST /AnalysisService/import/form',
    ])
      expect(asked).toContain(call);
    // The delivered result, read back as the site reads it.
    expect(asked).toContain('GET /AnalysisService/token/y?pageSize=1&page=1');
  });

  it('fail when the delivered result cannot be read back (#1462)', async () => {
    const { status, stdout, stderr } = await smoke({ gsaUnreadable: true }, undefined, undefined, [
      '--target',
      'dev',
    ]);
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['ReactomeGSA’s calls, as its workers send them']);
    expect(stdout).toMatch(/token\/y\?pageSize=1&page=1 answered 410/);
  });

  it('fail when the delivered result reads back without its summary', async () => {
    const { status, stdout, stderr } = await smoke({ gsaNoSummary: true }, undefined, undefined, [
      '--target',
      'dev',
    ]);
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['ReactomeGSA’s calls, as its workers send them']);
    expect(stdout).toMatch(/the imported result cannot be read back/);
  });

  it('on dev, fail when the automation rule refuses ReactomeGSA’s user agent', async () => {
    const { status, stdout, stderr } = await smoke({ gsaBlocked: true }, undefined, undefined, [
      '--target',
      'dev',
    ]);
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['ReactomeGSA’s calls, as its workers send them']);
    expect(stdout).toMatch(/identifiers\/projection\?pageSize=1&page=1 answered 403/);
  });

  // ReactomeGSA delivers to the site it is asked for (#1462): the release
  // server's results there, production's to production.
  it('on the release server, send them too, and fail when refused', async () => {
    const { status, stderr } = await smoke({ gsaBlocked: true }, undefined, undefined, [
      '--target',
      'release-server',
    ]);
    expect(status).toBe(1);
    expect(failedIn(stderr)).toContain('ReactomeGSA’s calls, as its workers send them');
  });

  it('on production, send them too, and only warn when refused: never a rollback', async () => {
    const { status, stdout } = await smoke({ gsaBlocked: true }, undefined, undefined, [
      '--target',
      'production',
    ]);
    expect(status, stdout).toBe(0);
    expect(stdout).toMatch(/WARN {2}ReactomeGSA’s calls, as its workers send them/);
    expect(asked).toContain('POST /AnalysisService/identifiers/projection?pageSize=1&page=1');
  });

  // The day the release went live (specs/035 T084): the switch just ran, so the home
  // page must carry it, for the release served. Not on the release server, which no
  // switch moves; only a warning on production, where a failure rolls back.
  const LIVE_CHECK = 'the day the release went live';
  it('on dev, wait for the day while content-node comes back, as after a switch', async () => {
    const { status, stdout, stderr } = await smoke(
      { releaseLiveAfter: 3 },
      { SITE_ADDRESS: '127.0.0.1', SMOKE_LIVE_WAIT_MS: '5000' },
      undefined,
      ['--target', 'dev']
    );
    expect(status, stdout + stderr).toBe(0);
    expect(stdout).toMatch(/smoke: all 14 passed/);
    expect(homePages).toBeGreaterThan(3);
  });

  it('on dev, fail when the home page carries no day it went live, or another release’s', async () => {
    for (const releaseLive of [
      '',
      '<script>window.__RELEASE_LIVE={"release":"98","date":"2026-09-18"};</script>',
      '<script>window.__RELEASE_LIVE={"release":"99","date":"18 Dec"};</script>',
    ]) {
      const { status, stdout, stderr } = await smoke({ releaseLive }, undefined, undefined, [
        '--target',
        'dev',
      ]);
      expect([releaseLive, status], stdout).toEqual([releaseLive, 1]);
      expect(failedIn(stderr)).toEqual([LIVE_CHECK]);
    }
  });

  it('on production, only warn without it; on the release server, not ask', async () => {
    const production = await smoke({ releaseLive: '' }, undefined, undefined, [
      '--target',
      'production',
    ]);
    expect(production.status, production.stdout).toBe(0);
    expect(production.stdout).toMatch(new RegExp(`WARN {2}${LIVE_CHECK}`));
    const server = await onReleaseServer({ releaseLive: '' });
    expect(server.stdout).not.toContain(LIVE_CHECK);
  });

  it('refuse a target that is neither dev nor production', async () => {
    expect((await smoke({}, undefined, undefined, ['--target', 'beta'])).status).toBe(2);
  });

  it('refuse a SITE_ADDRESS that is not an address, and a missing release', async () => {
    expect((await smoke({}, { SITE_ADDRESS: 'origin.example' })).status).toBe(2);
    const child = spawn(process.execPath, [
      join(__dirname, 'smoke.ts'),
      '--base',
      'http://x.example',
    ]);
    const status = await new Promise((resolve) => child.on('close', resolve));
    expect(status).toBe(2);
  });
});
