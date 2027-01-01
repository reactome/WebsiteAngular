// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readData } from './core/data.ts';
import type { DataState } from './data-state.ts';
import { readDataFile } from './data-file.ts';
import { foundAllAnswer, foundAllListAnswer, foundEntitiesAnswer } from './found-summary.ts';
import { foundInteractorsAnswer, foundReactionsAnswer } from './found-summary.ts';
import { NotImportable } from './import-json.ts';
import { checkImport, importedResult, readImport } from './import-result.ts';
import type { RawJson } from './answers.ts';
import { ResultStore, resultKey } from './results.ts';
import {
  binnedAnswer,
  notFoundAnswer,
  pageOf,
  pathwaysAnswer,
  resourcesAnswer,
  resultAnswer,
  speciesFilteredAnswer,
  summaryJson,
} from './result-summary.ts';
import { app } from './server.ts';
import { decodeStored, encodeStored, type StoredResult } from './stored-result.ts';

/**
 * The import, operation 17 (spec 040 T039a, contracts/operations.md), against
 * Java's own answers: each fixture was measured on JDK 11 with analysis-core
 * `74e3ffe`'s classes compiled unchanged and jackson-databind 2.13.4.2
 * (fixtures/*-jdk11.json's `about`), the inputs synthetic, in ReactomeGSA's
 * shape. An imported result's statistics are the file's, so no golden file
 * judges them (research R2): this spec does, bit for bit.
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
  messages?: string[];
  answers?: Record<string, unknown>;
}
const CASES = fixture<{ cases: Case[] }>('import-jdk11.json').cases;
const textOf = (c: Case) => (c.file ? readFileSync(join(ROOT, c.file), 'utf8') : (c.text ?? ''));
const caseNamed = (name: string) => {
  const found = CASES.find((c) => c.case === name);
  if (!found) throw new Error(`no case ${name}`);
  return found;
};

/** A value as the fixtures write a double Jackson read: a non-finite one, or -0.0, by its name. */
const named = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(named)
    : typeof value === 'number'
      ? Number.isNaN(value)
        ? 'NaN'
        : value === Infinity
          ? 'Infinity'
          : value === -Infinity
            ? '-Infinity'
            : Object.is(value, -0)
              ? '-0.0'
              : value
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

describe("the import's text, as Jackson reads it", () => {
  const base = JSON.stringify(JACKSON.base);
  for (const [kind, outcomes] of Object.entries(JACKSON.outcomes)) {
    const path = JACKSON.slots[kind] ?? [];
    it(`reads each value of a ${kind} member as Java does`, () => {
      for (const [value, outcome] of Object.entries(outcomes)) {
        // The member's value, written into the base as it stands in the JSON.
        const doc = JSON.parse(base) as Record<string, unknown>;
        let holder = doc as Record<string | number, unknown>;
        for (const step of path.slice(0, -1))
          holder = holder[step] as Record<string | number, unknown>;
        holder[path.at(-1) ?? ''] = '__VALUE__';
        const text = JSON.stringify(doc).replace('"__VALUE__"', value);
        if (outcome.refused) {
          expect(() => readImport(text), value).toThrow(NotImportable);
        } else {
          const read =
            kind === 'string'
              ? pluck(readImport(text), path)
              : named(pluck(readImport(text), path));
          expect([kind, value, read]).toEqual([kind, value, outcome.read ?? null]);
        }
      }
    });
  }

  it('reads whole texts as Java does: strict JSON, the rest unread, no member it has not got', () => {
    for (const [name, c] of Object.entries(JACKSON.texts)) {
      let got: unknown;
      try {
        const checked = checkImport(c.text, 99);
        got = 'messages' in checked ? { messages: checked.messages } : { messages: [] };
      } catch (failure) {
        if (!(failure instanceof NotImportable)) throw failure;
        got = 'refused';
      }
      // Java's check throwing (its NullPointerException) is the caller's 400 here: refused.
      const expected = c.refused || c.throws ? 'refused' : { messages: c.messages };
      expect([name, got]).toEqual([name, expected]);
    }
  });
});

/** Each token operation's answer for a stored import, as the harness asked Java for it. */
function answers(s: StoredResult): Record<string, unknown> {
  const P = (x: RawJson | undefined | null) => (x ? (JSON.parse(x.text) as unknown) : null);
  const q = (resource: string, includeDisease = true) => ({
    resource,
    pValue: 1,
    includeDisease,
    min: null,
    max: null,
    importableOnly: false,
    sortBy: null,
    order: 'ASC',
    page: null,
    pageSize: null,
    species: null,
  });
  const ids = s.pathways.map((p) => p.stId);
  const each = (f: (id: string) => unknown) => Object.fromEntries(ids.map((id) => [id, f(id)]));
  const out: Record<string, unknown> = {
    summary: P(summaryJson('TOKEN', s.summary)),
    r21: P(resultAnswer('TOKEN', s, q('TOTAL', s.summary.includeDisease))),
    'r21-importable': P(
      resultAnswer('TOKEN', s, { ...q('TOTAL', s.summary.includeDisease), importableOnly: true })
    ),
    r22: P(speciesFilteredAnswer(s, { ...q('TOTAL'), sortBy: null, order: 'ASC' }, 48887)),
    r24: P(resourcesAnswer(s)),
    r25: P(notFoundAnswer(s, null, null)),
    r27: P(
      binnedAnswer(s, {
        binSize: 100,
        resource: 'TOTAL',
        species: null,
        pValue: 1,
        includeDisease: true,
      })
    ),
    r26: each((id) => pageOf(s, { ...q('TOTAL'), pageSize: 1 }, id)),
    r29: each((id) => P(foundAllAnswer(s, id, 'TOTAL'))),
    r30: each((id) =>
      P(foundEntitiesAnswer(s, id, { resource: 'TOTAL', page: null, pageSize: null }))
    ),
    r31: each((id) =>
      P(foundInteractorsAnswer(s, id, { resource: 'TOTAL', page: null, pageSize: null }))
    ),
    r32: each((id) => P(foundReactionsAnswer(s, q('TOTAL'), [id]))),
  };
  for (const res of ['UNIPROT', 'uniprotkb']) {
    out[`r21-${res}`] = P(resultAnswer('TOKEN', s, q(res, s.summary.includeDisease)));
    out[`r22-${res}`] = P(
      speciesFilteredAnswer(s, { ...q(res), sortBy: null, order: 'ASC' }, 48887)
    );
  }
  for (const res of ['TOTAL', 'UNIPROT']) {
    const tag = res === 'TOTAL' ? '' : `-${res}`;
    out[`r23${tag}`] = P(pathwaysAnswer(s, q(res), ids));
    // Java's core answers an empty list where no pathway is named; its controller, 404.
    out[`r28${tag}`] = P(foundAllListAnswer(s, ids, res)) ?? [];
    out[`r33${tag}`] = P(foundReactionsAnswer(s, q(res), ids));
  }
  return out;
}

/** The import as the service keeps it, and reads it back. */
const stored = (json: string) => {
  const checked = checkImport(json, 99);
  if (!('result' in checked)) throw new Error(checked.messages.join('\n'));
  return decodeStored(encodeStored(importedResult(checked.result, 99, 'http://localhost')));
};

/**
 * What Java answers that this service declares otherwise (documentation/declared-differences.md):
 * a pathway without the file's UNIPROT statistics, read under UNIPROTKB (which Java's filter does
 * not take for UNIPROT, and its order and operation 22 do). Java sorts by what was found under a
 * resource the pathway has no counter in, and averages each main identifier's own values where
 * here a submitted identifier's first are taken; a null average met once the minimum is set is
 * its NullPointerException.
 */
const DECLARED: Record<string, string[]> = {
  'op22-null-after-min': ['r22-uniprotkb', 'r21-uniprotkb'],
  'op22-computed': ['r22-uniprotkb', 'r21-uniprotkb'],
};

describe('an import checked and stored as Java does, and read by every token operation', () => {
  for (const c of CASES) {
    it(c.case, () => {
      const json = textOf(c);
      if (c.refused !== undefined || c.throws !== undefined) {
        // Jackson's refusal, Java's 400; Java's NullPointerException, its 500: here the caller's 400.
        expect(() => {
          const checked = checkImport(json, 99);
          if ('result' in checked) importedResult(checked.result, 99, null);
        }).toThrow(NotImportable);
        return;
      }
      if (c.messages) {
        expect(checkImport(json, 99)).toEqual({ messages: c.messages });
        return;
      }
      const declared = DECLARED[c.case] ?? [];
      const got = answers(stored(json));
      for (const [name, expected] of Object.entries(c.answers ?? {})) {
        if (declared.includes(name)) continue;
        expect([name, got[name]]).toEqual([name, expected]);
      }
    });
  }

  it('answers what Java throws on in operation 22: the null average passed over (declared)', () => {
    const c = caseNamed('op22-null-after-min');
    expect(c.answers?.['r22-uniprotkb']).toBe('NullPointerException');
    const got = answers(stored(textOf(c)))['r22-uniprotkb'] as {
      expressionSummary: { min?: number; max?: number };
    };
    // The pathway's UNIPROT averages are 1.5 and null (N1 and N2's second values both null).
    expect(got.expressionSummary).toMatchObject({ min: 0.5, max: 1.5 });
  });

  it('keeps the statistics the file gives, bit for bit, where they disagree with what was found', () => {
    const s = stored(textOf(caseNamed('numbers')));
    const [total] = s.pathways[0]?.counters ?? [];
    // The file's NaN p-value, its smallest subnormal FDR, -0.0 ratio and 1e400 (Infinity).
    expect(total?.slice(9)).toEqual([-0, 0.30000000000000004, Infinity, NaN, 5e-324]);
    // Found counts are counted from its entities (one), not its `entitiesFound` (3).
    expect(total?.[2]).toBe(1);
  });
});

describe('operation 17 over HTTP', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'analysis-node-import-'));
  let server: Server;
  let results: ResultStore;
  let base = '';
  const post = async (body: BodyInit, type = 'application/json') => {
    const response = await fetch(`${base}/AnalysisService/import/`, {
      method: 'POST',
      body,
      headers: { 'content-type': type },
    });
    return { status: response.status, body: await response.text() };
  };
  const get = async (path: string, init?: RequestInit) => {
    const response = await fetch(`${base}/AnalysisService${path}`, init);
    return { status: response.status, body: await response.text() };
  };
  const tokenOf = (body: string) => (JSON.parse(body) as { token: string }).token;

  beforeAll(async () => {
    const source = await readDataFile(
      join(ROOT, 'deploy/analysis-export/src/test/resources/fixture.flat')
    );
    const data = readData(source, 99);
    results = await ResultStore.open(mkdtempSync(join(scratch, 'results-')), 10_000_000);
    // An import analyses nothing: a pool asked to is this spec's failure.
    const pool = {
      analyse: () => Promise.reject(new Error('an import asked the pool')),
      health: { available: true, workers: 1, waiting: 0 },
      close: () => Promise.resolve(),
    };
    const state: DataState = { kind: 'ready', data, analyses: { pool, results } };
    await new Promise<void>((resolve) => {
      server = app(() => state).listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(scratch, { recursive: true, force: true });
  });

  it("answers Java's summary under a new token, which every token operation reads", async () => {
    const c = caseNamed('expression');
    const json = textOf(c);
    const imported = await post(json);
    expect(imported.status).toBe(200);
    const token = tokenOf(imported.body);
    expect(JSON.parse(imported.body)).toEqual({ ...(c.answers?.['summary'] as object), token });
    const java = c.answers ?? {};
    const withToken = (answer: unknown) =>
      JSON.parse(JSON.stringify(answer).replaceAll('"TOKEN"', JSON.stringify(token))) as unknown;
    const T = `/token/${token}`;
    const first = 'R-HSA-100';
    const text = { method: 'POST', headers: { 'content-type': 'text/plain' } };
    const reads: [string, RequestInit | undefined, unknown][] = [
      [T, undefined, withToken(java['r21'])],
      [`${T}/filter/species/48887`, undefined, java['r22']],
      [
        `${T}/filter/pathways`,
        { ...text, body: 'R-HSA-100,R-MMU-200,R-HSA-300,R-HSA-400' },
        java['r23'],
      ],
      [`${T}/resources`, undefined, java['r24']],
      [`${T}/notFound`, undefined, java['r25']],
      [`${T}/page/${first}?pageSize=1`, undefined, (java['r26'] as Record<string, unknown>)[first]],
      [`${T}/pathways/binned`, undefined, java['r27']],
      [`${T}/found/all`, { ...text, body: 'R-HSA-100,R-MMU-200,R-HSA-300,R-HSA-400' }, java['r28']],
      [`${T}/found/all/${first}`, undefined, (java['r29'] as Record<string, unknown>)[first]],
      [`${T}/found/entities/${first}`, undefined, (java['r30'] as Record<string, unknown>)[first]],
      [
        `${T}/found/interactors/${first}`,
        undefined,
        (java['r31'] as Record<string, unknown>)[first],
      ],
      [`${T}/reactions/${first}`, undefined, (java['r32'] as Record<string, unknown>)[first]],
      [
        `${T}/reactions/pathways`,
        { ...text, body: 'R-HSA-100,R-MMU-200,R-HSA-300,R-HSA-400' },
        java['r33'],
      ],
    ];
    for (const [path, init, expected] of reads) {
      const answer = await get(path, init);
      expect([path, answer.status]).toEqual([path, 200]);
      expect([path, JSON.parse(answer.body)]).toEqual([path, expected]);
    }
  });

  it("keeps an import apart from an analysis of the same text, which Java's key would share (declared)", async () => {
    const json = textOf(caseNamed('ora'));
    // A result held for an analysis of this very text (as the identifiers operations key it).
    const other = stored(textOf(caseNamed('expression')));
    const { token: analysed } = await results.put(
      resultKey(json, null, false),
      encodeStored(other)
    );
    const imported = await post(json);
    expect(tokenOf(imported.body)).not.toBe(analysed);
    expect(JSON.parse(imported.body)).toMatchObject({
      sampleName: 'synthetic',
      type: 'OVERREPRESENTATION',
    });
  });

  it('gives the same text its token again, and other text another', async () => {
    const json = textOf(caseNamed('ora'));
    const first = tokenOf((await post(json)).body);
    expect(tokenOf((await post(json, 'text/plain')).body)).toBe(first);
    expect(tokenOf((await post(`${json} `)).body)).not.toBe(first);
  });

  it("answers an import with a member missing as Java does: the check's messages, or the caller's 400", async () => {
    const missing = await post(textOf(caseNamed('missing-version')));
    expect(missing.status).toBe(400);
    expect(JSON.parse(missing.body)).toEqual({
      code: 400,
      reason: 'Bad Request',
      messages: ["No version provided in the 'summary'"],
    });
    // Java's check throws on a missing type (its 500, declared): the caller's 400 here.
    const type = await post(textOf(caseNamed('missing-type')));
    expect(type.status).toBe(400);
    expect((JSON.parse(type.body) as { messages: string[] }).messages).toEqual([
      'The import has no summary type, which analysis-core needs',
    ]);
  });

  it("takes the four types Java's mapping consumes, a compressed body read as text", async () => {
    const json = textOf(caseNamed('ora'));
    expect((await post(new Blob([gzipSync(json)]), 'application/gzip')).status).toBe(400);
    expect((await post(json, 'application/zip')).status).toBe(200);
    expect((await post(json, 'application/xml')).status).toBe(415);
    expect((await post('', 'application/json')).status).toBe(400);
    const malformed = await post('{', 'application/json');
    expect(malformed.status).toBe(400);
  });
});
