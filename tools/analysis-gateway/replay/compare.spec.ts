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
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  againstGolden,
  compareAnswers,
  crossings,
  csvRows,
  decompressed,
  exactFields,
  expressionValues,
  type Exchange,
  type Json,
  llpRule,
  ratioBits,
  readGolden,
  statisticsOf,
  statusAndType,
  strictOrder,
  tieGroups,
  tokenFormat,
  tokenOf,
} from './compare.ts';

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
  pathways: Pathway[];
}
interface StoredPathway {
  stId: string;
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

  it('leaves the floats, ratios, llp and token to their own rules', () => {
    const answer = projection();
    const pathway = pathwayAt(answer, 0);
    pathway.entities.pValue *= 2;
    pathway.entities.ratio *= 2;
    pathway.llp = !pathway.llp;
    expect(exactFields(answer, projection())).toEqual([]);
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

  it('fails a run with another member', () => {
    const answer = projection();
    // The 22nd of the first run trades places with the first of the next.
    const last = pathwayAt(answer, 21);
    const next = pathwayAt(answer, 22);
    expect(last.entities.pValue).not.toBe(next.entities.pValue);
    answer.pathways[21] = next;
    answer.pathways[22] = last;
    expect(tieGroups(answer, projection())).not.toEqual([]);
    expect(tieGroups(answer, projection())[0]?.at).toBe('run 1');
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

  it('fails a header changed', () => {
    expect(csvRows(csv().replace('Pathway name', 'Pathway'), csv()).map((d) => d.at)).toEqual([
      'header',
    ]);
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

describe('tokenFormat', () => {
  it("passes analysis-core's form, and fails anything else", () => {
    const token = tokenOf(projection());
    expect(token).toBeDefined();
    expect(tokenFormat(token ?? '')).toEqual([]);
    expect(tokenFormat('not-a-token')).toHaveLength(1);
    expect(tokenFormat(Buffer.from('20261223_1').toString('base64'))).toHaveLength(1);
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

  it('agrees with compareAnswers on the stored result against itself', () => {
    expect(compareAnswers(stored(), stored()).differences).toEqual([]);
    expect(run(fixture('demo.result.json.gz'), fixture('demo.result.json.gz')).status).toBe(0);
  });
});
