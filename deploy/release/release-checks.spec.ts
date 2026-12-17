// @vitest-environment node
//
// deploy/release/release-checks.sh (spec 035 T029): the checks run against a
// server after its switch, from a tree of the commit, in Playwright's image. docker
// is a stand-in on PATH that logs what it was asked to run; git is git, in a
// repository here standing for the job's workspace.
import { execFileSync, spawnSync } from 'node:child_process';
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
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, 'release-checks.sh');
const scratch = mkdtempSync(join(tmpdir(), 'release-checks-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const bin = join(scratch, 'bin');
mkdirSync(bin);
// docker: logs its arguments one per line, then a blank line; for a test run it
// leaves the reports a run would, and exits STUB_CODE.
writeFileSync(
  join(bin, 'docker'),
  `#!/bin/bash
printf '%s\\n' "$@" '' >>"$STUB_CALLS"
for arg in "$@"; do
  case "$arg" in *:/work) tree="\${arg%:/work}" ;; esac
done
case "$*" in *'playwright test'*) mkdir -p "$tree/playwright-report" && touch "$tree/playwright-report/index.html" ;; esac
case "$*" in *e2e/release/external-links.spec.ts*) mkdir -p "$tree/external-link-report" ;; esac
# With STUB_NODE (a version), run the container's node check as given, with a
# node that reports that version, and exit as it does.
if [ -n "\${STUB_NODE:-}" ]; then
  while [ "$#" -gt 0 ] && [[ $1 != *playwright:v* ]]; do shift; done
  shift
  if [ "$1" = bash ] && [ "$2" = -c ]; then
    mkdir -p "$STUB_DIR/node-bin"
    printf '#!/bin/bash\\necho %s\\n' "$STUB_NODE" >"$STUB_DIR/node-bin/node"
    chmod +x "$STUB_DIR/node-bin/node"
    # The node check, then the command it guards, which the fake node stands for.
    PATH="$STUB_DIR/node-bin:$PATH" bash -c "$3" || exit
  fi
fi
exit "\${STUB_CODE:-0}"
`
);
chmodSync(join(bin, 'docker'), 0o755);

const IMAGE = 'registry.example/playwright:v1.65.1-resolute';
const workspace = join(scratch, 'workspace');
mkdirSync(join(workspace, 'e2e/release'), { recursive: true });
mkdirSync(join(workspace, '.github/workflows'), { recursive: true });
for (const spec of ['content-currency', 'external-links', 'new-doi']) {
  writeFileSync(join(workspace, `e2e/release/${spec}.spec.ts`), '\n');
}
writeFileSync(join(workspace, '.nvmrc'), '24\n');
writeFileSync(
  join(workspace, '.github/workflows/release-verification.yml'),
  `jobs:\n  verify:\n    container:\n      image: ${IMAGE}\n`
);
// Never the caller's environment: inside a worktree's pre-push hook git exports
// GIT_DIR and the like, and a git run with them would commit to, and reset, the
// repository being pushed rather than the one made here.
const git = (...args: string[]) =>
  execFileSync('git', args, {
    cwd: workspace,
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
git('init', '--quiet', '--initial-branch=main');
git('add', '.');
git('commit', '--quiet', '-m', 'release');
const commit = git('rev-parse', 'HEAD');
// Two commits beside it, one with no release-verification workflow and one whose
// .nvmrc names no version; main stays at the first.
git('rm', '--quiet', '.github/workflows/release-verification.yml');
git('commit', '--quiet', '-m', 'no workflow');
const noWorkflow = git('rev-parse', 'HEAD');
git('checkout', '--quiet', commit, '--', '.');
writeFileSync(join(workspace, '.nvmrc'), 'lts/latest\n');
git('commit', '--quiet', '-am', 'no version');
const noVersion = git('rev-parse', 'HEAD');
git('reset', '--quiet', '--hard', commit);

let runs = 0;
function run(args: string[], env: Record<string, string> = {}) {
  const dir = join(scratch, `run-${++runs}`);
  mkdirSync(dir);
  const calls = join(dir, 'calls.log');
  const result = spawnSync('bash', [SCRIPT, ...args], {
    cwd: workspace,
    encoding: 'utf8',
    timeout: 30_000,
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: scratch,
      SITE: 'dev.example 203.0.113.7',
      WORK: join(dir, 'work'),
      TARGET: 'dev',
      STUB_CALLS: calls,
      STUB_DIR: dir,
      ...env,
    },
  });
  const runsOf = existsSync(calls)
    ? readFileSync(calls, 'utf8')
        .split('\n\n')
        .filter(Boolean)
        .map((one) => one.split('\n'))
    : [];
  return {
    code: result.status,
    out: result.stdout,
    err: result.stderr,
    runs: runsOf,
    work: join(dir, 'work'),
  };
}

describe('release-checks.sh', () => {
  it('runs the smoke tests from the commit, at the origin under the site name', () => {
    const { code, err, runs: asked } = run(['smoke', '99', commit]);
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(asked).toHaveLength(1);
    const args = asked[0] ?? [];
    const command = args.slice(args.indexOf(IMAGE) + 1);
    expect(command[0]).toBe('bash');
    // The image's node checked against the repository's, then the smoke tests.
    expect(command[2]).toMatch(/-ge 24 \].*exec node tools\/release-check\/smoke\.ts "\$@"$/);
    expect(command.slice(3)).toEqual([
      'checks',
      '--base',
      'https://dev.example',
      '--release',
      '99',
      '--target',
      'dev',
    ]);
    expect(args).toContain('SITE_ADDRESS=203.0.113.7');
  });

  // smoke.ts's checks differ by server (ReactomeGSA's four calls are dev's alone;
  // only the release server's problems gate), and its own default is production:
  // the caller names the server, and nothing is defaulted on the way (T073).
  it('runs the smoke tests as the server its caller names', () => {
    for (const target of ['dev', 'production', 'release-server']) {
      const { code, runs: asked } = run(['smoke', '99', commit], { TARGET: target });
      expect(code, target).toBe(0);
      expect((asked[0] ?? []).slice(-2), target).toEqual(['--target', target]);
    }
  });

  it('gates on every release check but the external-link report', () => {
    const { code, runs: asked, work } = run(['suite', '99', commit]);
    expect(code).toBe(0);
    const args = asked[0] ?? [];
    const specs = args.filter((arg) => arg.startsWith('e2e/release/'));
    expect(specs).toEqual(['e2e/release/content-currency.spec.ts', 'e2e/release/new-doi.spec.ts']);
    // As the job's own user, home in the container, as CI, the reports out.
    for (const part of ['--user', 'HOME=/tmp', 'CI=1', '--ipc=host']) expect(args).toContain(part);
    expect(args.some((arg) => arg.endsWith('/suite:/out'))).toBe(true);
    expect(args.join(' ')).toContain('npx playwright test --project=release');
    // The image's node checked against the repository's first.
    expect(args.join(' ')).toMatch(/-ge 24 \]/);
    expect(existsSync(join(work, 'suite/external-link-report'))).toBe(false);
    expect(args).toContain('E2E_BASE_URL=https://dev.example');
    expect(args).toContain('E2E_SITE_ADDRESS=203.0.113.7');
    expect(existsSync(join(work, 'suite/playwright-report/index.html'))).toBe(true);
    expect(existsSync(join(work, 'tree/playwright-report'))).toBe(false);
  });

  // TARGET is the smoke tests' alone: the Jenkinsfile runs the suite and the
  // external-link report without one, and they must still run.
  it('runs the suite and the external-link report with no TARGET', () => {
    for (const mode of ['suite', 'external-links']) {
      const { code, runs: asked } = run([mode, '99', commit], { TARGET: '' });
      expect(code, mode).toBe(0);
      expect(asked, mode).toHaveLength(1);
    }
  });

  it('runs the external-link report alone', () => {
    const { runs: asked, work } = run(['external-links', '99', commit]);
    const specs = (asked[0] ?? []).filter((arg) => arg.startsWith('e2e/release/'));
    expect(specs).toEqual(['e2e/release/external-links.spec.ts']);
    expect(existsSync(join(work, 'external-links/external-link-report'))).toBe(true);
  });

  it("exits with the checks' own code, keeping their reports", () => {
    const { code, work } = run(['suite', '99', commit], { STUB_CODE: '1' });
    expect(code).toBe(1);
    expect(existsSync(join(work, 'suite/playwright-report/index.html'))).toBe(true);
  });

  it('makes the tree again when its folder is not the worktree', () => {
    // Inside the job's checkout, as the job's own folder is: git, asked about the
    // empty folder, answers for the checkout, whose HEAD is the commit.
    const dir = join(workspace, 'release-run');
    mkdirSync(join(dir, 'work/tree'), { recursive: true });
    const { code, runs: asked } = run(['smoke', '99', commit], { WORK: join(dir, 'work') });
    expect(code).toBe(0);
    expect(asked).toHaveLength(1);
    expect(existsSync(join(dir, 'work/tree/.git'))).toBe(true);
  });

  it('refuses a commit with no workflow naming the image, or no node version, running nothing', () => {
    const workflow = run(['smoke', '99', noWorkflow]);
    expect(workflow.code).toBe(1);
    expect(workflow.err).toContain('no release-verification workflow');
    expect(workflow.runs).toEqual([]);
    const version = run(['smoke', '99', noVersion]);
    expect(version.code).toBe(1);
    expect(version.err).toContain('names no node version');
    expect(version.runs).toEqual([]);
  });

  it("stops when the image's node is older than the repository's", () => {
    const old = run(['smoke', '99', commit], { STUB_NODE: '22' });
    expect(old.code).toBe(1);
    expect(old.err).toContain("the image's node is 22, the repository's 24");
    const current = run(['smoke', '99', commit], { STUB_NODE: '26' });
    expect(current.code).toBe(0);
  });

  it('refuses what it is not given right, running nothing', () => {
    for (const [args, env] of [
      [['lint', '99', commit], {}],
      [['suite', '099', commit], {}],
      [['suite', '99', 'main'], {}],
      [['suite', '99', commit], { SITE: 'dev.example' }],
      [['suite', '99', commit], { SITE: 'dev.example not-an-address' }],
      [['suite', '99', commit], { SITE: 'dev.example 203.0.113.7 more' }],
      [['suite', '99', commit], { SITE: 'https://dev.example/ 203.0.113.7' }],
      [['suite', '99', commit], { SITE: 'dev.example 203.0.113.256' }],
      [['suite', '99', commit], { SITE: 'dev.example 2001:db8::7' }],
      [['suite', '99', commit], { SITE: 'dev.example cafe' }],
      [['smoke', '99', commit], { TARGET: '' }],
      [['smoke', '99', commit], { TARGET: 'staging' }],
      [['smoke', '99', commit], { TARGET: 'dev production' }],
    ] as [string[], Record<string, string>][]) {
      const { code, runs: asked } = run(args, env);
      expect(code, `${args.join(' ')} ${JSON.stringify(env)}`).toBe(2);
      expect(asked).toEqual([]);
    }
  });
});
