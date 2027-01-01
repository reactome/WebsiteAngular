// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NotImportable } from './import-json.ts';
import { checkImport, readImport } from './import-result.ts';

/**
 * An imported result read and checked (spec 040 T039a), against Java's own
 * answers: each fixture was measured on JDK 11 with analysis-core `74e3ffe`'s
 * classes compiled unchanged and jackson-databind 2.13.4.2 (its `about`), the
 * inputs synthetic, in ReactomeGSA's shape.
 */
const ROOT = join(__dirname, '../..');
const fixture = <T>(name: string) =>
  JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8')) as T;

interface Outcome {
  refused?: true;
  read?: unknown;
}
const JACKSON = fixture<{
  base: unknown;
  slots: Record<string, (string | number)[]>;
  outcomes: Record<string, Record<string, Outcome>>;
  texts: Record<string, { text: string; refused?: true; messages?: string[]; throws?: string }>;
}>('import-jackson-jdk11.json');

interface Case {
  case: string;
  text?: string;
  file?: string;
  refused?: string;
  throws?: string;
  messages: string[];
}
const CASES = fixture<{ cases: Case[] }>('import-jdk11.json').cases;
const textOf = (c: Case) => (c.file ? readFileSync(join(ROOT, c.file), 'utf8') : (c.text ?? ''));
const textNamed = (name: string) => {
  const found = CASES.find((c) => c.case === name);
  if (!found) throw new Error(`no case ${name}`);
  return textOf(found);
};

/** A value as the fixture writes a double Jackson read: a non-finite one, or -0.0, by its name. */
const named = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(named)
    : typeof value !== 'number'
      ? value
      : Number.isNaN(value)
        ? 'NaN'
        : value === Infinity || value === -Infinity
          ? String(value)
          : Object.is(value, -0)
            ? '-0.0'
            : value;

/** The member a path names, or null where a member on the way is. */
function pluck(value: unknown, path: readonly (string | number)[]): unknown {
  let at: unknown = value;
  for (const step of path) {
    if (at === null || typeof at !== 'object') return null;
    at = (at as Record<string | number, unknown>)[step] ?? null;
  }
  return at;
}

/** What the check makes of a text: its messages, or `refused` where Java's 400 or 500 is this service's 400. */
function checked(text: string): string[] | 'refused' {
  try {
    const result = checkImport(text, 99);
    return 'messages' in result ? result.messages : [];
  } catch (failure) {
    if (failure instanceof NotImportable) return 'refused';
    throw failure;
  }
}

describe("an import's text, as Jackson reads it", () => {
  const base = JSON.stringify(JACKSON.base);
  for (const [kind, outcomes] of Object.entries(JACKSON.outcomes)) {
    const path = JACKSON.slots[kind] ?? [];
    it(`reads each value of a ${kind} member as Java does`, () => {
      for (const [value, outcome] of Object.entries(outcomes)) {
        // The value written into the base as it stands in the JSON, at the member's place.
        const doc = JSON.parse(base) as Record<string | number, unknown>;
        let holder = doc;
        for (const step of path.slice(0, -1))
          holder = holder[step] as Record<string | number, unknown>;
        holder[path.at(-1) ?? ''] = '__VALUE__';
        const text = JSON.stringify(doc).replace('"__VALUE__"', value);
        if (outcome.refused) expect(() => readImport(text), value).toThrow(NotImportable);
        else {
          const read = pluck(readImport(text), path);
          expect([kind, value, kind === 'string' ? read : named(read)]).toEqual([
            kind,
            value,
            outcome.read ?? null,
          ]);
        }
      }
    });
  }

  it('reads whole texts as Java does: strict JSON, the rest unread, no member it has not got', () => {
    for (const [name, c] of Object.entries(JACKSON.texts)) {
      // Java's check throwing (its NullPointerException, its 500) is the caller's 400 here.
      const expected = c.refused || c.throws ? 'refused' : c.messages;
      expect([name, checked(c.text)]).toEqual([name, expected]);
    }
  });
});

describe("an import checked as analysis-core's ExternalAnalysisResultCheck checks it", () => {
  for (const c of CASES)
    it(c.case, () => {
      expect(checked(textOf(c))).toEqual(c.refused || c.throws ? 'refused' : c.messages);
    });

  it('answers a member missing as Java does: its message, or the caller 400 where Java throws', () => {
    const base = JSON.parse(textNamed('ora')) as {
      summary: Record<string, unknown>;
    };
    const without = (member: string) => {
      const { [member]: _gone, ...summary } = base.summary;
      return JSON.stringify({ ...base, summary });
    };
    expect(checked(without('version'))).toEqual(["No version provided in the 'summary'"]);
    expect(checked(without('sampleName'))).toEqual(['The summary does no contain the sample name']);
    // `AnalysisType.getType(null)`: Java's NullPointerException.
    expect(checked(without('type'))).toBe('refused');
  });

  it("checks the version against the data's release, naming the service's first as Java does", () => {
    const ora = textNamed('ora');
    expect(checkImport(ora, 100)).toEqual({
      messages: [
        'The version of the provided result (100) does not match with that of the analysis service (99)',
      ],
    });
  });
});
