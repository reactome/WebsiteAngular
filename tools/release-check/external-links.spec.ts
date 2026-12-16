// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  absolute,
  check,
  checkAll,
  chooseObjects,
  databaseExamples,
  gather,
  identifiersByDatabase,
  interleave,
  isLocal,
  markdown,
  movedTo,
  outcomeOf,
  OWN_HOSTS,
  report,
  samplePages,
  type Checked,
  type Found,
  type Get,
} from './external-links.ts';

describe('absolute', () => {
  it('takes http and https links, and protocol-relative ones as https', () => {
    expect(absolute(' https://example.org/a ')?.href).toBe('https://example.org/a');
    expect(absolute('//example.org/a')?.href).toBe('https://example.org/a');
  });

  it('leaves the rest alone', () => {
    for (const url of [
      '/about',
      'mailto:help@example.org',
      '#top',
      'ftp://example.org',
      'https://',
    ]) {
      expect(absolute(url)).toBeNull();
    }
  });
});

describe('gather', () => {
  const links = [
    { url: 'https://example.org/paper#figure-2', where: 'content/a.mdx:3' },
    { url: 'https://example.org/paper', where: 'content/b.mdx:9' },
    { url: 'https://example.org/paper', where: 'content/b.mdx:9' },
    { url: 'https://reactome.org/content/detail/R-HSA-1', where: 'content/c.mdx:1' },
    { url: 'https://WWW.reactome.org/', where: 'content/c.mdx:2' },
    { url: '/about/news', where: 'content/c.mdx:4' },
    { url: 'https://another.example/x', where: 'src/app/x.html:1' },
  ];

  it('lists each outside link once, with everywhere it was found, fragments aside', () => {
    expect(gather(links, OWN_HOSTS).outside).toEqual([
      { url: 'https://another.example/x', where: ['src/app/x.html:1'] },
      { url: 'https://example.org/paper', where: ['content/a.mdx:3', 'content/b.mdx:9'] },
    ]);
  });

  it("keeps the site's own links apart, to be listed and never asked", () => {
    expect(gather(links, OWN_HOSTS).own.map((found) => found.url)).toEqual([
      'https://reactome.org/content/detail/R-HSA-1',
      'https://www.reactome.org/',
    ]);
  });
});

describe("the site's own hosts and people's pages", () => {
  it('knows the site with a trailing dot', () => {
    const { outside, own } = gather(
      [
        { url: 'https://reactome.org./x', where: 'a.mdx:1' },
        { url: 'https://WWW.REACTOME.ORG../', where: 'a.mdx:2' },
      ],
      OWN_HOSTS
    );
    expect(outside).toEqual([]);
    expect(own).toHaveLength(2);
  });

  it("neither asks for nor lists a person's page, but counts them", () => {
    const { outside, own, people } = gather(
      [
        { url: 'https://orcid.org/0000-0000-0000-0000', where: 'a.mdx:1' },
        { url: 'http://www.orcid.org/0000-0000-0000-0001', where: 'a.mdx:2' },
        { url: 'https://www.researchgate.net/profile/Someone', where: 'a.mdx:3' },
        { url: 'https://www.linkedin.com/in/someone', where: 'a.mdx:4' },
        { url: 'https://scholar.google.com/citations?user=x', where: 'a.mdx:5' },
        { url: 'https://orcid.org/0000-0000-0000-0000', where: 'b.mdx:1' },
        { url: 'https://www.researchgate.net/publication/1', where: 'a.mdx:6' },
      ],
      OWN_HOSTS
    );
    expect(people).toBe(5);
    expect(own).toEqual([]);
    expect(outside.map((found) => found.url)).toEqual([
      'https://www.researchgate.net/publication/1',
    ]);
  });
});

describe('databaseExamples', () => {
  const databases = [
    { displayName: 'UniProt', accessUrl: 'https://www.uniprot.org/uniprotkb/###ID###/entry' },
    {
      displayName: 'ChEBI',
      name: ['ChEBI', 'chebi'],
      accessUrl: 'https://www.ebi.ac.uk/chebi/CHEBI:###ID###',
    },
    { displayName: 'COSMIC', accessUrl: 'https://cancer.example/###ID###' },
    { displayName: 'No template', accessUrl: 'https://example.org/' },
    { displayName: 'None at all' },
    { displayName: 'ORCID', accessUrl: 'https://orcid.org/###ID###' },
  ];

  it("makes one link per template from a real identifier, by any of the database's names", () => {
    const { examples } = databaseExamples(
      databases,
      new Map([
        ['UniProt', 'P04637'],
        ['chebi', '15377'],
      ])
    );
    expect(examples).toEqual([
      {
        url: 'https://www.uniprot.org/uniprotkb/P04637/entry',
        where: 'database UniProt (accessUrl, with P04637)',
      },
      {
        url: 'https://www.ebi.ac.uk/chebi/CHEBI:15377',
        where: 'database ChEBI (accessUrl, with 15377)',
      },
    ]);
  });

  it('names the templates it had no identifier for, and ignores databases with none', () => {
    expect(databaseExamples(databases, new Map()).without).toEqual(['COSMIC', 'ChEBI', 'UniProt']);
  });
});

describe('samplePages', () => {
  it('takes every page of a small class', () => {
    expect(samplePages(250, 100, 8)).toEqual([1, 2, 3]);
    expect(samplePages(0, 100, 8)).toEqual([]);
  });

  it('spreads a sample over a large one, first page to last', () => {
    expect(samplePages(100_000, 100, 4)).toEqual([1, 334, 667, 1000]);
  });
});

describe('identifiersByDatabase', () => {
  it('reads a sample of each class and keeps the first identifier of each database', async () => {
    const asked: string[] = [];
    const get: Get = async (path) => {
      asked.push(path);
      if (path.endsWith('/count')) return path.includes('ReferenceGeneProduct') ? 150 : 0;
      if (path.includes('ReferenceGeneProduct/reference?page=1'))
        return [
          { dbId: 1, identifier: 'P04637', databaseName: 'UniProt' },
          { dbId: 2, identifier: 'Q00987', databaseName: 'UniProt' },
        ];
      if (path.includes('ReferenceGeneProduct/reference?page=2'))
        return [{ dbId: 3, identifier: 'ENSG01', databaseName: 'ENSEMBL' }];
      return [];
    };
    const found = await identifiersByDatabase(get, { samples: 8, size: 100 });
    expect([...found]).toEqual([
      ['UniProt', 'P04637'],
      ['ENSEMBL', 'ENSG01'],
    ]);
    // Never a page of a class that has no objects.
    expect(asked.filter((path) => path.includes('/reference?'))).toEqual([
      '/ContentService/data/schema/ReferenceGeneProduct/reference?page=1&offset=100',
      '/ContentService/data/schema/ReferenceGeneProduct/reference?page=2&offset=100',
    ]);
  });
});

describe('identifiersByDatabase, from the objects in pathways', () => {
  it('reads the databases a participant links to, and makes no example of people', async () => {
    const get: Get = async (path) => {
      if (path.endsWith('/count')) return 0;
      if (path.endsWith('/pathways/top/9606')) return [{ stId: 'R-HSA-1' }];
      if (path.endsWith('/participants/R-HSA-1/referenceEntities'))
        return [
          {
            dbId: 7,
            identifier: 'P04637',
            databaseName: 'UniProt',
            schemaClass: 'ReferenceGeneProduct',
          },
        ];
      if (path.endsWith('/data/query/7'))
        return {
          crossReference: [
            { identifier: 'TP53', databaseName: 'GeneCards' },
            { identifier: '0000-0000-0000-0000', databaseName: 'ORCID' },
          ],
          referenceGene: [{ identifier: '191170', databaseName: 'OMIM' }],
        };
      return [];
    };
    expect([...(await identifiersByDatabase(get))]).toEqual([
      ['UniProt', 'P04637'],
      ['GeneCards', 'TP53'],
      ['OMIM', '191170'],
    ]);
  });
});

describe('chooseObjects', () => {
  it('takes one of each database and class before a second of any', () => {
    const rows = [
      { dbId: 1, databaseName: 'UniProt', schemaClass: 'ReferenceGeneProduct' },
      { dbId: 2, databaseName: 'UniProt', schemaClass: 'ReferenceGeneProduct' },
      { dbId: 3, databaseName: 'ChEBI', schemaClass: 'ReferenceMolecule' },
      { dbId: 3, databaseName: 'ChEBI', schemaClass: 'ReferenceMolecule' },
      { dbId: 4, databaseName: 'UniProt', schemaClass: 'ReferenceIsoform' },
    ];
    expect(chooseObjects(rows, 3)).toEqual([1, 3, 4]);
    expect(chooseObjects(rows, 10)).toEqual([1, 3, 4, 2]);
  });
});

describe('isLocal', () => {
  it('knows the machine and its network', () => {
    for (const host of [
      'localhost',
      '127.0.0.1',
      '10.1.2.3',
      '192.168.0.1',
      '172.20.0.1',
      '[::1]',
      'intranet',
      'localhost.',
      new URL('http://[::ffff:127.0.0.1]/').hostname,
      new URL('http://[::ffff:10.0.0.1]/').hostname,
      '[::]',
      '100.64.0.1',
      '[fe80::1]',
      '[fec0::1]',
    ]) {
      expect(isLocal(host), host).toBe(true);
    }
    for (const host of ['example.org', '172.32.0.1', '8.8.8.8', '100.128.0.1', '[2001:db8::1]']) {
      expect(isLocal(host), host).toBe(false);
    }
  });

  it('keeps local links among the ones not asked', () => {
    const { outside, own } = gather(
      [{ url: 'http://localhost:7474/browser', where: 'a.mdx:1' }],
      OWN_HOSTS
    );
    expect(outside).toEqual([]);
    expect(own.map((found) => found.url)).toEqual(['http://localhost:7474/browser']);
  });
});

describe('movedTo', () => {
  it('calls another site or another page a move', () => {
    expect(movedTo('https://a.example/x', 'https://b.example/x')).toBe(true);
    expect(movedTo('https://a.example/x', 'https://a.example/y')).toBe(true);
  });

  it('does not call the same page asked for properly a move', () => {
    expect(movedTo('http://a.example/x', 'https://a.example/x')).toBe(false);
    expect(movedTo('https://a.example/x', 'https://www.a.example/x/')).toBe(false);
    expect(movedTo('https://a.example/x', 'https://a.example/x?session=1')).toBe(false);
  });
});

describe('outcomeOf', () => {
  it('sorts statuses', () => {
    expect([200, 301, 404, 410, 500, 403, 429, 999].map(outcomeOf)).toEqual([
      'ok',
      'ok',
      'broken',
      'broken',
      'broken',
      'blocked',
      'blocked',
      'blocked',
    ]);
  });
});

/** A fetch that answers from a table, recording what it was asked. */
function fake(
  answers: Record<
    string,
    { status: number; location?: string; html?: string } | 'timeout' | 'refused'
  >,
  asked: string[] = []
): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    asked.push(`${method} ${url}`);
    const answer = answers[`${method} ${url}`] ?? answers[url];
    if (answer === 'timeout') throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    if (answer === 'refused' || !answer) {
      throw new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED') });
    }
    // A page given as HTML says so in its head, and its text is the GET's body.
    const body = method === 'HEAD' || answer.location ? null : (answer.html ?? 'body');
    return new Response(body, {
      status: answer.status,
      headers: {
        ...(answer.location ? { location: answer.location } : {}),
        ...(answer.html === undefined ? {} : { 'content-type': 'text/html; charset=utf-8' }),
      },
    });
  }) as typeof fetch;
}

const asker = (f: typeof fetch) => ({ fetch: f, timeoutMs: 5000, userAgent: 'test' });
const at = (url: string): Found => ({ url, where: ['content/a.mdx:1'] });

describe('check', () => {
  it('is content with an answered HEAD', async () => {
    const asked: string[] = [];
    const result = await check(
      at('https://a.example/x'),
      asker(fake({ 'https://a.example/x': { status: 200 } }, asked))
    );
    expect(result).toMatchObject({ outcome: 'ok', status: 200 });
    expect(asked).toEqual(['HEAD https://a.example/x']);
  });

  it('asks again with GET where HEAD is not answered', async () => {
    const asked: string[] = [];
    const result = await check(
      at('https://a.example/x'),
      asker(
        fake(
          {
            'HEAD https://a.example/x': { status: 405 },
            'GET https://a.example/x': { status: 200 },
          },
          asked
        )
      )
    );
    expect(result.outcome).toBe('ok');
    expect(asked).toEqual(['HEAD https://a.example/x', 'GET https://a.example/x']);
  });

  it('calls a redirect to another page a move, naming where', async () => {
    const result = await check(
      at('https://a.example/x'),
      asker(
        fake({
          'https://a.example/x': { status: 301, location: '/z' },
          'https://a.example/z': { status: 302, location: 'https://b.example/y' },
          'https://b.example/y': { status: 200 },
        })
      )
    );
    expect(result).toMatchObject({
      outcome: 'moved',
      status: 200,
      finalUrl: 'https://b.example/y',
    });
  });

  it("does not call a resolver's redirect a move", async () => {
    const result = await check(
      at('https://doi.org/10.1000/1'),
      asker(
        fake({
          'https://doi.org/10.1000/1': { status: 302, location: 'https://publisher.example/a' },
          'https://publisher.example/a': { status: 200 },
        })
      )
    );
    expect(result).toMatchObject({ outcome: 'ok', finalUrl: 'https://publisher.example/a' });
  });

  it('never follows a redirect to the site itself or to a local address', async () => {
    for (const to of ['https://reactome.org/content', 'http://127.0.0.1:7474/']) {
      const asked: string[] = [];
      const result = await check(at('https://wiki.example/old'), {
        ...asker(fake({ 'https://wiki.example/old': { status: 301, location: to } }, asked)),
        refused: (host) => OWN_HOSTS.includes(host),
      });
      expect(result).toMatchObject({ outcome: 'moved', finalUrl: to });
      expect(result.detail).toMatch(/not followed/);
      expect(asked).toEqual(['HEAD https://wiki.example/old']);
    }
  });

  it('calls an error status, a timeout and no connection broken, saying which', async () => {
    const f = fake({
      'https://a.example/gone': { status: 404 },
      'https://a.example/slow': 'timeout',
      'https://a.example/down': 'refused',
    });
    expect(await check(at('https://a.example/gone'), asker(f))).toMatchObject({
      outcome: 'broken',
      status: 404,
      detail: 'answered 404',
    });
    expect(await check(at('https://a.example/slow'), asker(f))).toMatchObject({
      outcome: 'broken',
      status: 0,
      detail: 'no answer in 5 s',
    });
    expect(await check(at('https://a.example/down'), asker(f))).toMatchObject({
      outcome: 'broken',
      detail: 'connect ECONNREFUSED',
    });
  });

  it('does not follow a redirect to the site with a trailing dot, or to a person', async () => {
    for (const to of ['https://reactome.org./', 'https://orcid.org/0000-0000-0000-0000']) {
      const asked: string[] = [];
      const result = await check(at('https://a.example/x'), {
        ...asker(fake({ 'https://a.example/x': { status: 302, location: to } }, asked)),
        refused: (host) => OWN_HOSTS.includes(host),
      });
      expect(result.detail).toMatch(/not followed/);
      expect(asked).toEqual(['HEAD https://a.example/x']);
    }
  });

  it('never asks for a refused first address', async () => {
    const asked: string[] = [];
    const result = await check(at('http://127.0.0.1:7474/'), asker(fake({}, asked)));
    expect(result.outcome).toBe('broken');
    expect(asked).toEqual([]);
  });

  it('calls a redirect loop broken', async () => {
    const result = await check(
      at('https://a.example/x'),
      asker(fake({ 'https://a.example/x': { status: 302, location: '/x' } }))
    );
    expect(result).toMatchObject({ outcome: 'broken', detail: 'more than 10 redirects' });
  });

  it('does not ask again with GET where HEAD was refused or told to slow down', async () => {
    for (const status of [403, 429]) {
      const asked: string[] = [];
      const result = await check(
        at('https://a.example/x'),
        asker(fake({ 'https://a.example/x': { status } }, asked))
      );
      expect(result.outcome).toBe('blocked');
      expect(asked).toEqual(['HEAD https://a.example/x']);
    }
  });

  // #1410: a private citation collection answered 200 with a page saying no
  // one could see it. Its words, as it served them.
  const PRIVATE_COLLECTION =
    '<html><head><meta name="robots" content="noindex, nofollow"></head><body>' +
    '<div class="pp-errorbox"><h1>You cannot view or change <br>the references of this document</h1>' +
    '<p>You need access to the Google Docs Document</p></div></body></html>';

  it('calls a page that answers but says it cannot be viewed suspect, reading only its start', async () => {
    const asked: string[] = [];
    const result = await check(
      at('https://cite.example/c/N1/x'),
      asker(
        fake({ 'https://cite.example/c/N1/x': { status: 200, html: PRIVATE_COLLECTION } }, asked)
      )
    );
    expect(result).toMatchObject({ outcome: 'suspect', status: 200 });
    expect(result.detail).toContain('You cannot view or change the references of this document');
    expect(asked).toEqual(['HEAD https://cite.example/c/N1/x', 'GET https://cite.example/c/N1/x']);
  });

  it('is content with a page whose title and heading are its own', async () => {
    const page =
      '<html><head><title>BRAF - Open Targets</title></head><body><h1>BRAF</h1></body></html>';
    const result = await check(
      at('https://a.example/x'),
      asker(fake({ 'https://a.example/x': { status: 200, html: page } }))
    );
    expect(result).toMatchObject({ outcome: 'ok' });
  });

  it('calls a redirect to a home page or a sign-in page suspect, not moved', async () => {
    const home = await check(
      at('https://a.example/gene/pathway?g=1'),
      asker(
        fake({
          'https://a.example/gene/pathway?g=1': { status: 301, location: 'https://www.a.example/' },
          'https://www.a.example/': { status: 200 },
        })
      )
    );
    expect(home).toMatchObject({ outcome: 'suspect', finalUrl: 'https://www.a.example/' });
    expect(home.detail).toContain('home page');
    const signIn = await check(
      at('https://a.example/shared/1'),
      asker(
        fake({
          'https://a.example/shared/1': { status: 302, location: '/login?next=%2Fshared%2F1' },
          'https://a.example/login?next=%2Fshared%2F1': { status: 200 },
        })
      )
    );
    expect(signIn).toMatchObject({ outcome: 'suspect' });
    expect(signIn.detail).toContain('sign-in');
  });

  it('does not call a home page linked as one suspect', async () => {
    const result = await check(
      at('http://a.example'),
      asker(
        fake({
          'http://a.example/': { status: 301, location: 'https://a.example/' },
          'https://a.example/': { status: 200 },
        })
      )
    );
    expect(result.outcome).toBe('ok');
  });

  it('calls a refusal of the check blocked', async () => {
    const result = await check(
      at('https://a.example/x'),
      asker(fake({ 'https://a.example/x': { status: 403 } }))
    );
    expect(result.outcome).toBe('blocked');
  });
});

describe('checkAll', () => {
  it('takes hosts in turn', () => {
    const order = interleave(
      [
        'https://a.example/1',
        'https://a.example/2',
        'https://b.example/1',
        'https://a.example/3',
      ].map(at)
    );
    expect(order.map((found) => found.url)).toEqual([
      'https://a.example/1',
      'https://b.example/1',
      'https://a.example/2',
      'https://a.example/3',
    ]);
  });

  it('asks one at a time, pausing between two requests to the same host', async () => {
    let clock = 0;
    const slept: number[] = [];
    const asked: string[] = [];
    const results = await checkAll(
      ['https://a.example/1', 'https://a.example/2', 'https://b.example/1'].map(at),
      {
        ...asker(
          fake(
            {
              'https://a.example/1': { status: 200 },
              'https://a.example/2': { status: 200 },
              'https://b.example/1': { status: 200 },
            },
            asked
          )
        ),
        pauseMs: 1000,
        now: () => clock,
        sleep: async (ms) => {
          slept.push(ms);
          clock += ms;
        },
      }
    );
    expect(asked).toEqual([
      'HEAD https://a.example/1',
      'HEAD https://b.example/1',
      'HEAD https://a.example/2',
    ]);
    // Only before a.example's second: b.example's request came between, and took no time here.
    expect(slept).toEqual([1000]);
    expect(results.map((r) => r.outcome)).toEqual(['ok', 'ok', 'ok']);
  });
});

describe('the report', () => {
  const results: Checked[] = [
    { url: 'https://a.example/ok', where: ['a.mdx:1'], outcome: 'ok', status: 200 },
    {
      url: 'https://a.example/gone',
      where: ['a.mdx:2', 'b.mdx:3'],
      outcome: 'broken',
      status: 404,
      detail: 'answered 404',
    },
    {
      url: 'https://b.example/old',
      where: ['c.mdx:1'],
      outcome: 'moved',
      status: 200,
      finalUrl: 'https://b.example/new',
      detail: 'now https://b.example/new',
    },
    {
      url: 'https://c.example/x',
      where: ['d.mdx|1'],
      outcome: 'blocked',
      status: 403,
      detail: 'answered 403',
    },
  ];
  const own = [{ url: 'https://reactome.org/', where: ['e.mdx:1'] }];
  const r = report('https://site.example', own, results, ['COSMIC'], 5, '2026-12-08T00:00:00Z');

  it('counts each outcome', () => {
    expect(r.counts).toEqual({
      checked: 4,
      ok: 1,
      moved: 1,
      suspect: 0,
      broken: 1,
      blocked: 1,
      own: 1,
      people: 5,
    });
  });

  it('lists the broken and the moved with where each was found, and the databases with no example', () => {
    const text = markdown(r);
    expect(text).toContain('| <https://a.example/gone> | answered 404 | a.mdx:2; b.mdx:3 |');
    expect(text).toContain('| <https://b.example/old> | now https://b.example/new | c.mdx:1 |');
    // A pipe in a cell would end it.
    expect(text).toContain('d.mdx\\|1');
    expect(text).toContain('COSMIC');
    expect(text).not.toContain('https://a.example/ok');
  });
});
