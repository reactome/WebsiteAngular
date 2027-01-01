/**
 * A held result read back from the results folder (spec 040 T033b, T034):
 * the bytes a token names (results.ts), decoded (stored-result.ts). What
 * both the identifiers operations and the token reads do with a file the
 * service can no longer use, so that it is never a 500 that sticks (#1569's
 * and #1570's reviews): one the folder will not let it read, or not a
 * stored form of this format (T036a's bump to format 2 left every held result so), is
 * discarded, and the store stops holding it.
 */
import { NotStored, decodeStored, type StoredResult } from './stored-result.ts';
import type { ResultStore } from './results.ts';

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
