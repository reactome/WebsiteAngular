// @vitest-environment node
//
// What spec 040 T030 added to java-strings for analysis-core's parser: regex's
// \s, StringTokenizer's tokens and commons-lang3 3.12's escapeJava, each as
// Java has it. Seen failing: JAVA_SPACE as JavaScript's \s, the vertical tab a
// delimiter, and escapeJava leaving U+0080 as it is. javaParseDouble's
// hexadecimal values (the review of #1549) are held in content-node's
// media-type.spec.ts, a file main has too (spec 040 T030a).
import { describe, expect, it } from 'vitest';
import { escapeJava, JAVA_SPACE, javaTokens } from './java-strings.ts';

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
});
