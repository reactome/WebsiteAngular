// @vitest-environment node
//
// The phone measurement's arithmetic and its table (spec 034 T001), without a
// browser: what counts as a page's weight, and that a run sets its own column
// of data-weight.md and keeps everything else.
import { describe, expect, it } from 'vitest';
import { MB, PAGES, cell, options, setColumn, tokenOf, weigh } from './weight.ts';

describe('a page’s weight', () => {
  it('counts each finished response once, by its bytes on the wire', () => {
    const weight = weigh([
      { url: 'https://site.example/', type: 'Document', bytes: 5_000 },
      { url: 'https://site.example/font.woff2', type: 'Font', bytes: 2 * MB },
      // Headers but no end: failed or cut off, so not counted.
      { url: 'https://site.example/never', type: 'Fetch' },
      // An end without headers: not counted either.
      { bytes: 10 },
    ]);
    expect(weight.requests).toBe(2);
    expect(weight.bytes).toBe(2 * MB + 5_000);
    expect(weight.largest.map((r) => r.type)).toEqual(['Font', 'Document']);
  });

  it('is written in megabytes of 1,048,576 bytes, with the request count', () => {
    expect(cell({ bytes: 9_833_889, requests: 75 })).toBe('9.38 MB (75)');
    expect(cell({ bytes: MB, requests: 1 })).toBe('1.00 MB (1)');
  });
});

describe('the eight pages', () => {
  it('are the spec’s table, the results page alone taking a token', () => {
    expect(PAGES).toHaveLength(8);
    expect(PAGES.filter((p) => p.analysis).map((p) => p.label)).toEqual(['Analysis results']);
    expect(PAGES.every((p) => p.path.startsWith('/'))).toBe(true);
  });
});

describe('the table', () => {
  const twoPages = new Map([
    ['Home', '1.00 MB (2)'],
    ['Analysis form', '3.25 MB (40)'],
  ]);

  it('is made, after the text, when the file has none', () => {
    expect(setColumn('# Weight\n', 'Before', twoPages)).toBe(
      [
        '# Weight',
        '',
        '| Page          |       Before |',
        '| ------------- | -----------: |',
        '| Home          |  1.00 MB (2) |',
        '| Analysis form | 3.25 MB (40) |',
        '',
      ].join('\n')
    );
  });

  it('gains a column on the right, keeping the others and the text around it', () => {
    const before = setColumn('# Weight\n\nText.\n', 'Before', twoPages) + '\nAfter the table.\n';
    const after = setColumn(before, 'After', new Map([['Home', '0.50 MB (1)']]));
    expect(after).toBe(
      [
        '# Weight',
        '',
        'Text.',
        '',
        '| Page          |       Before |       After |',
        '| ------------- | -----------: | ----------: |',
        '| Home          |  1.00 MB (2) | 0.50 MB (1) |',
        '| Analysis form | 3.25 MB (40) |             |',
        '',
        'After the table.',
        '',
      ].join('\n')
    );
  });

  it('replaces a column of the same name, and adds a row for a page it lacks', () => {
    const once = setColumn('', 'Before', new Map([['Home', '1.00 MB (2)']]));
    const twice = setColumn(
      once,
      'Before',
      new Map([
        ['Home', '9.99 MB (9)'],
        ['Search', '2.00 MB (3)'],
      ])
    );
    expect(twice).toBe(
      [
        '| Page   |      Before |',
        '| ------ | ----------: |',
        '| Home   | 9.99 MB (9) |',
        '| Search | 2.00 MB (3) |',
        '',
      ].join('\n')
    );
  });
  it('leaves a line in a code block alone, though it starts with a bar', () => {
    const fenced = '```sh\n| not a table |\n```\n\n| Page | A |\n| ---- | -: |\n| Home | 1 |\n';
    expect(setColumn(fenced, 'B', new Map([['Home', '2']]))).toBe(
      '```sh\n| not a table |\n```\n\n| Page |   A |   B |\n| ---- | --: | --: |\n| Home |   1 |   2 |\n'
    );
  });
});

describe('the command line', () => {
  const at = (...args: string[]) => options(args, '2026-12-05', 'default.md');

  it('takes the origin and fills in the rest', () => {
    expect(at('http://localhost:4200')).toEqual({
      origin: 'http://localhost:4200',
      token: undefined,
      column: 'Measured 2026-12-05',
      out: 'default.md',
      json: undefined,
      mapTo: undefined,
    });
    expect(at('https://site.example/', '--token', 'T', '--map-to', '127.0.0.1')).toMatchObject({
      origin: 'https://site.example',
      token: 'T',
      mapTo: '127.0.0.1',
    });
  });

  it('refuses a path, a missing origin and a flag it does not know', () => {
    expect(() => at('https://site.example/content')).toThrow(/not an origin/);
    expect(() => at()).toThrow(/origin/);
    expect(() => at('https://site.example', '--tokn', 'T')).toThrow(/tokn/);
  });
});

describe('the analysis token', () => {
  it('is read from the answer’s summary, and its absence is an error', () => {
    expect(tokenOf({ summary: { token: 'MjAy' } })).toBe('MjAy');
    expect(() => tokenOf({ summary: {} })).toThrow(/without a token/);
    expect(() => tokenOf('busy')).toThrow(/without a token/);
  });
});
