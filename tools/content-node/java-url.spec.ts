// @vitest-environment node
//
// An address as the Java ContentService reads one it is given (spec 033
// T023): JDK 11's own answers in fixtures/java-urls.json, written by
// fixtures/UrlProbe.java on JDK 11 with the deployed service's commons-io.
// It stays in content-node beside what it reads, though java-url.ts moved to
// java-compat (spec 040 T040): its fixture was recorded from the
// ContentService's classes, and it checks content-node's javaUrlEncode too.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  JavaIllegalArgument,
  addressToFetch,
  fileNameOf,
  javaUrl,
  javaUrlDecode,
  registration,
} from '../java-compat/java-url.ts';
import { javaUrlEncode } from './psicquic-fetch.ts';

interface JavaRow {
  address: string;
  url: string;
  fileName: string;
  rewritten?: string;
  fetchable?: string;
  registered?: true | string;
}
const rows = JSON.parse(
  readFileSync(new URL('fixtures/java-urls.json', import.meta.url), 'utf8')
) as JavaRow[];

const MALFORMED = 'java.net.MalformedURLException';
const ILLEGAL = 'java.lang.IllegalArgumentException: ';

/** Java's row as node gives it: an exception as its class, or its message where an answer writes it. */
function nodeRow(address: string): JavaRow {
  const url = javaUrl(address);
  const row: JavaRow = { address, url: url ? url.file : MALFORMED, fileName: '' };
  try {
    row.fileName = fileNameOf(address);
  } catch (failure) {
    if (!(failure instanceof JavaIllegalArgument)) throw failure;
    row.fileName = `${ILLEGAL}${failure.message}`;
    return row;
  }
  try {
    row.rewritten = addressToFetch(address, row.fileName, javaUrlEncode);
    row.fetchable = javaUrl(row.rewritten) ? 'taken' : MALFORMED;
  } catch (failure) {
    if (!(failure instanceof JavaIllegalArgument)) throw failure;
    row.rewritten = `${ILLEGAL}${failure.message}`;
  }
  const registered = registration(address);
  row.registered =
    registered === 'taken'
      ? true
      : registered === 'unprocessable'
        ? 'IOException'
        : // Throwable.toString: the class alone when there is no message.
          `${registered.exception}${registered.illegal === null ? '' : `: ${registered.illegal}`}`;
  return row;
}

/** Java's row in the same terms: where only whether it threw matters, that alone. */
function javaRow(row: JavaRow): JavaRow {
  const threw = (text: string | undefined) => text?.startsWith(MALFORMED) ?? false;
  const out: JavaRow = { ...row, url: threw(row.url) ? MALFORMED : row.url };
  if (row.fetchable !== undefined) out.fetchable = threw(row.fetchable) ? MALFORMED : 'taken';
  // Every other exception a registration meets is an IOException, the 422.
  if (
    row.registered !== undefined &&
    row.registered !== true &&
    !/^java\.lang\.(?:IllegalArgumentException|IndexOutOfBoundsException)(?::|$)/.test(
      row.registered
    )
  )
    out.registered = 'IOException';
  return out;
}

describe("JDK 11's reading of an address (UrlProbe)", () => {
  it('covers the forms an upload or a registration meets', () => {
    expect(rows.length).toBeGreaterThan(400);
    const kinds = (key: keyof JavaRow) =>
      new Set(rows.map((row) => String(row[key]).split(':')[0]));
    expect(kinds('url')).toContain(MALFORMED);
    expect(kinds('rewritten')).toContain('java.lang.IllegalArgumentException');
    expect(kinds('fileName')).toContain('java.lang.IllegalArgumentException');
    expect(kinds('registered')).toContain('java.lang.IllegalArgumentException');
    // ParseUtil.decode's, for a local file's path and an ftp address's user (T023's review).
    const registered = new Set(rows.map((row) => String(row.registered)));
    expect(registered).toContain('java.lang.IndexOutOfBoundsException');
    expect(registered).toContain(
      'java.lang.IllegalArgumentException: Error decoding percent encoded characters'
    );
  });

  it('is node’s, address by address', () => {
    const differ = rows.filter(
      (row) => JSON.stringify(nodeRow(row.address)) !== JSON.stringify(javaRow(row))
    );
    expect(differ.map((row) => [row, nodeRow(row.address)]).slice(0, 10)).toEqual([]);
  });
});

describe('the address an upload is fetched at', () => {
  it('has its file name encoded, a space %20, where it was not already', () => {
    const address = 'https://example.org/data/my file.txt';
    const fileName = fileNameOf(address);
    expect(fileName).toBe('my file.txt');
    expect(addressToFetch(address, fileName, javaUrlEncode)).toBe(
      'https://example.org/data/my%20file.txt'
    );
    expect(
      addressToFetch('https://example.org/my%20file.txt', 'my%20file.txt', javaUrlEncode)
    ).toBe('https://example.org/my%20file.txt');
  });

  it('reads an escape as URLDecoder does, refusing what it refuses', () => {
    expect(javaUrlDecode('a+b%C3%A9')).toBe('a bé');
    expect(() => javaUrlDecode('100%.txt')).toThrow(
      'URLDecoder: Illegal hex characters in escape (%) pattern - Error at index 0 in: ".t"'
    );
    expect(() => javaUrlDecode('a%')).toThrow('URLDecoder: Incomplete trailing escape (%) pattern');
  });
});
