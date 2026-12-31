// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  IMAGE_PACKAGES,
  imageLock,
  imagePackage,
  json,
  type Lockfile,
  type RootPackage,
} from './image-lock.ts';

/**
 * The analysis-node image's package.json and lockfile (spec 040 T032) are the
 * root lockfile's entries for what the service imports and all it needs:
 * committed as image-lock.ts writes them from the root's, so a bump at the
 * root that leaves them behind fails here. Regenerate with
 * `node tools/analysis-image/image-lock.ts`.
 */
const ROOT = path.join(import.meta.dirname, '../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');
const rootPackage = JSON.parse(read('package.json')) as RootPackage;
const rootLock = JSON.parse(read('package-lock.json')) as Lockfile;

/**
 * What a failure says to do. The image's files are `v100`'s alone, so a
 * Dependabot bump on `main` passes there and fails here at the next merge of
 * `main` into `v100`: any package of the closure, express's or stdlib's, many
 * shared with dev tools (`resolve`, `debug`, `hasown`), leaves them stale.
 */
const REGENERATE =
  'stale against the root lockfile: run `node tools/analysis-image/image-lock.ts` and commit both files';

describe('the analysis-node image’s lockfile', () => {
  // Seen failing: one version in the committed lockfile changed, as a root
  // bump not regenerated leaves it; and a root lockfile with `resolve` and
  // `is-core-module` moved by `npm update` (the periodic review of 31 Dec 2026).
  it('is what image-lock.ts writes from the root’s, byte for byte', () => {
    expect(
      read('deploy/analysis-node/package.json'),
      `deploy/analysis-node/package.json ${REGENERATE}`
    ).toBe(json(imagePackage(rootPackage, rootLock)));
    expect(
      read('deploy/analysis-node/package-lock.json'),
      `deploy/analysis-node/package-lock.json ${REGENERATE}`
    ).toBe(json(imageLock(rootPackage, rootLock)));
  });

  it('holds each package at the root lockfile’s version, address and integrity', () => {
    const { packages } = imageLock(rootPackage, rootLock);
    expect(Object.keys(packages)).toEqual(
      expect.arrayContaining(IMAGE_PACKAGES.map((name) => `node_modules/${name}`))
    );
    for (const [at, entry] of Object.entries(packages)) {
      if (at === '') continue;
      const root = rootLock.packages[at];
      const pinned = (e: object | undefined) => {
        const { version, resolved, integrity } = { ...e } as Record<string, unknown>;
        return { version, resolved, integrity };
      };
      expect(pinned(entry as object), at).toEqual(pinned(root));
      expect(entry, at).not.toHaveProperty('dev');
    }
    // The audit's closure (research R5): stdlib's 212, each with its integrity
    // (the root lockfile has none for some older entries: 48 in the image's
    // closure, never express's own). A stdlib bump that changes the closure
    // fails here even once regenerated: the new closure is audited first.
    const stdlib = Object.entries(packages).filter(([at]) =>
      /node_modules\/@stdlib\/[^/]+$/.test(at)
    );
    expect(
      stdlib.length,
      'stdlib’s closure changed: audit it as research R5 did, then the count'
    ).toBe(212);
    for (const [at, entry] of stdlib) expect(entry, at).toHaveProperty('integrity');
  });

  // Seen failing: a dependency found at the root only, past a nested copy.
  it('finds each dependency as Node does, nested copy first, and refuses one it cannot find', () => {
    const lock: Lockfile = {
      lockfileVersion: 3,
      packages: {
        '': {},
        'node_modules/express': {
          version: '1.0.0',
          dependencies: { a: '^2', b: '^1' },
          optionalDependencies: { c: '^1' },
        },
        'node_modules/express/node_modules/a': { version: '2.0.0' },
        'node_modules/a': { version: '1.0.0', dev: true },
        'node_modules/b': { version: '1.0.0', dev: true, dependencies: { a: '^1' } },
        'node_modules/c': { version: '1.0.0', optional: true, dev: true },
        'node_modules/@stdlib/math-base-special-betainc': { version: '0.2.3' },
      },
    };
    const root: RootPackage = {
      dependencies: { express: '^1', '@stdlib/math-base-special-betainc': '0.2.3' },
    };
    expect(imageLock(root, lock).packages).toEqual({
      '': {
        name: 'reactome-analysis-node',
        dependencies: { express: '1.0.0', '@stdlib/math-base-special-betainc': '0.2.3' },
      },
      'node_modules/@stdlib/math-base-special-betainc': { version: '0.2.3' },
      'node_modules/a': { version: '1.0.0' },
      'node_modules/b': { version: '1.0.0', dependencies: { a: '^1' } },
      'node_modules/c': { version: '1.0.0', optional: true },
      'node_modules/express': lock.packages['node_modules/express'],
      'node_modules/express/node_modules/a': { version: '2.0.0' },
    });
    const missing: Lockfile = {
      ...lock,
      packages: {
        ...lock.packages,
        'node_modules/b': { version: '1.0.0', dependencies: { z: '1' } },
      },
    };
    expect(() => imageLock(root, missing)).toThrow('needs z');
    expect(() => imagePackage({ dependencies: { express: '^1' } }, lock)).toThrow(
      'not a dependency of the root package'
    );
  });
});
