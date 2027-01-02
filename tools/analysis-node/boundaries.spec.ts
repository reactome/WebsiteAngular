// @vitest-environment node
//
// What may import what in the analysis service (spec 040 T029, as
// content-node's boundaries spec, spec 014). Families -- the `*-endpoints.ts`
// modules -- import only shared modules and leaves, never another family, the
// registry or the server, so a change to one family's operations is a change
// to one family's module. The shared modules are layered, each importing only
// those beneath it. core/ is a leaf here; what it may import, browser-safe, is
// core/boundaries.spec.ts's. Imports are read by the walk tools/browser-safe.ts
// shares with the core's and java-compat's specs.
import { readFileSync, readdirSync } from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { scanModule } from '../browser-safe.ts';

const HERE = 'tools/analysis-node';

/**
 * The shared modules outside this directory whose values a module may import,
 * because the image copies each in at the same place (checked below):
 * java-compat, Java's text and number helpers (spec 040 T025), whose
 * browser-safe modules the core may import.
 */
const COPIED_DIRECTORIES = ['tools/java-compat'];

/** The shared modules, and what each may import besides the leaves. */
const SHARED: Record<string, string[]> = {
  spring: [],
  answers: ['spring'],
  body: ['answers', 'spring'],
  'result-summary': ['answers'],
  'found-summary': ['answers', 'result-summary'],
  'download-csv': ['answers', 'result-summary'],
  'result-json': ['answers', 'result-summary'],
  'import-result': ['result-summary'],
  'address-body': ['answers'],
};

/** What the specs share (a data file built from a model), which no module of the service imports. */
const SPEC_SUPPORT = 'spec-support';

const isFamily = (name: string) => name.endsWith('-endpoints');
const isShared = (name: string) => name in SHARED;
/** Everything else is a leaf -- settings, endpoint, the data file, core/ -- and any module added without a place. */
const isLeaf = (name: string) =>
  !isFamily(name) && !isShared(name) && !['registry', 'server'].includes(name);

/** Every import the boundaries forbid, as "module imports other: why". */
function violations(modules: Record<string, string>): string[] {
  const found: string[] = [];
  for (const [name, source] of Object.entries(modules)) {
    const { specifiers, problems } = scanModule(name, source, true);
    for (const problem of problems) found.push(`${name} ${problem}`);
    // The pool's hook for its spec, which stops a worker: named in pool.ts and specs alone.
    if (name !== 'pool' && /\bpoolWorkers\b/.test(source))
      found.push(`${name} names poolWorkers: only the specs stop the pool's workers`);
    for (const { text, typeOnly } of specifiers) {
      // A package is the image's to install, not this check's.
      if (!text.startsWith('.')) continue;
      const resolved = path.posix.normalize(path.posix.join(HERE, path.posix.dirname(name), text));
      if (!resolved.startsWith(`${HERE}/`)) {
        // Types are erased when Node strips them; a value must be in the image.
        const copied = COPIED_DIRECTORIES.some((dir) => resolved.startsWith(`${dir}/`));
        if (!typeOnly && !copied) found.push(`${name} imports ${text}: not in the image`);
        continue;
      }
      const other = path.posix.relative(HERE, resolved).replace(/\.[cm]?[jt]s$/, '');
      const say = (why: string) => found.push(`${name} imports ${other}: ${why}`);
      if (other === SPEC_SUPPORT) say('only a spec imports spec-support');
      else if (isFamily(name)) {
        if (isFamily(other)) say('a family imports no other family');
        else if (!isShared(other) && !isLeaf(other)) say('a family imports only shared modules');
      } else if (isShared(name)) {
        if (!isLeaf(other) && !(SHARED[name] ?? []).includes(other))
          say(`${name} imports only ${(SHARED[name] ?? []).join(', ') || 'leaves'} beneath it`);
      } else if (name === 'registry') {
        if (!isFamily(other) && other !== 'endpoint') say('the registry imports only the families');
      } else if (name === 'server') {
        if (isFamily(other)) say('the server imports the registry, never a family');
      } else if (!isLeaf(other)) say('a leaf imports only leaves');
    }
  }
  return found;
}

/**
 * The packages the image installs: its own package.json's, which its Dockerfile
 * installs with `npm ci` (tools/analysis-image/image-lock.spec.ts holds the
 * file to the root lockfile).
 */
function installed(): string[] {
  const image: unknown = JSON.parse(
    readFileSync(path.join(import.meta.dirname, '../../deploy/analysis-node/package.json'), 'utf8')
  );
  const dependencies =
    typeof image === 'object' && image !== null && 'dependencies' in image
      ? image.dependencies
      : undefined;
  return typeof dependencies === 'object' && dependencies !== null ? Object.keys(dependencies) : [];
}

/** The package a specifier names: `@scope/name/sub` is `@scope/name`, `name/sub` is `name`. */
const packageOf = (specifier: string) =>
  specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/');

/**
 * What passes every check here and fails only in the image, which CI builds
 * but never runs (the review of #1547), as "module imports package x: why" or
 * "module reads path": a package a module loads that the image does not
 * install (Node's own modules aside; a type-only import is erased), and a
 * file read relative to the module (`new URL('…', import.meta.url)`,
 * `import.meta.resolve('…')`) outside what the image copies, or by a path not
 * written out, as content-node's boundaries spec reads them.
 */
function imageEscapes(modules: Record<string, string>, packages: string[]): string[] {
  const found: string[] = [];
  const copied = (resolved: string) =>
    [HERE, ...COPIED_DIRECTORIES].some((dir) => resolved.startsWith(`${dir}/`));
  const isImportMeta = (node: ts.Node) =>
    ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword;
  for (const [name, source] of Object.entries(modules)) {
    for (const { text, typeOnly } of scanModule(name, source, true).specifiers) {
      if (typeOnly || text.startsWith('.') || text.startsWith('node:')) continue;
      const pkg = packageOf(text);
      if (builtinModules.includes(pkg) || packages.includes(pkg)) continue;
      found.push(`${name} imports package ${pkg}: not installed in the image`);
    }
    const reads = (specifier: ts.Expression | undefined) => {
      if (!specifier || !ts.isStringLiteralLike(specifier)) {
        found.push(`${name} reads a path not written out`);
        return;
      }
      const resolved = path.posix.normalize(
        path.posix.join(HERE, path.posix.dirname(name), specifier.text)
      );
      if (!copied(`${resolved}/`)) found.push(`${name} reads ${specifier.text}`);
    };
    const visit = (node: ts.Node) => {
      if (
        ts.isNewExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'URL' &&
        node.arguments?.[1] &&
        ts.isPropertyAccessExpression(node.arguments[1]) &&
        node.arguments[1].name.text === 'url' &&
        isImportMeta(node.arguments[1].expression)
      )
        reads(node.arguments[0]);
      else if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'resolve' &&
        isImportMeta(node.expression.expression)
      )
        reads(node.arguments[0]);
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(`${name}.ts`, source, ts.ScriptTarget.Latest, true));
  }
  return found;
}

const DOCKERFILE = readFileSync(
  path.join(import.meta.dirname, '../../deploy/analysis-node/Dockerfile'),
  'utf8'
);

/** The service's modules, core/'s among them, by path from here less `.ts`; specs left out. */
const real = Object.fromEntries(
  readdirSync(import.meta.dirname, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !/\.(spec|d)\.ts$/.test(file))
    .filter((file) => !/^(fixtures|node_modules)\//.test(file))
    .map((file) => [
      file.replace(/\.ts$/, ''),
      readFileSync(path.join(import.meta.dirname, file), 'utf8'),
    ])
);

/**
 * The modules of the directories the image copies beside the service
 * (java-compat), by path from here less `.ts` (`../java-compat/java-strings`),
 * specs left out: they load in the image as the service's own do, so what they
 * import and read is held to the image too (the periodic review of 30 Dec 2026).
 */
const copied = Object.fromEntries(
  COPIED_DIRECTORIES.flatMap((directory) => {
    const absolute = path.join(import.meta.dirname, '../..', directory);
    return readdirSync(absolute, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !/\.(spec|d)\.ts$/.test(file))
      .map((file) => [
        path.posix.relative(HERE, `${directory}/${file}`).replace(/\.ts$/, ''),
        readFileSync(path.join(absolute, file), 'utf8'),
      ]);
  })
);

describe('the analysis service boundaries', () => {
  it('hold in the service as it is', () => {
    expect(Object.keys(real)).toEqual(
      expect.arrayContaining([
        'server',
        'registry',
        'database-endpoints',
        'core/data',
        'pool',
        'worker',
      ])
    );
    expect(violations(real)).toEqual([]);
  });

  it('refuse a family importing another family, the registry or the server', () => {
    expect(
      violations({
        'token-endpoints': [
          "import { databaseEndpoints } from './database-endpoints.ts';",
          "import type { Endpoint } from './identifiers-endpoints.ts';",
          "import { endpoints } from './registry.ts';",
          "const { app } = await import('./server.ts');",
        ].join('\n'),
      })
    ).toEqual([
      'token-endpoints imports database-endpoints: a family imports no other family',
      'token-endpoints imports identifiers-endpoints: a family imports no other family',
      'token-endpoints imports registry: a family imports only shared modules',
      'token-endpoints imports server: a family imports only shared modules',
    ]);
  });

  it('let a family take shared modules, leaves and the core', () => {
    expect(
      violations({
        'database-endpoints': [
          "import { text } from './answers.ts';",
          "import type { Endpoint } from './endpoint.ts';",
          "import { settings } from './settings.ts';",
          "import { readData } from './core/data.ts';",
        ].join('\n'),
      })
    ).toEqual([]);
  });

  it('refuse a shared module importing one its row does not name, or a family', () => {
    expect(
      violations({
        spring: "import { text } from './answers.ts';",
        answers: "import { databaseEndpoints } from './database-endpoints.ts';",
      })
    ).toEqual([
      'spring imports answers: spring imports only leaves beneath it',
      'answers imports database-endpoints: answers imports only spring beneath it',
    ]);
  });

  it('refuse a leaf reaching anything but leaves', () => {
    expect(
      violations({
        settings: "import { endpoints } from './registry.ts';",
        'data-state': "import { text } from './answers.ts';",
        'core/data': "import { app } from '../server.ts';",
      })
    ).toEqual([
      'settings imports registry: a leaf imports only leaves',
      'data-state imports answers: a leaf imports only leaves',
      'core/data imports server: a leaf imports only leaves',
    ]);
  });

  // Seen failing (#1552's review): server.ts naming poolWorkers, passed.
  it('leave the pool’s hook for its spec to the specs', () => {
    expect(
      violations({
        server: "import { poolWorkers } from './pool.ts';",
        pool: 'export const poolWorkers = () => [];',
      })
    ).toEqual(["server names poolWorkers: only the specs stop the pool's workers"]);
  });

  // Seen failing (T032): pool.ts importing spec-support, passed as a leaf's import.
  it('leave spec-support to the specs', () => {
    expect(
      violations({
        pool: "import { fixtureSource } from './spec-support.ts';",
        'core/analysis': "import type { Model } from '../spec-support.ts';",
      })
    ).toEqual([
      'pool imports spec-support: only a spec imports spec-support',
      'core/analysis imports spec-support: only a spec imports spec-support',
    ]);
  });

  it('refuse the server importing a family, and the registry anything but families', () => {
    expect(
      violations({
        server: "import { databaseEndpoints } from './database-endpoints.ts';",
        registry: "import { settings } from './settings.ts';",
      })
    ).toEqual([
      'server imports database-endpoints: the server imports the registry, never a family',
      'registry imports settings: the registry imports only the families',
    ]);
  });

  it('reach outside this directory only for types, or for what the image copies', () => {
    expect(
      violations({
        answers: [
          "import type { AnalysisError } from '../../projects/contract/analysis.ts';",
          "import { javaTrim } from '../java-compat/java-strings.ts';",
          "import { app } from '../content-node/server.ts';",
          "import { x } from '../java-compat-other/x.ts';",
          "import express from 'express';",
          'const m = await import(where);',
        ].join('\n'),
      })
    ).toEqual([
      'answers imports a path not written out',
      'answers imports ../content-node/server.ts: not in the image',
      'answers imports ../java-compat-other/x.ts: not in the image',
    ]);
  });

  it('copy into the image this directory and every shared module outside it a module may import', () => {
    for (const directory of [HERE, ...COPIED_DIRECTORIES])
      expect(DOCKERFILE, directory).toContain(`COPY ${directory}/ ./${directory}/`);
  });

  it('load in the image: every package installed there, every file read copied there', () => {
    expect(installed()).toEqual(['express', '@stdlib/math-base-special-betainc']);
    expect(DOCKERFILE).toContain(
      'COPY deploy/analysis-node/package.json deploy/analysis-node/package-lock.json ./'
    );
    expect(DOCKERFILE).toContain('RUN npm ci --omit=dev --ignore-scripts');
    expect(Object.keys(copied)).toEqual(
      expect.arrayContaining(['../java-compat/java-strings', '../java-compat/java-decoding'])
    );
    expect(imageEscapes({ ...real, ...copied }, installed())).toEqual([]);
  });

  it('hold a copied module to the image as the service’s own', () => {
    expect(
      imageEscapes(
        {
          '../java-compat/java-x': [
            "import { gunzipSync } from 'fflate';",
            "import { isUtf8 } from 'node:buffer';",
            "const a = readFileSync(new URL('./x.json', import.meta.url));",
            "const b = readFileSync(new URL('../content-node/x.json', import.meta.url));",
          ].join('\n'),
        },
        ['express']
      )
    ).toEqual([
      '../java-compat/java-x imports package fflate: not installed in the image',
      '../java-compat/java-x reads ../content-node/x.json',
    ]);
  });

  it('refuse a package the image does not install, and a read outside what it copies', () => {
    expect(
      imageEscapes(
        {
          settings: [
            "import neo4j from 'neo4j-driver';",
            "import { x } from '@aws-sdk/client-sesv2/dist';",
            "import type { Driver } from 'neo4j-driver';",
            "import express from 'express';",
            "import { createHash } from 'node:crypto';",
            "import { readFileSync } from 'fs';",
            "const p = readFileSync(new URL('../../package.json', import.meta.url));",
            "const q = readFileSync(new URL('./fixtures/route-order.json', import.meta.url));",
            "const r = readFileSync(new URL('../java-compat/x.json', import.meta.url));",
            'const s = readFileSync(new URL(where, import.meta.url));',
            "const t = import.meta.resolve('../content-node/server.ts');",
          ].join('\n'),
        },
        ['express']
      )
    ).toEqual([
      'settings imports package neo4j-driver: not installed in the image',
      'settings imports package @aws-sdk/client-sesv2: not installed in the image',
      'settings reads ../../package.json',
      'settings reads a path not written out',
      'settings reads ../content-node/server.ts',
    ]);
  });
});
