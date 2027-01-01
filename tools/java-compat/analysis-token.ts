/**
 * An analysis token, as analysis-core writes and reads one (Tokenizer,
 * 74e3ffe), for every service that reads a token (spec 040 T033c):
 * content-node's events hierarchy and figures, and the analysis service's
 * stored results.
 *
 * - **Writing one** (Tokenizer.getToken): the name `yyyyMMddHHmmss_N`, the
 *   second it was made in local time (SimpleDateFormat) and a counter, then
 *   Base64, then URL-encoded.
 * - **Reading one** (Tokenizer.getName): URL-decoded until it no longer
 *   changes, then Base64-decoded.
 * - **The 7-day rule** (Tokenizer.shouldBeAlive): a name dated at most 7 days
 *   before now, as Joda's Days.daysBetween counts them -- whole days of local
 *   wall-clock time, truncated, so across a change of the clocks a day is the
 *   day the clock shows, not 24 hours.
 *
 * Local time is the process's zone (TZ, else the system's), as Java's is the
 * JVM's default zone: a service reading tokens runs in the zone the Java
 * AnalysisService that minted them ran in, or a name is read an hour or more
 * off, and near the 7-day edge a token answers 410 where Java answered 404 or
 * the other way round. The Node images run in UTC: content-node's sets no
 * TZ, UTC by default, and analysis-node's, where the repository has one, sets
 * TZ=UTC, as the Java AnalysisService's image, where the repository has one,
 * does.
 *
 * A Node module (the boundaries spec's NODE): the spellings use Buffer.
 */
import { javaUrlDecode } from './java-decoding.ts';
import { javaBase64Decode } from './java-strings.ts';

const two = (n: number) => String(n).padStart(2, '0');

/** A token's name, as Tokenizer.getToken writes it: `yyyyMMddHHmmss_N`, the date in local time. */
export function tokenNameAt(when: Date, counter: number): string {
  const date =
    `${String(when.getFullYear())}${two(when.getMonth() + 1)}${two(when.getDate())}` +
    `${two(when.getHours())}${two(when.getMinutes())}${two(when.getSeconds())}`;
  return `${date}_${String(counter)}`;
}

/**
 * The token for a name: Base64, then URLEncoder.encode(…, "UTF-8"). A name's
 * Base64 holds only letters, digits and `=`, which the encoder writes `%3D`.
 */
export const tokenFor = (name: string) =>
  Buffer.from(name, 'utf8').toString('base64').replaceAll('=', '%3D');

/**
 * analysis-core's Tokenizer.getName: the token URL-decoded until it no longer
 * changes, then Base64-decoded -- each step's failure Java's own message,
 * which the content service answers as a 400. The decoded token is what the
 * AnalysisService is asked with; the name is the result file's.
 */
export function tokenName(token: string) {
  let aux = javaUrlDecode(token);
  while (aux !== token) {
    token = aux;
    aux = javaUrlDecode(token);
  }
  const bytes = javaBase64Decode(aux);
  // The AnalysisService is asked with the bytes' canonical spelling: Java's
  // decoder ignores unused trailing bits, so `M/` opens what `Mw` opens.
  return {
    canonical: Buffer.from(bytes).toString('base64'),
    name: new TextDecoder().decode(bytes),
  };
}

/** A token's name, as tokenName gives it. */
export type TokenName = ReturnType<typeof tokenName>;

/**
 * Tokenizer.shouldBeAlive: whether a name starts with a date, yyyyMMddHHmmss
 * before an underscore, at most 7 whole days before `now` -- Joda's
 * Days.daysBetween, counted in local time and truncated. The date is read as
 * exactly fourteen digits, a month or day past its end carried on as
 * SimpleDateFormat's lenient reading carries it; SimpleDateFormat.parse also
 * takes thirteen digits, fifteen, or digits followed by anything, which no
 * token analysis-core mints has, and which are read here as no date (404
 * where Java's 410; declared with T033b).
 */
export function shouldBeAlive(name: string, now: Date): boolean {
  if (!name.includes('_')) return false;
  const date = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(name.split('_')[0] ?? '');
  if (!date) return false;
  const n = (i: number) => Number(date[i]);
  const then = new Date(n(1), n(2) - 1, n(3), n(4), n(5), n(6));
  // The wall-clock time, the zone's offset added, as Joda's zoned difference counts it.
  const local = (at: Date) => at.getTime() - at.getTimezoneOffset() * 60_000;
  return Math.trunc((local(now) - local(then)) / 86_400_000) <= 7;
}
