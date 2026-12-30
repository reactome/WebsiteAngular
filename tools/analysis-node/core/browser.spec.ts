// @vitest-environment node
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { fixtureSource } from '../spec-support.ts';
import { analyse } from './analysis.ts';
import { readData } from './data.ts';
import { mapIdentifiers } from './mapping.ts';
import { parseSubmission } from './parse.ts';

/**
 * The analysis core in a browser (spec 040 T032, FR-029, research R6): every
 * core module bundles for the browser platform, packages included, and the
 * bundle runs one analysis of the exporter's fixture in a `node:vm` context
 * holding a browser's globals and nothing of Node's, with code generation from
 * strings off (as a page's Content-Security-Policy without 'unsafe-eval'
 * leaves it). Its answer is the one the core gives in Node.
 */
const CORE = import.meta.dirname;
/**
 * stdlib's @license comments, the Boost notices among them, kept at the end of
 * each output (research R5: 8 of its packages are Apache-2.0 AND BSL-1.0).
 * These bundles are the spec's alone; a bundle of the core shipped to browsers
 * keeps them too.
 */
const LEGAL = 'eof';
const MODULES = readdirSync(CORE)
  .filter((file) => file.endsWith('.ts') && !/\.(spec|d)\.ts$/.test(file))
  .map((file) => path.join(CORE, file));

/** What the bundle and Node both answer: parse, analyse, every array as a plain list (NaN as null). */
const RUN = `
import { readData } from './data.ts';
import { parseSubmission } from './parse.ts';
import { analyse } from './analysis.ts';
import { mapIdentifiers } from './mapping.ts';
globalThis.analysis = (bytes, sha256, text) => {
  const data = readData({ bytes: Uint8Array.from(bytes), sha256 }, 99);
  const identifiers = parseSubmission(text).identifiers.map((i) => i.id);
  const result = analyse(data, { identifiers, species: 0 });
  const plain = Object.fromEntries(Object.entries(result).map(([k, v]) => [k, Array.from(v)]));
  return JSON.stringify({ plain, mapped: mapIdentifiers(data, identifiers, { interactors: true, importableOnly: false }) });
};
`;

const TEXT = '#id\tsample\nP00001\t1.5\n15377\t2.0\nQ00005\t0.5\nNOPE\t3\ngene1\t1';

describe('the analysis core in a browser', () => {
  it('bundles, every module of it, for the browser platform', async () => {
    const bundled = await build({
      entryPoints: MODULES,
      bundle: true,
      platform: 'browser',
      format: 'esm',
      write: false,
      outdir: 'out',
      metafile: true,
      logLevel: 'silent',
      legalComments: LEGAL,
    });
    expect(bundled.errors).toEqual([]);
    expect(bundled.outputFiles).toHaveLength(MODULES.length);
    expect(MODULES.map((m) => path.basename(m))).toEqual(
      expect.arrayContaining(['analysis.ts', 'data.ts', 'mapping.ts', 'parse.ts', 'statistics.ts'])
    );
    // stdlib's betainc is in it, and nothing of Node's.
    const inputs = Object.keys(bundled.metafile.inputs);
    expect(inputs.some((input) => input.includes('@stdlib/math-base-special-betainc/'))).toBe(true);
    expect(inputs.filter((input) => input.startsWith('node:'))).toEqual([]);
    // stdlib's licences go with it: Apache-2.0, and the Boost notice of the
    // maths taken from Boost, which only machine-executable object code may
    // leave out (seen failing with legalComments 'none').
    const statistics = bundled.outputFiles.find((file) => file.path.endsWith('statistics.js'));
    expect(statistics?.text).toContain('Boost Software License, Version 1.0');
    expect(statistics?.text).toContain('Licensed under the Apache License, Version 2.0');
  });

  // Seen failing: a core module's `Buffer.from` on the analysis's path, and
  // `new Function` in statistics.ts, each refused in the context.
  it(
    'runs one analysis in a browser’s globals, as the core does in Node',
    { timeout: 120_000 },
    async () => {
      const bundled = await build({
        stdin: { contents: RUN, resolveDir: CORE, loader: 'ts', sourcefile: 'run.ts' },
        bundle: true,
        platform: 'browser',
        format: 'iife',
        write: false,
        logLevel: 'silent',
        legalComments: LEGAL,
      });
      const code = bundled.outputFiles[0]?.text ?? '';
      const source = fixtureSource();
      // A browser's globals beyond the language's own: TextEncoder and TextDecoder,
      // no more; and the input, as plain values.
      const input = { bytes: Array.from(source.bytes), sha256: source.sha256, text: TEXT };
      const context = createContext(
        { TextEncoder, TextDecoder, input },
        { codeGeneration: { strings: false, wasm: false } }
      );
      for (const name of ['process', 'Buffer', 'require', 'global', 'setImmediate', 'module'])
        expect(runInContext(`typeof ${name}`, context), name).toBe('undefined');
      runInContext(code, context);
      const answer: unknown = runInContext(
        'analysis(input.bytes, input.sha256, input.text)',
        context
      );

      const data = readData(source, 99);
      const identifiers = parseSubmission(TEXT).identifiers.map((i) => i.id);
      const result = analyse(data, { identifiers, species: 0 });
      const plain = Object.fromEntries(
        (Object.keys(result) as (keyof typeof result)[]).map((k) => [k, Array.from(result[k])])
      );
      expect(JSON.parse(String(answer))).toEqual(
        JSON.parse(
          JSON.stringify({
            plain,
            mapped: mapIdentifiers(data, identifiers, {
              interactors: true,
              importableOnly: false,
            }),
          })
        )
      );
      // What it found: P00001's three pathways, and R-MMU-10 through the ChEBI,
      // which has no species and so is itself in every projection (getProjection).
      expect(result.pathways.length).toBe(4);
      expect([...result.notFound]).toEqual([3]);
    }
  );
});
