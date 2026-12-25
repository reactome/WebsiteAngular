// @vitest-environment node
//
// deploy/release/release-checks.sh (spec 035 T029): the checks run against a
// server after its switch, from a tree of the commit, in Playwright's image. docker
// is a stand-in on PATH that logs what it was asked to run; git is git, in a
// repository here standing for the job's workspace. Its analysis-replay mode
// (spec 040 T009) is also run for real once: with STUB_EXEC, docker runs the
// container's command on this host, the replay's own scripts among it.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, 'release-checks.sh');
const scratch = mkdtempSync(join(tmpdir(), 'release-checks-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const bin = join(scratch, 'bin');
mkdirSync(bin);
// docker: logs its arguments one per line, then a blank line; for a test run it
// leaves the reports a run would, and exits STUB_CODE (after STUB_SLEEP
// seconds, if given). `docker rm` is logged and does nothing else.
writeFileSync(
  join(bin, 'docker'),
  `#!/bin/bash
printf '%s\\n' "$@" '' >>"$STUB_CALLS"
[ "$1" = rm ] && exit 0
[ -z "\${STUB_SLEEP:-}" ] || sleep "$STUB_SLEEP"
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
# With STUB_EXEC, run the container's command here, in its working folder, and
# exit as it does: the folders it is given are mounted at their own paths.
if [ -n "\${STUB_EXEC:-}" ]; then
  while [ "$#" -gt 0 ] && [[ $1 != *playwright:v* ]]; do
    [ "$1" = --workdir ] && cd "$2"
    shift
  done
  shift
  exec "$@"
fi
exit "\${STUB_CODE:-0}"
`
);
chmodSync(join(bin, 'docker'), 0o755);

const IMAGE = 'registry.example/playwright:v1.65.1-resolute';
// The step's switch, as the script holds it (T050 changes it to gate).
const SWITCH = 'ANALYSIS_REPLAY_DIFFERENCES=report';
const workspace = join(scratch, 'workspace');
mkdirSync(join(workspace, 'e2e/release'), { recursive: true });
mkdirSync(join(workspace, '.github/workflows'), { recursive: true });
for (const spec of ['content-currency', 'external-links', 'new-doi']) {
  writeFileSync(join(workspace, `e2e/release/${spec}.spec.ts`), '\n');
}
writeFileSync(join(workspace, '.nvmrc'), '24\n');
// The replay harness, its two scripts and inputs the repository's own (linked),
// and a small golden file for release 99 only, of golden's own format.
const REPLAY = join(import.meta.dirname, '../../tools/analysis-gateway/replay');
const replayHere = join(workspace, 'tools/analysis-gateway/replay');
mkdirSync(join(replayHere, 'corpus/golden'), { recursive: true });
for (const name of ['replay.ts', 'fixture-server.ts', 'corpus/inputs', 'corpus/cases'])
  symlinkSync(join(REPLAY, name), join(replayHere, name));
copyFileSync(join(REPLAY, 'fixtures/demo.golden.tsv'), join(replayHere, 'corpus/golden/99.tsv'));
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
// Two more for analysis-replay: one whose golden for 99 is a link to another
// file, and one whose replay.ts is a stand-in. The stand-in logs its arguments
// to FAKE_LOG, then does as FAKE_CORPUS (the corpus run) or FAKE_EMPTY (the
// url-allowlist-empty run) say: 0, 1 or 2 (a report.json saying so, and that
// exit), crash (a throw at load, node's exit 1, no report), or lie (exit 1, its
// report.json saying 0).
git('reset', '--quiet', '--hard', commit);
copyFileSync(join(replayHere, 'corpus/golden/99.tsv'), join(replayHere, 'corpus/golden/98.tsv'));
rmSync(join(replayHere, 'corpus/golden/99.tsv'));
symlinkSync('98.tsv', join(replayHere, 'corpus/golden/99.tsv'));
git('add', '.');
git('commit', '--quiet', '-m', 'golden a link');
const linkedGolden = git('rev-parse', 'HEAD');
git('reset', '--quiet', '--hard', commit);
rmSync(join(replayHere, 'replay.ts'));
writeFileSync(
  join(replayHere, 'replay.ts'),
  `import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const out = args[args.indexOf('--out') + 1];
const how = process.env[args.includes('--only') ? 'FAKE_EMPTY' : 'FAKE_CORPUS'] || '0';
appendFileSync(process.env.FAKE_LOG, JSON.stringify(args) + '\\n');
if (how === 'crash') throw new Error('crashed at load');
mkdirSync(out, { recursive: true });
const exit = how === 'lie' ? 0 : Number(how);
writeFileSync(out + '/report.json', JSON.stringify({ cases: [], exit }, null, 2) + '\\n');
process.exit(how === 'lie' ? 1 : exit);
`
);
git('add', '.');
git('commit', '--quiet', '-m', 'a stand-in replay');
const fakeReplay = git('rev-parse', 'HEAD');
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

// Release dumps as deploy/analysis-export writes them, for releases 99 and 100:
// one row of golden's demo case, its routes, nothing unplaced.
const dumps = join(scratch, 'dumps');
for (const release of ['99', '100']) {
  mkdirSync(join(dumps, release), { recursive: true });
  writeFileSync(
    join(dumps, release, 'stats.tsv'),
    'case\tstId\tresource\tn\tp_hex\tk\tentities\n' +
      'demo\tR-HSA-3656253\tTOTAL\t82\t0x1.fd831c1cdbed1p-11\t12\t12\n'
  );
  writeFileSync(join(dumps, release, 'unplaced.tsv'), 'case\tresource\tid\n');
  writeFileSync(
    join(dumps, release, 'routes.tsv'),
    'stId\troute\tllp\nR-HSA-3656253\tR-HSA-1430728/R-HSA-3656253\ttrue\n'
  );
}

/** A loopback port nothing listens on (taken, then given back). */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise<void>((done) => server.close(() => done()));
  return port;
}

/** Every setting analysis-replay needs, met; SITE, which it does not need, not given. */
const ANALYSIS_SETTINGS = {
  SITE: '',
  TARGET: '',
  ANALYSIS: 'http://127.0.0.1:18081 http://127.0.0.1:18082',
  ANALYSIS_EMPTY_ALLOWLIST: 'http://127.0.0.1:18083 http://127.0.0.1:18084',
  ANALYSIS_FIXTURE: '127.0.0.1:18085',
  ANALYSIS_DUMP: dumps,
  REPLAY_HUMAN_SECRET: 'test-only-secret',
};

/** The script with its switch set to `value`, as T050 would set it. */
function switched(value: string): string {
  const copy = join(scratch, `release-checks-${value}.sh`);
  const script = readFileSync(SCRIPT, 'utf8');
  expect(script).toContain(SWITCH);
  writeFileSync(copy, script.replace(SWITCH, `ANALYSIS_REPLAY_DIFFERENCES=${value}`));
  return copy;
}

/**
 * The container's command, what follows the image: `bash -c <script>` and the
 * script's arguments. The stub logs one line per line, so the script's lines,
 * up to its first argument (`analysis-replay`, its $0), are joined again.
 */
function commandOf(args: string[]): string[] {
  const command = args.slice(args.indexOf(IMAGE) + 1);
  const zero = command.indexOf('analysis-replay');
  return [...command.slice(0, 2), command.slice(2, zero).join('\n'), ...command.slice(zero)];
}

describe('release-checks.sh analysis-replay (spec 040 T009)', () => {
  it('runs the replay as T009 names it: golden, routes and dump from the release, the fixture, the case run alone', () => {
    const {
      code,
      err,
      runs: asked,
      work,
    } = run(['analysis-replay', '99', commit], ANALYSIS_SETTINGS);
    expect(err).toBe('');
    expect(code).toBe(0);
    // The run, then its container removed as the step ends (the trap).
    expect(asked.map((one) => one[0])).toEqual(['run', 'rm']);
    const args = asked[0] ?? [];
    const name = args[args.indexOf('--name') + 1] ?? '';
    expect(name).toMatch(
      new RegExp(`^release-checks-analysis-replay-${commit.slice(0, 12)}-\\d+$`)
    );
    expect(asked[1]).toEqual(['rm', '-f', name]);
    expect(args).toContain('--init');
    // The tree read-only, at its own path.
    const tree = realpathSync(join(work, 'tree'));
    expect(args).toContain(`${tree}:${tree}:ro`);
    // Host networking (the candidates listen on loopback alone), the secret by name only.
    expect(args).toContain('--network');
    expect(args[args.indexOf('--network') + 1]).toBe('host');
    expect(args[args.indexOf('REPLAY_HUMAN_SECRET') - 1]).toBe('--env');
    expect(args.join('\n')).not.toContain('test-only-secret');
    const [bash, flag, script = '', ...given] = commandOf(args);
    expect([bash, flag]).toEqual(['bash', '-c']);
    expect(given).toEqual([
      'analysis-replay',
      'tools/analysis-gateway/replay',
      'tools/analysis-gateway/replay/corpus/golden/99.tsv',
      join(dumps, '99'),
      join(work, 'analysis-replay'),
      '18085',
      'http://127.0.0.1:18081',
      'http://127.0.0.1:18082',
      'http://127.0.0.1:18083',
      'http://127.0.0.1:18084',
    ]);
    // The image's node checked first, its failure an error (2), never a difference (1).
    expect(script).toMatch(/^\( major=.*-ge 24 \].*\) \|\| exit 2; /);
    expect(script).toContain(
      'node "$replay/fixture-server.ts" --port "$port" --dir "$replay/corpus/inputs/"'
    );
    expect(script).toContain(
      'node "$replay/replay.ts" --a "$a" --b "$b" --golden "$golden" --routes "$dump/routes.tsv" --dump "$dump" \\\n  --fixture "$fixture" --except url-allowlist-empty'
    );
    expect(script).toContain(
      'node "$replay/replay.ts" --a "$empty_a" --b "$empty_b" --only url-allowlist-empty \\\n  --fixture "$fixture"'
    );
    // Each run bounds a request at the 60 s the step's outer timeout counts
    // with, given, never the replay's default taken on trust. Seen failing (the
    // periodic review of 25 Dec 2026): neither run gave --timeout.
    expect(script.match(/ --timeout 60000 /g)).toHaveLength(2);
    expect(readFileSync(SCRIPT, 'utf8')).toContain('limit=$(((requests * 2 + 2) * 60 + 300))');
    // The dump and the tree read-only, at their own paths.
    expect(args).toContain(`${join(dumps, '99')}:${join(dumps, '99')}:ro`);
    const step = readFileSync(join(work, 'analysis-replay/step.md'), 'utf8');
    expect(step).not.toContain('MISSING');
    expect(step).toContain(
      "not checked here: the candidates' outside-fetch allowlist names the fixture server at 127.0.0.1:18085 (spec 040 T040)"
    );
    expect(step).toMatch(/## Verdict\n\nno difference\n$/);
  });

  it('names every need missing in its report, and fails running nothing', () => {
    const {
      code,
      err,
      runs: asked,
      work,
    } = run(['analysis-replay', '99', commit], {
      SITE: '',
      TARGET: '',
    });
    expect(code).toBe(2);
    expect(asked).toEqual([]);
    const step = readFileSync(join(work, 'analysis-replay/step.md'), 'utf8');
    for (const need of [
      'ANALYSIS_DUMP',
      'ANALYSIS, the candidate and the other side',
      'ANALYSIS_FIXTURE',
      'ANALYSIS_EMPTY_ALLOWLIST',
      'REPLAY_HUMAN_SECRET',
    ]) {
      expect(step).toContain(`- MISSING: ${need}`);
      expect(err).toContain(`- MISSING: ${need}`);
    }
    expect(step).toContain("- met: release 99's own golden file in the commit");
    expect(step).toContain('nothing compared: 5 need(s) missing, nothing run');
    // Each file of the dump is a need of its own.
    const partial = join(scratch, 'partial-dump');
    mkdirSync(join(partial, '99'), { recursive: true });
    copyFileSync(join(dumps, '99/stats.tsv'), join(partial, '99/stats.tsv'));
    const dump = run(['analysis-replay', '99', commit], {
      ...ANALYSIS_SETTINGS,
      ANALYSIS_DUMP: partial,
    });
    expect(dump.code).toBe(2);
    expect(dump.runs).toEqual([]);
    expect(dump.err).toContain(
      "- MISSING: release 99's dump: unplaced.tsv in ANALYSIS_DUMP/99 (the replay's --dump)"
    );
    expect(dump.err).toContain(
      "- MISSING: release 99's dump: routes.tsv in ANALYSIS_DUMP/99 (the replay's --routes)"
    );
    expect(dump.err).toContain("- met: release 99's dump: stats.tsv");
  });

  // Golden for release 100 is made from Release100's data; until it is in the
  // commit, the step names it missing and runs nothing, never judging by 99's.
  it("never reads another release's golden file", () => {
    const { code, err, runs: asked } = run(['analysis-replay', '100', commit], ANALYSIS_SETTINGS);
    expect(code).toBe(2);
    expect(asked).toEqual([]);
    expect(err).toContain(
      "- MISSING: release 100's own golden file in the commit, tools/analysis-gateway/replay/corpus/golden/100.tsv"
    );
    expect(err).not.toContain('99.tsv');
  });

  it("reports the replay's differences, passing, while the switch is report (until T050)", () => {
    // The switch as committed: T050 changes it, and this test with it.
    expect(readFileSync(SCRIPT, 'utf8').split('\n')).toContain(SWITCH);
    const { code, out, work } = run(['analysis-replay', '99', commit], {
      ...ANALYSIS_SETTINGS,
      STUB_CODE: '1',
    });
    expect(code).toBe(0);
    expect(out).toContain(
      'differences, reported only: the step is not a gate until the analysis decision is applied (spec 040 T050)'
    );
    expect(readFileSync(join(work, 'analysis-replay/step.md'), 'utf8')).toContain(
      'Differences: report'
    );
  });

  it('fails on a difference once the switch is gate', () => {
    const gate = switched('gate');
    const one = spawnSync('bash', [gate, 'analysis-replay', '99', commit], {
      cwd: workspace,
      encoding: 'utf8',
      env: {
        PATH: `${bin}:/usr/bin:/bin`,
        HOME: scratch,
        WORK: join(scratch, 'gate-work'),
        STUB_CALLS: join(scratch, 'gate-calls.log'),
        STUB_DIR: scratch,
        STUB_CODE: '1',
        ...ANALYSIS_SETTINGS,
      },
    });
    expect(one.status).toBe(1);
    expect(one.stdout).toContain('analysis-replay: differences: the step fails');
    // A switch that is neither is refused, running nothing.
    const neither = spawnSync('bash', [switched('maybe'), 'analysis-replay', '99', commit], {
      cwd: workspace,
      encoding: 'utf8',
      env: {
        PATH: `${bin}:/usr/bin:/bin`,
        HOME: scratch,
        WORK: join(scratch, 'maybe-work'),
        ...ANALYSIS_SETTINGS,
      },
    });
    expect(neither.status).toBe(2);
    expect(neither.stderr).toContain('ANALYSIS_REPLAY_DIFFERENCES is not report or gate');
  });

  it('fails, gate or not, when the replay errs or compares nothing, or docker cannot run it', () => {
    for (const stub of ['2', '3', '125']) {
      const { code, out } = run(['analysis-replay', '99', commit], {
        ...ANALYSIS_SETTINGS,
        STUB_CODE: stub,
      });
      expect(code, stub).toBe(2);
      expect(out, stub).toContain(
        `nothing compared, or an error (exit ${stub}): the step fails, gate or not`
      );
    }
  });

  it("fails, never reported as a difference, when the image's node is too old", () => {
    const { code } = run(['analysis-replay', '99', commit], {
      ...ANALYSIS_SETTINGS,
      STUB_NODE: '22',
    });
    expect(code).toBe(2);
  });

  // The step run for real: the fixture server and the replay on this host,
  // every service the step names at a port nothing answers on.
  it('fails as nothing compared, exit 2, when the candidate does not answer', async () => {
    const [a, b, emptyA, emptyB, fixture] = await Promise.all(
      Array.from({ length: 5 }, () => freePort())
    );
    const { code, out, err, work } = run(['analysis-replay', '99', commit], {
      ...ANALYSIS_SETTINGS,
      PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
      STUB_EXEC: '1',
      ANALYSIS: `http://127.0.0.1:${a} http://127.0.0.1:${b}`,
      ANALYSIS_EMPTY_ALLOWLIST: `http://127.0.0.1:${emptyA} http://127.0.0.1:${emptyB}`,
      ANALYSIS_FIXTURE: `127.0.0.1:${fixture}`,
    });
    expect(err).not.toContain('fixture server did not start');
    expect(code).toBe(2);
    expect(out).toContain('analysis-replay: the corpus against golden, exit 2');
    expect(out).toContain('nothing compared, or an error (exit 2): the step fails, gate or not');
    // Every case sent, and none compared: the candidate did not answer.
    const report = JSON.parse(
      readFileSync(join(work, 'analysis-replay/corpus/report.json'), 'utf8')
    ) as { exit: number; cases: { id: string; verdict: string; compared: number }[] };
    expect(report.exit).toBe(2);
    expect(report.cases.length).toBeGreaterThan(40);
    expect(report.cases.every((c) => c.verdict === 'error' && c.compared === 0)).toBe(true);
    expect(report.cases.map((c) => c.id)).not.toContain('url-allowlist-empty');
    expect(readFileSync(join(work, 'analysis-replay/fixture.log'), 'utf8')).toContain(
      `fixture server on http://127.0.0.1:${fixture}`
    );
  }, 60_000);

  it('refuses settings given wrong, running nothing', () => {
    for (const env of [
      { ANALYSIS: 'http://127.0.0.1:18081' },
      { ANALYSIS: 'http://203.0.113.7:18081 http://127.0.0.1:18082' },
      { ANALYSIS: 'https://127.0.0.1:18081 http://127.0.0.1:18082' },
      { ANALYSIS: 'http://127.0.0.1:0 http://127.0.0.1:18082' },
      { ANALYSIS: 'http://127.0.0.1:65536 http://127.0.0.1:18082' },
      { ANALYSIS: 'http://127.0.0.1:18081/x http://127.0.0.1:18082' },
      { ANALYSIS_EMPTY_ALLOWLIST: 'http://localhost:18083 http://127.0.0.1:18084' },
      { ANALYSIS_FIXTURE: 'localhost:18085' },
      { ANALYSIS_FIXTURE: 'http://127.0.0.1:18085' },
      { ANALYSIS_DUMP: 'dumps' },
      { ANALYSIS_DUMP: `${dumps}:b` },
      // Settings that would let the step pass having tested nothing.
      { ANALYSIS: 'http://127.0.0.1:18081 http://127.0.0.1:18081' },
      { ANALYSIS_EMPTY_ALLOWLIST: 'http://127.0.0.1:18081 http://127.0.0.1:18082' },
      { ANALYSIS_EMPTY_ALLOWLIST: 'http://127.0.0.1:18083 http://127.0.0.1:18081' },
      { ANALYSIS_EMPTY_ALLOWLIST: 'http://127.0.0.1:18083 http://127.0.0.1:18083' },
      { ANALYSIS_FIXTURE: '127.0.0.1:18081' },
      { ANALYSIS_FIXTURE: '127.0.0.1:18084' },
    ] as Record<string, string>[]) {
      const {
        code,
        err,
        runs: asked,
      } = run(['analysis-replay', '99', commit], {
        ...ANALYSIS_SETTINGS,
        ...env,
      });
      expect(code, JSON.stringify(env)).toBe(2);
      expect(err, JSON.stringify(env)).toContain('usage:');
      expect(asked).toEqual([]);
    }
  });
  it("refuses a golden file or a dump folder that is a link, as another release's", () => {
    const golden = run(['analysis-replay', '99', linkedGolden], ANALYSIS_SETTINGS);
    expect(golden.code).toBe(2);
    expect(golden.runs).toEqual([]);
    expect(golden.err).toContain("- MISSING: release 99's own golden file in the commit");
    const links = join(scratch, 'linked-dumps');
    mkdirSync(links);
    symlinkSync(join(dumps, '100'), join(links, '99'));
    const dump = run(['analysis-replay', '99', commit], {
      ...ANALYSIS_SETTINGS,
      ANALYSIS_DUMP: links,
    });
    expect(dump.code).toBe(2);
    expect(dump.runs).toEqual([]);
    expect(dump.err).toContain(
      "- MISSING: release 99's own dump folder, ANALYSIS_DUMP/99, not a link"
    );
  });

  /** The step run with the stand-in replay: each run doing as `corpus` and `empty` say. */
  function standIn(
    corpus: string,
    empty: string,
    script = SCRIPT,
    extra: Record<string, string> = {}
  ) {
    const log = join(scratch, `fake-${++runs}.log`);
    writeFileSync(log, '');
    const dir = join(scratch, `run-${runs}`);
    mkdirSync(dir);
    const result = spawnSync('bash', [script, 'analysis-replay', '99', fakeReplay], {
      cwd: workspace,
      encoding: 'utf8',
      timeout: 30_000,
      env: {
        PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
        HOME: scratch,
        WORK: join(dir, 'work'),
        STUB_CALLS: join(dir, 'calls.log'),
        STUB_DIR: dir,
        STUB_EXEC: '1',
        FAKE_LOG: log,
        FAKE_CORPUS: corpus,
        FAKE_EMPTY: empty,
        ...ANALYSIS_SETTINGS,
        ...extra,
      },
    });
    const calls = readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as string[]);
    return { code: result.status, out: result.stdout, err: result.stderr, calls };
  }

  // node exits 1 on a crash as well as the replay on a difference: only a
  // report.json saying 1 makes it a difference.
  it('takes a crash, or an exit its report does not hold, as an error, never a difference', () => {
    for (const [corpus, empty] of [
      ['crash', '0'],
      ['0', 'crash'],
      ['lie', '0'],
      ['0', 'lie'],
    ]) {
      const { code, out } = standIn(corpus ?? '', empty ?? '');
      expect(code, `${corpus} ${empty}`).toBe(2);
      expect(out).toContain('nothing compared, or an error (exit 2)');
    }
  });

  it("judges url-allowlist-empty's run as the corpus's: its error fails, its difference counts", () => {
    for (const corpus of ['0', '1']) {
      const { code } = standIn(corpus, '2');
      expect(code, `corpus ${corpus}, the case alone 2`).toBe(2);
    }
    const reported = standIn('0', '1');
    expect(reported.code).toBe(0);
    expect(reported.out).toContain('analysis-replay: differences, reported only');
    const gated = standIn('0', '1', switched('gate'));
    expect(gated.code).toBe(1);
    const clean = standIn('0', '0');
    expect(clean.code).toBe(0);
    expect(clean.out).toContain('analysis-replay: no difference');
  });

  it('runs both replays with --redact, each into its own report folder', () => {
    const { code, calls } = standIn('0', '0');
    expect(code).toBe(0);
    expect(calls).toHaveLength(2);
    for (const args of calls) expect(args).toContain('--redact');
    expect(calls[0]).toContain('--except');
    expect(calls[1]?.slice(calls[1].indexOf('--only'), calls[1].indexOf('--only') + 2)).toEqual([
      '--only',
      'url-allowlist-empty',
    ]);
  });

  it('fails, exit 2, when the fixture server cannot listen (its port taken)', async () => {
    const taken = createServer();
    await new Promise<void>((done) => taken.listen(0, '127.0.0.1', done));
    const address = taken.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    try {
      const { code, err, calls } = standIn('0', '0', SCRIPT, {
        ANALYSIS_FIXTURE: `127.0.0.1:${port}`,
      });
      expect(code).toBe(2);
      expect(err).toContain(`the fixture server did not start on 127.0.0.1:${port}`);
      expect(calls).toEqual([]);
    } finally {
      await new Promise<void>((done) => taken.close(() => done()));
    }
  });

  // A signal to the step (an abort, the job's timeout) removes the container,
  // which docker would otherwise leave running.
  it('removes its container when stopped', async () => {
    const dir = join(scratch, `run-${++runs}`);
    mkdirSync(dir);
    const calls = join(dir, 'calls.log');
    const child = spawn('bash', [SCRIPT, 'analysis-replay', '99', commit], {
      cwd: workspace,
      env: {
        PATH: `${bin}:/usr/bin:/bin`,
        HOME: scratch,
        WORK: join(dir, 'work'),
        STUB_CALLS: calls,
        STUB_DIR: dir,
        STUB_SLEEP: '5',
        ...ANALYSIS_SETTINGS,
      },
    });
    const exited = new Promise<number | null>((done) => child.on('exit', (code) => done(code)));
    const deadline = Date.now() + 10_000;
    while (!(existsSync(calls) && readFileSync(calls, 'utf8').startsWith('run\n'))) {
      if (Date.now() > deadline) throw new Error('docker run was never called');
      await new Promise((done) => setTimeout(done, 50));
    }
    // At once, not when docker returns (the stub sleeps 5 s).
    const stopped = Date.now();
    child.kill('SIGTERM');
    expect(await exited).toBe(143);
    expect(Date.now() - stopped).toBeLessThan(2_500);
    const logged = readFileSync(calls, 'utf8')
      .split('\n\n')
      .filter(Boolean)
      .map((one) => one.split('\n'));
    const args = logged[0] ?? [];
    const name = args[args.indexOf('--name') + 1];
    expect(logged.slice(1)).toEqual([['rm', '-f', name]]);
  }, 20_000);
});
