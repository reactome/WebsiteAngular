// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  FILE_NAMES,
  type Expected,
  type Listed,
  type Manifest,
  validate,
  write,
} from './manifest.ts';

/**
 * The release manifest (specs/035 T006, contracts/release-manifest.md): what
 * the pipeline writes, and what a server refuses before fetching anything.
 * Placeholders only: the prefix is not the release's real place.
 */
const PREFIX = 'releases.example/website';
const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const DEV: Expected = { release: 99, target: 'dev', prefix: PREFIX };
const PRODUCTION: Expected = { release: 99, target: 'production', prefix: PREFIX };

const KEYS = {
  'solr-index': `${PREFIX}/99/solr/index.tgz`,
  'analysis-data': `${PREFIX}/99/analysis/analysis.bin`,
  'analysis-experiments': `${PREFIX}/99/analysis/experiments.bin`,
  'release-files': `${PREFIX}/99/website/files.tgz`,
};
const LISTING: Listed[] = Object.values(KEYS).map((key, index) => ({
  key,
  bytes: 1000 + index,
  sha256: String(index).repeat(64),
}));

function written(expected: Expected = DEV): Manifest {
  const result = write({
    ...expected,
    commit: COMMIT,
    keys: KEYS,
    listing: LISTING,
    createdBy: '42',
  });
  if (!('manifest' in result)) throw new Error(result.problems.join('\n'));
  return result.manifest;
}

/** A copy of a written manifest, changed by `change`, as plain JSON. */
function changed(change: (manifest: Record<string, unknown>) => void): unknown {
  const copy = JSON.parse(JSON.stringify(written())) as Record<string, unknown>;
  change(copy);
  return copy;
}
const filesOf = (manifest: Record<string, unknown>) =>
  manifest['files'] as Record<string, unknown>[];

describe('writing a manifest', () => {
  it('names each file once, with its size and SHA-256 from the listing', () => {
    const manifest = written();
    expect(manifest).toEqual({
      schema: 1,
      release: 99,
      target: 'dev',
      commit: COMMIT,
      imageTag: COMMIT,
      files: FILE_NAMES.map((name, index) => ({
        name,
        key: KEYS[name],
        bytes: 1000 + index,
        sha256: String(index).repeat(64),
      })),
      createdBy: '42',
    });
    expect(validate(manifest, DEV)).toEqual([]);
  });

  it("gives production the release's tag, and dev the commit", () => {
    expect(written(PRODUCTION).imageTag).toBe('Release99');
    expect(written(DEV).imageTag).toBe(COMMIT);
    const production = written(PRODUCTION);
    // The two differ only in the target and the tag.
    expect({ ...production, target: 'dev', imageTag: COMMIT }).toEqual(written(DEV));
  });

  it('refuses a file the listing lacks, and a tag that is not the target’s', () => {
    const missing = write({
      ...DEV,
      commit: COMMIT,
      keys: KEYS,
      listing: LISTING.slice(1),
      createdBy: '42',
    });
    expect(missing).toEqual({
      problems: [`solr-index: ${KEYS['solr-index']} is not in the listing`],
    });
    const tagged = write({
      ...PRODUCTION,
      commit: COMMIT,
      imageTag: COMMIT,
      keys: KEYS,
      listing: LISTING,
      createdBy: '42',
    });
    expect(tagged).toEqual({ problems: [`imageTag is ${COMMIT}, not Release99`] });
  });

  it('refuses a key outside the release, as a server would', () => {
    const result = write({
      ...DEV,
      commit: COMMIT,
      keys: { ...KEYS, 'release-files': `${PREFIX}/98/website/files.tgz` },
      listing: [
        ...LISTING,
        { key: `${PREFIX}/98/website/files.tgz`, bytes: 1, sha256: 'a'.repeat(64) },
      ],
      createdBy: '42',
    });
    expect('problems' in result && result.problems).toEqual([
      `files[3]: key is not under the release's prefix (${PREFIX}/99/)`,
    ]);
  });
});

describe('a server reading a manifest', () => {
  it('takes the one the pipeline wrote', () => {
    expect(validate(JSON.parse(JSON.stringify(written())), DEV)).toEqual([]);
  });

  it("refuses a key outside the release's prefix", () => {
    const cases = [
      `${PREFIX}/98/solr/index.tgz`, // another release
      `${PREFIX}/990/solr/index.tgz`, // a release whose number starts the same
      `other/${PREFIX}/99/solr/index.tgz`,
      `${PREFIX}/99/`, // the folder itself
      `${PREFIX}/99/../98/solr/index.tgz`,
      `${PREFIX}/99//index.tgz`,
      `${PREFIX}/99/solr/index tgz`,
      `${PREFIX}/99/solr/$(id)`,
      `${PREFIX}/99/solr/a;b`,
      `${PREFIX}/99/solr/-rf`,
      `${PREFIX}/99/solr/x\u200btgz`, // invisible
      `${PREFIX}/99/solr/\u202egzt.x`, // right-to-left override
      `${PREFIX}/99/..\u2215..\u2215x`, // a slash's look-alike
      `${PREFIX}/99/%2e%2e/x`,
    ];
    for (const key of cases) {
      const manifest = changed((copy) => {
        const [first] = filesOf(copy);
        if (first) first['key'] = key;
      });
      expect(validate(manifest, DEV), key).toHaveLength(1);
      expect(validate(manifest, DEV)[0], key).toMatch(/^files\[0\]: key /);
    }
  });

  it('refuses one key for two files, and takes a prefix written with its slash', () => {
    const shared = changed((copy) => {
      const files = filesOf(copy);
      const [, data, experiments] = files;
      if (data && experiments) experiments['key'] = data['key'];
    });
    expect(validate(shared, DEV)).toEqual(['files[2]: key named twice']);
    expect(validate(written(), { ...DEV, prefix: `${PREFIX}/` })).toEqual([]);
  });

  it('refuses an extra field, in the manifest or in a file', () => {
    expect(
      validate(
        changed((copy) => (copy['url'] = 'https://x.example/')),
        DEV
      )
    ).toEqual(['the manifest: unknown field url']);
    const extra = changed((copy) => {
      const [first] = filesOf(copy);
      if (first) first['url'] = 'https://x.example/';
    });
    expect(validate(extra, DEV)).toEqual(['files[0]: unknown field url']);
  });

  it('refuses a missing field', () => {
    expect(
      validate(
        changed((copy) => delete copy['commit']),
        DEV
      )
    ).toContain('the manifest: no commit');
    const missing = changed((copy) => {
      const [first] = filesOf(copy);
      if (first) delete first['sha256'];
    });
    expect(validate(missing, DEV)).toEqual(['files[0]: no sha256']);
  });

  it('refuses a second solr-index, and a name outside the list', () => {
    const twice = changed((copy) => {
      const files = filesOf(copy);
      const first = files[0];
      if (first) files.push({ ...first });
    });
    expect(validate(twice, DEV)).toEqual([
      'files[4]: key named twice',
      'files: solr-index 2 times',
    ]);
    const renamed = changed((copy) => {
      const [first] = filesOf(copy);
      if (first) first['name'] = 'shell';
    });
    expect(validate(renamed, DEV)).toEqual([
      'files[0]: unknown name shell',
      'files: no solr-index',
    ]);
  });

  it('refuses another release, another target, or a tag not theirs', () => {
    expect(validate(written(), { ...DEV, release: 100 })).toContain('release is 99, not 100');
    expect(validate(written(), PRODUCTION)).toEqual([
      'target is dev, not production',
      `imageTag is ${COMMIT}, not Release99`,
    ]);
    expect(
      validate(
        changed((copy) => (copy['imageTag'] = 'main')),
        DEV
      )
    ).toEqual([`imageTag is main, not ${COMMIT}`]);
  });

  it('refuses fields of the wrong form', () => {
    const cases: [string, unknown, RegExp][] = [
      ['schema', 2, /^schema is not 1$/],
      ['release', '99', /^release is not a release number$/],
      ['commit', COMMIT.toUpperCase(), /^commit is not 40/],
      ['createdBy', 'A Person', /^createdBy is not a run number$/],
      ['files', {}, /^files is not a list$/],
    ];
    for (const [field, value, problem] of cases) {
      const problems = validate(
        changed((copy) => (copy[field] = value)),
        DEV
      );
      expect(
        problems.some((p) => problem.test(p)),
        `${field}: ${problems.join('; ')}`
      ).toBe(true);
    }
    const sizes = changed((copy) => {
      const [first, second] = filesOf(copy);
      if (first) first['bytes'] = -1;
      if (second) second['sha256'] = 'A'.repeat(64);
    });
    expect(validate(sizes, DEV)).toEqual([
      'files[0]: bytes is not a positive whole number',
      'files[1]: sha256 is not 64 lower-case hex characters',
    ]);
  });

  it('refuses what is not a manifest, and checks nothing without a prefix', () => {
    expect(validate([], DEV)).toEqual(['the manifest is not a JSON object']);
    expect(validate(written(), { ...DEV, prefix: '' })).toEqual([
      'no release prefix to check the keys against',
    ]);
  });
});

describe('the command line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'manifest-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const script = join(__dirname, 'manifest.ts');
  const node = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

  it('writes a manifest that validate takes, and refuses one for another target', () => {
    const listing = join(dir, 'listing.json');
    writeFileSync(listing, JSON.stringify(LISTING));
    const files = Object.entries(KEYS).flatMap(([name, key]) => ['--file', `${name}=${key}`]);
    const wrote = node(
      'write',
      ...['--release', '99', '--target', 'dev', '--commit', COMMIT, '--prefix', PREFIX],
      ...['--listing', listing, '--created-by', '42', ...files]
    );
    expect(wrote.status, wrote.stderr).toBe(0);
    const manifest = join(dir, 'manifest-dev.json');
    writeFileSync(manifest, wrote.stdout);
    const taken = node(
      'validate',
      manifest,
      '--release',
      '99',
      '--target',
      'dev',
      '--prefix',
      PREFIX
    );
    expect(taken.status, taken.stderr).toBe(0);
    const refused = node(
      'validate',
      manifest,
      ...['--release', '99', '--target', 'production', '--prefix', PREFIX]
    );
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/manifest: target is dev, not production/);
  });

  it('stops on a usage error, naming it', () => {
    const result = node('write', '--release', '99');
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/^manifest: /);
    const unknown = node('validate', 'm.json', '--release', '99', '--targt', 'dev');
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toMatch(/unknown option --targt/);
    const stray = node(
      'validate',
      ...['m.json', 'other.json', '--release', '99', '--target', 'dev', '--prefix', PREFIX]
    );
    expect(stray.status).toBe(2);
    // An option's value is never another option, and a bad release is a usage
    // error before the listing is read.
    expect(
      node('validate', 'm.json', '--release', '99', '--target', 'dev', '--prefix', '--release')
        .status
    ).toBe(2);
    const all = [
      ...['--target', 'dev', '--commit', COMMIT, '--prefix', PREFIX, '--created-by', '42'],
      ...['--listing', join(dir, 'none.json')],
      ...Object.entries(KEYS).flatMap(([name, key]) => ['--file', `${name}=${key}`]),
    ];
    const bad = node('write', '--release', '9x', ...all);
    expect(bad.status).toBe(2);
    expect(bad.stderr).toMatch(/--release 9x is not a release number/);
    const bare = node('write', '--file', 'solr-index');
    expect(bare.status).toBe(2);
    expect(bare.stderr).toMatch(/--file solr-index: not <name>=<key>/);
  });

  it('takes only the manifest as written, and prints what it checked', () => {
    const file = join(dir, 'manifest.json');
    const args = ['--release', '99', '--target', 'dev', '--prefix', PREFIX];
    const text = `${JSON.stringify(written(), null, 2)}\n`;
    writeFileSync(file, text);
    const taken = node('validate', file, ...args);
    expect(taken.status, taken.stderr).toBe(0);
    expect(taken.stdout).toBe(text);
    // Read alike by JSON.parse, but not by every reader.
    for (const variant of [
      text.replace('"release": 99', '"release": 99.0'),
      text.replace('"release": 99', '"release": 98,\n  "release": 99'),
      JSON.stringify(written()),
    ]) {
      writeFileSync(file, variant);
      const refused = node('validate', file, ...args);
      expect(refused.status, variant.slice(0, 80)).toBe(1);
      expect(refused.stderr).toMatch(/is not as written/);
      expect(refused.stdout).toBe('');
    }
  });
});

/**
 * The deploy script runs this file, taken alone from main, on the node of the
 * release's content-node image (deploy/release/deploy-release.sh): no package, no
 * node_modules, no other file of the repository beside it, and no loader. So it
 * must stay one file plain node runs by stripping its types, importing nothing but
 * Node's own modules.
 */
describe('the file the deploy script runs', () => {
  const script = join(__dirname, 'manifest.ts');
  const source = readFileSync(script, 'utf8');

  it("imports Node's own modules and nothing else", () => {
    // The whole text, comments too: a comment hides nothing from this, and a false
    // alarm in one is cheaper than a loader missed.
    const specifiers = [
      ...source.matchAll(/\bfrom\s*(['"])(.*?)\1/g),
      ...source.matchAll(/^\s*import\s*(['"])(.*?)\1/gm),
    ].map((match) => match[2]);
    expect(specifiers.length).toBeGreaterThan(0);
    expect(specifiers.filter((specifier) => !specifier?.startsWith('node:'))).toEqual([]);
    // Nor anything loaded at run time, by a builtin's way round included. A guard
    // against accidents, not a proof: the run below is the other half.
    expect(source).not.toMatch(
      /\bimport\s*\(|\brequire\b|\bcreateRequire\b|\bgetBuiltinModule\b|\bWorker\b|import\.meta\.resolve|node:(module|worker_threads|vm|child_process)\b/
    );
  });

  it('runs alone, on plain node, with no option and no other file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'manifest-alone-'));
    try {
      copyFileSync(script, join(dir, 'manifest.ts'));
      const file = join(dir, 'manifest.json');
      const text = `${JSON.stringify(written(), null, 2)}\n`;
      writeFileSync(file, text);
      const result = spawnSync(
        process.execPath,
        [
          join(dir, 'manifest.ts'),
          ...['validate', file, '--release', '99', '--target', 'dev', '--prefix', PREFIX],
        ],
        { cwd: dir, encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } }
      );
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toBe(text);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
