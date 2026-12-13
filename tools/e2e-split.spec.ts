// @vitest-environment node
//
// CI runs the code suite as two sharded runs (tests.yml, "Run e2e"): the suite
// with E2E_ACCESSIBILITY_APART=1, which leaves the slow sweeps out, then those
// sweeps alone, named by path. Between them they must be the whole suite, each
// test once: a file the config leaves out but the second run does not name
// would never run in CI, and no check would say so.
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

const ROOT = path.resolve('.');

/** `file › title` for every test Playwright would run, with these arguments and environment. */
function listed(args: string[], env: Record<string, string> = {}): string[] {
  const out = execFileSync(
    'npx',
    ['playwright', 'test', '--project=code', '--list', '--reporter=json', ...args],
    {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, CI: '', ...env },
    }
  );
  const report: unknown = JSON.parse(out);
  const names: string[] = [];
  const walk = (suite: unknown, file: string): void => {
    if (typeof suite !== 'object' || suite === null) return;
    const here = 'file' in suite && typeof suite.file === 'string' ? suite.file : file;
    if ('specs' in suite && Array.isArray(suite.specs))
      for (const spec of suite.specs as unknown[])
        if (typeof spec === 'object' && spec !== null && 'title' in spec)
          names.push(`${here} › ${String(spec.title)}`);
    if ('suites' in suite && Array.isArray(suite.suites))
      for (const child of suite.suites as unknown[]) walk(child, here);
  };
  walk(report, '');
  return names;
}

/** The paths the workflow's second run names, from its `npm run e2e -- <paths> --shard=…` line. */
function sweepPaths(): string[] {
  const workflow: unknown = parse(readFileSync('.github/workflows/tests.yml', 'utf8'));
  const text = JSON.stringify(workflow);
  const paths = /npm run e2e -- ((?:e2e\/\S+ )+)--shard=/.exec(text)?.[1];
  if (!paths) throw new Error('tests.yml has no `npm run e2e -- <paths> --shard=` run');
  return paths.trim().split(/\s+/);
}

describe("CI's two e2e runs", () => {
  it('are the whole suite between them, each test once', () => {
    const all = listed([]);
    const main = listed([], { E2E_ACCESSIBILITY_APART: '1' });
    const sweeps = listed(sweepPaths());
    expect(sweeps.length, 'the second run names no tests').toBeGreaterThan(0);
    expect(
      main.filter((name) => sweeps.includes(name)),
      'run twice'
    ).toEqual([]);
    expect([...main, ...sweeps].sort()).toEqual([...all].sort());
  }, 120_000);
});
