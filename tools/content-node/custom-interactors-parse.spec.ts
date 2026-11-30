// @vitest-environment node
//
// Custom interactor uploads parsed as the Java ContentService parses them
// (spec 033 T019, research R6). Every file of the corpus in
// fixtures/custom-interactors/ is parsed here and compared with Java's own
// result for it, `<case>.java.json`: the answer, byte for byte, or the
// refusal, and each identifier's stored pairs in Java's set order (the
// `byIdentifier` a token read answers from). How each Java result was
// obtained is in that folder's README. T002's recorded uploads are checked
// against their recordings too.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TupleResult } from '../../projects/contract/interactors.ts';
import { RawJson, nonEmptyJson } from './answers.ts';
import {
  type ParsedUpload,
  UploadRefusal,
  messageFormat,
  parseUpload,
} from './custom-interactors-parse.ts';
import { jdk11DoubleText } from './java-double.ts';
import type { Ontology } from './psicquic-score.ts';

const CORPUS = new URL('fixtures/custom-interactors/', import.meta.url);
const RECORDED = new URL('fixtures/interactors-java/', import.meta.url);
const ONTOLOGY = (
  JSON.parse(readFileSync(new URL('fixtures/psicquic-ontology.json', import.meta.url), 'utf8')) as {
    branches: Ontology;
  }
).branches;

/** What UploadProbe.java wrote for a corpus file. */
interface JavaResult {
  status?: number;
  body?: string;
  messages?: string[];
  message?: string | null;
  exception?: string;
  store?: Record<string, StoredInJava[]>;
}
interface StoredInJava {
  idA: string;
  aliasA: string | null;
  idB: string;
  aliasB: string | null;
  score: string;
  evidence: string[] | null;
}

/** The answer as the upload endpoints write it (T023): the summary with the token, then the warnings. */
function answer(parsed: ParsedUpload, name: string, fileName: string | null, content: string) {
  const token = createHash('md5').update(`${name}${content}`, 'utf8').digest('hex');
  const summary = nonEmptyJson<TupleResult['summary']>([
    ['token', token],
    ['interactors', parsed.interactors],
    ['interactions', parsed.interactions],
    ['fileName', fileName],
    ['name', name],
  ]);
  return nonEmptyJson<TupleResult>([
    ['summary', new RawJson(summary)],
    ['warningMessages', parsed.warnings],
  ]);
}

/** The stored pairs as Java's dump lists them: by identifier, each set in its order. */
function stored(parsed: ParsedUpload): Record<string, StoredInJava[]> {
  const out: Record<string, StoredInJava[]> = {};
  for (const [identifier, indices] of [...parsed.byIdentifier].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0
  ))
    out[identifier] = indices.map((i) => {
      const pair = parsed.pairs[i];
      if (!pair) throw new Error(`no pair ${String(i)}`);
      return {
        idA: pair.idA,
        aliasA: pair.aliasA,
        idB: pair.idB,
        aliasB: pair.aliasB,
        score: jdk11DoubleText(pair.confidence),
        evidence: pair.evidence.length > 0 ? pair.evidence : null,
      };
    });
  return out;
}

function refusalOf(content: string): UploadRefusal {
  try {
    parseUpload(content, ONTOLOGY);
  } catch (error) {
    if (error instanceof UploadRefusal) return error;
    throw error;
  }
  throw new Error('parsed, where Java refused');
}

const cases = readdirSync(CORPUS)
  .filter((file) => file.endsWith('.txt'))
  .map((file) => file.slice(0, -'.txt'.length));

describe('the corpus, against Java', () => {
  it('has a Java result for every file', () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
    for (const name of cases) expect(readdirSync(CORPUS)).toContain(`${name}.java.json`);
  });

  for (const name of cases) {
    it(name, () => {
      const content = readFileSync(new URL(`${name}.txt`, CORPUS), 'utf8');
      const java = JSON.parse(
        readFileSync(new URL(`${name}.java.json`, CORPUS), 'utf8')
      ) as JavaResult;
      if (java.status === 200) {
        const parsed = parseUpload(content, ONTOLOGY);
        expect(answer(parsed, `placeholder-${name}`, null, content)).toBe(java.body);
        if (java.store) expect(stored(parsed)).toEqual(java.store);
        return;
      }
      const refusal = refusalOf(content);
      if (java.messages) {
        expect(refusal.exception).toBe(
          'org.reactome.server.interactors.tuple.exception.TupleParserException'
        );
        expect(refusal.messages).toEqual(java.messages);
      } else if (java.status === 400) {
        expect(refusal.exception).toBe(
          'org.reactome.server.interactors.tuple.exception.ParserException'
        );
        expect(refusal.javaMessage).toBe(java.message);
      } else {
        expect(refusal.exception).toBe(java.exception);
        expect(refusal.javaMessage).toBe(java.message);
      }
    });
  }
});

describe("T002's recorded uploads", () => {
  const recorded = (file: string) =>
    JSON.parse(readFileSync(new URL(file, RECORDED), 'utf8')) as {
      request: { path: string; body?: string };
      body: string;
    };
  const nameOf = (path: string) => new URL(path, 'http://x').searchParams.get('name') ?? '';
  // The form and address uploads sent the tuple file record-interactors-java.ts holds.
  const TUPLE = '#ID_A\tID_B\nP04637\tQ14204\nP04637\tQ13409\nQ14204\tQ13409\n';

  for (const [file, fileName] of [
    ['upload-content-tuple.json', null],
    ['upload-content-extended.json', null],
    ['upload-content-psimitab.json', null],
    ['upload-form-tuple.json', 'placeholder.txt'],
    ['upload-url-tuple.json', 'tuple.txt'],
  ] as const) {
    it(file, () => {
      const r = recorded(file);
      const content = r.request.body?.startsWith('http') ? TUPLE : (r.request.body ?? TUPLE);
      const parsed = parseUpload(content, ONTOLOGY);
      expect(answer(parsed, nameOf(r.request.path), fileName, content)).toBe(r.body);
    });
  }
});

describe('the token read sees what Java stored', () => {
  it('stores the extended upload under each id and alias, in the order first stored, the low pair left out', () => {
    const r = JSON.parse(
      readFileSync(new URL('upload-content-extended.json', RECORDED), 'utf8')
    ) as { request: { body: string } };
    const parsed = parseUpload(r.request.body, ONTOLOGY);
    expect([...parsed.byIdentifier.keys()]).toEqual(['P04637', 'TP53', 'Q14204', 'DYNC1H1']);
    expect(parsed.pairs).toEqual([
      {
        idA: 'P04637',
        aliasA: 'TP53',
        idB: 'Q14204',
        aliasB: 'DYNC1H1',
        confidence: 0.8,
        evidence: ['10000001'],
      },
    ]);
  });
});

describe("MessageFormat, as Response.java's messages use it", () => {
  it('groups numbers in thousands', () => {
    expect(messageFormat('Line {0} is empty and has been ignored.', 1234)).toBe(
      'Line 1,234 is empty and has been ignored.'
    );
    expect(messageFormat('{0} entries', 1234567)).toBe('1,234,567 entries');
    expect(messageFormat('Line {0}', 999)).toBe('Line 999');
  });

  it('writes a double with at most three decimals, a list as Java does, null as "null"', () => {
    expect(messageFormat('less than {1}', 3, 0.45)).toBe('less than 0.45');
    expect(messageFormat('fields: {1}', 7, ['ID_A', 'ID_B'])).toBe('fields: [ID_A, ID_B]');
    expect(messageFormat('A: {1}', 1, null)).toBe('A: null');
  });

  it('leaves a placeholder with no argument as it is', () => {
    expect(messageFormat('{0} and {1}', 'one')).toBe('one and {1}');
  });
});

describe('a file of many pairs on one identifier', () => {
  it('is read in time proportional to its pairs, not their square (T023)', () => {
    // Java walks the identifier's whole set for each new pair; 30,000 pairs on one is
    // 450 million steps that way, and well under a second looked up.
    const lines = ['#ID_A\tID_B'];
    for (let i = 0; i < 30_000; i += 1) lines.push(`P04637\tQ${String(i)}`);
    const started = performance.now();
    const parsed = parseUpload(`${lines.join('\n')}\n`, ONTOLOGY);
    expect(parsed.interactions).toBe(30_000);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
