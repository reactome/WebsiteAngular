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
  /** The file, for those up to 4 KiB; the others upload-cases.ts makes. */
  base64?: string;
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
const bytesOf = (c: Case) =>
  c.base64 === undefined
    ? (UPLOAD_CASES[c.case] ?? Buffer.alloc(0))
    : Buffer.from(c.base64, 'base64');

/**
 * Where this reads otherwise than Java (documentation/declared-differences.md):
 * a zip entry's name not UTF-8 (Java's IllegalArgumentException, its 500), a
 * 415; 8,000 empty gzip members (Java's StackOverflowError, its 500), read
 * as any other members; more members than the bound, which Java reads, 413.
 */
const DECLARED: Record<string, { thrown?: string; read: object }> = {
  'zip-name-not-utf8': {
    thrown: 'java.lang.IllegalArgumentException',
    read: { refused: 'unsupported' },
  },
  'gzip-empty-members-8000': {
    thrown: 'java.lang.StackOverflowError',
    read: { text: textOfCase('text') },
  },
  'gzip-members-10001': { read: { refused: 'too-many-members' } },
};
function textOfCase(name: string): string {
  const found = CASES.find((c) => c.case === name)?.text;
  if (found === undefined) throw new Error(`no text for ${name}`);
  return found;
}

describe('an uploaded import read as Java reads it', () => {
  it('measured every case upload-cases.ts makes, on the bytes it makes today', () => {
    expect(CASES.map((c) => c.case).sort()).toEqual(Object.keys(UPLOAD_CASES).sort());
    for (const c of CASES) {
      const bytes = bytesOf(c);
      expect([c.case, sha256(bytes)]).toEqual([c.case, c.bytes]);
      expect([c.case, bytes.equals(UPLOAD_CASES[c.case] ?? Buffer.alloc(0))]).toEqual([
        c.case,
        true,
      ]);
    }
  });

  for (const c of CASES)
    it(c.case, () => {
      const read = readImportFile(bytesOf(c), UPLOAD_LIMIT);
      const declared = DECLARED[c.case];
      if (declared) {
        expect(c.thrown).toBe(declared.thrown);
        expect(read).toEqual(declared.read);
        return;
      }
      if (c.sha256 === undefined) {
        expect(c.unsupported).toBe(true);
        expect(read).toEqual({ refused: 'unsupported' });
        return;
      }
      if (!('text' in read)) throw new Error(`${c.case}: not read (${read.refused})`);
      expect(read.text.length).toBe(c.length);
      expect(sha256(read.text)).toBe(c.sha256);
      if (c.text !== undefined) expect(read.text).toBe(c.text);
    });

  it('read texts, 415s and 500s among the cases: each kind measured', () => {
    const kinds = CASES.map((c) => (c.sha256 ? 'text' : c.unsupported ? '415' : c.thrown));
    expect(new Set(kinds)).toEqual(
      new Set(['text', '415', 'java.lang.IllegalArgumentException', 'java.lang.StackOverflowError'])
    );
  });
});

describe('how many gzip members a file may hold (declared: Java reads any number)', () => {
  const member = gzipSync(Buffer.from(' '));
  const file = (count: number) => Buffer.concat(Array.from({ length: count }, () => member));

  it('reads 10,000, and refuses one more before inflating it', () => {
    expect(readImportFile(file(10_000), UPLOAD_LIMIT)).toEqual({ text: ' '.repeat(10_000) });
    expect(readImportFile(file(10_001), UPLOAD_LIMIT)).toEqual({
      refused: 'too-many-members',
    });
  });

  it('refuses 20 MB of empty members at the bound, not after all of them', () => {
    // A million members of 20 bytes: each cost a stream of its own before the bound (#1593's review).
    const empty = gzipSync(Buffer.alloc(0));
    const many = Buffer.concat(Array.from({ length: 1_000_000 }, () => empty));
    expect(readImportFile(many, UPLOAD_LIMIT)).toEqual({ refused: 'too-many-members' });
  });
});

describe('what a compressed upload may inflate to (declared: Java has no bound)', () => {
  const json = Buffer.from(`{"note": "${'a'.repeat(1000)}"}`);

  it('reads up to the bound, and refuses one byte past it, gzip or zip', () => {
    expect(readImportFile(gzipSync(json), json.length)).toEqual({ text: json.toString() });
    expect(readImportFile(gzipSync(json), json.length - 1)).toEqual({
      refused: 'too-large',
    });
    const zip = (stored: boolean) => entry('result.json', json, { method: stored ? 0 : 8 });
    for (const stored of [false, true]) {
      expect(readImportFile(zip(stored), json.length)).toEqual({ text: json.toString() });
      expect(readImportFile(zip(stored), json.length - 1)).toEqual({
        refused: 'too-large',
      });
    }
  });

  it("counts a gzip's members together", () => {
    const half = json.length / 2;
    const members = Buffer.concat([
      gzipSync(json.subarray(0, half)),
      gzipSync(json.subarray(half)),
    ]);
    expect(readImportFile(members, json.length)).toEqual({ text: json.toString() });
    expect(readImportFile(members, json.length - 1)).toEqual({ refused: 'too-large' });
    // The bound met exactly by the first: a byte more from the next is past it.
    const byteMore = Buffer.concat([gzipSync(json), gzipSync(' ')]);
    expect(readImportFile(byteMore, json.length)).toEqual({ refused: 'too-large' });
  });

  it('stops a compression bomb at the bound: 1 GiB of zeros in a megabyte, refused without inflating it all', () => {
    const gibibyte = bomb(1024);
    expect(gibibyte.length).toBeLessThan(1_100_000);
    // The process's peak resident size, in KiB, before and after.
    const before = process.resourceUsage().maxRSS;
    expect(readImportFile(gibibyte, UPLOAD_LIMIT)).toEqual({ refused: 'too-large' });
    // What it held at most: the bound, about twice while zlib gathers it, not the gibibyte.
    expect(process.resourceUsage().maxRSS - before).toBeLessThan((3 * UPLOAD_LIMIT) / 1024);
  });
});
