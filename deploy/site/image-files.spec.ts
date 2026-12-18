// @vitest-environment node
//
// The site's image copies the server's files one by one (deploy/site/
// Dockerfile), not the repository. A module the server loads that the image
// lacks passes every test here and crashes the container at start with
// ERR_MODULE_NOT_FOUND: the head's structured data (specs/038 T019) did. So
// this walks what serve-prod.js loads, its requires and the TypeScript those
// import as values, and asks the Dockerfile's last stage to copy every local
// file of it to the same place under its working directory.
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, posix, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '../..');
const SERVER = 'projects/website-angular/src/scripts/serve-prod.js';

/** Where a local specifier names a file, trying Node's own extensions. */
const resolveFile = (from: string, spec: string): string => {
  const base = join(from, spec);
  for (const candidate of [base, `${base}.js`, `${base}.ts`]) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`${spec} (from ${from}) names no file`);
};

/**
 * The local files one module loads at run time: its `require`s (a relative
 * path, or `path.join(ROOT, '…')` from the repository's top) and its value
 * imports. An `import type`, and `export type … from`, Node strips.
 */
const loadsOf = (file: string): string[] => {
  const text = readFileSync(file, 'utf8');
  const here = dirname(file);
  const found: string[] = [];
  for (const m of text.matchAll(/require\(\s*(['"])(\.{1,2}\/[^'"]+)\1\s*\)/g)) {
    found.push(resolveFile(here, m[2]));
  }
  for (const m of text.matchAll(
    /require\(\s*path\.join\(\s*ROOT\s*,\s*(['"])([^'"]+)\1\s*\)\s*\)/g
  )) {
    found.push(resolveFile(ROOT, m[2]));
  }
  for (const m of text.matchAll(
    /^\s*(?:import|export)\s+(type\s+)?(?:[^'";]*?\s+from\s+)?(['"])(\.{1,2}\/[^'"]+)\2/gm
  )) {
    if (!m[1]) found.push(resolveFile(here, m[3]));
  }
  return found;
};

/** Every local file the server loads, repository-relative. */
const serverFiles = (start: string = join(ROOT, SERVER)): string[] => {
  const seen = new Set<string>();
  const walk = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const next of loadsOf(file)) walk(next);
  };
  walk(start);
  return [...seen].map((f) => relative(ROOT, f).split('\\').join('/')).sort();
};

/**
 * The repository's files the Dockerfile's last stage copies, at the place
 * each lands relative to the stage's working directory. A copy from another
 * stage is the build's output, not a repository file.
 */
const copiedFiles = (dockerfile: string): Map<string, string> => {
  const lines = dockerfile.replace(/\\\n/g, ' ').split('\n');
  const stages = lines.flatMap((l, i) => (/^FROM\s/i.test(l) ? [i] : []));
  const last = stages[stages.length - 1] ?? 0;
  const copied = new Map<string, string>();
  for (const line of lines.slice(last)) {
    const m = /^COPY\s+(.*)$/i.exec(line.trim());
    if (!m || /--from=/.test(m[1])) continue;
    const words = m[1].split(/\s+/).filter((w) => w && !w.startsWith('--'));
    const dest = words.pop() ?? '';
    for (const source of words) {
      const target = dest.endsWith('/') ? posix.join(dest, basename(source)) : dest;
      copied.set(source, posix.normalize(target));
    }
  }
  return copied;
};

const DOCKERFILE = readFileSync(join(ROOT, 'deploy/site/Dockerfile'), 'utf8');

describe("the site's image holds every file its server loads", () => {
  it('walks the server into the head and what the head imports', () => {
    const files = serverFiles();
    expect(files).toContain('tools/site-head/head.ts');
    expect(files).toContain('projects/website-angular/src/utils/structured-data.ts');
    // Types alone, which Node strips: not a file the image needs.
    expect(files).not.toContain('projects/contract/routes.ts');
  });

  it('copies each, to its own path under the working directory', () => {
    const copied = copiedFiles(DOCKERFILE);
    const missing = serverFiles().filter((file) => copied.get(file) !== file);
    expect(missing).toEqual([]);
  });

  it('reads a missing COPY as missing', () => {
    const without = DOCKERFILE.replace(/^COPY tools\/site-head\/.*$/m, '');
    const copied = copiedFiles(without);
    expect(copied.get('tools/site-head/head.ts')).toBeUndefined();
    expect(copied.get(SERVER)).toBe(SERVER);
  });
});

describe("the site's image's run-time packages", () => {
  it('come from the lockfile, with no install scripts run', () => {
    const last = DOCKERFILE.slice(DOCKERFILE.lastIndexOf('\nFROM '));
    expect(last).toMatch(/^COPY package-lock\.json /m);
    expect(last).toMatch(/npm ci --omit=dev --ignore-scripts /);
    expect(last).not.toMatch(/npm install/);
  });
});
