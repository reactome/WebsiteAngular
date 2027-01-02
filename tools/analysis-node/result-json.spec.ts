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
 * What ResultJsonProbe.java adds to the `interactors` case's first pathway, as
 * an analysis finds it through EMBL, an auxiliary resource: the entity X1
 * mapped to EMBL1, the interactor I4 (accession Q14) of EMBL1, and the
 * reactions 61 and 63, each added after what the import filled, and the
 * importable TOTAL an FDR of its own (0.125, as an analysis's may differ); and a
 * pathway of its own, R-HSA-650, whose one entity, X2, is mapped to EMBL2.
 */
function withAux(result: StoredResult): StoredResult {
  const embl = result.resources.length;
  const row = <T>(list: readonly T[], item: T) => [[...list, item], list.length] as const;
  const [identifiers, x1] = row(result.identifiers, 'X1');
  const [identifiers2, i4] = row(identifiers, 'I4');
  const [identifiers3, x2] = row(identifiers2, 'X2');
  const [samples, embl1Sample] = row(result.samples, [embl, 'EMBL1'] as const);
  const [samples2, embl2Sample] = row(samples, [embl, 'EMBL2'] as const);
  const [keyResources, emblKey] = row(result.keyResources, 'EMBL');
  const [names, q14] = row(result.names, 'Q14');
  const [names2, embl1Name] = row(names, 'EMBL1');
  const [reactions, r63] = row(result.reactions, [63, 'R-HSA-63'] as const);
  const r61 = result.reactions.findIndex(([dbId]) => dbId === 61);
  const [first, ...rest] = result.pathways;
  if (!first) throw new Error('no pathway');
  return {
    ...result,
    identifiers: identifiers3,
    values: [...result.values, [], [], []],
    resources: [...result.resources, { name: 'EMBL', aux: true }],
    samples: samples2,
    keyResources,
    names: names2,
    reactions,
    pathways: [
      {
        ...first,
        counters: first.counters.map((c) =>
          c[C.slot] === 1 ? (c.map((v, at) => (at === C.fdr ? 0.125 : v)) as StoredCounter) : c
        ),
        found: [...first.found, x1, emblKey, embl1Sample],
        interactors: [...first.interactors, q14, embl, embl1Name, i4],
        reactions: [...first.reactions, embl, r61, embl, r63],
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
        counters: [0, 1].map((slot): StoredCounter => [
          slot,
          5,
          0,
          0,
          0,
          5,
          0,
          3,
          0,
          0.5,
          0.0,
          0.25,
          0.04,
          0.02,
        ]),
        found: [x2, emblKey, embl2Sample],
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
    expect(resultJson('TOKEN', 99, result, false).join('')).toBe(measured['result.json']);
    expect(resultJson('TOKEN', 99, result, true).join('')).toBe(
      importable === SAME ? measured['result.json'] : importable
    );
    const text = Buffer.from([...resultJsonText('TOKEN', 99, result)].join(''), 'utf8');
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
    const [json] = resultJson('TOKEN', 99, stored('plain/server-null'), false);
    const [text] = [...resultJsonText('TOKEN', 99, stored('plain/server-null'))];
    expect(json).toContain('"sampleName":"synthetic","includeDisease":true}');
    expect(text).toContain('"sampleName":"synthetic","server":null,"includeDisease":true,');
  });

  it("writes a species comparison's summary without its species, sample name or warnings", () => {
    const json = resultJson('TOKEN', 99, stored('plain/comparison'), false);
    expect(json[0]).toContain(
      '"type":"SPECIES_COMPARISON","server":"http://localhost","includeDisease":true}'
    );
    expect(json.at(-1)).toBe(']}');
    expect([...resultJsonText('TOKEN', 99, stored('plain/comparison'))].at(-1)).toBe(
      '],"warnings":null}'
    );
  });

  it('leaves out under importableOnly what an auxiliary resource found, and names X1 and X2 not found', () => {
    const json = resultJson('TOKEN', 99, stored('interactors/aux'), true).join('');
    const [pathways, notFound] = json.split('],"notFound":');
    expect(pathways).not.toMatch(/"EMBL|"X1"|"X2"|"I4"|"Q14"|R-HSA-63|R-HSA-650/);
    expect(notFound).toBe('[{"id":"X1","exp":[]},{"id":"X2","exp":[]}],"warnings":[]}');
    // Without it, all of them, as Java writes them.
    expect(resultJson('TOKEN', 99, stored('interactors/aux'), false).join('')).toMatch(
      /"id":"I4".*"resources":\["EMBL","UNIPROT"\],"dbId":61,.*"notFound":\[\]/
    );
  });
});
