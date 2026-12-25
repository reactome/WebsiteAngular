// @vitest-environment node
//
// What may import what in the content service (spec 014,
// contracts/boundaries.md). Families -- the `*-endpoints.ts` modules -- import
// only shared modules, never another family, the registry or the server, so
// a change to one family's endpoints is a change to one family's module. The
// shared modules are layered, each importing only those beneath it.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * The files outside this directory a module may read, by module, because the
 * image copies each in beside the service at the same place (checked below):
 * the API description it publishes (spec 016, T028).
 */
const COPIED: Record<string, string> = {
  'description-endpoints': '../../projects/contract/openapi.json',
};

/**
 * The shared modules outside this directory whose values any module may
 * import, because the image copies each directory in at the same place
 * (checked below): java-compat, Java's text and number helpers, which the
 * analysis service shares (spec 040 T025). Its own rules are its own
 * boundaries spec's.
 */
const COPIED_DIRECTORIES = ['tools/java-compat'];

/**
 * The shared modules and what each may import besides the leaves
 * (contracts/boundaries.md): each only those beneath it, as the table names
 * them.
 */
const SHARED: Record<string, string[]> = {
  'java-text': [],
  'analysis-token': ['java-text'],
  body: ['java-text'],
  spring: ['java-text', 'body'],
  answers: ['java-text', 'spring'],
  objects: ['java-text', 'body', 'spring', 'answers'],
  'reference-entities': ['java-text', 'body', 'spring', 'answers', 'objects'],
  'search-params': ['java-text', 'body', 'spring', 'answers', 'objects'],
  release: ['java-text', 'body', 'spring', 'answers', 'objects'],
  // A multipart body as Spring's resolver reads it, in Java's charsets
  // (spec 033 T024), and the custom interactors' worker, which reads a
  // form's body with it off the service's thread.
  multipart: ['java-text', 'body'],
  'custom-interactors-worker': ['java-text', 'body', 'multipart'],
  // A person and their four lists (spec 031 T010): the person family and
  // the ORCID router both read them.
  'person-lists': ['java-text', 'answers'],
  // The ORCID jobs (spec 031 T015): over the sessions, the ORCID client and
  // the works, all leaves; the ORCID endpoints use it.
  'orcid-jobs': [],
  // Above layer 6: what both search families share (T024-T025).
  'search-core': [
    'java-text',
    'body',
    'spring',
    'answers',
    'objects',
    'reference-entities',
    'search-params',
    'release',
  ],
};
/**
 * The tools beside the service that read its endpoint list or its
 * libraries -- the parity harness, the invalid-input corpus, the reaction
 * layout comparison, the multipart reader's Java probe (and its view) and
 * the decoders' Java probe (and its random bodies): they may import anything, and nothing in the service
 * may import them.
 */
const TOOLS = new Set([
  'diff',
  'invalid-inputs',
  'reaction-layout-check',
  'record-multipart',
  'multipart-java-view',
  'record-decoding',
  'multibyte-samples',
]);
/**
 * What the specs share (waiting on an event, holding workers): only a spec
 * may import it, and it may import anything, as a spec may.
 */
const SPEC_SUPPORT = 'spec-support';
/**
 * The service's hooks for its specs alone (custom-interactors-worker's
 * `workerHolds`, by which a spec holds a worker at a point, or stops it): a
 * module of the service that named one would hold, or stop, the service's
 * own workers. Only the module that declares it, and spec-support, name it.
 */
const SPEC_ONLY = new Map([['workerHolds', 'custom-interactors-worker']]);
const isFamily = (name: string) => name.endsWith('-endpoints');
const isShared = (name: string) => name in SHARED;
/**
 * Everything else is a leaf -- graph, solr, domain, schema, settings and the
 * like, and any module added without a place here -- and imports only
 * leaves: a leaf that reached the registry, a family or the server would
 * close a cycle through whatever imports it.
 */
const isLeaf = (name: string) =>
  !isFamily(name) &&
  !isShared(name) &&
  !TOOLS.has(name) &&
  name !== SPEC_SUPPORT &&
  !['registry', 'server'].includes(name);

/**
 * The local modules a source imports -- static, type-only, side-effect,
 * re-exported or dynamic -- by name without `./` or an extension, as
 * TypeScript itself reads them. A module in a subdirectory is named by its
 * path from this directory (`reaction-layout/go-tree`), and its imports are
 * resolved from its own directory.
 */
function importsOf(name: string, source: string): string[] {
  // Resolved against the module's directory, so `../content-node/registry.ts`
  // and `./registry.js` are the registry as much as `./registry.ts` is; a
  // module elsewhere is not one of this service's.
  const root = path.posix.join('tools', 'content-node');
  const here = path.posix.join(root, path.posix.dirname(name));
  return ts
    .preProcessFile(source, true, true)
    .importedFiles.map((file) => file.fileName)
    .filter((imported) => imported.startsWith('.'))
    .map((imported) => path.posix.normalize(path.posix.join(here, imported)))
    .filter((resolved) => resolved.startsWith(`${root}/`))
    .map((resolved) => path.posix.relative(root, resolved).replace(/\.[cm]?[jt]s$/, ''));
}

/** Every import the boundaries forbid, as "module imports other: why". */
function violations(modules: Record<string, string>): string[] {
  const found: string[] = [];
  for (const [name, source] of Object.entries(modules)) {
    for (const other of importsOf(name, source)) {
      const say = (why: string) => found.push(`${name} imports ${other}: ${why}`);
      // Before the tools are let through: a tool is no spec either.
      if (other === SPEC_SUPPORT && name !== SPEC_SUPPORT) {
        say('only a spec imports spec-support');
        continue;
      }
      if (TOOLS.has(name) || name === SPEC_SUPPORT) continue;
      if (TOOLS.has(other)) say('nothing in the service imports a tool');
      else if (isFamily(name)) {
        if (isFamily(other)) say('a family imports no other family');
        else if (!isShared(other) && !isLeaf(other)) say('a family imports only shared modules');
      } else if (isShared(name)) {
        if (!isLeaf(other) && !(SHARED[name] ?? []).includes(other))
          say(`${name} imports only ${(SHARED[name] ?? []).join(', ') || 'leaves'} beneath it`);
      } else if (name === 'registry') {
        // The families, and the Endpoint types their lists are declared in.
        if (!isFamily(other) && other !== 'endpoint') say('the registry imports only the families');
      } else if (name === 'server') {
        if (isFamily(other)) say('the server imports the registry, never a family');
      } else if (!isLeaf(other)) say('a leaf imports only leaves');
    }
  }
  return found;
}

/**
 * Every module but a spec that names a spec's hook (SPEC_ONLY), as "module
 * names hook": any identifier of that name (an import, an alias, a
 * re-export, a namespace's property) or string of it (`ns['workerHolds']`).
 * A name built at run time is not read: that is evasion, not a slip.
 */
function specHooks(modules: Record<string, string>): string[] {
  const found = new Set<string>();
  for (const [name, source] of Object.entries(modules)) {
    if (name === SPEC_SUPPORT) continue;
    const file = ts.createSourceFile(`${name}.ts`, source, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (
        ts.isIdentifier(node) ||
        ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node)
      ) {
        const declaredIn = SPEC_ONLY.get(node.text);
        if (declaredIn && declaredIn !== name) found.add(`${name} names ${node.text}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return [...found];
}

/**
 * Every reach outside this directory that survives when Node strips the
 * types, as "module imports target" or "module reads target". The service's
 * image holds only this directory (and tools/package.json, and the shared
 * modules of COPIED_DIRECTORIES), so such a reach passes every check here and
 * fails there (spec 016, research R1).
 *
 * Read: imports and re-exports that are not `import type` or `export type`
 * (`import { type X }` leaves `import {}` behind, which loads the module),
 * `import()`, `require()`, `import x = require()`, `import.meta.resolve()`,
 * and a file named relative to the module, `new URL('…', import.meta.url)`.
 * Any of these whose path is not written out is refused: nothing can say
 * where it goes. Imports in type positions are erased; a package (no leading
 * `.`) is the image's to install, not this check's.
 *
 * Not read: a path built from the module's own (`fileURLToPath`,
 * `import.meta.dirname`, `path.join`), `createRequire`, and the working
 * directory. The service uses the first only for this directory itself, and
 * a rule against `'..'` in `path.join` would refuse the snapshot scripts,
 * which never run in the image.
 */
function valueEscapes(modules: Record<string, string>): string[] {
  const found: string[] = [];
  /** Where a written path goes from `name`: outside, or null when it stays here or is a package. */
  const outside = (name: string, specifier: ts.Expression | undefined) => {
    if (!specifier) return null;
    if (!ts.isStringLiteralLike(specifier)) return 'a path not written out';
    const target = specifier.text;
    if (!target.startsWith('.')) return null;
    // `.` is the directory itself, which normalises without its slash.
    const resolved = path.posix.normalize(
      path.posix.join('tools', 'content-node', path.posix.dirname(name), target)
    );
    return ['tools/content-node', ...COPIED_DIRECTORIES].some(
      (directory) => resolved === directory || resolved.startsWith(`${directory}/`)
    )
      ? null
      : target;
  };
  const isImportMeta = (node: ts.Node) =>
    ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword;
  for (const [name, source] of Object.entries(modules)) {
    const file = ts.createSourceFile(`${name}.ts`, source, ts.ScriptTarget.Latest, true);
    const check = (specifier: ts.Expression | undefined, verb = 'imports') => {
      const target = outside(name, specifier);
      if (target) found.push(`${name} ${verb} ${target}`);
    };
    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node)) {
        if (node.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword)
          check(node.moduleSpecifier);
      } else if (ts.isExportDeclaration(node)) {
        if (!node.isTypeOnly) check(node.moduleSpecifier);
      } else if (ts.isImportEqualsDeclaration(node)) {
        if (ts.isExternalModuleReference(node.moduleReference) && !node.isTypeOnly)
          check(node.moduleReference.expression);
      } else if (ts.isCallExpression(node)) {
        const callee = node.expression;
        const [first] = node.arguments;
        if (callee.kind === ts.SyntaxKind.ImportKeyword) check(first);
        else if (ts.isIdentifier(callee) && callee.text === 'require') check(first);
        else if (
          ts.isPropertyAccessExpression(callee) &&
          callee.name.text === 'resolve' &&
          isImportMeta(callee.expression)
        )
          check(first);
      } else if (
        ts.isNewExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'URL' &&
        node.arguments?.[1] &&
        ts.isPropertyAccessExpression(node.arguments[1]) &&
        node.arguments[1].name.text === 'url' &&
        isImportMeta(node.arguments[1].expression)
      ) {
        check(node.arguments[0], 'reads');
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return found;
}

const DIR = new URL('./', import.meta.url);
/**
 * The service's modules, subdirectories' included (a library such as
 * reaction-layout/), but not the snapshot scripts' directories: they run on
 * a developer's machine to make the snapshots, never in the image, and read
 * outside it by design.
 */
const real = Object.fromEntries(
  readdirSync(DIR, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !/\.(spec|d)\.ts$/.test(file))
    .filter((file) => !/^(snapshot-[^/]+|fixtures|node_modules)\//.test(file))
    .map((file) => [file.replace(/\.ts$/, ''), readFileSync(new URL(file, DIR), 'utf8')])
);

describe('the content service boundaries', () => {
  it('hold in the service as it is', () => {
    expect(violations(real)).toEqual([]);
    expect(specHooks(real)).toEqual([]);
  });

  it("leave spec-support and the specs' hooks to the specs", () => {
    expect(
      violations({
        'spec-support': "import { workerHolds } from './custom-interactors-worker.ts';",
        'interactors-custom-endpoints': "import { until } from './spec-support.ts';",
        graph: "import './spec-support.ts';",
        diff: "import { until } from './spec-support.ts';",
      })
    ).toEqual([
      'interactors-custom-endpoints imports spec-support: only a spec imports spec-support',
      'graph imports spec-support: only a spec imports spec-support',
      'diff imports spec-support: only a spec imports spec-support',
    ]);
    expect(
      specHooks({
        'spec-support': "import { workerHolds } from './custom-interactors-worker.ts';",
        'custom-interactors-worker': 'export const workerHolds = { at: [] };',
        'interactors-custom-endpoints':
          "import { workerHolds as holds } from './custom-interactors-worker.ts';",
        multipart: "import * as w from './custom-interactors-worker.ts';\nw.workerHolds.at = [];",
        body: "export { workerHolds } from './custom-interactors-worker.ts';",
        spring: "import * as w from './custom-interactors-worker.ts';\nw['workerHolds'].at = [];",
        answers: "import * as w from './custom-interactors-worker.ts';\nw[`workerHolds`].at = [];",
      })
    ).toEqual([
      'interactors-custom-endpoints names workerHolds',
      'multipart names workerHolds',
      'body names workerHolds',
      'spring names workerHolds',
      'answers names workerHolds',
    ]);
  });

  it("hold a library in a subdirectory to the leaves' rule, resolving from its own directory", () => {
    expect(
      violations({
        'reaction-layout/inputs':
          "import { read } from '../graph.ts';\nimport { x } from './go-tree.ts';\nimport { y } from '../person-endpoints.ts';\nimport '../registry.ts';",
        'reaction-layout/go-tree': "import { app } from '../server.ts';",
        'reaction-layout-endpoints': "import { readInputs } from './reaction-layout/inputs.ts';",
      })
    ).toEqual([
      'reaction-layout/inputs imports person-endpoints: a leaf imports only leaves',
      'reaction-layout/inputs imports registry: a leaf imports only leaves',
      'reaction-layout/go-tree imports server: a leaf imports only leaves',
    ]);
    expect(
      valueEscapes({
        'reaction-layout/inputs':
          "import { read } from '../graph.ts';\nimport { z } from '../../render/x.ts';",
      })
    ).toEqual(['reaction-layout/inputs imports ../../render/x.ts']);
  });

  it('refuse a family importing another family, or the registry', () => {
    expect(
      violations({
        'search-endpoints': "import { x } from './citation-endpoints.ts';",
        'citation-endpoints': "import { endpoints } from './registry.ts';",
      })
    ).toEqual([
      'search-endpoints imports citation-endpoints: a family imports no other family',
      'citation-endpoints imports registry: a family imports only shared modules',
    ]);
  });

  it('read every form of import: dynamic, side-effect, with a comment in its list', () => {
    expect(
      violations({
        'search-endpoints': [
          "import {\n  // Java's name for it\n  x,\n} from './citation-endpoints.ts';",
          "import './server.ts';",
          "const { endpoints } = await import('./registry.ts');",
          "import { x as y } from '../content-node/pathways-events-endpoints.ts';",
          "import { z } from './release.js';",
        ].join('\n'),
      })
    ).toEqual([
      'search-endpoints imports citation-endpoints: a family imports no other family',
      'search-endpoints imports server: a family imports only shared modules',
      'search-endpoints imports registry: a family imports only shared modules',
      'search-endpoints imports pathways-events-endpoints: a family imports no other family',
    ]);
  });

  it('refuse a shared module importing one its row does not name', () => {
    expect(
      violations({
        spring: "import { javaJson } from './answers.ts';",
        // body is beneath answers, but answers' row does not name it.
        answers: "import { plainText } from './body.ts';",
        objects: "import { read } from './graph.ts';\nimport { only } from './answers.ts';",
      })
    ).toEqual([
      'spring imports answers: spring imports only java-text, body beneath it',
      'answers imports body: answers imports only java-text, spring beneath it',
    ]);
  });

  it('refuse a leaf reaching the registry, a family, the server or a tool', () => {
    expect(
      violations({
        graph: "import { endpoints } from './registry.ts';",
        solr: "import { x } from './search-endpoints.ts';\nimport './server.ts';",
        settings: "import { diffAll } from './diff.ts';",
        // A module added without a place in the table is a leaf too.
        'new-helper':
          "import { y } from './citation-endpoints.ts';\nimport { z } from './domain.ts';",
      })
    ).toEqual([
      'graph imports registry: a leaf imports only leaves',
      'solr imports search-endpoints: a leaf imports only leaves',
      'solr imports server: a leaf imports only leaves',
      'settings imports diff: nothing in the service imports a tool',
      'new-helper imports citation-endpoints: a leaf imports only leaves',
    ]);
  });

  it('refuse the server importing a family, and the registry anything but families', () => {
    expect(
      violations({
        server:
          "import { endpoints } from './registry.ts';\nimport { x } from './citation-endpoints.ts';\nimport { read } from './graph.ts';",
        registry:
          "import { a } from './citation-endpoints.ts';\nimport type { Endpoint } from './endpoint.ts';\nimport { read } from './graph.ts';",
      })
    ).toEqual([
      'server imports citation-endpoints: the server imports the registry, never a family',
      'registry imports graph: the registry imports only the families',
    ]);
  });

  it('let families and shared modules take the Endpoint types from their leaf', () => {
    expect(
      violations({
        'citation-endpoints': "import type { Endpoint } from './endpoint.ts';",
        answers: "import type { Answer, Handler, Request } from './endpoint.ts';",
      })
    ).toEqual([]);
  });

  it('reach outside this directory only for types, which Node erases, or for a file or shared module the image copies', () => {
    expect(
      valueEscapes(real).filter(
        (escape) =>
          !Object.entries(COPIED).some(([module, file]) => escape === `${module} reads ${file}`)
      )
    ).toEqual([]);
  });

  it('copy into the image every file and shared module outside this directory a module reads', () => {
    const dockerfile = readFileSync(
      path.join(import.meta.dirname, '../../deploy/content-node/Dockerfile'),
      'utf8'
    );
    for (const file of Object.values(COPIED)) {
      // Named from tools/content-node/, so in the image's /content-node/ at the same place.
      const inRepository = path.posix.normalize(path.posix.join('tools/content-node', file));
      expect(dockerfile, inRepository).toContain(`COPY ${inRepository} ./${inRepository}`);
    }
    for (const directory of COPIED_DIRECTORIES)
      expect(dockerfile, directory).toContain(`COPY ${directory}/ ./${directory}/`);
  });

  it('refuse a value import or a read from outside this directory, in any form', () => {
    expect(
      valueEscapes({
        'search-core': [
          "import { FacetCount } from '../../projects/contract/search.ts';",
          "import { type Facet } from '../../projects/contract/search.ts';",
          "import '../../projects/contract/search.ts';",
          "export { Facet } from '../../projects/contract/search.ts';",
          "const m = await import('../java-parity/parity.ts');",
          "import { x } from '../java-compat-other/x.ts';",
          "import x = require('../render/render.ts');",
          'const t = await import(`../java-parity/parity.ts`);',
          'const c = await import(where);',
          "const r = require('../render/render.ts');",
          "const u = import.meta.resolve('../render/render.ts');",
          "const d = readFileSync(new URL('../../projects/contract/x.json', import.meta.url));",
          'const e = require(where);',
          'const f = import.meta.resolve(where);',
          'const g = readFileSync(new URL(`../${name}.json`, import.meta.url));',
        ].join('\n'),
      })
    ).toEqual([
      'search-core imports ../../projects/contract/search.ts',
      'search-core imports ../../projects/contract/search.ts',
      'search-core imports ../../projects/contract/search.ts',
      'search-core imports ../../projects/contract/search.ts',
      'search-core imports ../java-parity/parity.ts',
      'search-core imports ../java-compat-other/x.ts',
      'search-core imports ../render/render.ts',
      'search-core imports ../java-parity/parity.ts',
      'search-core imports a path not written out',
      'search-core imports ../render/render.ts',
      'search-core imports ../render/render.ts',
      'search-core reads ../../projects/contract/x.json',
      'search-core imports a path not written out',
      'search-core imports a path not written out',
      'search-core reads a path not written out',
    ]);
  });

  it('let a module take types from anywhere, and values from here or a package', () => {
    expect(
      valueEscapes({
        'search-core': [
          "import type { FacetCount } from '../../projects/contract/search.ts';",
          "export type { Facet } from '../../projects/contract/search.ts';",
          "type T = import('../../projects/contract/search.ts').Facet;",
          "import { read } from './graph.ts';",
          "import { read as r } from '../content-node/graph.ts';",
          "import { javaTrim } from '../java-compat/java-strings.ts';",
          "import express from 'express';",
          "const snapshot = readFileSync(new URL('./domain-snapshot.json', import.meta.url));",
          'const render = new URL(`${RENDER_SERVICE}/render/x.png`);',
          "const { endpoints } = await import('./registry.ts');",
          "const here = readdirSync(new URL('.', import.meta.url));",
          "const self = import.meta.resolve('.');",
        ].join('\n'),
      })
    ).toEqual([]);
  });

  it('let the tools read anything, the endpoint list included', () => {
    expect(
      violations({
        diff: "import { app } from './server.ts';\nimport { endpoints } from './registry.ts';",
      })
    ).toEqual([]);
  });
});
