// @vitest-environment node
//
// deploy/release/check-release.sh (spec 035 T023): the pipeline's Check stage. It
// runs here in a checkout whose `origin` is a bare repository with a `main` and a
// pull request's head, with aws, docker and curl as stand-ins on PATH (S3 a folder
// here, the registry a list, the download site a switch) and the real node
// running tools/release-check/manifest.ts.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { validate } from '../../tools/release-check/manifest.ts';

const SCRIPT = join(import.meta.dirname, 'check-release.sh');
const scratch = mkdtempSync(join(tmpdir(), 'check-release-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const bin = join(scratch, 'bin');
mkdirSync(bin);
const s3 = join(scratch, 's3');
const PREFIX = 'releases';
const BUCKET = 'bucket';

const stub = (name: string, body: string) => {
  writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`);
  chmodSync(join(bin, name), 0o755);
};
// aws: head-object prints the size, `s3 cp` reads from or writes to the folder.
stub(
  'aws',
  `printf 'aws %s\\n' "$*" >>"$STUB_CALLS"
if [ "$1 $2" = "s3api head-object" ]; then
  f="$STUB_S3/$4/$6"; [ -f "$f" ] || exit 254; stat -c %s "$f"; exit 0
fi
if [ "$1 $2" = "s3 cp" ]; then
  from="$4"; to="$5"
  if [ "$to" = - ]; then cat "$STUB_S3/\${from#s3://}"; exit; fi
  mkdir -p "$(dirname "$STUB_S3/\${to#s3://}")" && cp "$from" "$STUB_S3/\${to#s3://}"; exit
fi
exit 1`
);
// docker: `manifest inspect <registry>/<name>:<tag>`, published unless listed missing.
stub(
  'docker',
  `printf 'docker %s\\n' "$*" >>"$STUB_CALLS"
ref="\${@: -1}"; name="\${ref##*/}"; name="\${name%%:*}"
case " \${STUB_UNPUBLISHED:-} " in *" $name "*) exit 1 ;; esac
exit 0`
);
// curl: the download site has the release's folder unless STUB_NO_DOWNLOAD is set.
stub(
  'curl',
  `printf 'curl %s\\n' "$*" >>"$STUB_CALLS"
[ -z "\${STUB_NO_DOWNLOAD:-}" ]`
);

/** A checkout and its origin: main at a commit naming release 99, and a PR's head. */
const origin = join(scratch, 'origin.git');
const checkout = join(scratch, 'checkout');
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example',
    },
  }).trim();
const compose = (release: string) =>
  [
    'services:',
    '  render:',
    '    image: ${REGISTRY:-registry.invalid}/render:${IMAGE_TAG:-main}',
    '  graphdb:',
    `    image: reactome/graphdb_readonly:Release${release}`,
    '  content-node:',
    '    image: ${REGISTRY:-registry.invalid}/content-node:${IMAGE_TAG:-main}',
    '  nginx:',
    '    image: ${REGISTRY:-registry.invalid}/nginx-${NGINX_ENV:-dev}:${IMAGE_TAG:-main}',
    '',
  ].join('\n');
mkdirSync(checkout);
git(scratch, 'init', '--quiet', '--bare', '--initial-branch=main', origin);
git(checkout, 'init', '--quiet', '--initial-branch=main');
git(checkout, 'remote', 'add', 'origin', origin);
writeFileSync(join(checkout, 'docker-compose.yml'), compose('99'));
git(checkout, 'add', '.');
git(checkout, 'commit', '--quiet', '-m', 'release 99');
const onMain = git(checkout, 'rev-parse', 'HEAD');
writeFileSync(join(checkout, 'docker-compose.yml'), compose('98'));
git(checkout, 'commit', '--quiet', '-am', 'graph 98');
const naming98 = git(checkout, 'rev-parse', 'HEAD');
git(checkout, 'push', '--quiet', 'origin', 'main');
git(checkout, 'checkout', '--quiet', '-b', 'pr', onMain);
writeFileSync(join(checkout, 'extra'), 'x\n');
git(checkout, 'add', '.');
git(checkout, 'commit', '--quiet', '-m', 'a pull request');
const prOnly = git(checkout, 'rev-parse', 'HEAD');
git(checkout, 'push', '--quiet', 'origin', `pr:refs/pull/1/head`);
git(checkout, 'checkout', '--quiet', 'main');
git(checkout, 'branch', '--quiet', '-D', 'pr');

const FILES = {
  'solr-index': 'search/solr.tgz',
  'analysis-data': 'analysis/analysis.bin',
  'analysis-experiments': 'analysis/experiments.bin',
  'release-files': 'files/release.tar.gz',
};
const RELEASE_FILES = Object.entries(FILES)
  .map(([name, path]) => `${name}=${path}`)
  .join('\n');
function putFiles(release: string) {
  for (const [name, path] of Object.entries(FILES)) {
    const file = join(s3, BUCKET, PREFIX, release, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${name} of ${release}\n`);
  }
}
putFiles('99');

let runs = 0;
function run(args: string[], env: Record<string, string> = {}) {
  const dir = join(scratch, `run-${++runs}`);
  mkdirSync(dir);
  const calls = join(dir, 'calls.log');
  writeFileSync(calls, '');
  const result = spawnSync('bash', [SCRIPT, ...args], {
    cwd: checkout,
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: scratch,
      ACTION: 'release',
      S3_PREFIX: `s3://${BUCKET}/${PREFIX}`,
      RELEASE_FILES,
      REGISTRY: 'registry.example/reactome',
      WORK: join(dir, 'work'),
      STUB_CALLS: calls,
      STUB_S3: s3,
      ...env,
    },
  });
  return {
    code: result.status,
    out: result.stdout,
    err: result.stderr,
    calls: readFileSync(calls, 'utf8'),
    work: join(dir, 'work'),
  };
}
const manifestIn = (release: string, target: string) =>
  join(s3, BUCKET, PREFIX, release, 'website', `manifest-${target}.json`);

describe('check-release.sh', () => {
  it('checks everything and writes both manifests to S3', () => {
    const { code, out, err, calls } = run(['99', onMain, '7']);
    expect(err).not.toContain('failed');
    expect(code).toBe(0);
    expect(out).toContain('check: ok');
    for (const name of ['render', 'content-node', 'nginx-candidate', 'nginx-production']) {
      expect(calls).toContain(
        `docker manifest inspect registry.example/reactome/${name}:${onMain}`
      );
    }
    expect(calls).toContain('https://download.reactome.org/99/ReactomePathways.txt');
    for (const target of ['dev', 'production'] as const) {
      const text = readFileSync(manifestIn('99', target), 'utf8');
      const manifest = JSON.parse(text) as {
        imageTag: string;
        createdBy: string;
        files: { sha256: string; key: string }[];
      };
      expect(validate(manifest, { release: 99, target, prefix: PREFIX })).toEqual([]);
      expect(manifest.imageTag).toBe(target === 'dev' ? onMain : 'Release99');
      expect(manifest.createdBy).toBe('7');
      const solr = manifest.files.find((file) => file.key.endsWith('solr.tgz'));
      expect(solr?.sha256).toBe(createHash('sha256').update('solr-index of 99\n').digest('hex'));
    }
  });

  it("refuses a commit only on a pull request's head", () => {
    rmSync(manifestIn('99', 'dev'), { force: true });
    const { code, err } = run(['99', prOnly, '7']);
    expect(code).toBe(1);
    expect(err).toContain("is not on main's history");
    expect(existsSync(manifestIn('99', 'dev'))).toBe(false);
  });

  it('refuses a commit whose compose file names another graph', () => {
    const { code, err } = run(['99', naming98, '7']);
    expect(code).toBe(1);
    expect(err).toContain('names graph release 98, not 99');
  });

  it('refuses an image not published at the commit', () => {
    const { code, err } = run(['99', onMain, '7'], { STUB_UNPUBLISHED: 'nginx-production' });
    expect(code).toBe(1);
    expect(err).toContain(`image nginx-production is not published at ${onMain}`);
  });

  it('refuses a release the download site has not published', () => {
    const { code, err } = run(['99', onMain, '7'], { STUB_NO_DOWNLOAD: '1' });
    expect(code).toBe(1);
    expect(err).toContain('the download site has no release 99 folder');
  });

  it('refuses a file missing from S3, and files named wrongly', () => {
    const missing = run(['99', onMain, '7'], {
      RELEASE_FILES: RELEASE_FILES.replace('files/release.tar.gz', 'files/none.tar.gz'),
    });
    expect(missing.code).toBe(1);
    expect(missing.err).toContain('release-files is not in S3');
    for (const files of [
      RELEASE_FILES.replace('solr-index=search/solr.tgz', 'solr-index=../98/search/solr.tgz'),
      RELEASE_FILES.replace('solr-index=search/solr.tgz', 'solr-index=a b'),
      `${RELEASE_FILES}\nsolr-index=search/solr.tgz`,
      RELEASE_FILES.replace(/^solr-index=.*$/m, ''),
    ]) {
      const { code, calls } = run(['99', onMain, '7'], { RELEASE_FILES: files });
      expect(code, files).toBe(1);
      expect(calls, files).not.toContain('aws s3 cp');
    }
  });

  it('refuses bad parameters and other actions before anything is asked', () => {
    for (const [args, env] of [
      [['099', onMain, '7'], {}],
      [['99', onMain.slice(1), '7'], {}],
      [['99', onMain.toUpperCase(), '7'], {}],
      [['99', onMain, 'x'], {}],
      [['99', onMain, '7'], { ACTION: 'cleanup-production' }],
      [['99', onMain, '7'], { ACTION: 'deploy' }],
      [['99', onMain, '7'], { S3_PREFIX: 'bucket/releases' }],
      [['99', onMain, '7'], { REGISTRY: 'reactome' }],
    ] as [string[], Record<string, string>][]) {
      const { code, calls } = run(args, env);
      expect(code, `${args.join(' ')} ${JSON.stringify(env)}`).toBe(2);
      expect(calls).toBe('');
    }
  });
});
