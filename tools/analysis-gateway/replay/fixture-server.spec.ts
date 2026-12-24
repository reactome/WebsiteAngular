// @vitest-environment node
//
// The replay's fixture server (spec 040 T005): what the URL operations fetch,
// on loopback only, and the answers that make a service's 504, 502 and 400.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type FixtureServer, startFixtureServer } from './fixture-server.ts';

let scratch: string;
let server: FixtureServer;

beforeAll(async () => {
  scratch = mkdtempSync(path.join(tmpdir(), 'fixture-'));
  mkdirSync(path.join(scratch, 'inputs'));
  writeFileSync(path.join(scratch, 'inputs', 'ids.txt'), 'P35052\nP78333\n');
  writeFileSync(path.join(scratch, 'outside.txt'), 'not an input');
  symlinkSync(path.join(scratch, 'outside.txt'), path.join(scratch, 'inputs', 'link.txt'));
  server = await startFixtureServer(path.join(scratch, 'inputs'));
});
afterAll(async () => {
  await server.close();
  rmSync(scratch, { recursive: true, force: true });
});

/** One answer's status and body, or `silent` when none came within `wait` ms. */
function ask(
  at: string,
  method = 'GET',
  wait = 2000
): Promise<{ status: number; body: string } | 'silent'> {
  return new Promise((resolve, reject) => {
    const req = request(`${server.origin}${at}`, { method }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
      );
    });
    req.setTimeout(wait, () => {
      req.destroy();
      resolve('silent');
    });
    req.on('error', reject);
    req.end();
  });
}

describe('the fixture server', () => {
  it('listens on loopback only', () => {
    expect(server.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it('serves an input as it is', async () => {
    expect(await ask('/inputs/ids.txt')).toEqual({ status: 200, body: 'P35052\nP78333\n' });
  });

  it('answers 404 for a name outside its folder, a link out of it, or nothing', async () => {
    for (const at of [
      '/inputs/../outside.txt',
      '/inputs/%2e%2e%2foutside.txt',
      '/inputs/link.txt',
      '/inputs/none.txt',
      '/inputs/%E0%A4%A',
      '/missing',
    ]) {
      const answer = await ask(at);
      expect(answer === 'silent' ? 'silent' : answer.status, at).toBe(404);
    }
  });

  it('answers 500 at /fail, never at /never, and 405 to anything but GET', async () => {
    expect(await ask('/fail')).toMatchObject({ status: 500 });
    expect(await ask('/never', 'GET', 300)).toBe('silent');
    expect(await ask('/inputs/ids.txt', 'POST')).toMatchObject({ status: 405 });
  });
});
