/**
 * The PSICQUIC answers' cache (spec 033 T013, research R3): an answer made
 * from third-party servers is kept for a day and given to every later
 * request for the same thing, so a pathway asked about once is answered at
 * once for everyone that day.
 *
 * - **The key** is what decides Java's bytes: the operation, the resource's
 *   name exactly as the path gave it (Java writes it back), and the
 *   accessions in the order Java iterates them. Two requests Java would
 *   answer differently never share an answer.
 * - **On disk**, in `PSICQUIC_CACHE`, one gzip file per answer, named by the
 *   key's SHA-256; its age is its modification time, so the index is rebuilt
 *   from the folder at start. No folder, nothing is kept.
 * - **Only a complete answer is kept**: a failure, or an answer from which an
 *   accession was left out because its fetch failed, is written to the
 *   reader and not kept, so the next request asks again.
 * - **In flight, one request makes it**: requests for a key that is being
 *   made wait for it and share its answer, or its failure, folder or not.
 * - **Bounded**: past `PSICQUIC_CACHE_BYTES` the least recently used go
 *   first; an answer over a tenth of the cap is served but not kept.
 * - **Never the cause of a failure**: a folder that cannot be read or
 *   written is a miss, and the answer is made as if there were no cache.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip as gunzipCallback, gzip as gzipCallback } from 'node:zlib';
import { settings } from './settings.ts';

/** On zlib's threads, not the service's: a custom read's answer may be tens of megabytes. */
const gzip = promisify(gzipCallback);
const gunzip = promisify(gunzipCallback);

/** What a maker returns: the answer's bytes, and whether every accession was answered. */
export interface Made {
  readonly body: string;
  readonly complete: boolean;
}

/**
 * The key for an operation, a resource as the path gave it, and accessions
 * in Java's order. One accession's details by GET are an operation of their
 * own: a failed fetch fails the GET, where a POST leaves it out, so the two
 * never share an answer being made. A custom PSICQUIC service's (T022) is
 * keyed by its address, whichever token names it.
 */
export function cacheKey(
  operation: 'details' | 'details of one' | 'summary' | 'custom',
  resource: string,
  accessions: string[]
): string {
  return [operation, resource, ...accessions].join('\n');
}

interface Entry {
  size: number;
  made: number;
  used: number;
}

/**
 * The index of what is on disk, by file name, for one folder: built from
 * the folder once, by the first request; those arriving while it is built
 * wait for the same scan.
 */
let index: { folder: string; entries: Promise<Map<string, Entry>> } | null = null;
const inFlight = new Map<string, Promise<string>>();

const fileOf = (key: string) => `${createHash('sha256').update(key).digest('hex')}.gz`;
/** A writer's file, renamed into place when whole; one left behind is an hour old at most. */
const ASIDE = /\.tmp$/;
const ASIDE_LIFE_MS = 60 * 60 * 1000;

async function scan(folder: string): Promise<Map<string, Entry>> {
  const found = new Map<string, Entry>();
  await mkdir(folder, { recursive: true });
  for (const name of await readdir(folder)) {
    const file = path.join(folder, name);
    // Gone since the listing (another replica, a clean-up): not there.
    const stats = await stat(file).catch(() => null);
    if (!stats) continue;
    if (ASIDE.test(name)) {
      // A writer that stopped half way.
      if (Date.now() - stats.mtimeMs > ASIDE_LIFE_MS) await rm(file, { force: true });
      continue;
    }
    if (!/^[0-9a-f]{64}\.gz$/.test(name)) continue;
    found.set(name, { size: stats.size, made: stats.mtimeMs, used: stats.mtimeMs });
  }
  return found;
}

function loadIndex(folder: string): Promise<Map<string, Entry>> {
  if (index?.folder === folder) return index.entries;
  const entries = scan(folder);
  index = { folder, entries };
  // A scan that failed is tried again by the next request.
  entries.catch(() => {
    if (index?.entries === entries) index = null;
  });
  return entries;
}

/** Removes the least recently used answers until the folder is within the cap. */
async function evict(folder: string, entries: Map<string, Entry>, cap: number) {
  let total = [...entries.values()].reduce((sum, e) => sum + e.size, 0);
  const oldest = [...entries.entries()].sort(([, a], [, b]) => a.used - b.used);
  for (const [name, entry] of oldest) {
    if (total <= cap) break;
    entries.delete(name);
    total -= entry.size;
    await rm(path.join(folder, name), { force: true });
  }
}

async function readKept(folder: string, key: string, now: number): Promise<string | null> {
  const entries = await loadIndex(folder);
  const name = fileOf(key);
  const entry = entries.get(name);
  if (!entry) return null;
  const file = path.join(folder, name);
  if (now - entry.made >= settings.psicquicCacheSeconds() * 1000) {
    entries.delete(name);
    await rm(file, { force: true });
    return null;
  }
  try {
    const body = (await gunzip(await readFile(file))).toString('utf8');
    entry.used = now;
    return body;
  } catch {
    // Removed, or cut short (gzip's check fails): gone from the folder too,
    // asked again, and written again.
    entries.delete(name);
    await rm(file, { force: true });
    return null;
  }
}

async function keep(folder: string, key: string, body: string, now: number) {
  const cap = settings.psicquicCacheBytes();
  const bytes = await gzip(body);
  if (bytes.length > cap / 10) return;
  const entries = await loadIndex(folder);
  const name = fileOf(key);
  // Written aside, then renamed, so a reader never sees half an answer; the
  // name is the writer's own, whichever replica or request writes.
  const aside = path.join(folder, `${name}.${randomUUID()}.tmp`);
  try {
    await writeFile(aside, bytes);
    await rename(aside, path.join(folder, name));
  } catch (failure) {
    await rm(aside, { force: true });
    throw failure;
  }
  entries.set(name, { size: bytes.length, made: now, used: now });
  await evict(folder, entries, cap);
}

/**
 * The answer for a key: kept, being made, or made now by `make`. A failure
 * of `make` reaches every waiter and is not kept; a failure of the folder
 * is a miss.
 */
export async function cachedAnswer(
  key: string,
  make: () => Promise<Made>,
  now = Date.now()
): Promise<string> {
  const folder = settings.psicquicCache();
  if (folder) {
    const kept = await readKept(folder, key, now).catch(() => null);
    if (kept !== null) return kept;
  }
  const running = inFlight.get(key);
  if (running) return running;
  const making = (async () => {
    const made = await make();
    if (folder && made.complete) await keep(folder, key, made.body, now).catch(() => undefined);
    return made.body;
  })();
  inFlight.set(key, making);
  try {
    return await making;
  } finally {
    inFlight.delete(key);
  }
}

/** Forgets the index, so the next request rebuilds it from the folder (a restart, in the specs). */
export function forgetIndex() {
  index = null;
}
