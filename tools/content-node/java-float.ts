/**
 * A float's text as JDK 11's `Float.toString` writes it, and the double that
 * text reads back as: miscore turns each MI-score into a float, writes it with
 * `Float.toString` and reads it back with `Double.parseDouble` (spec 033,
 * research-psicquic.md §6), so the score Java filters and rounds is that
 * double, not the float itself.
 *
 * JDK 11 writes a float through the same steps as a double (java-double.ts):
 * its 23-bit fraction is moved up to bit 52 and developed with a precision of
 * 24 bits, so the text is not always the fewest digits that read back as the
 * same float. JDK 19 and later write the shortest, so a check of this against
 * any JDK but 11 (or 17) is no check at all. Written for this repository from
 * the behaviour of OpenJDK 11's `jdk.internal.math.FloatingDecimal`; no
 * OpenJDK source text is copied.
 */
import { floatingDecimalDigits, layOut } from '../java-compat/java-double.ts';

/** Bits of a float's significand below its leading one. */
const FRACTION_BITS = 23;
const EXPONENT_BIAS = 127;
/** Where java-double.ts's steps expect the leading one: a double's bit 52. */
const TO_DOUBLE_LAYOUT = 52n - BigInt(FRACTION_BITS);

/**
 * The text JDK 11's `Float.toString(f)` writes for the float nearest `value`
 * (`Math.fround`), so a caller may pass a double that holds a float.
 */
export function jdk11FloatText(value: number): string {
  const float = Math.fround(value);
  if (Number.isNaN(float)) return 'NaN';
  if (float === Infinity) return 'Infinity';
  if (float === -Infinity) return '-Infinity';
  if (float === 0) return Object.is(float, -0) ? '-0.0' : '0.0';
  const view = new DataView(new ArrayBuffer(4));
  view.setFloat32(0, Math.abs(float));
  const bits = view.getUint32(0);
  const field = bits >>> FRACTION_BITS;
  const fraction = bits & ((1 << FRACTION_BITS) - 1);
  let significand: number;
  let binaryExponent: number;
  let precision: number;
  if (field === 0) {
    // Subnormal: as many bits of precision as the fraction has, its leading
    // one moved up to bit 23.
    precision = 32 - Math.clz32(fraction);
    const shift = FRACTION_BITS + 1 - precision;
    significand = fraction << shift;
    binaryExponent = 1 - shift - EXPONENT_BIAS;
  } else {
    significand = fraction | (1 << FRACTION_BITS);
    binaryExponent = field - EXPONENT_BIAS;
    precision = FRACTION_BITS + 1;
  }
  const digits = floatingDecimalDigits(
    BigInt(significand) << TO_DOUBLE_LAYOUT,
    binaryExponent,
    precision
  );
  return (float < 0 ? '-' : '') + layOut(digits);
}

/**
 * miscore's round trip: the float nearest `value`, written by JDK 11's
 * `Float.toString` and read back by `Double.parseDouble`. Both read a decimal
 * text to the nearest double, so JavaScript's `Number` is Java's parse.
 */
export function throughFloatText(value: number): number {
  return Number(jdk11FloatText(value));
}
