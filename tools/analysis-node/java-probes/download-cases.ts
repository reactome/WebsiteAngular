/**
 * The synthetic results of spec 040 T041a's fixture (fixtures/download-jdk11.json):
 * imports (ReactomeGSA's shape, `ExternalAnalysisResult`) whose stored
 * results the CSV downloads (operations 34-36) are asked of, as
 * DownloadProbe.java asks analysis-service's own DownloadHelper on JDK 11.
 *
 * - `node download-cases.ts write <dir>` writes each case to `<dir>/<name>.json`;
 * - `node download-cases.ts fixture <fixture> <probe output>` writes the fixture:
 *   what the probe said Java wrote for each case and download;
 * - `node download-cases.ts result-fixture <fixture> <probe output>` writes T041b's
 *   (fixtures/result-json-jdk11.json): what ResultJsonProbe.java said Java wrote
 *   for each case, and each of RESULT_VARIANTS, as operations 37 and 38.
 *
 * A number the JSON must spell as Java's reader takes it (`-0.0`, which
 * `JSON.stringify` writes `0`) is a placeholder string until the text is made.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

/** The resources each case's pathways and found downloads are asked for. */
export const DOWNLOAD_RESOURCES = [
  'TOTAL',
  'total',
  'UNIPROT',
  'uniprotkb',
  'ENSEMBL',
  'CHEBI',
  'EMBL',
  'NCBI_GENE',
] as const;

/** `-0.0`, spelt so in the text. */
const NEGATIVE_ZERO = '@-0.0@';
type Value = number | string | null;
type Main = readonly [resource: string, id: string];

const mapsTo = (mains: readonly Main[]) => mains.map(([resource, id]) => ({ resource, id }));
const entity = (id: string, mains: readonly Main[], exp: readonly Value[] = []) => ({
  id,
  exp,
  mapsTo: mapsTo(mains),
});
const interactor = (
  id: string,
  interactions: readonly (readonly [accession: string, mains: readonly Main[]])[],
  exp: readonly Value[] = []
) => ({
  id,
  exp,
  mapsTo: interactions.map(([accession, mains]) => ({
    id: accession,
    interactsWith: mapsTo(mains),
  })),
});
const reaction = (dbId: number, stId: string, resources: readonly string[]) => ({
  resources,
  dbId,
  stId,
});
const statistics = (resource: string, values: Record<string, Value | readonly Value[]> = {}) => ({
  resource,
  entitiesCount: 5,
  entitiesFound: 1,
  entitiesRatio: 0.5,
  entitiesPValue: 0.01,
  entitiesFDR: 0.02,
  interactorsCount: 0,
  interactorsFound: 0,
  interactorsRatio: 0.0,
  entitiesAndInteractorsCount: 5,
  entitiesAndInteractorsFound: 1,
  reactionsCount: 3,
  reactionsFound: 1,
  reactionsRatio: 0.25,
  exp: [],
  ...values,
});
const HUMAN = { speciesID: 48887, taxID: '9606', name: 'Homo sapiens' };

interface PathwayParts {
  readonly stId: string;
  readonly name?: string;
  readonly species?: { speciesID: number; taxID: string; name: string };
  readonly inDisease?: boolean;
  readonly entities: readonly unknown[];
  readonly interactors?: readonly unknown[];
  readonly reactions: readonly unknown[];
  readonly statistics: readonly unknown[];
}
const pathway = (parts: PathwayParts) => ({
  stId: parts.stId,
  dbId: Number(parts.stId.split('-')[2]),
  name: parts.name ?? `Pathway ${parts.stId}`,
  species: parts.species ?? HUMAN,
  llp: true,
  inDisease: parts.inDisease ?? false,
  data: {
    entities: parts.entities,
    interactors: parts.interactors ?? [],
    reactions: parts.reactions,
    statistics: parts.statistics,
  },
});

interface ResultParts {
  readonly interactors?: boolean;
  readonly columns?: readonly string[];
  readonly min?: Value;
  readonly max?: Value;
  readonly pathways: readonly unknown[];
  readonly notFound?: readonly { id: string; exp: readonly Value[] }[];
}
const result = (parts: ResultParts) => ({
  summary: {
    token: 'X',
    version: 99,
    projection: false,
    interactors: parts.interactors ?? false,
    type: parts.columns?.length ? 'EXPRESSION' : 'OVERREPRESENTATION',
    sampleName: 'synthetic',
    includeDisease: true,
  },
  expressionSummary: {
    columnNames: parts.columns ?? [],
    min: parts.min ?? null,
    max: parts.max ?? null,
  },
  pathways: parts.pathways,
  notFound: parts.notFound ?? [],
  warnings: [],
});

/**
 * Strings whose hashCodes are equal in pairs (`Aa` and `BB`, `AaAa` and `BBBB`), so a
 * set's order shows the order they were added in. No bucket of any map becomes a tree
 * (measured): in a table of 64 or more Java makes one of a bucket's ninth key by `put`, or
 * its eighth by `computeIfAbsent` (`MapSet`'s fill), and a tree orders keys that are not
 * Comparable by their identity hash, an order no port can know (declared).
 */
const COLLIDING = ['Aa', 'BB', 'AaAa', 'BBBB', 'Bb'];

/** The review's 26 interactors (#1597, F3), in the order met. */
const INTERACTOR_IDS = [
  'zz',
  'Q9',
  'a',
  'M17',
  'b2',
  'C',
  'x1',
  'AA',
  'y',
  'Z',
  'P04637',
  'Q13',
  'K',
  'kk',
  'O00',
  'ABCDEF',
  'r',
  'Mm',
  'N',
  'q',
  'ZZZ',
  'L1',
  'L2',
  'L3',
  'L10',
  'L20',
];

const reactions = (from: number, count: number, resources: readonly string[]) =>
  Array.from({ length: count }, (_, i) => reaction(from + i, `R-HSA-${from + i}`, resources));

const CASES_BUILT: Record<string, unknown> = {
  plain: result({
    pathways: [
      pathway({
        stId: 'R-HSA-100',
        entities: [
          entity('P1', [['UNIPROT', 'P1']]),
          entity('G2', [
            ['UNIPROT', 'Q2'],
            ['ENSEMBL', 'ENSG2'],
          ]),
          entity('CHEBI:3', [['CHEBI', 'CHEBI:3']]),
        ],
        reactions: [
          reaction(11, 'R-HSA-11', ['UNIPROT', 'ENSEMBL']),
          reaction(12, 'R-HSA-12', ['CHEBI']),
          reaction(13, 'R-HSA-13', ['UNIPROT']),
        ],
        statistics: [
          statistics('TOTAL', { entitiesFound: 3, entitiesPValue: 0.01 }),
          statistics('UNIPROT', { entitiesPValue: 0.03 }),
          statistics('CHEBI', { entitiesPValue: 0.2 }),
        ],
      }),
      // Equal p-values: the stored order kept; ENSEMBL found without its statistics.
      pathway({
        stId: 'R-HSA-200',
        inDisease: true,
        entities: [entity('G2', [['ENSEMBL', 'ENSG2']]), entity('P5', [['UNIPROT', 'P5']])],
        reactions: [reaction(21, 'R-HSA-21', ['ENSEMBL']), reaction(22, 'R-HSA-22', ['UNIPROT'])],
        statistics: [
          statistics('TOTAL', { entitiesPValue: 0.01 }),
          statistics('UNIPROT', { entitiesPValue: 0.001, entitiesFDR: 0.5 }),
        ],
      }),
      pathway({
        stId: 'R-HSA-300',
        entities: [entity('P1', [['UNIPROT', 'P1']])],
        reactions: [reaction(11, 'R-HSA-11', ['UNIPROT'])],
        statistics: [
          statistics('TOTAL', { entitiesPValue: 0.001 }),
          statistics('UNIPROT', { entitiesPValue: 0.02 }),
        ],
      }),
    ],
    notFound: [
      { id: 'NOPE1', exp: [] },
      { id: 'NOPE2', exp: [] },
    ],
  }),
  text: result({
    columns: ['a,b', 'q"uote', 'new\nline', 'lone\ud800', 'é𝔘'],
    min: -10,
    max: 10,
    pathways: [
      pathway({
        stId: 'R-HSA-400',
        name: 'A "quoted", comma\nnewline\r\nβ 𝔘 lone \udc00 end',
        species: { speciesID: 48887, taxID: '96,06', name: 'Homo, "sapiens"\n\ud800' },
        entities: [
          entity('A,1', [['UNIPROT', 'M,1']], [1, 2, 3, 4, 5]),
          entity('B"2', [['UNIPROT', 'M"2']], [1, 2, 3, 4, 5]),
          entity('C\n3', [['ENSEMBL', 'M\n3']], [1, 2, 3, 4, 5]),
          entity('é\ud800', [['UNIPROT', '𝔘\udc00']], [1, 2, 3, 4, 5]),
        ],
        reactions: [reaction(41, 'R-HSA-41', ['UNIPROT', 'ENSEMBL'])],
        statistics: [
          statistics('TOTAL', { exp: [1, 2, 3, 4, 5] }),
          statistics('UNIPROT', { exp: [1, -2, 3, -4, 5] }),
        ],
      }),
    ],
    notFound: [
      { id: 'x,y', exp: [1, 2, 3, 4, 5] },
      { id: 'q"\n\ud800', exp: [0, 0, 0, 0, 0] },
    ],
  }),
  numbers: result({
    columns: ['c1', 'c2', 'c3'],
    min: -1.7976931348623157e308,
    max: 1.7976931348623157e308,
    pathways: [
      pathway({
        stId: 'R-HSA-500',
        entities: [
          entity('N1', [['UNIPROT', 'N1']], [NEGATIVE_ZERO, 4.9e-324, 1.7976931348623157e308]),
          entity('N2', [['UNIPROT', 'N2']], [1e-5, 1e7, 0.001]),
          entity('N3', [['ENSEMBL', 'N3']], [-1.7976931348623157e308, 123456789.0, -1.5]),
        ],
        reactions: [reaction(51, 'R-HSA-51', ['UNIPROT', 'ENSEMBL'])],
        statistics: [
          statistics('TOTAL', {
            entitiesRatio: NEGATIVE_ZERO,
            entitiesPValue: 4.9e-324,
            entitiesFDR: 0.0,
            reactionsRatio: 1.7976931348623157e308,
            entitiesCount: 2147483647,
            exp: [NEGATIVE_ZERO, 1e-300, 1.7976931348623157e308],
          }),
          statistics('UNIPROT', {
            entitiesRatio: 1e-5,
            entitiesPValue: 1e7,
            entitiesFDR: 'NaN',
            reactionsRatio: 0.001,
            exp: [1e-5, 1e7, 0.001],
          }),
          statistics('ENSEMBL', { entitiesRatio: 123456789.0, exp: [1, 2, 3] }),
        ],
      }),
    ],
    notFound: [
      { id: 'Z1', exp: [NEGATIVE_ZERO, 1e-300, 4.9e-324] },
      { id: 'Z2', exp: [1e-5, 1e7, 1.7976931348623157e308] },
    ],
  }),
  // A reaction's stId as each pathway and resource gave it (#1596's review, F1).
  reactions: result({
    pathways: [
      pathway({
        stId: 'R-HSA-100',
        entities: [entity('P1', [['UNIPROT', 'P1']])],
        reactions: [reaction(11, 'R-HSA-11', ['UNIPROT'])],
        statistics: [statistics('TOTAL', { entitiesPValue: 0.001 }), statistics('UNIPROT')],
      }),
      pathway({
        stId: 'R-HSA-200',
        entities: [entity('P1', [['UNIPROT', 'P1']]), entity('E1', [['ENSEMBL', 'E1']])],
        reactions: [
          reaction(11, 'R-MMU-99911', ['UNIPROT']),
          reaction(12, 'R-HSA-120', ['UNIPROT']),
          reaction(12, 'R-HSA-121', ['ENSEMBL']),
          reaction(11, 'R-HSA-119', ['UNIPROT', 'ENSEMBL']),
        ],
        statistics: [statistics('TOTAL'), statistics('UNIPROT'), statistics('ENSEMBL')],
      }),
    ],
  }),
  // Statistics in the file's order, ENSEMBL's and CHEBI's one bucket of Java's HashMap (T041b);
  // a resource given twice, its last values at its first place.
  statistics: result({
    pathways: [
      pathway({
        stId: 'R-HSA-1000',
        entities: [
          entity('C1', [['CHEBI', 'CHEBI:1']]),
          entity('E1', [['ENSEMBL', 'E1']]),
          entity('P1', [['UNIPROT', 'P1']]),
        ],
        reactions: [
          reaction(101, 'R-HSA-101', ['CHEBI']),
          reaction(102, 'R-HSA-102', ['ENSEMBL', 'CHEBI']),
        ],
        statistics: [
          statistics('TOTAL'),
          statistics('CHEBI', { entitiesPValue: 0.3 }),
          statistics('UNIPROT'),
          statistics('ENSEMBL', { entitiesPValue: 0.2 }),
        ],
      }),
      pathway({
        stId: 'R-HSA-1001',
        entities: [entity('E1', [['ENSEMBL', 'E1']]), entity('C1', [['CHEBI', 'CHEBI:1']])],
        reactions: [reaction(102, 'R-HSA-102', ['ENSEMBL', 'CHEBI'])],
        statistics: [
          statistics('TOTAL', { entitiesPValue: 0.5 }),
          statistics('ENSEMBL', { entitiesPValue: 0.5 }),
          statistics('CHEBI'),
          statistics('ENSEMBL', { entitiesPValue: 0.04 }),
        ],
      }),
    ],
  }),
  // Interactors whose hashes order them otherwise than met (#1597's review, F3: M21).
  'interactor-order': result({
    interactors: true,
    pathways: [
      pathway({
        stId: 'R-HSA-1100',
        entities: [entity('P1', [['UNIPROT', 'P1']]), entity('E1', [['ENSEMBL', 'E1']])],
        interactors: INTERACTOR_IDS.map((id, i) =>
          interactor(id, [
            [`ACC${String(i % 5)}`, [i % 2 === 0 ? ['ENSEMBL', 'E1'] : ['UNIPROT', 'P1']]],
            [`B${String(i % 3)}`, [['UNIPROT', 'P1']]],
          ])
        ),
        reactions: [reaction(1, 'R-HSA-1', ['UNIPROT']), reaction(2, 'R-HSA-2', ['ENSEMBL'])],
        statistics: [statistics('ENSEMBL'), statistics('TOTAL'), statistics('UNIPROT')],
      }),
    ],
  }),
  // One accession shared by 40 interactors: each names it in full, 40 times 40 (F1's shape).
  quadratic: result({
    interactors: true,
    pathways: [
      pathway({
        stId: 'R-HSA-1200',
        entities: [entity('P1', [['UNIPROT', 'P1']])],
        interactors: Array.from({ length: 40 }, (_, i) =>
          interactor(`I${String(i)}`, [['Q1', [['UNIPROT', 'P1']]]])
        ),
        reactions: [reaction(1, 'R-HSA-1', ['UNIPROT'])],
        statistics: [statistics('TOTAL'), statistics('UNIPROT')],
      }),
    ],
  }),
  empty: result({ pathways: [] }),
  'empty-columns': result({
    columns: ['x', 'y'],
    min: 0,
    max: 1,
    pathways: [],
    notFound: [{ id: 'Q', exp: [0.5, 1] }],
  }),
  interactors: result({
    interactors: true,
    pathways: [
      pathway({
        stId: 'R-HSA-600',
        entities: [entity('P1', [['UNIPROT', 'P1']]), entity('E1', [['ENSEMBL', 'E1']])],
        interactors: [
          interactor('I1', [
            ['Q11', [['UNIPROT', 'P1']]],
            ['Q12', [['ENSEMBL', 'E1']]],
          ]),
          interactor('I2', [['Q11', [['UNIPROT', 'P1']]]]),
        ],
        reactions: [reaction(61, 'R-HSA-61', ['UNIPROT']), reaction(62, 'R-HSA-62', ['ENSEMBL'])],
        statistics: [
          statistics('TOTAL', { interactorsCount: 9, interactorsRatio: 0.3 }),
          statistics('UNIPROT', { interactorsCount: 4 }),
          statistics('ENSEMBL'),
        ],
      }),
      // No interactor: the TOTAL row's mapped entities and its interactors empty.
      pathway({
        stId: 'R-HSA-700',
        entities: [entity('P1', [['UNIPROT', 'P1']])],
        reactions: [reaction(71, 'R-HSA-71', ['UNIPROT'])],
        statistics: [statistics('TOTAL'), statistics('UNIPROT')],
      }),
      // Interactors under UNIPROT alone: the ENSEMBL row's columns empty.
      pathway({
        stId: 'R-HSA-800',
        entities: [entity('E1', [['ENSEMBL', 'E1']])],
        interactors: [interactor('I3', [['Q13', [['UNIPROT', 'P9']]]])],
        reactions: [reaction(81, 'R-HSA-81', ['UNIPROT', 'ENSEMBL'])],
        statistics: [statistics('TOTAL'), statistics('ENSEMBL'), statistics('UNIPROT')],
      }),
    ],
  }),
  many: result({
    interactors: true,
    pathways: [
      pathway({
        stId: 'R-HSA-900',
        entities: [
          ...COLLIDING.map((id) => entity(id, [['UNIPROT', id]])),
          ...COLLIDING.map((id) => entity(`${id}x`, [['ENSEMBL', id]])),
          ...Array.from({ length: 30 }, (_, i) =>
            entity(`S${i}`, [
              ['UNIPROT', `U${i}`],
              ['ENSEMBL', `E${i % 7}`],
            ])
          ),
        ],
        interactors: COLLIDING.map((id, i) =>
          interactor(`I${id}`, [
            [COLLIDING[(i + 1) % COLLIDING.length] ?? '', [['UNIPROT', id]]],
            [`acc${i}`, [['ENSEMBL', id]]],
          ])
        ),
        reactions: [
          ...reactions(1000, 20, ['UNIPROT']),
          ...reactions(1015, 20, ['ENSEMBL']),
          ...[17, 49, 65, 81, 4294967313].map((dbId) =>
            reaction(dbId, `R-HSA-${dbId}`, ['UNIPROT', 'ENSEMBL'])
          ),
        ],
        statistics: [statistics('TOTAL'), statistics('UNIPROT'), statistics('ENSEMBL')],
      }),
      pathway({
        stId: 'R-HSA-901',
        entities: [
          ...COLLIDING.slice(2).map((id) => entity(id, [['UNIPROT', `${id}y`]])),
          ...Array.from({ length: 12 }, (_, i) => entity(`S${i * 2}`, [['UNIPROT', `V${i}`]])),
        ],
        reactions: reactions(2000, 13, ['UNIPROT']),
        statistics: [statistics('TOTAL', { entitiesPValue: 0.5 }), statistics('UNIPROT')],
      }),
    ],
    notFound: [...COLLIDING, ...Array.from({ length: 10 }, (_, i) => `NF${i}`)].map((id) => ({
      id: `${id}!`,
      exp: [],
    })),
  }),
};

/** Each case's text, as the import reads it. */
export const DOWNLOAD_CASES: Record<string, string> = Object.fromEntries(
  Object.entries(CASES_BUILT).map(([name, value]) => [
    name,
    JSON.stringify(value).replaceAll(`"${NEGATIVE_ZERO}"`, '-0.0'),
  ])
);

/** The replay's demo, Java's own result.json (release 99), cut to 51 pathways: tools/analysis-gateway/replay/fixtures. */
export const demoResult = () =>
  gunzipSync(
    readFileSync(
      join(import.meta.dirname, '../../analysis-gateway/replay/fixtures/demo.result.json.gz')
    )
  ).toString('utf8');

const ABOUT =
  "Spec 040 T041a: synthetic imports (java-probes/download-cases.ts) and the replay demo (Java's own " +
  'result.json of release 99, `demo`), each made an AnalysisStoredResult by analysis-core 74e3ffe ' +
  '(its classes compiled unchanged), saved and read back by Kryo 5.3.0 (ResultDataUtils), then ' +
  "downloaded by analysis-service 9b147e1's DownloadHelper (compiled unchanged) on JDK 11 with UTF-8 " +
  'the default charset, as the service image runs it: `pathways/R` operation 34 for resource R, ' +
  '`found/R` operation 35, `notfound` operation 36; each the file it wrote, as text (a lone ' +
  'surrogate its encoder wrote `?`), or `thrown: ` the exception. Measured with ' +
  'tools/analysis-node/java-probes/DownloadProbe.java.';

const IMPORTABLE = 'result.json?importableOnly=true';
/** What T041b's fixture holds for an importableOnly file the same as `result.json`. */
export const SAME = '= result.json';

/** The variants ResultJsonProbe.java makes of a case (T041b): `[case, variant]`. */
export const RESULT_VARIANTS = [
  ['plain', 'server-null'],
  ['plain', 'comparison'],
  ['interactors', 'aux'],
] as const;

const RESULT_ABOUT =
  "Spec 040 T041b: synthetic imports (java-probes/download-cases.ts) and the replay demo (Java's own " +
  'result.json of release 99, `demo`), each made an AnalysisStoredResult by analysis-core 74e3ffe ' +
  '(its classes compiled unchanged), saved and read back by Kryo 5.3.0 (ResultDataUtils), then ' +
  "written as analysis-service 9b147e1's DownloadController answers it, on JDK 11 with UTF-8 the " +
  "default charset: `result.json` operation 37 (WebConfig's NON_NULL mapper, Jackson 2.13.4.2's " +
  "UTF-8 generator, as Spring's converter writes it), with `?importableOnly=true` too; " +
  "(where it is the same, `= result.json`); `result.json.gz` operation 38, DownloadHelper.getExternalResultsGZIP's file, as base64 (DownloadHelper " +
  "compiled unchanged). A `case/variant` is made by the probe: `server-null` the import's server null, " +
  "`comparison` the stored summary a species comparison's and its warnings null, `aux` what an " +
  'analysis finds through EMBL, an auxiliary resource, added to the first pathway. Measured with ' +
  'tools/analysis-node/java-probes/ResultJsonProbe.java.';

const [mode, path, probeOutput] = process.argv.slice(2);
// Run, not imported (the spec imports the cases).
const run = import.meta.filename === process.argv[1];
if (run && mode === 'write' && path) {
  mkdirSync(path, { recursive: true });
  for (const [name, text] of Object.entries({ ...DOWNLOAD_CASES, demo: demoResult() }))
    writeFileSync(join(path, `${name}.json`), text);
} else if (run && (mode === 'fixture' || mode === 'result-fixture') && path && probeOutput) {
  const cases = readFileSync(probeOutput, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as unknown);
  const about = mode === 'fixture' ? ABOUT : RESULT_ABOUT;
  // An importableOnly file the same as the other is written as the name of it.
  for (const c of cases as Record<string, unknown>[])
    if (c[IMPORTABLE] !== undefined && c[IMPORTABLE] === c['result.json']) c[IMPORTABLE] = SAME;
  writeFileSync(path, `${JSON.stringify({ about, cases }, null, 2)}\n`);
}
