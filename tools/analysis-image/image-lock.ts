#!/usr/bin/env node
/**
 * The analysis-node image's own package.json and lockfile (spec 040 T032):
 * the packages the service imports, and everything they need, each at the
 * version, address and integrity the root lockfile holds, so that the image's
 * `npm ci` installs exactly the versions the repository tests, no range
 * resolved when the image is built. Where the root lockfile holds no address
 * or integrity (48 entries of the image's closure today), npm fetches that
 * version from the registry unchecked, as the root's own `npm ci` does.
 * image-lock.spec.ts holds the committed files to what this writes from the
 * root's, so a dependency bump at the root that leaves them stale fails.
 *
 * The packages are found from each one the service imports by Node's own
 * resolution over the root lockfile's paths (a dependency of
 * `node_modules/a` is `node_modules/a/node_modules/b` if there is one, else
 * `node_modules/b`), through `dependencies`, `optionalDependencies` and the
 * `peerDependencies` the lockfile installed. Each entry is copied with its
 * dev flags dropped: in the image every one is a production package; one
 * reached only through optional dependencies stays optional.
 *
 * Usage: node tools/analysis-image/image-lock.ts (from the repository's root)
 * writes deploy/analysis-node/package.json and package-lock.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isEntry } from '../../scripts/is-entry.mjs';

/** What the service imports at run time: express, and the core's p-value (research R5). */
export const IMAGE_PACKAGES = ['express', '@stdlib/math-base-special-betainc'] as const;

/** One entry of a lockfile's `packages`, as npm writes it. */
interface LockEntry {
  readonly version?: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly dev?: boolean;
  readonly devOptional?: boolean;
  readonly optional?: boolean;
  readonly peer?: boolean;
  readonly [field: string]: unknown;
}

/** A lockfile of version 3, as much of it as is read here. */
export interface Lockfile {
  readonly lockfileVersion: number;
  readonly packages: Readonly<Record<string, LockEntry>>;
}

/** The root package.json, as much of it as is read here. */
export interface RootPackage {
  readonly dependencies?: Readonly<Record<string, string>>;
}

const NAME = 'reactome-analysis-node';

/** Where Node finds `name` from the package at `from` ('' for the root): the lockfile's path, or none. */
function resolve(lock: Lockfile, from: string, name: string): string | undefined {
  let base = from;
  for (;;) {
    const at = `${base === '' ? '' : `${base}/`}node_modules/${name}`;
    if (lock.packages[at] !== undefined) return at;
    if (base === '') return undefined;
    const up = base.lastIndexOf('/node_modules/');
    base = up < 0 ? '' : base.slice(0, up);
  }
}

/** The image's package.json: each package the service imports, at the root lockfile's version. */
export function imagePackage(root: RootPackage, lock: Lockfile) {
  const dependencies: Record<string, string> = {};
  for (const name of IMAGE_PACKAGES) {
    if (root.dependencies?.[name] === undefined)
      throw new Error(`${name} is not a dependency of the root package`);
    const version = lock.packages[`node_modules/${name}`]?.version;
    if (version === undefined) throw new Error(`${name} is not in the root lockfile`);
    dependencies[name] = version;
  }
  return { name: NAME, private: true, dependencies };
}

/** The image's lockfile: its package.json's packages and all they need, as the root lockfile holds them. */
export function imageLock(root: RootPackage, lock: Lockfile) {
  if (lock.lockfileVersion !== 3)
    throw new Error(`the root lockfile is version ${lock.lockfileVersion}, not 3`);
  const top = imagePackage(root, lock);
  // Each path reached, and whether only through optional dependencies.
  const reached = new Map<string, boolean>();
  const queue: [string, boolean][] = IMAGE_PACKAGES.map((name) => [`node_modules/${name}`, false]);
  while (queue.length > 0) {
    const [at, optional] = queue.shift() ?? ['', false];
    const known = reached.get(at);
    if (known !== undefined && (known === false || optional)) continue;
    reached.set(at, optional);
    const entry = lock.packages[at];
    if (entry === undefined) throw new Error(`${at} is not in the root lockfile`);
    const edges: [Readonly<Record<string, string>> | undefined, boolean][] = [
      [entry.dependencies, optional],
      [entry.peerDependencies, optional],
      [entry.optionalDependencies, true],
    ];
    for (const [names, viaOptional] of edges)
      for (const name of Object.keys(names ?? {})) {
        const found = resolve(lock, at, name);
        if (found !== undefined) queue.push([found, viaOptional]);
        else if (!viaOptional && names !== entry.peerDependencies)
          throw new Error(`${at} needs ${name}, which the root lockfile does not hold`);
      }
  }
  const packages: Record<string, unknown> = {
    '': { name: NAME, dependencies: top.dependencies },
  };
  for (const at of [...reached.keys()].sort()) {
    const {
      dev: _dev,
      devOptional: _devOptional,
      optional: _optional,
      peer: _peer,
      ...entry
    } = lock.packages[at] ?? {};
    packages[at] = reached.get(at) === true ? { ...entry, optional: true } : entry;
  }
  return { name: NAME, lockfileVersion: 3, requires: true, packages };
}

/** A file's text as npm writes JSON: two spaces, a final newline. */
export const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

if (isEntry(import.meta.url)) {
  const root = path.join(import.meta.dirname, '../..');
  const read = (file: string): unknown => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
  const rootPackage = read('package.json') as RootPackage;
  const rootLock = read('package-lock.json') as Lockfile;
  const image = path.join(root, 'deploy/analysis-node');
  writeFileSync(path.join(image, 'package.json'), json(imagePackage(rootPackage, rootLock)));
  const lock = imageLock(rootPackage, rootLock);
  writeFileSync(path.join(image, 'package-lock.json'), json(lock));
  console.log(`${Object.keys(lock.packages).length - 1} packages -> deploy/analysis-node/`);
}
