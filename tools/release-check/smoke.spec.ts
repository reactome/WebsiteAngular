// @vitest-environment node
import { spawn } from 'node:child_process';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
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
  pathwaysFound: number;
  current: string;
  edge: boolean;
}
const RIGHT: Site = {
  contentRelease: '99',
  analysisRelease: '99',
  pathwaysFound: 12,
  current: 'release 99 pathways\n',
  edge: false,
};
let site: Site = RIGHT;
const asked: string[] = [];

function answer(req: IncomingMessage, res: ServerResponse) {
  const path = req.url ?? '';
  asked.push(`${req.method} ${path}`);
  const send = (status: number, body: string, type = 'text/plain') => {
    res.writeHead(status, { 'Content-Type': type });
    res.end(body);
  };
  if (req.headers.host?.split(':')[0] !== NAME) return send(421, 'not this name');
  if (site.edge)
    return res
      .writeHead(403, { Server: 'cloudflare', 'Content-Type': 'text/html' })
      .end('<p>Cloudflare Ray ID: 0</p>');
  if (/^\/(PathwayBrowser\/|content\/detail\/|$)/.test(path))
    return send(200, '<html><app-root></app-root></html>', 'text/html');
  const routes: Record<string, string> = {
    '/ContentService/data/database/version': site.contentRelease,
    '/ContentService/data/database/name': 'graph.db',
    '/AnalysisService/database/version': site.analysisRelease,
    '/AnalysisService/database/name': 'graph.db',
    '/download/current/ReactomePathways.txt': site.current,
    '/download/99/ReactomePathways.txt': RIGHT.current,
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
        JSON.stringify({ pathwaysFound: site.pathwaysFound, summary: { token: 'x' } }),
        'application/json'
      )
    );
    return;
  }
  send(404, 'not found');
}

let server: Server;
let port = 0;
beforeAll(async () => {
  server = createServer(answer);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

/** The script run against the stand-in, asynchronously: the stand-in answers from this process. */
function smoke(
  changes: Partial<Site> = {},
  env: Record<string, string> = { SITE_ADDRESS: '127.0.0.1' }
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  site = { ...RIGHT, ...changes };
  asked.length = 0;
  const child = spawn(
    process.execPath,
    [join(__dirname, 'smoke.ts'), '--base', `http://${NAME}:${port}`, '--release', '99'],
    { env: { PATH: process.env['PATH'] ?? '', ...env } }
  );
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  return new Promise((resolve) =>
    child.on('close', (status) => resolve({ status, stdout, stderr }))
  );
}

/** The names of the checks the run failed, from its last line. */
const failedIn = (stderr: string) =>
  /smoke: \d+ failed: (.*)$/m.exec(stderr)?.[1]?.split('; ') ?? [];

describe('the smoke tests', () => {
  it('pass against a site serving the release, asked under its own name', async () => {
    const { status, stdout, stderr } = await smoke();
    expect(status, stdout + stderr).toBe(0);
    expect(stdout).toMatch(/smoke: all 10 passed/);
    expect(asked.filter((line) => line.startsWith('POST'))).toHaveLength(3);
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
    const { status, stdout, stderr } = await smoke({ current: 'release 98 pathways\n' });
    expect(status).toBe(1);
    expect(failedIn(stderr)).toEqual(['download current']);
    expect(stdout).toMatch(/\/download\/current\/ReactomePathways\.txt is not release 99's/);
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

  it('say the edge blocked them, rather than what they expected', async () => {
    const { status, stdout } = await smoke({ edge: true });
    expect(status).toBe(1);
    expect(stdout).toMatch(/FAIL {2}home page: This run was blocked by the site's edge/);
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
