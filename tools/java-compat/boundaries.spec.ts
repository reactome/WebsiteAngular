// @vitest-environment node
//
// What java-compat's modules may use (spec 040 T025, FR-029). It sits beneath
// the services that share it, so it imports only its own modules. All but the
// ones named in NODE are browser-safe: no `node:` or other built-in module,
// no package, and no Node global (Buffer, process), so the analysis core can
// run them in a browser as well as in Node; and a browser-safe module imports
// only other browser-safe ones. It has no subdirectories, so every module is
// one this spec reads.
import { builtinModules } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanModule } from '../browser-safe.ts';

/**
 * The modules that may use Node: their own `node:` imports and globals. The
 * readers of Java's charsets, case table and Tika's magics read their
 * snapshots with node:fs; the decoders, the upload reader and the analysis
 * token's spellings use Buffer; and Spring's text body, Boolean binding and
 * Tomcat's parameters read through those (spec 040 T032a, T033c). The
 * fetch of an address a caller gave and java.net.URL's reading of one,
 * moved here from content-node for the analysis service to share (spec 040
 * T040), resolve names and connect, and decode with Buffer; and the
 * services' rate by client reads an IPv6 address with node:net.
 */
const NODE = new Set([
  'analysis-token',
  'client-rate',
  'java-decoding',
  'java-charsets',
  'java-multibyte',
  'java-case',
  'java-url',
  'spring-text',
  'spring-binding',
  'servlet-parameters',
  'multipart',
  'tika-sniff',
  'user-address-fetch',
]);

const BUILT_IN = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));

/** Every rule a module breaks, as "module: why". */
function violations(modules: Record<string, string>): string[] {
  const found: string[] = [];
  for (const [name, source] of Object.entries(modules)) {
    const node = NODE.has(name);
    const say = (why: string) => found.push(`${name}: ${why}`);
    if (name.includes('/')) say('java-compat has no subdirectories');
    const scanned = scanModule(name, source, node);
    scanned.problems.forEach(say);
    const specifiers = scanned.specifiers.map((s) => s.text);
    for (const specifier of specifiers) {
      if (specifier.startsWith('.')) {
        const resolved = path.posix.normalize(
          path.posix.join('tools/java-compat', path.posix.dirname(name), specifier)
        );
        if (!resolved.startsWith('tools/java-compat/')) {
          say(`imports ${specifier}: java-compat imports only its own modules`);
          continue;
        }
        const other = path.posix
          .relative('tools/java-compat', resolved)
          .replace(/\.[cm]?[jt]s$/, '');
        if (other.includes('/')) {
          say(`imports ${specifier}: java-compat has no subdirectories`);
          continue;
        }
        if (!node && NODE.has(other))
          say(`imports ${other}: a browser-safe module imports only browser-safe ones`);
      } else if (!node)
        say(`imports ${specifier}: a browser-safe module imports no package or built-in`);
      else if (!BUILT_IN.has(specifier))
        say(`imports ${specifier}: java-compat imports no package`);
    }
  }
  return found;
}

const DIR = new URL('./', import.meta.url);
const real = Object.fromEntries(
  // Subdirectories' modules too, which the rules refuse.
  readdirSync(DIR, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !/\.(spec|d)\.ts$/.test(file))
    .map((file) => [file.replace(/\.ts$/, ''), readFileSync(new URL(file, DIR), 'utf8')])
);

describe('java-compat', () => {
  it('holds its rules as it is, with the parser’s helpers in a browser-safe module', () => {
    expect(Object.keys(real)).toContain('java-strings');
    expect(NODE.has('java-strings')).toBe(false);
    expect(Object.keys(real)).toContain('java-json');
    expect(NODE.has('java-json')).toBe(false);
    expect(Object.keys(real)).toContain('java-numbers');
    expect(NODE.has('java-numbers')).toBe(false);
    for (const name of NODE) expect(Object.keys(real)).toContain(name);
    expect(violations(real)).toEqual([]);
  });

  it('refuses Node in a browser-safe module, in any form', () => {
    expect(
      violations({
        'java-strings': [
          "import { isUtf8 } from 'node:buffer';",
          "import { readFileSync } from 'fs';",
          "import x from 'some-package';",
          "export { y } from 'node:util';",
          "const z = await import('node:crypto');",
          'const w = await import(where);',
          "type T = import('node:buffer').Blob;",
          'const a = Buffer.from([1]);',
          'const b = process.env.X;',
          "const c = require('node:fs');",
          'setImmediate(() => {});',
          'const d = globalThis.process;',
          'const e = globalThis.Buffer;',
          "const f = globalThis['setImmediate'];",
          "const g = (globalThis as Record<string, unknown>)['process'];",
          'const h = (globalThis as Record<string, unknown>)[name];',
          'const i = import.meta.dirname;',
          'const j = import.meta.filename;',
          "const k = new Function('return process')();",
          "const l = eval('process');",
          "const m = globalThis.eval('process');",
          'const n = globalThis;',
          'const o = import.meta;',
          "import q = require('node:fs');",
          'const r = globalThis.globalThis.process;',
          "const s = globalThis.globalThis['pro' + 'cess'];",
          "const t = Reflect.get(globalThis.globalThis, 'process');",
          'const u = globalThis.globalThis;',
          'const v = (globalThis satisfies object).globalThis;',
          'const x = globalThis!.globalThis;',
        ].join('\n'),
      })
    ).toEqual([
      'java-strings: imports a path not written out',
      'java-strings: uses Buffer, which a browser has not got',
      'java-strings: uses process, which a browser has not got',
      'java-strings: uses require, which a browser has not got',
      'java-strings: uses setImmediate, which a browser has not got',
      'java-strings: uses globalThis.process',
      'java-strings: uses globalThis.Buffer',
      'java-strings: uses globalThis.setImmediate',
      'java-strings: uses globalThis.process',
      'java-strings: reads a global not written out',
      'java-strings: uses import.meta.dirname, which a browser has not got',
      'java-strings: uses import.meta.filename, which a browser has not got',
      'java-strings: uses Function, which runs text as code',
      'java-strings: uses eval, which runs text as code',
      'java-strings: uses globalThis.eval',
      'java-strings: uses globalThis other than by a name written out',
      'java-strings: uses import.meta other than by a name written out',
      'java-strings: uses globalThis.globalThis',
      'java-strings: uses globalThis.globalThis',
      'java-strings: uses globalThis.globalThis',
      'java-strings: uses globalThis.globalThis',
      'java-strings: uses globalThis.globalThis',
      'java-strings: uses globalThis.globalThis',
      'java-strings: imports node:buffer: a browser-safe module imports no package or built-in',
      'java-strings: imports fs: a browser-safe module imports no package or built-in',
      'java-strings: imports some-package: a browser-safe module imports no package or built-in',
      'java-strings: imports node:util: a browser-safe module imports no package or built-in',
      'java-strings: imports node:crypto: a browser-safe module imports no package or built-in',
      'java-strings: imports node:buffer: a browser-safe module imports no package or built-in',
      'java-strings: imports node:fs: a browser-safe module imports no package or built-in',
      'java-strings: imports node:fs: a browser-safe module imports no package or built-in',
    ]);
  });

  it('refuses a browser-safe module importing a Node one, and any module importing outside', () => {
    expect(
      violations({
        'java-double': "import { javaUtf8 } from './java-decoding.ts';",
        'java-decoding': "import { javaTrim } from '../content-node/java-text.ts';",
        'java-hashmap': "import { x } from '../java-compat-other/x.ts';",
      })
    ).toEqual([
      'java-double: imports java-decoding: a browser-safe module imports only browser-safe ones',
      'java-decoding: imports ../content-node/java-text.ts: java-compat imports only its own modules',
      'java-hashmap: imports ../java-compat-other/x.ts: java-compat imports only its own modules',
    ]);
  });

  it('refuses a subdirectory, and an import of one', () => {
    expect(
      violations({
        'sub/deep': "import { isUtf8 } from 'node:buffer';\nexport const d = Buffer.from([1]);",
        'java-strings': "import { d } from './sub/deep.ts';",
      })
    ).toEqual([
      'sub/deep: java-compat has no subdirectories',
      'sub/deep: uses Buffer, which a browser has not got',
      'sub/deep: imports node:buffer: a browser-safe module imports no package or built-in',
      'java-strings: imports ./sub/deep.ts: java-compat has no subdirectories',
    ]);
  });

  it('lets a Node module take built-ins and Buffer, but no package', () => {
    expect(
      violations({
        'java-decoding': [
          "import { isUtf8 } from 'node:buffer';",
          "import { asciiDigits } from './java-strings.ts';",
          'const a = Buffer.from([1]);',
          "import x from 'some-package';",
        ].join('\n'),
        'java-strings':
          "import { JavaHashMap } from './java-hashmap.ts';\nconst o = { process: 1 }.process;",
      })
    ).toEqual(['java-decoding: imports some-package: java-compat imports no package']);
  });
});
