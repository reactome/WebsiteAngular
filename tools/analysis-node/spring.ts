/**
 * What Spring makes of a request's Accept and its flags (spec 040 T029), as far as the
 * analysis service's answers need it: whether a mapping's one produced type
 * is acceptable, which Spring decides before the controller runs (a 406
 * comes before anything the handler would find), and whether Spring Boot's
 * error controller can write its JSON.
 *
 * Simpler than content-node's measured negotiation (its spring.ts): qualities
 * are not read, as Spring ignores them in deciding compatibility, and an
 * Accept part that is no media type makes the request not acceptable, as
 * Spring's parse fails. What content-node measured beyond that (a quality
 * Spring cannot parse as a 500, the Whitelabel page for a browser's Accept)
 * is T043's to measure on the AnalysisService. The Content-Type and the
 * flags are read through java-compat, as content-node reads them
 * (spring-text.ts, spring-binding.ts; spec 040 T032a).
 */
import { springBoolean } from '../java-compat/spring-binding.ts';

/** A media range's type and subtype, in lower case. */
type Range = readonly [type: string, subtype: string];

/** The Accept header's media ranges; none given is every type; undefined, a part Spring cannot read. */
function ranges(header: string | undefined): Range[] | undefined {
  const parts = (header ?? '')
    .split(',')
    .map((part) => (part.split(';')[0] ?? '').trim().toLowerCase())
    .filter((part) => part !== '');
  if (parts.length === 0) return [['*', '*']];
  const read: Range[] = [];
  for (const part of parts) {
    // MimeTypeUtils reads a lone `*` as every type.
    if (part === '*') read.push(['*', '*']);
    else {
      const match = /^([^\s/]+)\/([^\s/]+)$/.exec(part);
      if (!match?.[1] || !match[2]) return undefined;
      read.push([match[1], match[2]]);
    }
  }
  return read;
}

const compatible = ([type, subtype]: Range, [wantType, wantSubtype]: Range) =>
  (type === '*' || wantType === '*' || type === wantType) &&
  (subtype === '*' || wantSubtype === '*' || subtype === wantSubtype);

/** Whether a request with this Accept may be answered with `produced`; otherwise Spring's 406. */
export function acceptable(header: string | undefined, produced: Range): boolean {
  const want: Range = [produced[0].toLowerCase(), produced[1].toLowerCase()];
  return ranges(header)?.some((range) => compatible(range, want)) ?? false;
}

/**
 * A `Boolean` request parameter with `defaultValue = "false"`, as Spring
 * binds it: absent, or one empty value, is the default
 * (AbstractNamedValueMethodArgumentResolver); otherwise Spring's converter,
 * then its editor (java-compat's springBoolean). `null` where the value
 * trims to nothing (StringToBooleanConverter's null), `undefined` where
 * both refuse it (Spring's 400, a MethodArgumentTypeMismatchException).
 */
export function booleanWithDefault(values: string[]): boolean | null | undefined {
  if (values.length === 0 || (values.length === 1 && values[0] === '')) return false;
  const bound = springBoolean(values);
  return bound.error === undefined ? (bound.value ?? null) : undefined;
}
