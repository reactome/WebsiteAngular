// @vitest-environment node
//
// deploy/release/check-release.sh (spec 035 T023): the Check stage's checks. It
// runs here in a checkout whose `origin` is a bare repository with a `main` and a
// pull request's head, with docker and curl as stand-ins on PATH (the registry a
// list, the download site a switch).
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, 'check-release.sh');
const scratch = mkdtempSync(join(tmpdir(), 'check-release-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const bin = join(scratch, 'bin');
mkdirSync(bin);

const stub = (name: string, body: string) => {
  writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`);
  chmodSync(join(bin, name), 0o755);
};
// docker: `manifest inspect <registry>/<name>:<tag>`, published unless listed missing.
stub(
  'docker',
  `printf 'docker %s\\n' "$*" >>"$STUB_CALLS"
ref="\${@: -1}"; name="\${ref##*/}"; name="\${name%%:*}"
case " \${STUB_UNPUBLISHED:-} " in *" $name "*) echo "no such manifest" >&2; exit 1 ;; esac
# The registry turning the caller away the first STUB_BUSY times it is asked.
if [ -n "\${STUB_BUSY:-}" ]; then
  n=$(cat "$STUB_CALLS.busy" 2>/dev/null || echo 0)
  if [ "$n" -lt "$STUB_BUSY" ]; then echo $((n + 1)) >"$STUB_CALLS.busy"; echo "toomanyrequests: Rate exceeded" >&2; exit 1; fi
fi
exit 0`
);
// sleep: the waits between asking a busy registry again, recorded, not slept.
stub('sleep', `printf 'sleep %s\\n' "$*" >>"$STUB_CALLS"`);
// curl: the download site has the release's folder unless STUB_NO_DOWNLOAD is set.
stub(
  'curl',
  `printf 'curl %s\\n' "$*" >>"$STUB_CALLS"
[ -z "\${STUB_NO_DOWNLOAD:-}" ]`
);

/** A checkout and its origin: main at a commit naming release 99, and a PR's head. */
const origin = join(scratch, 'origin.git');
const checkout = join(scratch, 'checkout');
// Never the caller's environment: inside a worktree's pre-push hook git exports
// GIT_DIR and the like, and a git run with them acts on the repository being
// pushed, not on the ones made here (an `init --bare` once made it bare).
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: '/usr/bin:/bin',
      HOME: scratch,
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
      REGISTRY: 'registry.example/reactome',
      APPROVERS: 'release-approvers',
      STUB_CALLS: calls,
      ...env,
    },
  });
  return {
    code: result.status,
    out: result.stdout,
    err: result.stderr,
    calls: readFileSync(calls, 'utf8'),
  };
}
describe('check-release.sh', () => {
  it('checks everything', () => {
    const { code, out, err, calls } = run(['99', onMain]);
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(out).toContain('check: ok');
    for (const name of ['render', 'content-node', 'nginx-candidate', 'nginx-production']) {
      expect(calls).toContain(
        `docker manifest inspect registry.example/reactome/${name}:${onMain}`
      );
    }
    expect(calls).toContain('https://download.reactome.org/99/ReactomePathways.txt');
  });

  it('checks the same for production staged ahead (ACTION=stage-production)', () => {
    const { code, out } = run(['99', onMain], { ACTION: 'stage-production' });
    expect(code).toBe(0);
    expect(out).toContain('check: ok');
  });

  it("refuses a commit only on a pull request's head", () => {
    const { code, err, calls } = run(['99', prOnly]);
    expect(code).toBe(1);
    expect(err).toContain("is not on main's history");
    expect(calls).toBe('');
  });

  it('refuses a commit whose compose file names another graph', () => {
    const { code, err } = run(['99', naming98]);
    expect(code).toBe(1);
    expect(err).toContain('names graph release 98, not 99');
  });

  it('refuses an image not published at the commit', () => {
    const { code, err } = run(['99', onMain], { STUB_UNPUBLISHED: 'nginx-production' });
    expect(code).toBe(1);
    expect(err).toContain(`image nginx-production is not published at ${onMain}`);
  });

  // The public registry turns anonymous callers away when asked too often; that
  // is not an image missing, and once read as one, it failed 2 of 4 real runs.
  it('asks a busy registry again, and passes once it answers', () => {
    const { code, out, calls: asked } = run(['99', onMain], { STUB_BUSY: '2' });
    expect(code, out).toBe(0);
    expect(out).toContain('the registry is busy');
    expect(asked.split('\n').filter((line) => line.startsWith('sleep '))).toEqual([
      'sleep 5',
      'sleep 15',
    ]);
  });

  it('refuses when the registry stays busy, and never waits on a missing image', () => {
    const busy = run(['99', onMain], { STUB_BUSY: '99' });
    expect(busy.code).toBe(1);
    expect(busy.calls.split('\n').filter((line) => line.startsWith('sleep '))).toHaveLength(4);
    const missing = run(['99', onMain], { STUB_UNPUBLISHED: 'nginx-production' });
    expect(missing.calls).not.toContain('sleep ');
  });

  it('refuses a release the download site has not published', () => {
    const { code, err } = run(['99', onMain], { STUB_NO_DOWNLOAD: '1' });
    expect(code).toBe(1);
    expect(err).toContain('the download site has no release 99 folder');
  });

  it('refuses bad parameters and other actions before anything is asked', () => {
    for (const [args, env] of [
      [['099', onMain], {}],
      [['99', onMain.slice(1)], {}],
      [['99', onMain.toUpperCase()], {}],
      [['99', onMain, '7'], {}],
      [['99', onMain], { ACTION: 'cleanup-production' }],
      [['99', onMain], { ACTION: 'rollback-dev' }],
      [['99', onMain], { ACTION: 'deploy' }],
      [['99', onMain], { REGISTRY: 'reactome' }],
      [['99', onMain], { DOWNLOAD_SITE: 'http://download.example' }],
      // An empty approvers' group: the approval would be anyone's.
      [['99', onMain], { APPROVERS: '' }],
      [['99', onMain], { APPROVERS: ' , ' }],
    ] as [string[], Record<string, string>][]) {
      const { code, calls } = run(args, env);
      expect(code, `${args.join(' ')} ${JSON.stringify(env)}`).toBe(2);
      expect(calls).toBe('');
    }
  });
});
