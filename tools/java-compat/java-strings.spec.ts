// @vitest-environment node
//
// What spec 040 T030 added to java-strings for analysis-core's parser: regex's
// \s, StringTokenizer's tokens and commons-lang3 3.12's escapeJava, each as
// Java has it, and Double.valueOf's hexadecimal values rounded once, as JDK 11
// rounds them (the review of #1549). Seen failing: JAVA_SPACE as JavaScript's
// \s, the vertical tab a delimiter, escapeJava leaving U+0080 as it is, and
// the hexadecimal value computed in doubles, as T025 moved it.
import { describe, expect, it } from 'vitest';
import { escapeJava, JAVA_SPACE, javaParseDouble, javaTokens } from './java-strings.ts';

describe('java-strings, for the analysis parser', () => {
  it('JAVA_SPACE is Java’s \\s: ASCII whitespace with the vertical tab, no Unicode space', () => {
    const space = new RegExp(`^[${JAVA_SPACE}]$`);
    for (const char of [' ', '\t', '\n', '\u000b', '\f', '\r']) expect(space.test(char)).toBe(true);
    for (const char of ['\u00a0', '\ufeff', '\u2003', '\u0085', '\u001c', '\u0001'])
      expect(space.test(char)).toBe(false);
  });

  it('javaTokens splits at space, tab, newline, CR and form feed, never the vertical tab', () => {
    expect(javaTokens(' a\tb\n\r\fc  ')).toEqual(['a', 'b', 'c']);
    expect(javaTokens('a\u000bb \u0001')).toEqual(['a\u000bb', '\u0001']);
    expect(javaTokens('   ')).toEqual([]);
  });

  it('escapeJava escapes as commons-lang3 3.12 does', () => {
    expect(escapeJava('plain / text ~\u007f')).toBe('plain / text ~\u007f');
    expect(escapeJava('"q" \\ \b\n\t\f\r')).toBe('\\"q\\" \\\\ \\b\\n\\t\\f\\r');
    expect(escapeJava('\u0000\u000b\u001f\u0080é€')).toBe(
      '\\u0000\\u000B\\u001F\\u0080\\u00E9\\u20AC'
    );
    expect(escapeJava('😀 \ud800')).toBe('\\uD83D\\uDE00 \\uD800');
  });

  it('javaParseDouble rounds a hexadecimal value once, as JDK 11’s Double.valueOf', () => {
    // Each text's double as Double.doubleToRawLongBits, printed by JDK 11.0.33.
    const bits = (value: number | undefined) => {
      const view = new DataView(new ArrayBuffer(8));
      view.setFloat64(0, value as number);
      return view.getBigUint64(0).toString(16);
    };
    const cases: [string, string][] = [
      ['0x0.0001p1030', '7f50000000000000'],
      ['0x.1p1024', '7fb0000000000000'],
      ['0x100000p-1090', '10'],
      [`0x1.${'0'.repeat(300)}p0`, '3ff0000000000000'],
      ['0x26A60Ca6p-1104d', '1'],
      ['0x1.fffffffffffff8p1023', '7ff0000000000000'],
      ['0x1.fffffffffffff7p1023', '7fefffffffffffff'],
      ['0x1p-1075', '0'],
      ['0x1.0000000000001p-1075', '1'],
      ['0x1.8p-1074', '2'],
      ['0x1.00000000000008p0', '3ff0000000000000'],
      ['0x1.00000000000018p0', '3ff0000000000002'],
      ['0x1.000000000000081p0', '3ff0000000000001'],
      ['0x0.fffffffffffff8p-1022', '10000000000000'],
      ['-0x0p0', '8000000000000000'],
      ['0X1.Fp3f', '402f000000000000'],
      ['0xABCDEFp-24', '3fe579bde0000000'],
      ['0x1p99999999999', '7ff0000000000000'],
      ['0x1p-99999999999', '0'],
    ];
    for (const [text, expected] of cases)
      expect([text, bits(javaParseDouble(text))]).toEqual([text, expected]);
  });
});
