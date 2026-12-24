#!/usr/bin/env node
/**
 * The replay's fixture server (spec 040, contracts/replay-harness.md): what the
 * URL-based operations (`/identifiers/url`, `/mapping/url`, `/import/url`) of
 * the services under test fetch, served on loopback only, so no corpus case
 * reaches any other host.
 *
 * - `GET /inputs/<name>`: a file of `--dir`, as it is (text/plain). A name
 *   that leaves the folder, or names nothing, is 404.
 * - `GET /never`: never answers (the service's 504).
 * - `GET /fail`: 500 (the service's 502).
 * - `GET /missing`, and anything else: 404 (the service's 400).
 *
 * Both services refuse a loopback address unless their test-only allowlist
 * names this server's host; a corpus case runs with it empty to show that.
 *
 * Usage:
 *   node tools/analysis-gateway/replay/fixture-server.ts --port P --dir corpus/inputs/
 * `--port 0` takes a free port. The address it listens on is printed once
 * listening. Exit: 3 usage; 2 it cannot listen.
 */
import { readFile, realpath } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { isEntry } from '../../../scripts/is-entry.mjs';
import { repeated } from './cli.ts';

/** A running fixture server: its origin, and how to stop it. */
export interface FixtureServer {
  origin: string;
  close: () => Promise<void>;
}

/** The file `name` names inside `dir`, or undefined when it names nothing there (a link out included). */
async function inputFile(dir: string, name: string): Promise<string | undefined> {
  try {
    const root = await realpath(dir);
    const file = await realpath(path.join(root, name));
    return file.startsWith(root + path.sep) ? file : undefined;
  } catch {
    return undefined;
  }
}

/** Starts the server on 127.0.0.1 at `port` (0 for a free one), serving `dir`. */
export function startFixtureServer(dir: string, port = 0): Promise<FixtureServer> {
  const server: Server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://fixture.invalid');
    if (req.method !== 'GET') {
      res.writeHead(405).end();
      return;
    }
    if (pathname === '/never') return; // held until the server closes
    if (pathname === '/fail') {
      res.writeHead(500, { 'Content-Type': 'text/plain' }).end('fixture failure');
      return;
    }
    const name = /^\/inputs\/(.+)$/.exec(pathname)?.[1];
    const notFound = () => {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
    };
    let file: string;
    try {
      file = decodeURIComponent(name ?? '');
    } catch {
      file = '';
    }
    if (file === '') {
      notFound();
      return;
    }
    void inputFile(dir, file)
      .then((file) => (file ? readFile(file) : undefined))
      .then(
        (body) => {
          if (!body) notFound();
          else res.writeHead(200, { 'Content-Type': 'text/plain' }).end(body);
        },
        () => notFound()
      );
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      const bound = typeof address === 'object' && address ? address.port : port;
      resolve({
        origin: `http://127.0.0.1:${bound}`,
        close: () =>
          new Promise<void>((done) => {
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}

// Started directly rather than imported by a test (by its real path).
if (isEntry(import.meta.url)) {
  const usage: () => never = () => {
    console.error('usage: fixture-server.ts --port P --dir DIR');
    process.exit(3);
  };
  let parsed;
  try {
    parsed = parseArgs({
      tokens: true,
      options: { port: { type: 'string' }, dir: { type: 'string' } },
    });
  } catch {
    usage();
  }
  if (repeated(parsed.tokens)) usage();
  const { port, dir } = parsed.values;
  if (!dir || port === undefined || !/^\d{1,5}$/.test(port) || Number(port) > 65535) usage();
  startFixtureServer(dir, Number(port)).then(
    ({ origin }) => console.log(`fixture server on ${origin}, serving ${dir}`),
    (error: unknown) => {
      const code = error instanceof Error && 'code' in error ? String(error.code) : 'error';
      console.error(`fixture-server.ts: cannot listen (${code})`);
      process.exit(2);
    }
  );
}
