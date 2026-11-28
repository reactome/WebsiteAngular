// @vitest-environment node
//
// Floats as JDK 11's Float.toString writes them, which miscore's score goes
// through before Java filters and rounds it (spec 033, research-psicquic.md
// §6). JDK 11 is not always the shortest form, and JDK 19 and later are; the
// fixture is JDK 11's own text, run on the JDK itself.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { jdk11FloatText, throughFloatText } from './java-float.ts';

/** The float with these IEEE 754 bits, given in hex. */
function fromBits(hex: string): number {
  const view = new DataView(new ArrayBuffer(4));
  view.setUint32(0, parseInt(hex, 16));
  return view.getFloat32(0);
}

interface Row {
  readonly hex: string;
  readonly text: string;
  readonly nonShortest: boolean;
}

const ROWS: Row[] = readFileSync(new URL('fixtures/java-float.txt', import.meta.url), 'utf8')
  .split('\n')
  .filter((line) => line !== '' && !line.startsWith('#'))
  .map((line) => {
    const [hex = '', text = '', flag = ''] = line.split(' ');
    if (!/^[0-9a-f]{8}$/.test(hex) || !/^[01]$/.test(flag) || text === '') {
      throw new Error(`java-float fixture: cannot read ${JSON.stringify(line)}`);
    }
    return { hex, text, nonShortest: flag === '1' };
  });

describe('jdk11FloatText, as JDK 11 writes a float', () => {
  it.each([
    ['00800000', '1.17549435E-38'],
    ['00000001', '1.4E-45'],
  ])('writes the float %s as JDK 11 does, not in the shortest form', (hex, text) => {
    expect(jdk11FloatText(fromBits(hex))).toBe(text);
    expect(jdk11FloatText(-fromBits(hex))).toBe(`-${text}`);
  });

  it.each([
    [0.1, '0.1'],
    [0.45, '0.45'],
    [0.333, '0.333'],
    [1, '1.0'],
    [1e7, '1.0E7'],
    [0.001, '0.001'],
    [3.4028235e38, '3.4028235E38'],
  ])('writes the float nearest %d as JDK 11 does', (value, text) =>
    expect(jdk11FloatText(value)).toBe(text)
  );

  it('writes every float of the fixture as JDK 11 does', () => {
    const wrong = ROWS.flatMap(({ hex, text }) => {
      const written = jdk11FloatText(fromBits(hex));
      return written === text ? [] : [`${hex}: ${written}, JDK 11 ${text}`];
    });
    expect(wrong.slice(0, 20)).toEqual([]);
    expect(wrong).toHaveLength(0);
  });

  it('holds the cases it is for: thousands, over a thousand not the shortest, the scores', () => {
    expect(ROWS.length).toBeGreaterThan(3000);
    expect(ROWS.filter((row) => row.nonShortest).length).toBeGreaterThan(1000);
    expect(ROWS.filter((row) => /^0\.\d{1,3}$/.test(row.text)).length).toBeGreaterThan(900);
  });
});

describe('throughFloatText, miscore round trip', () => {
  it('reads back the double of the float text, not the float itself', () => {
    // 0.1f is 0.100000001490116…; its text "0.1" reads back as the double 0.1.
    expect(Math.fround(0.1)).not.toBe(0.1);
    expect(throughFloatText(0.1)).toBe(0.1);
    // A score that is no short decimal keeps the float's digits as JDK 11 writes them.
    expect(throughFloatText(fromBits('00800000'))).toBe(1.17549435e-38);
  });
});
