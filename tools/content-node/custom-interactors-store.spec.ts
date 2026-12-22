// @vitest-environment node
//
// The custom interactors' token store (spec 033 T020, research R5). The
// tokens are checked against Java's own: fixtures/custom-interactors-tokens.tsv
// (written by fixtures/TokenProbe.java on JDK 11), T002's recorded uploads and
// registration, and T019's corpus. The bound is checked with Java's own
// figures, on sparse files, which take no room on the disk.
import { execFileSync } from 'node:child_process';
import {
  constants,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  lstatSync,
  readdirSync,
  rmSync as removeSync,
  statSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import type { RmOptions } from 'node:fs';
import type * as FsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { javaError } from './answers.ts';
import { type ParsedUpload, parseUpload } from './custom-interactors-parse.ts';
import {
  type JavaCharset,
  StoreRefusal,
  checkStore,
  psicquicRegistration,
  readToken,
  reserveRoom,
  reservedNow,
  storePsicquic,
  storeLimits,
  storeState,
  storeUpload,
  uploadToken,
  watchStore,
} from './custom-interactors-store.ts';
import type { Ontology } from './psicquic-score.ts';

/**
 * Failures the file system will not give on demand, given by the store's
 * own calls: `open` and `rm` fail with `code` for a path ending in `name`
 * (`open` only when asked with O_NOATIME, if `noAtime`); an opened file's
 * `utimes` fails with `utimes`; a file written (opened to be made, `wx`)
 * fails with `writeFile`. `duringRm` is called, and awaited, as `rm`
 * begins, for a spec to act while the store is about to remove a file.
 *
 * `readAt` holds when each file was last read, by inode, as the store sets
 * it (an opened file's `utimes`) or a spec does (`setRead`); the store's
 * `stat` and `lstat` report it as the access time. A file's last link
 * removed -- by the store's `rm` or a spec's `rmSync` -- takes its record
 * with it: the file system gives its inode to the next file made, often at
 * once (ext4 does), which would otherwise inherit the record. The kernel's own is not
 * used: it moves whenever anything on the machine reads the file (an
 * indexer, a virus scanner), which a mount with relatime or strictatime
 * allows for a time set into the past, so specs that set one would fail
 * there and not here.
 */
const failing = vi.hoisted(() => ({
  open: null as { name: string; code: string; noAtime?: boolean } | null,
  rm: null as { name: string; code: string } | null,
  utimes: null as string | null,
  writeFile: null as string | null,
  duringRm: null as (() => unknown) | null,
}));
const readAt = vi.hoisted(() => new Map<string, number>());
/** The inodes opened to read without O_NOATIME: reads the kernel may count, as Java's checker would. */
const readPlainly = vi.hoisted(() => new Set<string>());
const inode = (stats: { dev: number | bigint; ino: number | bigint }) =>
  `${String(stats.dev)}:${String(stats.ino)}`;
/**
 * Before `target` is removed, its files' inodes, each with its links under
 * `target` and in all; the returned call, once it is removed, forgets what
 * was recorded of each inode whose every link went with it.
 */
function removing(target: string) {
  const links = new Map<string, { under: number; all: number }>();
  const walk = (at: string) => {
    let stats;
    try {
      stats = lstatSync(at);
    } catch {
      return;
    }
    if (stats.isDirectory()) {
      for (const name of readdirSync(at)) walk(path.join(at, name));
      return;
    }
    const key = inode(stats);
    const seen = links.get(key);
    links.set(key, { under: (seen?.under ?? 0) + 1, all: stats.nlink });
  };
  walk(target);
  return () => {
    for (const [key, { under, all }] of links)
      if (under >= all) {
        readAt.delete(key);
        readPlainly.delete(key);
      }
  };
}
/** rmSync, forgetting the records of what it removes (`removing`). */
function rmSync(target: string, options?: RmOptions) {
  const removed = removing(target);
  removeSync(target, options);
  removed();
}
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof FsPromises>();
  const fault = (code: string) => Object.assign(new Error(code), { code });
  /** The stats with the recorded read as their access time, where there is one. */
  const asRecorded = <
    S extends { dev: number | bigint; ino: number | bigint; atimeMs: number | bigint },
  >(
    stats: S
  ): S => {
    const read = readAt.get(inode(stats));
    if (read === undefined) return stats;
    const atimeMs = typeof stats.atimeMs === 'bigint' ? BigInt(read) : read;
    return Object.assign(stats, { atimeMs, atime: new Date(read) });
  };
  return {
    ...real,
    open: async (...args: Parameters<typeof real.open>) => {
      const [file, flags] = args;
      const asked =
        !failing.open?.noAtime ||
        (typeof flags === 'number' && (flags & constants.O_NOATIME) !== 0);
      if (failing.open && asked && String(file).endsWith(failing.open.name))
        throw fault(failing.open.code);
      // A token's file is written aside, opened to be made.
      if (failing.writeFile && flags === 'wx') throw fault(failing.writeFile);
      const handle = await real.open(...args);
      if (typeof flags === 'number' && (flags & constants.O_NOATIME) === 0)
        readPlainly.add(inode(await handle.stat()));
      const code = failing.utimes;
      const setTimes = handle.utimes.bind(handle);
      handle.utimes = code
        ? () => Promise.reject(fault(code))
        : async (atime, mtime) => {
            await setTimes(atime, mtime);
            readAt.set(
              inode(await handle.stat()),
              atime instanceof Date ? atime.getTime() : Number(atime) * 1000
            );
          };
      return handle;
    },
    stat: async (...args: Parameters<typeof real.stat>) => asRecorded(await real.stat(...args)),
    lstat: async (...args: Parameters<typeof real.lstat>) => asRecorded(await real.lstat(...args)),
    rm: async (...args: Parameters<typeof real.rm>) => {
      const [file] = args;
      await failing.duringRm?.();
      if (failing.rm && String(file).endsWith(failing.rm.name)) throw fault(failing.rm.code);
      const removed = removing(String(file));
      await real.rm(...args);
      removed();
    },
  };
});

const FIXTURES = new URL('fixtures/', import.meta.url);
const ONTOLOGY = (
  JSON.parse(readFileSync(new URL('psicquic-ontology.json', FIXTURES), 'utf8')) as {
    branches: Ontology;
  }
).branches;
const parse = (content: string) => parseUpload(content, ONTOLOGY);
const TUPLE = '#ID_A\tID_B\nP04637\tQ14204\nP04637\tQ13409\nQ14204\tQ13409\n';

let scratch = '';
let store = '';
beforeEach(() => {
  scratch = mkdtempSync(path.join(tmpdir(), 'custom-interactors-'));
  store = path.join(scratch, 'store');
  mkdirSync(store);
  process.env['CUSTOM_INTERACTORS'] = store;
});

/** Sets the file's last read to `when`, and its last change to `changed`. */
function setRead(file: string, when: Date, changed = when) {
  utimesSync(file, when, changed);
  readAt.set(inode(statSync(file)), when.getTime());
}
/** When the file was last read, as the store sees it. */
const lastRead = (file: string) => readAt.get(inode(statSync(file))) ?? statSync(file).atimeMs;
afterEach(() => {
  failing.open = null;
  failing.rm = null;
  failing.utimes = null;
  failing.writeFile = null;
  failing.duringRm = null;
  readAt.clear();
  readPlainly.clear();
  vi.restoreAllMocks();
  delete process.env['CUSTOM_INTERACTORS'];
  chmodSync(scratch, 0o700);
  if (existsSync(store)) chmodSync(store, 0o700);
  rmSync(scratch, { recursive: true, force: true });
});

/** Java's refusal, or a failure if there was none. */
async function refusal(work: Promise<unknown>): Promise<StoreRefusal> {
  try {
    await work;
  } catch (failure) {
    if (failure instanceof StoreRefusal) return failure;
    throw failure;
  }
  throw new Error('done, where it should be refused');
}

describe('the tokens, as Java makes them', () => {
  const unescape = (text: string) => JSON.parse(`"${text}"`) as string;
  const rows = readFileSync(new URL('custom-interactors-tokens.tsv', FIXTURES), 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => line.split('\t'));

  it('an upload’s: the MD5 of the name and content as bytes in the charset, for each charset (JDK 11)', () => {
    const uploads = rows.filter(([kind]) => kind === 'upload');
    expect(uploads.length).toBe(9);
    const charsets: JavaCharset[] = ['UTF-8', 'ISO-8859-1', 'US-ASCII'];
    for (const [, name = '', content = '', charset, token] of uploads)
      expect(
        uploadToken(
          unescape(name),
          unescape(content),
          charsets.find((c) => c === charset)
        )
      ).toBe(token);
  });

  it('a custom PSICQUIC service’s: PSI- and the int product of the hashes, after the "/" (JDK 11)', () => {
    const services = rows.filter(([kind]) => kind === 'psicquic');
    expect(services.length).toBe(5);
    for (const [, name = '', address = '', token] of services)
      expect(psicquicRegistration(unescape(name), unescape(address)).token).toBe(token);
    expect(psicquicRegistration('placeholder', 'https://example.org/a').url).toBe(
      'https://example.org/a/'
    );
  });

  const recorded = (file: string) =>
    JSON.parse(readFileSync(new URL(`interactors-java/${file}`, FIXTURES), 'utf8')) as {
      request: { path: string; body: string };
      body: string;
    };
  const nameOf = (address: string) =>
    new URL(address, 'http://placeholder').searchParams.get('name') ?? '';

  it('are the tokens T002 recorded from the deployed service', () => {
    for (const file of [
      'upload-content-tuple.json',
      'upload-content-extended.json',
      'upload-content-psimitab.json',
    ]) {
      const r = recorded(file);
      expect(r.body).toContain(`"token":"${uploadToken(nameOf(r.request.path), r.request.body)}"`);
    }
    // The form and address uploads sent record-interactors-java.ts's tuple file.
    for (const file of ['upload-form-tuple.json', 'upload-url-tuple.json']) {
      const r = recorded(file);
      expect(r.body).toContain(`"token":"${uploadToken(nameOf(r.request.path), TUPLE)}"`);
    }
    const service = recorded('upload-psicquic-url.json');
    expect(service.body).toBe(
      `{"summary":{"token":"${psicquicRegistration(nameOf(service.request.path), service.request.body).token}","name":"placeholder-psicquic"}}`
    );
    expect(service.body).toContain('PSI--2033818852');
  });

  it('are the tokens of every upload in T019’s corpus', () => {
    const corpus = new URL('custom-interactors/', FIXTURES);
    let checked = 0;
    for (const file of readdirSync(corpus).filter((f) => f.endsWith('.java.json'))) {
      const name = file.slice(0, -'.java.json'.length);
      const java = JSON.parse(readFileSync(new URL(file, corpus), 'utf8')) as { body?: string };
      if (!java.body) continue;
      const content = readFileSync(new URL(`${name}.txt`, corpus), 'utf8');
      expect(java.body).toContain(`"token":"${uploadToken(`placeholder-${name}`, content)}"`);
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(20);
  });
});

describe("the store's state, as the service logs it at start-up", () => {
  it('says the store is unset, so every upload and token read is the 503', async () => {
    delete process.env['CUSTOM_INTERACTORS'];
    expect(await storeState()).toBe(
      'UNSET (set CUSTOM_INTERACTORS_DIR): uploads and token reads answer 503'
    );
  });

  it('says a store that is not a folder is missing', async () => {
    rmSync(store, { recursive: true });
    expect(await storeState()).toBe(
      `MISSING (${store} is not a folder): uploads and token reads answer 503`
    );
    writeFileSync(store, '');
    expect(await storeState()).toMatch(/^MISSING /);
  });

  it('counts the tokens a present store holds, and nothing else in it', async () => {
    expect(await storeState()).toBe('present, 0 tokens');
    writeFileSync(path.join(store, '0123456789abcdef0123456789abcdef.json'), '{}');
    writeFileSync(path.join(store, 'PSI--2033818852.json'), '{}');
    writeFileSync(path.join(store, '0123456789abcdef0123456789abcdef.bin'), '');
    writeFileSync(path.join(store, 'x.json.tmp'), '');
    writeFileSync(path.join(store, 'notes.json'), '');
    expect(await storeState()).toBe('present, 2 tokens');
  });

  it('says a folder it cannot list is unreadable', async () => {
    if (process.getuid?.() === 0) return; // root lists any folder
    chmodSync(store, 0o300);
    expect(await storeState()).toMatch(/^UNREADABLE /);
  });
});

describe('CUSTOM_INTERACTORS unset', () => {
  it('refuses every use of the store with the 503, in Java’s envelope', async () => {
    delete process.env['CUSTOM_INTERACTORS'];
    const refusals = [
      await refusal(readToken('24f1b76d30f02fb8a20cfef93cf2cded')),
      await refusal(storeUpload('placeholder', null, TUPLE, parse)),
      await refusal(storePsicquic('placeholder', 'https://example.org/psicquic')),
    ];
    for (const r of refusals) expect([r.status, r.reason]).toEqual([503, 'SERVICE_UNAVAILABLE']);
    const [first] = refusals;
    if (!first) throw new Error('no refusal');
    const request = { protocol: 'http', originalUrl: '/ContentService/interactors/token/x' };
    expect(javaError(request, first.status, first.reason, first.message).body).toBe(
      '{"code":503,"reason":"SERVICE_UNAVAILABLE","url":"http://localhost/ContentService/interactors/token/x","messages":["Custom interactors are not available on this service"],"targets":null}'
    );
  });

  it('naming a folder that is not there (a missing mount) is the 503 too, and no folder is made (declared: Java answers 200 without storing)', async () => {
    rmSync(store, { recursive: true });
    const statuses = [
      (await refusal(readToken('24f1b76d30f02fb8a20cfef93cf2cded'))).status,
      (await refusal(storeUpload('placeholder', null, TUPLE, parse))).status,
      (await refusal(storePsicquic('placeholder', 'https://example.org/psicquic'))).status,
    ];
    expect(statuses).toEqual([503, 503, 503]);
    expect(existsSync(store)).toBe(false);
    // A file where the folder should be.
    writeFileSync(store, '');
    expect((await refusal(storeUpload('placeholder', null, TUPLE, parse))).status).toBe(503);
  });
});

describe('a write the store cannot make', () => {
  it('is a failure, not a refusal (declared: Java logs it and answers 200 with a token nothing holds)', async () => {
    // Root writes whatever the mode says.
    if (process.getuid?.() === 0) return;
    chmodSync(store, 0o500);
    await expect(storeUpload('placeholder', null, TUPLE, parse)).rejects.toMatchObject({
      code: 'EACCES',
    });
    await expect(
      storePsicquic('placeholder', 'https://example.org/psicquic')
    ).rejects.toMatchObject({ code: 'EACCES' });
  });
});

describe('a write the folder vanishes under', () => {
  it('is the 503, as a missing folder is, whether the folder is gone or no longer a folder', async () => {
    for (const code of ['ENOENT', 'ENOTDIR']) {
      failing.writeFile = code;
      expect((await refusal(storeUpload('placeholder', null, TUPLE, parse))).status).toBe(503);
      expect((await refusal(storePsicquic('', 'https://example.org/a'))).status).toBe(503);
    }
  });
});

describe('an upload', () => {
  it('in any script, its name and identifiers included, is read back as it was stored', async () => {
    const content = '#ID_A\tID_B\nP04637-é\tQ14204-ü\nP04637-é\t受体-1\n';
    const stored = await storeUpload('placeholder-ñ', 'données.txt', content, parse);
    expect(await readToken(uploadToken('placeholder-ñ', content))).toEqual(stored);
  });

  it('is stored under its token, and read back as it was parsed', async () => {
    const content = readFileSync(
      new URL('custom-interactors/extended-alias-collision.txt', FIXTURES),
      'utf8'
    );
    const parsed = parse(content);
    const stored = await storeUpload('placeholder', null, content, parse);
    const token = uploadToken('placeholder', content);
    expect(readdirSync(store)).toEqual([`${token}.json`]);
    expect(await readToken(token)).toEqual(stored);
    expect(stored).toEqual({
      kind: 'pairs',
      summary: {
        token,
        interactors: parsed.interactors,
        interactions: parsed.interactions,
        name: 'placeholder',
      },
      warnings: parsed.warnings,
      pairs: parsed.pairs,
      byIdentifier: parsed.byIdentifier,
    });
    // On disk as contracts/token-store.md has it.
    const json = JSON.parse(readFileSync(path.join(store, `${token}.json`), 'utf8')) as {
      format: number;
      summary: Record<string, unknown>;
      byIdentifier: Record<string, number[]>;
    };
    expect(json.format).toBe(1);
    expect(Object.keys(json.summary)).toEqual([
      'token',
      'interactors',
      'interactions',
      'fileName',
      'name',
    ]);
    expect(Object.keys(json.byIdentifier).sort()).toEqual([...parsed.byIdentifier.keys()].sort());
  });

  it('when uploaded again, is the stored set, not parsed again, its first file name kept', async () => {
    let parses = 0;
    const counting = (content: string) => {
      parses += 1;
      return parse(content);
    };
    const first = await storeUpload('placeholder', null, TUPLE, counting);
    const again = await storeUpload('placeholder', 'placeholder.txt', TUPLE, counting);
    expect(parses).toBe(1);
    expect(again).toEqual(first);
    expect(again.summary.fileName).toBeUndefined();
    // Another name is another token, parsed as its own.
    await storeUpload('placeholder-2', 'placeholder.txt', TUPLE, counting);
    expect(parses).toBe(2);
  });

  it('stored by two requests at once, is the one copy kept, for both', async () => {
    const token = uploadToken('placeholder', TUPLE);
    let raced = 0;
    for (let round = 0; round < 20; round += 1) {
      rmSync(path.join(store, `${token}.json`), { force: true });
      let parses = 0;
      // Each parse its own warning, so the two copies differ.
      const parsing = (content: string): ParsedUpload => {
        parses += 1;
        return { ...parse(content), warnings: [`placeholder ${String(parses)}`] };
      };
      const answers = await Promise.all([
        storeUpload('placeholder', null, TUPLE, parsing),
        storeUpload('placeholder', null, TUPLE, parsing),
      ]);
      if (parses === 2) raced += 1;
      const kept = await readToken(token);
      for (const answer of answers) expect(answer).toEqual(kept);
    }
    // Both parsed, and so both wrote, in some round at least.
    expect(raced).toBeGreaterThan(0);
  });

  it('refused by the parser, stores nothing', async () => {
    const refusing = (): ParsedUpload => {
      throw new Error('refused');
    };
    await expect(storeUpload('placeholder', null, 'x', refusing)).rejects.toThrow('refused');
    expect(readdirSync(store)).toEqual([]);
  });

  it('keeps identifiers of any form, `__proto__` and numbers included, in their set’s order', async () => {
    const pair = (idA: string, idB: string) => ({
      idA,
      aliasA: null,
      idB,
      aliasB: null,
      confidence: 1,
      evidence: [],
    });
    const parsed: ParsedUpload = {
      interactors: 3,
      interactions: 2,
      warnings: [],
      pairs: [pair('__proto__', '12345'), pair('12345', 'constructor')],
      byIdentifier: new Map([
        ['__proto__', [0]],
        ['12345', [1, 0]],
        ['constructor', [1]],
      ]),
    };
    await storeUpload('placeholder', null, 'odd', () => parsed);
    const read = await readToken(uploadToken('placeholder', 'odd'));
    expect(read?.kind === 'pairs' ? read.byIdentifier : null).toEqual(parsed.byIdentifier);
  });
});

describe('an upload’s file, written in pieces', () => {
  it('is the JSON the format has, as one string would have written it', async () => {
    const content = readFileSync(
      new URL('custom-interactors/extended-alias-collision.txt', FIXTURES),
      'utf8'
    );
    const stored = await storeUpload('placeholder', 'données.txt', content, parse);
    const text = readFileSync(path.join(store, `${stored.summary.token}.json`), 'utf8');
    const { token, interactors, interactions, fileName, name } = stored.summary;
    expect(text).toBe(
      JSON.stringify({
        format: 1,
        kind: 'pairs',
        summary: { token, interactors, interactions, fileName, name },
        warnings: stored.warnings,
        pairs: stored.pairs,
        byIdentifier: Object.fromEntries(stored.byIdentifier),
      })
    );
  });

  it('writes a file a megabyte at a time, never the whole as one string (T023 review)', async () => {
    const lines = ['#ID_A\tID_B'];
    for (let i = 0; i < 60_000; i += 1) lines.push(`A${String(i % 100)}\tB${String(i)}`);
    const content = `${lines.join('\n')}\n`;
    const from = vi.spyOn(Buffer, 'from');
    try {
      const kept = await storeUpload('placeholder', null, content, parse);
      const size = statSync(path.join(store, `${kept.summary.token}.json`)).size;
      expect(size).toBeGreaterThan(5_000_000);
      const longest = Math.max(
        ...from.mock.calls.map(([text]) => (typeof text === 'string' ? text.length : 0))
      );
      expect(longest).toBeGreaterThan(1 << 20);
      expect(longest).toBeLessThan(2 << 20);
    } finally {
      from.mockRestore();
    }
  });

  it('past the bound node reads a file within, is the 413, and nothing is kept', async () => {
    const bound = storeLimits.maxStoredBytes;
    // Large enough to be written in more than one piece.
    const lines = ['#ID_A\tID_B'];
    for (let i = 0; i < 20_000; i += 1) lines.push(`A${String(i % 100)}\tB${String(i)}`);
    const content = `${lines.join('\n')}\n`;
    try {
      storeLimits.maxStoredBytes = 1_500_000;
      const refused = await refusal(storeUpload('placeholder', null, content, parse));
      expect(refused).toMatchObject({ status: 413, reason: 'PAYLOAD_TOO_LARGE' });
      expect(readdirSync(store)).toEqual([]);
      storeLimits.maxStoredBytes = 3_000_000;
      const kept = await storeUpload('placeholder', null, content, parse);
      expect(statSync(path.join(store, `${kept.summary.token}.json`)).size).toBeGreaterThan(
        1_500_000
      );
    } finally {
      storeLimits.maxStoredBytes = bound;
    }
  });
});

describe('a score', () => {
  const pair = (confidence: number) => ({
    idA: 'P1',
    aliasA: null,
    idB: 'P2',
    aliasB: null,
    confidence,
    evidence: [],
  });

  it('is kept whatever the double: NaN, ±Infinity and -0.0 as Jackson and Double.toString write them', async () => {
    const scores = [NaN, Infinity, -Infinity, -0, 0, 0.45, 5e-324, Number.MAX_VALUE];
    const parsed: ParsedUpload = {
      interactors: 2,
      interactions: scores.length,
      warnings: [],
      pairs: scores.map(pair),
      byIdentifier: new Map([['P1', scores.map((_, i) => i)]]),
    };
    await storeUpload('placeholder', null, 'scores', () => parsed);
    const token = uploadToken('placeholder', 'scores');
    const read = await readToken(token);
    const kept = read?.kind === 'pairs' ? read.pairs.map((p) => p.confidence) : [];
    expect(kept.length).toBe(scores.length);
    kept.forEach((score, i) => {
      expect(Object.is(score, scores[i])).toBe(true);
    });
    const onDisk = JSON.parse(readFileSync(path.join(store, `${token}.json`), 'utf8')) as {
      pairs: { confidence: unknown }[];
    };
    expect(onDisk.pairs.map((p) => p.confidence)).toEqual([
      'NaN',
      'Infinity',
      '-Infinity',
      '-0.0',
      0,
      0.45,
      5e-324,
      Number.MAX_VALUE,
    ]);
  });

  it('of NaN in an upload, as T019’s corpus has Java store it, is read back NaN', async () => {
    const content = readFileSync(
      new URL('custom-interactors/extended-nan-duplicate.txt', FIXTURES),
      'utf8'
    );
    const java = JSON.parse(
      readFileSync(new URL('custom-interactors/extended-nan-duplicate.java.json', FIXTURES), 'utf8')
    ) as { store: Record<string, { score: string }[]> };
    const stored = await storeUpload('placeholder', null, content, parse);
    const read = await readToken(stored.summary.token);
    expect(read).toEqual(stored);
    if (read?.kind !== 'pairs') throw new Error('not an upload');
    for (const [identifier, pairs] of Object.entries(java.store))
      expect(
        (read.byIdentifier.get(identifier) ?? []).map((i) => String(read.pairs[i]?.confidence))
      ).toEqual(pairs.map((p) => p.score));
  });

  it('written by Jackson as the number -0.0 is negative zero; any other text is a failure', async () => {
    const T = '00000000000000000000000000000000';
    const file = (confidence: string) =>
      writeFileSync(
        path.join(store, `${T}.json`),
        `{"format":1,"kind":"pairs","summary":{"token":"${T}","name":"placeholder"},"warnings":[],"pairs":[{"idA":"P1","aliasA":null,"idB":"P2","aliasB":null,"confidence":${confidence},"evidence":[]}],"byIdentifier":{"P1":[0]}}`
      );
    file('-0.0');
    const read = await readToken(T);
    expect(Object.is(read?.kind === 'pairs' ? read.pairs[0]?.confidence : 0, -0)).toBe(true);
    rmSync(path.join(store, `${T}.json`));
    file('"nan"');
    await expect(readToken(T)).rejects.toThrow('a stored score is malformed');
  });
});

describe('a token', () => {
  it('names a file only when it is a token’s form', async () => {
    // A file of the right shape outside the store, and one inside under a name no token has.
    const escape = (token: string) =>
      JSON.stringify({
        format: 1,
        kind: 'psicquic',
        summary: { token, name: 'placeholder' },
        url: 'https://example.org/',
      });
    writeFileSync(path.join(scratch, 'outside.json'), escape('../outside'));
    writeFileSync(
      path.join(store, 'ABCDEF0123456789ABCDEF0123456789.json'),
      escape('ABCDEF0123456789ABCDEF0123456789')
    );
    mkdirSync(path.join(store, 'PSI-1'));
    writeFileSync(path.join(store, 'PSI-1', 'x.json'), escape('PSI-1/x'));
    for (const token of [
      '../outside',
      `${store}/../outside`,
      'PSI-1/x',
      'ABCDEF0123456789ABCDEF0123456789',
      'PSI-1\n',
      '',
    ])
      expect(await readToken(token)).toBeNull();
  });

  it('unknown is null; a known one is read', async () => {
    expect(await readToken('00000000000000000000000000000000')).toBeNull();
    expect(await readToken('PSI--2033818852')).toBeNull();
    await storePsicquic('placeholder-psicquic', 'http://127.0.0.1:41861/psicquic');
    expect(await readToken('PSI--2033818852')).toEqual({
      kind: 'psicquic',
      summary: { token: 'PSI--2033818852', name: 'placeholder-psicquic' },
      url: 'http://127.0.0.1:41861/psicquic/',
    });
  });

  it('whose file is malformed is a failure, not an unknown token', async () => {
    writeFileSync(path.join(store, '00000000000000000000000000000000.json'), '{"format":1');
    await expect(readToken('00000000000000000000000000000000')).rejects.toThrow();
  });

  const T = '00000000000000000000000000000000';
  const planted = () =>
    JSON.stringify({
      format: 1,
      kind: 'psicquic',
      summary: { token: T, name: 'placeholder' },
      url: 'https://example.org/',
    });

  it('whose file cannot be opened is unknown, as Java’s FileNotFoundException is', async () => {
    // A name too long for the file system.
    expect(await readToken(`PSI-${'0'.repeat(300)}`)).toBeNull();
    expect(await readToken(`PSI--${'9'.repeat(300)}`)).toBeNull();
    // A folder at the token's name.
    mkdirSync(path.join(store, `${T}.json`));
    expect(await readToken(T)).toBeNull();
    rmSync(path.join(store, `${T}.json`), { recursive: true });
    // Something in the way of the path (ENOTDIR), given by the open.
    writeFileSync(path.join(store, `${T}.json`), planted());
    failing.open = { name: `${T}.json`, code: 'ENOTDIR' };
    expect(await readToken(T)).toBeNull();
    failing.open = null;
    // A file it may not read (root reads whatever the mode says).
    if (process.getuid?.() !== 0) {
      chmodSync(path.join(store, `${T}.json`), 0o000);
      expect(await readToken(T)).toBeNull();
    }
  });

  it('whose file is a link is unknown: never followed, whether it leads anywhere or not', async () => {
    writeFileSync(path.join(scratch, 'outside.json'), planted());
    symlinkSync(path.join(scratch, 'outside.json'), path.join(store, `${T}.json`));
    expect(await readToken(T)).toBeNull();
    rmSync(path.join(store, `${T}.json`));
    symlinkSync(path.join(scratch, 'nowhere.json'), path.join(store, `${T}.json`));
    expect(await readToken(T)).toBeNull();
  });

  it('whose file is a socket is unknown, never waited on', async () => {
    const socket = createServer();
    await new Promise<void>((resolve) => socket.listen(path.join(store, `${T}.json`), resolve));
    try {
      expect(await readToken(T)).toBeNull();
    } finally {
      await new Promise((resolve) => socket.close(resolve));
    }
  });

  it('whose file is a pipe is unknown, never waited on', async () => {
    execFileSync('mkfifo', [path.join(store, `${T}.json`)]);
    expect(await readToken(T)).toBeNull();
  });

  it('whose file fails to open for any other reason is a failure, not an unknown token', async () => {
    writeFileSync(path.join(store, `${T}.json`), planted());
    failing.open = { name: `${T}.json`, code: 'EIO' };
    await expect(readToken(T)).rejects.toMatchObject({ code: 'EIO' });
  });
});

describe('a token’s name held by something else', () => {
  it('is a failure for a registration or an upload, never tried for ever', async () => {
    symlinkSync(path.join(scratch, 'nowhere.json'), path.join(store, 'PSI-0.json'));
    await expect(storePsicquic('', 'https://example.org/a')).rejects.toThrow(
      "PSI-0: its name is held by something that is not a token's file"
    );
    const token = uploadToken('placeholder', TUPLE);
    mkdirSync(path.join(store, `${token}.json`));
    await expect(storeUpload('placeholder', null, TUPLE, parse)).rejects.toThrow(
      "its name is held by something that is not a token's file"
    );
    // Nothing written aside is left.
    expect(readdirSync(store).sort()).toEqual([`${token}.json`, 'PSI-0.json']);
  });

  it('removed each time it is found, is written at most three times, then a failure', async () => {
    writeFileSync(
      path.join(store, 'PSI-0.json'),
      JSON.stringify({
        format: 1,
        kind: 'psicquic',
        summary: { token: 'PSI-0', name: '' },
        url: 'https://example.org/b/',
      })
    );
    failing.open = { name: 'PSI-0.json', code: 'ENOENT' };
    await expect(storePsicquic('', 'https://example.org/a')).rejects.toThrow(
      'PSI-0: removed each of 3 times it was found'
    );
  });
});

describe('a custom PSICQUIC service', () => {
  it('is written aside, then put in place, leaving nothing aside', async () => {
    await storePsicquic('placeholder', 'https://example.org/psicquic');
    expect(readdirSync(store)).toEqual([
      `${psicquicRegistration('placeholder', 'https://example.org/psicquic').token}.json`,
    ]);
  });

  it('registered again at the same address is answered with the name given, the file unchanged', async () => {
    // An empty name always gives PSI-0, whatever the address.
    await storePsicquic('', 'https://example.org/a');
    const before = readFileSync(path.join(store, 'PSI-0.json'), 'utf8');
    expect(await storePsicquic('', 'https://example.org/a/')).toEqual({
      kind: 'psicquic',
      summary: { token: 'PSI-0', name: '' },
      url: 'https://example.org/a/',
    });
    expect(readFileSync(path.join(store, 'PSI-0.json'), 'utf8')).toBe(before);
  });

  it('whose token names a different service is the 409, the other kept (declared: Java overwrites)', async () => {
    await storePsicquic('', 'https://example.org/a');
    const r = await refusal(storePsicquic('', 'https://example.org/b'));
    expect([r.status, r.reason]).toEqual([409, 'CONFLICT']);
    expect(r.message).toBe(
      'The token PSI-0 already names a different PSICQUIC service; register it under another name'
    );
    const read = await readToken('PSI-0');
    expect(read?.kind === 'psicquic' ? read.url : null).toBe('https://example.org/a/');
  });

  it('registered twice at once at different addresses under one token: one wins, the other is the 409', async () => {
    for (let round = 0; round < 20; round += 1) {
      rmSync(path.join(store, 'PSI-0.json'), { force: true });
      const results = await Promise.allSettled([
        storePsicquic('', 'https://example.org/a'),
        storePsicquic('', 'https://example.org/b'),
      ]);
      const won = results.filter((r) => r.status === 'fulfilled');
      expect(won.length).toBe(1);
      const read = await readToken('PSI-0');
      expect(read).toEqual(won[0]?.status === 'fulfilled' ? won[0].value : null);
    }
    expect(readdirSync(store)).toEqual(['PSI-0.json']);
  });
});

describe('what counts as a read, for the bound', () => {
  const LONG_AGO = new Date('2026-01-01T00:00:00Z');

  it('a token read and a re-upload are reads; a registration again is not, as Java writes over without reading', async () => {
    await storePsicquic('', 'https://example.org/a');
    await storeUpload('placeholder', null, TUPLE, parse);
    const service = path.join(store, 'PSI-0.json');
    const upload = path.join(store, `${uploadToken('placeholder', TUPLE)}.json`);
    for (const file of [service, upload]) setRead(file, LONG_AGO);

    await storePsicquic('', 'https://example.org/a');
    expect(lastRead(service)).toBe(LONG_AGO.getTime());
    // Nor may the kernel count it: the file is read with O_NOATIME.
    expect(readPlainly.has(inode(statSync(service)))).toBe(false);
    await readToken('PSI-0');
    expect(lastRead(service)).toBeGreaterThan(Date.now() - 60_000);

    await storeUpload('placeholder', null, TUPLE, parse);
    expect(lastRead(upload)).toBeGreaterThan(Date.now() - 60_000);
    expect(statSync(upload).mtime).toEqual(LONG_AGO);
  });

  it('a token read at the same time as registrations again still counts', async () => {
    await storePsicquic('', 'https://example.org/a');
    const service = path.join(store, 'PSI-0.json');
    // The read started a little later each round, to land within a registration's own read.
    for (let round = 0; round < 60; round += 1) {
      setRead(service, LONG_AGO);
      const later = new Promise((resolve) => setTimeout(resolve, (round % 6) / 2));
      await Promise.all([
        storePsicquic('', 'https://example.org/a'),
        later.then(() => readToken('PSI-0')),
        storePsicquic('', 'https://example.org/a'),
      ]);
      expect(lastRead(service)).toBeGreaterThan(Date.now() - 60_000);
    }
  });

  it('a file whose time cannot be set (another user’s) is read all the same, noted in the log once', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await storePsicquic('', 'https://example.org/a');
    failing.utimes = 'EPERM';
    expect(await readToken('PSI-0')).not.toBeNull();
    expect(await readToken('PSI-0')).not.toBeNull();
    expect(errors.mock.calls).toEqual([
      [
        "Custom interactors: the access time of a token's file could not be set (EPERM); the mount's own stands, as Java's does",
      ],
    ]);
  });
});

describe('a registration again of another user’s file', () => {
  it('which may not be read without moving its time (O_NOATIME refused), is read all the same', async () => {
    await storePsicquic('placeholder', 'https://example.org/a');
    const { token } = psicquicRegistration('placeholder', 'https://example.org/a');
    failing.open = { name: `${token}.json`, code: 'EPERM', noAtime: true };
    await expect(storePsicquic('placeholder', 'https://example.org/a')).resolves.toBeDefined();
    // A read, which never asks for O_NOATIME, is untouched by the fault.
    expect(await readToken(token)).not.toBeNull();
  });
});

describe('the bound, as Java’s checker applies it', () => {
  const NOW = Date.parse('2026-11-29T12:00:00Z');
  const DAY = 86_400_000;
  /** Past this, the checker removes: WebConfig's 2.5 GB cap less its 500 MB threshold. */
  const LIMIT = 2_684_354_560 - 524_288_000;

  /** A sparse file of the size, last read `days` ago and changed at NOW, so a check by change time fails. */
  function file(name: string, size: number, days: number) {
    const at = path.join(store, name);
    writeFileSync(at, '');
    truncateSync(at, size);
    setRead(at, new Date(NOW - days * DAY), new Date(NOW));
  }
  const hex = (n: number) => String(n).repeat(32).slice(0, 32);
  const left = () => readdirSync(store).sort();

  it('removes nothing at the limit, however old', async () => {
    file(`${hex(1)}.json`, 1_000_000_000, 30);
    file(`${hex(2)}.json`, LIMIT - 1_000_000_000, 30);
    expect(await checkStore(store, NOW)).toEqual([]);
  });

  it('past it, removes those not read for a week, least recently read first, until within', async () => {
    file(`${hex(1)}.json`, 1_000_000_000, 9);
    file(`${hex(2)}.json`, 1_000_000_000, 10);
    file('PSI-0.json', 160_066_561, 8);
    file(`${hex(3)}.json`, 0, 11);
    expect(await checkStore(store, NOW)).toEqual([`${hex(3)}.json`, `${hex(2)}.json`]);
    expect(left()).toEqual([`${hex(1)}.json`, 'PSI-0.json']);
  });

  it('keeps what was read within the week, however full', async () => {
    file(`${hex(1)}.json`, 2_000_000_000, 6);
    // Read exactly a week ago: Java removes a file only when now is after read + ttl.
    file(`${hex(2)}.json`, 1_000_000_000, 7);
    expect(await checkStore(store, NOW)).toEqual([]);
    expect(await checkStore(store, NOW + 1)).toEqual([`${hex(2)}.json`]);
  });

  it('counts every file, Java’s `.bin` among them, but removes only the store’s own', async () => {
    file('notes.txt', 3_000_000_000, 30);
    file(`${hex(1)}.bin`, 10, 30);
    file(`${hex(1)}.json`, 10, 20);
    expect(await checkStore(store, NOW)).toEqual([`${hex(1)}.bin`, `${hex(1)}.json`]);
    expect(left()).toEqual(['notes.txt']);
  });

  it('removes a writer’s file left for an hour, whatever the size', async () => {
    const old = new Date(NOW - 2 * 3_600_000);
    // By when it was last changed, not read: the young one read long ago, the old one just now.
    file(`${hex(1)}.0000.tmp`, 10, 0);
    setRead(path.join(store, `${hex(1)}.0000.tmp`), old, new Date(NOW));
    file(`${hex(2)}.0000.tmp`, 10, 0);
    setRead(path.join(store, `${hex(2)}.0000.tmp`), new Date(NOW), old);
    expect(await checkStore(store, NOW)).toEqual([`${hex(2)}.0000.tmp`]);
  });

  it('passes over a file it cannot remove, noting it, and goes on to the next', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    file(`${hex(1)}.json`, LIMIT, 10);
    file(`${hex(2)}.json`, 10, 9);
    failing.rm = { name: `${hex(1)}.json`, code: 'EBUSY' };
    expect(await checkStore(store, NOW)).toEqual([`${hex(2)}.json`]);
    expect(left()).toEqual([`${hex(1)}.json`]);
    expect(errors).toHaveBeenCalledWith(
      `Custom interactors: ${hex(1)}.json could not be removed (EBUSY)`
    );
  });

  it('notes each file it cannot remove at most once an hour, however the notes take turns, and again after', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    file(`${hex(3)}.json`, LIMIT, 10);
    file(`${hex(4)}.json`, 10, 9);
    const real = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(real);
    failing.rm = { name: '.json', code: 'EACCES' };
    for (let pass = 0; pass < 5; pass += 1) await checkStore(store, NOW);
    const notes = () => errors.mock.calls.filter(([m]) => String(m).includes('(EACCES)')).length;
    expect(notes()).toBe(2);
    clock.mockReturnValue(real + 3_600_000);
    await checkStore(store, NOW);
    expect(notes()).toBe(4);
  });

  it('never runs two passes at once', async () => {
    let active = 0;
    let most = 0;
    let passes = 0;
    const stop = watchStore(1, async () => {
      active += 1;
      passes += 1;
      most = Math.max(most, active);
      await new Promise((resolve) => setTimeout(resolve, 30));
      active -= 1;
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 200));
    } finally {
      stop();
    }
    expect(passes).toBeGreaterThan(1);
    expect(most).toBe(1);
  });

  it('notes a pass that fails, and tries again at the next', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let passes = 0;
    const stop = watchStore(5, () => {
      passes += 1;
      return Promise.reject(new Error('placeholder failure'));
    });
    try {
      const deadline = Date.now() + 5_000;
      while (passes < 3 && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 5));
    } finally {
      stop();
    }
    expect(passes).toBeGreaterThanOrEqual(3);
    expect(errors).toHaveBeenCalledWith(
      "Custom interactors: the store's check failed (placeholder failure)"
    );
  });

  it('is checked in the background while the store is set, at once and then every interval', async () => {
    file(`${hex(1)}.json`, LIMIT + 1, 30);
    // A file last read 30 days before the real now.
    const read = new Date(Date.now() - 30 * DAY);
    setRead(path.join(store, `${hex(1)}.json`), read);
    const stop = watchStore(10);
    try {
      const deadline = Date.now() + 5_000;
      while (existsSync(path.join(store, `${hex(1)}.json`)) && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 10));
      expect(left()).toEqual([]);
    } finally {
      stop();
    }
  });
});

describe("T023's second review: room reserved in the store", () => {
  afterEach(() => {
    delete process.env['CUSTOM_INTERACTORS_MAX_BYTES'];
  });

  it('is reserved one writer at a time, so two never take the same room', async () => {
    process.env['CUSTOM_INTERACTORS_MAX_BYTES'] = '1000';
    // 600 of the 1,000 held by a file read a minute ago: each writer's 700 needs it removed.
    const held = path.join(store, `${'a'.repeat(32)}.json`);
    writeFileSync(held, 'x'.repeat(600));
    const minuteAgo = new Date(Date.now() - 60_000);
    setRead(held, minuteAgo);
    const [first, second] = await Promise.all([reserveRoom(null), reserveRoom(null)]);
    // Both look at the store at once: one removes the file and takes its room, the other finds none.
    const grown = await Promise.allSettled([first.grow(700), second.grow(700)]);
    expect(existsSync(held)).toBe(false);
    expect(grown.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(grown.find((one) => one.status === 'fulfilled')).toMatchObject({ value: 700 });
    expect(grown.find((one) => one.status === 'rejected')).toMatchObject({
      reason: { status: 503 },
    });
    await first.release(0);
    await second.release(0);
    expect(reservedNow()).toBe(0);
  });

  it('leaves a writer’s file aside out of the measure, being in its reservation', async () => {
    process.env['CUSTOM_INTERACTORS_MAX_BYTES'] = '1000';
    const writer = await reserveRoom('w.tmp');
    expect(await writer.grow(900)).toBe(900);
    writeFileSync(path.join(store, 'w.tmp'), 'x'.repeat(900));
    // Measured afresh: the 900 on disk are the 900 reserved, not 900 more.
    await checkStore(store);
    const other = await reserveRoom(null);
    expect(await other.grow(100)).toBe(100);
    await writer.release(0);
    await other.release(0);
  });
});

describe("T023's third review: room reserved in the store", () => {
  afterEach(() => {
    delete process.env['CUSTOM_INTERACTORS_MAX_BYTES'];
  });

  it('gives back room a writer was given up while it was being made', async () => {
    process.env['CUSTOM_INTERACTORS_MAX_BYTES'] = '1000';
    const held = path.join(store, `${'a'.repeat(32)}.json`);
    writeFileSync(held, 'x'.repeat(600));
    const writer = await reserveRoom(null);
    // The writer is given up while the store removes a file to make its room.
    failing.duringRm = () => {
      // Not awaited: the release waits its turn behind this grow.
      void writer.release(0);
    };
    await writer.grow(700);
    expect(existsSync(held)).toBe(false);
    expect(reservedNow()).toBe(0);
  });

  it('neither counts twice nor removes a file a writer under way has put in place', async () => {
    process.env['CUSTOM_INTERACTORS_MAX_BYTES'] = '1000';
    const writer = await reserveRoom('w.tmp');
    expect(await writer.grow(400)).toBe(400);
    // The writer's file, written aside and linked into place, read longest ago.
    const aside = path.join(store, 'w.tmp');
    const linked = path.join(store, `${'a'.repeat(32)}.json`);
    writeFileSync(aside, 'x'.repeat(400));
    execFileSync('ln', [aside, linked]);
    const twoMinutesAgo = new Date(Date.now() - 120_000);
    setRead(linked, twoMinutesAgo);
    const other = path.join(store, `${'b'.repeat(32)}.json`);
    writeFileSync(other, 'x'.repeat(300));
    // The store's check passes meanwhile, measuring what is on disk.
    await checkStore(store);
    // 400 reserved and 300 besides: room for 300 more, nothing removed for it.
    const next = await reserveRoom(null);
    expect(await next.grow(300)).toBe(300);
    expect(existsSync(linked)).toBe(true);
    expect(existsSync(other)).toBe(true);
    await writer.release(0);
    await next.release(0);
  });

  it('neither counts twice nor removes a registration’s file until its writer is done', async () => {
    const address = 'https://example.org/p';
    await storePsicquic('p', address);
    const registered = path.join(store, `${psicquicRegistration('p', address).token}.json`);
    const size = statSync(registered).size;
    rmSync(registered);
    const other = path.join(store, `${'b'.repeat(32)}.json`);
    writeFileSync(other, 'x'.repeat(850));
    const minuteAgo = new Date(Date.now() - 60_000);
    setRead(other, minuteAgo);
    process.env['CUSTOM_INTERACTORS_MAX_BYTES'] = String(850 + size + 10);
    await checkStore(store);
    const next = await reserveRoom(null);
    let grown: Promise<number> | undefined;
    await storePsicquic('p', address, {
      // Once its file is in place, before the writer is done: room for 11
      // more, one byte past what is free, so the store is listed and must
      // remove something -- never the registration's file, though it is now
      // the least recently read, and never counted twice.
      wrote: () => {
        const twoMinutesAgo = new Date(Date.now() - 120_000);
        setRead(registered, twoMinutesAgo);
        grown = next.grow(11);
      },
    });
    expect(await grown).toBe(11);
    await next.release(0);
    expect(existsSync(registered)).toBe(true);
    expect(existsSync(other)).toBe(false);
  });

  it('removes nothing before a writer asks for room', async () => {
    process.env['CUSTOM_INTERACTORS_MAX_BYTES'] = '600';
    const held = path.join(store, `${'a'.repeat(32)}.json`);
    writeFileSync(held, 'x'.repeat(600));
    // At the cap exactly: a writer that writes nothing takes nothing.
    const writer = await reserveRoom(null);
    await writer.release(0);
    expect(existsSync(held)).toBe(true);
  });
});

describe("T023's fifth review: a writer that holds no room", () => {
  afterEach(() => {
    delete process.env['CUSTOM_INTERACTORS_MAX_BYTES'];
  });

  it('is released without waiting behind the store’s queue', async () => {
    process.env['CUSTOM_INTERACTORS_MAX_BYTES'] = '1000';
    const held = path.join(store, `${'a'.repeat(32)}.json`);
    writeFileSync(held, 'x'.repeat(600));
    // Another writer holds the queue while a file is removed to make its room.
    let reached: () => void = () => undefined;
    const removing = new Promise<void>((resolve) => (reached = resolve));
    let unblock: () => void = () => undefined;
    const blocked = new Promise<void>((resolve) => (unblock = resolve));
    failing.duringRm = () => {
      failing.duringRm = null;
      reached();
      return blocked;
    };
    const busy = await reserveRoom(null);
    const growing = busy.grow(700);
    await removing;
    // A writer that asked for no room (a stored copy, a refusal) is done meanwhile.
    const idle = await reserveRoom('idle.tmp');
    writeFileSync(path.join(store, 'idle.tmp'), '');
    const released = await Promise.race([
      idle.release(0).then(() => 'released'),
      new Promise((resolve) => setTimeout(() => resolve('waiting'), 1_000)),
    ]);
    unblock();
    expect(released).toBe('released');
    expect(existsSync(path.join(store, 'idle.tmp'))).toBe(false);
    expect(await growing).toBe(700);
    await busy.release(0);
    expect(reservedNow()).toBe(0);
  });
});

describe("this spec's record of when a file was read", () => {
  const LONG_AGO = new Date(2020, 0, 1);
  const removals: [string, (file: string) => unknown][] = [
    ["the store's rm", async (file) => (await import('node:fs/promises')).rm(file)],
    ["a spec's rmSync", (file) => rmSync(file)],
  ];
  for (const [how, remove] of removals)
    it(`goes with a file removed by ${how}, not to the next file given its inode`, async () => {
      const old = path.join(store, 'old.json');
      writeFileSync(old, '');
      setRead(old, LONG_AGO);
      const was = inode(statSync(old));
      await remove(old);
      expect(readAt.has(was)).toBe(false);
      const fresh = path.join(store, 'fresh.json');
      writeFileSync(fresh, '');
      // Where the inode is given again (at once, on ext4), the new file would
      // otherwise have been read in 2020.
      expect(lastRead(fresh)).toBeGreaterThan(LONG_AGO.getTime());
    });

  it('stays while another link to the file is left', async () => {
    const file = path.join(store, 'held.json');
    writeFileSync(file, '');
    // Recorded only, so the kernel's own access time (now) is not the same.
    readAt.set(inode(statSync(file)), LONG_AGO.getTime());
    const other = path.join(store, 'other.json');
    const { link, rm } = await import('node:fs/promises');
    await link(file, other);
    await rm(file);
    expect(lastRead(other)).toBe(LONG_AGO.getTime());
  });
});
