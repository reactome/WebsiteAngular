// @vitest-environment node
//
// (Node's modules read their tables from beside them, by a file URL.)
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type StoredPairs, readToken } from '../../tools/content-node/custom-interactors-store.ts';
import { JavaHashMap } from '../../tools/content-node/java-hashmap.ts';
import { javaUpperCase } from '../../tools/content-node/java-upper-case.ts';

/**
 * The token conversion (spec 033 T017), as node reads what it writes.
 *
 * `convert-tokens/src/test/resources/convert-tokens/` holds what the
 * conversion's own test (ConvertTokensTest) checks it writes, byte for byte,
 * for a store written as the Java service writes one: each converted token's
 * `<token>.json`; and `java-answers.json`, the deployed service's own answer
 * to a token read of every identifier each upload holds (and two it does
 * not), written by `convert-tokens/probe/TokenReadProbe.java` with the
 * service's classes from the same store. Here node's store reads the
 * converted files, and the same path is taken from what it read: Java's
 * HashSet<CustomInteraction> built from `byIdentifier` (CustomResource.get),
 * those naming the accession kept in a new one, each accession and alias as
 * interactor-core's Interactor gives it back, the accession put on side A, a
 * stable sort by score and its reverse.
 */
const RESOURCES = path.join(__dirname, 'convert-tokens/src/test/resources/convert-tokens');
const EXPECTED = path.join(RESOURCES, 'expected');

type Row = [string | null, string | null, string | null, string | null, number | null, string[]];
type JavaRow = [
  string | null,
  string | null,
  string | null,
  string | null,
  string | null,
  string[],
];
const javaAnswers = JSON.parse(
  readFileSync(path.join(RESOURCES, 'java-answers.json'), 'utf8')
) as Record<string, Record<string, JavaRow[]> | { name: string; url: string }>;

type Pair = StoredPairs['pairs'][number];

/** A HashSet<CustomInteraction>: equal either way round, its hash hA × hB. */
function customInteractions(pairs: Iterable<Pair>): Pair[] {
  const set = new JavaHashMap<string, Pair>({
    hash: (key) => {
      const [a = '', b = ''] = JSON.parse(key) as string[];
      return Math.imul(JavaHashMap.stringHash(a), JavaHashMap.stringHash(b));
    },
  });
  for (const pair of pairs) {
    const key = JSON.stringify(pair.idA < pair.idB ? [pair.idA, pair.idB] : [pair.idB, pair.idA]);
    // HashSet.add keeps the one already there.
    if (!set.has(key)) set.set(key, pair);
  }
  return [...set.values()];
}

/** Double.compareTo: negative zero below zero, NaN above everything. */
function compareScores(a: number | null, b: number | null): number {
  if (a === null) return b === null ? 0 : -1;
  if (b === null) return 1;
  if (a < b) return -1;
  if (a > b) return 1;
  if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1;
  if (Number.isNaN(b)) return -1;
  if (Object.is(a, b)) return 0;
  return Object.is(a, -0) ? -1 : 1;
}

/** Interactor.setAcc then getAcc: quotes removed; "-" is the IntAct id, which a custom pair has none of. */
const accessionOf = (stored: string): string | null =>
  stored === '-' ? null : stored.replaceAll('"', '');

/**
 * Interactor.setAlias then getAlias: none for an empty one; upper-cased (by
 * JDK 11: Georgian stays as it is) and quotes removed; none when it is then
 * the interactor's accession.
 */
function aliasOf(stored: string | null, accession: string | null): string | null {
  const alias = stored ? javaUpperCase(stored).replaceAll('"', '') : null;
  return alias === null || alias === accession ? null : javaUpperCase(alias);
}

/** A token read of one accession, from what node's store read. */
function answer(stored: StoredPairs, accession: string): Row[] {
  const copied = customInteractions(
    (stored.byIdentifier.get(accession) ?? []).flatMap((index) => stored.pairs[index] ?? [])
  );
  const named = customInteractions(
    copied.filter((pair) => accession === pair.idA || accession === pair.idB)
  );
  const rows = named.map((p): Row => {
    const [a, b] = [accessionOf(p.idA), accessionOf(p.idB)];
    const [aliasA, aliasB] = [aliasOf(p.aliasA, a), aliasOf(p.aliasB, b)];
    return accession === a
      ? [a, aliasA, b, aliasB, p.confidence, p.evidence]
      : [b, aliasB, a, aliasA, p.confidence, p.evidence];
  });
  // Array.prototype.sort is stable, as Collections.sort is.
  return rows.sort((x, y) => compareScores(x[4], y[4])).reverse();
}

/** Java's rows, each score read from Double.toString's text (NaN, the infinities, -0.0 among them). */
const asRows = (rows: JavaRow[]): Row[] =>
  rows.map(([a, aliasA, b, aliasB, score, evidence]) => [
    a,
    aliasA,
    b,
    aliasB,
    score === null ? null : Number(score),
    evidence,
  ]);

let store = '';
beforeAll(() => {
  store = mkdtempSync(path.join(tmpdir(), 'convert-tokens-'));
  cpSync(EXPECTED, store, { recursive: true });
  process.env['CUSTOM_INTERACTORS'] = store;
});
afterAll(() => {
  delete process.env['CUSTOM_INTERACTORS'];
  rmSync(store, { recursive: true, force: true });
});

async function pairsOf(token: string): Promise<StoredPairs> {
  const stored = await readToken(token);
  if (stored?.kind !== 'pairs') throw new Error(`${token} is not an upload`);
  return stored;
}

describe('node reads what the token conversion writes', () => {
  it('reads every converted token, and Java answered for each', async () => {
    const tokens = readdirSync(EXPECTED).map((name) => name.replace(/\.json$/, ''));
    expect(tokens.sort()).toEqual(Object.keys(javaAnswers).sort());
    for (const token of tokens) expect((await readToken(token))?.summary.token).toBe(token);
  });

  for (const [token, answers] of Object.entries(javaAnswers)) {
    if ('url' in answers) {
      it(`reads ${token}, a custom PSICQUIC service, as Java holds it`, async () => {
        expect(await readToken(token)).toEqual({
          kind: 'psicquic',
          summary: { token, name: answers.name },
          url: answers.url,
        });
      });
      continue;
    }
    it(`answers each identifier of ${token} as Java does`, async () => {
      const stored = await pairsOf(token);
      for (const [accession, rows] of Object.entries(answers))
        expect(answer(stored, accession), accession).toEqual(asRows(rows as JavaRow[]));
    });
  }

  it('answers in the order byIdentifier gives: the same pairs in another order answer otherwise', async () => {
    // The extended upload's two ties in one bucket (TokenCorpus.TIE_FIRST, TIE_SECOND).
    const [token = ''] =
      Object.entries(javaAnswers).find(([, answers]) => 'TIEA1' in answers) ?? [];
    const stored = await pairsOf(token);
    const indices = stored.byIdentifier.get('P04637') ?? [];
    const at = (id: string) => indices.findIndex((index) => stored.pairs[index]?.idB === id);
    const swapped = [...indices];
    [swapped[at('TIEA1')], swapped[at('TIEA52')]] = [
      indices[at('TIEA52')] ?? -1,
      indices[at('TIEA1')] ?? -1,
    ];
    const java = asRows((javaAnswers[token] as Record<string, JavaRow[]>)['P04637'] ?? []);
    expect(answer(stored, 'P04637')).toEqual(java);
    stored.byIdentifier.set('P04637', swapped);
    expect(answer(stored, 'P04637')).not.toEqual(java);
  });
});

/**
 * interactor-core's model classes, copied into the conversion from
 * reactome/interactors-core at 7513f42 with a note of origin above each: below
 * the note, each is the upstream file byte for byte (its SHA-256 here), as the
 * stored files name these classes and their fields.
 */
const UPSTREAM: Record<string, string> = {
  'interactors/tuple/model/TupleResult.java':
    '7b58b4998ee152a901118cff6d6af8e24a3b5a6b780042840b0d93b7198e7b39',
  'interactors/tuple/model/Summary.java':
    'fee12414797c993ca99d67a336400692e7213ce190adfb5342cae4348171da9b',
  'interactors/tuple/custom/CustomResource.java':
    'b3a7c9dd7f1af6934c3a661386d68de42e1b3b23e8e10a4908bd020601065c38',
  'interactors/tuple/custom/TreeInteraction.java':
    '2ad6b2b4822b0a9510741462106b5b684c203fc2787ee4eff3ea9e3bcaec2bad',
  'interactors/tuple/model/CustomInteraction.java':
    '3889b911c9cf4029c00dd7756b64328f1512ce52524ba3be26d57a6838884142',
  'interactors/model/CustomPsicquicResource.java':
    '591ea0a90b25fa935f13705936064418c01a96cfc85ca131a361cc95f11dc3ac',
};

describe("the conversion's copies of interactor-core's classes", () => {
  const sources = path.join(__dirname, 'convert-tokens/src/main/java/org/reactome/server');
  for (const [file, sha256] of Object.entries(UPSTREAM))
    it(`keeps ${path.basename(file)} as it is upstream`, () => {
      const text = readFileSync(path.join(sources, file), 'utf8');
      const lines = text.split('\n');
      const note = lines.findIndex((line) => !line.startsWith('//'));
      expect(lines.slice(0, note).join('\n')).toContain('reactome/interactors-core at 7513f42');
      const body = lines.slice(note).join('\n');
      expect(createHash('sha256').update(body).digest('hex')).toBe(sha256);
    });
});
