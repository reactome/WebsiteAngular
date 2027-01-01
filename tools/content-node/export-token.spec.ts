// @vitest-environment node
//
// A figure drawn with an analysis token whose result cannot be read
// (/exporter/diagram/, /exporter/voronoi/): the render page fails it, naming
// why but not which (research D24), and node answers the status that says
// what is wrong with the token -- 400, 404 or 410, or 502 or 504 for an
// AnalysisService that could not answer -- where Java answered 500 (decided
// 17 Dec 2026; the declared differences). The render service's other
// refusals and failures stay the 500, whatever the token. A stand-in graph, a
// stand-in render service that fails every figure as told, and a stand-in
// AnalysisService that knows the tokens below.
import { readFileSync } from 'node:fs';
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
/** One whose 404 is not the AnalysisService's envelope: not its answer about the token. */
const BARE = base64('20261216000000_4');
/** One the AnalysisService fails on, its own 500. */
const FAILING = base64('20261216000000_5');
const GONE_REASON =
  'the analysis result is gone: a release removed it, or it was never on this server';
const UNREAD_REASON = 'the analysis result could not be read';

/** Why, and with what status, the render service fails the next figure. */
let renderReason = GONE_REASON;
let renderStatus = 500;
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
  renderer = createServer((request, response) => {
    // 0: the connection dropped, a render service gone; -1: no answer at all;
    // -2: a figure begun and never finished, its body still being read; -3: a
    // figure begun and broken off, the render service gone partway.
    if (renderStatus === 0) return void request.socket.destroy();
    if (renderStatus === -1) return;
    if (renderStatus === -2) {
      response.writeHead(200, { 'Content-Type': 'image/png' });
      return void response.write('\x89PNG');
    }
    if (renderStatus === -3) {
      response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': '1000' });
      return void response.write('\x89PNG', () => request.socket.destroy());
    }
    response.writeHead(renderStatus, { 'Content-Type': 'application/json' });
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
    if (url === `/AnalysisService/token/${encodeURIComponent(BARE)}/resources`)
      return answer(404, { status: 404, error: 'Not Found' });
    if (url === `/AnalysisService/token/${encodeURIComponent(FAILING)}/resources`)
      return answer(500, { code: 500, reason: 'Internal Server Error', messages: [] });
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
  renderStatus = 500;
  analysisAsked.length = 0;
});

describe("the render page's reasons", () => {
  it('are the ones node reads', async () => {
    const { ANALYSIS_REASONS } = await import('./exporters-endpoints.ts');
    const page = readFileSync(
      new URL('../../projects/pathway-browser/src/app/render/render.component.ts', import.meta.url),
      'utf8'
    );
    expect([GONE_REASON, UNREAD_REASON]).toEqual([ANALYSIS_REASONS.gone, ANALYSIS_REASONS.unread]);
    for (const reason of [GONE_REASON, UNREAD_REASON]) expect(page).toContain(`'${reason}'`);
  });
});

describe("tokenRefusal, the AnalysisService's answer about a token", () => {
  it('waits only so long for an AnalysisService that never answers, and is its 504', async () => {
    const { tokenRefusal } = await import('./analysis-token.ts');
    const hung = createServer(() => undefined);
    const was = process.env['ANALYSIS_SERVICE'];
    process.env['ANALYSIS_SERVICE'] = await listen(hung);
    let timer: NodeJS.Timeout | undefined;
    try {
      // Raced with a deadline of its own, so a check that never gives up fails
      // here rather than holding the run.
      const late = new Promise<'still waiting'>((resolve) => {
        timer = setTimeout(() => resolve('still waiting'), 3_000);
      });
      const said = await Promise.race([tokenRefusal(GONE, 200), late]);
      expect(typeof said === 'object' && said !== null ? said.status : said).toBe(504);
    } finally {
      clearTimeout(timer);
      process.env['ANALYSIS_SERVICE'] = was;
      // Its waiting request ended, whatever the check did with it.
      hung.closeAllConnections();
      await new Promise<void>((resolve) => hung.close(() => resolve()));
    }
  });
});

describe('noTokenPath, a token the AnalysisService cannot be asked about', () => {
  it("is Gone for seven days after its name's date, then Not Found", async () => {
    const { noTokenPath } = await import('./analysis-token.ts');
    // A canonical spelling with a '/', which analysis-core never makes.
    const token = { canonical: 'MjAy/NjEy', name: '20261210120000_1' };
    vi.useFakeTimers();
    try {
      const daysLater = (days: number) => new Date(2026, 11, 10 + days, 12, 0, 0);
      const said = [1, 7, 8].map((days) => {
        vi.setSystemTime(daysLater(days));
        return noTokenPath(token);
      });
      expect(said).toEqual([410, 410, 404]);
      // Undated, or a date that is not fourteen digits: Not Found, however recent.
      vi.setSystemTime(daysLater(1));
      expect(noTokenPath({ canonical: 'a/b', name: 'nodate' })).toBe(404);
      expect(noTokenPath({ canonical: 'a/b', name: '2026121012_1' })).toBe(404);
      // A token it can be asked about is left to it.
      expect(noTokenPath({ canonical: 'MjAy', name: '20261210120000_1' })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('counts days in local time across a change of the clocks, as Joda does (spec 040 T033c)', async () => {
    const { noTokenPath } = await import('./analysis-token.ts');
    const zone = process.env['TZ'];
    process.env['TZ'] = 'Europe/London';
    vi.useFakeTimers();
    try {
      // The clocks go forward on 29 Mar 2026: 8 local days back is 8 days less an hour.
      const after = new Date(2026, 2, 29, 12, 0, 0);
      // The zone took: in UTC both rules agree, and the case would prove nothing.
      expect(after.getTimezoneOffset()).toBe(-60);
      expect(new Date(2026, 2, 21, 12, 0, 0).getTimezoneOffset()).toBe(0);
      vi.setSystemTime(after);
      // Java's Days.daysBetween counts 8 days: Not Found, where whole UTC days count 7.
      expect(noTokenPath({ canonical: 'a/b', name: '20260321120000_1' })).toBe(404);
      expect(noTokenPath({ canonical: 'a/b', name: '20260321120001_1' })).toBe(410);
    } finally {
      vi.useRealTimers();
      if (zone === undefined) delete process.env['TZ'];
      else process.env['TZ'] = zone;
    }
  });
});

describe('a figure service that cannot be reached', () => {
  it('is the 503 with a Retry-After, as a full queue is', async () => {
    renderStatus = 0;
    const response = await fetch(`${base}/ContentService/exporter/diagram/R-HSA-109606.png`);
    const body = (await response.json()) as { messages: string[] };
    expect([response.status, response.headers.get('retry-after'), body.messages]).toEqual([
      503,
      '5',
      ['The figure service cannot be reached'],
    ]);
  });

  it('is a 504, not a 503 to try again, when it has not answered in time', async () => {
    renderStatus = -1;
    // The 300 seconds content-node waits for a figure, made 50 ms.
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const shortened = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(50));
    try {
      const response = await fetch(`${base}/ContentService/exporter/diagram/R-HSA-109606.png`);
      const body = (await response.json()) as { reason: string; messages: string[] };
      expect([
        response.status,
        response.headers.get('retry-after'),
        body.reason,
        body.messages,
      ]).toEqual([504, null, 'GATEWAY_TIMEOUT', ['The figure took too long to draw']]);
    } finally {
      shortened.mockRestore();
    }
  });

  it('is a 502, not a 500, when its figure is begun and broken off', async () => {
    renderStatus = -3;
    const response = await fetch(`${base}/ContentService/exporter/diagram/R-HSA-109606.png`);
    const text = await response.text();
    expect(response.status, text).toBe(502);
    const body = JSON.parse(text) as { reason: string; messages: string[] };
    expect([response.headers.get('retry-after'), body.reason, body.messages]).toEqual([
      null,
      'BAD_GATEWAY',
      ['The figure service broke off the figure'],
    ]);
  });

  it('is a 504, not a 500, when its figure is begun but not finished in time', async () => {
    renderStatus = -2;
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const shortened = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(50));
    try {
      const response = await fetch(`${base}/ContentService/exporter/diagram/R-HSA-109606.png`);
      const text = await response.text();
      expect(response.status, text).toBe(504);
      const body = JSON.parse(text) as { reason: string; messages: string[] };
      expect([
        response.status,
        response.headers.get('retry-after'),
        body.reason,
        body.messages,
      ]).toEqual([504, null, 'GATEWAY_TIMEOUT', ['The figure took too long to draw']]);
    } finally {
      shortened.mockRestore();
    }
  });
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

    it('is the 502 for a result that could not be read, the token held or the AnalysisService unable to say', async () => {
      renderReason = UNREAD_REASON;
      const failed = [502, 502, 'BAD_GATEWAY', [UNREAD_REASON]];
      expect(await envelope(`${figure}?token=${encodeURIComponent(HELD)}`)).toEqual(failed);
      const was = process.env['ANALYSIS_SERVICE'];
      process.env['ANALYSIS_SERVICE'] = 'http://127.0.0.1:9';
      try {
        expect(await envelope(`${figure}?token=${encodeURIComponent(GONE)}`)).toEqual(failed);
      } finally {
        process.env['ANALYSIS_SERVICE'] = was;
      }
    });

    it('is the 502 for a result gone that the AnalysisService cannot say about, never a 500', async () => {
      const failed = [502, 502, 'BAD_GATEWAY', [GONE_REASON]];
      expect(await envelope(`${figure}?token=${encodeURIComponent(FAILING)}`)).toEqual(failed);
      const was = process.env['ANALYSIS_SERVICE'];
      process.env['ANALYSIS_SERVICE'] = 'http://127.0.0.1:9';
      try {
        expect(await envelope(`${figure}?token=${encodeURIComponent(GONE)}`)).toEqual(failed);
      } finally {
        process.env['ANALYSIS_SERVICE'] = was;
      }
    });

    it('stays the 500 for a result gone that the AnalysisService does not confirm, and with no token or an empty one', async () => {
      const failed = [500, 500, 'INTERNAL_SERVER_ERROR', [GONE_REASON]];
      expect(await envelope(`${figure}?token=${encodeURIComponent(HELD)}`)).toEqual(failed);
      // A 404 that is not the AnalysisService's envelope.
      expect(await envelope(`${figure}?token=${encodeURIComponent(BARE)}`)).toEqual(failed);
      renderReason = UNREAD_REASON;
      const unread = [500, 500, 'INTERNAL_SERVER_ERROR', [UNREAD_REASON]];
      expect(await envelope(figure)).toEqual(unread);
      expect(await envelope(`${figure}?token=`)).toEqual(unread);
    });

    it("keeps the render service's own refusals and failures the 500 naming them, a bad token or not", async () => {
      for (const [status, reason] of [
        [404, 'no such pathway: R-HSA-109606'],
        [400, 'unknown parameter "x"'],
        [400, '"scale" must be a number between 0.25 and 2'],
        [500, 'nothing drawn for R-HSA-109606 within 60s'],
      ] as const) {
        renderStatus = status;
        renderReason = reason;
        for (const token of [encodeURIComponent(GONE), '%25'])
          expect([status, await envelope(`${figure}?token=${token}`)]).toEqual([
            status,
            [500, 500, 'INTERNAL_SERVER_ERROR', [reason]],
          ]);
      }
      expect(analysisAsked).toEqual([]);
    });
  });
