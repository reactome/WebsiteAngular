// @vitest-environment node
//
// JDK 11's String.toUpperCase (spec 033 T022), from the table
// snapshot-upper-case.ts wrote on JDK 11 itself.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { javaUpperCase } from './java-upper-case.ts';

const snapshot = JSON.parse(
  readFileSync(new URL('./upper-case-jdk11.json', import.meta.url), 'utf8')
) as { java: number; locale: string; upper: Record<string, string> };

describe("JDK 11's upper case", () => {
  it('is the snapshot of JDK 11 in the English locale', () => {
    expect([snapshot.java, snapshot.locale]).toEqual([11, 'en']);
    expect(Object.keys(snapshot.upper)).toHaveLength(1396);
  });

  it("leaves Georgian's Mkhedruli as it is, where node's ICU gives it capitals", () => {
    expect(javaUpperCase('ა')).toBe('ა');
    expect('ა'.toUpperCase()).toBe('Ა');
    expect(javaUpperCase('p53-ა')).toBe('P53-ა');
  });

  it('is the snapshot on every code point, where node differs on 184 of them', () => {
    const differ: number[] = [];
    const wrong: number[] = [];
    for (let point = 0; point <= 0x10ffff; point += 1) {
      if (point >= 0xd800 && point <= 0xdfff) continue;
      const text = String.fromCodePoint(point);
      const java = snapshot.upper[text] ?? text;
      if (javaUpperCase(text) !== java) wrong.push(point);
      if (text.toUpperCase() !== java) differ.push(point);
    }
    expect(wrong).toEqual([]);
    // 184 with Node 24's ICU (Unicode 17); a later ICU may differ on more.
    expect(differ.length).toBeGreaterThanOrEqual(184);
    expect(differ).toContain(0x10d0);
  });

  it('upper-cases by code point: a pair beyond the BMP, a lone surrogate, one becoming two', () => {
    expect(javaUpperCase('ß')).toBe('SS');
    expect(javaUpperCase('ŉ')).toBe('ʼN');
    expect(javaUpperCase('𐐨x')).toBe('𐐀X');
    expect(javaUpperCase('a\ud800b')).toBe('A\ud800B');
    expect(javaUpperCase('dync1li2')).toBe('DYNC1LI2');
  });
});
