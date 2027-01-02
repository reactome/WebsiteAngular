// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { gzipped } from './download-endpoints.ts';
import { checkImport, importedResult } from './import-result.ts';
import { DOWNLOAD_CASES, RESULT_VARIANTS, SAME, demoResult } from './java-probes/download-cases.ts';
import { resultJson, resultJsonText } from './result-json.ts';
import {
  C,
  decodeStored,
  encodeStored,
  type StoredCounter,
  type StoredResult,
} from './stored-result.ts';

/**
 * The result files, operations 37 and 38 (spec 040 T041b), against Java's
 * own: each case (java-probes/download-cases.ts, the replay's demo, Java's own
 * result.json of release 99, and the variants ResultJsonProbe.java makes of
 * three) imported, saved and read back by analysis-core `74e3ffe`'s classes,
 * then written as analysis-service `9b147e1`'s DownloadController writes it,
 * both compiled unchanged, on JDK 11 (fixtures/result-json-jdk11.json). Here
 * the same text is imported and kept as this service keeps it, the variant
 * made as the probe makes it, and each file compared byte for byte: 37's as
 * sent, 38's decompressed, and 38's gzip header and trailer.
 */
interface Measured {
  case: string;
  messages: string[];
  'result.json': string;
  'result.json?importableOnly=true': string;
  'result.json.gz': string;
}
const MEASURED = (
  JSON.parse(readFileSync(join(__dirname, 'fixtures', 'result-json-jdk11.json'), 'utf8')) as {
    cases: Measured[];
  }
).cases;
const TEXTS: Record<string, string> = { ...DOWNLOAD_CASES, demo: demoResult() };

/** A case imported as the service keeps it, on `server`. */
function imported(name: string, server: string | null = 'http://localhost'): StoredResult {
  const checked = checkImport(TEXTS[name] ?? '', 99);
  if (!('result' in checked)) throw new Error(checked.messages.join('\n'));
  return importedResult(checked.result, 99, server);
}

/**
 * What ResultJsonProbe.java adds to the `interactors` case, as an analysis
 * finds it through EMBL, an auxiliary resource, each after what the import
 * filled. In its first pathway: the entity X1 mapped to EMBL1, the
 * interactor I4 (accession Q14) of EMBL1, the reactions 61 and 63, the
 * importable TOTAL an FDR of its own (0.125, as an analysis's may differ)
 * and EMBL a counter with a p-value. The second pathway's TOTAL a null
 * p-value. And a pathway of its own, R-HSA-650, whose entities X2, Zq, BB, m7, Aa,
 * kz, Q7, T5, r2 and w0 are each mapped to EMBL-{id}.
 */
function withAux(result: StoredResult): StoredResult {
  const embl = result.resources.length;
  const identifiers = [...result.identifiers];
  const samples = [...result.samples];
  const names = [...result.names];
  const reactions = [...result.reactions];
  const add = <T>(list: T[], item: T) => list.push(item) - 1;
  const x1 = add(identifiers, 'X1');
  const i4 = add(identifiers, 'I4');
  const embl1Sample = add(samples, [embl, 'EMBL1']);
  const emblKey = result.keyResources.length;
  const q14 = add(names, 'Q14');
  const embl1Name = add(names, 'EMBL1');
  const r63 = add(reactions, [63, 'R-HSA-63']);
  const r61 = result.reactions.findIndex(([dbId]) => dbId === 61);
  const alone = ['X2', 'Zq', 'BB', 'm7', 'Aa', 'kz', 'Q7', 'T5', 'r2', 'w0'].flatMap((id) => [
    add(identifiers, id),
    emblKey,
    add(samples, [embl, `EMBL-${id}`]),
  ]);
  const [first, second, ...rest] = result.pathways;
  if (!first || !second) throw new Error('no pathways');
  const counter = (values: number[]) => values as unknown as StoredCounter;
  return {
    ...result,
    identifiers,
    values: [...result.values, ...identifiers.slice(result.values.length).map(() => [])],
    resources: [...result.resources, { name: 'EMBL', aux: true }],
    samples,
    keyResources: [...result.keyResources, 'EMBL'],
    names,
    reactions,
    pathways: [
      {
        ...first,
        counters: [
          ...first.counters.map((c) =>
            c[C.slot] === 1 ? (c.map((v, at) => (at === C.fdr ? 0.125 : v)) as StoredCounter) : c
          ),
          // EMBL's: its totals, ratios, p-value and FDR; what it found is counted, not read.
          counter([2 + embl, 7, 0, 2, 0, 9, 0, 4, 0, 0.75, 0.5, 0.125, 0.05, 0.06]),
        ],
        found: [...first.found, x1, emblKey, embl1Sample],
        interactors: [...first.interactors, q14, embl, embl1Name, i4],
        reactions: [...first.reactions, embl, r61, embl, r63],
      },
      {
        ...second,
        counters: second.counters.map((c) =>
          c[C.slot] === 0 ? (c.map((v, at) => (at === C.pValue ? null : v)) as StoredCounter) : c
        ),
      },
      ...rest,
      {
        dbId: 650,
        stId: 'R-HSA-650',
        name: 'Pathway R-HSA-650',
        species: first.species,
        llp: true,
        inDisease: false,
        // The file's TOTAL under both TOTALs; its counts found are counted, not read.
        counters: [0, 1].map((slot) =>
          counter([slot, 5, 0, 0, 0, 5, 0, 3, 0, 0.5, 0.0, 0.25, 0.04, 0.02])
        ),
        found: alone,
        reactions: [],
        interactors: [],
        exp: [],
      },
    ],
  };
}

/** A case or variant as the probe made it, kept and read back as this service keeps it. */
function stored(name: string): StoredResult {
  const [base = '', variant] = name.split('/');
  let result = imported(base, variant === 'server-null' ? null : 'http://localhost');
  if (variant === 'comparison')
    result = {
      ...result,
      summary: {
        ...result.summary,
        type: 'SPECIES_COMPARISON',
        projection: false,
        interactors: false,
        sampleName: null,
        species: 48892,
        includeDisease: true,
      },
      warnings: null,
    };
  if (variant === 'aux') result = withAux(result);
  return decodeStored(encodeStored(result));
}

const whole = (parts: Iterable<string>) => [...parts].join('');
const java38 = (measured: Measured) => Buffer.from(measured['result.json.gz'], 'base64');

describe("the result files, as Java's DownloadController writes them", () => {
  it('holds a case for every one built and each variant, each taken by the import', () => {
    const names = [...Object.keys(TEXTS), ...RESULT_VARIANTS.map((v) => v.join('/'))];
    expect(MEASURED.map((c) => c.case).sort()).toEqual(names.sort());
    for (const c of MEASURED) expect([c.case, c.messages]).toEqual([c.case, []]);
  });

  it.each(MEASURED.map((c) => c.case))('writes %s byte for byte', async (name) => {
    const measured = MEASURED.find((c) => c.case === name);
    if (!measured) throw new Error(`no case ${name}`);
    const result = stored(name);
    const importable = measured['result.json?importableOnly=true'];
    expect(whole(resultJson('TOKEN', 99, result, false))).toBe(measured['result.json']);
    expect(whole(resultJson('TOKEN', 99, result, true))).toBe(
      importable === SAME ? measured['result.json'] : importable
    );
    const text = Buffer.from(whole(resultJsonText('TOKEN', 99, result)), 'utf8');
    const java = java38(measured);
    expect(text.equals(gunzipSync(java))).toBe(true);
    // The header Java's GZIPOutputStream writes, and the trailer (the CRC and the length)
    // of the same text; the deflate stream between them is zlib's (declared).
    const mine = await gzipped(resultJsonText('TOKEN', 99, result));
    expect(mine.subarray(0, 10).toString('hex')).toBe(java.subarray(0, 10).toString('hex'));
    expect(mine.subarray(-8).toString('hex')).toBe(java.subarray(-8).toString('hex'));
    expect(gunzipSync(mine).equals(text)).toBe(true);
  });

  it("writes a server Java's import had none for as Java: left out of 37, null in 38", () => {
    const json = whole(resultJson('TOKEN', 99, stored('plain/server-null'), false));
    const text = whole(resultJsonText('TOKEN', 99, stored('plain/server-null')));
    expect(json).toContain('"sampleName":"synthetic","includeDisease":true}');
    expect(text).toContain('"sampleName":"synthetic","server":null,"includeDisease":true,');
  });

  it("writes a species comparison's summary without its species, sample name or warnings", () => {
    const json = whole(resultJson('TOKEN', 99, stored('plain/comparison'), false));
    expect(json).toContain(
      '"type":"SPECIES_COMPARISON","server":"http://localhost","includeDisease":true}'
    );
    expect(json.endsWith('"notFound":[{"id":"NOPE1","exp":[]},{"id":"NOPE2","exp":[]}]}')).toBe(
      true
    );
    expect(whole(resultJsonText('TOKEN', 99, stored('plain/comparison')))).toMatch(
      /\],"warnings":null\}$/
    );
  });

  it("keeps the first row of an identifier found only through auxiliary resources under two keys (read from Java's source)", () => {
    // X1 again, under another key's resource, with values of its own: getAnalysisIdentifiers'
    // HashSet keeps the one its walk of getFoundEntitiesMap's keys meets first.
    const aux = stored('interactors/aux');
    const last = aux.pathways.at(-1);
    if (!last) throw new Error('no pathway');
    const result: StoredResult = {
      ...aux,
      identifiers: [...aux.identifiers, 'X1'],
      values: [...aux.values, [9]],
      keyResources: [...aux.keyResources, 'NCBI_PROTEIN'],
      samples: [...aux.samples, [aux.resources.length - 1, 'EMBL-X1']],
      pathways: [
        ...aux.pathways.slice(0, -1),
        {
          ...last,
          found: [
            ...last.found,
            aux.identifiers.length,
            aux.keyResources.length,
            aux.samples.length,
          ],
        },
      ],
    };
    const notFound = whole(resultJson('TOKEN', 99, result, true)).split('],"notFound":')[1];
    expect(notFound).toContain('{"id":"X1","exp":[]}');
    expect(notFound).not.toContain('{"id":"X1","exp":[9.0]}');
  });

  it('leaves out under importableOnly what an auxiliary resource found, and names what it alone found not found', () => {
    const json = whole(resultJson('TOKEN', 99, stored('interactors/aux'), true));
    const [pathways, notFound] = json.split('],"notFound":');
    expect(pathways).not.toMatch(/"EMBL|"X1"|"X2"|"I4"|"Q14"|R-HSA-63|R-HSA-650/);
    // In Java's HashSet's order, BB before Aa in their one bucket (the order added).
    const ids = ['T5', 'Q7', 'm7', 'kz', 'Zq', 'w0', 'X1', 'X2', 'BB', 'Aa', 'r2'];
    expect(notFound).toBe(
      `[${ids.map((id) => `{"id":"${id}","exp":[]}`).join(',')}],"warnings":[]}`
    );
    // Without it, all of them, as Java writes them.
    expect(whole(resultJson('TOKEN', 99, stored('interactors/aux'), false))).toMatch(
      /"id":"I4".*"resources":\["EMBL","UNIPROT"\],"dbId":61,.*"notFound":\[\]/
    );
  });
});
