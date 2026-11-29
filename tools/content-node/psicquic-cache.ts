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
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { settings } from './settings.ts';

/** What a maker returns: the answer's bytes, and whether every accession was answered. */
export interface Made {
  readonly body: string;
  readonly complete: boolean;
}

/** The key for an operation, a resource as the path gave it, and accessions in Java's order. */
export function cacheKey(
  operation: 'details' | 'summary',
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

/** The index of what is on disk, by file name; built from the folder on first use. */
let index: Map<string, Entry> | null = null;
let indexedFolder = '';
const inFlight = new Map<string, Promise<string>>();

const fileOf = (key: string) => `${createHash('sha256').update(key).digest('hex')}.gz`;

async function loadIndex(folder: string): Promise<Map<string, Entry>> {
  if (index && indexedFolder === folder) return index;
  const found = new Map<string, Entry>();
  await mkdir(folder, { recursive: true });
  for (const name of await readdir(folder)) {
    if (!/^[0-9a-f]{64}\.gz$/.test(name)) continue;
    const { size, mtimeMs } = await stat(path.join(folder, name));
    found.set(name, { size, made: mtimeMs, used: mtimeMs });
  }
  index = found;
  indexedFolder = folder;
  return found;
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
  if (now - entry.made >= settings.psicquicCacheSeconds() * 1000) {
    entries.delete(name);
    await rm(path.join(folder, name), { force: true });
    return null;
  }
  try {
    const body = gunzipSync(await readFile(path.join(folder, name))).toString('utf8');
    entry.used = now;
    return body;
  } catch {
    // Removed, or cut short: asked again, and written again.
    entries.delete(name);
    return null;
  }
}

async function keep(folder: string, key: string, body: string, now: number) {
  const cap = settings.psicquicCacheBytes();
  const bytes = gzipSync(body);
  if (bytes.length > cap / 10) return;
  const entries = await loadIndex(folder);
  const name = fileOf(key);
  // Written aside, then renamed, so a reader never sees half an answer.
  const aside = path.join(folder, `${name}.${process.pid}.tmp`);
  await writeFile(aside, bytes);
  await rename(aside, path.join(folder, name));
  entries.set(name, { size: bytes.length, made: now, used: now });
  await evict(folder, entries, cap);
}

/**
 * The answer for a key: kept, being made, or made now by `make`. A failure
 * of `make` reaches every waiter and is not kept.
 */
export async function cachedAnswer(
  key: string,
  make: () => Promise<Made>,
  now = Date.now()
): Promise<string> {
  const folder = settings.psicquicCache();
  if (folder) {
    const kept = await readKept(folder, key, now);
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
  indexedFolder = '';
}
