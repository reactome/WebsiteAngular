// @vitest-environment node
//
// /citation/pathway/{id}, /citation/static/{id}, /citation/export and
// /citation/export/{id} -- the
// Pathway Browser's "cite this" -- and /citation/download, with stand-ins for the graph and Europe
// PMC: content-service's EventCitation and StaticCitation, as Java writes
// them. Java's answers measured 17 Oct 2026. Names here are invented.
import dns from 'node:dns';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { type AddressInfo, createServer as createTcpServer } from 'node:net';
import { describe, expect, it, beforeAll, afterAll, onTestFinished, vi } from 'vitest';
import {
  citationOfEvent,
  formatEventCitation,
  formatStaticCitation,
  staticCitationFrom,
} from './citation.ts';
import type { Citation } from './citation.ts';

const event = (overrides = {}) => ({
  id: 'R-HSA-1',
  title: 'A pathway',
  year: '2019',
  month: 'Jun',
  doi: null,
  urls: ['https://reactome.org/content/detail/R-HSA-1'],
  release: '97',
  authors: [
    { lastName: 'Doe', initials: 'J.A.', firstName: 'Jane' },
    { lastName: 'Roe', initials: 'R.', firstName: 'Richard' },
  ],
  ...overrides,
});

describe('EventCitation', () => {
  it('writes the text citation: authors by initials, year, title, release, urls, date', () => {
    expect(formatEventCitation(event(), 'txt', 'Fri Oct 17 2026')).toBe(
      'Pathway Citation: Doe, J.A. & Roe, R. (2019). A pathway. Reactome, 97, https://reactome.org/content/detail/R-HSA-1 (Fri Oct 17 2026)\n' +
        'Image Citation: Image Citation for A pathway. Reactome, 97, https://reactome.org/content/detail/R-HSA-1 (Fri Oct 17 2026)'
    );
  });

  it('joins three or more authors as Java does, " ," then " & "', () => {
    const three = event({
      authors: [
        { lastName: 'A', initials: 'A.', firstName: 'x' },
        { lastName: 'B', initials: 'B.', firstName: 'y' },
        { lastName: 'C', initials: 'C.', firstName: 'z' },
      ],
    });
    expect(formatEventCitation(three, 'txt', 'd')).toMatch(
      /^Pathway Citation: A, A. ,B, B. & C, C. \(2019\)/
    );
  });

  it('writes BibTeX and RIS, first names over initials, DOI when there is one', () => {
    const withDoi = event({ doi: '10.3180/R-HSA-1', urls: ['https://doi.org/10.3180/R-HSA-1'] });
    expect(formatEventCitation(withDoi, 'bib', 'd')).toBe(
      '@misc{R-HSA-1,\nTitle = {A pathway},\nAuthor = {Doe, Jane and Roe, Richard},\nYear = {2019},\nMonth = {Jun},\n' +
        'DOI = {10.3180/R-HSA-1},\nURL = {https://doi.org/10.3180/R-HSA-1},\nNote = {Provided by Reactome. Citation Accessed on d},\n}'
    );
    expect(formatEventCitation(withDoi, 'ris', 'd')).toBe(
      'Provided by Reactome. Citation Accessed on d\n\nTY  - ELEC\nTI  - A pathway\nAU  - Doe, Jane\nAU  - Roe, Richard\n' +
        'AN  - R-HSA-1\nDO  - 10.3180/R-HSA-1\nUR  - https://doi.org/10.3180/R-HSA-1\nPY  - 2019\nDA  - 2019/Jun//\nER  - \n'
    );
  });

  it('writes a missing name as Java concatenates it, "null"', () => {
    const nameless = event({ authors: [{ lastName: 'Doe', initials: 'J.', firstName: null }] });
    expect(formatEventCitation(nameless, 'bib', 'd')).toMatch(/Author = \{Doe, null\}/);
    const collective = staticCitationFrom({
      resultList: {
        result: [{ ...europePmc, authorList: { author: [{ collectiveName: 'A consortium' }] } }],
      },
    });
    expect(formatStaticCitation(collective, 'ris', 'd')).toMatch(/AU {2}- null, null\n/);
    expect(formatStaticCitation(collective, 'txt', null)).toMatch(/^null\. A paper\./);
  });

  it('is The Reactome Consortium when nobody is named', () => {
    expect(formatEventCitation(event({ authors: null }), 'bib', 'd')).toMatch(
      /Author = \{The Reactome Consortium\}/
    );
  });
});

const europePmc = {
  id: '12345',
  title: 'A paper.',
  pageInfo: '1-9',
  pmid: '12345',
  journalInfo: {
    issue: '3',
    volume: '7',
    yearOfPublication: 2020,
    monthOfPublication: 11,
    journal: { title: 'A Journal', issn: '1234-5678' },
  },
  doi: '10.1/x',
  authorList: { author: [{ fullName: 'Doe J', lastName: 'Doe', initials: 'J' }] },
};

/** An edit (InstanceEdit) as mapResult gives it: its authors by initial. */
interface Edit {
  fields: { author: { properties: { surname: string; initial: unknown; firstname: string } }[] };
}

/** What a test changes of an event: its date, its DOI, its edits. */
interface EventParts {
  releaseDate?: string | null;
  doi?: string;
  authored?: Edit[];
  created?: Edit;
  reviewed?: Edit[];
}

/** An event as mapResult gives it, with people by initial. */
const mapped = ({ releaseDate = '2019-06-14', doi, ...fields }: EventParts = {}) => ({
  properties: {
    displayName: 'A pathway' as string | null,
    releaseDate,
    ...(doi === undefined ? {} : { doi }),
  },
  fields,
});
const edit = (...initials: unknown[]): Edit => ({
  fields: {
    author: initials.map((initial, i) => ({
      properties: { surname: `S${i}`, initial, firstname: `F${i}` },
    })),
  },
});

describe('citationOfEvent', () => {
  it('takes the year, the month from the wrong character of the date, the page, the release', () => {
    // 2019-06-14: Java's substring(6, 7) is "6", June -- and 2019-11-01's is "1".
    expect(citationOfEvent(mapped(), 'R-HSA-1', '97', false)).toEqual({
      id: 'R-HSA-1',
      title: 'A pathway',
      year: '2019',
      month: 'Jun',
      doi: null,
      urls: ['https://reactome.org/content/detail/R-HSA-1'],
      authors: null,
      release: '97',
    });
    expect(citationOfEvent(mapped({ releaseDate: '2019-11-01' }), 'x', '97', false).month).toBe(
      'Jan'
    );
    expect(citationOfEvent(mapped({ releaseDate: '2019-10-01' }), 'x', '97', false).month).toBe(
      null
    );
  });

  it("links a pathway's DOI, not a reaction's, nor an empty one", () => {
    const withDoi = mapped({ doi: '10.1/p' });
    expect(citationOfEvent(withDoi, 'x', '97', true)).toMatchObject({
      doi: '10.1/p',
      urls: ['https://doi.org/10.1/p'],
    });
    expect(citationOfEvent(withDoi, 'x', '97', false)).toMatchObject({
      doi: null,
      urls: ['https://reactome.org/content/detail/x'],
    });
    expect(citationOfEvent(mapped({ doi: '' }), 'x', '97', true).doi).toBe(null);
  });

  it('names the authors, else the creator, else the reviewers; initials dotted', () => {
    const names = (fields: EventParts) =>
      citationOfEvent(mapped(fields), 'x', '97', false).authors?.map((a) => a.initials);
    const all = { authored: [edit('JA')], created: edit('C'), reviewed: [edit('R')] };
    expect(names(all)).toEqual(['J.A.']);
    expect(names({ ...all, authored: [] })).toEqual(['C.']);
    expect(names({ reviewed: [edit('R', 'QZ')] })).toEqual(['R.', 'Q.Z.']);
    expect(names({ authored: [], reviewed: [] })).toBe(undefined);
    expect(citationOfEvent(mapped({ authored: [edit('A')] }), 'x', '97', false).authors).toEqual([
      { lastName: 'S0', initials: 'A.', firstName: 'F0' },
    ]);
  });

  it("throws as Java's NullPointerException does: no release date, a person with no initial", () => {
    for (const fields of [{ releaseDate: null }, { authored: [edit(null)] }])
      expect(() => citationOfEvent(mapped(fields), 'x', '97', false)).toThrow(
        expect.objectContaining({ unexpected: true })
      );
  });

  it("throws Java's own message for a short or non-numeric date, or no name", () => {
    const failure = (event: ReturnType<typeof mapped>) => {
      try {
        citationOfEvent(event, 'x', '97', false);
      } catch (thrown) {
        const { unexpected, javaMessage } = thrown as {
          unexpected?: boolean;
          javaMessage?: string;
        };
        return [unexpected, javaMessage];
      }
      return undefined;
    };
    expect(failure(mapped({ releaseDate: '2019-0' }))).toEqual([
      undefined,
      'begin 6, end 7, length 6',
    ]);
    expect(failure(mapped({ releaseDate: '201' }))).toEqual([
      undefined,
      'begin 0, end 4, length 3',
    ]);
    expect(failure(mapped({ releaseDate: '2019-0x-01' }))).toEqual([
      undefined,
      'For input string: "x"',
    ]);
    const unnamed = mapped();
    unnamed.properties.displayName = null;
    expect(failure(unnamed)).toEqual([undefined, 'Title or id can not be null']);
  });
});

describe('StaticCitation', () => {
  it("reads Europe PMC's first result as Java does, and writes text, BibTeX and RIS", () => {
    const citation = staticCitationFrom({ resultList: { result: [europePmc] } });
    expect(formatStaticCitation(citation, 'txt', null)).toBe(
      'Doe J. A paper. A Journal. 2020 Nov;7(3) 1-9. doi: 10.1/x. PubMed PMID: 12345. '
    );
    expect(formatStaticCitation(citation, 'bib', 'd')).toBe(
      '@article{12345,\nTitle = {A paper.},\nAuthor = {Doe, J},\nJournal = {A Journal},\nNumber = {3},\nVolume = {7},\n' +
        'ISSN = {1234-5678},\nPages = {1-9},\nYear = {2020},\nMonth = {Nov},\nDOI = {10.1/x},\nURL = {https://doi.org/10.1/x},\n' +
        'Note = {Provided by Reactome. Citation Accessed on d},\n}'
    );
    expect(formatStaticCitation(citation, 'ris', 'd')).toMatch(
      /TY {2}- JOUR\n[\s\S]*JO {2}- A Journal\nIS {2}- 3\nVL {2}- 7\nSN {2}- 1234-5678\nSP {2}- 1-9\nER {2}- \n$/
    );
  });

  it('reads a map and a list as Java prints them, and treats what Java cannot read as no citation', () => {
    const one = (changes: Record<string, unknown>) =>
      staticCitationFrom({ resultList: { result: [{ ...europePmc, ...changes }] } });
    expect(one({ pageInfo: { a: 1, b: [2, null] } }).pages).toBe('{a=1, b=[2, null]}');
    expect(one({ journalInfo: null }).year).toBe(undefined);
    expect(one({ authorList: { author: null } }).authors).toBe(null);
    for (const changes of [
      { pmcid: null },
      { journalInfo: 'x' },
      { journalInfo: { journal: [1] } },
      { journalInfo: { monthOfPublication: 2147483648 } },
      { authorList: null },
      { authorList: { author: 'x' } },
    ])
      expect(() => one(changes)).toThrow();
    expect(one({ journalInfo: { monthOfPublication: 2147483647 } }).month).toBe(null);
  });

  it("casts the authors as Java's formatters do, outside its try", () => {
    const failure = (authors: unknown, ext: string) => {
      try {
        // Unchecked, as staticCitationFrom leaves them.
        formatStaticCitation(
          { ...event(), authors: authors as NonNullable<Citation['authors']> },
          ext,
          'd'
        );
      } catch (thrown) {
        const { unexpected, javaMessage } = thrown as {
          unexpected?: boolean;
          javaMessage?: string;
        };
        return unexpected ? 'NPE' : javaMessage;
      }
      return undefined;
    };
    const cce = (from: string, to: string) =>
      `class ${from} cannot be cast to class ${to} (${from} and ${to} are in module java.base of loader 'bootstrap')`;
    expect(failure(['x'], 'txt')).toBe(cce('java.lang.String', 'java.util.Map'));
    expect(failure([[1]], 'bib')).toBe(cce('java.util.ArrayList', 'java.util.Map'));
    expect(failure([null], 'ris')).toBe('NPE');
    expect(failure([{ lastName: 5 }], 'bib')).toBe(cce('java.lang.Integer', 'java.lang.String'));
    expect(failure([{ lastName: 'a', firstName: true }], 'ris')).toBe(
      cce('java.lang.Boolean', 'java.lang.String')
    );
    // By full name too, to String, one author at a time: the first misfit wins.
    expect(failure([{ fullName: 2 ** 40 }, null], 'txt')).toBe(
      cce('java.lang.Long', 'java.lang.String')
    );
    expect(failure([null, { fullName: 5 }], 'txt')).toBe('NPE');
    expect(failure([{ fullName: 5 }, 'x'], 'txt')).toBe(
      cce('java.lang.Integer', 'java.lang.String')
    );
    // Only the names a format reads are cast.
    expect(failure([{ fullName: 'A B', lastName: 5 }], 'txt')).toBe(undefined);
    expect(failure([{ lastName: 'a', initials: 'b', fullName: 5 }], 'bib')).toBe(undefined);
  });
});

vi.mock('./graph.ts', async () => ({
  read: async (cypher: string, params: unknown) => {
    // The release as the service reads it: releaseNumber, not another property.
    if (cypher === 'MATCH (n:DBInfo) RETURN n.releaseNumber AS version LIMIT 1')
      return [{ version: 97 }];
    const shared = globalThis as { graphAsked?: unknown; graphRows?: unknown[] };
    shared.graphAsked = params;
    return shared.graphRows ?? [];
  },
  configured: () => true,
  close: async () => {},
  envSetting: (key: string, fallback = '') => process.env[key] || fallback,
}));

/** What the stand-in Europe PMC answers, when a test sets it: its JSON, or its whole reply. */
const europePmcStub = globalThis as {
  pmcAnswer?: unknown;
  pmcReply?: (response: ServerResponse) => void;
};

/**
 * A loopback server that answers every request with `reply`'s bytes as they
 * are, and its address; undici's failures on what a server sends (spec 033
 * T026b's review).
 */
async function rawServer(reply: string) {
  const server = createTcpServer((socket) => {
    socket.on('error', () => undefined);
    socket.on('data', () => socket.end(reply));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    base: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    close: () => server.close(),
  };
}

/** What a server sends that undici fails on, each the server's failure. */
const UNDICI_REFUSES: [string, string][] = [
  [
    "headers past undici's limit",
    `HTTP/1.1 200 OK\r\nX: ${'a'.repeat(70_000)}\r\nContent-Length: 0\r\n\r\n`,
  ],
  [
    'gzip that is not',
    'HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: 10\r\n\r\nnotgzip!!!',
  ],
  [
    'brotli that is not',
    'HTTP/1.1 200 OK\r\nContent-Encoding: br\r\nContent-Length: 10\r\n\r\nnotbrotli!',
  ],
  [
    "a redirect to itself, past undici's count",
    'HTTP/1.1 302 Found\r\nLocation: /again\r\nContent-Length: 0\r\n\r\n',
  ],
  [
    'a redirect to another scheme',
    'HTTP/1.1 302 Found\r\nLocation: ftp://example.invalid/x\r\nContent-Length: 0\r\n\r\n',
  ],
  [
    'a redirect to no URL',
    'HTTP/1.1 302 Found\r\nLocation: http://[::1\r\nContent-Length: 0\r\n\r\n',
  ],
  ['a status line of 000', 'HTTP/1.1 000 Bad\r\nContent-Length: 0\r\n\r\n'],
];

/** dns.lookup, which the global fetch asks, failing with `code`. */
const lookupFails = (code: string) =>
  vi.spyOn(dns, 'lookup').mockImplementation(((
    name: string,
    options: unknown,
    callback?: (error: Error) => void
  ) => {
    const done = typeof options === 'function' ? (options as typeof callback) : callback;
    const error = Object.assign(new Error(`getaddrinfo ${code} ${name}`), { code });
    process.nextTick(() => done?.(error));
  }) as unknown as typeof dns.lookup);

/** What the stand-in graph answers, and what it was last asked. */
const graph = globalThis as { graphAsked?: unknown; graphRows?: unknown[] };

describe('the citation endpoints', () => {
  let base: string;
  let server: Server;
  let pmc: Server;
  let pmcAsked: (string | undefined)[] = [];

  beforeAll(async () => {
    const { createServer } = await import('node:http');
    pmc = createServer((request, response) => {
      pmcAsked.push(request.url);
      if (europePmcStub.pmcReply) {
        europePmcStub.pmcReply(response);
        return;
      }
      response.setHeader('Content-Type', 'application/json');
      response.end(
        JSON.stringify(
          (globalThis as { pmcAnswer?: unknown }).pmcAnswer ?? {
            resultList: { result: [europePmc] },
          }
        )
      );
    });
    await new Promise<void>((resolve) => pmc.listen(0, '127.0.0.1', resolve));
    process.env['EUROPE_PMC_URL'] =
      `http://127.0.0.1:${(pmc.address() as AddressInfo).port}/search`;
    const { app } = await import('./server.ts');
    await new Promise<void>((resolve) => {
      server = app().listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    delete process.env['EUROPE_PMC_URL'];
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => pmc.close(resolve));
  });

  it('/static/{id} asks Europe PMC for the PubMed id, and writes the text', async () => {
    pmcAsked = [];
    const response = await fetch(`${base}/ContentService/citation/static/12345`);
    expect([response.status, response.headers.get('content-type')]).toEqual([
      200,
      'text/plain;charset=UTF-8',
    ]);
    expect(await response.text()).toMatch(/^Doe J\. A paper\./);
    expect(pmcAsked).toEqual([
      '/search?query=src%3Amed+ext_id%3A12345&format=json&resultType=core',
    ]);
  });

  it('/pathway/{id} is {} for an id that is no event, and export an empty 200', async () => {
    graph.graphRows = [];
    const pathway = await fetch(`${base}/ContentService/citation/pathway/R-HSA-9?dateAccessed=d`);
    expect([pathway.status, await pathway.text()]).toEqual([200, '{}']);
    // The id from the path, not the path's own words.
    expect(graph.graphAsked).toEqual({ id: 'R-HSA-9' });
    const exported = await fetch(
      `${base}/ContentService/citation/export?isPathway=true&id=xyz&ext=bib&dateAccessed=d`
    );
    expect([exported.status, await exported.text(), exported.headers.get('content-type')]).toEqual([
      200,
      '',
      null,
    ]);
  });

  // An event as graph-core's enhanced query loads it, with nothing related.
  const eventRow = (schemaClass: string, labels: string[]) => ({
    root: {
      id: 1,
      labels: ['DatabaseObject', 'Event', ...labels],
      props: {
        dbId: 9,
        stId: 'R-HSA-9',
        displayName: 'An event',
        releaseDate: '2020-06-15',
        doi: '10.3180/R-HSA-9.1',
        schemaClass,
      },
    },
    order: [],
    nodes: [],
    relationships: [],
  });

  it("/pathway/{id} cites the event by the id as given; only a pathway's by its DOI", async () => {
    try {
      graph.graphRows = [eventRow('Pathway', ['Pathway'])];
      const pathway = (await (
        await fetch(`${base}/ContentService/citation/pathway/9?dateAccessed=d`)
      ).json()) as unknown;
      // Asked by a versioned stable id, neither its stId nor its dbId: the
      // link names the id as given.
      graph.graphRows = [eventRow('Reaction', ['ReactionLikeEvent', 'Reaction'])];
      const reaction = (await (
        await fetch(`${base}/ContentService/citation/pathway/R-HSA-9.1?dateAccessed=d`)
      ).json()) as unknown;
      expect([pathway, reaction]).toEqual([
        {
          imageCitation:
            'Image Citation for An event. Reactome, 97, https://doi.org/10.3180/R-HSA-9.1 (d)',
          pathwayCitation:
            'The Reactome Consortium (2020). An event. Reactome, 97, https://doi.org/10.3180/R-HSA-9.1 (d)',
        },
        {
          imageCitation:
            'Image Citation for An event. Reactome, 97, https://reactome.org/content/detail/R-HSA-9.1 (d)',
          pathwayCitation:
            'The Reactome Consortium (2020). An event. Reactome, 97, https://reactome.org/content/detail/R-HSA-9.1 (d)',
        },
      ]);
    } finally {
      graph.graphRows = [];
    }
  });

  it('export writes each format as its own type and extension', async () => {
    for (const [ext, type, extension] of [
      ['bib', 'application/x-bibtex;charset=UTF-8', 'bib'],
      ['ris', 'application/x-research-info-systems;charset=UTF-8', 'ris'],
      ['txt', 'text/plain;charset=UTF-8', 'txt'],
    ]) {
      const response = await fetch(
        `${base}/ContentService/citation/export?isPathway=false&id=12345&ext=${ext}&dateAccessed=d`
      );
      expect([
        ext,
        response.status,
        response.headers.get('content-type'),
        response.headers.get('content-disposition'),
      ]).toEqual([ext, 200, type, `attachment; filename="reactome_citation_12345.${extension}"`]);
    }
  });

  // CitationController.exportIdentifier (spec 033 T034): the query form's
  // answer, isPathway=true, dated today in UTC, `ext` text by default. The
  // types and file names are Java's, measured on beta 2 Dec 2026 for a
  // pathway by stId and dbId, a reaction, a protein and an unknown id.
  describe('/export/{id}', () => {
    const at = (path: string, init?: RequestInit) =>
      fetch(`${base}/ContentService/citation/export/${path}`, { redirect: 'manual', ...init });
    const read = async (response: Response) => [
      response.status,
      response.headers.get('content-type'),
      response.headers.get('content-disposition'),
      await response.text(),
    ];
    const BIB = ['application/x-bibtex;charset=UTF-8', 'bib'];
    const RIS = ['application/x-research-info-systems;charset=UTF-8', 'ris'];
    const TXT = ['text/plain;charset=UTF-8', 'txt'];

    beforeAll(() => {
      // Only Date: the servers' timers stay real. 23:59 on 1 Dec in New
      // York is 2 Dec in UTC, Java's zone.
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-02T04:59:00Z'));
    });
    afterAll(() => {
      vi.useRealTimers();
      graph.graphRows = [];
    });

    it('is the query form with isPathway=true, dated today; text unless ext is bib or ris', async () => {
      graph.graphRows = [eventRow('Pathway', ['Pathway'])];
      for (const [ext, [type, extension]] of [
        ['?ext=bib', BIB],
        ['?ext=ris', RIS],
        ['?ext=txt', TXT],
        ['', TXT],
        ['?ext=', TXT],
        ['?ext=pdf', TXT],
        ['?ext=BIB', TXT],
        ['?ext=bib&ext=ris', TXT],
      ] as [string, string[]][]) {
        const queryExt = extension === 'txt' ? 'txt' : extension;
        const expected = await read(
          await fetch(
            `${base}/ContentService/citation/export?isPathway=true&id=R-HSA-9&ext=${queryExt}&dateAccessed=Wed%20Dec%2002%202026`
          )
        );
        expect([ext, ...(await read(await at(`R-HSA-9${ext}`)))]).toEqual([ext, ...expected]);
        expect([ext, expected[1], expected[2]]).toEqual([
          ext,
          type,
          `attachment; filename="reactome_citation_R-HSA-9.${extension as string}"`,
        ]);
      }
      // The whole file once: Java's BibTeX, dated in Java's form.
      expect(await (await at('R-HSA-9?ext=bib')).text()).toBe(
        '@misc{R-HSA-9,\nTitle = {An event},\nAuthor = {The Reactome Consortium},\nYear = {2020},\nMonth = {Jun},\n' +
          'DOI = {10.3180/R-HSA-9.1},\nURL = {https://doi.org/10.3180/R-HSA-9.1},\n' +
          'Note = {Provided by Reactome. Citation Accessed on Wed Dec 02 2026},\n}'
      );
    });

    it('names the file, and links an event without a DOI, by the id as given: a dbId, a version', async () => {
      graph.graphRows = [eventRow('Reaction', ['ReactionLikeEvent', 'Reaction'])];
      for (const id of ['9', 'R-HSA-9.1']) {
        const [status, type, disposition, body] = await read(await at(`${id}?ext=ris`));
        expect([status, type, disposition]).toEqual([
          200,
          RIS[0],
          `attachment; filename="reactome_citation_${id}.ris"`,
        ]);
        expect(body).toContain(`UR  - https://reactome.org/content/detail/${id}\n`);
        expect(graph.graphAsked).toEqual({ id: id === '9' ? '9' : 'R-HSA-9' });
      }
    });

    it('names the file by the id decoded but untrimmed, as Java does', async () => {
      // Java writes the path's id decoded (an encoded space, a non-ASCII
      // letter) into the file name as given, and looks up its trimmed form.
      graph.graphRows = [eventRow('Reaction', ['ReactionLikeEvent', 'Reaction'])];
      const [status, , disposition] = await read(await at('%20R-HSA-9.1%C3%A9?ext=ris'));
      expect(status).toBe(200);
      expect(disposition).toBe('attachment; filename="reactome_citation_ R-HSA-9.1\u00e9.ris"');
      expect(graph.graphAsked).toEqual({ id: 'R-HSA-9' });
    });

    it('is an empty 200, no type nor file, for an id that is no event or nothing', async () => {
      for (const rows of [
        [],
        [
          {
            ...eventRow('Pathway', []),
            root: {
              id: 1,
              labels: ['DatabaseObject', 'PhysicalEntity', 'EntityWithAccessionedSequence'],
              props: { dbId: 9, stId: 'R-HSA-9', schemaClass: 'EntityWithAccessionedSequence' },
            },
          },
        ],
      ]) {
        graph.graphRows = rows;
        for (const ext of ['', '?ext=bib'])
          expect(await read(await at(`R-HSA-9${ext}`))).toEqual([200, null, null, '']);
      }
    });

    it("answers HEAD, any Accept, a trailing slash's 301, and POST's 405 as the other routes", async () => {
      graph.graphRows = [eventRow('Pathway', ['Pathway'])];
      const head = await at('R-HSA-9?ext=bib', { method: 'HEAD' });
      expect([head.status, head.headers.get('content-type')]).toEqual([200, BIB[0]]);
      for (const accept of ['application/json', 'image/png']) {
        const negotiated = await at('R-HSA-9?ext=bib', { headers: { Accept: accept } });
        expect([accept, negotiated.status, negotiated.headers.get('content-type')]).toEqual([
          accept,
          200,
          BIB[0],
        ]);
      }
      const slashed = await at('R-HSA-9/?ext=bib');
      expect([slashed.status, slashed.headers.get('location')]).toEqual([
        301,
        '/ContentService/citation/export/R-HSA-9?ext=bib',
      ]);
      const post = await at('R-HSA-9?ext=bib', { method: 'POST' });
      expect([post.status, ((await post.json()) as { messages: string[] }).messages]).toEqual([
        405,
        ["Request method 'POST' not supported"],
      ]);
    });

    it("is Java's 500 for an event it cannot cite", async () => {
      graph.graphRows = [
        {
          ...eventRow('Reaction', ['ReactionLikeEvent', 'Reaction']),
          root: {
            id: 1,
            labels: ['DatabaseObject', 'Event', 'ReactionLikeEvent', 'Reaction'],
            props: { dbId: 9, stId: 'R-HSA-9', displayName: 'A reaction', schemaClass: 'Reaction' },
          },
        },
      ];
      const response = await at('R-HSA-9');
      expect([
        response.status,
        ((await response.json()) as { messages: string[] }).messages,
      ]).toEqual([500, ['Something unexpected happened and the error has been reported.']]);
    });
  });

  describe('javaToday', () => {
    it("is LocalDate.now() in UTC as exportIdentifier writes it: 'EEE MMM dd yyyy', English", async () => {
      const { javaToday } = await import('./citation-endpoints.ts');
      // Node's own zone not UTC, so a day read in it would show.
      const zone = process.env['TZ'];
      process.env['TZ'] = 'America/New_York';
      onTestFinished(() => {
        if (zone === undefined) delete process.env['TZ'];
        else process.env['TZ'] = zone;
      });
      // Java's own example, and the day in UTC whatever node's zone.
      expect(javaToday(new Date('2022-04-05T12:00:00Z'))).toBe('Tue Apr 05 2022');
      expect(javaToday(new Date('2026-12-01T23:59:59-05:00'))).toBe('Wed Dec 02 2026');
      expect(javaToday(new Date('2026-12-02T00:00:00+01:00'))).toBe('Tue Dec 01 2026');
      // Every month and day name, as Locale.ENGLISH's SHORT_STANDALONE.
      expect(
        Array.from({ length: 12 }, (_, month) => javaToday(new Date(Date.UTC(2027, month, 1))))
      ).toEqual([
        'Fri Jan 01 2027',
        'Mon Feb 01 2027',
        'Mon Mar 01 2027',
        'Thu Apr 01 2027',
        'Sat May 01 2027',
        'Tue Jun 01 2027',
        'Thu Jul 01 2027',
        'Sun Aug 01 2027',
        'Wed Sep 01 2027',
        'Fri Oct 01 2027',
        'Mon Nov 01 2027',
        'Wed Dec 01 2027',
      ]);
    });
  });

  it('/static/{id} is "unable to fetch" for an answer Java cannot read: Europe PMC\'s 502', async () => {
    europePmcStub.pmcAnswer = { resultList: { result: [{ ...europePmc, journalInfo: [] }] } };
    try {
      const response = await fetch(`${base}/ContentService/citation/static/12345`);
      expect([
        response.status,
        response.headers.get('content-type'),
        await response.text(),
      ]).toEqual([502, 'text/plain;charset=UTF-8', 'Unable to fetch static citation']);
    } finally {
      delete europePmcStub.pmcAnswer;
    }
  });

  describe("/static/{id}: Europe PMC's failures are not the service's 500", () => {
    const UNABLE = 'Unable to fetch static citation';
    const staticCitation = async () => {
      const response = await fetch(`${base}/ContentService/citation/static/12345`);
      return [
        response.status,
        response.headers.get('content-type'),
        response.headers.get('cache-control'),
        await response.text(),
      ];
    };
    /** The answer, as /static/{id} answers when Europe PMC replies so. */
    const whenEuropePmc = async (reply: (response: ServerResponse) => void) => {
      europePmcStub.pmcReply = reply;
      try {
        return await staticCitation();
      } finally {
        delete europePmcStub.pmcReply;
      }
    };
    const failed = (status: number) => [status, 'text/plain;charset=UTF-8', 'no-store', UNABLE];

    it.each([404, 500, 503, 301])(
      'a %i from Europe PMC is its failure, the 502',
      async (status) => {
        expect(
          await whenEuropePmc((response) => {
            response.statusCode = status;
            response.end('{}');
          })
        ).toEqual(failed(502));
      }
    );

    it('an answer that is not JSON, or cut short, is its failure, the 502', async () => {
      expect(await whenEuropePmc((response) => response.end('<html>'))).toEqual(failed(502));
      expect(
        await whenEuropePmc((response) => {
          response.writeHead(200, { 'content-length': '100' });
          response.write('{"resultList"');
          setTimeout(() => response.destroy(), 20);
        })
      ).toEqual(failed(502));
    });

    it("an answer that finds nothing is the asker's unknown id: the 404", async () => {
      europePmcStub.pmcAnswer = { hitCount: 0, resultList: { result: [] } };
      try {
        expect(await staticCitation()).toEqual(failed(404));
      } finally {
        delete europePmcStub.pmcAnswer;
      }
    });

    it('Europe PMC timing out is the 504, after EUROPE_PMC_TIMEOUT_MS', async () => {
      process.env['EUROPE_PMC_TIMEOUT_MS'] = '200';
      let held: ServerResponse | undefined;
      const started = Date.now();
      try {
        expect(
          await whenEuropePmc((response) => {
            held = response;
          })
        ).toEqual(failed(504));
        // The setting's 200 ms, not the default 30 s.
        expect(Date.now() - started).toBeLessThan(5_000);
      } finally {
        delete process.env['EUROPE_PMC_TIMEOUT_MS'];
        held?.destroy();
      }
    });

    it("undici's own timeout (connecting, inside the deadline) is the 504", async () => {
      const timedOut = Object.assign(new Error('Connect Timeout Error'), {
        code: 'UND_ERR_CONNECT_TIMEOUT',
      });
      const real = globalThis.fetch;
      // Only Europe PMC's request fails; the test's own reaches the service.
      const mocked = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation((input, init) =>
          String(input).includes('/ContentService/')
            ? real(input, init)
            : Promise.reject(new TypeError('fetch failed', { cause: timedOut }))
        );
      try {
        expect(await staticCitation()).toEqual(failed(504));
      } finally {
        mocked.mockRestore();
      }
    });

    it.each(UNDICI_REFUSES)('%s from Europe PMC is its failure, the 502', async (_case, reply) => {
      const server = await rawServer(reply);
      const before = process.env['EUROPE_PMC_URL'];
      process.env['EUROPE_PMC_URL'] = `${server.base}/search`;
      try {
        expect(await staticCitation()).toEqual(failed(502));
      } finally {
        process.env['EUROPE_PMC_URL'] = before;
        server.close();
      }
    });

    it('an answer that is JSON but no search, or an empty list with no hitCount of 0, is its failure, the 502', async () => {
      for (const answer of [
        {},
        { hitCount: 0 },
        { resultList: { result: [] } },
        { hitCount: 3, resultList: { result: [] } },
        // A month Java's Integer.parseInt refuses: its NumberFormatException, in its try.
        { resultList: { result: [{ ...europePmc, journalInfo: { monthOfPublication: 'x' } }] } },
      ]) {
        europePmcStub.pmcAnswer = answer;
        try {
          expect([answer, await staticCitation()]).toEqual([answer, failed(502)]);
        } finally {
          delete europePmcStub.pmcAnswer;
        }
      }
    });

    it("a fault of node's own reading the record stays Java's 500, with Java's text", async () => {
      // A record whose reading throws what Java's reading never does: node's bug.
      const json = vi.spyOn(Response.prototype, 'json').mockResolvedValue({
        get resultList(): never {
          throw new TypeError('a bug of ours');
        },
      });
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        expect(await staticCitation()).toEqual(failed(500));
        expect(warned).toHaveBeenCalledOnce();
      } finally {
        json.mockRestore();
        warned.mockRestore();
      }
    });

    it('Europe PMC refusing the connection, or a name that does not exist, is the 502', async () => {
      const closed = await import('node:http').then(({ createServer }) => createServer());
      await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
      const port = (closed.address() as AddressInfo).port;
      await new Promise((resolve) => closed.close(resolve));
      const before = process.env['EUROPE_PMC_URL'];
      process.env['EUROPE_PMC_URL'] = `http://127.0.0.1:${String(port)}/search`;
      try {
        expect(await staticCitation()).toEqual(failed(502));
        process.env['EUROPE_PMC_URL'] = 'http://europepmc.test/search';
        const lookup = lookupFails('ENOTFOUND');
        try {
          expect(await staticCitation()).toEqual(failed(502));
          expect(lookup).toHaveBeenCalled();
        } finally {
          lookup.mockRestore();
        }
      } finally {
        process.env['EUROPE_PMC_URL'] = before;
      }
    });

    it.each(['EAI_AGAIN', 'EMFILE'])(
      "keeps node's own fault (%s: its own resolver, too many open files) Java's 500",
      async (code) => {
        const before = process.env['EUROPE_PMC_URL'];
        process.env['EUROPE_PMC_URL'] = 'http://europepmc.test/search';
        const lookup = lookupFails(code);
        const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
          expect(await staticCitation()).toEqual(failed(500));
          expect(warned).toHaveBeenCalledOnce();
        } finally {
          lookup.mockRestore();
          warned.mockRestore();
          process.env['EUROPE_PMC_URL'] = before;
        }
      }
    );

    it("export of a paper Europe PMC fails on is still Java's empty 200", async () => {
      europePmcStub.pmcReply = (response) => {
        response.statusCode = 503;
        response.end();
      };
      try {
        const exported = await fetch(
          `${base}/ContentService/citation/export?isPathway=false&id=12345&ext=bib&dateAccessed=d`
        );
        expect([exported.status, await exported.text()]).toEqual([200, '']);
      } finally {
        delete europePmcStub.pmcReply;
      }
    });
  });

  it('export writes the file name as Tomcat writes a header, é as its Latin-1 byte', async () => {
    const url = `${base}/ContentService/citation/export?isPathway=false&id=12345.%E2%82%AC%0D%0Ax%09%7F%C3%A9&ext=bib&dateAccessed=d`;
    // fetch reads a header's bytes as Latin-1, so é here is the byte 0xE9.
    for (const method of ['GET', 'HEAD']) {
      const response = await fetch(url, { method });
      expect([method, response.headers.get('content-disposition')]).toEqual([
        method,
        'attachment; filename="reactome_citation_12345.?  x\t é.bib"',
      ]);
    }
    // A 304 -- Express's, for a matching ETag -- ends with no bytes, so Node
    // does not re-read the header. By node:http: fetch adds Cache-Control:
    // no-cache to a conditional request, which Express then never answers 304.
    const etag = (await fetch(url)).headers.get('etag');
    const { get } = await import('node:http');
    const notModified = await new Promise<IncomingMessage>((resolve, reject) =>
      get(url, { headers: { 'If-None-Match': etag ?? '' } }, (response) => {
        response.resume();
        resolve(response);
      }).on('error', reject)
    );
    expect([
      notModified.statusCode,
      notModified.rawHeaders.includes(
        'attachment; filename="reactome_citation_12345.?  x\t é.bib"'
      ),
    ]).toEqual([304, true]);
  });

  it("writes a Latin-1 file name whatever bytes end the response: a HEAD's Buffer, an empty one", async () => {
    const { writeResult } = await import('./server.ts');
    const { default: express } = await import('express');
    const site = express();
    site.all('/:kind', (request, response) => {
      const answer = {
        status: 200,
        type: 'application/octet-stream',
        headers: { 'Content-Disposition': 'attachment; filename="é"' },
        body: request.params.kind === 'empty' ? Buffer.alloc(0) : Buffer.from('x'),
      };
      if (request.params.kind !== 'twice') return writeResult(response, answer);
      // A first answer that fails to serialise, then the error answer, as
      // the service's catch gives it: the header is converted once.
      try {
        writeResult(response, { ...answer, body: { a: 1n } });
      } catch {
        writeResult(response, { status: 500, body: 'failed' });
      }
    });
    const listening = await new Promise<Server>((resolve) => {
      const started = site.listen(0, '127.0.0.1', () => resolve(started));
    });
    try {
      for (const [method, kind] of [
        ['HEAD', 'bytes'],
        ['GET', 'bytes'],
        ['GET', 'empty'],
        ['GET', 'twice'],
      ] as [string, string][]) {
        const response = await fetch(
          `http://127.0.0.1:${(listening.address() as AddressInfo).port}/${kind}`,
          {
            method,
          }
        );
        expect([method, kind, response.headers.get('content-disposition')]).toEqual([
          method,
          kind,
          'attachment; filename="é"',
        ]);
      }
    } finally {
      await new Promise((resolve) => listening.close(resolve));
    }
  });

  it("/static/{id} is GlobalExceptionHandler's message for an author Java cannot cast, Europe PMC's 502", async () => {
    europePmcStub.pmcAnswer = {
      resultList: { result: [{ ...europePmc, authorList: { author: ['x'] } }] },
    };
    try {
      const response = await fetch(`${base}/ContentService/citation/static/12345`);
      const body = (await response.json()) as { code: number; reason: string; messages: string[] };
      expect([response.status, body.code, body.reason, body.messages]).toEqual([
        502,
        502,
        'BAD_GATEWAY',
        [
          "class java.lang.String cannot be cast to class java.util.Map (java.lang.String and java.util.Map are in module java.base of loader 'bootstrap')",
        ],
      ]);
    } finally {
      delete europePmcStub.pmcAnswer;
    }
  });

  it("/pathway/{id}'s two citations are in Java's HashMap order, image first", async () => {
    const { pathwayCitations } = await import('./citation-endpoints.ts');
    expect(Object.keys(pathwayCitations(event(), 'd'))).toEqual([
      'imageCitation',
      'pathwayCitation',
    ]);
  });

  it("/pathway/{id} is Java's 500 for an event it cannot cite", async () => {
    // A reaction with no release date: Java's getReleaseDate().substring NPEs.
    graph.graphRows = [
      {
        root: {
          id: 1,
          labels: ['DatabaseObject', 'Event', 'ReactionLikeEvent', 'Reaction'],
          props: { dbId: 9, stId: 'R-HSA-9', displayName: 'A reaction', schemaClass: 'Reaction' },
        },
        nodes: [],
        relationships: [],
      },
    ];
    try {
      const response = await fetch(
        `${base}/ContentService/citation/pathway/R-HSA-9?dateAccessed=d`
      );
      expect([
        response.status,
        ((await response.json()) as { messages: string[] }).messages,
      ]).toEqual([500, ['Something unexpected happened and the error has been reported.']]);
    } finally {
      graph.graphRows = [];
    }
  });

  it("/download is the download page's citation, naming the release, as Java writes it", async () => {
    const { request } = await import('node:http');
    // node:http, so the Content-Type and the bytes are as the service wrote them.
    const get = (accept?: string) =>
      new Promise<[number, string | undefined, string]>((resolve, reject) => {
        const url = new URL(`${base}/ContentService/citation/download`);
        request(
          {
            host: url.hostname,
            port: url.port,
            path: url.pathname,
            headers: accept ? { Accept: accept } : {},
          },
          (response) => {
            const chunks: Buffer[] = [];
            response.on('data', (chunk: Buffer) => chunks.push(chunk));
            response.on('end', () =>
              resolve([
                response.statusCode ?? 0,
                response.headers['content-type'],
                Buffer.concat(chunks).toString('hex'),
              ])
            );
          }
        )
          .on('error', reject)
          .end();
      });
    const text = '"Name of file", Reactome, 97, https://reactome.org/download-data/';
    expect(await get()).toEqual([
      200,
      'text/plain;charset=UTF-8',
      Buffer.from(text).toString('hex'),
    ]);
    // In the charset Accept names, under the type it names.
    expect(await get('text/plain;x=y;charset=utf-16')).toEqual([
      200,
      'text/plain;x=y;charset=utf-16',
      `feff${Buffer.from(text, 'utf16le').swap16().toString('hex')}`,
    ]);
    // The edge keys by URL alone: only the answer the URL gives without the
    // Accept's parameters is stored, never one written in the charset named.
    const rule = async (accept?: string) =>
      (
        await fetch(`${base}/ContentService/citation/download`, {
          headers: accept ? { Accept: accept } : {},
        })
      ).headers.get('x-cache-rule');
    expect(await rule()).toBe('standard');
    expect(await rule('text/*')).toBe('standard');
    expect(await rule('text/plain;q=0.5')).toBe('standard');
    expect(await rule('text/plain;charset=UTF-16')).toBe('accept');
    expect(await rule('text/plain;x=y')).toBe('accept');
    // A HEAD says how long the answer is, as Java's does.
    const head = await fetch(`${base}/ContentService/citation/download`, { method: 'HEAD' });
    expect(head.headers.get('content-length')).toBe(String(text.length));
    // A charset the JVM only reads: Java's 500, with no message.
    const [cn, , cnBody] = await get('text/plain;charset=ISO-2022-CN');
    expect([
      cn,
      (JSON.parse(Buffer.from(cnBody, 'hex').toString()) as { messages: unknown[] }).messages,
    ]).toEqual([500, [null]]);
    // EBCDIC, as Java's encoder writes it.
    expect((await get('text/plain;charset=IBM037'))[2].slice(0, 4)).toBe('7fd5');
    // An escaped quote takes the added charset in: Spring cannot read its own type back.
    expect((await get('text/plain;x="a\\"b"'))[0]).toBe(500);
    // A quality that fails in sorting, and one that fails when copied.
    expect((await get('text/plain;Q=abc, application/json'))[0]).toBe(500);
    expect((await get('text/plain;Q=abc'))[0]).toBe(500);
    const [status, type, body] = await get('application/json');
    expect([
      status,
      type,
      (JSON.parse(Buffer.from(body, 'hex').toString()) as { messages: string[] }).messages,
    ]).toEqual([
      406,
      'application/json;charset=UTF-8',
      ['Could not find acceptable representation'],
    ]);
  });

  it("is Spring's 400 for a missing parameter", async () => {
    const response = await fetch(
      `${base}/ContentService/citation/export?id=x&ext=bib&dateAccessed=d`
    );
    expect(((await response.json()) as { messages: string[] }).messages).toEqual([
      "Required request parameter 'isPathway' for method parameter type Boolean is not present",
    ]);
  });
});
