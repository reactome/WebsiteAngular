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
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * The modules that may use Node: their own `node:` imports and globals. The
 * readers of Java's charsets, case table and Tika's magics read their
 * snapshots with node:fs; the decoders, the upload reader and the analysis
 * token's spellings use Buffer; and Spring's text body, Boolean binding and
 * Tomcat's parameters read through those (spec 040 T032a, T033c).
 */
const NODE = new Set([
  'analysis-token',
  'java-decoding',
  'java-charsets',
  'java-multibyte',
  'java-case',
  'spring-text',
  'spring-binding',
  'servlet-parameters',
  'multipart',
  'tika-sniff',
]);

/** Node's globals, which a browser has not got. */
const NODE_GLOBALS = new Set([
  'Buffer',
  'process',
  'require',
  'global',
  '__dirname',
  '__filename',
  'setImmediate',
  'clearImmediate',
]);

const BUILT_IN = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));

/** What reaches a global by name, or runs text as code, beside Node's own. */
const BY_NAME = new Set([...NODE_GLOBALS, 'eval', 'Function']);

/** An expression without the parentheses and type assertions around it. */
function bare(e: ts.Expression): ts.Expression {
  let x = e;
  while (
    ts.isParenthesizedExpression(x) ||
    ts.isAsExpression(x) ||
    ts.isSatisfiesExpression(x) ||
    ts.isNonNullExpression(x) ||
    ts.isTypeAssertionExpression(x)
  )
    x = x.expression;
  return x;
}
const isGlobalThis = (e: ts.Expression) => {
  const x = bare(e);
  return ts.isIdentifier(x) && x.text === 'globalThis';
};
const isImportMeta = (e: ts.Expression) => {
  const x = bare(e);
  return ts.isMetaProperty(x) && x.keywordToken === ts.SyntaxKind.ImportKeyword;
};

/** Every rule a module breaks, as "module: why". */
function violations(modules: Record<string, string>): string[] {
  const found: string[] = [];
  for (const [name, source] of Object.entries(modules)) {
    const node = NODE.has(name);
    const say = (why: string) => found.push(`${name}: ${why}`);
    if (name.includes('/')) say('java-compat has no subdirectories');
    const file = ts.createSourceFile(`${name}.ts`, source, ts.ScriptTarget.Latest, true);
    const specifiers: string[] = [];
    const visit = (n: ts.Node) => {
      if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier) {
        if (ts.isStringLiteralLike(n.moduleSpecifier)) specifiers.push(n.moduleSpecifier.text);
      } else if (ts.isImportTypeNode(n)) {
        const argument = n.argument;
        if (ts.isLiteralTypeNode(argument) && ts.isStringLiteralLike(argument.literal))
          specifiers.push(argument.literal.text);
      } else if (
        ts.isCallExpression(n) &&
        (n.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(n.expression) && n.expression.text === 'require'))
      ) {
        const [first] = n.arguments;
        if (first && ts.isStringLiteralLike(first)) specifiers.push(first.text);
        else say('imports a path not written out');
      } else if (!node && ts.isPropertyAccessExpression(n) && isGlobalThis(n.expression)) {
        if (BY_NAME.has(n.name.text)) say(`uses globalThis.${n.name.text}`);
      } else if (!node && ts.isElementAccessExpression(n) && isGlobalThis(n.expression)) {
        const key = n.argumentExpression;
        if (!ts.isStringLiteralLike(key)) say('reads a global not written out');
        else if (BY_NAME.has(key.text)) say(`uses globalThis.${key.text}`);
      } else if (
        !node &&
        ts.isPropertyAccessExpression(n) &&
        isImportMeta(n.expression) &&
        ['dirname', 'filename'].includes(n.name.text)
      ) {
        say(`uses import.meta.${n.name.text}, which a browser has not got`);
      } else if (ts.isIdentifier(n) && (n.text === 'eval' || n.text === 'Function')) {
        const p = n.parent;
        const isPropertyName =
          (ts.isPropertyAccessExpression(p) && p.name === n) ||
          (ts.isPropertyAssignment(p) && p.name === n);
        // Text run as code is code no check here reads, in any module.
        if (!isPropertyName && !ts.isTypeReferenceNode(p))
          say(`uses ${n.text}, which runs text as code`);
      } else if (!node && ts.isIdentifier(n) && NODE_GLOBALS.has(n.text)) {
        const p = n.parent;
        const isPropertyName =
          (ts.isPropertyAccessExpression(p) && p.name === n) ||
          (ts.isPropertyAssignment(p) && p.name === n);
        if (!isPropertyName) say(`uses ${n.text}, which a browser has not got`);
      }
      ts.forEachChild(n, visit);
    };
    visit(file);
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
      'java-strings: imports node:buffer: a browser-safe module imports no package or built-in',
      'java-strings: imports fs: a browser-safe module imports no package or built-in',
      'java-strings: imports some-package: a browser-safe module imports no package or built-in',
      'java-strings: imports node:util: a browser-safe module imports no package or built-in',
      'java-strings: imports node:crypto: a browser-safe module imports no package or built-in',
      'java-strings: imports node:buffer: a browser-safe module imports no package or built-in',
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
