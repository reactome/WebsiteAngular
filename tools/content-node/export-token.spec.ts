// @vitest-environment node
//
// A figure drawn with an analysis token whose result cannot be read
// (/exporter/diagram/, /exporter/voronoi/): the render service fails it,
// naming why but not which (research D24), and node answers the status that
// says what is wrong with the token -- 400, 404 or 410 -- where Java answered
// 500 (decided 17 Dec 2026; the declared differences). A stand-in graph, a
// stand-in render service that fails every figure, and a stand-in
// AnalysisService that knows the tokens below.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./graph.ts', () => ({
  read: async (cypher: string, params: { stId?: string; value?: string } = {}) => {
    if (cypher.includes('hasEHLD')) return [{ ehld: false }];
    if (cypher.includes('{taxId: $value}'))
      return params.value === '9606' ? [{ taxId: '9606' }] : [];
    if (params.stId === 'R-HSA-109606')
      return [{ diagramStId: 'R-HSA-109606', events: [], width: 1, height: 1, level: 1 }];
    return [];
  },
  configured: () => true,
  close: async () => {},
  envSetting: () => '',
}));

const base64 = (name: string) => Buffer.from(name).toString('base64');
/** Tokens the stand-in AnalysisService holds, no longer holds, and does not know. */
const HELD = base64('20261216000000_1');
const GONE = base64('20261216000000_2');
const UNKNOWN = base64('20200101000000_3');
const GONE_REASON =
  'the analysis result is gone: a release removed it, or it was never on this server';
const UNREAD_REASON = 'the analysis result could not be read';

/** Why the render service fails the next figure. */
let renderReason = GONE_REASON;
/** What the stand-in AnalysisService was asked for. */
const analysisAsked: (string | undefined)[] = [];
let renderer: Server;
let analysis: Server;
let base: string;
let server: Server;
const listen = async (one: Server) => {
  await new Promise<void>((resolve) => one.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(one.address() as AddressInfo).port}`;
};
beforeAll(async () => {
  renderer = createServer((_request, response) => {
    response.writeHead(500, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ error: renderReason }));
  });
  analysis = createServer((request, response) => {
    analysisAsked.push(request.url);
    const answer = (code: number, body: unknown) => {
      response.writeHead(code, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    const url = String(request.url);
    if (url === `/AnalysisService/token/${encodeURIComponent(HELD)}/resources`)
      return answer(200, []);
    if (url === `/AnalysisService/token/${encodeURIComponent(GONE)}/resources`)
      return answer(410, { code: 410, reason: 'Gone', messages: [] });
    return answer(404, { code: 404, reason: 'Not Found', messages: [] });
  });
  process.env['RENDER_SERVICE_URL'] = await listen(renderer);
  process.env['ANALYSIS_SERVICE'] = await listen(analysis);
  const { app } = await import('./server.ts');
  await new Promise<void>((resolve) => {
    server = app().listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  for (const one of [server, renderer, analysis])
    await new Promise<void>((resolve) => one.close(() => resolve()));
});
beforeEach(() => {
  renderReason = GONE_REASON;
  analysisAsked.length = 0;
});

/** Status, code, reason and messages: Java's error envelope. */
const envelope = async (path: string) => {
  const response = await fetch(`${base}/ContentService/exporter/${path}`);
  const body = (await response.json()) as { code: number; reason: string; messages: string[] };
  return [response.status, body.code, body.reason, body.messages];
};

for (const figure of ['diagram/R-HSA-109606.png', 'voronoi/9606.png'])
  describe(`/exporter/${figure} with a token the renderer could not draw with`, () => {
    it('is the 410 for a token the AnalysisService no longer holds, naming why as before', async () => {
      expect(await envelope(`${figure}?token=${encodeURIComponent(GONE)}`)).toEqual([
        410,
        410,
        'GONE',
        [GONE_REASON],
      ]);
      expect(analysisAsked).toEqual([
        `/AnalysisService/token/${encodeURIComponent(GONE)}/resources`,
      ]);
    });

    it('is the 404 for one it does not know', async () => {
      expect(await envelope(`${figure}?token=${encodeURIComponent(UNKNOWN)}`)).toEqual([
        404,
        404,
        'NOT_FOUND',
        [GONE_REASON],
      ]);
    });

    it('is the 400 for one Java cannot decode, without asking', async () => {
      renderReason = UNREAD_REASON;
      expect(await envelope(`${figure}?token=%25`)).toEqual([
        400,
        400,
        'BAD_REQUEST',
        [UNREAD_REASON],
      ]);
      expect(analysisAsked).toEqual([]);
    });

    it("stays the 500 when the token is held, when there is none or an empty one, and when the AnalysisService can't say", async () => {
      renderReason = UNREAD_REASON;
      const failed = [500, 500, 'INTERNAL_SERVER_ERROR', [UNREAD_REASON]];
      expect(await envelope(`${figure}?token=${encodeURIComponent(HELD)}`)).toEqual(failed);
      expect(await envelope(figure)).toEqual(failed);
      // An empty one, which is not drawn with.
      expect(await envelope(`${figure}?token=`)).toEqual(failed);
      const was = process.env['ANALYSIS_SERVICE'];
      process.env['ANALYSIS_SERVICE'] = 'http://127.0.0.1:9';
      try {
        expect(await envelope(`${figure}?token=${encodeURIComponent(GONE)}`)).toEqual(failed);
      } finally {
        process.env['ANALYSIS_SERVICE'] = was;
      }
    });
  });
