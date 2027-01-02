/**
 * A held result read back from the results folder (spec 040 T033b, T034):
 * the bytes a token names (results.ts), decoded (stored-result.ts). What
 * the identifiers operations, the species comparison and the token reads do
 * with a file the service can no longer use, so that it is never a 500 that
 * sticks (#1569's and #1570's reviews): one the folder will not let it read,
 * or not a stored form of this format (each bump of the format, T038's to 4
 * the last, leaves every held result so), is discarded, and the store stops
 * holding it. And `held`, how the operations that analyse (3-8, 20) find
 * their result again, or keep a new one (T038 moved it here).
 */
import type { Analyses } from './endpoint.ts';
import { NotStored, decodeStored, encodeStored, type StoredResult } from './stored-result.ts';
import { TokenRefused, type ResultStore } from './results.ts';

/**
 * The read failures that say the held file itself is unusable -- the folder
 * will not let it be read, or it is no file -- not that the service is
 * short of something for a moment (EMFILE, ENOMEM, EAGAIN, EINTR), which
 * would lose a good result if it were discarded.
 */
const UNUSABLE = new Set(['EACCES', 'EPERM', 'EIO', 'EISDIR']);
const unusable = (failure: unknown) =>
  failure instanceof Error && 'code' in failure && UNUSABLE.has(String(failure.code));

/**
 * The result a token names; undefined, once discarded, where the file is
 * unusable (UNUSABLE) or not a stored form of this format. A token the store
 * does not hold is its `TokenRefused` (400, 404 or 410); any other failure is
 * the service's own, and the result stays held.
 */
export async function readStored(
  results: ResultStore,
  token: string
): Promise<StoredResult | undefined> {
  try {
    return decodeStored(await results.read(token));
  } catch (failure) {
    if (!(failure instanceof NotStored) && !unusable(failure)) throw failure;
  }
  await results.discard(token);
  return undefined;
}

/**
 * The result a token names, for a token's read (21-36): one discarded as
 * unusable is read again, so that the store refuses it as a token not held
 * (its `TokenRefused`, as for any token it does not hold).
 */
export async function readForToken(results: ResultStore, token: string): Promise<StoredResult> {
  const stored = await readStored(results, token);
  if (stored) return stored;
  await results.read(token);
  throw new Error('a discarded result was read back');
}

/**
 * A held result read back, or undefined where it is gone, unusable, not a
 * stored form of this format (readStored discards those), or another release's:
 * as Java's analyse, which analyses again when it cannot read the result
 * back. Any other failure is the service's own, its 500, and the result
 * stays held.
 */
async function readHeld(analyses: Analyses, token: string, release: number) {
  let stored: StoredResult | undefined;
  try {
    stored = await readStored(analyses.results, token);
  } catch (failure) {
    // Removed meanwhile, or by hand: not held, so nothing to discard.
    if (failure instanceof TokenRefused) return undefined;
    throw failure;
  }
  if (stored === undefined || stored.release === release) return stored;
  // The store stops holding it, so the input is analysed again under a new token.
  await analyses.results.discard(token);
  return undefined;
}

/**
 * The result held for `key`, read through the store, or a new analysis kept
 * under a new token. A result the store no longer has (removed by hand, or
 * by the bound since it was found) is analysed again, and so is one it cannot
 * read (a file the folder will not let it read, or another format) or of
 * another release than the data file's, which the store stops holding.
 * Any other failure to read it is the service's 500, and it stays held.
 */
export async function held(
  analyses: Analyses,
  release: number,
  key: string,
  analyse: () => Promise<StoredResult>
): Promise<{ token: string; stored: StoredResult }> {
  const found = await analyses.results.find(key);
  const stored = found === undefined ? undefined : await readHeld(analyses, found, release);
  if (found !== undefined && stored) return { token: found, stored };
  const fresh = await analyse();
  const bytes = encodeStored(fresh);
  // Another request for the same input may have kept its result meanwhile: `put` then
  // gives its token, and the answer is what it kept, as a later read of the token is
  // (Java answers its own analysis here; declared). Gone or unreadable, it is put again.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { token, wrote } = await analyses.results.put(key, bytes);
    if (wrote) return { token, stored: fresh };
    const kept = await readHeld(analyses, token, release);
    if (kept) return { token, stored: kept };
  }
  throw new Error('the results folder gave a token for this input it could not read three times');
}
