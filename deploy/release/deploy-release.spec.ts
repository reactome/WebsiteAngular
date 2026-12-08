import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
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
import { write } from '../../tools/release-check/manifest.ts';

/**
 * The deploy key's forced command (deploy/release/deploy-release.sh, spec 035 T008,
 * contracts/deploy-command.md). The script's paths are fixed, never taken from the
 * environment, so it is run here as a copy whose four fixed lines name stand-ins:
 * its installed path (the copy itself), its settings, its PATH (stand-ins first) and
 * root's uid (the test's own). Every command it could reach logs its arguments; a
 * refusal must leave nothing in that log but the syslog line saying so.
 */
const SCRIPT = join(__dirname, 'deploy-release.sh');
const source = readFileSync(SCRIPT, 'utf8');
const scratch = mkdtempSync(join(tmpdir(), 'deploy-release-'));
const bin = join(scratch, 'bin');
mkdirSync(bin);
const calls = join(scratch, 'calls.log');
const uid = process.getuid?.() ?? 1000;
const settings = join(scratch, 'settings');

/** The script with its fixed lines replaced, each of which must be there exactly once. */
function build(name: string, rootUid: number): string {
  const path = join(scratch, name);
  const fixed: [RegExp, string][] = [
    [/^readonly INSTALLED=.*$/m, `readonly INSTALLED=${path}`],
    [/^readonly SETTINGS=.*$/m, `readonly SETTINGS=${settings}`],
    [/^readonly SAFE_PATH=.*$/m, `readonly SAFE_PATH=${bin}:/usr/bin:/bin`],
    [/^readonly ROOT_UID=0$/m, `readonly ROOT_UID=${rootUid}`],
  ];
  let text = source;
  for (const [line, replacement] of fixed) {
    expect(source.match(new RegExp(line.source, 'gm')), String(line)).toHaveLength(1);
    text = text.replace(line, replacement);
  }
  writeFileSync(path, text, { mode: 0o755 });
  return path;
}
const installed = build('installed.sh', uid);
const notRoot = build('not-root.sh', uid + 1);

/** The repository the settings name, served by a bare repository here (`git` below). */
const REPOSITORY = 'https://git.example/reactome/WebsiteAngular.git';
const bare = join(scratch, 'repository.git');

// sudo runs what it is given, as root would (the copy takes this uid for root's).
// id, sh and reboot are what a request smuggled past the grammar would run. aws reads
// S3 from a folder here; git is git, its one remote the bare repository. docker keeps
// its images as files in a folder here (`images/<registry path>/<name>:<tag>`, holding
// the id and the revision label inspect prints); a pull makes one, labelled with its
// tag unless STUB_LABEL says otherwise, and fails when STUB_PULL_FAILS is set; a run
// runs the manifest's validator in this node, its mounted folder's path put back, and
// prints another commit than the validator did when STUB_PRINT_COMMIT says so.
const stubs: Record<string, string> = {
  sudo: '[ "$1" = -n ] && [ "$2" = -- ] && shift 2 && exec "$@"; exit 1',
  logger: 'true',
  id: 'true',
  sh: 'true',
  reboot: 'true',
  aws: [
    '[ "$1 $2 $3" = "s3 cp --only-show-errors" ] && [ "$#" = 5 ] || exit 2',
    'exec cp -- "$scratch/s3/${4#s3://}" "$5"',
  ].join('\n'),
  git: [
    'args=()',
    'for arg in "$@"; do [ "$arg" = "$repository" ] && arg="$bare"; args+=("$arg"); done',
    // The repository over HTTPS, here a folder: the one protocol the script allows.
    'exec /usr/bin/git -c protocol.file.allow=always "${args[@]}"',
  ].join('\n'),
  docker: [
    'images="$scratch/images"',
    'case "$1 $2" in',
    '  "image inspect")',
    '    ref="${@: -1}"',
    '    [ "${@: -2:1}" = -- ] || exit 2',
    '    [ -f "$images/$ref" ] || exit 1',
    '    [ "$3" != -f ] || cat "$images/$ref"',
    '    exit 0 ;;',
    '  "image rm") rm -f "$images/${@: -1}"; exit 0 ;;',
    '  "pull --quiet")',
    '    [ "$3" = -- ] && [ "$#" = 4 ] || exit 2',
    '    [ -z "${STUB_PULL_FAILS:-}" ] || exit 1',
    '    mkdir -p "$(dirname "$images/$4")"',
    '    printf "sha256:%s %s\\n" "$(printf %064d 7)" "${STUB_LABEL:-${4##*:}}" > "$images/$4"',
    '    exit 0 ;;',
    '  "run --rm") ;;',
    '  *) exit 2 ;;',
    'esac',
    "host=''",
    'while [ "$#" -gt 0 ] && [[ $1 != sha256:* ]]; do [ "$1" = -v ] && host="${2%%:*}"; shift; done',
    '[ "$#" -gt 0 ] || exit 2',
    '[ -z "${STUB_RUN_CRASHES:-}" ] || { echo "TypeError: something else" >&2; exit 1; }',
    'shift',
    // The validator runs as nobody: the folder and its two files must be open to it.
    '[ "$(stat -c %a "$host")" = 755 ] && [ "$(stat -c %a "$host/manifest.ts" "$host/manifest.json")" = "$(printf "644\\n644")" ] || { echo "manifest: unreadable by nobody" >&2; exit 1; }',
    'args=()',
    'for arg in "$@"; do args+=("${arg//\\/m\\//$host/}"); done',
    'status=0',
    '"$node" "${args[@]}" > "$scratch/validated" || status=$?',
    'if [ -n "${STUB_PRINT_COMMIT:-}" ]; then',
    '  sed -E "s/(\\"commit\\": \\")[0-9a-f]{40}/\\1$STUB_PRINT_COMMIT/" "$scratch/validated"',
    'else',
    '  cat "$scratch/validated"',
    'fi',
    'exit "$status"',
  ].join('\n'),
};
for (const [name, body] of Object.entries(stubs))
  writeFileSync(
    join(bin, name),
    `#!/bin/bash\nscratch='${scratch}' bare='${bare}' repository='${REPOSITORY}' node='${process.execPath}'\nprintf '%s\\n' "${name} $*" >> "${calls}"\n${body}\n`,
    {
      mode: 0o755,
    }
  );

/** Runs the script as the forced command does (no arguments), or as sudo does. */
function run(
  options: { asked?: string; args?: string[]; script?: string; env?: Record<string, string> } = {}
): {
  status: number | null;
  stdout: string;
  calls: string[];
} {
  writeFileSync(calls, '');
  const env: Record<string, string> = { PATH: '/usr/bin:/bin', HOME: scratch, ...options.env };
  if (options.asked !== undefined) env['SSH_ORIGINAL_COMMAND'] = options.asked;
  const result = spawnSync(options.script ?? installed, options.args ?? [], {
    env,
    encoding: 'utf8',
  });
  const logged = readFileSync(calls, 'utf8').split('\n').filter(Boolean);
  return { status: result.status, stdout: result.stdout + result.stderr, calls: logged };
}

// quickstart §2's ten hostile forms, then more of the same kinds.
const HOSTILE = [
  'sh',
  '99 status; id',
  '099 status',
  '99 status extra',
  '99 reboot',
  '99  status',
  '99 status|id',
  '99 $(id)',
  '`id` status',
  '99 status\nid',
];
const MORE = [
  '',
  ' 99 status',
  '99 status ',
  '99 status\n',
  '99\tstatus',
  '99status',
  '0 status',
  '12345 status',
  '-1 status',
  '9? status',
  '9* status',
  '99 st*',
  '99 "status"',
  "99 'status'",
  '99 status && id',
  '99 status & id',
  '99 STATUS',
  '٩٩ status',
  '99 status\r',
];

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('the deploy key can ask for <release> <step> and nothing else', () => {
  it.each(HOSTILE.map((asked) => [JSON.stringify(asked), asked]))(
    'refuses %s with 64, runs nothing and logs it',
    (_, asked) => {
      const { status, stdout, calls } = run({ asked });
      expect(status, stdout).toBe(64);
      expect(stdout).toBe('refused: not <release> <step>\n');
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatch(/^logger -t deploy-release -p auth\.notice -- refused: /);
    }
  );

  it.each(MORE.map((asked) => [JSON.stringify(asked), asked]))('refuses %s too', (_, asked) => {
    const { status, calls } = run({ asked });
    expect(status).toBe(64);
    expect(calls.filter((call) => !call.startsWith('logger '))).toEqual([]);
  });

  it('matches case and all, whatever shell options the environment brings', () => {
    const { status, calls } = run({ asked: '99 STATUS', env: { BASHOPTS: 'nocasematch' } });
    expect(status).toBe(64);
    expect(calls.filter((call) => !call.startsWith('logger '))).toEqual([]);
  });

  it('refuses a login with no command at all (ssh -t): no shell', () => {
    const { status, calls } = run();
    expect(status).toBe(64);
    expect(calls).toEqual(['logger -t deploy-release -p auth.notice -- refused: no command']);
  });

  it('logs what was refused quoted and cut to 200 characters, never as lines of its own', () => {
    const { calls } = run({ asked: `99 status\nfake: ${'x'.repeat(300)}` });
    expect(calls).toHaveLength(1);
    const [line = ''] = calls;
    expect(line).toContain("refused: $'99 status\\nfake: xxx");
    expect(line.length).toBeLessThan(260);
  });

  it('passes a request in the grammar to the installed copy through sudo -n, as two words', () => {
    const { calls, stdout } = run({ asked: '99 status' });
    expect(calls.filter((call) => !call.startsWith('logger '))).toEqual([
      `sudo -n -- ${installed} 99 status`,
    ]);
    // The root half ran the step, and each half logged the request.
    expect(stdout).toMatch(/^status 99: /m);
    expect(calls).toContain('logger -t deploy-release -p auth.notice -- asked: 99 status');
    expect(calls).toContain('logger -t deploy-release -p auth.notice -- running: 99 status');
    expect(calls.some((call) => /-- 99 status: exit \d+$/.test(call))).toBe(true);
  });

  it.each(['check', 'stage', 'switch', 'rollback', 'cleanup', 'status'])(
    'reaches the step %s, and passes its exit code back',
    (step) => {
      const { status, stdout } = run({ asked: `9999 ${step}` });
      expect(stdout).toMatch(new RegExp(`^${step} 9999: `, 'm'));
      // Not built yet: each later task gives its step its body.
      expect(status).toBe(1);
    }
  );
});

describe('the root half checks the words again', () => {
  it.each([
    [['99', 'status; id']],
    [['099', 'status']],
    [['99', 'reboot']],
    [['99']],
    [['99 status']],
    [['99', 'status', 'extra']],
    [['99', 'status\nid']],
    [['', 'status']],
    [['99 ', 'status']],
    [['99', ' status']],
  ])('refuses %j with 64, running nothing', (args) => {
    const { status, stdout, calls } = run({ args });
    expect(status).toBe(64);
    expect(stdout).toBe('refused: not <release> <step>\n');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/-- refused as root: /);
  });

  it('refuses to act as anyone but root', () => {
    const { status, calls } = run({ args: ['99', 'status'], script: notRoot });
    expect(status).toBe(64);
    expect(calls).toEqual([
      'logger -t deploy-release -p auth.notice -- refused as root: 99\\ status',
    ]);
  });
});

describe('the script itself', () => {
  it('hands nothing to a shell: no eval, no sh -c, nothing sourced', () => {
    const code = source
      .split('\n')
      .filter((line) => !/^\s*#/.test(line))
      .join('\n');
    expect(code).not.toMatch(/\beval\b/);
    expect(code).not.toMatch(/\b(?:ba)?sh\s+-c\b/);
    expect(code).not.toMatch(/(?:^|[;&|]\s*)(?:source|\.)\s/m);
    expect(code).not.toMatch(/\bexec\s+"?\$\{?SSH_ORIGINAL_COMMAND/);
  });

  it('runs under a fixed interpreter, PATH and locale, from a fixed installed path', () => {
    expect(source.startsWith('#!/bin/bash\n')).toBe(true);
    expect(source).toMatch(/^readonly INSTALLED=\/[^\s$`"']+$/m);
    expect(source).toMatch(/^export PATH="\$SAFE_PATH" LC_ALL=C$/m);
    expect(source).toMatch(/sudo -n -- "\$INSTALLED" "\$release" "\$step"/);
  });
});

/** Runs git as the test, in `cwd`, failing the test on an error; its output. */
function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('/usr/bin/git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: '/usr/bin:/bin',
      HOME: scratch,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@release.example',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@release.example',
    },
  });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

/**
 * The repository: on main, a commit whose deploy script is the installed copy
 * (`good`), then one whose script differs from it by one byte (`changed`); and a pull
 * request's head (`pull`), with the installed copy too, on no branch, served by id
 * as the public repository serves one.
 */
const work = join(scratch, 'work');
mkdirSync(join(work, 'deploy/release'), { recursive: true });
mkdirSync(join(work, 'tools/release-check'), { recursive: true });
git(scratch, 'init', '-q', '--bare', '-b', 'main', bare);
git(bare, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
git(scratch, 'init', '-q', '-b', 'main', work);
writeFileSync(
  join(work, 'tools/release-check/manifest.ts'),
  readFileSync(join(__dirname, '../../tools/release-check/manifest.ts'))
);
writeFileSync(join(work, 'deploy/release/deploy-release.sh'), readFileSync(installed));
git(work, 'add', '-A');
git(work, 'commit', '-q', '-m', 'good');
const good = git(work, 'rev-parse', 'HEAD');
git(work, 'checkout', '-q', '-b', 'pull');
writeFileSync(join(work, 'README'), 'a change under review\n');
git(work, 'add', '-A');
git(work, 'commit', '-q', '-m', 'pull');
const pull = git(work, 'rev-parse', 'HEAD');
git(work, 'checkout', '-q', 'main');
appendFileSync(join(work, 'deploy/release/deploy-release.sh'), '\n');
git(work, 'commit', '-q', '-am', 'changed');
const changed = git(work, 'rev-parse', 'HEAD');
git(work, 'push', '-q', bare, 'main', `${pull}:refs/pull/1/head`);
// main's next commit, the installed script again, pushed only by the case that needs it.
writeFileSync(join(work, 'deploy/release/deploy-release.sh'), readFileSync(installed));
git(work, 'commit', '-q', '-am', 'later');
const later = git(work, 'rev-parse', 'HEAD');
// Another repository, whose main has the pull request's head: what a redirect leads to.
const elsewhere = join(scratch, 'elsewhere.git');
git(scratch, 'init', '-q', '--bare', '-b', 'main', elsewhere);
git(work, 'push', '-q', elsewhere, `${pull}:refs/heads/main`);
// The script's own state folder, root's alone, and the repository it makes there.
const state = join(scratch, 'state');
mkdirSync(state, { mode: 0o700 });
const mirror = join(state, 'repository.git');

const PREFIX = 'releases';
const REGISTRY = 'registry.example/reactome';
/** Forgets every image docker holds here, so the next check pulls its own. */
function forgetImages(): void {
  rmSync(join(scratch, 'images'), { recursive: true, force: true });
}
const BUCKET = 'release-bucket';
const SETTINGS_TEXT = [
  '# the deploy script settings, for the spec',
  'TARGET=dev',
  `STATE_DIR=${state}`,
  `S3_PREFIX=s3://${BUCKET}/${PREFIX}`,
  `REPOSITORY=${REPOSITORY}`,
  `REGISTRY=${REGISTRY}`,
  'DISK_MARGIN=1.2',
  '',
].join('\n');

/** Writes the settings, root's alone unless `mode` says otherwise. */
function settle(text = SETTINGS_TEXT, mode = 0o600): void {
  rmSync(settings, { force: true });
  writeFileSync(settings, text);
  chmodSync(settings, mode);
}

/** A manifest as the pipeline writes it: for `commit`, release 99, dev, unless told. */
function manifest(
  commit: string,
  { release = 99, target = 'dev' as 'dev' | 'production' } = {}
): string {
  const keys = {
    'solr-index': `${PREFIX}/${release}/solr/index.tgz`,
    'analysis-data': `${PREFIX}/${release}/analysis/analysis.bin`,
    'analysis-experiments': `${PREFIX}/${release}/analysis/experiments.bin`,
    'release-files': `${PREFIX}/${release}/files/files.tgz`,
  };
  const result = write({
    release,
    target,
    commit,
    prefix: PREFIX,
    keys,
    listing: Object.values(keys).map((key, index) => ({
      key,
      bytes: 1000 + index,
      sha256: String(index).repeat(64),
    })),
    createdBy: '42',
  });
  if ('problems' in result) throw new Error(result.problems.join('\n'));
  return `${JSON.stringify(result.manifest, null, 2)}\n`;
}

/** Puts `text` in S3 as release `release`'s manifest for `target` (none: removes it). */
function publish(text: string | null, release = 99, target = 'dev'): void {
  const path = join(scratch, 's3', BUCKET, PREFIX, String(release), 'website');
  rmSync(path, { recursive: true, force: true });
  if (text === null) return;
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, `manifest-${target}.json`), text);
}

/** Runs `99 <step>` as the root half. */
function step(name: string, env: Record<string, string> = {}) {
  const result = run({ args: ['99', name], env });
  return { ...result, fetched: result.calls.filter((call) => call.startsWith('git ')) };
}

describe('check reads the manifest and checks its commit (T009)', () => {
  it('accepts a manifest whose commit is on main and whose script is the installed one', () => {
    settle();
    publish(manifest(good));
    forgetImages();
    const { status, stdout } = step('check');
    expect(status, stdout).toBe(0);
    expect(stdout).toBe(
      [
        `check 99: commit ${good} is on main`,
        "check 99: the installed script is the commit's",
        `check 99: manifest: dev, commit ${good}`,
        'check 99: ok',
        '',
      ].join('\n')
    );
    // In its own repository, made on first use, with no hook, config or replacement
    // but its own.
    expect(readFileSync(calls, 'utf8')).toContain(
      `git --git-dir=${mirror} -c core.hooksPath=/dev/null -c protocol.allow=never -c protocol.https.allow=always fetch`
    );
    // The validator on the node of the release's content-node image, pulled by the
    // commit's tag and run by its id, cut off from the network and the host.
    const docker = readFileSync(calls, 'utf8')
      .split('\n')
      .filter((call) => call.startsWith('docker '));
    expect(docker).toEqual([
      `docker image inspect -- ${REGISTRY}/content-node:${good}`,
      `docker pull --quiet -- ${REGISTRY}/content-node:${good}`,
      `docker image inspect -f {{.Id}} {{index .Config.Labels "org.opencontainers.image.revision"}} -- ${REGISTRY}/content-node:${good}`,
      expect.stringMatching(
        /^docker run --rm --pull never --network none --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 64 --memory 512m --user 65534:65534 --entrypoint node --env NODE_OPTIONS= -v \S+:\/m:ro sha256:0{63}7 \/m\/manifest\.ts validate \/m\/manifest\.json --release 99 --target dev --prefix releases$/
      ),
    ]);
  });

  it('uses the image already here, pulling nothing', () => {
    settle();
    publish(manifest(good));
    {
      const first = step('check');
      expect(first.status, first.stdout).toBe(0);
    }
    const { status, calls } = step('check');
    expect(status).toBe(0);
    expect(calls.filter((call) => call.startsWith('docker pull'))).toEqual([]);
    expect(calls.filter((call) => call.startsWith('docker run'))).toHaveLength(1);
  });

  it('pulls, inspects and runs no image for a commit not on main', () => {
    settle();
    publish(manifest(pull));
    const { status, stdout, calls } = step('check');
    expect(status, stdout).toBe(66);
    expect(stdout).toContain(`commit ${pull} is not on main's history`);
    expect(calls.filter((call) => call.startsWith('docker '))).toEqual([]);
  });

  it('fails, running nothing, when the image cannot be pulled', () => {
    settle();
    publish(manifest(good));
    forgetImages();
    const { status, stdout, calls } = step('check', { STUB_PULL_FAILS: '1' });
    expect(status, stdout).toBe(1);
    expect(stdout).toContain(`failed: could not pull content-node's image at commit ${good}`);
    expect(calls.filter((call) => call.startsWith('docker run'))).toEqual([]);
  });

  it('refuses an image already here, tagged with the commit but labelled another', () => {
    settle();
    publish(manifest(good));
    forgetImages();
    mkdirSync(join(scratch, 'images', REGISTRY), { recursive: true });
    writeFileSync(
      join(scratch, 'images', REGISTRY, `content-node:${good}`),
      `sha256:${'7'.repeat(64)} ${later}\n`
    );
    const { status, calls } = step('check');
    expect(status).toBe(66);
    expect(calls.filter((call) => /^docker (pull|run)/.test(call))).toEqual([]);
    forgetImages();
  });

  it('removes an image it pulled when it then refuses the manifest, and keeps one it accepts', () => {
    settle();
    publish(manifest(good, { release: 98 }));
    forgetImages();
    const refused = step('check');
    expect(refused.status, refused.stdout).toBe(66);
    expect(refused.calls).toContain(`docker image rm -- ${REGISTRY}/content-node:${good}`);
    expect(existsSync(join(scratch, 'images', REGISTRY, `content-node:${good}`))).toBe(false);
    publish(manifest(good));
    const accepted = step('check');
    expect(accepted.status).toBe(0);
    expect(accepted.calls.filter((call) => call.startsWith('docker image rm'))).toEqual([]);
    // One here before the step is never removed by it.
    publish(manifest(good, { release: 98 }));
    const again = step('check');
    expect(again.status).toBe(66);
    expect(again.calls.filter((call) => call.startsWith('docker image rm'))).toEqual([]);
  });

  it('fails (1), not refusing the manifest, when the check crashes naming no problem', () => {
    settle();
    publish(manifest(good));
    const { status, stdout } = step('check', { STUB_RUN_CRASHES: '1' });
    expect(status, stdout).toBe(1);
    expect(stdout).toContain("failed: the manifest's check failed without naming a problem");
  });

  it('refuses an image tagged with the commit but labelled another, running nothing', () => {
    settle();
    publish(manifest(good));
    forgetImages();
    const { status, stdout, calls } = step('check', { STUB_LABEL: later });
    expect(status, stdout).toBe(66);
    expect(stdout).toContain(`refused: content-node's image tagged ${good} was not built from it`);
    expect(calls.filter((call) => call.startsWith('docker run'))).toEqual([]);
    // Pulled by this step, so removed by it.
    expect(calls).toContain(`docker image rm -- ${REGISTRY}/content-node:${good}`);
    forgetImages();
  });

  it.each([
    ['no commit line', (text: string) => text.replace(/^ {2}"commit": .*\n/m, '')],
    ['two commit lines', (text: string) => text.replace(/^( {2}"commit": .*\n)/m, '$1$1')],
    ['a commit line in another form', (text: string) => text.replace('"commit": "', '"commit":"')],
  ])('refuses a manifest with %s before fetching a commit or touching an image', (_, change) => {
    settle();
    publish(change(manifest(good)));
    const { status, stdout, calls, fetched } = step('check');
    expect(status, stdout).toBe(66);
    expect(stdout).toContain('names no one commit');
    expect(fetched.filter((call) => / fetch .* [0-9a-f]{40}$/.test(call))).toEqual([]);
    expect(calls.filter((call) => call.startsWith('docker '))).toEqual([]);
  });

  it('checks against main as it is now, fetched for each request', () => {
    settle();
    publish(manifest(good));
    expect(step('check').status).toBe(0);
    git(work, 'push', '-q', bare, 'main');
    publish(manifest(later));
    const { status, stdout } = step('check');
    expect(status, stdout).toBe(0);
  });

  it("reads no git configuration but its own repository's: none redirects the repository", () => {
    settle();
    publish(manifest(pull));
    // The fetch's address, as git is given it, redirected to elsewhere's main, which has
    // the pull request's head: in root's own configuration, and in the system's.
    const redirect = `[url "${elsewhere}"]\n\tinsteadOf = ${bare}\n`;
    writeFileSync(join(scratch, '.gitconfig'), redirect);
    writeFileSync(join(scratch, 'system.gitconfig'), redirect);
    try {
      const { status, stdout } = step('check', {
        GIT_CONFIG_SYSTEM: join(scratch, 'system.gitconfig'),
      });
      expect(status, stdout).toBe(66);
      expect(stdout).toContain(`commit ${pull} is not on main's history`);
    } finally {
      rmSync(join(scratch, '.gitconfig'));
      rmSync(join(scratch, 'system.gitconfig'));
    }
  });

  it.each([
    ['a replace ref', 'replace'],
    ['a graft', 'graft'],
  ])("takes no %s in its repository as main's history", (_, kind) => {
    settle();
    publish(manifest(good));
    expect(step('check').status).toBe(0);
    // main's tip given the pull request's head as a parent, as git would see it.
    const tip = git(scratch, '--git-dir', mirror, 'rev-parse', 'refs/deploy-release/main');
    git(scratch, '--git-dir', mirror, 'fetch', '-q', bare, `${pull}:refs/pull-head`);
    if (kind === 'replace') {
      git(scratch, '--git-dir', mirror, 'replace', '--graft', tip, `${tip}^`, pull);
    } else {
      const parent = git(scratch, '--git-dir', mirror, 'rev-parse', `${tip}^`);
      mkdirSync(join(mirror, 'info'), { recursive: true, mode: 0o700 });
      writeFileSync(join(mirror, 'info/grafts'), `${tip} ${parent} ${pull}\n`, { mode: 0o600 });
    }
    try {
      expect(git(scratch, '--git-dir', mirror, 'merge-base', '--is-ancestor', pull, tip)).toBe('');
      publish(manifest(pull));
      const { status, stdout } = step('check');
      expect(status, stdout).toBe(66);
      expect(stdout).toContain(`commit ${pull} is not on main's history`);
    } finally {
      rmSync(join(mirror, 'info/grafts'), { force: true });
      spawnSync('/usr/bin/git', ['--git-dir', mirror, 'replace', '-d', tip]);
    }
  });

  it('runs no hook its repository holds', () => {
    settle();
    publish(manifest(good));
    expect(step('check').status).toBe(0);
    const ran = join(scratch, 'hook-ran');
    // So the fetch writes main's ref again, which runs reference-transaction.
    git(scratch, '--git-dir', mirror, 'update-ref', '-d', 'refs/deploy-release/main');
    mkdirSync(join(mirror, 'hooks'), { recursive: true, mode: 0o700 });
    writeFileSync(join(mirror, 'hooks/reference-transaction'), `#!/bin/sh\ntouch '${ran}'\n`, {
      mode: 0o700,
    });
    try {
      expect(step('check').status).toBe(0);
      expect(existsSync(ran)).toBe(false);
    } finally {
      rmSync(join(mirror, 'hooks'), { recursive: true, force: true });
    }
  });

  it('fails when a file in its repository is writable by others', () => {
    settle();
    publish(manifest(good));
    expect(step('check').status).toBe(0);
    chmodSync(join(mirror, 'config'), 0o666);
    try {
      const { status, stdout } = step('check');
      expect(status, stdout).toBe(1);
      expect(stdout).toContain("the script's repository is not root's alone");
    } finally {
      chmodSync(join(mirror, 'config'), 0o600);
    }
  });

  it.each([
    ['group-writable', 0o770],
    ['other-writable', 0o707],
  ])('fails with a state folder %s, fetching nothing', (_, mode) => {
    settle();
    publish(manifest(good));
    chmodSync(state, mode);
    try {
      const { status, stdout, fetched } = step('check');
      expect(status, stdout).toBe(1);
      expect(stdout).toContain("STATE_DIR is not root's alone");
      expect(fetched).toEqual([]);
    } finally {
      chmodSync(state, 0o700);
    }
  });

  it('takes the commit wherever the manifest writes it, as the validator does', () => {
    settle();
    const value = JSON.parse(manifest(good)) as Record<string, unknown>;
    const { commit, ...rest } = value;
    publish(`${JSON.stringify({ ...rest, commit }, null, 2)}\n`);
    const { status, stdout } = step('check');
    expect(status, stdout).toBe(0);
  });

  it('refuses a commit only on a pull request, with 66, having fetched it', () => {
    settle();
    publish(manifest(pull));
    const { status, stdout, fetched } = step('check');
    expect(status, stdout).toBe(66);
    expect(stdout).toContain(`refused: commit ${pull} is not on main's history`);
    // What refused it is the history, not a failed fetch.
    expect(fetched.some((call) => call.endsWith(` ${REPOSITORY} ${pull}`))).toBe(true);
    expect(git(scratch, '--git-dir', mirror, 'cat-file', '-t', pull)).toBe('commit');
  });

  it('refuses a commit the repository does not have, with 66', () => {
    settle();
    publish(manifest('0123456789abcdef0123456789abcdef01234567'));
    const { status, stdout } = step('check');
    expect(status, stdout).toBe(66);
    expect(stdout).toContain('is not in the repository');
  });

  it('refuses with 65 when the installed script is one byte from the commit, touching no image', () => {
    settle();
    publish(manifest(changed));
    forgetImages();
    const { status, stdout, calls } = step('check');
    expect(status, stdout).toBe(65);
    expect(stdout).toContain(`refused: the installed script is not commit ${changed}'s`);
    // Checked before the image: only commits whose script is the installed one choose
    // an image to pull and run.
    expect(calls.filter((call) => call.startsWith('docker '))).toEqual([]);
  });

  it('refuses a commit the validator printed other than the one its image was chosen by', () => {
    settle();
    publish(manifest(good));
    for (const other of [pull, later]) {
      const { status, stdout } = step('check', { STUB_PRINT_COMMIT: other });
      expect(status, stdout).toBe(66);
      expect(stdout).toContain(
        `refused: the checked manifest names commit ${other}, not the ${good} its check ran at`
      );
      expect(stdout).not.toContain('check 99: ok');
    }
  });

  it.each([
    ['missing', null],
    ['reformatted', JSON.stringify(JSON.parse(manifest(good)))],
    ['not JSON', 'release 99\n'],
    ['too large to be one', manifest(good).replace('"42"', `"${'4'.repeat(70000)}"`)],
  ])('refuses a manifest %s with 66, before reading its commit', (_, text) => {
    settle();
    publish(text);
    const { status, stdout, fetched, calls } = step('check');
    expect(status, stdout).toBe(66);
    expect(stdout).toMatch(/^check 99: refused: /m);
    expect(fetched.filter((call) => / fetch .* [0-9a-f]{40}$/.test(call))).toEqual([]);
    expect(calls.filter((call) => call.startsWith('docker '))).toEqual([]);
  });

  it.each([
    ['for another release', manifest(good, { release: 98 })],
    ['for production', manifest(good, { target: 'production' })],
    ['with a key twice', manifest(good).replace('"schema": 1,', '"schema": 1,\n  "schema": 1,')],
  ])('refuses a manifest %s with 66, by the validator, its commit on main', (_, text) => {
    settle();
    publish(text);
    const { status, stdout, calls } = step('check');
    expect(status, stdout).toBe(66);
    expect(stdout).toMatch(/^check 99: manifest: /m);
    expect(stdout).toContain('is not one');
    expect(stdout).not.toContain('check 99: ok');
    expect(calls.filter((call) => call.startsWith('docker run'))).toHaveLength(1);
  });

  it('refuses a manifest too large to be one before the validator reads it', () => {
    settle();
    publish(manifest(good).replace('"42"', `"${'4'.repeat(70000)}"`));
    const { status, calls } = step('check');
    expect(status).toBe(66);
    expect(calls.filter((call) => call.startsWith('docker '))).toEqual([]);
  });

  it("prints the validator's problems as single printable lines", () => {
    settle();
    publish(manifest(good).replace('"createdBy": "42"', '"createdBy": "4\\u001b[2J\\n2"'));
    const { status, stdout } = step('check');
    expect(status, stdout).toBe(66);
    expect(stdout).toContain('check 99: manifest: ');
    expect(stdout).not.toContain('\u001b');
  });

  it('runs the same checks before stage, refusing a pull request commit', () => {
    settle();
    publish(manifest(pull));
    expect(step('stage').status).toBe(66);
    publish(manifest(changed));
    expect(step('stage').status).toBe(65);
  });
});

describe('the settings (T009)', () => {
  it.each([
    ['writable by others', SETTINGS_TEXT, 0o622, "not root's alone"],
    ['readable by others', SETTINGS_TEXT, 0o644, "not root's alone"],
    ['with an unknown key', `${SETTINGS_TEXT}PATH=/usr/bin\n`, 0o600, 'unknown setting PATH'],
    ['with a key twice', `${SETTINGS_TEXT}TARGET=dev\n`, 0o600, 'TARGET set twice'],
    ['with a space in a value', `${SETTINGS_TEXT}SOLR_UNIT=solr x\n`, 0o600, 'not KEY=value'],
    ['with a $ in a value', `${SETTINGS_TEXT}SOLR_UNIT=$(id)\n`, 0o600, 'not KEY=value'],
    ['with a quote', `${SETTINGS_TEXT}SOLR_UNIT="solr"\n`, 0o600, 'not KEY=value'],
    ['without TARGET', SETTINGS_TEXT.replace('TARGET=dev\n', ''), 0o600, 'no TARGET'],
    ['with another TARGET', SETTINGS_TEXT.replace('=dev', '=beta'), 0o600, 'TARGET is not'],
    [
      'with a repository not over HTTPS',
      SETTINGS_TEXT.replace(REPOSITORY, bare),
      0o600,
      'REPOSITORY is not',
    ],
    [
      'with a relative state folder',
      SETTINGS_TEXT.replace(`STATE_DIR=${state}`, 'STATE_DIR=state'),
      0o600,
      'STATE_DIR is not',
    ],
    [
      'with a state folder climbing out',
      SETTINGS_TEXT.replace(`STATE_DIR=${state}`, `STATE_DIR=${state}/..`),
      0o600,
      'STATE_DIR is not',
    ],
    ['without REGISTRY', SETTINGS_TEXT.replace(`REGISTRY=${REGISTRY}\n`, ''), 0o600, 'no REGISTRY'],
    [
      'with a registry naming a tag',
      SETTINGS_TEXT.replace(`REGISTRY=${REGISTRY}`, `REGISTRY=${REGISTRY}:main`),
      0o600,
      'REGISTRY is not',
    ],
    [
      'with a registry docker would read as an account on Docker Hub',
      SETTINGS_TEXT.replace(`REGISTRY=${REGISTRY}`, 'REGISTRY=reactome/images'),
      0o600,
      'REGISTRY is not',
    ],
    [
      'with a registry ending in a slash',
      SETTINGS_TEXT.replace(`REGISTRY=${REGISTRY}`, `REGISTRY=${REGISTRY}/`),
      0o600,
      'REGISTRY is not',
    ],
    [
      'with an S3 prefix ending in a slash',
      SETTINGS_TEXT.replace(PREFIX, `${PREFIX}/`),
      0o600,
      'S3_PREFIX is not',
    ],
  ])('fails, running nothing, with settings %s', (_, text, mode, why) => {
    settle(text, mode);
    publish(manifest(good));
    const { status, stdout, calls } = step('check');
    expect(status, stdout).toBe(1);
    expect(stdout).toContain(why);
    expect(calls.filter((call) => !call.startsWith('logger '))).toEqual([]);
  });

  it('fails with no settings file at all', () => {
    rmSync(settings, { force: true });
    expect(step('check').stdout).toContain('failed: no settings file');
  });

  it('names no setting value in what it prints', () => {
    settle();
    publish(manifest(good));
    const { stdout } = step('check');
    for (const value of [state, BUCKET, PREFIX, REPOSITORY, REGISTRY, dirname(state)])
      expect(stdout).not.toContain(value);
  });
});
