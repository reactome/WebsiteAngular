// @vitest-environment node
/**
 * Check C27 (spec 031 T007): the ORCID fixtures, recordings, stub and specs
 * name only placeholder people. Every ORCID iD in them is on
 * placeholders.ts's list, and every name they give a person is a
 * placeholder's ("Placeholder" in it). The list itself holds only ORCID's
 * fictitious example and iDs outside ORCID's ranges, each with a valid
 * check digit.
 *
 * Not covered: the site's hash-named recordings (e2e/har), whose people
 * tools/har-check/people.spec.ts holds to placeholders, iDs included; an
 * ORCID recording goes under a name or folder beginning `orcid`. An iD written without its
 * hyphens or split across lines is not found.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLACEHOLDERS } from './placeholders.ts';

const ROOT = path.join(import.meta.dirname, '..', '..');
/** An iD, the check character either case, wherever it sits (`%2F0000-…`, `_0000-…`). */
const ORCID_ID = /(?<!\d)\d{4}-\d{4}-\d{4}-\d{3}[\dXx](?![\dA-Za-z])/g;
const ALLOWED = new Set(PLACEHOLDERS.map((one) => one.orcid));
const PLACEHOLDER = /\bPlaceholder\b/;

/** ORCID's example researcher (fictitious), the one iD inside ORCID's ranges. */
const ORCID_EXAMPLE = '0000-0002-1825-0097';

/** ISO 7064 11,2, as ORCID computes its check digit. */
function checkDigit(digits: string): string {
  let total = 0;
  for (const digit of digits) total = (total + Number(digit)) * 2;
  const result = (12 - (total % 11)) % 11;
  return result === 10 ? 'X' : String(result);
}

/** The files C27 covers, relative to the repository. */
function covered(root = ROOT): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? entry.name === 'node_modules'
          ? []
          : walk(path.join(dir, entry.name))
        : [path.join(dir, entry.name)]
    );
  /** A path with a folder or file below `dir` beginning `orcid`. */
  const orcidBelow = (dir: string) =>
    walk(dir).filter((file) =>
      path
        .relative(dir, file)
        .split(path.sep)
        .some((part) => /^orcid/i.test(part))
    );
  return [
    ...orcidBelow('tools/content-node/fixtures'),
    ...orcidBelow('e2e'),
    ...walk('tools/orcid-stub'),
    ...walk('tools/content-node').filter((file) =>
      /^(orcid|sessions)[^/]*\.ts$/.test(path.basename(file))
    ),
  ];
}

/** A key that holds a person's name, as the site's data and ORCID's records give one. */
const NAME_KEY =
  /^(name|displayName|firstname|surname|givenName|familyName|given-names|family-name|credit-name|other-name)$/i;

/** Every name a JSON document gives a person, `{"value": …}` wrappers (ORCID's) included. */
function jsonNames(value: unknown, key = ''): string[] {
  if (typeof value === 'string') return NAME_KEY.test(key) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap((one) => jsonNames(one, key));
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([name, one]) =>
      jsonNames(one, name === 'value' && NAME_KEY.test(key) ? key : name)
    );
  return [];
}

/**
 * A Playwright role's options, `getByRole('button', { name: 'Cancel' })`:
 * there `name` is the control's accessible name, not a person's.
 */
const ROLE_OPTIONS = /\bgetByRole\(\s*(['"`])[^'"`]+\1\s*,\s*\{[^}]*\}/g;

/** Every quoted name code gives a person, under one of the keys above. */
function codeNames(text: string): string[] {
  const quoted =
    /\b(name|displayName|firstname|surname|givenName|familyName)\s*:\s*(['"`])([^'"`]+)\2/g;
  return [...text.replace(ROLE_OPTIONS, '').matchAll(quoted)].map((match) => match[3] ?? '');
}

/** What C27 refuses in one file's text: iDs not on the list, names not a placeholder's. */
function problems(file: string, text: string): string[] {
  const ids = [...text.matchAll(ORCID_ID)]
    .map((match) => match[0])
    .filter((id) => !ALLOWED.has(id.toUpperCase()))
    .map((id) => `${file}: iD ${id}`);
  let people: string[];
  try {
    people = file.endsWith('.json') ? jsonNames(JSON.parse(text) as unknown) : codeNames(text);
  } catch {
    people = codeNames(text);
  }
  return [
    ...ids,
    ...people.filter((name) => !PLACEHOLDER.test(name)).map((name) => `${file}: name ${name}`),
  ];
}

describe('C27: only placeholder people in the ORCID fixtures and tests', () => {
  it('covers the fixtures, the stub and the specs', () => {
    const files = covered();
    expect(files).toContain(path.join('tools', 'content-node', 'fixtures', 'orcid-persons.json'));
    expect(files).toContain(path.join('tools', 'orcid-stub', 'stub.ts'));
    expect(files).toContain(path.join('tools', 'content-node', 'orcid-client.spec.ts'));
    expect(files).toContain(path.join('tools', 'content-node', 'sessions.spec.ts'));
  });

  it('finds no iD off the list and no name that is not a placeholder', () => {
    const found = covered().flatMap((file) =>
      problems(file, readFileSync(path.join(ROOT, file), 'utf8'))
    );
    expect(found).toEqual([]);
  });

  // Joined here, so that this file holds no iD off the list, and no name, itself.
  const unlisted = ['0000', '0001', '2345', '678'].join('-');
  const someone = ['Doe', 'Jane'].join(', ');

  it.each([
    ['an iD off the list', 'x.ts', `const id = '${unlisted}9';`, `x.ts: iD ${unlisted}9`],
    ['one ending in a lowercase x', 'x.ts', `'${unlisted}x'`, `x.ts: iD ${unlisted}x`],
    ['one in an address', 'x.har', `orcid.org%2F${unlisted}9`, `x.har: iD ${unlisted}9`],
    [
      'a name in a fixture',
      'orcid-x.json',
      JSON.stringify({ persons: [{ displayName: someone }] }),
      `orcid-x.json: name ${someone}`,
    ],
    [
      "a name in ORCID's record",
      'orcid-x.json',
      JSON.stringify({ name: { 'given-names': { value: 'Jane' } } }),
      'orcid-x.json: name Jane',
    ],
    [
      'a name in a spec',
      'x.spec.ts',
      ['{ name', `'${someone}' }`].join(': '),
      `x.spec.ts: name ${someone}`,
    ],
  ])('refuses %s', (_, file, text, problem) => {
    expect(problems(file, text)).toEqual([problem]);
  });

  it("reads a control's accessible name as no person's, and a person's beside it all the same", () => {
    expect(
      problems('x.spec.ts', "page.getByRole('button', { name: 'Disconnect', exact: true })")
    ).toEqual([]);
    expect(
      problems(
        'x.spec.ts',
        ["page.getByRole('link', { name: 'Sign in' }); ({ name", `'${someone}' })`].join(': ')
      )
    ).toEqual([`x.spec.ts: name ${someone}`]);
  });

  it('accepts a listed iD in either case, and a placeholder name', () => {
    expect(problems('x.ts', "'0000-0000-0000-001x' { name: 'Placeholder, Jane' }")).toEqual([]);
  });

  it('finds an orcid folder under e2e, not only a file', () => {
    expect(
      ['e2e/orcid/a.json', 'e2e/har/orcid-x.har', 'e2e/har/abc.json'].map((file) =>
        file
          .split('/')
          .slice(1)
          .some((part) => /^orcid/i.test(part))
      )
    ).toEqual([true, true, false]);
  });

  it('lists only ORCID’s example and unissued iDs, each with a valid check digit', () => {
    for (const { orcid, name } of PLACEHOLDERS) {
      const digits = orcid.replaceAll('-', '');
      expect([orcid, checkDigit(digits.slice(0, 15))]).toEqual([orcid, digits.slice(15)]);
      expect([orcid, orcid === ORCID_EXAMPLE || orcid.startsWith('0000-0000-')]).toEqual([
        orcid,
        true,
      ]);
      expect(name).toMatch(PLACEHOLDER);
    }
  });
});
