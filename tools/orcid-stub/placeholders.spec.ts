// @vitest-environment node
/**
 * Check C27 (spec 031 T007): the ORCID fixtures, recordings, stub and specs
 * name only placeholder people. Every ORCID iD in them is on
 * placeholders.ts's list, and every name a JSON fixture gives a person is a
 * placeholder's. The list itself holds only ORCID's fictitious example and
 * iDs from the range ORCID never issues, each with a valid check digit.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLACEHOLDERS } from './placeholders.ts';

const ROOT = path.join(import.meta.dirname, '..', '..');
const ORCID_ID = /\b\d{4}-\d{4}-\d{4}-\d{3}[\dX]\b/g;
const ALLOWED = new Set(PLACEHOLDERS.map((one) => one.orcid));

/** ORCID's example researcher (fictitious), the one iD outside the unissued range. */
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
  const named = (dir: string, pattern: RegExp) =>
    walk(dir).filter((file) => pattern.test(path.basename(file)));
  return [
    ...named('tools/content-node/fixtures', /^orcid/),
    ...named('e2e', /^orcid/),
    ...named('tools/orcid-stub', /\.ts$/),
    ...named('tools/content-node', /^(orcid|sessions)[^/]*\.ts$/),
  ];
}

/** Every value a JSON document gives under a key naming a person's name. */
function names(value: unknown, key = ''): string[] {
  if (typeof value === 'string')
    return /^(name|displayName|firstname|surname|givenName|familyName)$/i.test(key) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap((one) => names(one, key));
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([name, one]) => names(one, name));
  return [];
}

/** What C27 refuses in one file's text: iDs not on the list, names not a placeholder's. */
function problems(file: string, text: string): string[] {
  const found = [...text.matchAll(ORCID_ID)]
    .map((match) => match[0])
    .filter((id) => !ALLOWED.has(id))
    .map((id) => `${file}: iD ${id}`);
  if (file.endsWith('.json')) {
    const people = names(JSON.parse(text) as unknown).filter(
      (name) => !/\bPlaceholder\b/.test(name) && !/^Event\b/.test(name)
    );
    found.push(...people.map((name) => `${file}: name ${name}`));
  }
  return found;
}

describe('C27: only placeholder people in the ORCID fixtures and tests', () => {
  it('covers the fixtures, the stub and the specs', () => {
    const files = covered();
    expect(files).toContain(path.join('tools', 'content-node', 'fixtures', 'orcid-persons.json'));
    expect(files).toContain(path.join('tools', 'orcid-stub', 'stub.ts'));
    expect(files).toContain(path.join('tools', 'content-node', 'orcid-client.spec.ts'));
  });

  it('finds no iD off the list and no name that is not a placeholder', () => {
    const found = covered().flatMap((file) =>
      problems(file, readFileSync(path.join(ROOT, file), 'utf8'))
    );
    expect(found).toEqual([]);
  });

  it('refuses an iD off the list, and a real-looking name in a fixture', () => {
    // Joined here, so that this file holds no iD off the list itself.
    const unlisted = ['0000', '0001', '2345', '6789'].join('-');
    expect(problems('x.ts', `const id = '${unlisted}';`)).toEqual([`x.ts: iD ${unlisted}`]);
    expect(
      problems('orcid-x.json', JSON.stringify({ persons: [{ displayName: 'Doe, Jane' }] }))
    ).toEqual(['orcid-x.json: name Doe, Jane']);
    expect(
      problems('orcid-x.json', JSON.stringify({ persons: [{ displayName: 'Placeholder, Jane' }] }))
    ).toEqual([]);
  });

  it('lists only ORCID’s example and unissued iDs, each with a valid check digit', () => {
    for (const { orcid, name } of PLACEHOLDERS) {
      const digits = orcid.replaceAll('-', '');
      expect([orcid, checkDigit(digits.slice(0, 15))]).toEqual([orcid, digits.slice(15)]);
      expect([orcid, orcid === ORCID_EXAMPLE || orcid.startsWith('0000-0000-')]).toEqual([
        orcid,
        true,
      ]);
      expect(name).toMatch(/\bPlaceholder\b/);
    }
  });
});
