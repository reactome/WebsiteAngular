// @vitest-environment node
//
// The input parser (spec 040 T030) against what Java answered, and rule by
// rule against analysis-core's InputFormat at 74e3ffe (line numbers are
// InputFormat.java's unless said otherwise).
//
// Java's answers: the recordings of tools/analysis-types/recorded (demo.tsv,
// gene-name.tsv, metabolomics.tsv and uniprot.tsv, as record.ts sent them),
// the end-to-end recordings' analysis answers whose sample name is an
// example's, the replay's demo fixture, research R12's averages, and the
// corpus's text submissions with the status Java answered them with.
//
// Seen failing, each from a kept copy of parse.ts: listed in the pull request
// that added this (T030's record in tasks.md).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  expressionColumnNames,
  parseSubmission,
  sampleName,
  SubmissionError,
  type Submission,
} from './parse.ts';

const ROOT = join(__dirname, '../../..');
const EXAMPLES = join(ROOT, 'projects/pathway-browser/src/assets/data/analysis-examples');
const RECORDED = join(ROOT, 'tools/analysis-types/recorded');
const HAR = join(ROOT, 'e2e/har');
const REPLAY = join(ROOT, 'tools/analysis-gateway/replay');

const example = (name: string) => readFileSync(join(EXAMPLES, name), 'utf8');
const parsedExample = (name: string) => parseSubmission(example(name));

/** The messages a refused submission carries, or a failure if it parsed. */
function refusal(input: string): readonly string[] {
  try {
    parseSubmission(input);
  } catch (error) {
    expect(error).toBeInstanceOf(SubmissionError);
    expect((error as SubmissionError).status).toBe(400);
    return (error as SubmissionError).messages;
  }
  throw new Error('parsed, not refused');
}

const ids = (submission: Submission) => submission.identifiers.map((i) => i.id);
const expOf = (submission: Submission, id: string) =>
  submission.identifiers.find((i) => i.id === id)?.exp;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
interface Recording {
  route: string;
  status?: number;
  answer: Json;
}
const recordings = (file: string) =>
  JSON.parse(readFileSync(join(RECORDED, file), 'utf8')) as Recording[];

/** Every `{ id, exp }` an answer holds (found entities, interactors, not found). */
function identifierValues(value: Json, out: { id: string; exp: Json[] }[] = []) {
  if (Array.isArray(value)) value.forEach((v) => identifierValues(v, out));
  else if (value !== null && typeof value === 'object') {
    const { id, exp } = value;
    if (typeof id === 'string' && Array.isArray(exp)) out.push({ id, exp });
    Object.values(value).forEach((v) => identifierValues(v, out));
  }
  return out;
}

interface Summarised {
  summary: { sampleName: string; type: string };
  expression?: { columnNames: string[] };
  expressionSummary?: { columnNames: string[] };
  identifiersNotFound?: number;
  warnings?: string[];
}
const isSummarised = (answer: Json): answer is Json & Summarised =>
  answer !== null &&
  typeof answer === 'object' &&
  !Array.isArray(answer) &&
  typeof answer['summary'] === 'object' &&
  answer['summary'] !== null &&
  !Array.isArray(answer['summary']) &&
  typeof answer['summary']['sampleName'] === 'string';

/** What an answer's summary says of the parse: the header, the type, the warnings, the count. */
function expectSummaryOf(answer: Summarised, submission: Submission) {
  expect(sampleName(submission)).toBe(answer.summary.sampleName);
  const columns = (answer.expression ?? answer.expressionSummary)?.columnNames;
  if (columns) expect(expressionColumnNames(submission)).toEqual(columns);
  // AnalysisHelper.java line 114 (analysis-service 9b147e1): no expression column, no expression.
  expect(answer.summary.type).toBe(
    expressionColumnNames(submission).length === 0 ? 'OVERREPRESENTATION' : 'EXPRESSION'
  );
  if (answer.warnings) expect(submission.warnings).toEqual(answer.warnings);
  if (answer.identifiersNotFound !== undefined)
    expect(answer.identifiersNotFound).toBeLessThanOrEqual(submission.identifiers.length);
}

/** Each identifier an answer reports was read, with the values Java read for it. */
function expectValuesOf(answer: Json, submissions: readonly Submission[]) {
  const reported = identifierValues(answer);
  for (const { id, exp } of reported)
    expect(submissions.some((s) => JSON.stringify(expOf(s, id)) === JSON.stringify(exp))).toBe(
      true
    );
  return reported.length;
}

describe('the parser against Java’s recorded answers', () => {
  const demo = parsedExample('demo.tsv');
  const geneNames = parsedExample('gene-name.tsv');
  const metabolomics = parsedExample('metabolomics.tsv');
  const uniprot = parsedExample('uniprot.tsv');
  const bySampleName = new Map(
    [demo, geneNames, metabolomics, uniprot].map((s) => [sampleName(s), s])
  );

  it.each([
    ['expression.json', demo, 6],
    ['gene-names.json', geneNames, 40],
    ['metabolites.json', metabolomics, 40],
  ] as const)(
    '%s: header, type, warnings, and every identifier’s values',
    (file, parsed, least) => {
      let reported = 0;
      for (const { answer } of recordings(file)) {
        if (isSummarised(answer)) expectSummaryOf(answer, parsed);
        reported += expectValuesOf(answer, [parsed]);
      }
      expect(reported).toBeGreaterThanOrEqual(least);
    }
  );

  it('operations.json: the analyses of demo.tsv, gene-name.tsv and P04637, and uniprot.tsv’s mappings', () => {
    let summaries = 0;
    let mapped = 0;
    for (const { route, answer } of recordings('operations.json')) {
      if (route.includes('/import/')) continue; // a stored result read back, not parsed
      if (route.includes('/identifier/P04637')) {
        // IdentifierController hands the path's id to the same parser.
        if (isSummarised(answer)) expectSummaryOf(answer, parseSubmission('P04637'));
        continue;
      }
      if (route.includes('/mapping/') && Array.isArray(answer)) {
        for (const row of answer as { identifier: string }[]) {
          expect(ids(uniprot)).toContain(row.identifier);
          mapped += 1;
        }
        continue;
      }
      if (isSummarised(answer)) {
        const parsed = bySampleName.get(answer.summary.sampleName);
        expect(parsed).toBeDefined();
        expectSummaryOf(answer, parsed as Submission);
        summaries += 1;
      }
      expectValuesOf(answer, [demo, geneNames]);
    }
    expect(summaries).toBeGreaterThanOrEqual(7);
    expect(mapped).toBe(60);
  });

  it('the end-to-end recordings: every analysis of an example, and each not-found list', () => {
    let summaries = 0;
    let lists = 0;
    for (const file of readdirSync(HAR).filter((f) => /^[0-9a-f]{40}\.json$/.test(f))) {
      const text = readFileSync(join(HAR, file), 'utf8');
      if (!text.includes('"sampleName"') && !text.includes('"exp"')) continue;
      const answer = JSON.parse(text) as Json;
      if (isSummarised(answer)) {
        const parsed = bySampleName.get(answer.summary.sampleName);
        if (parsed === undefined) continue; // an input not in the repository
        expectSummaryOf(answer, parsed);
        summaries += 1;
      } else if (Array.isArray(answer) && answer.length > 0) {
        // A not-found list: judged against the example that holds its first identifier.
        const [head] = identifierValues(answer);
        const parsed = [...bySampleName.values()].find((s) => head && expOf(s, head.id));
        if (parsed === undefined) continue;
        expectValuesOf(answer, [parsed]);
        lists += 1;
      }
    }
    expect(summaries).toBeGreaterThanOrEqual(8);
    expect(lists).toBeGreaterThanOrEqual(2);
  });

  it('the replay’s demo: demo.tsv’s identifiers alone, a line each, have no header', () => {
    // compare.spec.ts's fixtures, recorded from Java for the 77 identifiers of
    // demo.tsv sent without the header or values (the text itself was not
    // recorded; this is its reconstruction): the default header's warning,
    // and every identifier in the result's entities, none not found.
    const text = `${ids(demo).join('\n')}\n`;
    const parsed = parseSubmission(text);
    const projection = JSON.parse(
      readFileSync(join(REPLAY, 'fixtures/demo.projection.json'), 'utf8')
    ) as Summarised;
    expectSummaryOf(projection, parsed);
    expect(projection.identifiersNotFound).toBe(0);
    const stored = JSON.parse(
      gunzipSync(readFileSync(join(REPLAY, 'fixtures/demo.result.json.gz'))).toString('utf8')
    ) as Json;
    const found = new Set(identifierValues(stored).map((i) => i.id));
    expect([...found].sort()).toEqual([...ids(parsed)].sort());
    expectValuesOf(stored, [parsed]);
  });

  it('microarray.tsv: research R12’s averages are bit-equal to the rows read', () => {
    // Java's fresh and stored answers for R-HSA-110056, each the average of two submitted rows.
    const microarray = parsedExample('microarray.tsv');
    const average = (a: string, b: string) => {
      const [x = [], y = []] = [expOf(microarray, a), expOf(microarray, b)];
      return x.map((value, i) => (0 + value + (y[i] as number)) / 2);
    };
    expect(average('210559_s_at', '212046_x_at')).toEqual([
      8.527732, 8.419993999999999, 8.6114535, 8.523278, 8.504363999999999,
    ]);
    expect(average('203213_at', '212046_x_at')).toEqual([
      7.9914275, 7.584821, 7.638724, 7.655567, 7.575917499999999,
    ]);
  });

  it('the corpus: every text submission Java answered 200 parses, with identifiers', () => {
    const cases = join(REPLAY, 'corpus/cases');
    let parsed = 0;
    for (const file of readdirSync(cases, { recursive: true, encoding: 'utf8' })) {
      if (!file.endsWith('.json')) continue;
      const kase = JSON.parse(readFileSync(join(cases, file), 'utf8')) as {
        submit: { method: string; path: string; body?: string; bodyFile?: string };
        expect: { status: number };
      };
      const { submit } = kase;
      if (
        submit.method !== 'POST' ||
        !/\/(identifiers|mapping)\/(projection)?(\?|$)/.test(submit.path)
      )
        continue;
      if (kase.expect.status !== 200) continue; // the empty body: Spring's 400, before the parser
      const text =
        submit.bodyFile === undefined
          ? (submit.body as string)
          : submit.bodyFile.startsWith('examples/')
            ? example(submit.bodyFile.slice('examples/'.length))
            : readFileSync(join(REPLAY, 'corpus/inputs', submit.bodyFile), 'utf8');
      const submission = parseSubmission(text);
      expect(submission.identifiers.length).toBeGreaterThan(0);
      parsed += 1;
    }
    expect(parsed).toBe(35);
  });
});

/**
 * Response's patterns as Java writes them, copied from analysis-core 74e3ffe's
 * parser/response/Response.java, lines 32-39 (MESSAGE_NO_HEADER to
 * MESSAGE_START_WITH_HASH), and not taken from parse.ts.
 */
const JAVA = {
  noHeader: 'Missing header. Using a default one.',
  emptyFile: 'There is no file to be analysed.',
  inlineProblem: 'Line {0} has been removed. Invalid value found on Column {1}.',
  emptyLine: 'Line {0} is empty and has been ignored.',
  potentialHeader:
    'The first line seems to be a header. Make sure it is being initialised by # or //.',
  columnMismatch: 'Line {0} does not have {1} column(s). {2} Column(s) found.',
  startWithHash: 'A single line input cannot start with hash or comment.',
};
/** A Java pattern with its arguments, as MessageFormat writes small integers. */
const java = (pattern: string, ...args: number[]) =>
  pattern.replace(/\{(\d)\}/g, (_, i: string) => String(args[Number(i)]));

describe('the messages, each as Java words it', () => {
  it('formats one example of each of Response’s patterns', () => {
    const warningsOf = (input: string) => parseSubmission(input).warnings;
    expect(warningsOf('P1 1\nP2 2')).toEqual([JAVA.noHeader]);
    expect(refusal(' ')).toEqual([JAVA.emptyFile]);
    expect(warningsOf('#h\tv\nP1\tx\nP2\t1')).toEqual([java(JAVA.inlineProblem, 2, 2)]);
    expect(warningsOf('#h\nP1\n\nP2')).toEqual([java(JAVA.emptyLine, 3)]);
    expect(warningsOf('a b c\nP1 1 2')).toEqual([JAVA.potentialHeader]);
    expect(refusal('#h\tv\nP1')).toEqual([java(JAVA.columnMismatch, 2, 2, 1)]);
    expect(refusal('#P1')).toEqual([JAVA.startWithHash]);
  });
});

describe('the parser, rule by rule, as analysis-core reads a submission', () => {
  it('refuses an empty or blank text (parseData, lines 64-67)', () => {
    expect(refusal('')).toEqual([JAVA.emptyFile]);
    expect(refusal(' \r\n\t\n\u000b\u0001')).toEqual([JAVA.emptyFile]);
    // A no-break space is not blank to Java's trim: an identifier of its own.
    expect(ids(parseSubmission('\u00a0'))).toEqual(['\u00a0']);
  });

  describe('one line (isOneLineFile and analyseOneLineFile, lines 106-168)', () => {
    it('splits at \\s, commas and semicolons, under the header [""], no warning', () => {
      expect(parseSubmission('P1, P2;P3\tP4  P5,;\u000bP6')).toEqual({
        columnNames: [''],
        identifiers: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'].map((id) => ({ id, exp: [] })),
        warnings: [],
      });
    });

    it('is one line among blank ones, numbers and all identifiers', () => {
      expect(ids(parseSubmission('\n  \nP1 1.5 2\n\t\n'))).toEqual(['P1', '1.5', '2']);
    });

    it('is refused starting with # or //, untrimmed', () => {
      expect(refusal('#P1 P2')).toEqual([JAVA.startWithHash]);
      expect(refusal('\n//P1 P2\n')).toEqual([JAVA.startWithHash]);
      expect(ids(parseSubmission(' #P1 P2'))).toEqual(['#P1', 'P2']);
    });

    it('trims each identifier as Java does, and keeps the first of each', () => {
      expect(ids(parseSubmission('P1\u0001 P2 P1 p1'))).toEqual(['P1', 'P2', 'p1']);
    });

    it('has no header at all when it holds no identifier', () => {
      const parsed = parseSubmission(',;,');
      expect(parsed).toEqual({ columnNames: [], identifiers: [], warnings: [] });
      expect(sampleName(parsed)).toBeNull();
    });

    it('takes a lone CR as a separator, not a line break', () => {
      expect(ids(parseSubmission('P1\rP2\r'))).toEqual(['P1', 'P2']);
      expect(refusal('#h\rP1\rP2')).toEqual([JAVA.startWithHash]);
    });
  });

  describe('a header (analyseHeaderColumns and getHeaderLabel, lines 176-202, 322-334)', () => {
    it('starts with # or //, one taken off, its columns split at tabs, commas and semicolons', () => {
      expect(parseSubmission('#Name\tA,B;C\nP1 1 2 3').columnNames).toEqual([
        'Name',
        'A',
        'B',
        'C',
      ]);
      expect(parseSubmission('//Gene name\tv\nP1\t1').columnNames).toEqual(['Gene name', 'v']);
      expect(parseSubmission('##x\t#y\nP1 1').columnNames).toEqual(['#x', '#y']);
    });

    it('drops trailing empty columns, and keeps a leading one', () => {
      const trailing = parseSubmission('#N\tA\t\t;\nP1\t1');
      expect(trailing.columnNames).toEqual(['N', 'A']);
      expect(trailing.identifiers).toEqual([{ id: 'P1', exp: [1] }]);
      const leading = parseSubmission('#\tA\tB\nP1 1 2');
      expect(leading.columnNames).toEqual(['', 'A', 'B']);
      expect(sampleName(leading)).toBe('');
    });

    it('trims each name, then escapes it as Java source (commons-lang3 escapeJava)', () => {
      expect(
        parseSubmission('# Café \t"x"\\y\t😀\ta\u000bb\tc\rd\nP1 1 2 3 4').columnNames
      ).toEqual(['Caf\\u00E9', '\\"x\\"\\\\y', '\\uD83D\\uDE00', 'a\\u000Bb', 'c\\rd']);
    });

    it('is the first line not empty, a line of spaces counting', () => {
      // " " is the header line: no column, so every line after it has too many.
      expect(refusal(' \nP1\nP2')).toEqual([
        'Line 2 does not have 0 column(s). 1 Column(s) found.',
        'Line 3 does not have 0 column(s). 1 Column(s) found.',
      ]);
      // Empty lines before it are passed over, unreported, and still counted.
      expect(parseSubmission('\n\n#h\nP1\n\nP2').warnings).toEqual([
        'Line 5 is empty and has been ignored.',
      ]);
    });
  });

  describe('no header (predictFirstLineAsHeader and buildDefaultHeader, lines 211-256)', () => {
    it('reads a first line of fewer than three non-numbers as data, under the default header', () => {
      expect(parseSubmission('P1 1 2\nP2 3 4')).toEqual({
        columnNames: ['', 'col1', 'col2'],
        identifiers: [
          { id: 'P1', exp: [1, 2] },
          { id: 'P2', exp: [3, 4] },
        ],
        warnings: [JAVA.noHeader],
      });
      expect(parseSubmission('P1\nP2').columnNames).toEqual(['']);
    });

    it('takes three or more non-numbers for a header, its names trimmed but not escaped', () => {
      // Java's trim, which takes a control character off a name's end.
      expect(parseSubmission('a\u0001 b c\nA 1 2').columnNames).toEqual(['a', 'b', 'c']);
      expect(parseSubmission('Café x y\nP1 1 2\nP2 3 4')).toEqual({
        columnNames: ['Café', 'x', 'y'],
        identifiers: [
          { id: 'P1', exp: [1, 2] },
          { id: 'P2', exp: [3, 4] },
        ],
        warnings: [JAVA.potentialHeader],
      });
      // Two are not enough: the line is data, its non-number a removed line.
      expect(parseSubmission('id x 1\nP1 1 2')).toEqual({
        columnNames: ['', 'col1', 'col2'],
        identifiers: [{ id: 'P1', exp: [1, 2] }],
        warnings: [JAVA.noHeader, 'Line 1 has been removed. Invalid value found on Column 2.'],
      });
    });

    it('counts a leading separator as a column, as Java’s split does', () => {
      expect(refusal('  P1 1\nP2 2')).toEqual([
        'Line 1 does not have 3 column(s). 2 Column(s) found.',
        'Line 2 does not have 3 column(s). 2 Column(s) found.',
      ]);
    });

    it('keeps a byte order mark: a header behind one is not seen', () => {
      expect(parseSubmission('\ufeff#h\tv\nP1\t1')).toEqual({
        columnNames: ['', 'col1'],
        identifiers: [{ id: 'P1', exp: [1] }],
        warnings: [JAVA.noHeader, 'Line 1 has been removed. Invalid value found on Column 2.'],
      });
    });
  });

  describe('the data lines (analyseContent, lines 264-311)', () => {
    it('reports each empty line, drops the empty lines at the end, and passes over a line of separators', () => {
      expect(parseSubmission('#h\nP1\n\nP2\n \t \n,;,\nP3\n   \n\n\n')).toEqual({
        columnNames: ['h'],
        identifiers: ['P1', 'P2', 'P3'].map((id) => ({ id, exp: [] })),
        warnings: [
          'Line 3 is empty and has been ignored.',
          'Line 5 is empty and has been ignored.',
          'Line 8 is empty and has been ignored.',
        ],
      });
    });

    it('splits lines at LF and CRLF alike', () => {
      const lf = parseSubmission('#h\tc\nP1\t1\n\nP2\t2\n');
      expect(parseSubmission('#h\tc\r\nP1\t1\r\n\r\nP2\t2\r\n')).toEqual(lf);
      expect(lf.warnings).toEqual(['Line 3 is empty and has been ignored.']);
    });

    it('reads a line starting # or // after the header as data', () => {
      expect(ids(parseSubmission('#h\nP1\n#note\n//x'))).toEqual(['P1', '#note', '//x']);
    });

    it('refuses a line with another number of columns, every such line, in order', () => {
      expect(refusal('#h\ta\nP1 1\nP2\nP3 1 2\nP4 x 1')).toEqual([
        'Line 3 does not have 2 column(s). 1 Column(s) found.',
        'Line 4 does not have 2 column(s). 3 Column(s) found.',
        'Line 5 does not have 2 column(s). 3 Column(s) found.',
      ]);
    });

    it('removes a line with a value not a number, naming each bad column', () => {
      expect(parseSubmission('#h\ta\tb\nP1\tx\t1\nP2\t1\ty\nP3\tz\tw\nP4\t1\t2')).toEqual({
        columnNames: ['h', 'a', 'b'],
        identifiers: [{ id: 'P4', exp: [1, 2] }],
        warnings: [
          'Line 2 has been removed. Invalid value found on Column 2.',
          'Line 3 has been removed. Invalid value found on Column 3.',
          'Line 4 has been removed. Invalid value found on Column 2.',
          'Line 4 has been removed. Invalid value found on Column 3.',
        ],
      });
    });

    it('reads values in Double.valueOf’s grammar, and nothing else', () => {
      const good = ['1e3', '+2.5', '.5', '5.', '1f', '2D', '0x1p4', '0X.8P1', 'NaN', '-Infinity'];
      const parsed = parseSubmission(`#h${'\tv'.repeat(good.length)}\nP1 ${good.join(' ')}`);
      expect(expOf(parsed, 'P1')).toEqual([1000, 2.5, 0.5, 5, 1, 2, 16, 1, NaN, -Infinity]);
      for (const bad of ['1.2.3', 'Inf', 'nan', '1e', '0x10', '١', '１', '1_0', '−1'])
        expect(parseSubmission(`#h\tv\nP1 ${bad}\nP2 1`).warnings).toEqual([
          'Line 2 has been removed. Invalid value found on Column 2.',
        ]);
    });

    it('keeps an identifier’s first line, dropping later ones silently; a removed line does not count', () => {
      expect(parseSubmission('#h\tv\nP1\t1\nP2\t2\nP1\t3\np1\t4\nP3\tx\nP3\t5')).toEqual({
        columnNames: ['h', 'v'],
        identifiers: [
          { id: 'P1', exp: [1] },
          { id: 'P2', exp: [2] },
          { id: 'p1', exp: [4] },
          { id: 'P3', exp: [5] },
        ],
        warnings: ['Line 6 has been removed. Invalid value found on Column 2.'],
      });
    });

    it('trims a line as Java does: a no-break space stays, an empty line of it is not empty', () => {
      expect(parseSubmission('#h\nP1\n\u00a0P2\u00a0\n\u00a0\n\u0001\u000bP3\u001f')).toEqual({
        columnNames: ['h'],
        identifiers: ['P1', '\u00a0P2\u00a0', '\u00a0', 'P3'].map((id) => ({ id, exp: [] })),
        warnings: [],
      });
    });

    it('leaves the identifier untrimmed after the line is, and a no-break space inside it', () => {
      const parsed = parseSubmission('#h\tv\nP1\u0001 1\nP2\u00a0P3\t\u00012\u0001');
      expect(parsed.identifiers).toEqual([
        { id: 'P1\u0001', exp: [1] },
        { id: 'P2\u00a0P3', exp: [2] },
      ]);
    });

    it('numbers lines as MessageFormat does, grouped', () => {
      const lines = Array.from({ length: 1202 }, (_, i) => `P${i}`);
      expect(parseSubmission(`#h\n${lines.join('\n')}\n\nP-last`).warnings).toEqual([
        'Line 1,204 is empty and has been ignored.',
      ]);
      expect(refusal(`#h${'\tc'.repeat(999)}\nP1`)).toEqual([
        'Line 2 does not have 1,000 column(s). 1 Column(s) found.',
      ]);
    });
  });
});
