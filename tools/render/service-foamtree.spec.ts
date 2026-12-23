/**
 * The service's answer for an overview where the server has the licensed
 * FoamTree (spec 038 T040), through the request handler: what it draws goes
 * through `keep`, and an overview drawn with the public build instead is
 * answered with nothing that lets it stand for the licensed figure later (no
 * validator, kept by no one).
 *
 * The browser and the drawing are stand-ins, so no browser is started; the
 * licensed build is never in this repository, and the file named here is a
 * stand-in too.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { UNLICENSED } from './foamtree.ts';
import type * as RenderCore from './render-core.ts';

/** What the stand-in drawing says of the next figure. */
const next = { problems: [] as string[] };

vi.mock('@playwright/test', () => {
  const page = { on: () => undefined, isClosed: () => false, close: async () => undefined };
  const browser = {
    isConnected: () => true,
    on: () => undefined,
    newPage: async () => page,
    newContext: async () => ({ newPage: async () => page, close: async () => undefined }),
  };
  return { chromium: { launch: async () => browser } };
});

vi.mock('./render-core.ts', async (original) => ({
  ...(await original<typeof RenderCore>()),
  render: async () => ({
    bytes: Buffer.from('a figure'),
    state: { ready: true, view: 'reacfoam' },
    problems: [...next.problems],
    movable: false,
  }),
}));

let root: string;
let cache: string;
let server: Server;
let base: string;
const settings = ['RENDER_FOAMTREE', 'RENDER_CACHE', 'RENDER_REUSE'] as const;
const before = Object.fromEntries(settings.map((name) => [name, process.env[name]]));

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'render-service-foamtree-http-'));
  cache = path.join(root, 'cache');
  await writeFile(path.join(root, 'foamtree.js'), 'export class FoamTree {}\n');
  process.env['RENDER_FOAMTREE'] = path.join(root, 'foamtree.js');
  process.env['RENDER_CACHE'] = cache;
  process.env['RENDER_REUSE'] = 'off';
  const { app } = await import('./service.ts');
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('not listening on a port');
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  for (const [name, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await rm(root, { recursive: true, force: true });
});

beforeEach(() => {
  next.problems = [];
});

/** The figures the service has kept. */
const kept = () => (existsSync(cache) ? readdirSync(cache).filter((f) => !f.startsWith('.')) : []);

describe('an overview where the server has the licensed FoamTree', () => {
  it('drawn with the public build, is answered with no validator and kept by no one', async () => {
    next.problems = [`${UNLICENSED}the overview was drawn with the public build`];
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      // The card's spelling is the one the edge would otherwise keep for a release.
      for (const url of ['/render/genome-wide.svg', '/render/genome-wide.png?maxSize=1200']) {
        const response = await fetch(`${base}${url}`);
        expect(response.status, url).toBe(200);
        expect(response.headers.get('etag'), url).toBe(null);
        expect(response.headers.get('cache-control'), url).toBe('no-store');
        expect(response.headers.get('x-render-cache'), url).toBe('miss');
      }
      expect(kept()).toEqual([]);
    } finally {
      said.mockRestore();
    }
  });

  it('drawn with the licensed build, is answered and kept as any figure is', async () => {
    const response = await fetch(`${base}/render/genome-wide.svg?species=10090`);
    expect(response.status).toBe(200);
    const etag = response.headers.get('etag');
    expect(etag).toMatch(/^"[0-9a-f]+"$/);
    expect(response.headers.get('cache-control')).not.toBe('no-store');
    expect(kept()).toHaveLength(1);
    // And stood for by its validator from then on.
    const again = await fetch(`${base}/render/genome-wide.svg?species=10090`, {
      headers: { 'if-none-match': etag ?? '' },
    });
    expect(again.status).toBe(304);
  });
});
