// @vitest-environment node
//
// The custom interactors' token store (spec 033 T020, research R5). The
// tokens are checked against Java's own: fixtures/custom-interactors-tokens.tsv
// (written by fixtures/TokenProbe.java on JDK 11), T002's recorded uploads and
// registration, and T019's corpus. The bound is checked with Java's own
// figures, on sparse files, which take no room on the disk.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { javaError } from './answers.ts';
import { type ParsedUpload, parseUpload } from './custom-interactors-parse.ts';
import {
  type JavaCharset,
  StoreRefusal,
  checkStore,
  psicquicRegistration,
  readToken,
  storePsicquic,
  storeUpload,
  uploadToken,
  watchStore,
} from './custom-interactors-store.ts';
import type { Ontology } from './psicquic-score.ts';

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
afterEach(() => {
  delete process.env['CUSTOM_INTERACTORS'];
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
});

describe('an upload', () => {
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
    for (const file of [service, upload]) utimesSync(file, LONG_AGO, LONG_AGO);

    await storePsicquic('', 'https://example.org/a');
    expect(statSync(service).atime).toEqual(LONG_AGO);
    await readToken('PSI-0');
    expect(statSync(service).atimeMs).toBeGreaterThan(Date.now() - 60_000);

    await storeUpload('placeholder', null, TUPLE, parse);
    expect(statSync(upload).atimeMs).toBeGreaterThan(Date.now() - 60_000);
    expect(statSync(upload).mtime).toEqual(LONG_AGO);
  });
});

describe('the bound, as Java’s checker applies it', () => {
  const NOW = Date.parse('2026-11-29T12:00:00Z');
  const DAY = 86_400_000;
  /** Past this, the checker removes: WebConfig's 2.5 GB cap less its 500 MB threshold. */
  const LIMIT = 2_684_354_560 - 524_288_000;

  /** A sparse file of the size, last read `days` ago. */
  function file(name: string, size: number, days: number) {
    const at = path.join(store, name);
    writeFileSync(at, '');
    truncateSync(at, size);
    const read = new Date(NOW - days * DAY);
    utimesSync(at, read, read);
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
    file(`${hex(1)}.0000.tmp`, 10, 0);
    const old = new Date(NOW - 2 * 3_600_000);
    file(`${hex(2)}.0000.tmp`, 10, 0);
    utimesSync(path.join(store, `${hex(2)}.0000.tmp`), old, old);
    expect(await checkStore(store, NOW)).toEqual([`${hex(2)}.0000.tmp`]);
  });

  it('is checked in the background while the store is set, at once and then every interval', async () => {
    file(`${hex(1)}.json`, LIMIT + 1, 30);
    // A file last read 30 days before the real now.
    const read = new Date(Date.now() - 30 * DAY);
    utimesSync(path.join(store, `${hex(1)}.json`), read, read);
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
