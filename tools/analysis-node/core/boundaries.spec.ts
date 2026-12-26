// @vitest-environment node
//
// What the analysis core's modules may use (spec 040 T027, FR-029, research
// R6): they run in a browser as in Node, so they use no Node global and import
// no built-in module. A core module imports only other core modules, types
// from projects/contract (`import type`), and java-compat's browser-safe
// modules: those that use no Node and import no package (java-compat's own
// boundaries spec holds them so). T032 adds the named browser-safe packages,
// the core's own tsconfig, lint's globals and the bundle run in a browser's
// globals; this spec is the start of that check. Specs are Node's, and not
// read.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanModule } from '../../browser-safe.ts';

const ROOT = path.join(__dirname, '../../..');
const CORE = 'tools/analysis-node/core';
const JAVA_COMPAT = 'tools/java-compat';
const CONTRACT = 'projects/contract';

/** Modules under a directory, by path from the repository's root, specs and declarations left out. */
function modules(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !/\.(spec|d)\.ts$/.test(file))
      .map((file) => [`${dir}/${file}`, readFileSync(path.join(ROOT, dir, file), 'utf8')])
  );
}

/** java-compat's modules that a browser can run: no Node, no package. */
const browserSafeJavaCompat = new Set(
  Object.entries(modules(JAVA_COMPAT))
    .filter(([file, source]) => {
      const { problems, specifiers } = scanModule(file, source, false);
      return problems.length === 0 && specifiers.every((s) => s.text.startsWith('.'));
    })
    .map(([file]) => file)
);

/** Every rule a core module breaks, as "module: why". */
function violations(core: Record<string, string>): string[] {
  const found: string[] = [];
  for (const [file, source] of Object.entries(core)) {
    const say = (why: string) => found.push(`${path.posix.basename(file)}: ${why}`);
    const { problems, specifiers } = scanModule(file, source, false);
    problems.forEach(say);
    for (const { text, typeOnly } of specifiers) {
      if (!text.startsWith('.')) {
        say(`imports ${text}: the core imports no package or built-in`);
        continue;
      }
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), text));
      if (resolved.startsWith(`${CORE}/`)) continue;
      if (resolved.startsWith(`${CONTRACT}/`)) {
        if (!typeOnly) say(`imports ${text}: the contract is imported with import type`);
      } else if (!browserSafeJavaCompat.has(resolved))
        say(
          `imports ${text}: the core imports core modules, the contract's types and java-compat's browser-safe modules`
        );
    }
  }
  return found;
}

const at = (name: string) => `${CORE}/${name}.ts`;

describe('the analysis core', () => {
  it('holds its rules as it is', () => {
    const real = modules(CORE);
    expect(Object.keys(real)).toEqual(expect.arrayContaining([at('data'), at('source')]));
    expect(violations(real)).toEqual([]);
    // What the core may take from java-compat: its parser's helpers (T025), not its decoding.
    expect(browserSafeJavaCompat.has(`${JAVA_COMPAT}/java-strings.ts`)).toBe(true);
    expect(browserSafeJavaCompat.has(`${JAVA_COMPAT}/java-decoding.ts`)).toBe(false);
  });

  // Seen failing (T027): each line below, added to data.ts, caught.
  it('refuses Node, packages, and any import outside its list', () => {
    expect(
      violations({
        [at('data')]: [
          "import { readFileSync } from 'node:fs';",
          "import { readFile } from 'fs';",
          "import x from 'some-package';",
          'const a = Buffer.from([1]);',
          'const b = process.env.X;',
          'const c = await import(where);',
          "import { readDataFile } from '../data-file.ts';",
          "import { javaUtf8 } from '../../java-compat/java-decoding.ts';",
          "import { javaTrim } from '../../java-compat/java-strings.ts';",
          "import { ANALYSIS } from '../../../projects/contract/analysis.ts';",
          "import type { AnalysisResult } from '../../../projects/contract/analysis.ts';",
          "import type { DataSource } from './source.ts';",
        ].join('\n'),
      })
    ).toEqual([
      'data.ts: uses Buffer, which a browser has not got',
      'data.ts: uses process, which a browser has not got',
      'data.ts: imports a path not written out',
      'data.ts: imports node:fs: the core imports no package or built-in',
      'data.ts: imports fs: the core imports no package or built-in',
      'data.ts: imports some-package: the core imports no package or built-in',
      "data.ts: imports ../data-file.ts: the core imports core modules, the contract's types and java-compat's browser-safe modules",
      "data.ts: imports ../../java-compat/java-decoding.ts: the core imports core modules, the contract's types and java-compat's browser-safe modules",
      'data.ts: imports ../../../projects/contract/analysis.ts: the contract is imported with import type',
    ]);
  });
});
