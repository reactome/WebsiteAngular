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
  duplicateChecks,
  parseUpload,
} from './custom-interactors-parse.ts';
import { messageFormat } from '../java-compat/java-strings.ts';
import { jdk11DoubleText } from '../java-compat/java-double.ts';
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
  /** Parsed in `ms` or less, and its pairs counted. */
  const timed = (lines: string[], interactions: number, ms: number) => {
    const started = performance.now();
    const parsed = parseUpload(`${lines.join('\n')}\n`, ONTOLOGY);
    expect(parsed.interactions).toBe(interactions);
    expect(performance.now() - started).toBeLessThan(ms);
  };

  it('is read in time proportional to its pairs, not their square (T023)', () => {
    // Java walks the identifier's whole set for each new pair; 30,000 pairs on one is
    // 450 million steps that way, and well under a second looked up.
    const lines = ['#ID_A\tID_B'];
    for (let i = 0; i < 30_000; i += 1) lines.push(`P04637\tQ${String(i)}`);
    timed(lines, 30_000, 5_000);
  });

  it('is so read when an alias holds pairs under it too', () => {
    // One row naming P04637 as an alias once made every later pair walk P04637's
    // whole set: 8,000 rows took 12 seconds.
    const lines = ['#ID A\tID B\tALIAS A\tALIAS B\tEVIDENCE\tSCORE', 'XX1\tYY1\tP04637\tB\t1\t0.9'];
    for (let i = 0; i < 30_000; i += 1)
      lines.push(`P04637\tQ${String(i)}\tTP53\tG${String(i)}\t1\t0.9`);
    timed(lines, 30_001, 5_000);
    // And the pairs an alias holds asked for again and again, among many that do not name them.
    const asked = ['#ID A\tID B\tALIAS A\tALIAS B\tEVIDENCE\tSCORE', 'O1\tY1\tX1\tB\t1\t0.9'];
    for (let i = 0; i < 15_000; i += 1)
      asked.push(`X1\tQ${String(i)}\tA\tB\t1\t0.9`, `X1\tO1\tA\tB\t${String(i)}\t0.9`);
    timed(asked, 15_002, 5_000);
  });
});

describe("the duplicates' lookup gives the pair Java's walk of the set gives", () => {
  /** The parse, or its refusal, with the lookup or with Java's walk of every set. */
  const parsedBoth = (content: string) => {
    const outcome = () => {
      try {
        return parseUpload(content, ONTOLOGY);
      } catch (error) {
        if (error instanceof UploadRefusal) return error;
        throw error;
      }
    };
    const looked = outcome();
    duplicateChecks.walkSets = true;
    try {
      return { looked, walked: outcome() };
    } finally {
      duplicateChecks.walkSets = false;
    }
  };

  it('on every file of the corpus', () => {
    for (const name of cases) {
      const { looked, walked } = parsedBoth(readFileSync(new URL(`${name}.txt`, CORPUS), 'utf8'));
      expect(looked, name).toEqual(walked);
    }
  });

  /** A PRNG with a seed, so a failure is found again. */
  const random = (seed: number) => () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed / 2 ** 32;
  };
  // A few ids, so aliases and ids meet; "Aa" and "BB" share a String.hashCode, so the
  // pairs of these share a bucket, which becomes a tree (its root moved to the front).
  const COLLIDING = ['AaAa', 'AaBB', 'BBAa', 'BBBB', 'AaAaAa', 'BBBBBB', 'AaBBAa', 'BBAaBB'];
  const IDS = ['P1', 'P2', 'P3', 'Q1', 'Q2', 'X', ...COLLIDING];

  it('on 400 random files where aliases hold many pairs, their ids colliding', () => {
    let compared = 0;
    let duplicates = 0;
    for (let seed = 1; seed <= 400; seed += 1) {
      const next = random(seed);
      const pick = <T>(from: readonly T[]) => from[Math.floor(next() * from.length)] as T;
      const ids = IDS.slice(0, 3 + Math.floor(next() * IDS.length));
      const lines = ['#ID A\tID B\tALIAS A\tALIAS B\tEVIDENCE\tSCORE'];
      const rows = 20 + Math.floor(next() * 400);
      for (let row = 0; row < rows; row += 1)
        lines.push(
          [
            pick(ids),
            pick(ids),
            // An empty column is no column to the parser: every row names both aliases.
            pick(ids),
            next() < 0.5 ? pick(ids) : `G${String(Math.floor(next() * 4))}`,
            String(Math.floor(next() * 6)),
            pick(['0.5', '0.6', '0.9', '1', '0.3']),
          ].join('\t')
        );
      const content = `${lines.join('\n')}\n`;
      const { looked, walked } = parsedBoth(content);
      expect(looked, `seed ${String(seed)}`).toEqual(walked);
      if (!(looked instanceof UploadRefusal)) {
        compared += 1;
        if (looked.pairs.length < rows) duplicates += 1;
      }
    }
    // Most were taken, and most had duplicates to find: the lookup was exercised.
    expect(compared).toBeGreaterThan(300);
    expect(duplicates).toBeGreaterThan(300);
  });

  it('on 300 random files whose pairs under one alias share a bucket, made a tree', () => {
    // Sixteen ids of one String.hashCode: every pair of two of them has the same hash,
    // so under the alias X they fill one bucket, which becomes a tree at 64 buckets,
    // its keys then in the tree's order, not arrival's.
    const halves = ['Aa', 'BB'];
    const family = halves.flatMap((a) =>
      halves.flatMap((b) => halves.flatMap((c) => halves.map((d) => a + b + c + d)))
    );
    for (let seed = 1; seed <= 300; seed += 1) {
      const next = random(seed);
      const pick = <T>(from: readonly T[]) => from[Math.floor(next() * from.length)] as T;
      const lines = ['#ID A\tID B\tALIAS A\tALIAS B\tEVIDENCE\tSCORE'];
      for (let row = 0; row < 600; row += 1)
        lines.push(
          [
            pick(family),
            next() < 0.2 ? 'X' : pick(family),
            next() < 0.7 ? 'X' : pick(family),
            pick(['G1', 'G2', ...family]),
            String(Math.floor(next() * 4)),
            pick(['0.5', '0.6', '0.9', '1']),
          ].join('\t')
        );
      const { looked, walked } = parsedBoth(`${lines.join('\n')}\n`);
      expect(looked, `seed ${String(seed)}`).toEqual(walked);
      expect(looked).not.toBeInstanceOf(UploadRefusal);
    }
  });
});
