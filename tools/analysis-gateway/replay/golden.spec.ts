// @vitest-environment node
//
// Golden statistics (spec 040 T004, research R3). The p-values are checked
// against exact rational sums and against the trials' 60-digit decimal golden
// (fixtures/demo.golden.tsv); BH against values worked by hand; the file
// against compare.ts's readGolden, which reads it. Each was seen failing on the
// mutation named beside it (the pull request has the runs).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { againstGolden, FLOOR, readGolden } from './compare.ts';
import {
  checkHierarchies,
  checkWithR,
  golden,
  goldenTsv,
  hierarchyOf,
  parseHexDouble,
  R_IMAGE,
  readRows,
  scientific,
  upperTail,
} from './golden.ts';

/** Java's Double.toHexString, for writing rows from doubles. */
function hexOf(x: number): string {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const bits = view.getBigUint64(0);
  const exponent = Number((bits >> 52n) & 0x7ffn);
  const fraction = (bits & ((1n << 52n) - 1n)).toString(16).padStart(13, '0').replace(/0+$/, '');
  if (exponent === 0) return fraction ? `0x0.${fraction}p-1022` : '0x0.0p0';
  return `0x1.${fraction || '0'}p${exponent - 1023}`;
}

const HEAD = 'case\tstId\tresource\tn\tp_hex\tk';
const tsv = (...rows: (string | number)[][]) =>
  [HEAD, ...rows.map((r) => r.join('\t'))].join('\n') + '\n';
const fixture = readFileSync(path.join(import.meta.dirname, 'fixtures/demo.golden.tsv'), 'utf8');

/** P(X >= k) as an exact fraction, term by term from scratch, written as golden writes it. */
function exactTail(n: number, k: number, pHex: string): string {
  const { num, shift } = parseHexDouble(pHex);
  const q = (1n << BigInt(shift)) - num;
  let sum = 0n;
  let c = 1n;
  for (let j = 0; j <= n; j++) {
    if (j >= k) sum += c * num ** BigInt(j) * q ** BigInt(n - j);
    c = (c * BigInt(n - j)) / BigInt(j + 1);
  }
  // sum / 2^bits = sum * 5^bits / 10^bits, exactly.
  const bits = shift * n;
  return scientific({ units: sum * 5n ** BigInt(bits), scale: bits });
}

const byKey = (rows: { stId: string; resource: string; fdr: string }[]) =>
  new Map(rows.map((r) => [`${r.stId} ${r.resource}`, Number(r.fdr)]));

describe('the binomial upper tail', () => {
  // Mutant: the sum started at k + 1 (the first term t(k + 1)).
  it('gives 2.456e-21 for n = 10, k = 10, p = 0.00869, where Colt gives 2^-53', () => {
    const [row] = golden(readRows(tsv(['c', 'R-HSA-1', 'TOTAL', 10, hexOf(0.00869), 10])));
    expect(Number(row?.pValue).toPrecision(4)).toBe('2.456e-21');
    expect(row?.pValue).toBe(exactTail(10, 10, hexOf(0.00869)));
    expect(Number(row?.pValue)).not.toBe(2 ** -53);
  });

  // Mutant: as above; each side of the mean, every k.
  it('equals the exact sum to 26 digits for every k, on both sides of the mean', () => {
    for (const n of [1, 7, 30, 61])
      for (const p of [0.00869, 0.3, 1 / 3, 0.5, 0.97, 5e-324]) {
        const pHex = hexOf(p);
        for (let k = 0; k <= n; k++)
          expect(scientific(upperTail(n, k, parseHexDouble(pHex))), `n ${n} p ${p} k ${k}`).toBe(
            exactTail(n, k, pHex)
          );
      }
  });

  it("equals the trials' 60-digit decimal golden to all 26 digits written", () => {
    const rows = readRows(fixture);
    expect(rows).toHaveLength(51);
    const expected = fixture
      .trimEnd()
      .split('\n')
      .slice(1)
      .map((line) => line.split('\t')[6]);
    expect(golden(rows).map((r) => r.pValue)).toEqual(expected);
  });

  it('is 1 for k = 0 and for p = 1, and 0 for p = 0', () => {
    expect(scientific(upperTail(5, 0, parseHexDouble(hexOf(0.2))))).toBe(
      '1.0000000000000000000000000E+0'
    );
    expect(Number(scientific(upperTail(5, 5, parseHexDouble('0x1.0p0'))))).toBe(1);
    expect(Number(scientific(upperTail(5, 1, parseHexDouble('0x0.0p0'))))).toBe(0);
  });
});

describe('Benjamini-Hochberg', () => {
  // n = 1, k = 1: the p-value is p itself, so the FDRs can be worked by hand.
  const row = (stId: string, resource: string, p: number) => ['c', stId, resource, 1, hexOf(p), 1];

  // Mutant: m / rank in integer division (Java's int size / (i + 1)), giving A 0.04.
  it('divides m by the rank exactly', () => {
    const fdr = byKey(
      golden(
        readRows(
          tsv(
            row('R-HSA-1', 'TOTAL', 0.01),
            row('R-HSA-2', 'TOTAL', 0.04),
            row('R-HSA-3', 'TOTAL', 0.05)
          )
        )
      )
    );
    // A: min(0.01 * 3/1, 0.04 * 3/2, 0.05) = 0.03; B: min(0.06, 0.05); C: 0.05.
    expect(fdr.get('R-HSA-1 TOTAL')).toBeCloseTo(0.03, 15);
    expect(fdr.get('R-HSA-2 TOTAL')).toBeCloseTo(0.05, 15);
    expect(fdr.get('R-HSA-3 TOTAL')).toBeCloseTo(0.05, 15);
  });

  // Mutant: a pathway entered once per route (readRows keeping duplicates), m = 4.
  it('enters a pathway once however many routes reach it', () => {
    const rows = readRows(
      tsv(
        row('R-HSA-1', 'TOTAL', 0.01),
        row('R-HSA-2', 'TOTAL', 0.04),
        row('R-HSA-2', 'TOTAL', 0.04),
        row('R-HSA-3', 'TOTAL', 0.05)
      )
    );
    expect(rows).toHaveLength(3);
    const fdr = byKey(golden(rows));
    expect(fdr.get('R-HSA-1 TOTAL')).toBeCloseTo(0.03, 15);
    expect(() =>
      readRows(tsv(row('R-HSA-2', 'TOTAL', 0.04), row('R-HSA-2', 'TOTAL', 0.05)))
    ).toThrow(/c R-HSA-2 TOTAL given twice \(line 2\) with different cells/);
  });

  // Mutant: TOTAL-importable rows left out of golden.
  it('keeps the three lists apart: per resource, combined, and combined over importable only', () => {
    const rows = golden(
      readRows(
        tsv(
          row('R-HSA-1', 'TOTAL', 0.01),
          row('R-HSA-2', 'TOTAL', 0.04),
          row('R-HSA-3', 'TOTAL', 0.05),
          row('R-HSA-1', 'TOTAL-importable', 0.02),
          row('R-HSA-2', 'TOTAL-importable', 0.03),
          row('R-HSA-1', 'UNIPROT', 0.01),
          row('R-HSA-3', 'UNIPROT', 0.2)
        )
      )
    );
    expect(rows).toHaveLength(7);
    const fdr = byKey(rows);
    expect(fdr.get('R-HSA-1 TOTAL')).toBeCloseTo(0.03, 15);
    // Over two: A min(0.02 * 2, 0.03) = 0.03, B 0.03.
    expect(fdr.get('R-HSA-1 TOTAL-importable')).toBeCloseTo(0.03, 15);
    expect(fdr.get('R-HSA-2 TOTAL-importable')).toBeCloseTo(0.03, 15);
    // Over two: A 0.01 * 2, C 0.2.
    expect(fdr.get('R-HSA-1 UNIPROT')).toBeCloseTo(0.02, 15);
    expect(fdr.get('R-HSA-3 UNIPROT')).toBeCloseTo(0.2, 15);
  });

  it('keeps cases apart, gives tied p-values one FDR, and never exceeds the largest p-value', () => {
    const fdr = byKey(
      golden(
        readRows(
          tsv(
            row('R-HSA-1', 'TOTAL', 0.6),
            row('R-HSA-2', 'TOTAL', 0.6),
            row('R-HSA-3', 'TOTAL', 0.9),
            ['d', 'R-HSA-4', 'TOTAL', 1, hexOf(0.6), 1]
          )
        )
      )
    );
    expect(fdr.get('R-HSA-1 TOTAL')).toBeCloseTo(0.9, 15);
    expect(fdr.get('R-HSA-2 TOTAL')).toBe(fdr.get('R-HSA-1 TOTAL'));
    expect(fdr.get('R-HSA-4 TOTAL')).toBeCloseTo(0.6, 15);
    // A's p * m / rank is 1.2; the largest p-value bounds it. (A ratio of 1 is
    // a p-value of 0, not 1: below.)
    const below1 = 1 - 2 ** -53;
    const capped = golden(
      readRows(tsv(row('R-HSA-1', 'TOTAL', 0.6), row('R-HSA-2', 'TOTAL', below1)))
    );
    expect(capped.map((r) => Number(r.fdr))).toEqual([below1, below1]);
  });

  // #1552's review: Java builds each list once per species' hierarchy
  // (HierarchiesData.setResultStatistics), where golden pooled every species.
  // Mutant: the hierarchy left out of the list's key, giving R-HSA-1 0.03.
  it("runs one list per species' hierarchy, the stable id's species", () => {
    const rows = golden(
      readRows(
        tsv(
          row('R-HSA-1', 'TOTAL', 0.01),
          row('R-HSA-2', 'TOTAL', 0.04),
          row('R-MMU-3', 'TOTAL', 0.05),
          row('R-HSA-1', 'UNIPROT', 0.02),
          row('R-MMU-3', 'UNIPROT', 0.03),
          row('R-HSA-1', 'TOTAL-importable', 0.01),
          row('R-MMU-3', 'TOTAL-importable', 0.05)
        )
      )
    );
    const fdr = byKey(rows);
    // Human's TOTAL over two: R-HSA-1 min(0.01 * 2, 0.04) = 0.02, R-HSA-2 0.04
    // (pooled with mouse's over three: 0.03 and 0.05).
    expect(fdr.get('R-HSA-1 TOTAL')).toBeCloseTo(0.02, 15);
    expect(fdr.get('R-HSA-2 TOTAL')).toBeCloseTo(0.04, 15);
    // Each alone in its list in the other two kinds: its FDR is its p-value.
    expect(fdr.get('R-MMU-3 TOTAL')).toBeCloseTo(0.05, 15);
    expect(fdr.get('R-HSA-1 UNIPROT')).toBeCloseTo(0.02, 15);
    expect(fdr.get('R-MMU-3 UNIPROT')).toBeCloseTo(0.03, 15);
    expect(fdr.get('R-HSA-1 TOTAL-importable')).toBeCloseTo(0.01, 15);
    expect(fdr.get('R-MMU-3 TOTAL-importable')).toBeCloseTo(0.05, 15);
  });

  // Mutant: hierarchyOf's check removed, an unreadable stId given an empty code.
  it('refuses a row whose hierarchy cannot be told from its stable id', () => {
    for (const stId of ['A', 'R-HSA', 'R-hsa-1', 'R-HSAX-1', 'R-HSA-1.2', 'R-HSA-']) {
      expect(() => readRows(tsv(row(stId, 'TOTAL', 0.01))), stId).toThrow(
        /rows line 2: stId .* is not a pathway's stable id/
      );
      expect(() => hierarchyOf(stId), stId).toThrow(/is not a pathway's stable id/);
    }
    expect(hierarchyOf('R-MMU-1234567')).toBe('MMU');
  });
});

describe("Java's edge rules", () => {
  // Java's calculatePValue returns 0 for a ratio of 1, kept by the fixed Java
  // (T015) and #1552's core; the tail itself is 1. Mutant: pValueOf without
  // its rule, giving 1.
  it('is a p-value of 0, whatever n and k, and enters its list as 0', () => {
    const rows = golden(
      readRows(
        tsv(
          ['c', 'R-MMU-10', 'TOTAL', 5, '0x1.0p0', 3],
          ['c', 'R-MMU-11', 'TOTAL', 1, hexOf(0.04), 1],
          ['c', 'R-MMU-12', 'TOTAL', 5, '0x1.0p0', 5]
        )
      )
    );
    expect(rows.map((r) => Number(r.pValue))).toEqual([0, 0.04, 0]);
    expect(rows[0]?.pValue).toBe('0.0000000000000000000000000E+0');
    const fdr = byKey(rows);
    expect(fdr.get('R-MMU-10 TOTAL')).toBe(0);
    expect(fdr.get('R-MMU-11 TOTAL')).toBeCloseTo(0.04, 15);
    // The largest double below 1 is a tail like any other.
    const [near] = golden(readRows(tsv(['c', 'R-MMU-10', 'TOTAL', 1, hexOf(1 - 2 ** -53), 1])));
    expect(Number(near?.pValue)).toBe(1 - 2 ** -53);
  });

  // calculatePValue's `if (success == 0) success = 1`, kept by T015 and the
  // core (statistics.ts). Mutant: pValueOf passing k = 0 to the tail, giving 1.
  it('takes k = 0 as k = 1: P(X >= 1), and 0 with no trials', () => {
    const rows = golden(
      readRows(
        tsv(
          ['c', 'R-HSA-1', 'TOTAL', 5, hexOf(0.25), 0],
          ['c', 'R-HSA-2', 'TOTAL', 5, hexOf(0.25), 1],
          ['c', 'R-HSA-3', 'TOTAL', 0, hexOf(0.25), 0]
        )
      )
    );
    // 1 - 0.75^5 = 781/1024, exactly.
    expect(rows[0]?.pValue).toBe(scientific({ units: 7626953125n, scale: 10 }));
    expect(rows[0]?.pValue).toBe(rows[1]?.pValue);
    expect(rows[2]?.pValue).toBe('0.0000000000000000000000000E+0');
  });
});

describe("the hierarchy rule against the dump's routes", () => {
  const ROUTES = 'stId\troute\tllp';
  const routes = (...lines: [string, string][]) =>
    [ROUTES, ...lines.map(([stId, route]) => `${stId}\t${route}\tfalse`)].join('\n') + '\n';
  const rows = readRows(
    tsv(['c', 'R-HSA-2', 'TOTAL', 1, hexOf(0.1), 1], ['c', 'R-MMU-3', 'TOTAL', 1, hexOf(0.1), 1])
  );
  const sound = routes(
    ['R-HSA-1', 'R-HSA-1'],
    ['R-HSA-2', 'R-HSA-1/R-HSA-2'],
    ['R-HSA-2', 'R-HSA-5/R-HSA-2'],
    ['R-MMU-3', 'R-MMU-3']
  );

  it('passes rows whose every route starts in their own species', () => {
    expect(() => checkHierarchies(rows, sound)).not.toThrow();
  });

  // Mutant: the top-level pathway's code not compared, so nothing is refused.
  it("refuses a pathway with a route from another species' top-level pathway", () => {
    const crossed = routes(
      ['R-HSA-2', 'R-HSA-1/R-HSA-2'],
      ['R-HSA-2', 'R-MMU-9/R-HSA-2'],
      ['R-MMU-3', 'R-MMU-3']
    );
    expect(() => checkHierarchies(rows, crossed)).toThrow(
      /1 pathways break golden's hierarchy rule: R-HSA-2 lies under R-MMU-9/
    );
  });

  // Mutant: a pathway with no route let through.
  it('refuses a row whose pathway has no route, and a route that is not its own', () => {
    expect(() => checkHierarchies(rows, routes(['R-HSA-2', 'R-HSA-1/R-HSA-2']))).toThrow(
      /R-MMU-3 has no route/
    );
    expect(() => checkHierarchies(rows, routes(['R-HSA-2', 'R-HSA-1/R-HSA-4']))).toThrow(
      /route R-HSA-1\/R-HSA-4 does not end at R-HSA-2/
    );
    expect(() => checkHierarchies(rows, routes(['R-HSA-2', 'top/R-HSA-2']))).toThrow(
      /routes line 2: stId "top" is not a pathway's stable id/
    );
  });

  // Mutant: the command line reading --routes and not checking it.
  it('is what golden.ts --routes does, writing nothing when it fails', () => {
    const script = path.join(import.meta.dirname, 'golden.ts');
    const dir = mkdtempSync(path.join(tmpdir(), 'golden-routes-'));
    try {
      const from = path.join(dir, 'rows.tsv');
      const routesFile = path.join(dir, 'routes.tsv');
      const out = path.join(dir, 'golden.tsv');
      writeFileSync(
        from,
        tsv(
          ['c', 'R-HSA-2', 'TOTAL', 1, hexOf(0.1), 1],
          ['c', 'R-MMU-3', 'TOTAL', 1, hexOf(0.1), 1]
        )
      );
      const run = (...args: string[]) =>
        spawnSync(process.execPath, [script, '--from', from, '--out', out, ...args], {
          encoding: 'utf8',
          timeout: 30_000,
        });
      writeFileSync(routesFile, routes(['R-HSA-2', 'R-MMU-9/R-HSA-2'], ['R-MMU-3', 'R-MMU-3']));
      const refused = run('--routes', routesFile);
      expect(refused.status).toBe(2);
      expect(refused.stderr).toMatch(/R-HSA-2 lies under R-MMU-9/);
      expect(existsSync(out)).toBe(false);
      writeFileSync(routesFile, sound);
      const written = run('--routes', routesFile);
      expect(written.status, written.stderr).toBe(0);
      expect(readGolden(readFileSync(out, 'utf8')).size).toBe(2);
      expect(run('--routes').status).toBe(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('refused input', () => {
  const good = ['c', 'R-HSA-1', 'TOTAL', 10, hexOf(0.1), 2];
  const withCell = (at: number, value: string | number) =>
    tsv(good.map((cell, i) => (i === at ? value : cell)));

  it('a row with a missing n, p or k', () => {
    expect(() => readRows(withCell(3, ''))).toThrow(/n and k must be whole numbers/);
    expect(() => readRows(withCell(5, ''))).toThrow(/n and k must be whole numbers/);
    expect(() => readRows(withCell(4, ''))).toThrow(/is not a hexadecimal double/);
    expect(() => readRows(withCell(3, '1e3'))).toThrow(/n and k must be whole numbers/);
    expect(() => readRows(`${HEAD.replace('\tk', '')}\nc\tR-HSA-1\tTOTAL\t10\t0x1.0p-1\n`)).toThrow(
      /no column k/
    );
    expect(() => readRows(withCell(0, ''))).toThrow(/case, stId, resource are needed/);
  });

  it('p outside [0, 1], or not the exact double', () => {
    expect(() => readRows(withCell(4, '0x1.0000000000001p0'))).toThrow(/outside \[0, 1\]/);
    expect(() => readRows(withCell(4, '0x1.0p1'))).toThrow(/outside \[0, 1\]/);
    expect(() => readRows(withCell(4, '-0x1.0p-1'))).toThrow(/not a hexadecimal double/);
    expect(() => readRows(withCell(4, '0.1'))).toThrow(/not a hexadecimal double/);
    // Only what Double.toHexString writes: no exponent below -1022 or past
    // four digits, at most 13 hex digits (52 bits) after the point.
    for (const text of [
      '0x1.0p-1075',
      '0x1.0p-5000',
      '0x1.0p-99999999',
      '0x1.00000000000001p-1',
      '0x0.1p-1000',
      '0x2.0p-2',
    ])
      expect(() => readRows(withCell(4, text)), text).toThrow(/not a hexadecimal double/);
    expect(readRows(withCell(4, '0x0.0000000000001p-1022'))).toHaveLength(1);
    expect(readRows(withCell(4, '0x1.fffffffffffffp-1'))).toHaveLength(1);
    expect(readRows(withCell(4, '0x1.0p0'))).toHaveLength(1);
  });

  it('k more than n, and an n too large to count', () => {
    expect(() => readRows(withCell(5, 11))).toThrow(/k \(11\) is more than n \(10\)/);
    expect(readRows(withCell(5, 10))).toHaveLength(1);
    expect(() => readRows(withCell(3, '9007199254740993'))).toThrow(
      /n \(9007199254740993\) is too large/
    );
  });

  it('nothing for Windows line ends, blank lines at the end included', () => {
    const crlf = `${tsv(good).replace(/\n/g, '\r\n')}\r\n`;
    expect(readRows(crlf)).toEqual(readRows(tsv(good)));
  });

  // The replay's one TSV reader (tsv.ts), shared with compare.ts's readGolden.
  // Mutant: each of its refusals removed in turn.
  it('a blank line between rows, and a row short of a cell', () => {
    const other = ['c', 'R-HSA-2', 'TOTAL', 10, hexOf(0.1), 2];
    expect(() => readRows(tsv(good, [], other))).toThrow(/rows line 3 is blank/);
    expect(() => readRows(tsv(good.slice(0, 5)))).toThrow(
      /rows line 2 has 5 cells where the header has 6/
    );
  });

  it('a header naming a column twice', () => {
    expect(() => readRows(`${HEAD}\tk\nc\tR-HSA-1\tTOTAL\t10\t${hexOf(0.1)}\t2\t2\n`)).toThrow(
      /rows names column k twice/
    );
  });

  it('an empty input', () => {
    expect(() => readRows('')).toThrow(/no column case/);
    expect(() => readRows(`${HEAD}\n`)).toThrow(/no row in rows/);
  });
});

describe('a value below what a double holds', () => {
  // 0.25^1000 = 2^-2000, about 8.7e-603: exactly representable here, 0 as a double.
  const underflowing = () =>
    golden(
      readRows(
        tsv(
          ['c', 'R-HSA-1', 'TOTAL', 1000, hexOf(0.25), 1000],
          ['c', 'R-HSA-2', 'TOTAL', 10, hexOf(0.1), 2],
          // 2^-830, about 1.5e-250: small, but above the floor.
          ['c', 'R-HSA-3', 'TOTAL', 830, hexOf(0.5), 830],
          // 2^-1013, about 1.1e-305: below the floor, still a normal double.
          ['c', 'R-HSA-4', 'TOTAL', 1013, hexOf(0.5), 1013]
        )
      )
    );

  it('is written to 26 digits and noted as underflow, as data-model.md says', () => {
    const rows = underflowing();
    expect(rows[0]?.pValue).toBe(scientific({ units: 5n ** 2000n, scale: 2000 }));
    expect(rows[0]?.pValue).toMatch(/E-603$/);
    expect(rows.map((r) => r.note)).toEqual(['underflow', '', '', 'underflow']);
    expect(rows[2]?.pValue).toMatch(/E-250$/);
    expect(rows[3]?.pValue).toMatch(/E-305$/);
  });

  it('is read by readGolden as below the floor, the note and the floor agreeing on every row', () => {
    const rows = underflowing();
    const read = readGolden(goldenTsv(rows));
    expect(read.size).toBe(rows.length);
    for (const row of rows)
      expect((read.get(`${row.stId} TOTAL`)?.pValue ?? NaN) < FLOOR).toBe(row.note === 'underflow');
    const answer = (pValue: number) =>
      new Map([...read].map(([key, s]) => [key, key.startsWith('R-HSA-1') ? { ...s, pValue } : s]));
    expect(againstGolden(answer(0), read)).toEqual([]);
    expect(againstGolden(answer(1e-305), read)).toEqual([]);
    expect(againstGolden(answer(1e-200), read)).toHaveLength(1);
    // Near the floor on either side: 1e-250 is compared, 1e-305 is not.
    const near = (stId: string, pValue: number) =>
      againstGolden(
        new Map([...read].map(([key, s]) => [key, key.startsWith(stId) ? { ...s, pValue } : s])),
        read
      );
    expect(near('R-HSA-3', 1.5e-250)).toHaveLength(1);
    expect(near('R-HSA-4', 1.5e-305)).toEqual([]);
  });
});

describe('the command line', () => {
  const script = path.join(import.meta.dirname, 'golden.ts');
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 30_000 });

  it('writes a file readGolden reads; exits 2 on unreadable or empty input, 3 on usage', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'golden-'));
    try {
      const from = path.join(dir, 'rows.tsv');
      const out = path.join(dir, 'golden.tsv');
      writeFileSync(from, fixture);
      const written = run('--from', from, '--out', out);
      expect(written.status, written.stderr).toBe(0);
      expect(readGolden(readFileSync(out, 'utf8')).size).toBe(51);

      expect(run('--from', path.join(dir, 'missing.tsv'), '--out', out).status).toBe(2);
      writeFileSync(from, '');
      const empty = run('--from', from, '--out', out);
      expect(empty.status).toBe(2);
      expect(empty.stderr).toMatch(/no column case/);
      expect(run('--from', from).status).toBe(3);
      // A flag that takes a value given none, or an unknown one, is misuse (as compare.ts).
      expect(run('--from', '--out', out).status).toBe(3);
      expect(run('--from', from, '--out').status).toBe(3);
      expect(run('--from', from, '--out', out, '--with-r').status).toBe(3);
      expect(run('--from', from, '--from', from, '--out', out).status).toBe(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

// R runs in docker, from an image this host has pulled. Tests' own job
// ("Golden statistics, checked with R") pulls it and sets GOLDEN_NEEDS_R, so
// there a missing image fails rather than skips. Elsewhere the check is
// skipped, and said so on CI.
const haveR = spawnSync('docker', ['image', 'inspect', R_IMAGE], { stdio: 'ignore' }).status === 0;
const needR = process.env['GOLDEN_NEEDS_R'] === '1';
// Written to stderr itself: vitest's default reporter hides a passing
// file's console output. On GitHub Actions it is a warning annotation too.
if (!haveR && !needR && process.env['CI'])
  process.stderr.write(
    `${process.env['GITHUB_ACTIONS'] ? '::warning title=golden R check skipped::' : ''}` +
      `golden.spec.ts: ${R_IMAGE} is not pulled, so the R cross-check of golden (pbinom, p.adjust) was NOT run here\n`
  );

it('pulls the R image the check runs, in Tests, by digest: a tag can be pushed again', () => {
  expect(R_IMAGE).toMatch(/^rocker\/r-ver:4\.4\.1@sha256:[0-9a-f]{64}$/);
  const workflow = readFileSync(
    path.join(import.meta.dirname, '../../../.github/workflows/tests.yml'),
    'utf8'
  );
  expect(workflow).toContain(`docker pull ${R_IMAGE}\n`);
  expect(workflow).toMatch(/GOLDEN_NEEDS_R: '1'/);
});

// T008's review: golden/99.tsv was pasted from several runs, cases out of order.
// Seen failing with goldenTsv writing rows in the order given.
it('writes golden sorted by case, pathway and list, whatever order its rows come in', () => {
  const rows = golden(readRows(fixture));
  const text = goldenTsv(rows);
  expect(goldenTsv([...rows].reverse())).toBe(text);
  const keys = text
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => line.split('\t').slice(0, 3).join('\t'));
  expect(keys).toEqual([...keys].sort());
  expect(new Set(rows.map((r) => r.case)).size).toBeGreaterThan(0);
});

describe.skipIf(!haveR && !needR)('the R check', () => {
  const text = goldenTsv(golden(readRows(fixture)));
  const perturbed = (column: number) =>
    text
      .split('\n')
      .map((line, i) => {
        if (i !== 5) return line;
        const cells = line.split('\t');
        cells[column] = String(Number(cells[column]) * (1 + 1e-11));
        return cells.join('\t');
      })
      .join('\n');

  it('passes golden, and fails it with one p-value or one FDR moved by 1e-11', () => {
    const passed = checkWithR(text);
    expect(passed.report).toMatch(/rows 51;/);
    expect(passed.passed, passed.report).toBe(true);
    for (const column of [6, 7]) {
      const failed = checkWithR(perturbed(column));
      expect(failed.passed, failed.report).toBe(false);
      expect(failed.report).toMatch(/rows over 1e-12 or unreadable: 1/);
    }
  }, 120_000);

  // A cell R cannot read is NA, and !(NA <= tolerance) is NA, which which()
  // drops: such a row passed.
  it('fails a row it cannot read', () => {
    for (const [column, cell] of [
      [4, 'zzz'],
      [6, 'bogus'],
      [7, ''],
    ] as const) {
      const lines = text.split('\n');
      const cells = (lines[5] ?? '').split('\t');
      cells[column] = cell;
      lines[5] = cells.join('\t');
      const failed = checkWithR(lines.join('\n'));
      expect(failed.passed, `${column} ${cell}: ${failed.report}`).toBe(false);
      // Others in its list may fail too: p.adjust leaves an NA out of m.
      expect(failed.report).toContain(`DIFFER demo ${cells[1]} TOTAL`);
    }
  }, 120_000);

  // Mutant: g$resource left out of the R grouping, so BH runs over both lists.
  it('keeps two resources of one case apart in p.adjust', () => {
    const row = (stId: string, resource: string, p: number) => [
      'c',
      stId,
      resource,
      1,
      hexOf(p),
      1,
    ];
    const lists = goldenTsv(
      golden(
        readRows(
          tsv(
            row('R-HSA-1', 'TOTAL', 0.01),
            row('R-HSA-2', 'TOTAL', 0.04),
            row('R-HSA-3', 'TOTAL', 0.05),
            row('R-HSA-1', 'UNIPROT', 0.01),
            row('R-HSA-3', 'UNIPROT', 0.2)
          )
        )
      )
    );
    const checked = checkWithR(lists);
    expect(checked.passed, checked.report).toBe(true);
  }, 60_000);

  // Mutant: the species code left out of the R grouping (as it was until
  // #1552's review found golden's own grouping wrong): R pools the two species.
  // And a ratio of 1, golden's 0: mutant, R's pbinom alone, giving 1.
  it("keeps two species' hierarchies of one list apart, and takes a ratio of 1 as 0", () => {
    const row = (stId: string, p: number | string) => [
      'c',
      stId,
      'TOTAL',
      1,
      typeof p === 'string' ? p : hexOf(p),
      1,
    ];
    const text = goldenTsv(
      golden(
        readRows(
          tsv(
            row('R-HSA-1', 0.01),
            row('R-HSA-2', 0.04),
            row('R-MMU-3', 0.05),
            row('R-MMU-4', 0.02),
            row('R-MMU-5', '0x1.0p0'),
            // k = 0, taken as 1 (Java's rule): mutant, R's pbinom of k - 1 = -1, giving 1.
            ['c', 'R-MMU-6', 'TOTAL', 5, hexOf(0.25), 0]
          )
        )
      )
    );
    const checked = checkWithR(text);
    expect(checked.report).toMatch(/rows 6;/);
    expect(checked.passed, checked.report).toBe(true);
  }, 60_000);

  // data-model.md, "Rules": the R check passes before a golden file is
  // committed. Run here on every committed file, so Tests' R job checks each
  // one on every pull request (the review of #1553: it had checked only the
  // fixture). Mutant: one FDR of 99.tsv moved by 1e-11 in a copy.
  const goldenDir = path.join(import.meta.dirname, 'corpus/golden');
  const committed = readdirSync(goldenDir).filter((file) => file.endsWith('.tsv'));
  it('has committed golden files to check', () => expect(committed.length).toBeGreaterThan(0));
  it.each(committed)(
    'passes the committed corpus/golden/%s',
    (file) => {
      const checked = checkWithR(readFileSync(path.join(goldenDir, file), 'utf8'));
      expect(checked.report).toMatch(/rows over 1e-12 or unreadable: 0/);
      expect(checked.passed, checked.report).toBe(true);
    },
    600_000
  );

  it('is an error, not a difference, when R fails', () => {
    expect(() => checkWithR('')).toThrow(/did not run/);
  }, 60_000);
});
