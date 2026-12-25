// @vitest-environment node
//
// The comparison rules (spec 040 T003, research R2), each against answers
// recorded from beta's Java for the site's demo example (the 77 identifiers
// the analysis form offers; 23 Dec 2026, release 99), and each shown failing
// on the mutation it is there to catch.
//
// fixtures/, cut to 51 of the 396 pathways to stay small -- the first 30 (a
// run of 22 equal p-values among them) and the 21 around FDR 0.05 -- with the
// token replaced by a placeholder of the same form:
// - demo.projection.json: GET /token/{token} (the same bytes the submission
//   was answered with);
// - demo.result.json.gz: GET /download/{token}/result.json.gz, decompressed,
//   cut and compressed again;
// - demo.pathways.csv: GET /download/{token}/pathways/TOTAL/result.csv;
// - demo.answers.json: each one's status and content type;
// - demo.golden.tsv: golden rows for those pathways (TOTAL), from the 80-digit
//   arithmetic of the trials that research R3's golden.ts (T004) builds on.
//
// T008: an answer with no llp field (Java's species filter) judged by the llp
// rule, seen failing as 51 differences before the rule skipped it.
// T005b: Spring's error timestamp, and the order of pathways with no p-value
// (a token read for a resource that is not one), each seen judged on #1529's
// compare.ts.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  againstGolden,
  compareAnswers,
  compareCsv,
  compareWithGolden,
  crossings,
  csvRows,
  decompressed,
  exactFields,
  exitCode,
  isObject,
  fromHexDouble,
  expressionValues,
  type Exchange,
  type Json,
  llpRule,
  ratioBits,
  readGolden,
  sameStatistics,
  type Statistics,
  statisticsOf,
  statisticsOfCsv,
  statusAndType,
  strictOrder,
  tieGroups,
  tokenFormat,
  tokenOf,
  tokens,
} from './compare.ts';
import { hexDouble } from './replay.ts';

const FIXTURES = path.join(import.meta.dirname, 'fixtures');
const read = (name: string) => readFileSync(path.join(FIXTURES, name));

/** The recorded answers as the services send them. */
interface Pathway {
  stId: string;
  llp: boolean;
  entities: { found: number; ratio: number; pValue: number; fdr: number };
  reactions: { ratio: number };
}
interface Projection {
  summary: Record<string, Json>;
  pathways: Pathway[];
}
interface StoredPathway {
  stId: string;
  data: { entities: { id: string; mapsTo: Json[] }[] };
}
interface Stored {
  pathways: StoredPathway[];
}

const projection = (): Projection & Json =>
  JSON.parse(read('demo.projection.json').toString('utf8')) as Projection & Json;
const stored = (): Stored & Json => decompressed(read('demo.result.json.gz')) as Stored & Json;
const csv = () => read('demo.pathways.csv').toString('utf8');
const answers = JSON.parse(read('demo.answers.json').toString('utf8')) as Record<
  'projection' | 'pathways.csv' | 'result.json.gz',
  Exchange
>;
const golden = () => readGolden(read('demo.golden.tsv').toString('utf8'));

/** The pathway at `at` in an answer's order. */
function pathwayAt(answer: Projection, at: number): Pathway {
  const pathway = answer.pathways[at];
  if (!pathway) throw new Error(`no pathway at ${at}`);
  return pathway;
}

/** The pathway of that id in an answer. */
function pathwayOf(answer: Projection, stId: string): Pathway {
  const pathway = answer.pathways.find((p) => p.stId === stId);
  if (!pathway) throw new Error(`no pathway ${stId}`);
  return pathway;
}

/** The next double up: one unit in the last place. */
function nextUp(x: number): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  view.setBigUint64(0, view.getBigUint64(0) + 1n);
  return view.getFloat64(0);
}

describe('the fixtures', () => {
  it('are what the spec says: 51 pathways in each, a run of 22 tied p-values, golden for each', () => {
    const answer = projection();
    expect(answer.pathways).toHaveLength(51);
    expect(
      stored()
        .pathways.map((p) => p.stId)
        .sort()
    ).toEqual(answer.pathways.map((p) => p.stId).sort());
    expect(csv().trimEnd().split('\n')).toHaveLength(52);
    expect(golden().size).toBe(51);
    const first = pathwayAt(answer, 0).entities.pValue;
    expect(answer.pathways.filter((p) => p.entities.pValue === first)).toHaveLength(22);
  });
});

describe('exactFields', () => {
  it('passes the recorded answers against themselves', () => {
    expect(exactFields(projection(), projection())).toEqual([]);
    expect(exactFields(stored(), stored())).toEqual([]);
  });

  it('fails a pathway dropped, once, by its id', () => {
    const answer = projection();
    const [dropped] = answer.pathways.splice(10, 1);
    expect(exactFields(answer, projection())).toEqual([
      { rule: 'exact', at: `pathways[${dropped?.stId}]`, a: undefined, b: dropped?.stId },
    ]);
  });

  it('fails a pathway dropped from a stored result', () => {
    const result = stored();
    const [dropped] = result.pathways.splice(3, 1);
    expect(exactFields(stored(), result).map((d) => d.at)).toEqual([`pathways[${dropped?.stId}]`]);
  });

  it('fails a count changed by one', () => {
    const answer = projection();
    const pathway = pathwayAt(answer, 25);
    pathway.entities.found += 1;
    expect(exactFields(answer, projection())).toEqual([
      {
        rule: 'exact',
        at: `pathways[${pathway.stId}].entities.found`,
        a: pathway.entities.found,
        b: pathway.entities.found - 1,
      },
    ]);
  });

  it('fails a p-value or FDR null or missing on one side: its presence is this rule', () => {
    const answer = projection() as Json & { pathways: { entities: Record<string, Json> }[] };
    const entities = answer.pathways[4]?.entities;
    if (!entities) throw new Error('no pathway');
    entities['pValue'] = null;
    delete entities['fdr'];
    expect(exactFields(answer, projection()).map((d) => d.at)).toEqual([
      `pathways[${pathwayAt(projection(), 4).stId}].entities.fdr`,
      `pathways[${pathwayAt(projection(), 4).stId}].entities.pValue`,
    ]);
  });

  it('leaves the server to the information: Java writes the host the request named', () => {
    const answer = projection();
    answer.summary['server'] = 'http://127.0.0.1:8080';
    expect(exactFields(answer, projection())).toEqual([]);
    expect(compareAnswers(answer, projection()).information).toContainEqual(
      expect.stringMatching(/^server: /)
    );
  });

  it("leaves Spring's error timestamp aside, but not its presence (T005b)", () => {
    // Spring Boot's error envelope, as both sides answer an empty submission.
    const error = (timestamp: Json | undefined): Json => ({
      ...(timestamp === undefined ? {} : { timestamp }),
      status: 400,
      error: 'Bad Request',
      path: '/AnalysisService/identifiers/projection',
    });
    const [first, later] = ['2026-12-24T10:00:00.000+00:00', '2026-12-24T10:00:01.123+00:00'];
    expect(exactFields(error(first), error(later))).toEqual([]);
    expect(exitCode(compareAnswers(error(first), error(later)))).toBe(0);
    expect(exactFields(error(first), error(undefined))).toEqual([
      { rule: 'exact', at: 'timestamp', a: first, b: undefined },
    ]);
    // Only the envelope's own: a timestamp anywhere else is compared.
    expect(
      exactFields({ summary: { timestamp: first } }, { summary: { timestamp: later } })
    ).toEqual([{ rule: 'exact', at: 'summary.timestamp', a: first, b: later }]);
  });

  it("leaves an import answer's top-level server to the information too: it is Java's AnalysisSummary (T005b review)", () => {
    const token = tokenOf(projection()) ?? '';
    const imported = (server: string, sampleName = 'corpus import'): Json => ({
      token,
      projection: true,
      type: 'OVERREPRESENTATION',
      sampleName,
      server,
    });
    const [a, b] = [imported('http://127.0.0.1:8080/'), imported('https://beta.invalid/')];
    expect(exactFields(a, b)).toEqual([]);
    expect(exitCode(compareAnswers(a, b))).toBe(0);
    expect(compareAnswers(a, b).information).toContainEqual(expect.stringMatching(/^server: /));
    // Another top-level field is compared.
    expect(exactFields(a, imported('http://127.0.0.1:8080/', 'another')).map((d) => d.at)).toEqual([
      'sampleName',
    ]);
    // A top-level server in an answer that has a summary is not the summary's: compared.
    const withSummary = (server: string): Json => ({ summary: { token }, server });
    expect(exactFields(withSummary('x'), withSummary('y')).map((d) => d.at)).toEqual(['server']);
  });

  it('compares hash-ordered lists as multisets, duplicates counted', () => {
    const result = stored();
    for (const pathway of result.pathways) {
      pathway.data.entities.reverse();
      for (const entity of pathway.data.entities) entity.mapsTo.reverse();
    }
    expect(exactFields(result, stored())).toEqual([]);
    // R-HSA-3656237 lists O75487 more than once: one of them dropped is a difference.
    const entities = result.pathways.find((p) => p.stId === 'R-HSA-3656237')?.data.entities ?? [];
    const repeated = entities.findIndex((e) => e.id === 'O75487');
    expect(entities.filter((e) => e.id === 'O75487').length).toBeGreaterThan(1);
    entities.splice(repeated, 1);
    expect(exactFields(result, stored())).toHaveLength(1);
  });

  it('leaves the floats, ratios, llp and token to their own rules', () => {
    const answer = projection();
    const pathway = pathwayAt(answer, 0);
    pathway.entities.pValue *= 2;
    pathway.entities.ratio *= 2;
    pathway.llp = !pathway.llp;
    expect(exactFields(answer, projection())).toEqual([]);
  });
});

describe('sameStatistics', () => {
  it('passes the same pathways and resources, and fails one missing a p-value on one side', () => {
    expect(sameStatistics(statisticsOf(projection()), statisticsOf(projection()))).toEqual([]);
    const answer = projection() as Json & { pathways: { entities: Record<string, Json> }[] };
    const entities = answer.pathways[4]?.entities;
    if (!entities) throw new Error('no pathway');
    entities['pValue'] = null;
    expect(sameStatistics(statisticsOf(answer), statisticsOf(projection()))).toEqual([
      {
        rule: 'statistics',
        at: `${pathwayAt(projection(), 4).stId} TOTAL`,
        a: 'missing',
        b: 'present',
      },
    ]);
    expect(compareAnswers(answer, projection()).differences.map((d) => d.rule)).toEqual([
      'exact',
      'statistics',
    ]);
  });
});

describe('ratioBits', () => {
  it('passes the recorded ratios against themselves', () => {
    expect(ratioBits(projection(), projection())).toEqual([]);
    expect(ratioBits(stored(), stored())).toEqual([]);
  });

  it('fails a ratio one unit in the last place off', () => {
    const answer = projection();
    const pathway = pathwayAt(answer, 40);
    const before = pathway.reactions.ratio;
    pathway.reactions.ratio = nextUp(before);
    expect(ratioBits(answer, projection())).toEqual([
      {
        rule: 'ratio',
        at: `pathways[${pathway.stId}].reactions.ratio`,
        a: pathway.reactions.ratio,
        b: before,
      },
    ]);
  });
});

describe('againstGolden', () => {
  /** Golden that is the recorded answer itself, so that only the mutation differs. */
  const itself = () => statisticsOf(projection());

  it('passes an answer equal to golden, and one within 1e-10', () => {
    expect(againstGolden(itself(), itself())).toEqual([]);
    const answer = projection();
    pathwayAt(answer, 30).entities.pValue *= 1 + 1e-12;
    expect(againstGolden(statisticsOf(answer), itself())).toEqual([]);
  });

  it('fails a p-value multiplied by 1 + 1e-9', () => {
    const answer = projection();
    const pathway = pathwayAt(answer, 30);
    pathway.entities.pValue *= 1 + 1e-9;
    expect(againstGolden(statisticsOf(answer), itself()).map((d) => d.at)).toEqual([
      `${pathway.stId} TOTAL pValue`,
    ]);
  });

  it('ignores a pair both below 1e-300, and only such a pair', () => {
    const answer = projection();
    const truth = projection();
    pathwayAt(answer, 0).entities.pValue = 1e-310;
    pathwayAt(truth, 0).entities.pValue = 2e-310;
    expect(againstGolden(statisticsOf(answer), statisticsOf(truth))).toEqual([]);
    pathwayAt(truth, 0).entities.pValue = 2e-300;
    expect(againstGolden(statisticsOf(answer), statisticsOf(truth))).toHaveLength(1);
  });

  it('fails a pathway golden has and the answer not', () => {
    const answer = projection();
    const [dropped] = answer.pathways.splice(5, 1);
    expect(againstGolden(statisticsOf(answer), itself()).map((d) => d.at)).toEqual([
      `${dropped?.stId} TOTAL`,
    ]);
  });

  // Mutant: the golden-only rows reported whatever the shape.
  it('judges a subset answer (a page, a pValue filter, a resource) only on the rows it holds', () => {
    const page: Statistics = new Map([...itself()].slice(0, 10));
    expect(againstGolden(page, itself())).toHaveLength(41);
    expect(againstGolden(page, itself(), undefined, { subset: true })).toEqual([]);
    // Its own rows are still judged, and a row golden does not have still fails.
    const [first = ''] = page.keys();
    const off = new Map(page);
    off.set(first, {
      pValue: (page.get(first)?.pValue ?? 0) * (1 + 1e-9),
      fdr: page.get(first)?.fdr ?? 0,
    });
    off.set('R-HSA-0 TOTAL', { pValue: 0.5, fdr: 0.5 });
    expect(againstGolden(off, itself(), undefined, { subset: true }).map((d) => d.at)).toEqual([
      `${first} pValue`,
      'R-HSA-0 TOTAL',
    ]);
  });

  // Mutant: importableOnly ignored, so TOTAL's list judges the answer.
  it("judges an importableOnly answer's TOTAL against golden's TOTAL-importable", () => {
    const truth: Statistics = new Map([
      ['R-HSA-1 TOTAL', { pValue: 0.01, fdr: 0.03 }],
      ['R-HSA-2 TOTAL', { pValue: 0.04, fdr: 0.05 }],
      ['R-HSA-1 TOTAL-importable', { pValue: 0.02, fdr: 0.03 }],
      ['R-HSA-1 UNIPROT', { pValue: 0.01, fdr: 0.02 }],
    ]);
    const importable: Statistics = new Map([['R-HSA-1 TOTAL', { pValue: 0.02, fdr: 0.03 }]]);
    const combined: Statistics = new Map([
      ['R-HSA-1 TOTAL', { pValue: 0.01, fdr: 0.03 }],
      ['R-HSA-2 TOTAL', { pValue: 0.04, fdr: 0.05 }],
    ]);
    const shape = { importableOnly: true };
    expect(compareWithGolden(importable, truth, shape).differences).toEqual([]);
    expect(againstGolden(importable, truth).map((d) => d.at)).toEqual([
      'R-HSA-2 TOTAL',
      'R-HSA-1 TOTAL pValue',
    ]);
    expect(compareWithGolden(combined, truth, shape).differences.map((d) => d.at)).toEqual([
      'R-HSA-1 TOTAL pValue',
      'R-HSA-2 TOTAL',
    ]);
    expect(againstGolden(combined, truth)).toEqual([]);
    const comparison = compareWithGolden(importable, truth, shape);
    expect(comparison.differences).toEqual([]);
    expect(comparison.compared).toBe(2);
  });

  // Mutants: the presence rule removed; the upper bound removed.
  it('judges a pValue-filtered answer: every golden row below the filter present, none above it', () => {
    const truth = itself();
    const sorted = [...truth.values()].map((s) => s.pValue).sort((x, y) => x - y);
    const filter = sorted[35] ?? 0;
    const filtered: Statistics = new Map([...truth].filter(([, s]) => s.pValue <= filter));
    expect(filtered.size).toBeGreaterThan(30);
    expect(filtered.size).toBeLessThan(truth.size);
    const shape = { pValue: filter };
    expect(compareWithGolden(filtered, truth, shape).differences).toEqual([]);
    // Without the filter, golden's rows above it are missing.
    expect(compareWithGolden(filtered, truth).differences.length).toBeGreaterThan(0);
    const [dropped = ''] = filtered.keys();
    const short = new Map(filtered);
    short.delete(dropped);
    expect(compareWithGolden(short, truth, shape).differences).toEqual([
      { rule: 'golden', at: dropped, b: `in golden only, below pValue ${filter}` },
    ]);
    const [above = '', row] = [...truth].find(([, s]) => s.pValue > filter) ?? [];
    const over = new Map(filtered);
    if (row) over.set(above, row);
    expect(compareWithGolden(over, truth, shape).differences.map((d) => d.at)).toEqual([
      `${above} pValue`,
    ]);
  });

  // Mutant: TOTAL-importable read as any other resource.
  it('refuses TOTAL-importable in an answer or a CSV: an importable-only answer calls it TOTAL', () => {
    const answer = projection() as Json & { pathways: { entities: Record<string, Json> }[] };
    const entities = answer.pathways[0]?.entities;
    if (!entities) throw new Error('no pathway');
    entities['resource'] = 'TOTAL-importable';
    expect(() => statisticsOf(answer)).toThrow(/never names TOTAL-importable/);
    expect(() => statisticsOfCsv(csv(), 'TOTAL-importable')).toThrow(/never TOTAL-importable/);
  });

  it('refuses golden with an empty or unreadable p-value or FDR', () => {
    const text = read('demo.golden.tsv').toString('utf8');
    const lines = text.split('\n');
    const cells = (lines[1] ?? '').split('\t');
    for (const bad of ['', 'junk', 'NaN']) {
      cells[7] = bad;
      lines[1] = cells.join('\t');
      expect(() => readGolden(lines.join('\n'))).toThrow(/must be numbers/);
    }
  });

  // Mutant: each of the shared reader's refusals (tsv.ts) removed in turn.
  it('reads golden by the one TSV reader: no key twice or empty, no short row or blank line, CR stripped', () => {
    const text = read('demo.golden.tsv').toString('utf8');
    // Not trimEnd: the last row ends in its empty note, a tab.
    const lines = text.replace(/\n$/, '').split('\n');
    const [head = '', first = '', second = ''] = lines;
    expect(readGolden(text.replace(/\n/g, '\r\n'))).toEqual(golden());
    expect(() => readGolden([...lines, first].join('\n'))).toThrow(
      /golden line 53: demo R-HSA-3656253 TOTAL given twice \(line 2\)/
    );
    expect(() => readGolden([head, first, '', second].join('\n'))).toThrow(
      /golden line 3 is blank/
    );
    expect(() => readGolden([head, first.replace(/^demo/, '')].join('\n'))).toThrow(
      /golden line 2: case, stId, resource are needed/
    );
    expect(() => readGolden([head, first.split('\t').slice(0, 5).join('\t')].join('\n'))).toThrow(
      /golden line 2 has 5 cells/
    );
    expect(() => readGolden(`${head}\n`)).toThrow(/no row in golden/);
  });

  it('fails a value that is not a number', () => {
    const truth: Statistics = new Map([['R-HSA-1 TOTAL', { pValue: 0.01, fdr: 0.02 }]]);
    const answer: Statistics = new Map([['R-HSA-1 TOTAL', { pValue: NaN, fdr: 0.02 }]]);
    expect(againstGolden(answer, truth).map((d) => d.at)).toEqual(['R-HSA-1 TOTAL pValue']);
  });

  it("fails today's Java against real golden: Colt's small p-values and #1492's FDRs", () => {
    const found = againstGolden(statisticsOf(projection()), golden());
    // Colt's tail: 1.1e-16 where the truth is 5.5e-23.
    expect(found).toContainEqual(
      expect.objectContaining({ at: 'R-HSA-3656237 TOTAL pValue', a: 1.1102230246251565e-16 })
    );
    // From R-HSA-1296071 on, only the FDRs differ: the p-values are right.
    expect(found.filter((d) => d.at.startsWith('R-HSA-1296071 '))).toEqual([
      expect.objectContaining({ at: 'R-HSA-1296071 TOTAL fdr' }),
    ]);
  });
});

describe('crossings', () => {
  it('passes the recorded answer against itself', () => {
    expect(crossings(statisticsOf(projection()), statisticsOf(projection()))).toEqual([]);
  });

  it('fails an FDR moved across 0.05', () => {
    const answer = projection();
    const pathway = pathwayOf(answer, 'R-HSA-5682113');
    expect(pathway.entities.fdr).toBeLessThan(0.05);
    pathway.entities.fdr = 0.0500001;
    expect(crossings(statisticsOf(answer), statisticsOf(projection()))).toEqual([
      { rule: 'crossing', at: 'R-HSA-5682113 TOTAL fdr', a: 0.0500001, b: 0.04919798040275736 },
    ]);
  });

  it("finds #1492's twelve crossings in today's Java against real golden", () => {
    expect(crossings(statisticsOf(projection()), golden()).map((d) => d.at.split(' ')[0])).toEqual([
      'R-HSA-9662851',
      'R-HSA-9664433',
      'R-HSA-9918454',
      'R-HSA-5619077',
      'R-HSA-9918438',
      'R-HSA-9918440',
      'R-HSA-9918442',
      'R-HSA-75108',
      'R-HSA-111997',
      'R-HSA-111933',
      'R-HSA-4086400',
      'R-HSA-5682113',
    ]);
  });
});

describe('tieGroups', () => {
  it('passes a different order within a run of equal p-values, reported by strictOrder', () => {
    const answer = projection();
    answer.pathways.splice(0, 22, ...answer.pathways.slice(0, 22).reverse());
    expect(tieGroups(answer, projection())).toEqual([]);
    expect(strictOrder(answer, projection())).toBe(false);
    expect(strictOrder(projection(), projection())).toBe(true);
  });

  it('passes the stored result against the token answer', () => {
    expect(tieGroups(stored(), projection())).toEqual([]);
  });

  it('fails a run with another member, as the one pair out of order', () => {
    const answer = projection();
    // The 22nd of the first run trades places with the first of the next.
    const last = pathwayAt(answer, 21);
    const next = pathwayAt(answer, 22);
    expect(last.entities.pValue).not.toBe(next.entities.pValue);
    answer.pathways[21] = next;
    answer.pathways[22] = last;
    expect(tieGroups(answer, projection())).toEqual([
      { rule: 'order', at: `${next.stId} before ${last.stId}`, a: 'before', b: 'after' },
    ]);
  });

  it('passes a tie broken on one side only: one p-value a unit off changes no order', () => {
    const answer = projection();
    const member = pathwayAt(answer, 10);
    member.entities.pValue = nextUp(member.entities.pValue);
    answer.pathways.splice(10, 1);
    answer.pathways.splice(21, 0, member);
    expect(tieGroups(answer, projection())).toEqual([]);
  });

  it('judges a pathway without a p-value against one with, by their order', () => {
    const some = (rows: [string, number | undefined][]): Json => ({
      pathways: rows.map(([stId, pValue]) => ({
        stId,
        entities: pValue === undefined ? { resource: 'TOTAL' } : { resource: 'TOTAL', pValue },
      })),
    });
    const both: [string, number | undefined][] = [
      ['R-HSA-1', 0.01],
      ['R-HSA-2', undefined],
    ];
    expect(tieGroups(some(both), some(both))).toEqual([]);
    expect(tieGroups(some([...both].reverse()), some(both))).toHaveLength(1);
  });

  it('leaves the order of pathways with no p-value to order by unjudged (T005b)', () => {
    // A token read for a resource that is not one (`token-wrong-input`): Java
    // sorts by TOTAL's p-values, which the answer does not show, its ties in
    // hash-set order, and shows no p-value for the resource asked.
    const bare = (ids: string[]): Json => ({
      pathways: ids.map((stId) => ({ stId, entities: { resource: 'NOT_A_RESOURCE' } })),
    });
    expect(tieGroups(bare(['R-HSA-1', 'R-HSA-2']), bare(['R-HSA-1', 'R-HSA-2']))).toEqual([]);
    expect(tieGroups(bare(['R-HSA-2', 'R-HSA-1']), bare(['R-HSA-1', 'R-HSA-2']))).toEqual([]);
    expect(strictOrder(bare(['R-HSA-2', 'R-HSA-1']), bare(['R-HSA-1', 'R-HSA-2']))).toBe(false);
  });
});

describe('llpRule', () => {
  /** A hierarchy in which each pathway has one route, flagged as recorded. */
  const routes = () =>
    new Map<string, boolean[]>(projection().pathways.map((p) => [p.stId, [p.llp]]));

  it('passes the recorded answer against a hierarchy that agrees', () => {
    expect(llpRule(projection(), routes())).toEqual([]);
  });

  it('fails llp against the rule', () => {
    const answer = projection();
    const pathway = pathwayAt(answer, 12);
    pathway.llp = !pathway.llp;
    expect(llpRule(answer, routes())).toEqual([
      { rule: 'llp', at: `pathways[${pathway.stId}].llp`, a: pathway.llp, b: !pathway.llp },
    ]);
  });

  it('wants llp when any route is, whatever the other side says', () => {
    const answer = projection();
    const pathway = pathwayAt(answer, 12);
    const hierarchy = routes().set(pathway.stId, [false, true]);
    pathway.llp = false;
    expect(llpRule(answer, hierarchy).map((d) => d.at)).toEqual([`pathways[${pathway.stId}].llp`]);
    pathway.llp = true;
    expect(llpRule(answer, hierarchy)).toEqual([]);
  });

  it('fails a pathway the hierarchy does not hold', () => {
    const hierarchy = routes();
    hierarchy.delete(pathwayAt(projection(), 0).stId);
    expect(llpRule(projection(), hierarchy)).toHaveLength(1);
  });
  it("judges no pathway an answer gives without llp, as Java's species filter does (T008)", () => {
    // SpeciesFilteredResult's pathways are dbId, stId, disease and entities:
    // no llp to judge. The sides still compare the fields each holds.
    const answer = projection();
    for (const pathway of answer.pathways) delete (pathway as { llp?: boolean }).llp;
    expect(llpRule(answer, routes(), true)).toEqual([]);
    // Any other answer without llp (a token or identifiers answer) is a difference.
    expect(llpRule(answer, routes())).toHaveLength(answer.pathways.length);
    // An llp that is there but not a flag still fails.
    const odd = projection();
    (pathwayAt(odd, 3) as { llp: unknown }).llp = null;
    expect(llpRule(odd, routes(), true)).toHaveLength(1);
  });
});

describe('csvRows', () => {
  it('passes the recorded CSV against itself', () => {
    expect(csvRows(csv(), csv())).toEqual([]);
  });

  it('fails a row missing', () => {
    const lines = csv().split('\n');
    const [removed = ''] = lines.splice(7, 1);
    expect(csvRows(lines.join('\n'), csv())).toEqual([
      { rule: 'csv', at: `row ${removed.split(',')[0]}`, a: 'missing', b: 'present' },
    ]);
  });

  it('reads numbers as values, and fails any other cell changed', () => {
    const asValue = csv().replace(',9.718172983479105E-4,', ',0.0009718172983479105,');
    expect(asValue).not.toBe(csv());
    expect(csvRows(asValue, csv())).toEqual([]);
    const renamed = asValue.replace('"Defective EXT2', '"Defective EXT3');
    expect(csvRows(renamed, csv()).map((d) => d.at)).toEqual(['row R-HSA-3656237 Pathway name']);
  });

  it('fails a p-value or FDR cell empty or not a number on one side', () => {
    const row = ',1.1102230246251565E-16,1.887379141862766E-15,';
    expect(csv()).toContain(row);
    for (const cells of [',,1.887379141862766E-15,', ',null,1.887379141862766E-15,'])
      expect(csvRows(csv().replace(row, cells), csv()).map((d) => d.at)).toEqual([
        'row R-HSA-3656237 Entities pValue',
      ]);
  });

  it('fails a row repeated, and a row with a cell more', () => {
    const lines = csv().trimEnd().split('\n');
    const repeated = [...lines, lines[3] ?? ''].join('\n');
    expect(csvRows(repeated, csv()).map((d) => d.at)).toEqual([
      `row ${(lines[3] ?? '').split(',')[0]}#2`,
    ]);
    const third = lines[3] ?? '';
    lines[3] = `${third},extra`;
    expect(csvRows(lines.join('\n'), csv()).map((d) => d.at)).toEqual([
      `row ${third.split(',')[0]} cells`,
    ]);
  });

  it('reads identifiers as text, and hash-ordered lists as multisets', () => {
    expect(csvRows(csv().replace(',9606,', ',09606,'), csv()).map((d) => d.at)).toEqual([
      'row R-HSA-3656237 Species identifier',
    ]);
    const reordered = csv().replace('"P35052;P78333;', '"P78333;P35052;');
    expect(reordered).not.toBe(csv());
    expect(csvRows(reordered, csv())).toEqual([]);
  });

  it('fails a header changed', () => {
    expect(csvRows(csv().replace('Pathway name', 'Pathway'), csv()).map((d) => d.at)).toEqual([
      'header',
    ]);
  });
});

describe('statisticsOfCsv', () => {
  it('reads the same p-values and FDRs as the token answer, for the float rules', () => {
    expect(statisticsOfCsv(csv())).toEqual(statisticsOf(projection()));
    expect(crossings(statisticsOfCsv(csv()), golden())).toHaveLength(12);
  });

  it('lets the float rules see a CSV value changed', () => {
    const nudged = csv().replace(',1.887379141862766E-15,', ',1.887379143862766E-15,');
    expect(nudged).not.toBe(csv());
    expect(csvRows(nudged, csv())).toEqual([]);
    const left = statisticsOfCsv(nudged);
    const right = statisticsOfCsv(csv());
    expect(againstGolden(left, right).map((d) => d.at)).toEqual(['R-HSA-3656237 TOTAL fdr']);
    expect(compareCsv(nudged, csv()).information[0]).toMatch(
      /^p-values and FDRs: 102, bit-equal 101/
    );
  });
});

describe('decompressed', () => {
  it('judges result.json.gz by what it holds, not by its compressed bytes', () => {
    const recorded = read('demo.result.json.gz');
    const again = gzipSync(JSON.stringify(stored()), { level: 1 });
    expect(Buffer.compare(recorded, again)).not.toBe(0);
    expect(exactFields(decompressed(again), decompressed(recorded))).toEqual([]);
  });

  it('holds the token answer’s pathways, with the same p-values and FDRs', () => {
    const fromFile = statisticsOf(stored());
    for (const [key, value] of statisticsOf(projection())) expect(fromFile.get(key)).toEqual(value);
  });
});

describe('statusAndType', () => {
  it('passes the recorded answers against themselves', () => {
    for (const exchange of Object.values(answers))
      expect(statusAndType(exchange, { ...exchange })).toEqual([]);
  });

  it('fails a status changed', () => {
    const exchange = answers['pathways.csv'];
    expect(statusAndType({ ...exchange, status: 500 }, exchange)).toEqual([
      { rule: 'status', at: 'status', a: 500, b: 200 },
    ]);
  });

  it('fails a content type changed', () => {
    const exchange = answers['result.json.gz'];
    expect(
      statusAndType({ ...exchange, contentType: 'application/gzip' }, exchange).map((d) => d.at)
    ).toEqual(['content-type']);
  });
});

describe('tokenOf', () => {
  it("reads an import's token at its top: Java answers an import with an AnalysisSummary (T005b)", () => {
    const token = tokenOf(projection());
    // ImporterController: the summary itself, not an analysis holding one.
    const imported: Json = { token: token ?? null, projection: true, type: 'OVERREPRESENTATION' };
    expect(token).toBeDefined();
    expect(tokenOf(imported)).toBe(token);
    // An analysis answer's token is its summary's, whatever else it holds.
    expect(tokenOf({ token: 'not-this-one', summary: { token: token ?? null } })).toBe(token);
    expect(tokens(imported, projection())).toEqual([]);
  });
});

describe('tokenFormat', () => {
  it("passes analysis-core's form, and fails anything else", () => {
    const token = tokenOf(projection());
    expect(token).toBeDefined();
    expect(tokenFormat(token ?? '')).toEqual([]);
    expect(tokenFormat('not-a-token')).toHaveLength(1);
    expect(tokenFormat(Buffer.from('20261223_1').toString('base64'))).toHaveLength(1);
  });

  it('wants the token encoded exactly once', () => {
    const token = tokenOf(projection()) ?? '';
    expect(token).toContain('%3D');
    expect(tokenFormat(decodeURIComponent(token))).toHaveLength(1);
    expect(tokenFormat(encodeURIComponent(token))).toHaveLength(1);
  });

  it('fails a token on one side only', () => {
    const answer = projection();
    delete answer.summary['token'];
    expect(tokens(answer, projection())).toEqual([
      { rule: 'token', at: 'summary.token', a: 'missing', b: 'present' },
    ]);
    expect(tokens(projection(), projection())).toEqual([]);
  });
});

describe('expressionValues', () => {
  const answer = (exp: number[]): Json => ({ pathways: [{ stId: 'R-HSA-1', entities: { exp } }] });

  it('passes averages within 1e-12, and fails one beyond', () => {
    expect(expressionValues(answer([1.5, 2]), answer([1.5 * (1 + 1e-13), 2]))).toEqual([]);
    expect(expressionValues(answer([1.5, 2]), answer([1.5 * (1 + 1e-11), 2]))).toHaveLength(1);
  });
});

describe('compare.ts as a command', () => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [path.join(import.meta.dirname, 'compare.ts'), ...args], {
      encoding: 'utf8',
    });
  const fixture = (name: string) => path.join(FIXTURES, name);

  it('exits 0 for an answer against itself, 1 against golden, 3 on misuse', () => {
    expect(run(fixture('demo.projection.json'), fixture('demo.projection.json')).status).toBe(0);
    expect(run(fixture('demo.pathways.csv'), fixture('demo.pathways.csv')).status).toBe(0);
    const withGolden = run(fixture('demo.projection.json'), fixture('demo.golden.tsv'));
    expect(withGolden.status).toBe(1);
    expect(withGolden.stdout).toContain('DIFFER crossing R-HSA-5682113 TOTAL fdr');
    expect(run(fixture('demo.projection.json')).status).toBe(3);
  });

  it('says a pass without golden is not gated on the floats, and judges a CSV against golden', () => {
    const self = run(fixture('demo.projection.json'), fixture('demo.projection.json'));
    expect(self.stdout.trimEnd().split('\n').at(-1)).toBe('PASS (no golden gate)');
    const csvGolden = run(fixture('demo.pathways.csv'), fixture('demo.golden.tsv'));
    expect(csvGolden.status).toBe(1);
    expect(csvGolden.stdout).toContain('DIFFER crossing R-HSA-5682113 TOTAL fdr');
  });

  it('exits 2 when nothing was compared', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'compare-'));
    try {
      const write = (name: string, text: string) => {
        writeFileSync(path.join(dir, name), text);
        return path.join(dir, name);
      };
      const empty = write('empty.json', '{}');
      const none = write('none.json', '{"pathways":[]}');
      const header = write('header.csv', `${csv().split('\n')[0] ?? ''}\n`);
      expect(run(empty, empty).status).toBe(2);
      expect(run(none, none).status).toBe(2);
      expect(run(header, header).status).toBe(2);
      expect(run(empty, empty).stdout).toContain('NOTHING COMPARED');
      // A case golden does not hold is an error, not a pass or a list of differences.
      const noCase = run(
        fixture('demo.projection.json'),
        fixture('demo.golden.tsv'),
        '--case',
        'none'
      );
      expect(noCase.status).toBe(2);
      expect(noCase.stderr).toContain('golden holds no row for case none');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /** Files in a folder of their own, removed after `body`. */
  const inFolder = (body: (write: (name: string, value: Json) => string) => void) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'compare-'));
    try {
      body((name, value) => {
        const file = path.join(dir, name);
        writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
        return file;
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  // Mutant: exitCode checking "nothing compared" before the differences, and
  // `compared` counting pathways only (as it did).
  it('judges a mapping answer, which has no pathways: equal passes, a difference exits 1', () => {
    const mapping = (to: string): Json => [
      { identifier: 'P04637', mapsTo: [{ identifier: to, resource: 'UNIPROT' }] },
      { identifier: 'Q9Y6K9', mapsTo: [{ identifier: 'Q9Y6K9', resource: 'UNIPROT' }] },
    ];
    inFolder((write) => {
      const a = write('a.json', mapping('P04637'));
      const same = run(a, write('same.json', mapping('P04637')));
      expect(same.status, same.stdout).toBe(0);
      expect(same.stdout.trimEnd().split('\n').at(-1)).toBe('PASS (no golden gate)');
      const other = run(a, write('b.json', mapping('P04637-2')));
      expect(other.status, other.stdout).toBe(1);
      expect(other.stdout.trimEnd().split('\n').at(-1)).toBe('DIFFER');
    });
  });

  it('judges all-not-found answers: equal passes, a difference exits 1', () => {
    const notFound = (count: number): Json => ({
      summary: {
        token: tokenOf(projection()) ?? '',
        type: 'OVERREPRESENTATION',
        projection: false,
      },
      identifiersNotFound: count,
      pathwaysFound: 0,
      pathways: [],
    });
    inFolder((write) => {
      const a = write('a.json', notFound(3));
      expect(run(a, write('same.json', notFound(3))).status).toBe(0);
      expect(run(a, write('b.json', notFound(4))).status).toBe(1);
    });
    expect(exitCode(compareAnswers(notFound(3), notFound(3)))).toBe(0);
    expect(exitCode(compareAnswers({}, {}))).toBe(2);
    // A bare null holds nothing; the server and llp are judged elsewhere, so
    // two answers holding only those compared nothing here.
    expect(exitCode(compareAnswers(null, null))).toBe(2);
    const server = (name: string): Json => ({ summary: { server: name } });
    expect(exitCode(compareAnswers(server('a'), server('b')))).toBe(2);
    // ... and, beside judged fields, still pass as before.
    const answer = projection();
    answer.summary['server'] = 'http://127.0.0.1:8080';
    pathwayAt(answer, 0).llp = !pathwayAt(answer, 0).llp;
    expect(exitCode(compareAnswers(answer, projection()))).toBe(0);
    // Differences come first, whatever was counted.
    const differences = [{ rule: 'exact', at: 'x' }];
    expect(exitCode({ differences, information: [], compared: 0, golden: false })).toBe(1);
  });

  // Mutant: a value-taking flag given none, read as absent (as it was).
  it('refuses a flag given no value, and names the tolerance used against golden', () => {
    const answer = fixture('demo.projection.json');
    const truth = fixture('demo.golden.tsv');
    expect(run(answer, truth, '--case').status).toBe(3);
    expect(run(answer, truth, '--tolerance', '--case', 'demo').status).toBe(3);
    expect(run(answer, answer, '--resource').status).toBe(3);
    expect(run(answer, answer, '--subset').status).toBe(3);
    expect(run(answer, truth, '--tolerance', '1e-11').stdout).toContain(
      'info   p-values and FDRs against golden, within 1e-11: '
    );
    // Mutant: the cap removed. A gate looser than R2's is not the gate.
    expect(run(answer, truth, '--tolerance', '1e-6').status).toBe(3);
    // Mutant: a repeated flag let through (parseArgs keeps the last).
    expect(run(answer, truth, '--case', 'demo', '--case', 'demo').status).toBe(3);
    // The pValue filter is golden's to read, and a probability.
    expect(run(answer, answer, '--p-value', '0.05').status).toBe(3);
    expect(run(answer, truth, '--p-value', '2').status).toBe(3);
    // No download is TOTAL-importable's: an importable-only one's list is TOTAL.
    const csvFile = fixture('demo.pathways.csv');
    expect(run(csvFile, truth, '--resource', 'TOTAL-importable', '--importable-only').status).toBe(
      3
    );
  });

  it('judges a page against golden with --subset', () => {
    const page = projection();
    page.pathways.splice(10);
    inFolder((write) => {
      const file = write('page.json', page);
      const truth = write(
        'golden.tsv',
        [
          'case\tstId\tresource\tpValue\tfdr',
          ...projection().pathways.map(
            (p) => `demo\t${p.stId}\tTOTAL\t${p.entities.pValue}\t${p.entities.fdr}`
          ),
        ].join('\n')
      );
      expect(run(file, truth).status).toBe(1);
      expect(run(file, truth, '--subset').status).toBe(0);
    });
  });

  it('agrees with compareAnswers on the stored result against itself', () => {
    expect(compareAnswers(stored(), stored()).differences).toEqual([]);
    expect(run(fixture('demo.result.json.gz'), fixture('demo.result.json.gz')).status).toBe(0);
  });
});

// T007: each answer's k and ratio equal golden's (the dump's) exactly, as
// analysis-core reports them: a token answer's `found` and `ratio`; a stored
// result's interactors columns with interactors on; a pathways CSV's only
// without interactors (its columns are then the entities' alone). Seen failing
// with the exact check removed, and with a stored result read by its entities
// columns whatever its summary says.
describe("golden's k and ratio", () => {
  const judged = (answer: Statistics) =>
    againstGolden(answer, golden()).filter((d) => / (found|ratio)$/.test(d.at));

  it('are read from golden and judged exactly, the token answer, result.json and the CSV', () => {
    const truth = golden();
    const first = [...truth.values()][0];
    expect(first?.found).toBe(12);
    expect(first?.ratio).toBe(fromHexDouble('0x1.fd831c1cdbed1p-11'));
    expect(judged(statisticsOf(projection()))).toEqual([]);
    expect(judged(statisticsOf(stored()))).toEqual([]);
    const fromCsv = statisticsOfCsv(csv());
    expect([...fromCsv.values()].every((s) => typeof s.found === 'number')).toBe(true);
    expect(judged(fromCsv)).toEqual([]);
  });

  it('fail on a found count off by one or a ratio off by one ulp', () => {
    const answer = projection();
    const at = pathwayAt(answer, 0);
    at.entities.found += 1;
    const next = pathwayAt(answer, 1);
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, next.entities.ratio);
    view.setBigUint64(0, view.getBigUint64(0) + 1n);
    next.entities.ratio = view.getFloat64(0);
    expect(judged(statisticsOf(answer)).map((d) => d.at)).toEqual([
      `${at.stId} TOTAL found`,
      `${next.stId} TOTAL ratio`,
    ]);
  });

  it("read a stored result's interactors columns with interactors on, and a CSV's only without", () => {
    const value: Json = decompressed(read('demo.result.json.gz'));
    if (!isObject(value) || !isObject(value['summary']) || !Array.isArray(value['pathways']))
      throw new Error('no stored result');
    value['summary']['interactors'] = true;
    for (const pathway of value['pathways']) {
      const data = isObject(pathway) ? pathway['data'] : undefined;
      const rows = isObject(data) ? data['statistics'] : undefined;
      for (const row of Array.isArray(rows) ? rows : [])
        if (isObject(row)) {
          row['entitiesAndInteractorsFound'] = Number(row['entitiesFound']) + 1;
          row['interactorsRatio'] = row['entitiesRatio'] ?? null;
        }
    }
    expect(judged(statisticsOf(value)).length).toBeGreaterThan(0);
    const withInteractors = csv().replace(
      '#Entities total,',
      '#Entities total,#Interactors found,'
    );
    expect([...statisticsOfCsv(withInteractors).values()].some((s) => 'found' in s)).toBe(false);
  });

  it('reads Java’s hexadecimal doubles exactly, subnormal ones too', () => {
    for (const x of [0.5, 1 / 3, 2.2250738585072014e-308, Number.MIN_VALUE, 0.0009718172983479105])
      expect(fromHexDouble(hexDouble(x))).toBe(x);
    expect(() => fromHexDouble('0.5')).toThrow(/not a hexadecimal double/);
  });
});
