// @vitest-environment node
//
// The corpus (spec 040 T006): every case readCase accepts, together covering
// each of contracts/operations.md's 39 operations, naming no host but the
// services' and the fixture server's, and every synthetic set what
// generate.ts makes of its committed snapshot, byte for byte.
//
// Seen failing (T006): the coverage test with the cases of one operation
// (found/interactors, 31) removed from a saved copy of the corpus; a case
// whose body names an outside address; a synthetic set (human, then yeast)
// with one line changed; generate.ts drawing with a different seed.
// Seen failing (review of #1525), each from a saved copy: the report's one
// successful case moved out (39 then covered by an error case alone); a
// follow-up's expect removed; the GSA import's type set back to
// OVERREPRESENTATION; the database family's error case moved out; a filter
// left off one operation (species on pathways/binned); a site example edited;
// a set with more than its share of ChEBI.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FLOOR, goldenCases } from './compare.ts';
import { dumpCaseOf } from './dump-cases.ts';
import { goldenTsv, hierarchyOf, readRows } from './golden.ts';
import { identifiersOf, setName, specOf, synthetic } from './generate.ts';
import {
  type Case,
  type CaseRequest,
  type Context,
  FAMILIES,
  readCorpus,
  repeats,
  vetted,
} from './replay.ts';

const HERE = import.meta.dirname;
const ROOT = path.join(HERE, '../../..');
const CORPUS = path.join(HERE, 'corpus');
const INPUTS = path.join(CORPUS, 'inputs');
const EXAMPLES = path.join(ROOT, 'projects/pathway-browser/src/assets/data/analysis-examples');
const OPERATIONS = path.join(ROOT, 'specs/040-analysis-service/contracts/operations.md');

/** One row of operations.md's table, and what matches a request path to it. */
interface Operation {
  number: number;
  method: string;
  path: string;
  pattern: RegExp;
}

/** operations.md's table: `| 1 | GET | `/database/name` | database | T029 |`. */
function operations(): Operation[] {
  const rows = readFileSync(OPERATIONS, 'utf8').matchAll(
    /^\|\s*(\d+)\s*\|\s*(GET|POST)\s*\|\s*`([^`]+)`\s*\|/gm
  );
  return [...rows].map(([, number = '', method = '', at = '']) => ({
    number: Number(number),
    method,
    path: at,
    // A parameter is one segment (a filename keeps its extension); Spring's trailing slash allowed.
    pattern: new RegExp(
      `^/AnalysisService${at
        .replace(/\/$/, '')
        .replace(/[.]/g, '\\.')
        .replace(/\{[^}]+\}/g, '[^/]+')}/?$`
    ),
  }));
}

/** The operation a request is, by its method and its path without the query. */
const operationOf = (request: CaseRequest, ops: readonly Operation[]) =>
  ops.find(
    (op) => op.method === request.method && op.pattern.test(request.path.replace(/\?.*$/, ''))
  );

const requestsOf = (kase: Case) => [kase.submit, ...kase.followUps];

/** Whether a request is expected to succeed: an expect set, its status below 400. */
const succeeds = (request: CaseRequest) =>
  request.expect !== undefined && request.expect.status < 400;

/** Whether a case has a request of `op` expected to succeed. */
const succeedsAt = (kase: Case, op: Operation, ops: readonly Operation[]) =>
  requestsOf(kase).some((r) => succeeds(r) && operationOf(r, ops) === op);

/** The operations no request expected to succeed is: an error case alone covers nothing. */
const uncovered = (cases: readonly Case[], ops: readonly Operation[]) =>
  ops.filter((op) => !cases.some((kase) => succeedsAt(kase, op, ops))).map((op) => op.number);

/** A run's context as the replay's: a fixture server on a loopback port. */
const context = (corpus: string): Context => ({
  corpus,
  timeout: 1,
  fixture: 'http://127.0.0.1:9',
  humanSecret: undefined,
});

/** Each case with a request the replay refuses to send (another host, a body outside the inputs), and why. */
function refused(cases: readonly Case[], corpus: string): string[] {
  return cases.flatMap((kase) =>
    requestsOf(kase).flatMap((request) => {
      try {
        vetted(request, context(corpus));
        return [];
      } catch (error) {
        return [`${kase.id}: ${error instanceof Error ? error.message : String(error)}`];
      }
    })
  );
}

/** The case files as written: readCase keeps neither `exercises` nor `species`. */
function caseFiles(): { family: string; id: string; json: Record<string, unknown> }[] {
  return readdirSync(path.join(CORPUS, 'cases')).flatMap((family) =>
    readdirSync(path.join(CORPUS, 'cases', family)).map((file) => ({
      family,
      id: file.replace(/\.json$/, ''),
      json: JSON.parse(readFileSync(path.join(CORPUS, 'cases', family, file), 'utf8')) as Record<
        string,
        unknown
      >,
    }))
  );
}

const ops = operations();
const cases = readCorpus(CORPUS);
const queries = cases.flatMap(requestsOf).map((r) => new URL(r.path, 'http://corpus.invalid'));

describe('the corpus', () => {
  it('is read whole by readCase, which refuses an unknown field', () => {
    const files = caseFiles();
    expect(cases.map((c) => `${c.family}/${c.id}`).sort()).toEqual(
      files.map((f) => `${f.family}/${f.id}`).sort()
    );
    // An id is unique across families, so --only names one case.
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  });

  it("marks only url-no-answer fixedOnly: today's Java waits on it forever (T005b)", () => {
    expect(cases.filter((c) => c.fixedOnly).map((c) => c.id)).toEqual(['url-no-answer']);
  });

  it("covers each of operations.md's 39 operations", () => {
    expect(ops.map((op) => op.number)).toEqual(Array.from({ length: 39 }, (_, i) => i + 1));
    expect(uncovered(cases, ops)).toEqual([]);
  });

  it('fails the coverage when the successful cases of any one operation are removed, its error cases kept', () => {
    for (const op of ops) {
      const without = cases.filter((kase) => !succeedsAt(kase, op, ops));
      expect(uncovered(without, ops)).toContain(op.number);
    }
  });

  it('says what every request should answer', () => {
    const silent = cases.flatMap((kase) =>
      requestsOf(kase)
        .filter((r) => r.expect === undefined)
        .map((r) => `${kase.id}: ${r.method} ${r.path}`)
    );
    expect(silent).toEqual([]);
  });

  it('holds an error case in every family', () => {
    const erring = new Set(
      cases
        .filter((kase) => requestsOf(kase).some((r) => (r.expect?.status ?? 0) >= 400))
        .map((kase) => kase.family)
    );
    expect(FAMILIES.filter((family) => !erring.has(family))).toEqual([]);
  });

  it('asks each filter of the operations that take it', () => {
    const asked = (number: number, name: string) =>
      cases
        .flatMap(requestsOf)
        .some(
          (r) =>
            operationOf(r, ops)?.number === number &&
            new URL(r.path, 'http://corpus.invalid').searchParams.has(name)
        );
    const wanted: [number, string[]][] = [
      [23, ['species', 'resource', 'pValue', 'includeDisease', 'min', 'max']],
      [27, ['species', 'resource', 'pValue', 'includeDisease', 'binSize']],
      [26, ['min', 'max', 'importableOnly', 'pValue', 'resource', 'sortBy', 'order']],
      [32, ['min', 'max', 'importableOnly', 'pValue', 'includeDisease']],
      [33, ['resource', 'pValue', 'includeDisease']],
      [22, ['sortBy', 'order', 'resource', 'importableOnly']],
    ];
    const missing = wanted.flatMap(([number, names]) =>
      names.filter((name) => !asked(number, name)).map((name) => `${number} ${name}`)
    );
    expect(missing).toEqual([]);
  });

  it('sends nothing but the 39 operations', () => {
    const strays = cases.flatMap((kase) =>
      requestsOf(kase)
        .filter((r) => !operationOf(r, ops))
        .map((r) => `${kase.id}: ${r.method} ${r.path}`)
    );
    expect(strays).toEqual([]);
  });

  it('names no host but the fixture server, and reads every body from the inputs or the examples', () => {
    expect(refused(cases, CORPUS)).toEqual([]);
    // What the check refuses: an outside address in a body, and a path that is one.
    const outside: Case = {
      id: 'outside',
      family: 'identifiers',
      submit: {
        method: 'POST',
        path: '/AnalysisService/identifiers/url',
        headers: {},
        body: 'https://example.org/list.txt',
      },
      followUps: [
        { method: 'GET', path: '//example.org/AnalysisService/database/name', headers: {} },
      ],
    };
    expect(refused([outside], CORPUS)).toEqual([
      'outside: the case names a host other than the fixture server',
      'outside: the case names a host other than the fixture server',
    ]);
  });

  it('asks every sort, both orders and every filter', () => {
    // Java's description's sortBy values (contracts/operations.md, "Parameters").
    // NOT_A_SORT is token-wrong-input's: Java takes an unknown sortBy as ENTITIES_PVALUE.
    const sorts = queries
      .map((url) => url.searchParams.get('sortBy'))
      .filter((sort) => sort && sort !== 'NOT_A_SORT');
    expect(new Set(sorts)).toEqual(
      new Set([
        'NAME',
        'TOTAL_ENTITIES',
        'TOTAL_INTERACTORS',
        'TOTAL_REACTIONS',
        'FOUND_ENTITIES',
        'FOUND_INTERACTORS',
        'FOUND_REACTIONS',
        'ENTITIES_RATIO',
        'ENTITIES_PVALUE',
        'ENTITIES_FDR',
        'REACTIONS_RATIO',
      ])
    );
    expect(new Set(queries.map((url) => url.searchParams.get('order')).filter(Boolean))).toEqual(
      new Set(['ASC', 'DESC'])
    );
    const asked = new Set(queries.flatMap((url) => [...url.searchParams.keys()]));
    for (const name of [
      'page',
      'pageSize',
      'resource',
      'pValue',
      'includeDisease',
      'min',
      'max',
      'importableOnly',
      'interactors',
      'species',
      'binSize',
    ])
      expect(asked, name).toContain(name);
    for (const value of ['true', 'false'])
      expect(queries.some((url) => url.searchParams.get('interactors') === value)).toBe(true);
    expect(queries.some((url) => url.searchParams.get('resource') === 'UNIPROT')).toBe(true);
  });

  it("exercises each of T006's kinds of case", () => {
    const tags = new Set(caseFiles().flatMap(({ json }) => json['exercises'] as string[]));
    for (const tag of [
      'projection',
      'interactors',
      'expression',
      'species-comparison',
      'isoform',
      'multi-route',
      'empty',
      'error',
      'filter:importableOnly',
    ])
      expect(tags, tag).toContain(tag);
    // Projection on and off, among the analyses that have both.
    const analyses = cases
      .map((c) => c.submit.path)
      .filter((at) => /\/(identifiers|mapping)\//.test(at));
    expect(analyses.some((at) => at.includes('/projection'))).toBe(true);
    expect(analyses.some((at) => !at.includes('/projection'))).toBe(true);
  });

  it("submits each of the site's analysis examples, as pinned", () => {
    const submitted = new Set(cases.map((c) => c.submit.bodyFile).filter(Boolean));
    for (const example of readdirSync(EXAMPLES)) expect(submitted).toContain(`examples/${example}`);
    // An edited example changes its cases' answers, and golden with them: a
    // new pin is a decision, made with the corpus (`sha256sum *.tsv`).
    const pins = readFileSync(path.join(CORPUS, 'examples.sha256'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => line.split(/\s+/).reverse().join(' '));
    const actual = readdirSync(EXAMPLES).map(
      (name) =>
        `${name} ${createHash('sha256')
          .update(readFileSync(path.join(EXAMPLES, name)))
          .digest('hex')}`
    );
    expect(actual.sort()).toEqual(pins.sort());
  });

  it("makes ReactomeGSA's four operations as its workers do, from synthetic data", () => {
    const gsa = cases
      .filter((c) => c.id.startsWith('gsa-'))
      .flatMap(requestsOf)
      .filter((r) => r.headers['user-agent']?.startsWith('python-requests/'));
    expect(new Set(gsa.map((r) => operationOf(r, ops)?.number))).toEqual(new Set([6, 12, 18, 37]));
    expect(gsa.every((r) => !r.bodyFile?.startsWith('examples/'))).toBe(true);
    // What it imports is a result of a GSA type (analysis-core's AnalysisType),
    // with its method and expression columns, as ReactomeGSA delivers one.
    const imported = gsa.filter((r) => operationOf(r, ops)?.number === 18);
    expect(imported).toHaveLength(1);
    const form = readFileSync(path.join(INPUTS, imported[0]?.bodyFile ?? ''), 'utf8');
    const stored = JSON.parse(
      form.slice(form.indexOf('\r\n\r\n') + 4, form.lastIndexOf('\r\n--'))
    ) as {
      summary: { type: string; gsaMethod: string | null };
      expressionSummary: { columnNames: string[] };
    };
    expect(['GSA_REGULATION', 'GSA_STATISTICS', 'GSVA']).toContain(stored.summary.type);
    expect(stored.summary.gsaMethod).toBeTruthy();
    expect(stored.expressionSummary.columnNames.length).toBeGreaterThan(0);
  });

  it('asks same-input-twice for its submission again, as the replay knows a repeat', () => {
    const kase = cases.find((c) => c.id === 'same-input-twice');
    if (!kase) throw new Error('no same-input-twice case');
    expect(kase.followUps.filter((f) => repeats(kase.submit, f))).toHaveLength(1);
  });

  it('holds tokens dated within seven days and older, and an undecodable one', () => {
    const paths = cases.map((c) => c.submit.path);
    expect(paths.some((at) => at.includes('{recent-token}'))).toBe(true);
    expect(paths).toContain('/AnalysisService/token/MjAyMDAxMDEwMDAwMDBfMQ%3D%3D');
    expect(paths).toContain('/AnalysisService/token/%21%21%21%21');
  });
});

describe('the synthetic sets', () => {
  const sets = readdirSync(path.join(INPUTS, 'synthetic'));
  const snapshot = (species: string) =>
    identifiersOf(readFileSync(path.join(INPUTS, 'identifiers', `${species}.txt`), 'utf8'));

  it("are each generate.ts's output from the committed snapshot, byte for byte", () => {
    // T006's four species: human, mouse, a yeast, and Plasmodium in place of a plant (none has pathways in Release 99).
    expect(new Set(sets.map((name) => specOf(name)?.species))).toEqual(
      new Set(['human', 'mouse', 'yeast', 'plasmodium'])
    );
    for (const name of sets) {
      const spec = specOf(name);
      expect(spec, name).toBeDefined();
      if (!spec) continue;
      expect(setName(spec)).toBe(name);
      const text = readFileSync(path.join(INPUTS, 'synthetic', name), 'utf8');
      expect(synthetic(snapshot(spec.species), spec), name).toBe(text);
      expect(text.length).toBeLessThan(64 * 1024);
      // A non-human set stays mostly its species' own proteins: ChEBI ids (digits) at most 12%.
      if (spec.species !== 'human') {
        const chebi = text.split('\n').filter((line) => /^\d+$/.test(line)).length;
        expect(chebi / spec.size, name).toBeLessThanOrEqual(0.12);
      }
    }
  });

  it('change with the seed, and refuse a size the snapshot cannot give', () => {
    const ids = snapshot('human');
    const spec = { species: 'human', seed: 1, size: 20, columns: 0 };
    expect(synthetic(ids, spec)).not.toBe(synthetic(ids, { ...spec, seed: 2 }));
    expect(synthetic(ids, spec)).toBe(synthetic(ids, { ...spec }));
    expect(() => synthetic(ids, { ...spec, size: ids.length + 1 })).toThrow(/a set of/);
    expect(() => identifiersOf('#x\nA\nB\nA\n')).toThrow('the snapshot gives A twice');
  });

  it('are written so by the command line', () => {
    const out = mkdtempSync(path.join(tmpdir(), 'generate-'));
    try {
      const name = 'human-s3-n12.txt';
      const run = spawnSync(
        process.execPath,
        [
          path.join(HERE, 'generate.ts'),
          ...['--data', path.join(INPUTS, 'identifiers/human.txt'), '--species', 'human'],
          ...['--seed', '3', '--size', '12', '--out', out],
        ],
        { encoding: 'utf8' }
      );
      expect(run.status).toBe(0);
      expect(readFileSync(path.join(out, name), 'utf8')).toBe(
        readFileSync(path.join(INPUTS, 'synthetic', name), 'utf8')
      );
      const usage = spawnSync(process.execPath, [path.join(HERE, 'generate.ts'), '--seed', 'x']);
      expect(usage.status).toBe(3);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it('are each wrapped whole by the multipart bodies that name them', () => {
    const forms = readdirSync(path.join(INPUTS, 'form'));
    expect(forms.length).toBeGreaterThan(0);
    for (const form of forms) {
      const body = readFileSync(path.join(INPUTS, 'form', form), 'latin1');
      const name = /filename="([^"]+)"/.exec(body)?.[1] ?? '';
      const source = ['synthetic', 'import']
        .map((dir) => path.join(INPUTS, dir, name))
        .find((file) => existsSync(file));
      expect(source, form).toBeDefined();
      const part = body.slice(body.indexOf('\r\n\r\n') + 4, body.lastIndexOf('\r\n--'));
      expect(part).toBe(readFileSync(source ?? '', 'latin1'));
    }
  });
});

// Each committed golden file (corpus/golden/<release>.tsv) is what the release
// step judges that release's candidate against (T009): it must hold rows for
// exactly the cases the replay writes rows for (dump-cases.ts's), so that no case
// meets "golden holds no row" for the first time at release; be read whole by
// compare.ts and golden.ts alike; and be in goldenTsv's order, as golden.ts
// writes it. Seen failing (the periodic review of 25 Dec 2026), each from a
// kept copy of 99.tsv: one case's rows removed; two rows swapped.
describe('the golden files', () => {
  const dir = path.join(CORPUS, 'golden');
  const files = readdirSync(dir).filter((file) => file.endsWith('.tsv'));
  const cases = readCorpus(CORPUS);
  const withRows = cases.flatMap((kase) => (dumpCaseOf(kase, CORPUS) ? [kase.id] : [])).sort();

  it('are one per release', () => {
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(file).toMatch(/^[1-9]\d{0,3}\.tsv$/);
  });

  it.each(files)('%s holds every case with rows and no other, in golden.ts’s order', (file) => {
    const text = readFileSync(path.join(dir, file), 'utf8');
    expect([...goldenCases(text).keys()].sort()).toEqual(withRows);
    // Re-written by goldenTsv from its own cells, the file is unchanged: sorted as
    // golden.ts sorts, nothing between the columns.
    const [head = '', ...lines] = text.trimEnd().split('\n');
    expect(head).toBe('case\tstId\tresource\tn\tp_hex\tk\tpValue\tfdr\tnote');
    const rows = lines.map((line) => {
      const [
        c = '',
        stId = '',
        resource = '',
        n = '',
        pHex = '',
        k = '',
        pValue = '',
        fdr = '',
        note = '',
      ] = line.split('\t');
      return {
        case: c,
        stId,
        resource,
        n: Number(n),
        pHex,
        k: Number(k),
        pValue,
        fdr,
        note: note as '' | 'underflow',
      };
    });
    expect(goldenTsv(rows)).toBe(text);
    expect(readRows(text)).toHaveLength(lines.length);
  });

  // Each FDR is BH over its own list, one per case, resource and species'
  // hierarchy (the stable id's species), as Java builds them
  // (HierarchiesData.setResultStatistics): worked here in doubles from the
  // file's own p-values, as R's p.adjust works them, within the R check's
  // 1e-12. Seen failing on 99.tsv as T008 committed it, whose lists pooled
  // every species (#1552's review): 7,369 rows of its three cases that mix
  // species.
  it.each(files)('%s gives each list of one species’ hierarchy its own BH', (file) => {
    const lists = new Map<string, { pValue: number; fdr: number; row: string }[]>();
    for (const line of readFileSync(path.join(dir, file), 'utf8').trimEnd().split('\n').slice(1)) {
      const [c = '', stId = '', resource = '', , , , pValue = '', fdr = ''] = line.split('\t');
      const key = `${c} ${resource} ${hierarchyOf(stId)}`;
      const list = lists.get(key) ?? [];
      lists.set(key, list);
      list.push({ pValue: Number(pValue), fdr: Number(fdr), row: `${c} ${stId} ${resource}` });
    }
    const differ: string[] = [];
    for (const list of lists.values()) {
      const m = list.length;
      const ascending = [...list].sort((a, b) => a.pValue - b.pValue);
      let running = 1;
      for (let i = m - 1; i >= 0; i--) {
        const entry = ascending[i];
        if (!entry) continue;
        running = Math.min(running, (entry.pValue * m) / (i + 1));
        const scale = Math.max(Math.abs(running), Math.abs(entry.fdr));
        if (scale >= FLOOR && Math.abs(running - entry.fdr) / scale > 1e-12) differ.push(entry.row);
      }
    }
    expect(differ.slice(0, 5), `${differ.length} rows`).toEqual([]);
    expect(lists.size).toBeGreaterThan(0);
  });
});
