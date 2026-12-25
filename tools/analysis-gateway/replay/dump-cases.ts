#!/usr/bin/env node
/**
 * The exporter's input for the corpus (spec 040 T007): each case the replay
 * writes rows.tsv rows for, as the analysis it submits, for
 * deploy/analysis-export's `dump --cases`, whose rows the replay's `--dump`
 * checks its own against.
 *
 * - A case's rows come from its stored result (`result.json`), so a case with
 *   none, or an imported one, has no analysis here.
 * - `identifiers`: the text the service analyses -- the body as sent, the file
 *   a form wraps, the corpus input a URL names on the fixture server, or the
 *   identifier of `/identifier/{id}` -- written beside cases.tsv as
 *   `<case>.txt`, with whether it is projected and interactors are on, read
 *   from the path as Spring reads them.
 * - `species`: the species compared with human, by database id.
 *
 * Usage:
 *   node tools/analysis-gateway/replay/dump-cases.ts [--corpus DIR] --out DIR
 * Exit: 3 usage; 2 an error (a case whose analysis cannot be read); 0 written.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { isEntry } from '../../../scripts/is-entry.mjs';
import { repeated } from './cli.ts';
import { fileInside } from './inside.ts';
import {
  bodyFileOf,
  type Case,
  interactorsOn,
  isStoredResult,
  readCorpus,
  shapeOf,
} from './replay.ts';

/** One analysis, as cases.tsv's row holds it, its input's text beside it. */
export interface DumpCase {
  case: string;
  analysis: 'identifiers' | 'species';
  projection: boolean;
  interactors: boolean;
  /** The species compared with human, by database id, or the analysed text. */
  input: string;
}

/** A case's bodyFile, as the replay reads it (bodyFileOf). */
function bodyText(corpus: string, name: string): string {
  const file = bodyFileOf(corpus, name);
  if (!file) throw new Error(`${name} is not a file of the corpus inputs`);
  return readFileSync(file, 'latin1');
}

/** A corpus input the fixture server serves (`{fixture}/inputs/<name>`): of inputs/ alone, as it serves them. */
function servedText(corpus: string, name: string): string {
  const file = fileInside(path.join(corpus, 'inputs'), name);
  if (!file) throw new Error(`${name} is not a file the fixture server serves`);
  return readFileSync(file, 'latin1');
}

/** The analysis a case submits, or undefined when it writes no rows (no stored result, or imported). */
export function dumpCaseOf(kase: Case, corpus: string): DumpCase | undefined {
  const stored = kase.followUps.some(
    (f) => isStoredResult(f.path) && !shapeOf(f.path).importableOnly
  );
  if (!stored || kase.golden === 'imported') return undefined;
  const { path: at, body, bodyFile } = kase.submit;
  const url = new URL(at, 'http://dump.invalid');
  const species = /^\/AnalysisService\/species\/homoSapiens\/(\d+)$/.exec(url.pathname)?.[1];
  if (species)
    return {
      case: kase.id,
      analysis: 'species',
      projection: true,
      interactors: false,
      input: species,
    };
  const operation =
    /^\/AnalysisService\/(?:identifiers\/(?:(form|url)(?:\/|$))?(projection\/?)?|identifier\/([^/]+)(\/projection)?\/?)$/.exec(
      url.pathname
    );
  if (!operation) throw new Error(`case ${kase.id}: ${url.pathname} is not an analysis`);
  const [, how, toHuman, identifier, identifierToHuman] = operation;
  const projection = toHuman !== undefined || identifierToHuman !== undefined;
  const interactors = interactorsOn(at);
  let input: string;
  if (identifier !== undefined) input = decodeURIComponent(identifier);
  else {
    const sent = bodyFile === undefined ? body : bodyText(corpus, bodyFile);
    if (sent === undefined) throw new Error(`case ${kase.id}: no body`);
    if (how === 'url') {
      const name = /^\{fixture\}\/inputs\/(.+)$/.exec(sent.trim())?.[1];
      if (name === undefined) throw new Error(`case ${kase.id}: the URL is not a fixture input`);
      input = servedText(corpus, name);
    } else if (how === 'form')
      // The one file a form wraps, whole (corpus.spec.ts holds that).
      input = sent.slice(sent.indexOf('\r\n\r\n') + 4, sent.lastIndexOf('\r\n--'));
    else input = sent;
  }
  return { case: kase.id, analysis: 'identifiers', projection, interactors, input };
}

/** cases.tsv's text, and each identifiers analysis's input by its file name. */
export function dumpCases(cases: readonly DumpCase[]): {
  tsv: string;
  inputs: Map<string, string>;
} {
  const inputs = new Map<string, string>();
  const lines = ['case\tanalysis\tprojection\tinteractors\tinput'];
  for (const c of cases) {
    const input = c.analysis === 'species' ? c.input : `${c.case}.txt`;
    if (c.analysis === 'identifiers') inputs.set(input, c.input);
    lines.push([c.case, c.analysis, c.projection, c.interactors, input].join('\t'));
  }
  return { tsv: `${lines.join('\n')}\n`, inputs };
}

// Started directly rather than imported by a test (by its real path).
if (isEntry(import.meta.url)) {
  const usage: () => never = () => {
    console.error('usage: dump-cases.ts [--corpus DIR] --out DIR');
    process.exit(3);
  };
  let parsed;
  try {
    parsed = parseArgs({
      tokens: true,
      options: { corpus: { type: 'string' }, out: { type: 'string' } },
    });
  } catch {
    usage();
  }
  if (repeated(parsed.tokens) || !parsed.values.out) usage();
  const corpus = parsed.values.corpus ?? path.join(import.meta.dirname, 'corpus');
  const out = parsed.values.out;
  try {
    const cases = readCorpus(corpus).flatMap((kase) => dumpCaseOf(kase, corpus) ?? []);
    const { tsv, inputs } = dumpCases(cases);
    mkdirSync(out, { recursive: true });
    for (const [name, text] of inputs) writeFileSync(path.join(out, name), text, 'latin1');
    writeFileSync(path.join(out, 'cases.tsv'), tsv);
    console.log(`${path.join(out, 'cases.tsv')}: ${cases.length} analyses`);
  } catch (error) {
    console.error(`dump-cases.ts: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}
