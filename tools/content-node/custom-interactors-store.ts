/**
 * The custom interactors' token store (spec 033 T020, research R5): what an
 * upload or a custom PSICQUIC registration is kept as, under its token, for
 * the token reads of T022 and the uploads of T023. Made as the Java
 * ContentService makes it (content-service 7b9eceb, interactor-core 1.1.5,
 * reactome-utils 1.1.5), in node's own format (contracts/token-store.md).
 *
 * - **Two forms of token, neither random.** An upload's is the MD5 of its
 *   name followed by its content, as bytes in the service's default charset
 *   (CustomInteractorManager.getUserDataContainer); a custom PSICQUIC
 *   service's is `PSI-` and the int product of the name's and the address's
 *   String.hashCode, after the `/` Java adds to an address without one
 *   (ParserUtils.processCustomPsicquic).
 * - **A re-upload** of the same name and content is answered from the stored
 *   copy, which is not parsed again (`readToken` first, as Java does).
 * - **A token names a file only once checked**: 32 lower-case hexadecimal
 *   digits, or `PSI-` and a signed integer. Anything else is unknown.
 * - **A file is never changed once written**: written aside, then linked into
 *   place, which, unlike a rename, fails rather than replace what another
 *   writer put there first. A custom PSICQUIC token that already names a
 *   different address is refused (409); Java overwrites it, so anyone could
 *   repoint someone else's overlay (a declared difference).
 * - **Bounded as Java's checker bounds it** (checkStore), and held to
 *   CUSTOM_INTERACTORS_MAX_BYTES by removing the least recently read at
 *   need, however recent (makeRoom; declared).
 * - **No folder, no store**: CUSTOM_INTERACTORS unset, or naming no folder,
 *   is a 503. The store never makes its folder: a missing mount is a
 *   deployment's fault to be seen, not a folder inside the container that
 *   loses every upload at the next restart (Java logs it and answers 200
 *   without storing; a declared difference).
 * - **A token's file is a regular file or nothing.** What sits at its name
 *   and cannot be opened (a folder, a link, an unreadable file, a name too
 *   long) is an unknown token, as Java's FileNotFoundException makes it; a
 *   link is never followed. Any other failure to open it (EIO, too many
 *   open files) is a failure (500), where Java's FileNotFoundException
 *   makes every one a 404 (declared). A write that cannot be made is a failure (500),
 *   where Java logs it and answers 200 with a token nothing holds (declared).
 */
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { type FileHandle, link, lstat, open, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { TupleResult } from '../../projects/contract/interactors.ts';
import type { ParsedUpload } from './custom-interactors-parse.ts';
import { JavaHashMap } from '../java-compat/java-hashmap.ts';
import { settings } from './settings.ts';

/**
 * Why the store will not do what was asked, for the endpoints to answer in
 * Java's envelope (javaError): its status, Spring's reason and the message.
 */
export class StoreRefusal extends Error {
  readonly status: 409 | 413 | 429 | 503;
  readonly reason: 'CONFLICT' | 'PAYLOAD_TOO_LARGE' | 'TOO_MANY_REQUESTS' | 'SERVICE_UNAVAILABLE';
  constructor(status: 409 | 413 | 429 | 503, message: string) {
    super(message);
    this.status = status;
    this.reason = REASONS[status];
  }
}
const REASONS = {
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  429: 'TOO_MANY_REQUESTS',
  503: 'SERVICE_UNAVAILABLE',
} as const;

/**
 * The largest file the store writes: what node can read back whole, as one
 * string, every time the token is read -- the conversion's own bound
 * (ConvertTokens.MAX_JSON_BYTES, contracts/token-store.md). An upload whose
 * file would be larger is refused (413), and nothing is kept; Java keeps
 * it (declared).
 */
const MAX_STORED_BYTES = 500_000_000;

/** The bound the store applies, MAX_STORED_BYTES: a smaller one in its spec. */
export const storeLimits = { maxStoredBytes: MAX_STORED_BYTES };

const tooLargeToKeep = () =>
  new StoreRefusal(
    413,
    `The upload is too large to keep: its interactions take more than ${String(storeLimits.maxStoredBytes)} bytes stored`
  );

/**
 * Where a token's file is written before it is linked into place (a name
 * in the store's folder ending `.tmp`; made afresh unless given, so that a
 * worker's parent can remove what a worker it stopped left), and the room
 * it has in the store: `room` bytes, and `more`, asked for room for `total`
 * bytes once the file passes it, which answers the room it now has (a
 * Reservation's grow), or throws its refusal. Past the room, the 503.
 */
export interface WriteOptions {
  aside?: string;
  room?: number;
  more?: (total: number) => Promise<number>;
  /** Told the bytes of the file this writer put in place. */
  wrote?: (bytes: number) => void;
  /**
   * When given, the file written aside is left there once linked into
   * place, for the caller to remove: a worker's parent, which tells by it
   * whether a worker it stopped had put its file in place (the aside and
   * the token's file one file); a registration, whose file in place is its
   * reservation's, never listed or removed, until it is released.
   */
  keepAside?: boolean;
}

const storeFull = () =>
  new StoreRefusal(503, 'The store of custom interactors is full; try again later');

/**
 * What the store holds on disk, as the service's thread knows it: the size
 * the last listing measured (checkStore, makeRoom; null before the first),
 * what writers have put in place since, and what writers under way hold
 * (their Reservations). The files writers under way are writing aside, and
 * a token's file one of them has linked into place (the same file, until
 * the writer is done), are left out of a listing's measure, being in their
 * reservations, and are never removed to make room.
 */
const usage = { dir: '', measured: null as number | null, written: 0, reserved: 0 };
const writing = new Set<string>();

/** The bytes the store holds as last measured, written since and reserved. */
const used = () => (usage.measured ?? 0) + usage.written + usage.reserved;

/** The room left under CUSTOM_INTERACTORS_MAX_BYTES, as now known. */
const free = () => settings.customInteractorsMaxBytes() - used();

/** What the store has reserved for writers under way: for the spec, which shows none is left held. */
export const reservedNow = () => usage.reserved;

/**
 * Runs `task` once every task before it has ended, so that no two
 * reservations (or a reservation and a measure) interleave across their
 * awaits and take the same room.
 */
let queue: Promise<unknown> = Promise.resolve();
function serially<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

/** Room the service's thread holds for one writer, and what it wrote once done. */
export interface Reservation {
  /**
   * Room for `total` bytes, made if need be (makeRoom): answers the room
   * this writer now holds, or throws the 503 when it cannot be made.
   */
  grow: (total: number) => Promise<number>;
  /**
   * Gives the room back, the writer having put `written` bytes in place,
   * and removes the file aside: both in one turn of the queue (serially),
   * so that no measure runs between them, which would find the token's file
   * no longer the same file as an aside and count it, still reserved, twice
   * -- or remove it to make room. A writer that holds no room is released
   * at once, never behind a check of the store.
   */
  release: (written: number) => Promise<void>;
}

/**
 * Room for one writer, held from the store's room as it grows (a worker,
 * whose own count of the store starts empty, asks its parent for it), until
 * `release`. `aside` is the file it writes before linking it into place,
 * left out of the store's measure meanwhile, as is the token's file it
 * links. Nothing is removed for it until it asks for room (`grow`), so an
 * upload that writes nothing (a stored copy, a refusal) removes nothing.
 */
export async function reserveRoom(aside: string | null): Promise<Reservation> {
  const dir = await folder();
  if (aside) writing.add(aside);
  let held = 0;
  let released = false;
  // Asked afresh after a wait: `release` may have been called meanwhile.
  const givenUp = (): boolean => released;
  return {
    grow: (total) =>
      serially(async () => {
        if (released || total <= held) return held;
        // Room made, or the 503 thrown.
        await makeRoom(await folder(), total - held);
        // Given up while the room was made: nothing is held for it.
        if (givenUp()) return held;
        usage.reserved += total - held;
        held = total;
        return held;
      }),
    release: async (written) => {
      if (released) return;
      released = true;
      const done = async () => {
        if (aside) {
          await rm(path.join(dir, aside), { force: true }).catch(() => undefined);
          writing.delete(aside);
        }
        usage.reserved -= held;
        usage.written += written;
      };
      // No room held (a stored copy, a refusal): nothing a measure could
      // count twice, so no wait behind the store's check.
      if (held === 0) await done();
      else await serially(done);
    },
  };
}

/**
 * Room for `needed` bytes more in the store, made by removing what must go:
 * first as Java's bound removes (checkStore: unread for a week), then, still
 * short, the least recently read of the store's own files, however recently
 * read, until there is room -- never a file being written aside or one a
 * writer under way has just linked into place, never a file the store did
 * not write, never more than are needed. Throws the 503
 * when that cannot make the room. Java removes only files unread for a week,
 * so there a store filled within the week refuses nothing and grows without
 * end (declared: node's cap, CUSTOM_INTERACTORS_MAX_BYTES, then removing
 * regardless of age, so that nobody can fill the store and hold it full).
 */
async function makeRoom(dir: string, needed: number): Promise<void> {
  // Another folder (the specs': each its own) is measured afresh.
  if (usage.dir !== dir || usage.measured === null || free() < needed) await checkStore(dir);
  if (free() >= needed) return;
  const { files, size } = await listStore(dir, Date.now());
  measured(dir, size);
  const candidates = files
    .filter((file) => TOKEN_FILE.test(file.name))
    .sort((a, b) => a.read - b.read || (a.name < b.name ? -1 : 1));
  // Nothing is removed when removing all that may be removed would not do.
  if (free() + candidates.reduce((sum, file) => sum + file.size, 0) < needed) throw storeFull();
  let left = size;
  for (const file of candidates) {
    if (free() >= needed) break;
    if (await removeFile(dir, file.name)) {
      left -= file.size;
      measured(dir, left);
    }
  }
  if (free() < needed) throw storeFull();
}

/** The charsets the Java service's default might be; which one it is, T023 settles (T024's upload). */
export type JavaCharset = 'UTF-8' | 'ISO-8859-1' | 'US-ASCII';

/**
 * String.getBytes(charset): a character the charset cannot write is `?`, as
 * is a lone surrogate in UTF-8; a pair of surrogates is one character
 * (fixtures/TokenProbe.java, on JDK 11).
 */
function javaBytes(text: string, charset: JavaCharset): Buffer {
  if (charset === 'UTF-8') return Buffer.from(text.replace(/\p{Surrogate}/gu, '?'), 'utf8');
  const highest = charset === 'US-ASCII' ? 0x7f : 0xff;
  // A string's iterator yields code points, a lone surrogate on its own.
  return Buffer.from(
    Array.from(text, (c) => {
      const code = c.codePointAt(0) ?? 0x3f;
      return code <= highest ? code : 0x3f;
    })
  );
}

/**
 * An upload's token: DigestUtils.md5DigestAsHex((name + content).getBytes()),
 * in the deployed service's default charset, UTF-8 until T023 settles it.
 */
export function uploadToken(name: string, content: string, charset: JavaCharset = 'UTF-8') {
  return createHash('md5')
    .update(javaBytes(name + content, charset))
    .digest('hex');
}

/**
 * A custom PSICQUIC service as ParserUtils.processCustomPsicquic registers
 * it: the address with a `/` at its end, and `PSI-` and the product of the
 * two String.hashCodes as an int, overflow and all (an empty name is PSI-0).
 */
export function psicquicRegistration(name: string, address: string) {
  const url = address.endsWith('/') ? address : `${address}/`;
  const product = Math.imul(JavaHashMap.stringHash(name), JavaHashMap.stringHash(url));
  return { token: `PSI-${String(product)}`, url };
}

const TOKEN = /^(?:[0-9a-f]{32}|PSI--?[0-9]+)$/;

/** One pair: a TreeInteraction, as contracts/token-store.md has it. */
interface Pair {
  idA: string;
  aliasA: string | null;
  idB: string;
  aliasB: string | null;
  confidence: number | null;
  evidence: string[];
}

/** An upload's stored set: what its answer wrote, and the pairs a token read answers from. */
export interface StoredPairs {
  kind: 'pairs';
  summary: TupleResult['summary'];
  warnings: string[];
  pairs: Pair[];
  /** Each identifier's pairs, as indices into `pairs`, in the order Java's stored set yields them. */
  byIdentifier: Map<string, number[]>;
}

/** A custom PSICQUIC service: its summary, and its address with Java's `/`. */
export interface StoredPsicquic {
  kind: 'psicquic';
  summary: { token: string; name: string };
  url: string;
}

type Stored = StoredPairs | StoredPsicquic;

const unavailable = () =>
  new StoreRefusal(503, 'Custom interactors are not available on this service');

/** The store's folder, or the 503 when the deployment names none, or one that is not there. */
async function folder(): Promise<string> {
  const named = settings.customInteractors();
  if (!named) throw unavailable();
  const found = await stat(named).catch(() => null);
  if (!found?.isDirectory()) throw unavailable();
  return named;
}

/**
 * The store as the service finds it, for its start-up lines: unset, missing,
 * or present with how many tokens it holds. A store that is not there makes
 * every upload and token read the 503, which nothing else would announce.
 */
export async function storeState(): Promise<string> {
  const named = settings.customInteractors();
  if (!named) return 'UNSET (set CUSTOM_INTERACTORS_DIR): uploads and token reads answer 503';
  const found = await stat(named).catch(() => null);
  if (!found?.isDirectory())
    return `MISSING (${named} is not a folder): uploads and token reads answer 503`;
  const names = await readdir(named).catch(() => null);
  if (names === null) return `UNREADABLE (${named}): uploads and token reads answer 503`;
  const tokens = names.filter((name) => /^(?:[0-9a-f]{32}|PSI--?[0-9]+)\.json$/.test(name));
  return `present, ${String(tokens.length)} tokens`;
}

const codeOf = (failure: unknown): string =>
  failure instanceof Error && 'code' in failure && typeof failure.code === 'string'
    ? failure.code
    : '';

/**
 * Notes a failure in the log, each message at most once an hour, so a
 * standing fault (or several, taking turns) is not repeated every ten
 * seconds, and one that clears and comes back is noted again.
 */
const NOTE_EVERY_MS = 3_600_000;
const noted = new Map<string, number>();
function note(message: string) {
  const now = Date.now();
  const last = noted.get(message);
  if (last !== undefined && now - last < NOTE_EVERY_MS) return;
  // A message names a file: never let the memory of them grow without end.
  if (noted.size >= 1000) noted.clear();
  noted.set(message, now);
  console.error(`Custom interactors: ${message}`);
}

const fileOf = (dir: string, token: string) => path.join(dir, `${token}.json`);

// ------------------------------------------------------------- the format

const isText = (value: unknown): value is string => typeof value === 'string';
const isTextOrNull = (value: unknown) => value === null || isText(value);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isText);
const isCount = (value: unknown): value is number => Number.isInteger(value);

/**
 * A score as the file holds it. A double JSON has no number for is the
 * string Jackson writes for it in Java's answers (WRITE_NAN_AS_STRINGS, on by
 * default and left on by content-service's ObjectMapperConfig): "NaN",
 * "Infinity", "-Infinity". Negative zero is "-0.0", as Double.toString writes
 * it, JSON.stringify having no way to keep its sign; the number -0.0, as
 * Jackson writes it, is read as negative zero too. Every double is written,
 * and read back as itself.
 */
type FileScore = number | 'NaN' | 'Infinity' | '-Infinity' | '-0.0' | null;

function fileScore(score: number | null): FileScore {
  if (score === null) return null;
  if (Number.isNaN(score)) return 'NaN';
  if (score === Infinity) return 'Infinity';
  if (score === -Infinity) return '-Infinity';
  return Object.is(score, -0) ? '-0.0' : score;
}

const SCORES = new Map<unknown, number>([
  ['NaN', NaN],
  ['Infinity', Infinity],
  ['-Infinity', -Infinity],
  ['-0.0', -0],
]);

function scoreOf(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value === 'number') return value;
  const score = SCORES.get(value);
  if (score === undefined) throw new Error('a stored score is malformed');
  return score;
}

function pairOf(value: unknown): Pair {
  if (
    !isRecord(value) ||
    !isText(value['idA']) ||
    !isText(value['idB']) ||
    !isTextOrNull(value['aliasA']) ||
    !isTextOrNull(value['aliasB']) ||
    !isTextList(value['evidence'])
  )
    throw new Error('a stored pair is malformed');
  return {
    idA: value['idA'],
    aliasA: isText(value['aliasA']) ? value['aliasA'] : null,
    idB: value['idB'],
    aliasB: isText(value['aliasB']) ? value['aliasB'] : null,
    confidence: scoreOf(value['confidence']),
    evidence: value['evidence'],
  };
}

function summaryOf(value: unknown, token: string): TupleResult['summary'] {
  if (!isRecord(value) || value['token'] !== token || !isText(value['name']))
    throw new Error(`the summary of ${token} is malformed`);
  const { interactors, interactions, fileName } = value;
  return {
    token,
    ...(isCount(interactors) ? { interactors } : {}),
    ...(isCount(interactions) ? { interactions } : {}),
    ...(isText(fileName) ? { fileName } : {}),
    name: value['name'],
  };
}

/** A stored file read back, its shape checked: one written by T017's conversion or by this module. */
function storedOf(text: string, token: string): Stored {
  const json: unknown = JSON.parse(text);
  if (!isRecord(json) || json['format'] !== 1) throw new Error(`${token} is not format 1`);
  if (json['kind'] === 'psicquic') {
    if (!isText(json['url'])) throw new Error(`${token} has no address`);
    const { name } = summaryOf(json['summary'], token);
    return { kind: 'psicquic', summary: { token, name }, url: json['url'] };
  }
  if (json['kind'] !== 'pairs') throw new Error(`${token} is of no known kind`);
  const pairs = Array.isArray(json['pairs']) ? json['pairs'].map(pairOf) : null;
  const byIdentifier = json['byIdentifier'];
  if (!pairs || !isTextList(json['warnings']) || !isRecord(byIdentifier))
    throw new Error(`${token} is malformed`);
  const indices = new Map<string, number[]>();
  for (const [identifier, list] of Object.entries(byIdentifier)) {
    if (!Array.isArray(list) || !list.every((i) => isCount(i) && i >= 0 && i < pairs.length))
      throw new Error(`${token} names a pair it does not hold`);
    indices.set(identifier, list.filter(isCount));
  }
  return {
    kind: 'pairs',
    summary: summaryOf(json['summary'], token),
    warnings: json['warnings'],
    pairs,
    byIdentifier: indices,
  };
}

/**
 * A token's file, in pieces, as contracts/token-store.md has it: an
 * upload's pair by pair and identifier by identifier, so no one string
 * holds the whole of a large one (V8's limit on a string is 2^29 - 24
 * units; T023 measured the largest upload's file past it). The pieces
 * joined are the file's JSON.
 */
function* textOf(stored: Stored): Generator<string> {
  if (stored.kind === 'psicquic') {
    yield JSON.stringify({
      format: 1,
      kind: 'psicquic',
      summary: stored.summary,
      url: stored.url,
    });
    return;
  }
  const { token, interactors, interactions, fileName, name } = stored.summary;
  const summary = { token, interactors, interactions, fileName: fileName ?? null, name };
  yield `{"format":1,"kind":"pairs","summary":${JSON.stringify(summary)},"warnings":${JSON.stringify(stored.warnings)},"pairs":[`;
  let first = true;
  for (const pair of stored.pairs) {
    yield `${first ? '' : ','}${JSON.stringify({ ...pair, confidence: fileScore(pair.confidence) })}`;
    first = false;
  }
  yield '],"byIdentifier":{';
  first = true;
  // Each identifier a key like any other, `__proto__` included: JSON.parse makes it an own key.
  for (const [identifier, indices] of stored.byIdentifier) {
    yield `${first ? '' : ','}${JSON.stringify(identifier)}:${JSON.stringify(indices)}`;
    first = false;
  }
  yield '}}';
}

/**
 * Writes the pieces to a new file, a megabyte at a time; past the store's
 * bound, the 413, and past the room it has in the store (asking `more` for
 * more first), the 503 or `more`'s own refusal. Returns the bytes written.
 */
async function writePieces(
  file: string,
  pieces: Iterable<string>,
  given: number,
  more?: (total: number) => Promise<number>
): Promise<number> {
  let room = given;
  const handle = await open(file, 'wx');
  let written = 0;
  try {
    let pending: string[] = [];
    let pendingLength = 0;
    const flush = async () => {
      const bytes = Buffer.from(pending.join(''), 'utf8');
      pending = [];
      pendingLength = 0;
      written += bytes.length;
      if (written > storeLimits.maxStoredBytes) throw tooLargeToKeep();
      if (written > room && more) room = await more(written);
      if (written > room) throw storeFull();
      await handle.write(bytes);
    };
    for (const piece of pieces) {
      pending.push(piece);
      pendingLength += piece.length;
      if (pendingLength >= 1 << 20) await flush();
    }
    await flush();
  } finally {
    await handle.close();
  }
  return written;
}

// -------------------------------------------------------- reading, writing

/**
 * The failures to open a token's file that Java's FileInputStream throws as
 * a FileNotFoundException, which readToken answers as an unknown token:
 * nothing there; a name too long; a link, a socket or a file it may not
 * read there (node opens without following a link). A folder or a pipe
 * opens, and is found not to be a regular file. Any other failure, to open
 * or to read, is a failure (500), as Java's is.
 */
const NOT_A_FILE = new Set(['ENOTDIR', 'ENAMETOOLONG', 'EACCES', 'ELOOP', 'ENXIO']);

type Read = { state: 'read'; text: string } | { state: 'absent' } | { state: 'not a file' };

/**
 * The file's text, `absent` when there is nothing at its name, or `not a
 * file` when what is there is not a regular file the store can read.
 *
 * A read is what Java's checker keeps a file for: Java learns it from the
 * file system's access time, which the kernel moves on a read only as the
 * mount allows (relatime: once a day at most; noatime: never). Node sets it
 * on every read (`asRead`), so the rule holds on any mount. A file owned by
 * another user cannot have its time set, and keeps the mount's own, as
 * Java's does (noted in the log once).
 *
 * `asRead` false reads without counting, as Java's registration of a custom
 * service, which overwrites without reading, does not count: the file is
 * opened with O_NOATIME, so the read leaves the time as it was, and a token
 * read meanwhile keeps the time it set. Where O_NOATIME is refused (a file
 * owned by another user), the kernel's own update stands.
 */
async function readStored(file: string, asRead: boolean): Promise<Read> {
  // Never follow a link; never wait on a pipe.
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  let handle: FileHandle;
  try {
    handle = await open(file, asRead ? flags : flags | constants.O_NOATIME).catch(
      (failure: unknown) => {
        if (!asRead && codeOf(failure) === 'EPERM') return open(file, flags);
        throw failure;
      }
    );
  } catch (failure) {
    const code = codeOf(failure);
    // Not there, or removed by the bound since.
    if (code === 'ENOENT') return { state: 'absent' };
    if (NOT_A_FILE.has(code)) return { state: 'not a file' };
    throw failure;
  }
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) return { state: 'not a file' };
    const text = await handle.readFile('utf8');
    if (asRead)
      await handle.utimes(new Date(), stats.mtime).catch((failure: unknown) => {
        note(
          `the access time of a token's file could not be set (${codeOf(failure) || String(failure)}); the mount's own stands, as Java's does`
        );
      });
    return { state: 'read', text };
  } finally {
    await handle.close();
  }
}

/**
 * Writes a token's file if there is none: written aside, then linked to its
 * name, which refuses to replace one another writer put there first. False
 * when something already had the name. A folder gone meanwhile is the 503;
 * any other failure to write is a failure (500), where Java logs it and
 * answers 200 with a token nothing holds (declared).
 */
async function writeOnce(
  dir: string,
  token: string,
  stored: Stored,
  { aside: asideName, room, more, wrote, keepAside = false }: WriteOptions
): Promise<boolean> {
  const aside = path.join(dir, asideName ?? `${token}.${randomUUID()}.tmp`);
  let inPlace = false;
  try {
    const written = await writePieces(aside, textOf(stored), room ?? Infinity, more);
    await link(aside, fileOf(dir, token));
    inPlace = true;
    wrote?.(written);
    return true;
  } catch (failure) {
    const code = codeOf(failure);
    if (code === 'EEXIST') return false;
    if (code === 'ENOENT' || code === 'ENOTDIR') throw unavailable();
    throw failure;
  } finally {
    if (!(inPlace && keepAside)) await rm(aside, { force: true });
  }
}

/** Tries at writing a token whose file the bound removes each time it is found there. */
const ATTEMPTS = 3;

/**
 * Writes the token's file, or reads the one already there: null when this
 * writer's was put in place, else the text of the one that was. A name held
 * by something that is not a token's file is a failure, never tried again.
 */
async function writeOrRead(
  dir: string,
  token: string,
  stored: Stored,
  asRead: boolean,
  options: WriteOptions = {}
): Promise<string | null> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    if (await writeOnce(dir, token, stored, options)) return null;
    const read = await readStored(fileOf(dir, token), asRead);
    if (read.state === 'read') return read.text;
    if (read.state === 'not a file')
      throw new Error(`${token}: its name is held by something that is not a token's file`);
    // Removed by the bound since: written again.
  }
  throw new Error(`${token}: removed each of ${String(ATTEMPTS)} times it was found`);
}

/**
 * What a token names, or null: an unknown token, or one that is not a
 * token's form, which names no file and is never looked for.
 */
export async function readToken(token: string): Promise<Stored | null> {
  const dir = await folder();
  if (!TOKEN.test(token)) return null;
  const read = await readStored(fileOf(dir, token), true);
  return read.state === 'read' ? storedOf(read.text, token) : null;
}

/**
 * The size of a token's file, or null where there is no regular file at its
 * name (a link not followed) or the token is not of a token's form: for the
 * endpoint to read a large one on a worker.
 */
export async function tokenFileSize(token: string): Promise<number | null> {
  const dir = await folder();
  if (!TOKEN.test(token)) return null;
  const stats = await lstat(fileOf(dir, token)).catch(() => null);
  return stats?.isFile() ? stats.size : null;
}

function uploadOf(text: string, token: string): StoredPairs {
  const kept = storedOf(text, token);
  if (kept.kind !== 'pairs') throw new Error(`${token} is not an upload`);
  return kept;
}

/**
 * One identifier's pairs in the order a token read sees them: as Kryo reads
 * the stored set back, into `new HashSet<>(Math.max((int) (n / .75f) + 1,
 * 16))`, each pair added in the order the set as written yields it
 * (contracts/token-store.md, "Read back is not as written"). A set of 12,
 * 24, 48… pairs has twice the buckets it was written with, so its order can
 * differ; at other sizes it is the order as written. A pair's hash is
 * TreeInteraction's, 31 × hA × hB.
 */
function readBackOrder(pairs: readonly { idA: string; idB: string }[], indices: number[]) {
  const hash = (index: number) => {
    const pair = pairs[index];
    if (!pair) throw new Error(`a set names pair ${String(index)}, which the upload does not hold`);
    return Math.imul(
      Math.imul(31, JavaHashMap.stringHash(pair.idA)),
      JavaHashMap.stringHash(pair.idB)
    );
  };
  const set = new JavaHashMap<number, number>({
    hash,
    capacity: JavaHashMap.capacityFor(indices.length),
  });
  for (const index of indices) set.set(index, index);
  return [...set.values()];
}

/**
 * An upload, as getUserDataContainer keeps it: the stored set when the same
 * name and content were uploaded before (the summary as first stored, its
 * file name included), or the content parsed by `parse` and stored. A
 * refusal of `parse` stores nothing. Two requests storing the same upload at
 * once both answer with the one copy that was kept.
 */
export async function storeUpload(
  name: string,
  fileName: string | null,
  content: string,
  parse: (content: string) => ParsedUpload,
  {
    charset = 'UTF-8',
    ready,
    check,
    ...options
  }: WriteOptions & {
    charset?: JavaCharset;
    /** Told the upload as it will be kept, before its file is written. */
    ready?: (stored: StoredPairs) => void;
    /**
     * Asked once no stored copy is found, before the content is parsed:
     * throws its refusal (the endpoint's quota) when nothing may be stored.
     */
    check?: () => Promise<void>;
  } = {}
): Promise<StoredPairs> {
  const dir = await folder();
  const token = uploadToken(name, content, charset);
  const read = await readStored(fileOf(dir, token), true);
  if (read.state === 'read') return uploadOf(read.text, token);
  await check?.();
  const parsed = parse(content);
  const stored: StoredPairs = {
    kind: 'pairs',
    summary: {
      token,
      interactors: parsed.interactors,
      interactions: parsed.interactions,
      ...(fileName === null ? {} : { fileName }),
      name,
    },
    warnings: parsed.warnings,
    pairs: parsed.pairs.map((pair) => ({ ...pair, evidence: [...pair.evidence] })),
    byIdentifier: new Map(
      [...parsed.byIdentifier].map(([identifier, indices]) => [
        identifier,
        readBackOrder(parsed.pairs, indices),
      ])
    ),
  };
  ready?.(stored);
  // Stored by another request for the same upload meanwhile: its copy.
  const kept = await writeOrRead(dir, token, stored, true, options);
  return kept === null ? stored : uploadOf(kept, token);
}

/**
 * A custom PSICQUIC service registered as registryCustomPsicquic registers
 * it, answered with the name given. The same address under its token is
 * already registered and is not written again; a different one is the 409:
 * each found before anything is asked, reserved or written. `allow` is
 * asked before its file passes each size (its first piece among them, so
 * before anything is written), and throws its refusal (the endpoint's
 * quota); `wrote` told the bytes put in place.
 */
export async function storePsicquic(
  name: string,
  address: string,
  { allow, wrote }: { allow?: (total: number) => void; wrote?: (bytes: number) => void } = {}
): Promise<StoredPsicquic> {
  const dir = await folder();
  const { token, url } = psicquicRegistration(name, address);
  const stored: StoredPsicquic = { kind: 'psicquic', summary: { token, name }, url };
  const found = await readStored(fileOf(dir, token), false);
  if (found.state === 'read') return registered(stored, found.text);
  // Its file aside kept once linked, so that the file in place is the
  // reservation's until it is released (listStore), which removes it.
  const aside = `${token}.${randomUUID()}.tmp`;
  const reservation = await reserveRoom(aside);
  let written = 0;
  let kept: string | null;
  try {
    kept = await writeOrRead(dir, token, stored, false, {
      aside,
      keepAside: true,
      room: 0,
      more: (total) => {
        allow?.(total);
        return reservation.grow(total);
      },
      wrote: (bytes) => {
        written = bytes;
        wrote?.(bytes);
      },
    });
  } finally {
    await reservation.release(written);
  }
  return kept === null ? stored : registered(stored, kept);
}

/** A registration whose token's file `text` was there already: the same address, or the 409. */
function registered(stored: StoredPsicquic, text: string): StoredPsicquic {
  const { token } = stored.summary;
  const was = storedOf(text, token);
  if (was.kind === 'psicquic' && was.url === stored.url) return stored;
  throw new StoreRefusal(
    409,
    `The token ${token} already names a different PSICQUIC service; register it under another name`
  );
}

// -------------------------------------------------------------- the bound

/**
 * Java's figures (content-service WebConfig): a 2.5 GB cap less a 500 MB
 * threshold, a week's time to live, checked every ten seconds.
 */
const BOUND = {
  maxSize: 2_684_354_560,
  threshold: 524_288_000,
  ttlMs: 604_800_000,
  everyMs: 10_000,
};
/** What the store writes: a token's file, Java's `.bin` beside a converted one, a writer's file. */
const STORE_FILE = /^(?:(?:[0-9a-f]{32}|PSI--?[0-9]+)\.(?:json|bin)|.+\.tmp)$/;
/** A token's file, or Java's `.bin` beside it: what makeRoom may remove. */
const TOKEN_FILE = /^(?:[0-9a-f]{32}|PSI--?[0-9]+)\.(?:json|bin)$/;
/** A writer's file, linked into place when whole; one left behind is an hour old at most. */
const ASIDE_LIFE_MS = 60 * 60 * 1000;

/**
 * One pass of LruFolderContentChecker over the store, as configured by
 * content-service's WebConfig: when the folder's regular files come to more
 * than the cap less the threshold, those not read for a week are removed,
 * least recently read first, until it is within again or none is left. A
 * file read within the week is kept however full the folder is. Returns the
 * files removed.
 *
 * Besides Java's rule: a writer's file left for an hour is removed (Java
 * writes in place), and a file the store did not write is counted but never
 * removed, where Java removes any file in the folder. A file that cannot be
 * removed is noted in the log and passed over, the pass going on to the
 * next, where Java's checker thread ends at the first IOException and the
 * store is never bounded again until a restart.
 */
export async function checkStore(dir: string, now = Date.now()): Promise<string[]> {
  const { files, size: listed, removed } = await listStore(dir, now);
  let size = listed;
  const over = () => BOUND.maxSize < size + BOUND.threshold;
  if (!over()) {
    measured(dir, size);
    return removed;
  }
  const old = files
    .filter((file) => STORE_FILE.test(file.name) && now > file.read + BOUND.ttlMs)
    .sort((a, b) => a.read - b.read || (a.name < b.name ? -1 : 1));
  for (const file of old) {
    if (!over()) break;
    if (await removeFile(dir, file.name)) {
      size -= file.size;
      removed.push(file.name);
    }
  }
  measured(dir, size);
  return removed;
}

/** Removes a file of the store; false, noted in the log, when it cannot be. */
async function removeFile(dir: string, name: string): Promise<boolean> {
  try {
    await rm(path.join(dir, name), { force: true });
  } catch (failure) {
    note(`${name} could not be removed (${codeOf(failure) || String(failure)})`);
    return false;
  }
  return true;
}

/**
 * The store's regular files, each with its size and last read, and their
 * total: a writer's file left an hour removed (and named in `removed`), and
 * the files writers under way are writing aside left out, being counted in
 * their reservations -- and with them a token's file one has linked into
 * place, the same file as its aside (its inode), until the writer is done.
 */
async function listStore(dir: string, now: number) {
  const files: { name: string; size: number; read: number }[] = [];
  const removed: string[] = [];
  const names = await readdir(dir);
  const asides = new Set<string>();
  for (const name of names) {
    if (!writing.has(name)) continue;
    // As BigInts: an inode past 2^53 is not one Number can tell from its neighbour.
    const stats = await lstat(path.join(dir, name), { bigint: true }).catch(() => null);
    if (stats) asides.add(`${String(stats.dev)}:${String(stats.ino)}`);
  }
  for (const name of names) {
    if (writing.has(name)) continue;
    // Gone since the listing (a token read's 404, another replica): not there.
    const stats = await stat(path.join(dir, name), { bigint: true }).catch(() => null);
    if (!stats?.isFile()) continue;
    if (asides.has(`${String(stats.dev)}:${String(stats.ino)}`)) continue;
    if (name.endsWith('.tmp') && now - Number(stats.mtimeMs) > ASIDE_LIFE_MS) {
      if (await removeFile(dir, name)) removed.push(name);
      continue;
    }
    files.push({ name, size: Number(stats.size), read: Number(stats.atimeMs) });
  }
  return { files, size: files.reduce((sum, file) => sum + file.size, 0), removed };
}

/** The store's size, as a pass has just measured it: what was written before is in it. */
function measured(dir: string, size: number) {
  if (usage.dir !== dir) usage.reserved = 0;
  usage.dir = dir;
  usage.measured = size;
  usage.written = 0;
}

/**
 * Checks the store every ten seconds, as Java's checker thread does, while
 * CUSTOM_INTERACTORS names one, the first at once, never two at a time; a
 * pass that fails is noted in the log and tried again at the next. `pass`
 * is the check, for the spec to watch.
 * Returns what stops it. The timer never keeps the process alive.
 */
export function watchStore(
  every = BOUND.everyMs,
  pass: (dir: string) => Promise<unknown> = (dir) => serially(() => checkStore(dir))
): () => void {
  let running = false;
  const check = () => {
    const dir = settings.customInteractors();
    if (!dir || running) return;
    running = true;
    void pass(dir)
      .catch((failure: unknown) => {
        note(
          `the store's check failed (${failure instanceof Error ? failure.message : String(failure)})`
        );
      })
      .finally(() => {
        running = false;
      });
  };
  // At once, then after each interval, as Java's thread checks, then sleeps.
  check();
  const timer = setInterval(check, every);
  timer.unref();
  return () => clearInterval(timer);
}
