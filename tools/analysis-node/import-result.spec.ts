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
      expect([name, checked(c.text)]).toEqual([name, DECLARED[name] ?? expected]);
    }
  });

  it('decodes a text read again by parseFirst as Jackson does (measured)', () => {
    // A number in a text member sends the whole text to parseFirst; text after it, too.
    const name = (text: string) =>
      (readImport(text) as { pathways: { name: string }[]; summary: { sampleName: string } } | null)
        ?.pathways[0]?.name;
    const again = JACKSON.texts['fallback-escapes']?.text ?? '';
    expect(name(again)).toBe('a\nb/cA\\d"e\tf\rg\bh\fi');
    expect(pluck(readImport(again), ['summary', 'sampleName'])).toBe('5');
    expect(name(JACKSON.texts['trailing-escapes']?.text ?? '')).toBe('a\nb/cA\\d');
  });

  it('reads a text too deep for its stack as Java does where Jackson refuses it, or declares it', () => {
    const base = JSON.stringify(JACKSON.base);
    const deep = (n: number) => '['.repeat(n) + ']'.repeat(n);
    // Measured: Jackson refuses a list of text given arrays (100,000 deep, text after it).
    expect(checked(`${base.replace('"warnings":["w"]', `"warnings": ${deep(100_000)}`)} x`)).toBe(
      'refused'
    );
    // Measured: Jackson skips an ignored member's children in a loop, and takes these. JSON.parse
    // reads the first; the second, with text after it, is read by parseFirst, whose recursion
    // refuses it (declared, T039b's row).
    const ignored = base.replace(
      '"columnNames":[]',
      `"columnNames":[],"expValues": ${deep(20_000)}`
    );
    expect(checked(ignored)).toEqual([]);
    expect(checked(`${ignored} x`)).toBe('refused');
  });
});

/**
 * What Java does that this reader declares otherwise (T039b's rows in
 * documentation/declared-differences.md): a member given twice, whose every
 * occurrence Jackson binds in turn, so a first it cannot bind refuses the
 * import, where JSON.parse keeps the last alone; and a database id past 2^53,
 * which Java's Long holds and a number here cannot.
 */
const DECLARED: Record<string, string[] | 'refused'> = {
  'dup-bad-first': [],
  'dup-object-bad-first': [],
  'dup-list-bad-first': [],
  'dbId-past-2-53': 'refused',
};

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

  it("says the check's loop message once for each number it counts, however many (measured: 140,000)", () => {
    const n = 140_000;
    const doc = JSON.parse(textNamed('ora')) as {
      expressionSummary: unknown;
      notFound: unknown[];
      pathways: { data: { entities: { exp: number[] }[]; statistics: { exp: number[] }[] } }[];
    };
    doc.expressionSummary = { columnNames: Array<string>(n).fill('c'), min: 0, max: 1 };
    doc.notFound = [];
    for (const pathway of doc.pathways) {
      for (const entity of pathway.data.entities)
        entity.exp = [5, ...Array<number>(n - 1).fill(0.5)];
      for (const statistic of pathway.data.statistics) statistic.exp = Array<number>(n).fill(0.5);
    }
    const messages = checked(JSON.stringify(doc));
    expect(messages.length).toBe(n);
    expect(messages.at(-1)).toBe(
      `The value in position 1 in 'exp' field is not between the specified boundaries in of entity ${String(n)} for pathway 1`
    );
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
