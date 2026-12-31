/**
 * Stored results and their tokens (spec 040 T033, research "Stored
 * results"): what the analyses keep, under a token in analysis-core's
 * format, for the token and download operations to read back.
 *
 * - **The token** is analysis-core's (Tokenizer.getToken, 74e3ffe): the
 *   name `yyyyMMddHHmmss_N` -- the second it was made, in local time, and a
 *   counter -- Base64-encoded and then URL-encoded, so content-node's
 *   `analysis-token.ts`, the render service and pdf-export read it as they
 *   read Java's. Its characters (digits and `_`) never give a Base64 `+` or
 *   `/`, so the URL encoding writes only the padding, as `%3D`. Tokenizer's
 *   counter starts again at 1 with each process, so a restart within the
 *   second, or a clock set back, could mint a name again and hand its holder
 *   another's result; here the counter is reserved on disk a block at a time
 *   (the folder's `counter`, synced before any of the block is minted) and
 *   never goes back, so no name is minted twice in one folder. Any positive
 *   counter is a token every reader takes; none is minted past the largest
 *   safe integer, and a counter file that is not a counter is a refusal to
 *   open, never taken for none.
 * - **Reading one** follows Tokenizer.getName, then TokenUtils.getFromToken:
 *   URL-decoded until it no longer changes, then Base64-decoded; a token
 *   that cannot be decoded is 400 (research R4, T020's rule; today's Java
 *   answers 500). A name the store holds is read; one it does not hold is
 *   410 when its date is within the last 7 days (Tokenizer.shouldBeAlive),
 *   404 otherwise. A name is looked up in the store's own index, never
 *   joined to a path, so a token cannot name a file the store did not write.
 * - **The same input again** (AnalysisHelper.analyse, Tokenizer's
 *   md5ToToken) gets the earlier token back while its result is held. Java's
 *   key is the MD5 of the submitted text, then whether it was projected to
 *   human, then the interactors setting; here the projection's target species
 *   (its database id, or none), not only whether there is one (T051a). The
 *   key is kept with the result, so it holds across a restart, where Java's
 *   map does not.
 * - **Bounded in size, least recently used first.** Once a result is written
 *   and the folder holds more than its bound, the results least recently
 *   written or read are removed until it no longer does; the one just written
 *   is never removed to make room, nor any other whose put has not yet
 *   answered, so writes at once may hold the folder past its bound until the
 *   last of them has answered, when what is past it is removed. The last
 *   result held is never removed, so one larger than the bound is held on
 *   its own. The bound is applied when the store opens, too. Java's checker
 *   (reactome-utils 1.1.5,
 *   LruFolderContentChecker, as analysis-service's WebConfig sets it: 2.5 GB,
 *   500 MB below it, every 10 s) removes, least recently accessed first, only
 *   files not accessed for a week, so a week's busy traffic grows its folder
 *   past any bound; here the bound holds, and a token removed within its
 *   7 days is the 410 its rule provides for.
 *
 * What a result's bytes hold is the caller's; the store keeps them as given.
 * One process holds a folder: two stores over one folder would neither see
 * the other's results nor share its counter's reservations.
 */
import { createHash } from 'node:crypto';
import { lstat, open, readFile, readdir, rename, rm, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { javaUrlDecode } from '../java-compat/java-decoding.ts';
import { javaBase64Decode } from '../java-compat/java-strings.ts';

/** A token that names no result to read: 400 cannot be decoded, 404 unknown, 410 no longer held. */
export class TokenRefused extends Error {
  readonly status: 400 | 404 | 410;
  constructor(status: 400 | 404 | 410) {
    super(`token refused: ${String(status)}`);
    this.status = status;
  }
}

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
 * Tokenizer.getName: the token URL-decoded until it no longer changes, then
 * Base64-decoded, read as text. Either step's failure is the 400.
 */
export function tokenName(token: string): string {
  try {
    let aux = javaUrlDecode(token);
    while (aux !== token) {
      token = aux;
      aux = javaUrlDecode(token);
    }
    return new TextDecoder().decode(javaBase64Decode(aux));
  } catch {
    throw new TokenRefused(400);
  }
}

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

/**
 * The key a result is found again by: the MD5 of the submitted text (Java's
 * DigestUtils.md5DigestAsHex of its bytes, here UTF-8), the projection's
 * target species (its database id; null when not projected) and the
 * interactors setting -- as 32 hexadecimal digits, the form it is kept in.
 */
export function resultKey(text: string, projectTo: number | null, interactors: boolean): string {
  const md5 = createHash('md5').update(text, 'utf8').digest('hex');
  return createHash('md5')
    .update(`${md5}\n${projectTo === null ? '' : String(projectTo)}\n${String(interactors)}`)
    .digest('hex');
}

/** A result's file: `<name>.<key>.res`, written aside as `.tmp` first. */
const FILE = /^(\d{14}_\d+)\.([0-9a-f]{32})\.res$/;
const TMP = /^\d{14}_\d+\.[0-9a-f]{32}\.tmp$/;
/** The file holding the first counter not yet reserved, and the counters reserved at a time. */
const COUNTER = 'counter';
const BLOCK = 1000;

/** Whether a failure is that there was nothing at the path. */
const missing = (caught: unknown) =>
  caught instanceof Error && 'code' in caught && caught.code === 'ENOENT';

/** A counter as the folder writes one, decimal digits for a safe integer; undefined for anything else. */
function counterFrom(text: string): number | undefined {
  const value = /^[0-9]+$/.test(text) ? Number(text) : NaN;
  return Number.isSafeInteger(value) ? value : undefined;
}

/**
 * The first counter the folder's counter file has not reserved: 1 when there
 * is none yet. A link is read through (the next reservation replaces it); a
 * folder, a file that cannot be read, or one that holds no counter is the
 * store's refusal to open, never taken for none.
 */
async function reservedIn(folder: string): Promise<number> {
  const file = path.join(folder, COUNTER);
  try {
    const info = await lstat(file);
    if (!info.isFile() && !info.isSymbolicLink())
      throw new Error(`The results folder's counter is not a file`);
    const text = await readFile(file, 'utf8');
    if (text === '') return 1;
    const value = counterFrom(text);
    if (value === undefined) throw new Error(`The results folder's counter holds no counter`);
    return value;
  } catch (caught) {
    if (missing(caught)) return 1;
    throw caught;
  }
}

/** What a store may be opened with besides its folder and bound: the counters reserved at a time. */
interface StoreOptions {
  block?: number;
}
const fileOf = (name: string, key: string) => `${name}.${key}.res`;

interface Held {
  key: string;
  bytes: number;
}

/** The results folder, as one store: tokens minted, results kept, found and read. */
export class ResultStore {
  /** Every result held by name, least recently used first (a Map keeps insertion order). */
  private readonly held = new Map<string, Held>();
  /** The name holding each key's result. */
  private readonly byKey = new Map<string, string>();
  /** The results being written, by key, so that one input written twice at once is written once. */
  private readonly writing = new Map<string, Promise<string>>();
  /** Names whose put has not yet answered: never removed to make room. */
  private readonly fresh = new Set<string>();
  private total = 0;
  /** The next counter to mint, and the first not yet reserved on disk. */
  private counter = 1;
  private reservedTo = 1;
  private reserving: Promise<void> | undefined;
  /** A removal to make room put off until the puts under way have answered. */
  private tidying: Promise<void> | undefined;

  private readonly folder: string;
  private readonly maxBytes: number;
  private readonly now: () => Date;
  private readonly block: number;

  private constructor(folder: string, maxBytes: number, now: () => Date, block: number) {
    this.folder = folder;
    this.maxBytes = maxBytes;
    this.now = now;
    this.block = block;
  }

  /**
   * The store over `folder`, which must exist, holding at most `maxBytes`:
   * the results already there taken back, least recently used first by their
   * modification time, and what an interrupted write left removed, as is the
   * earlier of two files for one key. Files the store does not name, or
   * whose counter is not a safe integer, are left alone and not counted.
   */
  static async open(
    folder: string,
    maxBytes: number,
    now = () => new Date(),
    { block = BLOCK }: StoreOptions = {}
  ): Promise<ResultStore> {
    const store = new ResultStore(folder, maxBytes, now, block);
    const found: { name: string; key: string; bytes: number; used: number }[] = [];
    let highest = 0;
    for (const file of await readdir(folder)) {
      // An entry that vanishes, or is not what its name says, is passed over.
      try {
        if (TMP.test(file)) {
          await rm(path.join(folder, file), { force: true });
          continue;
        }
        const match = FILE.exec(file);
        if (!match) continue;
        // A link is not a result, whatever it points at.
        const info = await lstat(path.join(folder, file));
        if (!info.isFile()) continue;
        const name = match[1] as string;
        const counter = counterFrom(name.split('_')[1] ?? '');
        if (counter === undefined) continue;
        highest = Math.max(highest, counter);
        found.push({ name, key: match[2] as string, bytes: info.size, used: info.mtimeMs });
      } catch {
        continue;
      }
    }
    found.sort((a, b) => a.used - b.used);
    for (const { name, key, bytes } of found) {
      const replaced = store.add(name, key, bytes);
      if (replaced) await rm(path.join(folder, replaced), { force: true });
    }
    store.counter = Math.max(highest + 1, await reservedIn(folder));
    store.reservedTo = store.counter;
    await store.makeRoom();
    return store;
  }

  /** The bytes the store's results take. */
  get size(): number {
    return this.total;
  }

  /** Holds a result; answers the file of one it replaces for the same key, forgotten. */
  private add(name: string, key: string, bytes: number): string | undefined {
    // A key held twice (two writers before a restart): the later is the one found.
    const before = this.byKey.get(key);
    let replaced: string | undefined;
    if (before !== undefined) {
      replaced = fileOf(before, key);
      this.forget(before);
    }
    this.held.set(name, { key, bytes });
    this.byKey.set(key, name);
    this.total += bytes;
    return replaced;
  }

  private forget(name: string) {
    const entry = this.held.get(name);
    if (!entry) return;
    this.held.delete(name);
    if (this.byKey.get(entry.key) === name) this.byKey.delete(entry.key);
    this.total -= entry.bytes;
  }

  /** Marks a result used now: last in the order of removal, and its file's time with it, for a restart. */
  private async use(name: string) {
    const entry = this.held.get(name);
    if (!entry) return;
    this.held.delete(name);
    this.held.set(name, entry);
    const now = this.now();
    await utimes(path.join(this.folder, fileOf(name, entry.key)), now, now).catch(() => undefined);
  }

  /** The token of the result held for `key` (resultKey), marked used; undefined when none is. */
  async find(key: string): Promise<string | undefined> {
    const name = this.byKey.get(key);
    if (name === undefined) return undefined;
    await this.use(name);
    return tokenFor(name);
  }

  /**
   * Keeps `bytes` under a new token for `key`, and answers the token, `wrote`
   * true; if a result for `key` is held already (written meanwhile), or is
   * being written, its token instead, `wrote` false, and nothing is written. Then removes the least recently used results
   * until the folder is within its bound, never this one nor another whose put
   * has not answered; once the last of those has, what is still past the bound
   * is removed after it answers (settled).
   */
  async put(key: string, bytes: Uint8Array): Promise<{ token: string; wrote: boolean }> {
    const found = await this.find(key);
    if (found !== undefined) return { token: found, wrote: false };
    const under = this.writing.get(key);
    if (under) return { token: await under, wrote: false };
    const write = this.write(key, bytes).finally(() => this.writing.delete(key));
    this.writing.set(key, write);
    return { token: await write, wrote: true };
  }

  private async write(key: string, bytes: Uint8Array): Promise<string> {
    const counter = await this.nextCounter();
    const when = this.now();
    const name = tokenNameAt(when, counter);
    const aside = path.join(this.folder, `${name}.${key}.tmp`);
    try {
      await writeFile(aside, bytes, { flag: 'wx' });
      // Its time the store's clock, by which a restart orders what it finds.
      await utimes(aside, when, when);
      await rename(aside, path.join(this.folder, fileOf(name, key)));
    } catch (caught) {
      await rm(aside, { force: true });
      throw caught;
    }
    this.fresh.add(name);
    try {
      this.add(name, key, bytes.byteLength);
      await this.makeRoom();
    } finally {
      this.fresh.delete(name);
      if (this.fresh.size === 0 && this.total > this.maxBytes) this.tidy();
    }
    return tokenFor(name);
  }

  /** Removes what is past the bound once the put now answering has answered. */
  private tidy() {
    this.tidying ??= new Promise<void>((done) => setImmediate(done))
      .then(() => this.makeRoom())
      .catch(() => undefined)
      .finally(() => (this.tidying = undefined));
  }

  /** Once any removal put off for puts under way has been made: for the spec. */
  async settled(): Promise<void> {
    await this.tidying;
  }

  /** A counter no name in this folder has had, reserving more on disk first when they run out. */
  private async nextCounter(): Promise<number> {
    while (this.counter >= this.reservedTo) {
      this.reserving ??= this.reserve().finally(() => (this.reserving = undefined));
      await this.reserving;
    }
    return this.counter++;
  }

  /**
   * Reserves the next block: the counter file written aside, synced, then
   * renamed into place and the folder synced, before any of it is minted.
   */
  private async reserve() {
    const to = this.reservedTo + this.block;
    if (!Number.isSafeInteger(to))
      throw new Error('The results folder has no counter left to mint');
    const aside = path.join(this.folder, `${COUNTER}.tmp`);
    const handle = await open(aside, 'w');
    try {
      await handle.writeFile(String(to));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(aside, path.join(this.folder, COUNTER));
    // The rename made lasting too, where the system lets a folder be synced.
    const dir = await open(this.folder, 'r').catch(() => undefined);
    if (dir) {
      await dir.sync().catch(() => undefined);
      await dir.close();
    }
    this.reservedTo = to;
  }

  /**
   * Removes the least recently used results, never one whose put has not
   * answered, until the store is within its bound or holds one result: that
   * keeps a result larger than the bound on its own once its put has
   * answered, when the put-off removal (tidy) runs. It is the last held, not
   * the most recently used: with a put under way, the most recently read
   * result may go before the one being written, which is then the last.
   */
  private async makeRoom() {
    const gone: string[] = [];
    for (const [name, entry] of this.held) {
      if (this.total <= this.maxBytes || this.held.size <= 1) break;
      if (this.fresh.has(name)) continue;
      this.forget(name);
      gone.push(fileOf(name, entry.key));
    }
    for (const file of gone) await rm(path.join(this.folder, file), { force: true });
  }

  /**
   * Stops holding the result a token names, and removes its file: for a
   * result its reader cannot use (unreadable, another format, another
   * release), which would otherwise be found, and so kept, for ever. A token
   * not held is left as it is.
   */
  async discard(token: string): Promise<void> {
    const name = tokenName(token);
    const entry = this.held.get(name);
    if (!entry) return;
    this.forget(name);
    await rm(path.join(this.folder, fileOf(name, entry.key)), { force: true });
  }

  /**
   * The result a token names (TokenUtils.getFromToken), marked used; or the
   * refusal: 400 when it cannot be decoded, 410 when it is not held and its
   * date is within 7 days, 404 otherwise.
   */
  async read(token: string): Promise<Uint8Array> {
    const name = tokenName(token);
    const entry = this.held.get(name);
    if (entry) {
      try {
        const file = await readFile(path.join(this.folder, fileOf(name, entry.key)));
        await this.use(name);
        return new Uint8Array(file.buffer, file.byteOffset, file.byteLength);
      } catch (caught) {
        if (!missing(caught)) throw caught;
        // Removed meanwhile, or by hand: not held.
        this.forget(name);
      }
    }
    throw new TokenRefused(shouldBeAlive(name, this.now()) ? 410 : 404);
  }
}
