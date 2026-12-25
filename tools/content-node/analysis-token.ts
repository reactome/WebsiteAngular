/**
 * An analysis token, as analysis-core reads one (Tokenizer): its name, and
 * whether a result of that name should still be held. Shared by the families
 * that read a token -- the events hierarchy's overlay, the figures drawn with
 * one.
 *
 * A token that cannot be read is answered with what is wrong with it, where
 * Java answered 500 for each (decided 17 Dec 2026; the declared differences,
 * "An analysis token that cannot be read"): one Java cannot decode is a 400,
 * one the AnalysisService does not know a 404, one it no longer holds a 410.
 * The AnalysisService's own failure is a third party's: 504 when it timed
 * out, 502 for any other.
 */
import { javaBase64Decode } from '../java-compat/java-strings.ts';
import { javaUrlDecode } from '../java-compat/java-decoding.ts';
import { settings } from './settings.ts';
import { isTimeoutError } from './timeout-error.ts';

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

/**
 * Tokenizer.shouldBeAlive, for a token the AnalysisService cannot be asked
 * about (its decoded form holds a '/'): whether its name starts with a date,
 * yyyyMMddHHmmss before an underscore, at most seven days ago. Read as fourteen
 * digits, which every token analysis-core makes is; SimpleDateFormat's lenient
 * reading of anything else is not followed.
 */
function shouldBeAlive(name: string) {
  if (!name.includes('_')) return false;
  const date = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(name.split('_')[0] ?? '');
  if (!date) return false;
  const [, y, mo, d, h, mi, se] = date.map(Number) as number[];
  const when = new Date(y as number, (mo as number) - 1, d, h, mi, se);
  return Math.floor((Date.now() - when.getTime()) / 86_400_000) <= 7;
}

/** A token's name, as tokenName gives it. */
export type TokenName = ReturnType<typeof tokenName>;

/** The statuses a token that cannot be read is answered with. */
export type TokenRefusal = 400 | 404 | 410;

/** Spring's HttpStatus names for them, as Java writes them elsewhere. */
export const TOKEN_REFUSED = {
  400: 'BAD_REQUEST',
  404: 'NOT_FOUND',
  410: 'GONE',
} as const;

/**
 * analysis-core's own answer for a token that has no token path -- an empty
 * one, or one whose canonical spelling holds a '/', which analysis-core never
 * makes: "Gone" (410) when it should still be alive, else "Not Found" (404).
 * Null for a token the AnalysisService can be asked about.
 */
export function noTokenPath(token: TokenName): 404 | 410 | null {
  if (token.canonical !== '' && !token.canonical.includes('/')) return null;
  return shouldBeAlive(token.name) ? 410 : 404;
}

/** The AnalysisService failing, as node answers it: 504 when it timed out, 502 for any other. */
export class AnalysisServiceFailure extends Error {
  readonly status: 502 | 504;
  constructor(message: string, status: 502 | 504) {
    super(message);
    this.status = status;
  }
}

/** A fetch of the AnalysisService that threw: timed out (504), or not answered (502). */
export function analysisServiceUnreachable(caught: unknown) {
  return isTimeoutError(caught)
    ? new AnalysisServiceFailure('The AnalysisService did not answer in time', 504)
    : new AnalysisServiceFailure('The AnalysisService cannot be reached', 502);
}

/**
 * Whether a token the figures' renderer could not colour with is one that
 * cannot be read (research D24: the render page names why, not which): Java
 * cannot decode it (400), or the AnalysisService does not know it (404) or no
 * longer holds it (410), as its own envelope says. Null for a token it holds.
 * An AnalysisService that cannot say -- not within `timeoutMs`, not reached,
 * or failing itself -- is that failure, a third party's (504 or 502).
 */
export async function tokenRefusal(
  token: string,
  timeoutMs = 10_000
): Promise<TokenRefusal | AnalysisServiceFailure | null> {
  let name: TokenName;
  try {
    name = tokenName(token);
  } catch {
    return 400;
  }
  const unaskable = noTokenPath(name);
  if (unaskable) return unaskable;
  let answer: Response;
  try {
    // The smallest body it answers about a stored result, the resources it
    // found -- though it loads the whole result to write it. Asked only after
    // a figure has failed.
    answer = await fetch(
      `${settings.analysisService()}/AnalysisService/token/${encodeURIComponent(name.canonical)}/resources`,
      { signal: AbortSignal.timeout(timeoutMs) }
    );
  } catch (caught) {
    return analysisServiceUnreachable(caught);
  }
  if (answer.status >= 500) {
    await answer.body?.cancel();
    return new AnalysisServiceFailure(`The AnalysisService answered ${answer.status}`, 502);
  }
  const body: unknown = await answer.json().catch(() => ({}));
  const code = typeof body === 'object' && body !== null && 'code' in body ? body.code : undefined;
  if ((answer.status === 404 || answer.status === 410) && (code === 404 || code === 410))
    return code;
  return null;
}
