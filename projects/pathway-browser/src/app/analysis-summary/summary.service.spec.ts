/**
 * What the service makes of the answers it can get back.
 *
 * The stream's own outcomes are covered in summary-stream.spec.ts. These are
 * the ones that arrive *outside* the stream, as status codes from our own
 * proxy, and each has a different thing to offer the reader: a challenge they
 * can solve, a limit that will pass, or a fault that will not.
 */
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SummaryService } from './summary.service';

// Not a credential, despite the shape: an analysis token is an unauthenticated
// handle of the form base64('YYYYMMDDHHMMSS_counter'), so this one is simply
// `20260915120000_1` spelled out. It names no real result and carries no user
// data -- and every request in this file is answered by a stub anyway.
const TOKEN = 'MjAyNjA5MTUxMjAwMDBfMQ==';

/**
 * A response whose body is a complete SSE stream.
 *
 * Built from a ReadableStream rather than a Blob: jsdom's Blob has no
 * `stream()`, so the obvious spelling throws rather than failing an assertion.
 */
function streamed(frames: string): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(frames));
      controller.close();
    },
  });
  return new Response(body, { status: 200 });
}

let service: SummaryService;

beforeEach(() => {
  TestBed.configureTestingModule({});
  service = TestBed.inject(SummaryService);
  // The endpoint is the deployment's setting, not a behaviour under test: named
  // here so the test does not depend on the profile the run happens to pick.
  Object.defineProperty(service, 'endpoint', { value: '/analysis-summary', writable: true });
});

afterEach(() => vi.unstubAllGlobals());

describe('a limit the reader can wait out', () => {
  it('is offered as a rate limit rather than as a failure', async () => {
    // Our proxy has its own budget and says so in a status code; the service
    // says the same thing inside the stream. Both mean "try again shortly", and
    // this one used to fall through to `failed`, which the panel renders as
    // "the summary could not be produced" -- a transient limit described as a
    // fault, with nothing to suggest waiting would help.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 429 })));
    await service.summarise(TOKEN);
    expect(service.state()).toBe('refused');
    expect(service.reason()).toBe('rate_limited');
  });
});

describe('a check the reader can solve', () => {
  it('becomes a challenge, not a state, so the panel shows a widget', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ sitekey: 'k', verify: '/search-answer/verify' }), {
          status: 401,
        })
      )
    );
    await service.summarise(TOKEN);
    expect(service.challenge()).toEqual({ sitekey: 'k', verify: '/search-answer/verify' });
    expect(service.state()).toBeNull();
  });

  it('is a failure when the 401 carries no way to solve it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 401 })));
    await service.summarise(TOKEN);
    expect(service.state()).toBe('failed');
    expect(service.challenge()).toBeNull();
  });
});

describe('a summary that arrives', () => {
  it('keeps the text, the citations and the state the service sent', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          streamed(
            'event: start\ndata: {"release": "97", "analysis_type": "OVERREPRESENTATION", "disclosure": "aggregate"}\n\n' +
              'event: token\ndata: {"text": "Your identifiers are enriched in "}\n\n' +
              'event: token\ndata: {"text": "TP53 signalling."}\n\n' +
              'event: citation\ndata: {"st_id": "R-HSA-3700989", "display_name": "Transcriptional Regulation by TP53"}\n\n' +
              'event: done\ndata: {"state": "summarised", "seconds": 4.5}\n\n'
          )
        )
    );
    await service.summarise(TOKEN);
    expect(service.state()).toBe('summarised');
    expect(service.text()).toBe('Your identifiers are enriched in TP53 signalling.');
    expect(service.citations()).toHaveLength(1);
    // The panel puts nothing on screen that it cannot caption honestly.
    expect(service.analysisType()).toBe('OVERREPRESENTATION');
    expect(service.applied()).toBe('aggregate');
    // Not "stopped before it was finished": the summary is complete.
    expect(service.incomplete()).toBe(false);
  });

  it('is remembered, so a second look does not spend the budget again', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        streamed(
          'event: token\ndata: {"text": "A summary."}\n\n' +
            'event: done\ndata: {"state": "summarised"}\n\n'
        )
      );
    vi.stubGlobal('fetch', fetcher);
    await service.summarise(TOKEN);
    await service.summarise(TOKEN);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('asks again when told to refresh, for a chat that has lost its copy', async () => {
    const fetcher = vi
      .fn()
      .mockImplementation(async () =>
        streamed(
          'event: token\ndata: {"text": "A summary."}\n\nevent: done\ndata: {"state": "summarised"}\n\n'
        )
      );
    vi.stubGlobal('fetch', fetcher);
    await service.summarise(TOKEN);
    await service.summarise(TOKEN, 'aggregate', { refresh: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('does not remember a refusal, which is about this moment and not the result', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{}', { status: 429 }));
    vi.stubGlobal('fetch', fetcher);
    await service.summarise(TOKEN);
    await service.summarise(TOKEN);
    // Caching this would mean the reader can never get a summary again in this
    // session: the next click is answered from the cache without a request.
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

/**
 * A result the summary service says is gone or unknown, asked of this
 * deployment's own Analysis Service before the reader is told so (#1484).
 *
 * The summary service looks a token up in an Analysis Service of its own, which
 * need not be this deployment's: a site whose summaries are answered by another
 * deployment's chat had every fresh result called "removed", because that
 * service answers 410 for any recent token it does not hold.
 */
describe('a result the summary service cannot find', () => {
  const ended = (state: string) => streamed(`event: done\ndata: {"state": "${state}"}\n\n`);
  const asked = (fetcher: ReturnType<typeof vi.fn>) =>
    fetcher.mock.calls.map(([url]) => String(url));

  for (const state of ['gone', 'not_found'] as const) {
    it(`is not called ${state} while this site still holds it`, async () => {
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(ended(state))
        .mockResolvedValueOnce(new Response('[]', { status: 200 }));
      vi.stubGlobal('fetch', fetcher);
      await service.summarise(TOKEN);
      expect(asked(fetcher)[1]).toMatch(new RegExp(`/AnalysisService/token/${TOKEN}/resources$`));
      expect(service.state()).toBe('unseen');
      expect(service.expired()).toBe(false);
    });
  }

  it('is not remembered when this site holds it, so a fixed service is asked again', async () => {
    const fetcher = vi
      .fn()
      .mockImplementation(async (url: string) =>
        String(url).includes('/AnalysisService/') ? new Response('[]') : ended('gone')
      );
    vi.stubGlobal('fetch', fetcher);
    await service.summarise(TOKEN);
    await service.summarise(TOKEN);
    expect(asked(fetcher).filter((url) => url === '/analysis-summary')).toHaveLength(2);
  });

  for (const [status, state] of [
    [410, 'gone'],
    [404, 'not_found'],
  ] as const) {
    it(`stays ${state} when this site's own service answers ${status} too`, async () => {
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(ended(state))
        .mockResolvedValueOnce(new Response('{}', { status }));
      vi.stubGlobal('fetch', fetcher);
      await service.summarise(TOKEN);
      expect(service.state()).toBe(state);
    });
  }

  it("keeps the summary service's word when this site's own service cannot say", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(ended('gone'))
      .mockRejectedValueOnce(new TypeError('network'));
    vi.stubGlobal('fetch', fetcher);
    await service.summarise(TOKEN);
    expect(service.state()).toBe('gone');
    expect(service.expired()).toBe(true);
  });

  it('is not remembered when the check itself could not answer', async () => {
    const fetcher = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).includes('/AnalysisService/')) throw new TypeError('network');
      return ended('gone');
    });
    vi.stubGlobal('fetch', fetcher);
    await service.summarise(TOKEN);
    await service.summarise(TOKEN);
    expect(asked(fetcher).filter((url) => url === '/analysis-summary')).toHaveLength(2);
  });

  it('is not shown as expired while the check is still out', async () => {
    let answer: (response: Response) => void = () => undefined;
    let checking = false;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (!String(url).includes('/AnalysisService/')) return ended('gone');
        checking = true;
        return new Promise<Response>((resolve) => (answer = resolve));
      })
    );
    const asking = service.summarise(TOKEN);
    await vi.waitFor(() => expect(checking).toBe(true));
    // Still asking: no "removed", no rerun, while the answer may yet be "unseen".
    expect(service.state()).toBeNull();
    expect(service.expired()).toBe(false);
    expect(service.asking()).toBe(true);
    answer(new Response('[]', { status: 200 }));
    await asking;
    expect(service.state()).toBe('unseen');
  });

  describe('when the reader moves to another result during the check', () => {
    const OTHER = 'MjAyNjA5MTUxMjAwMDBfMg==';
    let answer: (response: Response) => void;
    let checkSignal: AbortSignal | undefined;

    beforeEach(() => {
      answer = () => undefined;
      checkSignal = undefined;
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
          if (String(url).includes('/AnalysisService/')) {
            checkSignal = init?.signal ?? undefined;
            return new Promise<Response>((resolve) => (answer = resolve));
          }
          const { token } = JSON.parse(String(init?.body)) as { token: string };
          return token === OTHER
            ? streamed(
                'event: token\ndata: {"text": "The other result."}\n\n' +
                  'event: done\ndata: {"state": "summarised"}\n\n'
              )
            : ended('gone');
        })
      );
    });

    async function switchDuringCheck() {
      const first = service.summarise(TOKEN);
      await vi.waitFor(() => expect(checkSignal).toBeDefined());
      await service.summarise(OTHER);
      // Wrapped: an async function returning a promise would wait for it.
      return { first };
    }

    it('does not file the other result under the first', async () => {
      const { first } = await switchDuringCheck();
      // The first result's own service says it is gone after all.
      answer(new Response('{}', { status: 410 }));
      await first;
      expect(service.text()).toBe('The other result.');
      // Back to the first: answered from the cache if anything was filed for
      // it, or else asked again, and gone both times.
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockImplementation(async (url: string) =>
            String(url).includes('/AnalysisService/')
              ? new Response('{}', { status: 410 })
              : ended('gone')
          )
      );
      await service.summarise(TOKEN);
      expect(service.text()).toBe('');
      expect(service.state()).toBe('gone');
    });

    it('stops the check', async () => {
      const { first } = await switchDuringCheck();
      expect(checkSignal?.aborted).toBe(true);
      answer(new Response('{}', { status: 410 }));
      await first;
    });
  });

  it('is not checked for any other outcome', async () => {
    const fetcher = vi.fn().mockResolvedValue(ended('unsupported'));
    vi.stubGlobal('fetch', fetcher);
    await service.summarise(TOKEN);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
