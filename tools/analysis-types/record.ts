/**
 * Record real AnalysisService answers for the kinds of analysis the end-to-end
 * recordings never run (spec 010 Story 5): an expression analysis with
 * interactors, gene names with identifiers not found, and metabolites. Each
 * is run once with an example file from the site's assets, projected to human
 * as the site always asks, and then read the ways the site reads a result.
 * And `operations`: every JSON operation of the service that neither those nor
 * the end-to-end recordings hold (spec 040 T026), from the same example files.
 *
 *     node tools/analysis-types/record.ts [origin] [name...]
 *
 * The origin defaults to http://127.0.0.1:8080, and the names to every run.
 * One request at a time, a pause between them: it runs against a shared
 * service. Only the first page of pathways is kept, as the site's table asks
 * for. Writes tools/analysis-types/recorded/<name>.json.
 *
 * `operations` needs the service on this machine (a loopback origin): its
 * address operations fetch from a server this script runs on loopback. In
 * what it writes, each stored result's `summary.server` is not Java's value
 * but the public site's address, put in place of the server it ran on; the
 * recordings' README says so too.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { AnalysisResult, AnalysisStoredResult } from '../../projects/contract/analysis.ts';

const HERE = import.meta.dirname;
const EXAMPLES = path.join(
  HERE,
  '../../projects/pathway-browser/src/assets/data/analysis-examples'
);
const OUT = path.join(HERE, 'recorded');

const RUNS = [
  {
    name: 'expression',
    file: 'demo.tsv',
    path: 'identifiers/projection?interactors=true&pageSize=20&page=1',
  },
  { name: 'gene-names', file: 'gene-name.tsv', path: 'identifiers/projection?pageSize=20&page=1' },
  {
    name: 'metabolites',
    file: 'metabolomics.tsv',
    path: 'identifiers/projection?pageSize=20&page=1',
  },
];

async function call(
  origin: string,
  method: string,
  route: string,
  body?: string | FormData,
  type = 'text/plain',
  failing = false
): Promise<{ status: number; text: string }> {
  const answer = await fetch(`${origin}/AnalysisService/${route}`, {
    method,
    // A form sets its own type, with its boundary.
    ...(body !== undefined && {
      body,
      ...(typeof body === 'string' && { headers: { 'Content-Type': type } }),
    }),
    signal: AbortSignal.timeout(120_000),
  });
  const text = await answer.text();
  // An error asked for is any; today's Java answers some mistakes with a 500 (spec 040 T008).
  const wrong = failing ? answer.status < 400 : answer.status !== 200;
  if (wrong) throw new Error(`${method} ${route}: ${answer.status} ${text.slice(0, 200)}`);
  return { status: answer.status, text };
}

/** The answer's text, which must be a 200. */
const read = async (...args: Parameters<typeof call>) => (await call(...args)).text;

const pause = () => new Promise((resolve) => setTimeout(resolve, 3000));

/** An answer to keep: its status where it is not 200, which is Java's error. */
type Kept = { route: string; status?: number; body: string };

/** Writes `recorded/<name>.json`: each route with its answer. */
function write(name: string, answers: Kept[]): void {
  writeFileSync(
    path.join(OUT, `${name}.json`),
    JSON.stringify(
      answers.map(({ route, status, body }) => ({
        route,
        ...(status !== undefined && { status }),
        answer: JSON.parse(body) as unknown,
      })),
      null,
      1
    ) + '\n'
  );
}

/**
 * Every JSON operation the other runs and the end-to-end recordings leave out:
 * an analysis without projection, of one identifier, from a form and from an
 * address; the mapping's six; the import's three; the token reads the site
 * never makes; the result's download; and Java's error answer. The analyses
 * run on demo.tsv, the mappings on uniprot.tsv. The address operations fetch
 * from a server this script runs on 127.0.0.1 for the purpose, so the service
 * asks nothing outside the machine; their routes record no address.
 */
async function recordOperations(origin: string): Promise<void> {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname))
    throw new Error(`operations: ${origin} is not this machine; its files are served on loopback`);
  const demo = readFileSync(path.join(EXAMPLES, 'demo.tsv'), 'utf8');
  const uniprot = readFileSync(path.join(EXAMPLES, 'uniprot.tsv'), 'utf8');
  const geneNames = readFileSync(path.join(EXAMPLES, 'gene-name.tsv'), 'utf8');
  const served = new Map<string, string>([
    ['/demo.tsv', demo],
    ['/uniprot.tsv', uniprot],
  ]);
  const files = createServer((request, response) => {
    const body = served.get(request.url ?? '');
    response.writeHead(body === undefined ? 404 : 200, { 'Content-Type': 'text/plain' });
    response.end(body ?? '');
  });
  await new Promise<void>((resolve) => files.listen(0, '127.0.0.1', resolve));
  const at = (file: string) => `http://127.0.0.1:${(files.address() as AddressInfo).port}${file}`;
  const form = (name: string, data: string, type = 'text/plain') => {
    const body = new FormData();
    body.append('file', new Blob([data], { type }), name);
    return body;
  };

  const answers: Kept[] = [];
  /** Asks, keeps the answer under `route` (the token written T), and returns it. */
  const ask = async (
    method: string,
    route: string,
    {
      body,
      type,
      failing = false,
      keep = (text: string) => text,
    }: {
      body?: string | FormData;
      type?: string;
      /** Java's error asked for: kept with its status. */
      failing?: boolean;
      keep?: (text: string) => string;
    } = {}
  ): Promise<string> => {
    const { status, text } = await call(origin, method, route, body, type, failing);
    const [pathname = '', query] = route.split('?');
    const recorded = pathname.replace(/^(token|download)\/[^/]+/, '$1/T');
    answers.push({
      route: `${method} /AnalysisService/${recorded}${query ? `?${query}` : ''}`,
      ...(failing && { status }),
      body: keep(text),
    });
    await pause();
    return text;
  };
  /** Keeps the first `n` of a list answer: every field is in those. */
  const first = (n: number) => (text: string) =>
    JSON.stringify((JSON.parse(text) as unknown[]).slice(0, n));
  const tokenOf = (text: string) => (JSON.parse(text) as AnalysisResult).summary.token;

  try {
    await ask('POST', 'identifiers/?interactors=true&pageSize=5&page=1', { body: demo });
    // Most interactors found first, so the pathway chosen has some to read.
    const sorted = 'sortBy=FOUND_INTERACTORS&order=DESC&pageSize=5&page=1';
    const result = await ask('POST', `identifiers/projection?interactors=true&${sorted}`, {
      body: demo,
    });
    const token = tokenOf(result);
    const { pathways } = JSON.parse(result) as AnalysisResult;
    const chosen = pathways.find((p) => (p.entities.interactorsFound ?? 0) > 0) ?? pathways[0];
    if (!chosen) throw new Error('operations: the analysis found no pathways to read');
    const pathway = chosen.stId;
    const some = pathways
      .slice(0, 3)
      .map((p) => p.stId)
      .join(',');
    await ask('POST', 'identifiers/form?pageSize=5&page=1', { body: form('demo.tsv', demo) });
    await ask('POST', 'identifiers/form/projection?pageSize=5&page=1', {
      body: form('demo.tsv', demo),
    });
    await ask('POST', 'identifiers/url/projection?pageSize=5&page=1', { body: at('/demo.tsv') });
    await ask('GET', 'identifier/P04637?pageSize=5&page=1');
    await ask('GET', 'identifier/P04637/projection?pageSize=5&page=1');

    await ask('GET', `token/${token}/filter/species/48887?resource=TOTAL`, {
      keep: (text) => {
        const whole = JSON.parse(text) as { pathways: unknown[] };
        return JSON.stringify({ ...whole, pathways: whole.pathways.slice(0, 5) });
      },
    });
    await ask('GET', `token/${token}/resources`);
    await ask('GET', `token/${token}/page/${pathway}?pageSize=5&resource=TOTAL`);
    await ask('GET', `token/${token}/pathways/binned?resource=TOTAL`);
    await ask('POST', `token/${token}/found/all?resource=TOTAL`, { body: some });
    await ask('GET', `token/${token}/found/entities/${pathway}?resource=TOTAL`);
    await ask('GET', `token/${token}/found/interactors/${pathway}?resource=TOTAL`);
    await ask('POST', `token/${token}/reactions/pathways?resource=TOTAL`, { body: some });
    // The whole result is every pathway's. Kept: the first pathway and two with
    // interactors, the identifiers not found, and the server the analysis ran
    // on written as the public site's address.
    const shortened = (text: string): string => {
      const whole = JSON.parse(text) as AnalysisStoredResult;
      const [head, ...rest] = whole.pathways;
      const withInteractors = rest.filter((p) => p.data.interactors.length > 0).slice(0, 2);
      return JSON.stringify({
        ...whole,
        summary: {
          ...whole.summary,
          ...(whole.summary.server && { server: 'https://reactome.org' }),
        },
        pathways: [...(head ? [head] : []), ...withInteractors],
        notFound: whole.notFound.slice(0, 5),
      });
    };
    const stored = await ask('GET', `download/${token}/result.json`, { keep: shortened });
    // And one with identifiers not found, which demo.tsv has none of.
    const genes = await ask('POST', 'identifiers/?pageSize=1&page=1', { body: geneNames });
    await ask('GET', `download/${tokenOf(genes)}/result.json`, { keep: shortened });

    await ask('POST', 'import/?pageSize=5&page=1', { body: stored, type: 'application/json' });
    await ask('POST', 'import/form?pageSize=5&page=1', {
      body: form('result.json', stored, 'application/json'),
    });
    served.set('/result.json', stored);
    await ask('POST', 'import/url?pageSize=5&page=1', { body: at('/result.json') });

    // Ten identifiers of each mapping are kept, among them one mapped to nothing.
    const ten = { keep: first(10) };
    await ask('POST', 'mapping/', { body: uniprot, ...ten });
    await ask('POST', 'mapping/projection?interactors=true', { body: uniprot, ...ten });
    await ask('POST', 'mapping/form', { body: form('uniprot.tsv', uniprot), ...ten });
    await ask('POST', 'mapping/form/projection', { body: form('uniprot.tsv', uniprot), ...ten });
    await ask('POST', 'mapping/url', { body: at('/uniprot.tsv'), ...ten });
    await ask('POST', 'mapping/url/projection', { body: at('/uniprot.tsv'), ...ten });

    // Java's error answer: a token it cannot read, a species it does not know, nothing sent.
    await ask('GET', 'token/not-a-token', { failing: true });
    await ask('GET', 'species/homoSapiens/1', { failing: true });
    await ask('POST', 'identifiers/', { body: '', failing: true });
  } finally {
    files.close();
  }
  write('operations', answers);
  console.log(`operations: ${answers.length} answers`);
}

async function main([origin = 'http://127.0.0.1:8080', ...names]: string[] = []): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const wanted = (name: string) => names.length === 0 || names.includes(name);
  for (const run of RUNS.filter((each) => wanted(each.name))) {
    const data = readFileSync(path.join(EXAMPLES, run.file), 'utf8');
    const result = await read(origin, 'POST', run.path, data);
    const { summary, pathways } = JSON.parse(result) as AnalysisResult;
    // Sent as the service gives it, already escaped, as the site sends it.
    const token = summary.token;
    // One with interactors found, where there is one, so their shape is seen too.
    const chosen =
      pathways.find((p) => (p.entities.interactorsFound ?? 0) > 0) ??
      pathways.find((p) => p.llp) ??
      pathways[0];
    if (!chosen) throw new Error(`${run.name}: the analysis found no pathways to read`);
    const pathway = chosen.stId;
    const answers = [
      { route: `POST /AnalysisService/${run.path}`, body: result },
      {
        route: 'GET /AnalysisService/token/T',
        body: await read(origin, 'GET', `token/${token}?pageSize=20&page=1`),
      },
      {
        route: `GET /AnalysisService/token/T/found/all/${pathway}`,
        body: await read(origin, 'GET', `token/${token}/found/all/${pathway}?resource=TOTAL`),
      },
      {
        route: 'POST /AnalysisService/token/T/filter/pathways',
        body: await read(origin, 'POST', `token/${token}/filter/pathways?resource=TOTAL`, pathway),
      },
      {
        route: `GET /AnalysisService/token/T/reactions/${pathway}`,
        body: await read(origin, 'GET', `token/${token}/reactions/${pathway}?resource=TOTAL`),
      },
      {
        route: 'GET /AnalysisService/token/T/notFound',
        body: await read(origin, 'GET', `token/${token}/notFound?pageSize=40&page=1`),
      },
    ];
    write(run.name, answers);
    console.log(`${run.name}: ${summary.type}, ${answers.length} answers`);
    await pause();
  }
  if (wanted('operations')) await recordOperations(origin);
}

await main(process.argv.slice(2));
