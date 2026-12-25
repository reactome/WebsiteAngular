// @vitest-environment node
//
// The exporter's input for the corpus (spec 040 T007): every case the replay
// writes rows for is an analysis here, as its submission makes it, and no
// other. Seen failing with the form's part not unwrapped (the boundary lines
// analysed as identifiers) and with a projected path read as not projected.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { dumpCaseOf, dumpCases } from './dump-cases.ts';
import { readCorpus } from './replay.ts';

const CORPUS = path.join(import.meta.dirname, 'corpus');
const INPUTS = path.join(CORPUS, 'inputs');
const cases = readCorpus(CORPUS);
const of = (id: string) => {
  const kase = cases.find((c) => c.id === id);
  if (!kase) throw new Error(`no case ${id}`);
  return dumpCaseOf(kase, CORPUS);
};
const scratch = mkdtempSync(path.join(tmpdir(), 'dump-cases-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('dump-cases', () => {
  it('makes an analysis of every case with a stored result but the imported ones', () => {
    const analysed = cases.flatMap((kase) => (dumpCaseOf(kase, CORPUS) ? [kase.id] : []));
    const stored = cases.filter(
      (c) =>
        c.golden !== 'imported' &&
        c.followUps.some((f) => /\/result\.json/.test(f.path) && !/importableOnly/.test(f.path))
    );
    expect(analysed.sort()).toEqual(stored.map((c) => c.id).sort());
    expect(analysed).toHaveLength(40);
    expect(of('import')).toBeUndefined();
    expect(of('database-version')).toBeUndefined();
  });

  it('reads each kind of submission as the service analyses it', () => {
    const synthetic = (name: string) =>
      readFileSync(path.join(INPUTS, 'synthetic', name), 'latin1');
    expect(of('species-mouse')).toEqual({
      case: 'species-mouse',
      analysis: 'species',
      projection: true,
      interactors: false,
      input: '48892',
    });
    expect(of('form-projection')).toEqual({
      case: 'form-projection',
      analysis: 'identifiers',
      projection: true,
      interactors: true,
      input: synthetic('human-s3-n12.txt'),
    });
    expect(of('url')).toMatchObject({ projection: false, input: synthetic('human-s1-n120.txt') });
    expect(of('identifier-projection-interactors')).toMatchObject({
      projection: true,
      interactors: true,
      input: 'P04637',
    });
    expect(of('demo-no-projection-interactors')).toMatchObject({
      projection: false,
      interactors: true,
    });
    // interactors read as Spring reads a boolean, and a case whose only stored
    // result is the importable list makes no analysis.
    const kase = cases.find((c) => c.id === 'identifier-projection-interactors');
    if (!kase) throw new Error('no case identifier-projection-interactors');
    const asked = (query: string) =>
      dumpCaseOf(
        { ...kase, submit: { ...kase.submit, path: kase.submit.path.replace(/\?.*$/, query) } },
        CORPUS
      )?.interactors;
    expect(['?interactors=ON', '?interactors=1', '?interactors=yes'].map(asked)).toEqual([
      true,
      true,
      true,
    ]);
    expect(['?interactors=Off', '?interactors=maybe', ''].map(asked)).toEqual([
      false,
      false,
      false,
    ]);
    const importable = kase.followUps
      .filter((f) => /\/result\.json/.test(f.path))
      .map((f) => ({ ...f, path: `${f.path.replace(/\?.*$/, '')}?importableOnly=true` }));
    expect(importable.length).toBeGreaterThan(0);
    expect(dumpCaseOf({ ...kase, followUps: importable }, CORPUS)).toBeUndefined();
    // A URL case's input is what the fixture server serves, a file of inputs/ alone:
    // never a site example, which it does not serve. Seen failing (the periodic
    // review of 25 Dec 2026): the example read in its place.
    const url = cases.find((c) => c.id === 'url');
    if (!url) throw new Error('no case url');
    expect(() =>
      dumpCaseOf(
        { ...url, submit: { ...url.submit, body: '{fixture}/inputs/examples/demo.tsv' } },
        CORPUS
      )
    ).toThrow(/ENOENT.*inputs\/examples/);
    expect(of('example-demo')?.input).toBe(
      readFileSync(
        path.join(
          CORPUS,
          '../../../../projects/pathway-browser/src/assets/data/analysis-examples/demo.tsv'
        ),
        'latin1'
      )
    );
  });

  it('writes cases.tsv as dump reads it, each identifiers input beside it', () => {
    const { tsv, inputs } = dumpCases([
      { case: 'a', analysis: 'identifiers', projection: true, interactors: false, input: 'P1\n' },
      { case: 'b', analysis: 'species', projection: true, interactors: false, input: '48892' },
    ]);
    expect(tsv).toBe(
      'case\tanalysis\tprojection\tinteractors\tinput\na\tidentifiers\ttrue\tfalse\ta.txt\nb\tspecies\ttrue\tfalse\t48892\n'
    );
    expect([...inputs]).toEqual([['a.txt', 'P1\n']]);
    const out = path.join(scratch, 'out');
    const cli = spawnSync(
      process.execPath,
      [path.join(import.meta.dirname, 'dump-cases.ts'), '--out', out],
      { encoding: 'utf8' }
    );
    expect(cli.status).toBe(0);
    expect(readFileSync(path.join(out, 'form.txt'), 'latin1')).toBe(
      readFileSync(path.join(INPUTS, 'synthetic', 'human-s3-n12.txt'), 'latin1')
    );
    const usage = spawnSync(process.execPath, [path.join(import.meta.dirname, 'dump-cases.ts')]);
    expect(usage.status).toBe(3);
  });
});
