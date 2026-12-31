/**
 * A Boolean request parameter as Spring binds it (spec 040 T032a, research
 * R6): StringToBooleanConverter, then CustomBooleanEditor, and the 400
 * when both refuse it; and an Integer, with or without a default (T033d).
 * Moved unchanged from tools/content-node/spring.ts.
 * The editor compares as String.equalsIgnoreCase does (java-case.ts, which
 * reads its snapshot with node:fs), so it is not one of the browser-safe
 * modules (boundaries.spec.ts).
 */
import { caseInsensitive } from './java-case.ts';
import { javaTrim } from './java-strings.ts';
import { JavaNumberFormat, javaParseInteger, javaTrimAll, present } from './java-numbers.ts';

/**
 * Spring's second try when its converter refuses a Boolean: CustomBooleanEditor
 * on every value joined by ',', trimmed, compared with equalsIgnoreCase --
 * for which the long s, ſ, is s, so "yeſ" is true. Undefined when that fails
 * too, and the converter's 400 stands. Measured against Java.
 */
export function booleanEditor(values: string[]): boolean | undefined {
  const text = javaTrim(values.join(','));
  const is = (words: string[]) => words.some((word) => caseInsensitive(text, word) === 0);
  if (is(['true', 'on', 'yes', '1'])) return true;
  if (is(['false', 'off', 'no', '0'])) return false;
  return undefined;
}

/**
 * A request parameter as Spring binds it: the value, or the message of the
 * 400 Spring answers when it cannot convert it.
 */
export type Bound<T, Failed = unknown> =
  { value: T; error?: undefined } | ({ error: string; value?: undefined } & Failed);

/**
 * A `Boolean` request parameter as Spring converts it (StringToBooleanConverter):
 * the first value decides, trimmed as String.trim trims; empty is absent; true,
 * on, yes and 1 or false, off, no and 0 in any case; anything else gets
 * Spring's second try (booleanEditor), and failing that Java's 400.
 *
 * The 400 names what Spring was given: one value is a String, named as sent;
 * several are a String[], and the message lists all of them joined by ','
 * (untrimmed) even though only the first was read. A refused later value
 * changes nothing -- `true&foo` is true. All measured against Java.
 */
export function springBoolean(values: string[]): Bound<boolean | undefined> {
  const [raw] = values;
  if (raw === undefined) return { value: undefined };
  const value = javaTrim(raw).toLowerCase();
  if (value === '') return { value: undefined };
  if (['true', 'on', 'yes', '1'].includes(value)) return { value: true };
  if (['false', 'off', 'no', '0'].includes(value)) return { value: false };
  const edited = booleanEditor(values);
  if (edited !== undefined) return { value: edited };
  const type = values.length > 1 ? 'java.lang.String[]' : 'java.lang.String';
  return {
    error:
      `Failed to convert value of type '${type}' to required type 'java.lang.Boolean'; ` +
      `nested exception is java.lang.IllegalArgumentException: Invalid boolean value [${values.join(',')}]`,
  };
}

/**
 * An `Integer` request parameter as Spring binds it, given its values as the
 * servlet reads them (queryValues). Measured against Java case by case:
 *
 * - none is Spring's "not present" 400; an empty first value converts to null,
 *   which is its "present but converted to null" 400.
 * - the ConversionService reads the first value with NumberUtils.parseNumber:
 *   every Java whitespace character removed (anywhere, not just the ends),
 *   then `0x`, `0X` or `#` after an optional '-' is Integer.decode's hex, and
 *   anything else Integer.valueOf -- a '+' sign, leading zeros and digits of
 *   any script accepted.
 * - when that fails Spring tries again with the CustomNumberEditor, on the
 *   value -- or all of them joined by ',' -- which reads blank as null and
 *   otherwise parses the same way. The NumberFormatException of that second
 *   attempt is the 400's message, naming String or String[].
 */
export function springInteger(values: string[], name: string): Bound<number> {
  const required = `Required request parameter '${name}' for method parameter type Integer`;
  if (values.length === 0) return { error: `${required} is not present` };
  const empty = { error: `${required} is present but converted to null` };
  const attempt = (text: string): { value: number } | { failure: string } => {
    try {
      return { value: javaParseInteger(text) };
    } catch (failure) {
      if (failure instanceof JavaNumberFormat) return { failure: failure.message };
      throw failure;
    }
  };

  const first = present(values[0]);
  if (first === '') return empty;
  const converted = attempt(first);
  if ('value' in converted) return converted;

  const text = values.join(',');
  if (javaTrimAll(text) === '') return empty;
  const retried = attempt(text);
  if ('value' in retried) return retried;
  const type = values.length > 1 ? 'java.lang.String[]' : 'java.lang.String';
  return {
    error:
      `Failed to convert value of type '${type}' to required type 'java.lang.Integer'; ` +
      `nested exception is java.lang.NumberFormatException: ${retried.failure}`,
  };
}

/**
 * A primitive `int` request parameter with a default, as Spring reads it:
 * absent or empty takes the default; otherwise the first value parsed as
 * NumberUtils.parseNumber does (see springInteger), then all of them joined;
 * failing both, the 400 names `int` and the second attempt's message.
 */
export function springIntWithDefault(values: string[], fallback: number): Bound<number> {
  // Only one empty value is Spring's "absent": repeated, the array is converted.
  if (values.length === 0 || (values.length === 1 && values[0] === '')) return { value: fallback };
  const attempt = (text: string): { value: number } | { failure: string } => {
    try {
      return { value: javaParseInteger(text) };
    } catch (failure) {
      if (failure instanceof JavaNumberFormat) return { failure: failure.message };
      throw failure;
    }
  };
  const converted = attempt(present(values[0]));
  if ('value' in converted) return converted;
  const retried = attempt(values.join(','));
  if ('value' in retried) return retried;
  const type = values.length > 1 ? 'java.lang.String[]' : 'java.lang.String';
  return {
    error:
      `Failed to convert value of type '${type}' to required type 'int'; ` +
      `nested exception is java.lang.NumberFormatException: ${retried.failure}`,
  };
}

/**
 * An `Integer` request parameter with a default, as Spring binds it: none, or
 * one empty value, is the default; otherwise the first value converts -- an
 * empty one to null -- and failing that, all of them joined, which with no
 * text is null too. A null is the caller's to answer.
 */
export function springIntegerWithDefault(
  values: string[],
  fallback: number | null
): Bound<number | null> {
  if (values.length === 0 || (values.length === 1 && values[0] === '')) return { value: fallback };
  if (values[0] === '') return { value: null };
  const attempt = (text: string): { value: number } | { failure: string } => {
    try {
      return { value: javaParseInteger(text) };
    } catch (failure) {
      if (failure instanceof JavaNumberFormat) return { failure: failure.message };
      throw failure;
    }
  };
  const converted = attempt(present(values[0]));
  if ('value' in converted) return converted;
  const text = values.join(',');
  if (javaTrimAll(text) === '') return { value: null };
  const retried = attempt(text);
  if ('value' in retried) return retried;
  const type = values.length > 1 ? 'java.lang.String[]' : 'java.lang.String';
  return {
    error:
      `Failed to convert value of type '${type}' to required type 'java.lang.Integer'; ` +
      `nested exception is java.lang.NumberFormatException: ${retried.failure}`,
  };
}
