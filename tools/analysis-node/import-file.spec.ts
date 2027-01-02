// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { UPLOAD_LIMIT } from './answers.ts';
import { readImportFile } from './import-file.ts';
import { bomb, entry, UPLOAD_CASES } from './java-probes/upload-cases.ts';

/**
 * An uploaded import's file, read as operation 18 reads it (spec 040 T039c),
 * against what the AnalysisService's own AnalysisHelper read of the same
 * bytes on JDK 11 (fixtures/upload-jdk11.json, java-probes/UploadProbe.java):
 * its text, or its 415. What is mine: the files (java-probes/upload-cases.ts)
 * and the bound, which Java has not got.
 */
interface Case {
  case: string;
  bytes: string;
  base64: string;
  length?: number;
  sha256?: string;
  text?: string;
  unsupported?: boolean;
  thrown?: string;
}
const CASES = (
  JSON.parse(readFileSync(join(__dirname, 'fixtures', 'upload-jdk11.json'), 'utf8')) as {
    cases: Case[];
  }
).cases;
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

describe('an uploaded import read as Java reads it', () => {
  it('measured every case upload-cases.ts makes, on the bytes it makes today', () => {
    expect(CASES.map((c) => c.case).sort()).toEqual(Object.keys(UPLOAD_CASES).sort());
    for (const c of CASES) {
      const bytes = Buffer.from(c.base64, 'base64');
      expect([c.case, sha256(bytes)]).toEqual([c.case, c.bytes]);
      expect([c.case, bytes.equals(UPLOAD_CASES[c.case] ?? Buffer.alloc(0))]).toEqual([
        c.case,
        true,
      ]);
    }
  });

  for (const c of CASES)
    it(c.case, async () => {
      const read = await readImportFile(Buffer.from(c.base64, 'base64'), UPLOAD_LIMIT);
      if (c.sha256 === undefined) {
        // Java's 415, or its 500 on a name not UTF-8, the 415 here (declared).
        expect(c.unsupported === true || c.thrown === 'java.lang.IllegalArgumentException').toBe(
          true
        );
        expect(read).toEqual({ refused: 'unsupported' });
        return;
      }
      if (!('text' in read)) throw new Error(`${c.case}: not read (${read.refused})`);
      expect(read.text.length).toBe(c.length);
      expect(sha256(read.text)).toBe(c.sha256);
      if (c.text !== undefined) expect(read.text).toBe(c.text);
    });

  it('read texts, 415s and the one 500 among the cases: each kind measured', () => {
    const kinds = CASES.map((c) => (c.sha256 ? 'text' : c.unsupported ? '415' : c.thrown));
    expect(new Set(kinds)).toEqual(new Set(['text', '415', 'java.lang.IllegalArgumentException']));
  });
});

describe('what a compressed upload may inflate to (declared: Java has no bound)', () => {
  const json = Buffer.from(`{"note": "${'a'.repeat(1000)}"}`);

  it('reads up to the bound, and refuses one byte past it, gzip or zip', async () => {
    expect(await readImportFile(gzipSync(json), json.length)).toEqual({ text: json.toString() });
    expect(await readImportFile(gzipSync(json), json.length - 1)).toEqual({
      refused: 'too-large',
    });
    const zip = (stored: boolean) => entry('result.json', json, { method: stored ? 0 : 8 });
    for (const stored of [false, true]) {
      expect(await readImportFile(zip(stored), json.length)).toEqual({ text: json.toString() });
      expect(await readImportFile(zip(stored), json.length - 1)).toEqual({
        refused: 'too-large',
      });
    }
  });

  it("counts a gzip's members together", async () => {
    const half = json.length / 2;
    const members = Buffer.concat([
      gzipSync(json.subarray(0, half)),
      gzipSync(json.subarray(half)),
    ]);
    expect(await readImportFile(members, json.length)).toEqual({ text: json.toString() });
    expect(await readImportFile(members, json.length - 1)).toEqual({ refused: 'too-large' });
  });

  it('stops a compression bomb at the bound: 1 GiB of zeros in a megabyte, refused without inflating it all', async () => {
    const gibibyte = bomb(1024);
    expect(gibibyte.length).toBeLessThan(1_100_000);
    const before = process.memoryUsage().arrayBuffers;
    let peak = before;
    const watch = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage().arrayBuffers);
    }, 5);
    try {
      expect(await readImportFile(gibibyte, UPLOAD_LIMIT)).toEqual({ refused: 'too-large' });
    } finally {
      clearInterval(watch);
    }
    // What it held at most: the bound and zlib's last chunk, not the gigabyte.
    expect(peak - before).toBeLessThan(UPLOAD_LIMIT + 16 * 1024 * 1024);
  });
});
