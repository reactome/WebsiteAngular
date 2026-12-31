// @vitest-environment node
//
// Spring's Integer bindings (spec 040 T033d): the cases moved with them from
// tools/content-node's service.spec.ts and interactors.spec.ts.
import { describe, expect, it } from 'vitest';
import { springIntWithDefault, springInteger, springIntegerWithDefault } from './spring-binding.ts';

describe('springIntWithDefault, a primitive int with a default, as the in-depth controllers read it', () => {
  // Each measured against Java's /data/entity/{id}/in-depth, 15 Oct 2026.
  it('reads maxDepth as a primitive int with a default', () => {
    expect(springIntWithDefault([], 1)).toEqual({ value: 1 });
    expect(springIntWithDefault([''], 1)).toEqual({ value: 1 });
    expect(springIntWithDefault(['0x2'], 1)).toEqual({ value: 2 });
    expect(springIntWithDefault(['1', '2'], 1)).toEqual({ value: 1 });
    expect(springIntWithDefault(['', '2'], 1).error).toBe(
      "Failed to convert value of type 'java.lang.String[]' to required type 'int'; " +
        'nested exception is java.lang.NumberFormatException: For input string: ",2"'
    );
    expect(springIntWithDefault(['x'], 1).error).toBe(
      "Failed to convert value of type 'java.lang.String' to required type 'int'; " +
        'nested exception is java.lang.NumberFormatException: For input string: "x"'
    );
    expect(springIntWithDefault([' '], 1).error).toMatch(/For input string: ""$/);
    expect(springIntWithDefault(['99999999999'], 1).error).toMatch(
      /For input string: "99999999999"$/
    );
  });
});

describe('springInteger, an Integer request parameter as Spring converts it', () => {
  // Every case measured against Java's /data/schema/Pathway/min, 14 Oct 2026.
  const refused = (type: string, message: string) =>
    `Failed to convert value of type '${type}' to required type 'java.lang.Integer'; ` +
    `nested exception is java.lang.NumberFormatException: ${message}`;
  const one = (message: string) => ({ error: refused('java.lang.String', message) });
  const several = (message: string) => ({ error: refused('java.lang.String[]', message) });

  it('names a missing parameter, and one that is present but empty', () => {
    expect(springInteger([], 'page')).toEqual({
      error: "Required request parameter 'page' for method parameter type Integer is not present",
    });
    for (const blank of ['', ' ', '\t', '\u3000']) {
      expect(springInteger([blank], 'offset')).toEqual({
        error:
          "Required request parameter 'offset' for method parameter type Integer is present but converted to null",
      });
    }
  });

  it('reads what NumberUtils.parseNumber reads: signs, hex, any whitespace removed, any digits', () => {
    const cases: [raw: string, value: number][] = [
      ['1', 1],
      ['+1', 1],
      ['01', 1],
      ['0x1', 1],
      ['#1', 1],
      ['-0x1', -1],
      ['0X1F', 31],
      ['1 0', 10],
      ['\t1', 1],
      ['\u20031', 1],
      ['\u30001', 1],
      ['\u0661', 1],
      ['\uff11', 1],
      ['0x\uff21', 10],
      ['0x7FFFFFFF', 2147483647],
      ['-2147483648', -2147483648],
      ['-0x80000000', -2147483648],
    ];
    for (const [raw, value] of cases) expect(springInteger([raw], 'page'), raw).toEqual({ value });
  });

  it("refuses the rest with the NumberFormatException Java's parser throws", () => {
    expect(springInteger(['x'], 'page')).toEqual(one('For input string: "x"'));
    expect(springInteger(['2147483648'], 'page')).toEqual(one('For input string: "2147483648"'));
    expect(springInteger(['99999999999999999999'], 'page')).toEqual(
      one('For input string: "99999999999999999999"')
    );
    expect(springInteger(['1.0'], 'page')).toEqual(one('For input string: "1.0"'));
    expect(springInteger(['1e2'], 'page')).toEqual(one('For input string: "1e2"'));
    expect(springInteger(['1,2'], 'page')).toEqual(one('For input string: "1,2"'));
    expect(springInteger(['-'], 'page')).toEqual(one('For input string: "-"'));
    expect(springInteger(['+0x1'], 'page')).toEqual(one('For input string: "+0x1"'));
    // A no-break space is not whitespace to Java, so it is kept and refused.
    expect(springInteger(['\u00a01'], 'page')).toEqual(one('For input string: "\u00a01"'));
    expect(springInteger(['\u00a0'], 'page')).toEqual(one('For input string: "\u00a0"'));
    expect(springInteger(['\u0001'], 'page')).toEqual(one('For input string: "\u0001"'));
    // Integer.decode's own messages.
    expect(springInteger(['0x'], 'page')).toEqual(one('For input string: ""'));
    expect(springInteger(['#'], 'page')).toEqual(one('For input string: ""'));
    expect(springInteger(['0x80000000'], 'page')).toEqual(one('For input string: "80000000"'));
    expect(springInteger(['-0xZZ'], 'page')).toEqual(one('For input string: "-ZZ"'));
    expect(springInteger(['0x-1'], 'page')).toEqual(one('Sign character in wrong position'));
  });

  it('reads the first of several values, and names them all, joined, when it cannot', () => {
    expect(springInteger(['1', 'x'], 'page')).toEqual({ value: 1 });
    expect(springInteger(['1', '2'], 'page')).toEqual({ value: 1 });
    expect(springInteger(['', '1'], 'page')).toEqual({
      error:
        "Required request parameter 'page' for method parameter type Integer is present but converted to null",
    });
    expect(springInteger(['x', '1'], 'page')).toEqual(several('For input string: "x,1"'));
    // The whitespace-only first value fails the converter, and the joined
    // retry then loses its whitespace as every parse does.
    expect(springInteger([' ', '1'], 'page')).toEqual(several('For input string: ",1"'));
  });
});

describe('springIntegerWithDefault, an Integer parameter with a default', () => {
  it('takes the default only for none or one empty value', () => {
    expect(springIntegerWithDefault([], -1)).toEqual({ value: -1 });
    expect(springIntegerWithDefault([''], -1)).toEqual({ value: -1 });
  });

  it('reads blank as null, which the service then fails on', () => {
    expect(springIntegerWithDefault([' '], -1)).toEqual({ value: null });
    expect(springIntegerWithDefault(['', ''], -1)).toEqual({ value: null });
  });

  it('reads the first value, hex included, else names the text in a 400', () => {
    expect(springIntegerWithDefault(['1', '2'], -1)).toEqual({ value: 1 });
    expect(springIntegerWithDefault(['0x1'], -1)).toEqual({ value: 1 });
    expect(springIntegerWithDefault(['abc'], -1)).toEqual({
      error:
        "Failed to convert value of type 'java.lang.String' to required type 'java.lang.Integer'; " +
        'nested exception is java.lang.NumberFormatException: For input string: "abc"',
    });
  });
});
