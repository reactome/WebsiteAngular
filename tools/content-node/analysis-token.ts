/**
 * An analysis token, as analysis-core reads one (Tokenizer): its name, and
 * whether a result of that name should still be held. Shared by the families
 * that read a token -- the events hierarchy's overlay, the figures drawn with
 * one.
 */
import { javaBase64Decode, javaUrlDecode } from './java-text.ts';

/**
 * analysis-core's Tokenizer.getName: the token URL-decoded until it no longer
 * changes, then Base64-decoded -- each step's failure Java's own message,
 * which the content service answers as a 500. The decoded token is what the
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

/**
 * Tokenizer.shouldBeAlive, for a token the AnalysisService cannot be asked
 * about (its decoded form holds a '/'): whether its name starts with a date,
 * yyyyMMddHHmmss before an underscore, at most seven days ago. Read as fourteen
 * digits, which every token analysis-core makes is; SimpleDateFormat's lenient
 * reading of anything else is not followed.
 */
export function shouldBeAlive(name: string) {
  if (!name.includes('_')) return false;
  const date = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(name.split('_')[0] ?? '');
  if (!date) return false;
  const [, y, mo, d, h, mi, se] = date.map(Number) as number[];
  const when = new Date(y as number, (mo as number) - 1, d, h, mi, se);
  return Math.floor((Date.now() - when.getTime()) / 86_400_000) <= 7;
}
