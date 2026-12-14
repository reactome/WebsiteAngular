// An icon's PNG, drawn by the render service from the release's SVG
// (tools/render/icon.ts). The service is started from this tree with the
// release's files read from a folder of fixture icons, and a stand-in content
// service saying which release that is: nothing outside this machine is asked,
// so it runs in CI as it does here.
import { expect, test, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

// __dirname, not import.meta: the e2e specs load as CommonJS.
const ROOT = path.join(__dirname, '..');

let release: Server;
let service: ChildProcess | undefined;
let cache: string;
let base: string;

/** A port free on loopback now. */
const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(60_000);
  // The content service, as far as the service asks it: which release it serves.
  release = createServer((request, response) => {
    if (request.url === '/ContentService/data/database/version') {
      response.end('99');
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise<void>((resolve) => release.listen(0, '127.0.0.1', resolve));
  const address = release.address();
  const releasePort = typeof address === 'object' && address ? address.port : 0;

  cache = mkdtempSync(path.join(tmpdir(), 'icon-png-'));
  const port = await freePort();
  service = spawn(process.execPath, ['tools/render/service.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      RENDER_PORT: String(port),
      RENDER_HOST: '127.0.0.1',
      RENDER_BASE: `http://127.0.0.1:${releasePort}`,
      RENDER_CACHE: cache,
      RENDER_FILES: path.join(ROOT, 'tools/render/fixtures/icons'),
    },
    stdio: 'ignore',
  });
  base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  for (;;) {
    const up = await fetch(`${base}/health`).then(
      (response) => response.ok,
      () => false
    );
    if (up) break;
    if (Date.now() > deadline) throw new Error('the render service did not start');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
});

test.afterAll(async () => {
  const running = service;
  if (running?.exitCode === null) {
    const exited = new Promise<boolean>((resolve) => running.once('exit', () => resolve(true)));
    running.kill('SIGTERM');
    const stopped = await Promise.race([
      exited,
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 10_000)),
    ]);
    if (!stopped) running.kill('SIGKILL');
  }
  await new Promise((resolve) => release.close(resolve));
  rmSync(cache, { recursive: true, force: true });
});

/** A PNG's width and height, from its header. */
function pngDimensions(bytes: Buffer) {
  expect(bytes.subarray(0, 8).toString('hex'), 'a PNG signature').toBe('89504e470d0a1a0a');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** The RGBA of the PNG at each point, as a browser decodes it. */
async function pixels(page: Page, bytes: Buffer, points: [number, number][]) {
  return page.evaluate(
    async ({ source, at }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${source}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2d context');
      context.drawImage(image, 0, 0);
      return at.map(([x, y]) => Array.from(context.getImageData(x, y, 1, 1).data));
    },
    { source: bytes.toString('base64'), at: points }
  );
}

test('draws an icon 256 pixels tall by default, as the icon is drawn', async ({ page }) => {
  const response = await fetch(`${base}/render/icon/R-ICO-000001.png`);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/png');
  expect(response.headers.get('x-render-cache')).toBe('miss');
  expect(response.headers.get('cache-control')).toBe('public, max-age=3600');
  expect(response.headers.get('content-disposition')).toBe('inline; filename="R-ICO-000001.png"');
  const bytes = Buffer.from(await response.arrayBuffer());
  // 36 by 24 in the file.
  expect(pngDimensions(bytes)).toEqual({ width: 384, height: 256 });
  const [corner, circle, square] = await pixels(page, bytes, [
    [1, 1],
    [117, 128],
    [267, 128],
  ]);
  // A transparent background, the white circle, the purple square: the
  // picture, not an empty or a clipped canvas.
  expect(corner?.[3]).toBe(0);
  expect(circle).toEqual([255, 255, 255, 255]);
  expect(square).toEqual([0x33, 0x2c, 0x9a, 255]);
});

test('draws it at the height asked for, and answers it from the cache after', async () => {
  const response = await fetch(`${base}/render/icon/R-ICO-000001.png?height=1024`);
  expect(response.status).toBe(200);
  expect(pngDimensions(Buffer.from(await response.arrayBuffer()))).toEqual({
    width: 1536,
    height: 1024,
  });
  const again = await fetch(`${base}/render/icon/R-ICO-000001.png?height=1024`);
  expect(again.headers.get('x-render-cache')).toBe('hit');
  const etag = again.headers.get('etag');
  expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
  const unchanged = await fetch(`${base}/render/icon/R-ICO-000001.png?height=1024`, {
    headers: { 'If-None-Match': etag ?? '' },
  });
  expect(unchanged.status).toBe(304);
});

test('scales an icon whose file has no viewBox, rather than framing it larger', async ({
  page,
}) => {
  const response = await fetch(`${base}/render/icon/R-ICO-000002.png`);
  const bytes = Buffer.from(await response.arrayBuffer());
  // 48 by 16 in the file.
  expect(pngDimensions(bytes)).toEqual({ width: 768, height: 256 });
  // The arrowhead, at the far end: unscaled, the drawing would sit in the top
  // left corner and this would be empty.
  const [head] = await pixels(page, bytes, [[700, 128]]);
  expect(head).toEqual([0x00, 0x52, 0xaf, 255]);
});

test('answers an icon the release does not have, and a height out of bounds, in JSON', async () => {
  const missing = await fetch(`${base}/render/icon/R-ICO-999999.png`);
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ error: 'no such icon: R-ICO-999999' });
  const tall = await fetch(`${base}/render/icon/R-ICO-000001.png?height=5000`);
  expect(tall.status).toBe(400);
  expect(((await tall.json()) as { error: string }).error).toContain('between 16 and 2048');
});
