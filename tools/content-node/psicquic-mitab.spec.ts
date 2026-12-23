// @vitest-environment node
//
// MITAB 2.5 as psimitab 1.8.6 reads it for the Java ContentService (spec 033
// T007, research-psicquic.md §4): the recorded answers of two services, and
// each of psimitab's own rules, quirks included.
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  MitabError,
  confidences,
  crossReferences,
  parameterGroups,
  quoteAwareSplit,
  readMitab,
} from './psicquic-mitab.ts';

const MITAB = new URL('fixtures/interactors-java/mitab/', import.meta.url);

/** A MITAB 2.5 line from its fifteen columns. */
const line = (columns: string[]) => columns.join('\t');
const COLUMNS = [
  'uniprotkb:P04637',
  'uniprotkb:Q14204',
  'intact:EBI-366083',
  '-',
  'psi-mi:p53_human(display_short)',
  '-',
  'psi-mi:"MI:0018"(two hybrid)',
  'Placeholder et al. (2000)',
  'pubmed:10000001',
  'taxid:9606(human)',
  'taxid:9606(human)',
  'psi-mi:"MI:0915"(physical association)',
  'psi-mi:"MI:0469"(IntAct)',
  'intact:EBI-0000001',
  'intact-miscore:0.56',
];

describe('readMitab, on what two services sent the Java service', () => {
  it.each(readdirSync(MITAB))('reads every line of %s', (file) => {
    const text = gunzipSync(readFileSync(new URL(file, MITAB))).toString('utf8');
    const read = readMitab(text);
    expect(read).toHaveLength(text.split('\n').filter(Boolean).length);
    expect(read.every((i) => i.interactorA && i.interactorB)).toBe(true);
    // Each service's own score: what the per-resource clients read (§7).
    const types = new Set(read.flatMap((i) => i.confidences.map((c) => c.type)));
    expect(types.has(file.startsWith('mint') ? 'intact-miscore' : 'score')).toBe(true);
  });
});

describe('readMitab, one line', () => {
  it('reads the fifteen columns into their parts', () => {
    const [read] = readMitab(`${line(COLUMNS)}\n`);
    expect(read?.interactorA?.identifiers).toEqual([
      { database: 'uniprotkb', identifier: 'P04637', text: null },
    ]);
    expect(read?.interactorA?.aliases).toEqual([
      { dbSource: 'psi-mi', name: 'p53_human', aliasType: 'display_short' },
    ]);
    expect(read?.interactorA?.organism).toEqual([
      { database: 'taxid', identifier: '9606', text: 'human' },
    ]);
    expect(read?.detectionMethods).toEqual([
      { database: 'psi-mi', identifier: 'MI:0018', text: 'two hybrid' },
    ]);
    expect(read?.publications).toEqual([
      { database: 'pubmed', identifier: '10000001', text: null },
    ]);
    expect(read?.confidences).toEqual([{ type: 'intact-miscore', value: '0.56', text: null }]);
  });

  it('drops an empty field, so the columns after it move left, as Java reads them', () => {
    expect(quoteAwareSplit('a\t\tb', '\t', false)).toEqual(['a', 'b']);
    const shifted = [...COLUMNS];
    shifted[3] = '';
    const [read] = readMitab(line(shifted));
    // The alias column now holds A's second alias column; the method, the authors.
    expect(read?.interactorB?.alternativeIdentifiers).toEqual([
      { database: 'psi-mi', identifier: 'p53_human', text: 'display_short' },
    ]);
  });

  it('skips a line that starts with #, and counts it', () => {
    expect(() => readMitab(`#ID(s) interactor A\n${line(COLUMNS)}\nnot mitab`)).toThrow(
      'Exception parsing line 2:'
    );
  });

  it('ends lines at \\n, \\r and \\r\\n, with no line after a final break', () => {
    expect(readMitab(`${line(COLUMNS)}\r\n${line(COLUMNS)}\r${line(COLUMNS)}\n`)).toHaveLength(3);
  });

  it('fails a blank line on its own terms, outside the reader’s handling of a bad line', () => {
    const thrown = (() => {
      try {
        readMitab(`${line(COLUMNS)}\n\n${line(COLUMNS)}`);
      } catch (error) {
        return error;
      }
      return null;
    })();
    expect(thrown).toBeInstanceOf(MitabError);
    expect(thrown).toMatchObject({ kind: 'blank', message: 'Empty String passed to create Field' });
  });

  it('fails a line it cannot read as the reader does', () => {
    let thrown: unknown = null;
    try {
      readMitab('uniprotkb:P04637\tnot:a:valid:xref');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(MitabError);
    expect((thrown as MitabError).kind).toBe('line');
    expect((thrown as MitabError).message).toMatch(/^Exception parsing line 0: /);
  });

  // The cause once read "null or empety. We can have a interaction without
  // interactors". It reaches no answer: readers get Java's exception message,
  // the line's columns, which stays as Java writes it.
  it('refuses a line with neither interactor, its cause spelled as meant', () => {
    let thrown: unknown = null;
    try {
      readMitab(Array.from({ length: 15 }, () => '-').join('\t'));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(MitabError);
    const { message, javaMessage } = thrown as MitabError;
    expect(message).toContain(
      "Both interactors are null or empty. We can't have an interaction without interactors"
    );
    expect(javaMessage).toBe(`Exception parsing line 0: [${Array(15).fill('-').join(', ')}]`);
  });

  it('gives no interactor for a side whose every column is -', () => {
    const one = [...COLUMNS];
    one[1] = '-';
    one[3] = '-';
    one[5] = '-';
    one[10] = '-';
    const [read] = readMitab(line(one));
    expect(read?.interactorB).toBeNull();
    expect(read?.interactorA).not.toBeNull();
  });

  it('refuses a line of more than MITAB 2.5’s columns rather than read it in part', () => {
    expect(() => readMitab(line([...COLUMNS, '-']))).toThrow(/more than MITAB 2.5's 15 columns/);
  });
});

/** psimitab's own answers for 4,028 fields (fixtures/MitabProbe.java, on JDK 11). */
const FIELDS = readFileSync(new URL('fixtures/psicquic-mitab-fields.txt', import.meta.url), 'utf8')
  .split('\n')
  .filter((row) => row !== '' && !row.startsWith('#'))
  .map((row) => {
    // mode, a tab, the field, then "\t=> " and Java's answer, which may hold a tab itself.
    const tab = row.indexOf('\t');
    const arrow = row.indexOf('\t=> ', tab + 1);
    const field = row.slice(tab + 1, arrow).replaceAll('\\t', '\t');
    return { mode: row.slice(0, tab), field, java: row.slice(arrow + '\t=> '.length) };
  });

/** What the port gives for a fixture row, written as the probe writes Java's. */
function ported(mode: string, field: string): string {
  const list = (parts: string[]) => `[${parts.join(', ')}]`;
  try {
    if (mode === 'split|') return list(quoteAwareSplit(field, '|', false));
    if (mode === 'split|q') return list(quoteAwareSplit(field, '|', true));
    if (mode === 'split:()') return list(quoteAwareSplit(field, ':()', true));
    if (mode === 'splittab') return list(quoteAwareSplit(field, '\t', false));
    if (mode === 'xref')
      return crossReferences(field)
        .map((x) => `${x.database}|${x.identifier}|${String(x.text)};`)
        .join('');
    if (mode === 'conf')
      return confidences(field)
        .map((x) => `${x.type}|${x.value}|${String(x.text)};`)
        .join('');
  } catch (error) {
    return `THROWS ${error instanceof Error ? error.message : String(error)}`;
  }
  throw new Error(`unknown mode ${mode}`);
}

describe('quoteAwareSplit and the field readers, as psimitab 1.8.6 itself answers', () => {
  it('gives psimitab’s answer for every field of the fixture, its refusals word for word', () => {
    const wrong = FIELDS.filter(({ mode, field, java }) => {
      // The fixture names the exception's class; the port's message is what is compared.
      const expected = java.replace(/^THROWS [A-Za-z]+: /, 'THROWS ');
      return ported(mode, field) !== expected;
    }).map(({ mode, field }) => `${mode} ${JSON.stringify(field)}`);
    expect(wrong.slice(0, 10)).toEqual([]);
    expect(wrong).toHaveLength(0);
  });

  it('holds the cases it is for: thousands, hundreds of refusals, every mode', () => {
    expect(FIELDS.length).toBeGreaterThan(4000);
    expect(FIELDS.filter(({ java }) => java.startsWith('THROWS')).length).toBeGreaterThan(400);
    expect(new Set(FIELDS.map(({ mode }) => mode))).toEqual(
      new Set(['split|', 'split|q', 'split:()', 'splittab', 'xref', 'conf'])
    );
  });
});

describe('psimitab’s rules, one by one (each as Java gives it)', () => {
  it('keeps a quoted delimiter, and the quotes unless asked to remove them', () => {
    expect(quoteAwareSplit('"aaa|aaa"|bbb', '|', false)).toEqual(['"aaa|aaa"', 'bbb']);
    expect(quoteAwareSplit('psi-mi:"MI:0018"(two hybrid)', ':()', true)).toEqual([
      'psi-mi',
      'MI:0018',
      'two hybrid',
    ]);
    expect(quoteAwareSplit('"aa\\"a|a\\"aa"|bbb', '|', true)).toEqual(['aa"a|a"aa', 'bbb']);
  });

  it('does not split within the bracket that opened, and counts only that bracket', () => {
    expect(quoteAwareSplit('db:id(text (with) parts:here)', ':()', true)).toEqual([
      'db',
      'id',
      'text (with) parts:here',
    ]);
    expect(quoteAwareSplit('db:id(a [b) c', ':()', true)).toEqual(['db', 'id', 'a [b', ' c']);
  });

  it('repeats the last value for a - after it, as Java’s loop does', () => {
    expect(crossReferences('psi-mi:"MI:0018"(two hybrid)|-')).toEqual([
      { database: 'psi-mi', identifier: 'MI:0018', text: 'two hybrid' },
      { database: 'psi-mi', identifier: 'MI:0018', text: 'two hybrid' },
    ]);
    expect(crossReferences('-|psi-mi:"MI:0018"')).toEqual([
      { database: 'psi-mi', identifier: 'MI:0018', text: null },
    ]);
  });

  it('reads the expansions a bare word stands for', () => {
    expect(crossReferences('spoke')).toEqual([
      { database: 'psi-mi', identifier: 'MI:1060', text: 'spoke expansion' },
    ]);
  });

  it('keeps a confidence’s text untrimmed, and a bare value is not-defined free text', () => {
    expect(confidences('author score:0.8( high )')).toEqual([
      { type: 'author score', value: '0.8', text: ' high ' },
    ]);
    expect(confidences('0.7')).toEqual([{ type: 'not-defined', value: '0.7', text: 'free-text' }]);
    expect(confidences('-:-')).toEqual([{ type: '-', value: '-', text: null }]);
  });
});

/**
 * An upload's MITAB 2.6 to 2.8 lines, as psimitab 1.8.6 judges them
 * (fixtures/MitabLineProbe.java, on JDK 11): each line the first of
 * custom-interactors/psimitab-27.txt with "-" up to 46 columns, cut or
 * extended to its length, its columns (numbered from 1) set.
 */
describe('readMitab with longerLines, against psimitab on 281 lines', () => {
  const table = JSON.parse(
    readFileSync(new URL('fixtures/psimitab-later-columns.json', import.meta.url), 'utf8')
  ) as { lines: { columns: Record<string, string>; accepted: boolean; length?: number }[] };
  const [first = ''] = readFileSync(
    new URL('fixtures/custom-interactors/psimitab-27.txt', import.meta.url),
    'utf8'
  ).split('\n');
  const base = first.split('\t');
  while (base.length < 46) base.push('-');

  it('reads the lines psimitab reads, and refuses the others', () => {
    const differ: string[] = [];
    for (const { columns, accepted, length = 46 } of table.lines) {
      const built = base.slice(0, Math.min(length, 46));
      while (built.length < length) built.push('');
      for (const [n, value] of Object.entries(columns)) built[Number(n) - 1] = value;
      let read = true;
      try {
        readMitab(built.join('\t'), { longerLines: true });
      } catch (error) {
        if (!(error instanceof MitabError)) throw error;
        read = false;
      }
      if (read !== accepted) differ.push(`${JSON.stringify(columns)}: Java ${String(accepted)}`);
    }
    expect(differ).toEqual([]);
    expect(table.lines.filter((l) => l.accepted)).toHaveLength(140);
  });
});

/**
 * psimitab's parameter pattern, as ParameterImpl.setValue has it. JavaScript's
 * engine tries it in Java's order (greedy, no back-references), so its match
 * and groups are Java's; but a group that matches nothing is "" in Java and
 * undefined here, where the module answers Java's "". Kept only here: on a
 * value that does not match, its nested `(…+…*)+` takes time exponential in
 * the value's length.
 */
const PARAMETER_PATTERN =
  /^([-+]?[0-9]+\.?[0-9]*)+x?([-+]?[0-9]*\.?[0-9]*)?\^?([-+]?[0-9]*\.?[0-9]*)?~?([-+]?[0-9]*\.?[0-9]*)?$/;
const byPattern = (text: string) => {
  const match = PARAMETER_PATTERN.exec(text);
  return match ? [match[2] ?? '', match[3] ?? '', match[4] ?? ''] : null;
};

describe('parameterGroups, psimitab’s parameter pattern without its backtracking', () => {
  const alphabet = ['0', '1', '.', '+', '-', 'x', '^', '~', 'a'];

  // Up to seven (5,380,840 texts) was compared once, none differing, but
  // takes five seconds. Java's own Pattern (JDK 11) was compared once too:
  // every text here, 200,000 random ones and long ones, none differing, and
  // never a null group in a match.
  it('matches as the pattern does, with its groups, every text of up to six of 0 1 . + - x ^ ~ a', () => {
    let texts = [''];
    let compared = 0;
    let matched = 0;
    const differ: string[] = [];
    for (let length = 0; length <= 6; length += 1) {
      for (const text of texts) {
        const want = byPattern(text);
        const got = parameterGroups(text);
        compared += 1;
        if (got) matched += 1;
        if (JSON.stringify(got) !== JSON.stringify(want) && differ.length < 10)
          differ.push(
            `${JSON.stringify(text)}: ${JSON.stringify(want)}, not ${JSON.stringify(got)}`
          );
      }
      if (length < 6) texts = texts.flatMap((text) => alphabet.map((c) => text + c));
    }
    expect(differ).toEqual([]);
    expect(compared).toBe(597_871);
    expect(matched).toBe(36_076);
  });

  it('matches as the pattern does on 20,000 random longer texts, mostly of numbers', () => {
    // A fixed-seed generator, so a failure repeats.
    let seed = 33;
    const random = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    const weighted = ['1', '2', '0', '1', '9', '.', '.', '+', '-', 'x', '^', '~', 'a', ' '];
    const differ: string[] = [];
    let matched = 0;
    for (let n = 0; n < 20_000; n += 1) {
      const length = 8 + random(17);
      let text = '';
      for (let k = 0; k < length; k += 1) text += weighted[random(weighted.length)];
      const want = byPattern(text);
      const got = parameterGroups(text);
      if (got) matched += 1;
      if (JSON.stringify(got) !== JSON.stringify(want) && differ.length < 10)
        differ.push(`${JSON.stringify(text)}: ${JSON.stringify(want)}, not ${JSON.stringify(got)}`);
    }
    expect(differ).toEqual([]);
    expect(matched).toBeGreaterThan(100);
  });

  it('reads a long value that does not match in time in proportion to its length', () => {
    const [first = ''] = readFileSync(
      new URL('fixtures/custom-interactors/psimitab-27.txt', import.meta.url),
      'utf8'
    ).split('\n');
    const base = first.split('\t');
    while (base.length < 46) base.push('-');
    /** Each value of the test, its repeated piece `n` times. */
    const values = (n: number) => [
      '1'.repeat(n) + '!',
      '1.'.repeat(n) + '!',
      '+1'.repeat(n) + '!',
      '-1.1'.repeat(n) + '!',
      '1'.repeat(n) + 'xx',
      '1.'.repeat(n) + '....',
      '+1'.repeat(n) + '^^',
      '1x' + '1'.repeat(n) + '^~~',
      '1' + '+1.'.repeat(n) + 'x1^1~1~',
    ];
    /** The fastest of three reads of a line holding `value`, in ms, and whether each was read. */
    const timed = (value: string) => {
      const columns = [...base];
      columns[29] = `kd:${value}`;
      const text = columns.join('\t');
      let ms = Infinity;
      let read = true;
      for (let run = 0; run < 3; run += 1) {
        const start = performance.now();
        // Not of the form, so taken as text, and the line is read.
        try {
          readMitab(text, { longerLines: true });
        } catch {
          read = false;
        }
        ms = Math.min(ms, performance.now() - start);
      }
      return { ms, read };
    };
    // Each value 16 times as long: in proportion, 16 times the time; in its
    // square, 256 times; by backtracking, a read never done. 64 times (and
    // 100 ms, for a read too quick to time) tells them apart however busy the
    // machine: its load slows both, and the fastest of three is the read it
    // slowed least. A bound in ms failed a push on a loaded machine.
    const longer = values(80_000);
    const slow: string[] = [];
    for (const [at, value] of values(5_000).entries()) {
      const [short, long] = [timed(value), timed(longer[at] ?? '')];
      if (long.ms > 64 * short.ms + 100 || !short.read || !long.read)
        slow.push(
          `${value.slice(0, 8)}…: ${short.ms.toFixed(1)} ms, 16 times as long ${long.ms.toFixed(1)} ms, read ${String(short.read && long.read)}`
        );
    }
    expect(slow).toEqual([]);
  });
});
