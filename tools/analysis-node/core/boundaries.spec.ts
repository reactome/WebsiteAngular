// @vitest-environment node
//
// What the analysis core's modules may use (spec 040 T027 and T032, FR-029,
// research R6): they run in a browser as in Node, so they use no Node global
// and import no built-in module. A core module imports only other core
// modules, types from projects/contract (`import type`), java-compat's
// browser-safe modules (those that use no Node and import no package,
// themselves or through any module they import: judged here, not taken from
// java-compat's list), and the named browser-safe packages. The other checks
// of T032: the core's own tsconfig (no Node types), lint's globals (held here
// to the walk's list), and browser.spec.ts's run of the bundle in a browser's
// globals. Specs are Node's, and not read.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { NODE_GLOBALS, scanModule } from '../../browser-safe.ts';

const ROOT = path.join(__dirname, '../../..');
const CORE = 'tools/analysis-node/core';
const JAVA_COMPAT = 'tools/java-compat';
const CONTRACT = 'projects/contract';
/**
 * The packages a core module may import, each judged browser-safe: bundled for
 * the browser and run in a browser's globals (browser.spec.ts), and audited
 * when added (research R5).
 */
const BROWSER_SAFE_PACKAGES = ['@stdlib/math-base-special-betainc'];

/** Modules under a directory, by path from the repository's root, specs and declarations left out. */
function modules(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !/\.(spec|d)\.ts$/.test(file))
      .map((file) => [`${dir}/${file}`, readFileSync(path.join(ROOT, dir, file), 'utf8')])
  );
}

/**
 * java-compat's modules that a browser can run: no Node and no package, in the
 * module itself or in any module it imports, however deep. A module java-compat
 * declares Node's may use Node, and so may one that imports it: what the core
 * may take is judged here, through every import, not by java-compat's list.
 */
function browserSafe(javaCompat: Record<string, string>): Set<string> {
  const imports = new Map<string, string[] | undefined>();
  for (const [file, source] of Object.entries(javaCompat)) {
    const { problems, specifiers } = scanModule(file, source, false);
    const clean = problems.length === 0 && specifiers.every((s) => s.text.startsWith('.'));
    imports.set(
      file,
      clean
        ? specifiers
            .filter((s) => !s.typeOnly)
            .map((s) => path.posix.normalize(path.posix.join(path.posix.dirname(file), s.text)))
        : undefined
    );
  }
  // Browser-safe until one of its imports is not, repeated until nothing changes.
  const safe = new Set([...imports].filter(([, to]) => to !== undefined).map(([file]) => file));
  for (let changed = true; changed;) {
    changed = false;
    for (const file of safe)
      if (imports.get(file)?.some((to) => !safe.has(to))) {
        safe.delete(file);
        changed = true;
      }
  }
  return safe;
}

const browserSafeJavaCompat = browserSafe(modules(JAVA_COMPAT));

/** Every rule a core module breaks, as "module: why". */
function violations(
  core: Record<string, string>,
  javaCompatSafe: ReadonlySet<string> = browserSafeJavaCompat
): string[] {
  const found: string[] = [];
  for (const [file, source] of Object.entries(core)) {
    const say = (why: string) => found.push(`${path.posix.basename(file)}: ${why}`);
    const { problems, specifiers } = scanModule(file, source, false);
    problems.forEach(say);
    for (const { text, typeOnly } of specifiers) {
      if (!text.startsWith('.')) {
        if (!BROWSER_SAFE_PACKAGES.includes(text))
          say(
            `imports ${text}: the core imports no built-in, and no package but the browser-safe ones`
          );
        continue;
      }
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), text));
      if (resolved.startsWith(`${CORE}/`)) continue;
      if (resolved.startsWith(`${CONTRACT}/`)) {
        if (!typeOnly) say(`imports ${text}: the contract is imported with import type`);
      } else if (!javaCompatSafe.has(resolved))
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
    expect(Object.keys(real)).toEqual(
      expect.arrayContaining([at('data'), at('source'), at('statistics'), at('analysis')])
    );
    expect(violations(real)).toEqual([]);
    // The one package it takes, as statistics.ts takes it.
    expect(scanModule('statistics', real[at('statistics')] ?? '', false).specifiers).toContainEqual(
      {
        text: '@stdlib/math-base-special-betainc',
        typeOnly: false,
      }
    );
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
      'data.ts: imports node:fs: the core imports no built-in, and no package but the browser-safe ones',
      'data.ts: imports fs: the core imports no built-in, and no package but the browser-safe ones',
      'data.ts: imports some-package: the core imports no built-in, and no package but the browser-safe ones',
      "data.ts: imports ../data-file.ts: the core imports core modules, the contract's types and java-compat's browser-safe modules",
      "data.ts: imports ../../java-compat/java-decoding.ts: the core imports core modules, the contract's types and java-compat's browser-safe modules",
      'data.ts: imports ../../../projects/contract/analysis.ts: the contract is imported with import type',
    ]);
  });

  // Seen failing (the review of 26 Dec 2026): globalThis kept, passed on or taken
  // apart, import.meta kept or indexed, and `import … = require` passed the walk as
  // it was; and with the core walked as a Node module, the globals' lines pass.
  it('refuses a global reached by name, text run as code and import.meta’s paths, in any form', () => {
    expect(
      violations({
        [at('data')]: [
          'const a = globalThis.process;',
          "const b = (globalThis as Record<string, unknown>)['Buffer'];",
          'const c = (globalThis as Record<string, unknown>)[name];',
          'const g = globalThis;',
          "const d = Reflect.get(globalThis, 'process');",
          'const { process: p } = globalThis;',
          "const e = eval('1');",
          "const f = new Function('return 1');",
          'const h = import.meta.dirname;',
          "const i = import.meta['filename'];",
          'const m = import.meta;',
          "import fs = require('node:fs');",
          'const j = globalThis.globalThis.process;',
          "const k = globalThis.globalThis['pro' + 'cess'];",
          "const l = Reflect.get(globalThis.globalThis, 'process');",
          'const n = (globalThis satisfies object).globalThis;',
          'const o = globalThis!.global;',
          'const q = import.meta[key];',
          "import contract = require('../../../projects/contract/analysis.ts');",
          "import type types = require('../../../projects/contract/analysis.ts');",
        ].join('\n'),
      })
    ).toEqual([
      'data.ts: uses globalThis.process',
      'data.ts: uses globalThis.Buffer',
      'data.ts: reads a global not written out',
      'data.ts: uses globalThis other than by a name written out',
      'data.ts: uses globalThis other than by a name written out',
      'data.ts: uses process, which a browser has not got',
      'data.ts: uses globalThis other than by a name written out',
      'data.ts: uses eval, which runs text as code',
      'data.ts: uses Function, which runs text as code',
      'data.ts: uses import.meta.dirname, which a browser has not got',
      'data.ts: uses import.meta.filename, which a browser has not got',
      'data.ts: uses import.meta other than by a name written out',
      'data.ts: uses globalThis.globalThis',
      'data.ts: uses globalThis.globalThis',
      'data.ts: uses globalThis.globalThis',
      'data.ts: uses globalThis.globalThis',
      'data.ts: uses globalThis.global',
      'data.ts: reads import.meta not written out',
      'data.ts: imports node:fs: the core imports no built-in, and no package but the browser-safe ones',
      'data.ts: imports ../../../projects/contract/analysis.ts: the contract is imported with import type',
    ]);
  });

  // Seen failing (T032): a package not named, a path into the named one, and
  // each way of loading a module at run time, each caught.
  it('takes only the named browser-safe packages, by name, and no module loaded at run time', () => {
    expect(
      violations({
        [at('statistics')]: [
          "import betainc from '@stdlib/math-base-special-betainc';",
          "import type { Options } from '@stdlib/math-base-special-betainc';",
          "import gamma from '@stdlib/math-base-special-gamma';",
          "import main from '@stdlib/math-base-special-betainc/lib/main.js';",
          "const a = require('@stdlib/math-base-special-betainc');",
          "import { createRequire } from 'node:module';",
          "import b = require('@stdlib/math-base-special-gamma');",
          'const c = require(name);',
          "const d = await import('@stdlib/math-base-special-gamma');",
        ].join('\n'),
      })
    ).toEqual([
      'statistics.ts: uses require, which a browser has not got',
      'statistics.ts: imports a path not written out',
      'statistics.ts: uses require, which a browser has not got',
      'statistics.ts: imports @stdlib/math-base-special-gamma: the core imports no built-in, and no package but the browser-safe ones',
      'statistics.ts: imports @stdlib/math-base-special-betainc/lib/main.js: the core imports no built-in, and no package but the browser-safe ones',
      'statistics.ts: imports node:module: the core imports no built-in, and no package but the browser-safe ones',
      'statistics.ts: imports @stdlib/math-base-special-gamma: the core imports no built-in, and no package but the browser-safe ones',
      'statistics.ts: imports @stdlib/math-base-special-gamma: the core imports no built-in, and no package but the browser-safe ones',
    ]);
  });

  // Seen failing (T032): the lint block's files moved off core/, and a name
  // dropped from its list.
  it('is linted for Node’s globals, the walk’s list, in its modules and not its specs', async () => {
    const eslint = new ESLint({ cwd: ROOT });
    const restricted = async (file: string): Promise<unknown[] | undefined> => {
      const config: unknown = await eslint.calculateConfigForFile(path.join(ROOT, CORE, file));
      if (typeof config !== 'object' || config === null || !('rules' in config)) return undefined;
      const { rules } = config;
      if (typeof rules !== 'object' || rules === null) return undefined;
      const rule: unknown = Object.entries(rules).find(
        ([name]) => name === 'no-restricted-globals'
      )?.[1];
      return Array.isArray(rule) ? (rule as unknown[]) : undefined;
    };
    const [severity, ...entries] = (await restricted('analysis.ts')) ?? [];
    expect(severity).toBe(2);
    const names = entries.map((entry) =>
      typeof entry === 'object' && entry !== null && 'name' in entry ? entry.name : entry
    );
    expect(names.sort()).toEqual([...NODE_GLOBALS].sort());
    expect(await restricted('analysis.spec.ts')).toBeUndefined();
  });

  // Seen failing (the review of #1540): each line below refused when the walk's
  // guards for names that are not reads were removed.
  it('lets a name that reads no global pass: a property of another object, a type', () => {
    expect(
      violations({
        [at('data')]: [
          'const a = other.globalThis;',
          'const b = { globalThis: 1 };',
          'const c = other.process;',
          'type T = typeof globalThis;',
          'type U = typeof globalThis.process;',
          'const d: typeof globalThis = other;',
        ].join('\n'),
      })
    ).toEqual([]);
  });

  // Seen failing (the review of 26 Dec 2026): a java-compat module with no Node
  // of its own, importing java-decoding, was taken as browser-safe.
  it('takes from java-compat only what reaches no Node through its imports', () => {
    // Listed with each module before the one it imports, so one pass is not enough.
    const javaCompat = {
      [`${JAVA_COMPAT}/java-deeper.ts`]: "import { f } from './java-format.ts';",
      [`${JAVA_COMPAT}/java-format.ts`]: "import { javaUtf8 } from './java-decoding.ts';",
      [`${JAVA_COMPAT}/java-decoding.ts`]: "import { isUtf8 } from 'node:buffer';",
      [`${JAVA_COMPAT}/java-types.ts`]: "import type { X } from './java-decoding.ts';",
      [`${JAVA_COMPAT}/java-strings.ts`]: "import { JavaHashMap } from './java-hashmap.ts';",
      [`${JAVA_COMPAT}/java-hashmap.ts`]: 'export class JavaHashMap {}',
    };
    const safe = browserSafe(javaCompat);
    expect([...safe].sort()).toEqual([
      `${JAVA_COMPAT}/java-hashmap.ts`,
      `${JAVA_COMPAT}/java-strings.ts`,
      `${JAVA_COMPAT}/java-types.ts`,
    ]);
    expect(
      violations(
        {
          [at('data')]: [
            "import { f } from '../../java-compat/java-format.ts';",
            "import { g } from '../../java-compat/java-deeper.ts';",
            "import { javaTrim } from '../../java-compat/java-strings.ts';",
          ].join('\n'),
        },
        safe
      )
    ).toEqual([
      "data.ts: imports ../../java-compat/java-format.ts: the core imports core modules, the contract's types and java-compat's browser-safe modules",
      "data.ts: imports ../../java-compat/java-deeper.ts: the core imports core modules, the contract's types and java-compat's browser-safe modules",
    ]);
  });
});
