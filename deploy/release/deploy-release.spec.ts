import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  closeSync,
  openSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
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
// prints another commit than the validator did when STUB_PRINT_COMMIT says so. With a
// registry folder here (`registry/<registry path>/<name>:<tag>`, production's cases), a
// pull, docker's or compose's, copies what it holds, and fails for a tag it does not.
const stubs: Record<string, string> = {
  sudo: '[ "$1" = -n ] && [ "$2" = -- ] && shift 2 && exec "$@"; exit 1',
  logger: 'true',
  // The free disk, as STUB_FREE says (else plenty), in df's own form.
  df: 'printf "Avail\\n%s\\n" "${STUB_FREE:-999999999999}"',
  // ln as it is, saying on stderr what STUB_LN_SAYS gives (a command's error message).
  ln: '[ -z "${STUB_LN_SAYS:-}" ] || echo "$STUB_LN_SAYS" >&2; exec /bin/ln "$@"',
  // Instant: a wait is the script's, not the test's.
  sleep: 'true',
  // The day, UTC, as STUB_TODAY says (else the day release 99 went live).
  date: '[ "$*" = "-u +%F" ] && printf "%s\\n" "${STUB_TODAY:-2026-12-18}"',
  // is-active: a unit started here (`units/<unit>.active`), and a host graph database
  // named neo4j when STUB_HOST_GRAPH_ACTIVE. stop and start, disable and enable, keep
  // those files; STUB_STOP_FAILS and STUB_START_FAILS name a unit that will not stop, or
  // start.
  systemctl: [
    'unit="${@: -1}"',
    'if [ "$1" = is-active ]; then { [ -n "${STUB_HOST_GRAPH_ACTIVE:-}" ] && [ "$unit" = neo4j ]; } || [ -f "$scratch/units/$unit.active" ]; exit $?; fi',
    '[ -z "${STUB_SYSTEMCTL_HANGS:-}" ] || /bin/sleep 30',
    '[ -z "${STUB_SYSTEMCTL_FAILS:-}" ] || exit 1',
    'mkdir -p "$scratch/units"',
    'case "$1" in',
    '  stop) [ "$unit" != "${STUB_STOP_FAILS:-}" ] || exit 1; rm -f "$scratch/units/$unit.active" ;;',
    '  start) [ "$unit" != "${STUB_START_FAILS:-}" ] || exit 1; touch "$scratch/units/$unit.active" ;;',
    '  disable) rm -f "$scratch/units/$unit.enabled" ;;',
    '  enable) touch "$scratch/units/$unit.enabled" ;;',
    'esac',
  ].join('\n'),
  // content-node's version: the release the stack last came up on, or Java's 500 envelope
  // once up on 99 with STUB_VERSION_FAILS (its graph not serving). Its health report says the same release, with
  // STUB_NESTED a nested object holding a "release" of its own after it, as the report's
  // `live` once did: the switch reads the version, never the report. Its search: entries,
  // unless STUB_SEARCH says it fails (curl -f's exit on a 500) or finds none.
  curl: [
    'case "${@: -1}" in',
    '  */ContentService/search/*)',
    '    case "${STUB_SEARCH:-}" in',
    '      fails) exit 22 ;;',
    '      none) printf \'{"results":[],"facets":[]}\' ;;',
    '      *) printf \'{"results":[{"typeName":"Protein","entries":[{"stId":"R-HSA-1"}]}]}\' ;;',
    '    esac ;;',
    '  */ContentService/data/database/version)',
    '    if [ -n "${STUB_VERSION_FAILS:-}" ] && [ "$(cat "$scratch/answers" 2>/dev/null)" = 99 ]; then printf \'{"code":500,"reason":"Internal Server Error"}\'',
    '    else printf "%s" "$(cat "$scratch/answers" 2>/dev/null)"; fi ;;',
    '  *) nested=\'\'; [ -z "${STUB_NESTED:-}" ] || nested=",\\"live\\":{\\"release\\":\\"$STUB_NESTED\\"}"',
    '     printf \'{"status":"ok","release":"%s"%s}\' "$(cat "$scratch/answers" 2>/dev/null)" "$nested" ;;',
    'esac',
  ].join('\n'),
  // As root would: the account's ids, then the command after `--`.
  setpriv: 'while [ "$1" != -- ]; do shift; done; shift; exec "$@"',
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
    // The images compose's files name (two of the registry's, the graph and a build), at
    // IMAGE_TAG as compose reads it: the environment's, else the .env's.
    'listed() {',
    '  local tag="${IMAGE_TAG:-$(sed -n "s/^IMAGE_TAG=//p" .env | tail -1)}" registry="$(sed -n "s/^REGISTRY=//p" .env | tail -1)"',
    '  printf "%s\\n" "$registry/content-node:$tag" "$registry/site:$tag" reactome/graphdb_readonly:Release99 "$1-java-library:latest"',
    '}',
    'case "$1 $2" in',
    '  "image inspect")',
    '    ref="${@: -1}"',
    '    [ "${@: -2:1}" = -- ] || exit 2',
    '    [ -f "$images/$ref" ] || exit 1',
    '    if [ "$4" = "{{.Id}} {{.Size}}" ]; then echo "$(cut -d" " -f1 "$images/$ref") ${STUB_IMAGE_SIZE:-1000}"; exit 0; fi',
    '    if [ "$4" = "{{.Id}}" ]; then cut -d" " -f1 "$images/$ref"; elif [ "$3" = -f ]; then cat "$images/$ref"; fi',
    '    exit 0 ;;',
    // The graph's container: the image the fake next-release.sh last left it on.
    '  "inspect -f") if [[ $3 == *Config.Image* ]]; then [ -f "$scratch/graph/${@: -1}" ] && cat "$scratch/graph/${@: -1}"; exit $?; fi',
    // A container's running state, and its restart count (the file's content).
    '    [ -f "$scratch/running/${@: -1}" ] || exit 1',
    '    if [[ $3 == *RestartCount* ]]; then echo "true $(cat "$scratch/running/${@: -1}")"; else echo true; fi',
    '    exit 0 ;;',
    '  "restart --") [ -z "${STUB_RESTART_FAILS:-}" ]; exit $? ;;',
    '  "image rm") rm -f "$images/${@: -1}"; exit 0 ;;',
    // ls: one name's tags, or every image as <repository>:<tag>.
    '  "image ls")',
    '    [ -z "${STUB_IMAGE_LS_FAILS:-}" ] || exit 1',
    '    [ -d "$images" ] || exit 0',
    '    if [ "${@: -2:1}" = -- ]; then for f in "$images/${@: -1}":*; do [ -f "$f" ] && echo "${f##*:}"; done; exit 0; fi',
    '    (cd "$images" && find . -type f -name "*:*" | sed "s|^\\./||")',
    '    exit 0 ;;',
    // Where docker keeps its images, and the volumes it has (as folders here).
    '  "info -f") mkdir -p "$scratch/docker-root" && echo "$scratch/docker-root"; exit 0 ;;',
    '  "volume inspect")',
    '    [ -d "$scratch/volumes/${@: -1}" ] || exit 1',
    '    [ "$3" != -f ] || echo "$scratch/volumes/${@: -1}"',
    '    exit 0 ;;',
    '  "pull --quiet")',
    '    [ "$3" = -- ] && [ "$#" = 4 ] || exit 2',
    '    [ -z "${STUB_PULL_FAILS:-}" ] || exit 1',
    '    mkdir -p "$(dirname "$images/$4")"',
    '    if [ -d "$scratch/registry" ]; then [ -f "$scratch/registry/$4" ] && cp "$scratch/registry/$4" "$images/$4"; exit $?; fi',
    '    printf "sha256:%s %s\\n" "$(printf %064d 7)" "${STUB_LABEL:-${4##*:}}" > "$images/$4"',
    '    exit 0 ;;',
    '  "run --rm") ;;',
    // compose, in the folder it is run in: pull and build (an image of a new id, under
    // compose's own name for it); anything else is only logged.
    '  "compose -p")',
    '    printf "%s\\n" "  in $PWD" "  files ${COMPOSE_FILE:-}" >> "$calls"',
    // A RELEASE_LIVE compose would take from its environment over the .env's.
    '    [ -z "${RELEASE_LIVE:-}" ] || printf "%s\\n" "$RELEASE_LIVE" >> "$scratch/compose-live"',
    '    project="$3"; shift 3',
    '    case "$1" in',
    '      pull)',
    '        [ -z "${STUB_COMPOSE_PULL_FAILS:-}" ] || exit 1',
    '        [ -d "$scratch/registry" ] || exit 0',
    '        for ref in $(listed "$project"); do',
    '          case "$ref" in reactome/*|"$project"-*) continue ;; esac',
    '          [ -f "$scratch/registry/$ref" ] || exit 1',
    '          mkdir -p "$(dirname "$images/$ref")" && cp "$scratch/registry/$ref" "$images/$ref"',
    '        done ;;',
    '      config) if [ "${2:-}" = --images ]; then listed "$project"; else printf "%s\\n" content-node graphdb nginx; fi ;;',
    // up: content-node comes up answering the release the compose file names, and each
    // service named runs (nginx not, with STUB_NGINX_DOWN: it could not bind); stop
    // stops those named.
    '      up)',
    '        [ -n "${STUB_UNHEALTHY:-}" ] || sed -nE "s/.*Release([0-9]+).*/\\1/p" docker-compose.yml > "$scratch/answers"',
    '        mkdir -p "$scratch/running"',
    '        for s in "${@:2}"; do case "$s" in -*) ;; nginx) [ -n "${STUB_NGINX_DOWN:-}" ] || echo 0 > "$scratch/running/$project-$s-1" ;; *) echo 0 > "$scratch/running/$project-$s-1" ;; esac; done ;;',
    '      stop) for s in "${@:2}"; do rm -f "$scratch/running/$project-$s-1"; done ;;',
    '      build)',
    '        n=$(( $(cat "$scratch/built" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$scratch/built"',
    // The image the name held stays, by its id, as docker keeps it.
    '        mkdir -p "$images"',
    // Under the name the script's build file gives, when compose is given it.
    '        name="$project-${@: -1}:latest"',
    '        if [[ ${COMPOSE_FILE:-} == *:.deploy-release.build.yml ]]; then name="$(grep -A1 "^  ${@: -1}:" .deploy-release.build.yml | sed -nE "s/^ +image: //p")"; fi',
    '        printf "sha256:%064d\\n" "$n" > "$images/$name" ;;',
    '    esac',
    '    exit 0 ;;',
    // tag: from a name, or from an id some name holds.
    '  "tag --")',
    '    from="$images/$3"',
    '    [[ $3 == sha256:* ]] && from="$(grep -l "^$3" "$images"/* | head -1)"',
    '    [ -f "$from" ] || exit 1',
    // The image the name held stays, by its id, as docker keeps it.
    '    mkdir -p "$(dirname "$images/$4")" && cp "$from" "$images/$4.tmp"',
    '    if [ -f "$images/$4" ] && ! cmp -s "$images/$4" "$images/$4.tmp"; then mv "$images/$4" "$images/untagged-$RANDOM$RANDOM"; fi',
    '    mv "$images/$4.tmp" "$images/$4"',
    '    exit 0 ;;',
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
    `#!/bin/bash\nscratch='${scratch}' bare='${bare}' repository='${REPOSITORY}' node='${process.execPath}' calls='${calls}'\nprintf '%s\\n' "${name} $*" >> "${calls}"\n${body}\n`,
    {
      mode: 0o755,
    }
  );

/**
 * Waits until no step holds the state folder's lock (or the deadline passes). A
 * detached step holds it a moment past recording its end, and a test that leaves one
 * running must not have the next test's step answered 75.
 */
function untilLockFree(deadline = Date.now() + 60_000): void {
  const lock = join(scratch, 'state/lock');
  while (
    existsSync(lock) &&
    statSync(lock).isFile() &&
    spawnSync('flock', ['-n', lock, 'true']).status !== 0 &&
    Date.now() <= deadline
  ) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
}
beforeEach(() => untilLockFree());

/**
 * Runs the script as the forced command does (no arguments), or as sudo does. A long
 * step answers `started <step> <release>` and runs detached: unless `detach` is asked
 * for, this waits for it to end and gives its log and exit code as the step's own.
 */
function run(
  options: {
    asked?: string;
    args?: string[];
    script?: string;
    env?: Record<string, string>;
    detach?: boolean;
  } = {}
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
  let status = result.status;
  let stdout = result.stdout + result.stderr;
  if (!options.detach && /^started \w+ \d+\n$/.test(stdout)) {
    const progress = join(scratch, 'state/progress');
    const deadline = Date.now() + 60_000;
    let text: string;
    for (;;) {
      text = existsSync(progress) ? readFileSync(progress, 'utf8') : '';
      if (/^state=(done|failed)$/m.test(text) || Date.now() > deadline) break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
    // The step records its end before it exits, and holds the lock until it does: wait
    // for the lock too, or the next step asked can find it held and answer 75.
    untilLockFree(deadline);
    status = Number(/^exit=(\d+)$/m.exec(text)?.[1] ?? NaN);
    stdout = readFileSync(join(scratch, 'state/last.log'), 'utf8');
  }
  const logged = readFileSync(calls, 'utf8').split('\n').filter(Boolean);
  return { status, stdout, calls: logged };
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
// What stage runs of the commit: its compose file's graph release, and next-release.sh,
// here a fake that logs how it was run.
const COMPOSE_99 = 'services:\n  graphdb:\n    image: reactome/graphdb_readonly:Release99\n';
writeFileSync(join(work, 'docker-compose.yml'), COMPOSE_99);
mkdirSync(join(work, 'deploy/graphdb'), { recursive: true });
writeFileSync(
  join(work, 'deploy/graphdb/next-release.sh'),
  `#!/bin/bash\nprintf '%s\\n' "next-release.sh $* COMPOSE_PROJECT=$COMPOSE_PROJECT CONTENT_NODE_ENV_FILE=$CONTENT_NODE_ENV_FILE\${HOST_GRAPH_UNIT:+ HOST_GRAPH_UNIT=$HOST_GRAPH_UNIT}" >> '${calls}'\n[ "$1" != fill ] || printf '%s\\n' "  fill files \${COMPOSE_FILE:-}" >> '${calls}'\nprintf '%s\\n' "  next-release from $(cd "$(dirname "$0")/../.." && pwd -P) as $(cd "$(dirname "$0")/../.." && pwd)" >> '${calls}'\ncase "$1" in\n  fill) [ -z "\${STUB_FILL_FAILS:-}" ] ;;\n  switch)\n    mkdir -p '${scratch}/graph'\n    if [ -z "\${STUB_GRAPH_FAILS:-}" ] && systemctl is-active --quiet -- "\${HOST_GRAPH_UNIT:-neo4j}"; then touch '${scratch}/graph/host'; [ -n "\${STUB_HOST_KEPT:-}" ] || { systemctl stop -- "\${HOST_GRAPH_UNIT:-neo4j}"; systemctl disable -- "\${HOST_GRAPH_UNIT:-neo4j}"; }; fi\n    if [ -z "\${STUB_GRAPH_FAILS:-}" ] || [ -n "\${STUB_GRAPH_MOVED:-}" ]; then\n      for c in "$COMPOSE_PROJECT" \${PREVIOUS_GRAPH_PROJECT:-}; do f='${scratch}/graph'/$c-graphdb-1; if [ ! -e "$f.saved" ]; then touch "$f.saved"; if [ -f "$f" ]; then cp "$f" "$f.before"; else rm -f "$f.before"; fi; fi; done\n      [ -z "\${PREVIOUS_GRAPH_PROJECT:-}" ] || [ ! -f '${scratch}/graph'/$PREVIOUS_GRAPH_PROJECT-graphdb-1 ] || sed -i 's/:true$/:false/' '${scratch}/graph'/$PREVIOUS_GRAPH_PROJECT-graphdb-1\n      sed -nE 's/.*(Release[0-9]+).*/reactome\\/graphdb_readonly:\\1:true/p' "$(dirname "$0")/../../docker-compose.yml" > '${scratch}/graph'/$COMPOSE_PROJECT-graphdb-1\n      printf '%s\\n' "  graph container started" >> '${calls}'\n    fi\n    exit "\${STUB_GRAPH_FAILS:-0}" ;;\n  cleanup) [ -z "\${STUB_CLEANUP_FAILS:-}" ] ;;\n  rollback)\n    [ -z "\${STUB_ROLLBACK_FAILS:-}" ] || exit 1\n    [ -z "\${STUB_ROLLBACK_NOOP:-}" ] || exit 0\n    for c in "$COMPOSE_PROJECT" \${STUB_ROLLBACK_OWN_ONLY:-\${PREVIOUS_GRAPH_PROJECT:-}}; do f='${scratch}/graph'/$c-graphdb-1; if [ "$c" = "$COMPOSE_PROJECT" ] && [ -n "\${PREVIOUS_GRAPH_PROJECT:-}" ]; then rm -f "$f.before"; [ ! -f "$f" ] || sed -i "s/:true$/:false/" "$f"; elif [ -f "$f.before" ]; then sed "s/:false$/:true/" "$f.before" > "$f"; rm -f "$f.before"; elif [ -f "$f" ]; then sed -i "s/:true$/:false/" "$f"; fi; rm -f "$f.saved"; done\n    if [ -f '${scratch}/graph/host' ]; then printf '%s\\n' "  graph containers stopped" >> '${calls}'; systemctl enable -- "\${HOST_GRAPH_UNIT:-neo4j}"; systemctl start -- "\${HOST_GRAPH_UNIT:-neo4j}" && rm -f '${scratch}/graph/host'; fi ;;\nesac\n`
);
git(work, 'add', '-A');
git(work, 'commit', '-q', '-m', 'good');
const good = git(work, 'rev-parse', 'HEAD');
git(work, 'checkout', '-q', '-b', 'pull');
writeFileSync(join(work, 'README'), 'a change under review\n');
git(work, 'add', '-A');
git(work, 'commit', '-q', '-m', 'pull');
const pull = git(work, 'rev-parse', 'HEAD');
git(work, 'checkout', '-q', 'main');
// On main, the installed script, but a compose file naming another graph release.
writeFileSync(join(work, 'docker-compose.yml'), COMPOSE_99.replace('Release99', 'Release98'));
git(work, 'commit', '-q', '-am', 'graph 98');
const graph98 = git(work, 'rev-parse', 'HEAD');
writeFileSync(join(work, 'docker-compose.yml'), COMPOSE_99);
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
// Where release-numbered folders are unpacked, root's (the test's) alone.
const releases = join(scratch, 'releases');
mkdirSync(releases, { mode: 0o755 });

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
  'COMPOSE_PROJECT=candidate',
  `RELEASES_DIR=${releases}`,
  'DISK_MARGIN=1.2',
  'BASE_NEED_BYTES=1000',
  '',
].join('\n');

/** Writes the settings, root's alone unless `mode` says otherwise. */
function settle(text = SETTINGS_TEXT, mode = 0o600): void {
  rmSync(settings, { force: true });
  writeFileSync(settings, text);
  chmodSync(settings, mode);
}

/** Where release `release`'s files are in S3 (here, a folder). */
const KEYS = (release = 99) => ({
  'solr-index': `${PREFIX}/${release}/solr/index.tgz`,
  'analysis-data': `${PREFIX}/${release}/analysis/analysis.bin`,
  'analysis-experiments': `${PREFIX}/${release}/analysis/experiments.bin`,
  'release-files': `${PREFIX}/${release}/files/files.tgz`,
});
const inS3 = (key: string) => join(scratch, 's3', BUCKET, key);
/** A file's size and SHA-256 as S3 holds it, or stand-ins for a file not there. */
function described(key: string): { bytes: number; sha256: string } {
  if (!existsSync(inS3(key))) return { bytes: 1000, sha256: '0'.repeat(64) };
  const bytes = readFileSync(inS3(key));
  return { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}
/** Release 99's files in S3: two archives (made with tar) and two data files. */
function putFiles(): void {
  const keys = KEYS();
  const from = join(scratch, 'made');
  rmSync(from, { recursive: true, force: true });
  mkdirSync(join(from, 'search/data'), { recursive: true });
  writeFileSync(join(from, 'search/data/index'), 'the search index\n');
  mkdirSync(join(from, 'files/diagram'), { recursive: true });
  writeFileSync(join(from, 'files/diagram/R-HSA-1.json'), '{}\n');
  for (const key of Object.values(keys)) mkdirSync(dirname(inS3(key)), { recursive: true });
  const tar = (folder: string, key: string) =>
    expect(spawnSync('tar', ['-czf', inS3(key), '-C', join(from, folder), '.']).status).toBe(0);
  tar('search', keys['solr-index']);
  tar('files', keys['release-files']);
  writeFileSync(inS3(keys['analysis-data']), 'analysis data\n');
  writeFileSync(inS3(keys['analysis-experiments']), 'experiments\n');
}
putFiles();

/** A manifest as the pipeline writes it: for `commit`, release 99, dev, unless told. */
function manifest(
  commit: string,
  {
    release = 99,
    target = 'dev' as 'dev' | 'production',
    keys = KEYS(release),
    listed = {} as Partial<Record<string, { bytes?: number; sha256?: string }>>,
  } = {}
): string {
  const result = write({
    release,
    target,
    commit,
    prefix: PREFIX,
    keys,
    listing: Object.entries(keys).map(([name, key]) => ({
      key,
      ...described(key),
      ...listed[name],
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
    expect(stdout).toMatch(/^check 99: disk: need \d+ bytes \(\d+\.\d GB\), free \d+ bytes/m);
    expect(stdout.replace(/^check 99: disk: .*\n/m, '')).toBe(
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
      .filter((call) => call.startsWith('docker ') && !call.startsWith('docker info'));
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
      expect(stdout).toContain("STATE_DIR is not root's");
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

/**
 * stage (T019). The serving checkout here holds a .env, an override and a .git of its
 * own that must never be used; the release's folders, root's (the test's) alone.
 */
// The serving checkout is a link the switch moves (README): here to the tree that
// served release 98, the operator's first checkout.
const checkout = join(scratch, 'checkout');
const oldTree = join(scratch, 'old-tree');
// It names the credentials file the settings name (CONTENT_NODE_ENV_FILE), as compose
// mounts the one the .env names, and the two folders content-node's interactor
// operations write (spec 033), which every deployment routes to it.
const psicquicCache = join(scratch, 'psicquic-cache');
const customInteractors = join(scratch, 'custom-interactors');
mkdirSync(psicquicCache);
mkdirSync(customInteractors);
const OLD_ENV = `REGISTRY=${REGISTRY}\nIMAGE_TAG=${'a'.repeat(40)}\nRELEASE_FILES_DIR=/old/files\nCOMPOSE_PROFILES=graph\nCONTENT_NODE_ENV_FILE=${join(scratch, 'credentials')}\nPSICQUIC_CACHE_DIR=${psicquicCache}\nCUSTOM_INTERACTORS_DIR=${customInteractors}\n`;
mkdirSync(join(oldTree, '.git/hooks'), { recursive: true });
writeFileSync(join(oldTree, '.git/config'), '[core]\n\thooksPath = /nowhere\n');
writeFileSync(join(oldTree, '.env'), OLD_ENV);
writeFileSync(join(oldTree, 'docker-compose.override.yml'), 'services: {}\n');
writeFileSync(join(oldTree, 'docker-compose.yml'), COMPOSE_99.replace('Release99', 'Release98'));
// Its next-release.sh, which a rollback runs once CHECKOUT names it again.
mkdirSync(join(oldTree, 'deploy/graphdb'), { recursive: true });
writeFileSync(
  join(oldTree, 'deploy/graphdb/next-release.sh'),
  readFileSync(join(work, 'deploy/graphdb/next-release.sh'))
);
chmodSync(join(oldTree, 'deploy/graphdb/next-release.sh'), 0o755);
symlinkSync(oldTree, checkout);
const user = spawnSync('id', ['-un'], { encoding: 'utf8' }).stdout.trim();
const group = spawnSync('id', ['-gn'], { encoding: 'utf8' }).stdout.trim();
// The credentials file content-node reads: here only what stage and switch check of it,
// a placeholder Solr's URL.
const credentials = join(scratch, 'credentials');
const CREDENTIALS = 'NEO4J_USER=neo4j\nSOLR_URL=http://127.0.0.1:8983/solr/reactome\n';
writeFileSync(credentials, CREDENTIALS, { mode: 0o600 });
const STAGE_SETTINGS = [
  SETTINGS_TEXT.trimEnd(),
  `CHECKOUT=${checkout}`,
  '# the graph credentials file, which stage only passes on',
  `CONTENT_NODE_ENV_FILE=${join(scratch, 'credentials')}`,
  `SERVICE_OWNERS=search=${user}:${group},analysis=${user}:${group},files=${user}:${group}`,
  '',
].join('\n');

/** Starts stage tests afresh: nothing staged, no tree, no image. */
function unstage(): void {
  rmSync(join(releases, '99'), { recursive: true, force: true });
  rmSync(join(state, 'stage'), { recursive: true, force: true });
  rmSync(join(state, 'trees'), { recursive: true, force: true });
  spawnSync('/usr/bin/git', ['--git-dir', mirror, 'worktree', 'prune']);
  forgetImages();
}
const tree = join(state, 'trees', good);
const downloads = (calls: string[]) =>
  calls.filter((call) => call.startsWith('aws ') && !call.includes('/website/manifest-'));

describe('stage (T019)', () => {
  it('stages the release in its own tree, changing nothing that serves', () => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    const { status, stdout, calls } = step('stage');
    expect(status, stdout).toBe(0);
    expect(stdout).toMatch(new RegExp(`^stage 99: tree at ${good}: made$`, 'm'));
    expect(stdout.endsWith(`stage 99: staged 99 ${good}\nstage 99: ok\n`), stdout).toBe(true);
    // The tree: a worktree of the script's own repository, at the commit, in STATE_DIR.
    const gitCalls = calls.filter(
      (call) =>
        call.startsWith('git ') && call !== `git init --quiet --bare --template= -- ${mirror}`
    );
    expect(gitCalls.filter((call) => !call.startsWith(`git --git-dir=${mirror}`))).toEqual([]);
    expect(
      gitCalls.some((call) => call.includes(` worktree add --quiet --detach -- ${tree} ${good}`))
    ).toBe(true);
    expect(calls.some((call) => call.includes(checkout) && !call.startsWith('cp '))).toBe(false);
    expect(readFileSync(join(tree, 'docker-compose.yml'), 'utf8')).toBe(COMPOSE_99);
    // Its .env: the checkout's, at the release's tag and folders.
    expect(readFileSync(join(tree, '.env'), 'utf8')).toBe(
      [
        `REGISTRY=${REGISTRY}`,
        `IMAGE_TAG=${good}`,
        `RELEASE_FILES_DIR=${releases}/99/files`,
        'COMPOSE_PROFILES=graph',
        `CONTENT_NODE_ENV_FILE=${join(scratch, 'credentials')}`,
        `PSICQUIC_CACHE_DIR=${psicquicCache}`,
        `CUSTOM_INTERACTORS_DIR=${customInteractors}`,
        `DIAGRAM_FILES_DIR=${releases}/99/files/diagram`,
        '',
      ].join('\n')
    );
    expect(existsSync(join(tree, 'docker-compose.override.yml'))).toBe(true);
    // Pulled, filled and built, in the tree, one build at a time; nothing started.
    const work = calls.filter((call) => /^(docker (compose|tag)|next-release| {2}in )/.test(call));
    expect(work).toEqual([
      'docker compose -p candidate pull --quiet --ignore-buildable',
      `  in ${tree}`,
      `next-release.sh fill COMPOSE_PROJECT=candidate CONTENT_NODE_ENV_FILE=${join(scratch, 'credentials')}`,
      'docker compose -p candidate build --quiet -- java-library',
      `  in ${tree}`,
      'docker compose -p candidate build --quiet -- pdf-export',
      `  in ${tree}`,
    ]);
    expect(calls.filter((call) => /\b(up|restart|stop|start|down|systemctl)\b/.test(call))).toEqual(
      []
    );
    // The files, checked and unpacked into the release's folders.
    expect(readFileSync(join(releases, '99/search/data/index'), 'utf8')).toBe('the search index\n');
    expect(readFileSync(join(releases, '99/files/diagram/R-HSA-1.json'), 'utf8')).toBe('{}\n');
    expect(readFileSync(join(releases, '99/analysis/analysis.bin'), 'utf8')).toBe(
      'analysis data\n'
    );
    expect(readFileSync(join(releases, '99/analysis/experiments.bin'), 'utf8')).toBe(
      'experiments\n'
    );
    // Each archive unpacked as its owner, never as root.
    expect(calls.filter((call) => call.startsWith('setpriv '))).toEqual([
      expect.stringMatching(
        /^setpriv --reuid=\d+ --regid=\d+ --clear-groups -- tar -z -x --no-same-owner --no-same-permissions -f - -C \S+\/99\/search$/
      ),
      expect.stringMatching(
        /^setpriv --reuid=\d+ --regid=\d+ --clear-groups -- tar -z -x --no-same-owner --no-same-permissions -f - -C \S+\/99\/files$/
      ),
    ]);
    expect(downloads(calls)).toHaveLength(4);
    expect(readdirSync(releases)).toEqual(['99']);
  });

  it('done again, fetches, builds and unpacks nothing again', () => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    expect(step('stage').status).toBe(0);
    const { status, stdout, calls } = step('stage');
    expect(status, stdout).toBe(0);
    expect(downloads(calls)).toEqual([]);
    expect(calls.filter((call) => / build | worktree add |^setpriv /.test(call))).toEqual([]);
    for (const what of [
      `tree at ${good}`,
      'java-library',
      'pdf-export',
      'solr-index',
      'release-files',
    ])
      expect(stdout).toContain(`${what}: already`);
  });

  it('refuses a file one byte short of the manifest, unpacking nothing', () => {
    settle(STAGE_SETTINGS);
    const key = KEYS()['release-files'];
    // The checksum is the file's own: only its size tells it is short.
    publish(manifest(good, { listed: { 'release-files': { bytes: described(key).bytes + 1 } } }));
    unstage();
    const { status, stdout } = step('stage');
    expect(status, stdout).toBe(66);
    expect(stdout).toContain(`release-files is ${described(key).bytes} bytes, not the manifest's`);
    expect(existsSync(join(releases, '99/files'))).toBe(false);
    expect(existsSync(join(releases, '.incoming-99'))).toBe(false);
  });

  it("refuses a file whose SHA-256 is not the manifest's, unpacking nothing", () => {
    settle(STAGE_SETTINGS);
    publish(manifest(good, { listed: { 'solr-index': { sha256: 'f'.repeat(64) } } }));
    unstage();
    const { status, stdout } = step('stage');
    expect(status, stdout).toBe(66);
    expect(stdout).toContain("solr-index's SHA-256 is not the manifest's");
    expect(existsSync(join(releases, '99/search'))).toBe(false);
  });

  it('refuses a commit whose compose file names another graph release, before pulling', () => {
    settle(STAGE_SETTINGS);
    publish(manifest(graph98));
    unstage();
    const { status, stdout, calls } = step('stage');
    expect(status, stdout).toBe(66);
    expect(stdout).toContain(
      `commit ${graph98}'s docker-compose.yml names graph release 98, not 99`
    );
    expect(
      calls.filter(
        (call) =>
          call.startsWith('docker compose') ||
          call.startsWith('aws s3 cp --only-show-errors s3://release-bucket/releases/99/s')
      )
    ).toEqual([]);
  });

  it('refuses to unpack again over a file staged with other contents', () => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    expect(step('stage').status).toBe(0);
    writeFileSync(join(state, 'stage/99/solr-index'), `${'e'.repeat(64)}\n`);
    const { status, stdout } = step('stage');
    expect(status, stdout).toBe(68);
    expect(stdout).toContain('solr-index is staged with other contents');
    expect(readFileSync(join(releases, '99/search/data/index'), 'utf8')).toBe('the search index\n');
  });

  it('makes again a folder an interrupted stage left, and a tree changed since', () => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    expect(step('stage').status).toBe(0);
    // As a stage stopped while unpacking leaves it: marked as being staged, not staged.
    rmSync(join(state, 'stage/99/release-files'));
    writeFileSync(join(state, 'stage/99/release-files.partial'), '');
    writeFileSync(join(releases, '99/files/half'), '');
    writeFileSync(join(tree, 'docker-compose.yml'), 'changed\n');
    const { status, stdout, calls } = step('stage');
    expect(status, stdout).toBe(0);
    expect(stdout).toContain(`tree at ${good}: made`);
    expect(readFileSync(join(tree, 'docker-compose.yml'), 'utf8')).toBe(COMPOSE_99);
    expect(downloads(calls)).toEqual([
      `aws s3 cp --only-show-errors s3://${BUCKET}/${KEYS()['release-files']} ${releases}/.incoming-99/release-files`,
    ]);
    expect(existsSync(join(releases, '99/files/half'))).toBe(false);
  });

  it("builds under the commit's name, never touching compose's serving tag", () => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    mkdirSync(join(scratch, 'images'), { recursive: true });
    const serving = `sha256:${'5'.repeat(64)}`;
    writeFileSync(join(scratch, 'images/candidate-java-library:latest'), `${serving}\n`);
    expect(step('stage').status).toBe(0);
    expect(readFileSync(join(scratch, 'images/candidate-java-library:latest'), 'utf8')).toBe(
      `${serving}\n`
    );
    expect(existsSync(join(scratch, `images/candidate-java-library:${good}`))).toBe(true);
    expect(existsSync(join(scratch, `images/candidate-pdf-export:${good}`))).toBe(true);
    expect(existsSync(join(scratch, 'images/candidate-pdf-export:latest'))).toBe(false);
  });

  it.each([
    ['fails to pull', { STUB_COMPOSE_PULL_FAILS: '1' }, 'could not pull the images'],
    ['fails to fill the graph', { STUB_FILL_FAILS: '1' }, 'could not fill the graph'],
  ])('fails (exit 1) when it %s, unpacking nothing', (_, env, why) => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    const { status, stdout } = step('stage', env);
    expect(status, stdout).toBe(1);
    expect(stdout).toContain(why);
    expect(existsSync(join(releases, '99'))).toBe(false);
  });

  it('refuses (68) a folder there that it did not stage, leaving it as it is', () => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    // As on a server set up by hand: release 99's files there, serving, unrecorded.
    mkdirSync(join(releases, '99/files'), { recursive: true });
    writeFileSync(join(releases, '99/files/serving'), '');
    const { status, stdout } = step('stage');
    expect(status, stdout).toBe(68);
    expect(stdout).toContain(
      "release 99's release-files is there, but was not staged by this script"
    );
    expect(existsSync(join(releases, '99/files/serving'))).toBe(true);
  });

  it("gives each kind its owner, and keeps the analysis folder root's", () => {
    const other = spawnSync('id', ['-Gn'], { encoding: 'utf8' })
      .stdout.trim()
      .split(' ')
      .find((name) => name !== group);
    if (!other) return;
    settle(
      STAGE_SETTINGS.replace(
        /^SERVICE_OWNERS=.*$/m,
        `SERVICE_OWNERS=search=${user}:${group},analysis=${user}:${other},files=${user}:${other}`
      )
    );
    publish(manifest(good));
    unstage();
    const { status, stdout } = step('stage');
    expect(status, stdout).toBe(0);
    const gid = (path: string) => statSync(path).gid;
    const primary = gid(releases);
    expect(gid(join(releases, '99/search'))).toBe(primary);
    expect(gid(join(releases, '99/files'))).not.toBe(primary);
    expect(gid(join(releases, '99/analysis/analysis.bin'))).not.toBe(primary);
    // The folder root's: its owner's file was moved in whole, not written there.
    expect(gid(join(releases, '99/analysis'))).toBe(primary);
  });

  it.each([
    ['.env', 0o664],
    ['docker-compose.override.yml', 0o646],
  ])("fails, staging nothing, with the checkout's %s writable by others", (file, mode) => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    chmodSync(join(checkout, file), mode);
    try {
      const { status, stdout, calls } = step('stage');
      expect(status, stdout).toBe(1);
      expect(stdout).toContain("is not root's");
      expect(calls.filter((call) => call.startsWith('docker compose'))).toEqual([]);
    } finally {
      chmodSync(join(checkout, file), 0o644);
    }
  });

  it("drops the tree's override when the checkout no longer has one", () => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    expect(step('stage').status).toBe(0);
    expect(existsSync(join(tree, 'docker-compose.override.yml'))).toBe(true);
    rmSync(join(checkout, 'docker-compose.override.yml'));
    try {
      expect(step('stage').status).toBe(0);
      expect(existsSync(join(tree, 'docker-compose.override.yml'))).toBe(false);
    } finally {
      writeFileSync(join(checkout, 'docker-compose.override.yml'), 'services: {}\n');
    }
  });

  it.each([
    ['none', '', 'docker-compose.yml:docker-compose.override.yml'],
    [
      "dev's",
      'COMPOSE_FILE=docker-compose.yml:docker-compose.override.yml:deploy/compose-ports.yml\n',
      'docker-compose.yml:docker-compose.override.yml:deploy/compose-ports.yml',
    ],
  ])('pulls and builds with the same compose files, the .env naming %s', (_, line, files) => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    const before = readFileSync(join(checkout, '.env'), 'utf8');
    writeFileSync(join(checkout, '.env'), before + line);
    try {
      const { status, stdout, calls } = step('stage');
      expect(status, stdout).toBe(0);
      expect(calls).toContain(`  fill files ${files}`);
      expect(calls.filter((call) => call.startsWith('  files '))).toEqual([
        `  files ${files}`,
        `  files ${files}:.deploy-release.build.yml`,
        `  files ${files}:.deploy-release.build.yml`,
      ]);
    } finally {
      writeFileSync(join(checkout, '.env'), before);
    }
  });

  it.each([
    [
      'with a comment',
      'COMPOSE_FILE=docker-compose.yml # local\n',
      'not files separated by colons',
    ],
    ['quoted', 'COMPOSE_FILE="docker-compose.yml"\n', 'not files separated by colons'],
    [
      'twice',
      'COMPOSE_FILE=docker-compose.yml\nCOMPOSE_FILE=docker-compose.yml\n',
      'more than once',
    ],
    ['outside the tree', `COMPOSE_FILE=${scratch}/other/docker-compose.yml\n`, 'outside the tree'],
    ['climbing out', 'COMPOSE_FILE=../other/docker-compose.yml\n', 'outside the tree'],
    ['with another separator', 'COMPOSE_PATH_SEPARATOR=,\n', 'COMPOSE_PATH_SEPARATOR'],
    ['as YAML', 'COMPOSE_FILE: docker-compose.yml\n', 'not files separated by colons'],
    ['with another separator, as YAML', 'COMPOSE_PATH_SEPARATOR: ,\n', 'COMPOSE_PATH_SEPARATOR'],
  ])('fails, running no compose, with a COMPOSE_FILE %s', (_, line, why) => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    const before = readFileSync(join(checkout, '.env'), 'utf8');
    writeFileSync(join(checkout, '.env'), before + line);
    try {
      const { status, stdout, calls } = step('stage');
      expect(status, stdout).toBe(1);
      expect(stdout).toContain(why);
      expect(calls.filter((call) => call.startsWith('docker compose'))).toEqual([]);
    } finally {
      writeFileSync(join(checkout, '.env'), before);
    }
  });

  it('refuses (68) an analysis file there that it did not stage, before changing the other', () => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    mkdirSync(join(releases, '99/analysis'), { recursive: true, mode: 0o755 });
    writeFileSync(join(releases, '99/analysis/experiments.bin'), 'serving\n');
    const { status, stdout, calls } = step('stage');
    expect(status, stdout).toBe(68);
    expect(stdout).toContain("release 99's analysis-experiments is there");
    expect(existsSync(join(releases, '99/analysis/analysis.bin'))).toBe(false);
    expect(downloads(calls)).toEqual([]);
  });

  it("fails with release <NN>'s folder writable by others, staging nothing", () => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    mkdirSync(join(releases, '99'), { mode: 0o775 });
    chmodSync(join(releases, '99'), 0o775);
    const { status, stdout, calls } = step('stage');
    expect(status, stdout).toBe(1);
    expect(stdout).toContain("release 99's folder is not root's");
    expect(downloads(calls)).toEqual([]);
  });

  it("fails with the checkout's .env a link", () => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    const env = join(checkout, '.env');
    const kept = join(scratch, 'env-kept');
    writeFileSync(kept, readFileSync(env));
    rmSync(env);
    symlinkSync(kept, env);
    try {
      const { status, stdout } = step('stage');
      expect(status, stdout).toBe(1);
      expect(stdout).toContain("the checkout's .env is not a file");
    } finally {
      rmSync(env);
      writeFileSync(env, readFileSync(kept));
      rmSync(kept);
    }
  });

  it('fails with an existing analysis folder others can write, staging nothing', () => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    mkdirSync(join(releases, '99/analysis'), { recursive: true });
    chmodSync(join(releases, '99/analysis'), 0o777);
    const { status, stdout, calls } = step('stage');
    expect(status, stdout).toBe(1);
    expect(stdout).toContain("release 99's analysis folder is not root's");
    expect(downloads(calls)).toEqual([]);
  });

  it('takes a staged file as staged, whatever stray half-done mark lies beside it', () => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    expect(step('stage').status).toBe(0);
    writeFileSync(join(state, 'stage/99/release-files.partial'), '');
    const { status, stdout, calls } = step('stage');
    expect(status, stdout).toBe(0);
    expect(stdout).toContain('release-files: already staged');
    expect(downloads(calls)).toEqual([]);
  });

  it('refuses (68) a staged file replaced by a link to nothing, before pulling or building', () => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    expect(step('stage').status).toBe(0);
    rmSync(join(releases, '99/files'), { recursive: true });
    symlinkSync(join(scratch, 'nothing-here'), join(releases, '99/files'));
    rmSync(join(scratch, 'images', `candidate-java-library:${good}`));
    const { status, stdout, calls } = step('stage');
    expect(status, stdout).toBe(68);
    expect(stdout).toContain('is a link to nothing');
    expect(calls.filter((call) => call.startsWith('docker compose'))).toEqual([]);
  });

  it('refuses (66) two analysis files of one name', () => {
    settle(STAGE_SETTINGS);
    const keys = { ...KEYS(), 'analysis-experiments': `${PREFIX}/99/other/analysis.bin` };
    publish(manifest(good, { keys }));
    unstage();
    const { status, stdout } = step('stage');
    expect(status, stdout).toBe(66);
    expect(stdout).toContain('the two analysis files have one name');
  });

  it.each([
    [
      'an owner for a kind twice',
      `search=${user}:${group},search=${user}:${group},files=${user}:${group}`,
      'names search twice',
    ],
    [
      'no owner for analysis',
      `search=${user}:${group},files=${user}:${group}`,
      'no owner for analysis',
    ],
    [
      'an unknown kind',
      `search=${user}:${group},analysis=${user}:${group},files=${user}:${group},other=${user}:${group}`,
      'names other',
    ],
    [
      'root',
      `search=root:root,analysis=${user}:${group},files=${user}:${group}`,
      "search's owner is root",
    ],
    [
      'a user that does not exist',
      `search=nosuchuser9:${group},analysis=${user}:${group},files=${user}:${group}`,
      'no user',
    ],
  ])('fails with SERVICE_OWNERS naming %s, staging nothing', (_, owners, why) => {
    settle(STAGE_SETTINGS.replace(/^SERVICE_OWNERS=.*$/m, `SERVICE_OWNERS=${owners}`));
    publish(manifest(good));
    unstage();
    const { status, stdout, calls } = step('stage');
    expect(status, stdout).toBe(1);
    expect(stdout).toContain(why);
    expect(calls.filter((call) => call.startsWith('docker compose'))).toEqual([]);
  });

  it('fails with a releases folder others can write, staging nothing', () => {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    chmodSync(releases, 0o777);
    try {
      const { status, stdout } = step('stage');
      expect(status, stdout).toBe(1);
      expect(stdout).toContain("RELEASES_DIR is not root's");
    } finally {
      chmodSync(releases, 0o755);
    }
  });
});

/**
 * switch and rollback (T020), on a server already on the stack: release 98 serves from
 * the old tree, its search index, analysis files and results where Solr and Tomcat read
 * them, through links the switch moves.
 */
const serving = join(scratch, 'serving');
const SWITCH_SETTINGS = [
  STAGE_SETTINGS.trimEnd(),
  `SOLR_CORE_DIR=${join(serving, 'solr-core')}`,
  'SOLR_UNIT=solr',
  'TOMCAT_UNIT=tomcat9',
  `ANALYSIS_DATA_LINK=${join(serving, 'input/analysis.bin')}`,
  `EXPERIMENTS_LINK=${join(serving, 'experiments/experiments.bin')}`,
  `ANALYSIS_RESULTS_DIR=${join(serving, 'results')}`,
  '',
].join('\n');

/** Release 98 serving, as before any switch; release 99 staged unless told not to. */
function serveOld({ stage = true } = {}): void {
  rmSync(serving, { recursive: true, force: true });
  for (const folder of ['old/search', 'old/analysis', 'input', 'experiments', 'results'])
    mkdirSync(join(serving, folder), { recursive: true });
  writeFileSync(join(serving, 'old/analysis/analysis.bin'), 'old analysis\n');
  writeFileSync(join(serving, 'old/analysis/experiments.bin'), 'old experiments\n');
  symlinkSync(join(serving, 'old/search'), join(serving, 'solr-core'));
  symlinkSync(join(serving, 'old/analysis/analysis.bin'), join(serving, 'input/analysis.bin'));
  symlinkSync(
    join(serving, 'old/analysis/experiments.bin'),
    join(serving, 'experiments/experiments.bin')
  );
  writeFileSync(join(serving, 'results/a-result'), '');
  rmSync(checkout, { force: true });
  symlinkSync(oldTree, checkout);
  writeFileSync(join(oldTree, '.env'), OLD_ENV);
  writeFileSync(join(scratch, 'answers'), '98');
  rmSync(join(scratch, 'graph'), { recursive: true, force: true });
  mkdirSync(join(scratch, 'graph'));
  writeFileSync(
    join(scratch, 'graph/candidate-graphdb-1'),
    'reactome/graphdb_readonly:Release98:true\n'
  );
  rmSync(join(state, 'record'), { force: true });
  for (const name of readdirSync(state))
    if (/^previous-.*\.env$/.test(name)) rmSync(join(state, name), { force: true });
  for (const name of ['current-search', 'current-analysis', 'current-files'])
    rmSync(join(releases, name), { force: true });
  rmSync(join(scratch, 'running'), { recursive: true, force: true });
  rmSync(join(scratch, 'units'), { recursive: true, force: true });
  if (stage) {
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    const staged = step('stage');
    expect(staged.status, staged.stdout).toBe(0);
  }
  settle(SWITCH_SETTINGS);
  // The stack's published image at the serving tags, and the graph's read-only images
  // and their volumes, as docker holds them.
  mkdirSync(join(scratch, 'images', REGISTRY), { recursive: true });
  writeFileSync(
    join(scratch, 'images', REGISTRY, `content-node:${good}`),
    // Labelled with its commit, as the manifest's check requires.
    `sha256:${'9'.repeat(64)} ${good}\n`
  );
  for (const release of [98, 99]) {
    mkdirSync(join(scratch, 'images/reactome'), { recursive: true });
    writeFileSync(
      join(scratch, `images/reactome/graphdb_readonly:Release${release}`),
      `sha256:${String(release).repeat(32)}\n`
    );
    rmSync(join(scratch, `volumes/candidate_graphdb-release${release}`), {
      recursive: true,
      force: true,
    });
    mkdirSync(join(scratch, `volumes/candidate_graphdb-release${release}`), { recursive: true });
  }
}
const imageTag = (path: string) => /^IMAGE_TAG=(.*)$/m.exec(readFileSync(path, 'utf8'))?.[1];

describe('switch and rollback (T020)', () => {
  it('switches to the staged release: every serving part moved, and recorded', () => {
    serveOld();
    const { status, stdout, calls } = step('switch');
    expect(status, stdout).toBe(0);
    expect(stdout.endsWith(`switch 99: serving 99 ${good}\nswitch 99: ok\n`), stdout).toBe(true);
    expect(readlinkSync(checkout)).toBe(tree);
    expect(imageTag(join(checkout, '.env'))).toBe(good);
    expect(readlinkSync(join(serving, 'solr-core'))).toBe(join(releases, '99/search'));
    expect(readlinkSync(join(serving, 'input/analysis.bin'))).toBe(
      join(releases, '99/analysis/analysis.bin')
    );
    expect(readlinkSync(join(serving, 'experiments/experiments.bin'))).toBe(
      join(releases, '99/analysis/experiments.bin')
    );
    expect(readlinkSync(join(releases, 'current-files'))).toBe(join(releases, '99/files'));
    expect(readdirSync(join(serving, 'results'))).toEqual([]);
    const work = calls.filter((call) =>
      /^(docker (compose|tag)|next-release|systemctl (?!is-active)| {2}in )/.test(call)
    );
    expect(work).toEqual([
      `docker tag -- candidate-java-library:${good} candidate-java-library:latest`,
      `docker tag -- candidate-pdf-export:${good} candidate-pdf-export:latest`,
      'systemctl restart -- solr',
      `next-release.sh switch COMPOSE_PROJECT=candidate CONTENT_NODE_ENV_FILE=${join(scratch, 'credentials')}`,
      'docker compose -p candidate config --services',
      `  in ${checkout}`,
      'docker compose -p candidate up -d --quiet-pull -- content-node nginx',
      `  in ${checkout}`,
    ]);
    // The record of what served before, for the rollback.
    const record = readFileSync(join(state, 'record'), 'utf8');
    expect(record).toContain(`previous_release=98\n`);
    expect(record).toContain(`previous_tree=${oldTree}\n`);
    expect(record).toContain(`previous_image_tag=${'a'.repeat(40)}\n`);
    expect(readFileSync(join(state, `previous-99-${good}.env`), 'utf8')).toBe(OLD_ENV);
  });

  // The day the release went live, for the site's release line: the graph's own date
  // is the day it was built, days before. Paired with its release, in the release's
  // .env, which compose gives content-node; the rollback's .env is the one kept, so
  // the release before is back with its own day.
  it("records the day it went live in the release's .env, and the rollback puts back the day before's", () => {
    serveOld();
    writeFileSync(join(oldTree, '.env'), `${OLD_ENV}RELEASE_LIVE=98:2026-09-18\n`);
    const live = (file: string) => readFileSync(file, 'utf8').match(/^RELEASE_LIVE=.*$/gm);
    const { status, stdout } = step('switch', { STUB_TODAY: '2026-12-19' });
    expect(status, stdout).toBe(0);
    expect(live(join(checkout, '.env'))).toEqual(['RELEASE_LIVE=99:2026-12-19']);
    const back = step('rollback');
    expect(back.status, back.stdout).toBe(0);
    expect(readlinkSync(checkout)).toBe(oldTree);
    expect(live(join(checkout, '.env'))).toEqual(['RELEASE_LIVE=98:2026-09-18']);
  });

  it("gives compose no RELEASE_LIVE of the caller's: compose prefers it to the .env's", () => {
    serveOld();
    rmSync(join(scratch, 'compose-live'), { force: true });
    const { status, stdout } = step('switch', { RELEASE_LIVE: '1:2000-01-01' });
    expect(status, stdout).toBe(0);
    expect(existsSync(join(scratch, 'compose-live'))).toBe(false);
  });

  it('stages a release with no day it went live: only the switch says it', () => {
    serveOld({ stage: false });
    writeFileSync(join(oldTree, '.env'), `${OLD_ENV}RELEASE_LIVE=98:2026-09-18\n`);
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    const staged = step('stage');
    expect(staged.status, staged.stdout).toBe(0);
    expect(readFileSync(join(tree, '.env'), 'utf8')).not.toContain('RELEASE_LIVE');
  });

  it('done again, says so and moves nothing', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    const { status, stdout, calls } = step('switch');
    expect(status, stdout).toBe(0);
    expect(stdout).toContain(`release 99 at ${good} already serves`);
    expect(
      calls.filter((call) =>
        /^(docker (compose|tag)|next-release|systemctl (?!is-active))/.test(call)
      )
    ).toEqual([]);
  });

  it('rolls itself back when the release does not come up: the old tag back in .env', () => {
    serveOld();
    const { status, stdout, calls } = step('switch', { STUB_UNHEALTHY: '1' });
    expect(status, stdout).toBe(1);
    expect(stdout).toContain('content-node answers 98, not 99');
    expect(stdout).toContain('the switch failed, and was rolled back');
    expect(readlinkSync(checkout)).toBe(oldTree);
    expect(imageTag(join(checkout, '.env'))).toBe('a'.repeat(40));
    expect(readlinkSync(join(serving, 'solr-core'))).toBe(join(serving, 'old/search'));
    expect(readlinkSync(join(serving, 'input/analysis.bin'))).toBe(
      join(serving, 'old/analysis/analysis.bin')
    );
    expect(existsSync(join(releases, 'current-files'))).toBe(false);
    expect(calls).toContain(
      `next-release.sh rollback COMPOSE_PROJECT=candidate CONTENT_NODE_ENV_FILE=${join(scratch, 'credentials')}`
    );
    expect(calls.filter((call) => call.startsWith('  in '))).toContain(`  in ${checkout}`);
  });

  // The release content-node serves is its version answer: its health report holds more
  // than the release (a nested `release` once passed the wait for the new release as
  // soon as content-node restarted), and says the release whatever the graph does.
  it('reads the release content-node serves from its version answer, never its health report', () => {
    serveOld();
    const nested = step('switch', { STUB_UNHEALTHY: '1', STUB_NESTED: '99' });
    expect(nested.status, nested.stdout).toBe(1);
    expect(nested.stdout).toContain('content-node answers 98, not 99');
    expect(nested.stdout).toContain('the switch failed, and was rolled back');
    expect(readFileSync(join(state, 'record'), 'utf8')).toContain('previous_release=98\n');
    serveOld();
    // Up on 99, its report saying so, its version not answering: not served.
    const down = step('switch', { STUB_VERSION_FAILS: '1' });
    expect(down.status, down.stdout).toBe(1);
    expect(down.stdout).toContain('the switch failed, and was rolled back');
    expect(readlinkSync(checkout)).toBe(oldTree);
  });

  it("when the graph's switch fails, goes back without asking next-release.sh to roll back again", () => {
    serveOld();
    // Exit 2: next-release.sh refused, changing nothing.
    const { status, stdout, calls } = step('switch', { STUB_GRAPH_FAILS: '2' });
    expect(status, stdout).toBe(1);
    expect(readlinkSync(checkout)).toBe(oldTree);
    expect(calls.filter((call) => call.startsWith('next-release.sh rollback'))).toEqual([]);
  });

  it("restarts beta's graph readers that run, and nothing else of beta's, when BETA_PROJECT is set", () => {
    serveOld();
    settle(`${SWITCH_SETTINGS}BETA_PROJECT=beta\n`);
    mkdirSync(join(scratch, 'running'), { recursive: true });
    for (const name of ['beta-content-node-1', 'beta-render-1', 'beta-app-1'])
      writeFileSync(join(scratch, 'running', name), '');
    const { status, stdout, calls } = step('switch');
    expect(status, stdout).toBe(0);
    expect(calls.filter((call) => call.startsWith('docker restart'))).toEqual([
      'docker restart -- beta-content-node-1',
      'docker restart -- beta-render-1',
    ]);
  });

  it('refuses a release not staged at the commit, with 68, moving nothing', () => {
    serveOld({ stage: false });
    publish(manifest(good));
    rmSync(join(state, 'stage'), { recursive: true, force: true });
    const { status, stdout, calls } = step('switch');
    expect(status, stdout).toBe(68);
    expect(stdout).toContain('is not staged');
    expect(readlinkSync(checkout)).toBe(oldTree);
    expect(
      calls.filter((call) =>
        /^(docker (compose|tag)|next-release|systemctl (?!is-active))/.test(call)
      )
    ).toEqual([]);
  });

  it("fails with one of the first move's two units set without the other, moving nothing", () => {
    for (const unit of ['OLD_WEB_UNIT=apache2', 'HOST_GRAPH_UNIT=neo4j']) {
      serveOld();
      settle(`${SWITCH_SETTINGS}${unit}\n`);
      const { status, stdout, calls } = step('switch');
      expect(status, stdout).toBe(1);
      expect(stdout).toContain('OLD_WEB_UNIT and HOST_GRAPH_UNIT are set together');
      expect(readlinkSync(checkout)).toBe(oldTree);
      expect(calls.filter((call) => /^(docker (compose|tag)|next-release)/.test(call))).toEqual([]);
    }
  });

  it('rolls a switch back to what the record says served, and says so done again', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    const { status, stdout, calls } = step('rollback');
    expect(status, stdout).toBe(0);
    expect(
      stdout.endsWith(`rollback 99: serving 98 ${'a'.repeat(40)}\nrollback 99: ok\n`),
      stdout
    ).toBe(true);
    expect(readlinkSync(checkout)).toBe(oldTree);
    expect(imageTag(join(checkout, '.env'))).toBe('a'.repeat(40));
    expect(readlinkSync(join(serving, 'solr-core'))).toBe(join(serving, 'old/search'));
    expect(calls).toContain(
      `next-release.sh rollback COMPOSE_PROJECT=candidate CONTENT_NODE_ENV_FILE=${join(scratch, 'credentials')}`
    );
    const again = step('rollback');
    expect(again.status, again.stdout).toBe(0);
    expect(again.stdout).toContain('already rolled back');
  });

  it('after a rollback that failed part way, the next rollback does it all again', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    const failed = step('rollback', { STUB_SYSTEMCTL_FAILS: '1' });
    expect(failed.status, failed.stdout).toBe(1);
    const again = step('rollback');
    expect(again.status, again.stdout).toBe(0);
    expect(again.stdout).not.toContain('already rolled back');
    expect(again.calls).toContain('systemctl restart -- solr');
    expect(readlinkSync(join(serving, 'solr-core'))).toBe(join(serving, 'old/search'));
  });

  it('staging again the release that serves changes nothing, its override kept', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    settle(STAGE_SETTINGS);
    const { status, stdout, calls } = step('stage');
    expect(status, stdout).toBe(0);
    expect(stdout).toContain('serves from its tree: nothing to stage');
    expect(existsSync(join(checkout, 'docker-compose.override.yml'))).toBe(true);
    expect(calls.filter((call) => /^docker compose|worktree/.test(call))).toEqual([]);
  });

  it("rolls back without the graph's rollback when the switch never started it, restarting Tomcat", () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    // As a switch stopped after moving the links, before the graph's switch.
    const record = join(state, 'record');
    writeFileSync(
      record,
      readFileSync(record, 'utf8')
        .replace('state=switched', 'state=switching')
        .replace('graph=started', 'graph=')
    );
    const { status, stdout, calls } = step('rollback');
    expect(status, stdout).toBe(0);
    expect(calls.filter((call) => call.startsWith('next-release.sh rollback'))).toEqual([]);
    expect(calls).toContain('systemctl restart -- tomcat9');
  });

  it("restarts Tomcat when the graph's switch failed, so it reads the analysis files moved back", () => {
    serveOld();
    const { status, calls } = step('switch', { STUB_GRAPH_FAILS: '1' });
    expect(status).toBe(1);
    expect(calls).toContain('systemctl restart -- tomcat9');
  });

  it('puts back the .env and the images that served', () => {
    serveOld();
    mkdirSync(join(scratch, 'images'), { recursive: true });
    const served = `sha256:${'4'.repeat(64)}`;
    writeFileSync(join(scratch, 'images/candidate-java-library:latest'), `${served}\n`);
    expect(step('switch').status).toBe(0);
    expect(readFileSync(join(scratch, 'images/candidate-java-library:latest'), 'utf8')).not.toBe(
      `${served}\n`
    );
    writeFileSync(join(oldTree, '.env'), 'changed since\n');
    expect(step('rollback').status).toBe(0);
    expect(readFileSync(join(oldTree, '.env'), 'utf8')).toBe(OLD_ENV);
    expect(readFileSync(join(scratch, 'images/candidate-java-library:latest'), 'utf8')).toBe(
      `${served}\n`
    );
  });

  it('asks next-release.sh to roll back a failed graph switch only if it left the graph moved', () => {
    serveOld();
    const moved = step('switch', { STUB_GRAPH_FAILS: '1', STUB_GRAPH_MOVED: '1' });
    expect(moved.status).toBe(1);
    expect(moved.calls.filter((call) => call.startsWith('next-release.sh rollback'))).toHaveLength(
      1
    );
    serveOld();
    const unmoved = step('switch', { STUB_GRAPH_FAILS: '1' });
    expect(unmoved.status).toBe(1);
    expect(unmoved.calls.filter((call) => call.startsWith('next-release.sh rollback'))).toEqual([]);
  });

  it('never moves the graph back when it did not have to move, content-node down or not', () => {
    serveOld();
    // Release 99's graph already runs; content-node answered nothing when recorded.
    writeFileSync(join(scratch, 'answers'), '');
    writeFileSync(
      join(scratch, 'graph/candidate-graphdb-1'),
      'reactome/graphdb_readonly:Release99:true\n'
    );
    writeFileSync(join(oldTree, 'docker-compose.yml'), COMPOSE_99);
    try {
      expect(step('switch').status).toBe(0);
      expect(readFileSync(join(state, 'record'), 'utf8')).toContain('\ngraph=\n');
      const { status, calls } = step('rollback');
      expect(status).toBe(0);
      expect(calls.filter((call) => call.startsWith('next-release.sh rollback'))).toEqual([]);
    } finally {
      writeFileSync(
        join(oldTree, 'docker-compose.yml'),
        COMPOSE_99.replace('Release99', 'Release98')
      );
    }
  });

  it('takes a graph stopped before the switch as back once its release runs again', () => {
    serveOld();
    writeFileSync(
      join(scratch, 'graph/candidate-graphdb-1'),
      'reactome/graphdb_readonly:Release98:false\n'
    );
    expect(step('switch').status).toBe(0);
    expect(readFileSync(join(state, 'record'), 'utf8')).toContain(
      'graph_before=reactome/graphdb_readonly:Release98:false'
    );
    // next-release.sh's rollback starts the previous release's graph: that is back.
    const { status, stdout } = step('rollback');
    expect(status, stdout).toBe(0);
    expect(readFileSync(join(scratch, 'graph/candidate-graphdb-1'), 'utf8')).toContain('Release98');
  });

  it('fails a rollback that left running, on the release itself, a graph stopped before', () => {
    serveOld();
    writeFileSync(
      join(scratch, 'graph/candidate-graphdb-1'),
      'reactome/graphdb_readonly:Release99:false\n'
    );
    expect(step('switch').status).toBe(0);
    const { status, calls } = step('rollback', { STUB_ROLLBACK_NOOP: '1' });
    expect(status).toBe(1);
    expect(calls.filter((call) => call.startsWith('next-release.sh rollback'))).toHaveLength(1);
  });

  it('fails a rollback that left running a graph that had no container before', () => {
    serveOld();
    rmSync(join(scratch, 'graph/candidate-graphdb-1'));
    expect(step('switch').status).toBe(0);
    expect(step('rollback', { STUB_ROLLBACK_NOOP: '1' }).status).toBe(1);
    // Stopped by the rollback: back.
    expect(step('rollback').status).toBe(0);
  });

  it('takes a graph stopped before, and stopped again, as back', () => {
    serveOld();
    const graph = join(scratch, 'graph/candidate-graphdb-1');
    writeFileSync(graph, 'reactome/graphdb_readonly:Release97:false\n');
    expect(step('switch').status).toBe(0);
    // next-release.sh's rollback stopped it again, on the release it went to.
    writeFileSync(graph, 'reactome/graphdb_readonly:Release99:false\n');
    expect(step('rollback', { STUB_ROLLBACK_NOOP: '1' }).status).toBe(0);
  });

  it('rolls a hand-over back by the project recorded, whatever the setting says now', () => {
    serveOld();
    settle(`${SWITCH_SETTINGS}PREVIOUS_GRAPH_PROJECT=beta\n`);
    rmSync(join(scratch, 'graph/candidate-graphdb-1'));
    writeFileSync(
      join(scratch, 'graph/beta-graphdb-1'),
      'reactome/graphdb_readonly:Release98:true\n'
    );
    expect(step('switch').status).toBe(0);
    settle(SWITCH_SETTINGS);
    const { status, stdout } = step('rollback');
    expect(status, stdout).toBe(0);
    expect(readFileSync(join(scratch, 'graph/beta-graphdb-1'), 'utf8')).toContain('Release98:true');
    expect(readFileSync(join(scratch, 'graph/candidate-graphdb-1'), 'utf8')).toContain(':false');
  });

  it('brings the stack up without the graph, which next-release.sh alone starts', () => {
    serveOld();
    const { calls } = step('switch');
    expect(calls).toContain('docker compose -p candidate up -d --quiet-pull -- content-node nginx');
  });

  it('fails on a host whose graph database runs unless the first move is set, moving nothing', () => {
    serveOld();
    const { status, stdout } = step('switch', { STUB_HOST_GRAPH_ACTIVE: '1' });
    expect(status, stdout).toBe(1);
    expect(stdout).toContain('needs OLD_WEB_UNIT and HOST_GRAPH_UNIT');
    expect(readlinkSync(checkout)).toBe(oldTree);
  });

  it('fails a rollback whose graph rollback said ok but left the graph moved', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    const { status, stdout } = step('rollback', { STUB_ROLLBACK_NOOP: '1' });
    expect(status, stdout).toBe(1);
    expect(stdout).toContain('the graph is not back as it was before the switch');
  });

  it("asks for the graph's rollback again until the graph is back as it was", () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    const failed = step('rollback', { STUB_ROLLBACK_FAILS: '1' });
    expect(failed.status, failed.stdout).toBe(1);
    expect(failed.stdout).toContain('the graph is not back as it was before the switch');
    const again = step('rollback');
    expect(again.status, again.stdout).toBe(0);
    expect(again.calls.filter((call) => call.startsWith('next-release.sh rollback'))).toHaveLength(
      1
    );
    expect(readFileSync(join(scratch, 'graph/candidate-graphdb-1'), 'utf8')).toContain(
      'Release98:true'
    );
  });

  it('moves the graph back at a hand-over, even of the release that served', () => {
    serveOld();
    settle(`${SWITCH_SETTINGS}PREVIOUS_GRAPH_PROJECT=beta\n`);
    // beta's graph serves release 99; this project has no graph container yet.
    rmSync(join(scratch, 'graph/candidate-graphdb-1'));
    writeFileSync(
      join(scratch, 'graph/beta-graphdb-1'),
      'reactome/graphdb_readonly:Release99:true\n'
    );
    writeFileSync(join(scratch, 'answers'), '99');
    writeFileSync(join(oldTree, 'docker-compose.yml'), COMPOSE_99);
    try {
      expect(step('switch').status).toBe(0);
      expect(readFileSync(join(state, 'record'), 'utf8')).toContain('\ngraph=started\n');
      const { status, calls } = step('rollback');
      expect(status).toBe(0);
      expect(calls.filter((call) => call.startsWith('next-release.sh rollback'))).toHaveLength(1);
      expect(readFileSync(join(scratch, 'graph/beta-graphdb-1'), 'utf8')).toContain(':true');
      // Back means the other project's graph too: one put back without it is not.
      expect(step('switch').status).toBe(0);
      const partial = step('rollback', { STUB_ROLLBACK_OWN_ONLY: ' ' });
      expect(partial.status, partial.stdout).toBe(1);
    } finally {
      writeFileSync(
        join(oldTree, 'docker-compose.yml'),
        COMPOSE_99.replace('Release99', 'Release98')
      );
    }
  });

  it('never rolls the graph back after a site-only release, whose graph never moved', () => {
    serveOld();
    // Release 99's graph already serves, from a tree naming it: only the site changes.
    writeFileSync(join(scratch, 'answers'), '99');
    writeFileSync(
      join(scratch, 'graph/candidate-graphdb-1'),
      'reactome/graphdb_readonly:Release99:true\n'
    );
    writeFileSync(join(oldTree, 'docker-compose.yml'), COMPOSE_99);
    try {
      expect(step('switch').status).toBe(0);
      expect(readFileSync(join(state, 'record'), 'utf8')).toContain('\ngraph=\n');
      const { status, stdout, calls } = step('rollback');
      expect(status, stdout).toBe(0);
      expect(calls.filter((call) => call.startsWith('next-release.sh rollback'))).toEqual([]);
    } finally {
      writeFileSync(
        join(oldTree, 'docker-compose.yml'),
        COMPOSE_99.replace('Release99', 'Release98')
      );
    }
  });

  it('finishes a switch whose beta restart failed, saying so; fails a rollback whose beta restart failed', () => {
    serveOld();
    settle(`${SWITCH_SETTINGS}BETA_PROJECT=beta\n`);
    mkdirSync(join(scratch, 'running'), { recursive: true });
    writeFileSync(join(scratch, 'running', 'beta-content-node-1'), '');
    const switched = step('switch', { STUB_RESTART_FAILS: '1' });
    expect(switched.status, switched.stdout).toBe(0);
    expect(switched.stdout).toContain("beta's graph readers are not all restarted");
    expect(readFileSync(join(state, 'record'), 'utf8')).toContain('\nstate=switched\n');
    const rolled = step('rollback', { STUB_RESTART_FAILS: '1' });
    expect(rolled.status, rolled.stdout).toBe(1);
    expect(readFileSync(join(state, 'record'), 'utf8')).toContain('\nstate=rolling-back\n');
  });

  it('restarts Tomcat on a rollback only after the analysis links are moved back', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    const { calls } = step('rollback');
    const tomcat = calls.lastIndexOf('systemctl restart -- tomcat9');
    const solr = calls.lastIndexOf('systemctl restart -- solr');
    expect(tomcat).toBeGreaterThan(solr);
    expect(solr).toBeGreaterThanOrEqual(0);
  });

  it('refuses (66) to call a release staged that serves from a commit naming another graph', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    settle(STAGE_SETTINGS);
    writeFileSync(join(tree, 'docker-compose.yml'), COMPOSE_99.replace('Release99', 'Release98'));
    try {
      const { status, stdout } = step('stage');
      expect(status, stdout).toBe(66);
      expect(stdout).toContain('does not name graph release 99');
    } finally {
      writeFileSync(join(tree, 'docker-compose.yml'), COMPOSE_99);
    }
  });

  it('rolls the graph back with the copy that switched it, through CHECKOUT, before moving it back', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    const { status, calls } = step('rollback');
    expect(status).toBe(0);
    const at = calls.indexOf(
      `next-release.sh rollback COMPOSE_PROJECT=candidate CONTENT_NODE_ENV_FILE=${join(scratch, 'credentials')}`
    );
    expect(at).toBeGreaterThanOrEqual(0);
    expect(calls[at + 1]).toBe(`  next-release from ${tree} as ${checkout}`);
  });

  it('after a rollback that moved CHECKOUT back but not the graph, uses the copy that switched it', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    const record = join(state, 'record');
    writeFileSync(
      record,
      readFileSync(record, 'utf8').replace('state=switched', 'state=rolling-back')
    );
    rmSync(checkout);
    symlinkSync(oldTree, checkout);
    const { status, calls } = step('rollback');
    expect(status).toBe(0);
    expect(calls).toContain(`  next-release from ${tree} as ${checkout}`);
    expect(readlinkSync(checkout)).toBe(oldTree);
  });

  it('refuses a switch, even to the same release, while a rollback is unfinished', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    const record = join(state, 'record');
    writeFileSync(
      record,
      readFileSync(record, 'utf8').replace('state=switched', 'state=rolling-back')
    );
    const kept = readFileSync(record, 'utf8');
    const { status, stdout } = step('switch');
    expect(status, stdout).toBe(68);
    expect(stdout).toContain('rolling-back of release 99 did not finish');
    expect(readFileSync(record, 'utf8')).toBe(kept);
  });

  it('finishes an interrupted switch to the same release, keeping what it recorded', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    const record = join(state, 'record');
    writeFileSync(
      record,
      readFileSync(record, 'utf8').replace('state=switched', 'state=switching')
    );
    const { status, stdout } = step('switch');
    expect(status, stdout).toBe(0);
    expect(stdout).not.toContain('recorded what serves');
    expect(readFileSync(record, 'utf8')).toContain(`previous_tree=${oldTree}\n`);
    expect(step('rollback').status).toBe(0);
    expect(readlinkSync(checkout)).toBe(oldTree);
  });

  it('reads a serving .env value with a comment after it, as compose does', () => {
    serveOld();
    writeFileSync(join(oldTree, '.env'), OLD_ENV.replace(/^(IMAGE_TAG=.*)$/m, '$1 # served'));
    expect(step('switch').status).toBe(0);
    expect(readFileSync(join(state, 'record'), 'utf8')).toContain(
      `previous_image_tag=${'a'.repeat(40)}\n`
    );
  });

  it("fails with CHECKOUT's folder writable by others, moving nothing", () => {
    serveOld();
    chmodSync(scratch, 0o770);
    try {
      const { status, stdout } = step('switch');
      expect(status, stdout).toBe(1);
      expect(stdout).toContain("CHECKOUT's folder is not root's");
    } finally {
      chmodSync(scratch, 0o700);
    }
    expect(readlinkSync(checkout)).toBe(oldTree);
  });

  it('finishes an interrupted hand-over with the project the record names', () => {
    serveOld();
    settle(`${SWITCH_SETTINGS}PREVIOUS_GRAPH_PROJECT=beta\n`);
    rmSync(join(scratch, 'graph/candidate-graphdb-1'));
    writeFileSync(
      join(scratch, 'graph/beta-graphdb-1'),
      'reactome/graphdb_readonly:Release98:true\n'
    );
    // Stopped after recording, before the graph moved.
    const graphState = join(scratch, 'graph/candidate-graphdb-1');
    const stopped = step('switch', { STUB_GRAPH_FAILS: '2' });
    expect(stopped.status).toBe(1);
    const record = join(state, 'record');
    writeFileSync(
      record,
      readFileSync(record, 'utf8')
        .replace(/^state=.*$/m, 'state=switching')
        .replace(/^graph=.*$/m, 'graph=')
    );
    for (const name of readdirSync(join(scratch, 'graph')))
      if (/\.(saved|before)$/.test(name)) rmSync(join(scratch, 'graph', name));
    writeFileSync(
      join(scratch, 'graph/beta-graphdb-1'),
      'reactome/graphdb_readonly:Release98:true\n'
    );
    rmSync(graphState, { force: true });
    // The setting gone since: the record's hand-over still applies.
    settle(SWITCH_SETTINGS);
    const { status, stdout } = step('switch');
    expect(status, stdout).toBe(0);
    expect(readFileSync(join(scratch, 'graph/beta-graphdb-1'), 'utf8')).toContain(':false');
  });

  it('refuses another switch while one was not finished, keeping the record', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    const record = join(state, 'record');
    writeFileSync(
      record,
      readFileSync(record, 'utf8').replace('state=switched', 'state=switching')
    );
    const kept = readFileSync(record, 'utf8');
    const changed = kept.replace(`commit=${good}`, `commit=${'e'.repeat(40)}`);
    writeFileSync(record, changed);
    const { status, stdout } = step('switch');
    expect(status, stdout).toBe(68);
    expect(stdout).toContain('did not finish: roll it back first');
    expect(readFileSync(record, 'utf8')).toBe(changed);
  });

  it.each([
    ['the analysis data a file, not a link', 'input/analysis.bin', 'must be links'],
    ['the search index a folder, not a link', 'solr-core', 'must be links'],
    ['the experiments file a file, not a link', 'experiments/experiments.bin', 'must be links'],
  ])('fails, moving nothing, with %s', (_, path, why) => {
    serveOld();
    const at = join(serving, path);
    rmSync(at);
    if (path === 'solr-core') mkdirSync(at);
    else writeFileSync(at, 'serving\n');
    const { status, stdout } = step('switch');
    expect(status, stdout).toBe(1);
    expect(stdout).toContain(why);
    expect(readlinkSync(checkout)).toBe(oldTree);
  });

  it.each([
    [
      'a link',
      () => {
        rmSync(join(serving, 'results'), { recursive: true });
        symlinkSync(join(serving, 'old'), join(serving, 'results'));
      },
      'ANALYSIS_RESULTS_DIR is not a folder',
    ],
    [
      'one folder deep',
      () =>
        settle(SWITCH_SETTINGS.replace(/^ANALYSIS_RESULTS_DIR=.*$/m, 'ANALYSIS_RESULTS_DIR=/var')),
      'ANALYSIS_RESULTS_DIR is not of its form',
    ],
    [
      '/.',
      () =>
        settle(SWITCH_SETTINGS.replace(/^ANALYSIS_RESULTS_DIR=.*$/m, 'ANALYSIS_RESULTS_DIR=/.')),
      'ANALYSIS_RESULTS_DIR is not of its form',
    ],
  ])('fails, emptying nothing, with the results folder %s', (_, make, why) => {
    serveOld();
    make();
    const { status, stdout } = step('switch');
    expect(status, stdout).toBe(1);
    expect(stdout).toContain(why);
    expect(existsSync(join(serving, 'old/analysis/analysis.bin'))).toBe(true);
  });

  it('refuses a serving link it could not record, before moving anything', () => {
    serveOld();
    mkdirSync(join(serving, 'odd+name'));
    rmSync(join(serving, 'solr-core'));
    symlinkSync(join(serving, 'odd+name'), join(serving, 'solr-core'));
    const { status, stdout } = step('switch');
    expect(status, stdout).toBe(1);
    expect(stdout).toContain('what serves cannot be recorded');
    expect(readlinkSync(checkout)).toBe(oldTree);
  });

  it('refuses a rollback with no record, or for another release, with 68', () => {
    serveOld({ stage: false });
    expect(step('rollback').status).toBe(68);
    serveOld();
    expect(step('switch').status).toBe(0);
    const other = run({ args: ['98', 'rollback'] });
    expect(other.status, other.stdout).toBe(68);
  });
});

/** Holds the state folder's lock, as a running step does, until the call returns. */
/** The old stack serving release 98 (production before its first move): its web server
 * and host graph database active and enabled, no graph container, content-node not
 * running; release 99 staged; the settings naming the two units. */
const FIRST_MOVE_SETTINGS = `${SWITCH_SETTINGS}OLD_WEB_UNIT=old-web\nHOST_GRAPH_UNIT=host-graph\n`;
function serveOldStack(): void {
  serveOld();
  settle(FIRST_MOVE_SETTINGS);
  rmSync(join(scratch, 'graph/candidate-graphdb-1'));
  rmSync(join(scratch, 'answers'));
  mkdirSync(join(scratch, 'units'), { recursive: true });
  for (const unit of ['old-web', 'host-graph'])
    for (const mark of ['active', 'enabled'])
      writeFileSync(join(scratch, `units/${unit}.${mark}`), '');
}
/** Whether a unit is active and enabled, as the fake systemctl keeps it. */
const unit = (name: string) => ({
  active: existsSync(join(scratch, `units/${name}.active`)),
  enabled: existsSync(join(scratch, `units/${name}.enabled`)),
});
/** Where a call is in the log, which must have it once. */
function at(calls: string[], call: string): number {
  expect(
    calls.filter((line) => line === call),
    call
  ).toHaveLength(1);
  return calls.indexOf(call);
}

describe("production's first move off the old stack (T044)", () => {
  it("switches in research R7's order: the host graph out before the graph container, the stack after both, the old web server out before nginx (FR-019)", () => {
    serveOldStack();
    const { status, stdout, calls } = step('switch');
    expect(status, stdout).toBe(0);
    expect(stdout.endsWith(`switch 99: serving 99 ${good}\nswitch 99: ok\n`), stdout).toBe(true);
    expect(calls).toContain(
      `next-release.sh switch COMPOSE_PROJECT=candidate CONTENT_NODE_ENV_FILE=${join(scratch, 'credentials')} HOST_GRAPH_UNIT=host-graph`
    );
    // The graph: the host database stopped before the container starts.
    const hostStopped = at(calls, 'systemctl stop -- host-graph');
    const graphStarted = at(calls, '  graph container started');
    expect(hostStopped).toBeLessThan(graphStarted);
    // The stack's services, but nginx, only after both, on the graph container.
    const stackUp = at(calls, 'docker compose -p candidate up -d --quiet-pull -- content-node');
    expect(stackUp).toBeGreaterThan(graphStarted);
    // nginx only once the old web server is stopped and disabled.
    const nginxUp = at(calls, 'docker compose -p candidate up -d --quiet-pull -- nginx');
    expect(at(calls, 'systemctl stop -- old-web')).toBeLessThan(nginxUp);
    expect(at(calls, 'systemctl disable -- old-web')).toBeLessThan(nginxUp);
    expect(nginxUp).toBeGreaterThan(stackUp);
    expect(unit('old-web')).toEqual({ active: false, enabled: false });
    expect(unit('host-graph')).toEqual({ active: false, enabled: false });
    const record = readFileSync(join(state, 'record'), 'utf8');
    expect(record).toContain('old_web_unit=old-web\n');
    expect(record).toContain('host_graph_unit=host-graph\n');
    expect(record).toContain('state=switched\n');
  });

  it('rolls the first move back: the stack stopped before the old web server starts, the container before the host graph, both units restored (FR-020)', () => {
    serveOldStack();
    expect(step('switch').status).toBe(0);
    // Taken out of the settings after the move: the rollback goes by the record.
    settle(SWITCH_SETTINGS);
    const { status, stdout, calls } = step('rollback');
    expect(status, stdout).toBe(0);
    expect(calls).toContain(
      `next-release.sh rollback COMPOSE_PROJECT=candidate CONTENT_NODE_ENV_FILE=${join(scratch, 'credentials')} HOST_GRAPH_UNIT=host-graph`
    );
    const stackStopped = at(calls, 'docker compose -p candidate stop -- content-node nginx');
    expect(stackStopped).toBeLessThan(at(calls, 'systemctl start -- old-web'));
    expect(at(calls, '  graph containers stopped')).toBeLessThan(
      at(calls, 'systemctl start -- host-graph')
    );
    // The old stack serves alone: nothing of the stack's is brought up again.
    expect(calls.filter((call) => call.includes(' up -d'))).toEqual([]);
    expect(unit('old-web')).toEqual({ active: true, enabled: true });
    expect(unit('host-graph')).toEqual({ active: true, enabled: true });
    expect(existsSync(join(scratch, 'running/candidate-nginx-1'))).toBe(false);
    expect(readFileSync(join(scratch, 'graph/candidate-graphdb-1'), 'utf8')).toContain(':false');
    expect(readlinkSync(checkout)).toBe(oldTree);
    expect(readlinkSync(join(serving, 'solr-core'))).toBe(join(serving, 'old/search'));
    expect(readFileSync(join(state, 'record'), 'utf8')).toContain('state=rolled-back\n');
  });

  it("rolls itself back when content-node's search finds nothing: the old stack serves again (T083)", () => {
    serveOldStack();
    const { status, stdout, calls } = step('switch', { STUB_SEARCH: 'fails' });
    expect(status, stdout).toBe(1);
    expect(stdout).toContain("switch 99: the release's search does not answer: rolling back\n");
    expect(stdout).toContain('the switch failed, and was rolled back');
    // Before nginx ever takes the public ports from the old web server.
    expect(calls.filter((call) => call.includes(' up -d') && call.endsWith(' nginx'))).toEqual([]);
    expect(existsSync(join(scratch, 'running/candidate-nginx-1'))).toBe(false);
    expect(unit('old-web')).toEqual({ active: true, enabled: true });
    expect(unit('host-graph')).toEqual({ active: true, enabled: true });
    expect(readlinkSync(checkout)).toBe(oldTree);
    expect(readlinkSync(join(serving, 'solr-core'))).toBe(join(serving, 'old/search'));
    expect(readlinkSync(join(serving, 'input/analysis.bin'))).toBe(
      join(serving, 'old/analysis/analysis.bin')
    );
    expect(readFileSync(join(state, 'record'), 'utf8')).toContain('state=rolled-back\n');
  });

  it('rolls itself back when nginx cannot take the public ports: the old stack serves again', () => {
    serveOldStack();
    const { status, stdout } = step('switch', { STUB_NGINX_DOWN: '1' });
    expect(status, stdout).toBe(1);
    expect(stdout).toContain('nginx did not stay up on the public ports');
    expect(stdout).toContain('the switch failed, and was rolled back');
    expect(unit('old-web')).toEqual({ active: true, enabled: true });
    expect(unit('host-graph')).toEqual({ active: true, enabled: true });
    expect(readlinkSync(checkout)).toBe(oldTree);
  });

  it('rolls itself back when the host graph database still runs after the graph switched: never two graphs', () => {
    serveOldStack();
    const { status, stdout, calls } = step('switch', { STUB_HOST_KEPT: '1' });
    expect(status, stdout).toBe(1);
    expect(stdout).toContain('never two graphs');
    expect(calls.filter((call) => call.includes(' up -d'))).toEqual([]);
    expect(readFileSync(join(scratch, 'graph/candidate-graphdb-1'), 'utf8')).toContain(':false');
    expect(unit('host-graph').active).toBe(true);
    expect(unit('old-web').active).toBe(true);
  });

  it('fails a rollback whose host graph database did not start again, its container stopped', () => {
    serveOldStack();
    expect(step('switch').status).toBe(0);
    const { status, stdout } = step('rollback', { STUB_START_FAILS: 'host-graph' });
    expect(status, stdout).toBe(1);
    expect(readFileSync(join(scratch, 'graph/candidate-graphdb-1'), 'utf8')).toContain(':false');
    expect(stdout).toContain('the graph is not back as it was before the switch');
    expect(readFileSync(join(state, 'record'), 'utf8')).toContain('state=rolling-back\n');
    // Asked again, until it is back.
    const again = step('rollback');
    expect(again.status, again.stdout).toBe(0);
    expect(unit('host-graph').active).toBe(true);
  });

  it('rolls back by the record on a host whose graph database runs again, its settings gone', () => {
    serveOld();
    settle(`${SWITCH_SETTINGS}OLD_WEB_UNIT=old-web\nHOST_GRAPH_UNIT=neo4j\n`);
    rmSync(join(scratch, 'graph/candidate-graphdb-1'));
    mkdirSync(join(scratch, 'units'), { recursive: true });
    for (const name of ['old-web', 'neo4j'])
      for (const mark of ['active', 'enabled'])
        writeFileSync(join(scratch, `units/${name}.${mark}`), '');
    expect(step('switch').status).toBe(0);
    // The old web server will not start: the rollback stops part way, neo4j running again.
    const failed = step('rollback', { STUB_START_FAILS: 'old-web' });
    expect(failed.status, failed.stdout).toBe(1);
    expect(unit('neo4j').active).toBe(true);
    settle(SWITCH_SETTINGS);
    const { status, stdout } = step('rollback');
    expect(status, stdout).toBe(0);
    expect(unit('old-web')).toEqual({ active: true, enabled: true });
  });

  it('fails with the units set but the old stack not serving, moving nothing', () => {
    serveOldStack();
    rmSync(join(scratch, 'units/old-web.active'));
    const { status, stdout, calls } = step('switch');
    expect(status, stdout).toBe(1);
    expect(stdout).toContain('the old stack does not serve');
    expect(readlinkSync(checkout)).toBe(oldTree);
    expect(
      calls.filter((call) =>
        /^(docker (compose|tag)|next-release|systemctl (?!is-active))/.test(call)
      )
    ).toEqual([]);
  });

  it('finishes an interrupted first move as it began, whatever the settings say now', () => {
    serveOldStack();
    expect(step('switch').status).toBe(0);
    const record = join(state, 'record');
    writeFileSync(
      record,
      readFileSync(record, 'utf8').replace('state=switched', 'state=switching')
    );
    // Stopped before the old web server was: it serves again.
    for (const mark of ['active', 'enabled'])
      writeFileSync(join(scratch, `units/old-web.${mark}`), '');
    settle(SWITCH_SETTINGS);
    const { status, stdout, calls } = step('switch');
    expect(status, stdout).toBe(0);
    expect(at(calls, 'systemctl stop -- old-web')).toBeLessThan(
      at(calls, 'docker compose -p candidate up -d --quiet-pull -- nginx')
    );
    expect(unit('old-web').active).toBe(false);
  });
});

function holdingTheLock<T>(during: () => T): T {
  // In a group of its own, so flock's sleep, which holds the lock, ends with it.
  const holder = spawn('flock', [join(state, 'lock'), 'sleep', '30'], {
    stdio: 'ignore',
    detached: true,
  });
  try {
    // Until flock has it: a step asked now must find it held.
    for (let tries = 0; tries < 200; tries++) {
      if (spawnSync('flock', ['-n', join(state, 'lock'), 'true']).status !== 0) break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
    return during();
  } finally {
    if (holder.pid) process.kill(-holder.pid, 'SIGKILL');
    // Until the lock is free again.
    for (let tries = 0; tries < 200; tries++) {
      if (spawnSync('flock', ['-n', join(state, 'lock'), 'true']).status === 0) break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
}

describe('cleanup, status and the long steps run detached (T021)', () => {
  it('answers a long step at once, and status follows it to its end', () => {
    serveOld();
    const started = run({ args: ['99', 'switch'], detach: true });
    expect(started.status).toBe(0);
    expect(started.stdout).toBe('started switch 99\n');
    // Waited for here as the pipeline polls status.
    const deadline = Date.now() + 60_000;
    let status = step('status');
    while (!/last: switch 99 (done|failed)/.test(status.stdout) && Date.now() < deadline) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      status = step('status');
    }
    expect(status.status).toBe(0);
    expect(status.stdout).toContain(`status 99: serving 99 ${good}\n`);
    // Staged and serving: said once, as serving.
    expect(status.stdout).not.toContain('status 99: staged 99');
    expect(status.stdout).toContain('status 99: last: switch 99 done (exit 0)\n');
    expect(status.stdout).toContain(`status 99: log: switch 99: serving 99 ${good}\n`);
    expect(status.stdout.endsWith('status 99: ok\n')).toBe(true);
  });

  it('answers 75 to a step asked while another holds the lock, running nothing', () => {
    serveOld();
    holdingTheLock(() => {
      for (const name of ['switch', 'stage', 'rollback', 'cleanup', 'check']) {
        const { status, stdout, calls } = run({ args: ['99', name], detach: true });
        expect(status, `${name}: ${stdout}`).toBe(75);
        expect(stdout).toContain(`${name} 99: busy: `);
        expect(calls.filter((call) => !call.startsWith('logger '))).toEqual([]);
      }
      // status is never refused: it is how the caller follows a running step.
      expect(step('status').status).toBe(0);
    });
  });

  it('runs no step for a caller that names a descriptor not holding the lock', () => {
    serveOld();
    const { status, stdout, calls } = run({
      args: ['99', 'switch'],
      env: { DEPLOY_RELEASE_LOCK_FD: '1' },
    });
    expect(status, stdout).toBe(1);
    expect(stdout).toContain('not started by a step holding the lock');
    expect(calls.filter((call) => !call.startsWith('logger '))).toEqual([]);
  });

  it("cleans up the earlier releases' folders, trees and images, and leaves no rollback", () => {
    serveOld();
    // What served java-library before, kept by the switch for a rollback.
    writeFileSync(
      join(scratch, 'images/candidate-java-library:latest'),
      `sha256:${'3'.repeat(64)}\n`
    );
    expect(step('switch').status).toBe(0);
    mkdirSync(join(releases, '98/files'), { recursive: true });
    const oldBuild = `candidate-java-library:${'b'.repeat(40)}`;
    const kept = `candidate-java-library:before-${good}`;
    writeFileSync(join(scratch, 'images', oldBuild), `sha256:${'6'.repeat(64)}\n`);
    mkdirSync(join(scratch, 'images', REGISTRY), { recursive: true });
    writeFileSync(join(scratch, 'images', REGISTRY, `site:${'c'.repeat(40)}`), '');
    writeFileSync(join(scratch, 'images', REGISTRY, `site:${good}`), '');
    mkdirSync(join(state, 'trees', 'd'.repeat(40)));
    const { status, stdout, calls } = step('cleanup');
    expect(status, stdout).toBe(0);
    expect(stdout).toContain("release 98's folder: removed");
    expect(existsSync(join(releases, '98'))).toBe(false);
    expect(existsSync(join(releases, '99/files'))).toBe(true);
    expect(existsSync(join(state, 'trees', 'd'.repeat(40)))).toBe(false);
    expect(existsSync(tree)).toBe(true);
    expect(calls).toContain(`docker image rm -- ${oldBuild}`);
    // The image kept for the rollback goes too, and the kept .env.
    expect(calls).toContain(`docker image rm -- ${kept}`);
    expect(readdirSync(state).filter((name) => name.startsWith('previous-'))).toEqual([]);
    expect(calls).toContain(`docker image rm -- ${REGISTRY}/site:${'c'.repeat(40)}`);
    expect(calls).not.toContain(`docker image rm -- ${REGISTRY}/site:${good}`);
    expect(calls).toContain(
      `next-release.sh cleanup COMPOSE_PROJECT=candidate CONTENT_NODE_ENV_FILE=${join(scratch, 'credentials')}`
    );
    const rollback = step('rollback');
    expect(rollback.status, rollback.stdout).toBe(68);
  });

  it('never removes a folder a current link names', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    mkdirSync(join(releases, '98/files'), { recursive: true });
    rmSync(join(releases, 'current-files'));
    symlinkSync(join(releases, '98/files'), join(releases, 'current-files'));
    const { status, stdout } = step('cleanup');
    expect(status, stdout).toBe(0);
    expect(stdout).toContain("release 98's folder: kept");
    expect(existsSync(join(releases, '98/files'))).toBe(true);
  });

  it('records a step killed part way as failed, never done', () => {
    serveOld();
    const started = run({
      args: ['99', 'switch'],
      detach: true,
      env: { STUB_SYSTEMCTL_HANGS: '1' },
    });
    expect(started.stdout).toBe('started switch 99\n');
    const progress = join(state, 'progress');
    const deadline = Date.now() + 60_000;
    let pid = 0;
    while (!pid && Date.now() < deadline) {
      pid = Number(/^pid=(\d+)$/m.exec(readFileSync(progress, 'utf8'))?.[1] ?? 0);
      // The call that hangs (is-active answers at once): killed at any other point, bash
      // can be parsing a $(...) when the trap runs, and exits 2 with a syntax error.
      if (!pid || !readFileSync(calls, 'utf8').includes('systemctl restart ')) {
        pid = 0;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      }
    }
    expect(pid).toBeGreaterThan(0);
    process.kill(-pid, 'SIGTERM');
    let text = '';
    while (Date.now() < deadline) {
      text = readFileSync(progress, 'utf8');
      if (/^state=(done|failed)$/m.test(text)) break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
    expect(text).toContain('state=failed\nexit=143\n');
  });

  it('says running for a step recorded running while the lock is held', () => {
    serveOld({ stage: false });
    holdingTheLock(() => {
      writeFileSync(
        join(state, 'progress'),
        'step=switch\nrelease=99\nstate=running\nexit=\npid=1\n'
      );
      expect(step('status').stdout).toContain('status 99: last: switch 99 running\n');
    });
  });

  it('answers status even when the lock cannot be opened', () => {
    serveOld({ stage: false });
    rmSync(join(state, 'lock'), { force: true });
    mkdirSync(join(state, 'lock'));
    try {
      writeFileSync(
        join(state, 'progress'),
        'step=switch\nrelease=99\nstate=running\nexit=\npid=1\n'
      );
      const { status, stdout } = step('status');
      expect(status, stdout).toBe(0);
      expect(stdout).toContain('status 99: last: switch 99 running\n');
    } finally {
      rmSync(join(state, 'lock'), { recursive: true });
    }
  });

  it('says interrupted for a step recorded running that nothing runs', () => {
    serveOld({ stage: false });
    writeFileSync(
      join(state, 'progress'),
      'step=switch\nrelease=99\nstate=running\nexit=\npid=1\n'
    );
    const { stdout } = step('status');
    expect(stdout).toContain('status 99: last: switch 99 interrupted\n');
  });

  it("reads the step's end before the record, and the staged folders after the record", () => {
    // What the test below cannot see: with nothing but builtins between reading the record
    // and reading the end, no stand-in command can end a switch between the two. So the
    // order itself: the end first (a switch writes its record before its end, so an end
    // read first has a record at least as new behind it), then the record, then the
    // staged folders, read with that record.
    const body = /^step_status\(\) \{\n([\s\S]*?)^\}$/m.exec(source)?.[1] ?? '';
    const end = body.indexOf('read_progress');
    const record = body.indexOf('read_record');
    const staged = body.indexOf('for folder in "$state/stage"/*');
    expect(
      [end, record, staged].every((at) => at >= 0),
      body
    ).toBe(true);
    expect(end).toBeLessThan(record);
    expect(record).toBeLessThan(staged);
  });

  it('never says unfinished beside done, for a switch that ends while status reads', () => {
    // The boundary this pins: the switch ends (record, then end) while status reads the
    // staged folders, so the end must be read before those. That the end is read before
    // the record, too, is the test above's.
    serveOld();
    expect(step('switch').status).toBe(0);
    const record = join(state, 'record');
    const progress = join(state, 'progress');
    const ended = { record: `${record}.ended`, progress: `${progress}.ended` };
    writeFileSync(ended.record, readFileSync(record, 'utf8'));
    writeFileSync(ended.progress, 'step=switch\nrelease=99\nstate=done\nexit=0\npid=\n');
    const flipped = join(scratch, 'flipped');
    const sed = join(bin, 'sed');
    try {
      // The switch's last moments: its record not yet written switched, its end not yet
      // recorded, the lock held.
      writeFileSync(
        record,
        readFileSync(ended.record, 'utf8').replace('state=switched', 'state=switching')
      );
      writeFileSync(progress, 'step=switch\nrelease=99\nstate=running\nexit=\npid=1\n');
      // The switch ends, record then end: once, the first time status asks sed for a
      // staged image tag.
      writeFileSync(
        sed,
        [
          '#!/bin/bash',
          `case "$*" in *image_tag=*/staged) [ -e '${flipped}' ] || { : > '${flipped}'; /bin/cp -- '${ended.record}' '${record}'; /bin/cp -- '${ended.progress}' '${progress}'; } ;; esac`,
          'exec env PATH=/usr/bin:/bin sed "$@"',
          '',
        ].join('\n'),
        { mode: 0o755 }
      );
      const { status, stdout } = holdingTheLock(() => step('status'));
      expect(status, stdout).toBe(0);
      // The switch did end during the report.
      expect(existsSync(flipped)).toBe(true);
      // Whichever of its states the report caught, it caught one: unfinished and running.
      expect(stdout).toContain('status 99: unfinished: the switching of release 99');
      expect(stdout).toContain('status 99: last: switch 99 running\n');
      expect(stdout).not.toContain('last: switch 99 done');
    } finally {
      // The switch ended, whatever happened above: no later test finds it half way.
      rmSync(sed, { force: true });
      rmSync(flipped, { force: true });
      renameSync(ended.record, record);
      renameSync(ended.progress, progress);
    }
    // Asked again, the switch is over: serving, and done.
    const after = step('status').stdout;
    expect(after).toContain(`status 99: serving 99 ${good}\n`);
    expect(after).toContain('status 99: last: switch 99 done (exit 0)\n');
  });

  it('names what serves after a rollback, and an unfinished switch as such', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    expect(step('rollback').status).toBe(0);
    expect(step('status').stdout).toContain(`status 99: serving 98 ${'a'.repeat(40)}\n`);
    const record = join(state, 'record');
    writeFileSync(
      record,
      readFileSync(record, 'utf8').replace('state=rolled-back', 'state=switching')
    );
    expect(step('status').stdout).toContain('status 99: unfinished: the switching of release 99');
  });

  it('runs a long step whatever trailing slash STATE_DIR has', () => {
    serveOld();
    settle(SWITCH_SETTINGS.replace(`STATE_DIR=${state}`, `STATE_DIR=${state}/`));
    const { status, stdout } = step('switch');
    expect(status, stdout).toBe(0);
  });

  it('runs no step for a descriptor on the lock that another holds', () => {
    serveOld();
    holdingTheLock(() => {
      const fd = openSync(join(state, 'lock'), 'a');
      try {
        const result = spawnSync(installed, ['99', 'switch'], {
          env: { PATH: '/usr/bin:/bin', HOME: scratch, DEPLOY_RELEASE_LOCK_FD: '3' },
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe', fd],
        });
        expect(result.status).toBe(1);
        expect(result.stdout).toContain('not started by a step holding the lock');
      } finally {
        closeSync(fd);
      }
    });
  });

  it('leaves no rollback when its graph cleanup fails part way', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    mkdirSync(join(releases, '98/files'), { recursive: true });
    const { status } = step('cleanup', { STUB_CLEANUP_FAILS: '1' });
    expect(status).toBe(1);
    expect(existsSync(join(releases, '98'))).toBe(false);
    expect(step('rollback').status).toBe(68);
  });

  it('keeps a release staged after the one serving, and its graph', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    const next = 'f'.repeat(40);
    mkdirSync(join(releases, '100/files'), { recursive: true });
    mkdirSync(join(state, 'stage/100'), { recursive: true });
    writeFileSync(join(state, 'stage/100/staged'), `commit=${next}\nimage_tag=${next}\n`);
    mkdirSync(join(state, 'trees', next), { recursive: true });
    writeFileSync(
      join(scratch, 'images', `candidate-java-library:${next}`),
      `sha256:${'2'.repeat(64)}\n`
    );
    const { status, stdout, calls } = step('cleanup');
    expect(status, stdout).toBe(0);
    expect(existsSync(join(releases, '100/files'))).toBe(true);
    expect(existsSync(join(state, 'trees', next))).toBe(true);
    expect(calls).not.toContain(`docker image rm -- candidate-java-library:${next}`);
    expect(calls.filter((call) => call.startsWith('next-release.sh cleanup'))).toEqual([]);
    expect(stdout).toContain('earlier graphs: kept, release 100 is staged');
  });

  it('keeps a folder a current link names by a relative path', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    mkdirSync(join(releases, '98/files'), { recursive: true });
    rmSync(join(releases, 'current-files'));
    symlinkSync('98/files', join(releases, 'current-files'));
    const { status, stdout } = step('cleanup');
    expect(status, stdout).toBe(0);
    expect(existsSync(join(releases, '98/files'))).toBe(true);
  });

  it('removes only the stack images of the registry, never another image there', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    mkdirSync(join(scratch, 'images', REGISTRY), { recursive: true });
    writeFileSync(join(scratch, 'images', REGISTRY, `exporter:${'c'.repeat(40)}`), '');
    const { calls } = step('cleanup');
    expect(calls).not.toContain(`docker image rm -- ${REGISTRY}/exporter:${'c'.repeat(40)}`);
  });

  it('refuses to clean up after a switch whose tree no longer serves', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    rmSync(checkout);
    symlinkSync(oldTree, checkout);
    expect(step('cleanup').status).toBe(68);
  });

  it("keeps the registry images at a later staged release's image tag", () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    mkdirSync(join(state, 'stage/100'), { recursive: true });
    writeFileSync(
      join(state, 'stage/100/staged'),
      `commit=${'f'.repeat(40)}\nimage_tag=Release100\n`
    );
    mkdirSync(join(scratch, 'images', REGISTRY), { recursive: true });
    writeFileSync(join(scratch, 'images', REGISTRY, 'content-node:Release100'), '');
    const { status, calls } = step('cleanup');
    expect(status).toBe(0);
    expect(calls).not.toContain(`docker image rm -- ${REGISTRY}/content-node:Release100`);
  });

  it('writes nothing over the progress of a step that holds the lock, refusing a pretender', () => {
    serveOld();
    holdingTheLock(() => {
      const text = 'step=switch\nrelease=99\nstate=running\nexit=\npid=1\n';
      writeFileSync(join(state, 'progress'), text);
      for (const fd of ['', '7']) {
        const { status } = run({ args: ['99', 'switch'], env: { DEPLOY_RELEASE_LOCK_FD: fd } });
        expect(status).toBe(1);
      }
      expect(readFileSync(join(state, 'progress'), 'utf8')).toBe(text);
    });
  });

  it("keeps its commands' errors out of what status prints", () => {
    serveOld();
    expect(step('switch', { STUB_LN_SAYS: `${scratch}/private/path` }).status).toBe(0);
    expect(step('status').stdout).not.toContain(`${scratch}/private/path`);
    expect(readFileSync(join(state, 'last.err'), 'utf8')).toContain(`${scratch}/private/path`);
  });

  it('refuses to clean up after a release that is not the one serving, with 68', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    const other = run({ args: ['98', 'cleanup'] });
    expect(other.status, other.stdout).toBe(68);
    serveOld({ stage: false });
    expect(step('cleanup').status).toBe(68);
  });
});

/** The need check says, in bytes. */
const needOf = (stdout: string) => Number(/disk: need (\d+) bytes/.exec(stdout)?.[1] ?? NaN);

describe('the disk check (T022)', () => {
  it('refuses with 67 a need one byte above the free disk, and takes one equal to it', () => {
    serveOld({ stage: false });
    unstage();
    settle();
    publish(manifest(good));
    const first = step('check');
    expect(first.status, first.stdout).toBe(0);
    const need = needOf(first.stdout);
    expect(need).toBeGreaterThan(0);
    const short = step('check', { STUB_FREE: String(need - 1) });
    expect(short.status, short.stdout).toBe(67);
    expect(short.stdout).toContain(
      `refused: not enough disk: need ${need} bytes (${(need / 1e9).toFixed(1)} GB), free ${need - 1} bytes`
    );
    expect(step('check', { STUB_FREE: String(need) }).status).toBe(0);
  });

  it('counts, with no release on the stack, BASE_NEED_BYTES and the files, times DISK_MARGIN', () => {
    serveOld({ stage: false });
    unstage();
    settle();
    publish(manifest(good));
    const keys = KEYS();
    const archives = [keys['solr-index'], keys['release-files']].map((key) => described(key).bytes);
    const data = [keys['analysis-data'], keys['analysis-experiments']].map(
      (key) => described(key).bytes
    );
    const files =
      archives.reduce((a, b) => a + 3 * b, 0) +
      data.reduce((a, b) => a + b, 0) +
      Math.max(...archives);
    const { stdout } = step('check');
    expect(needOf(stdout)).toBe(Math.ceil(1.2 * 1000) + Math.ceil(1.2 * files));
    settle(SETTINGS_TEXT.replace('DISK_MARGIN=1.2', 'DISK_MARGIN=2'));
    expect(needOf(step('check').stdout)).toBe(2 * 1000 + 2 * files);
  });

  it('refuses stage with 67 before it makes, pulls or fetches anything', () => {
    serveOld({ stage: false });
    unstage();
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    const { status, stdout, calls } = step('stage', { STUB_FREE: '1' });
    expect(status, stdout).toBe(67);
    expect(existsSync(tree)).toBe(false);
    expect(calls.filter((call) => /^docker compose|worktree add/.test(call))).toEqual([]);
    expect(downloads(calls)).toEqual([]);
  });

  it("measures the release on the stack: its images' sizes count", () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    // Asked for the next stage of release 99 at another commit: nothing of it is here.
    rmSync(join(state, 'stage'), { recursive: true, force: true });
    rmSync(join(scratch, 'images', `candidate-java-library:${good}`), { force: true });
    settle();
    const smallRun = step('check', { STUB_IMAGE_SIZE: '1000' });
    expect(smallRun.status, smallRun.stdout).toBe(0);
    const small = needOf(smallRun.stdout);
    const large = needOf(step('check', { STUB_IMAGE_SIZE: '1000000' }).stdout);
    expect(large).toBeGreaterThan(small);
  });

  it('does not count again what is already staged', () => {
    serveOld();
    settle();
    const staged = needOf(step('check').stdout);
    rmSync(join(state, 'stage'), { recursive: true, force: true });
    const unstaged = needOf(step('check').stdout);
    expect(staged).toBeLessThan(unstaged);
  });

  it('counts the images again until stage records them made at the commit', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    settle();
    const marked = needOf(step('check', { STUB_IMAGE_SIZE: '1000000' }).stdout);
    // As a stage stopped between its two builds: the images' mark not written.
    rmSync(join(state, 'stage/99/images'));
    const unmarked = needOf(step('check', { STUB_IMAGE_SIZE: '1000000' }).stdout);
    expect(unmarked).toBeGreaterThan(marked);
  });

  it('counts the graph again until stage records it filled', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    settle();
    const marked = needOf(step('check').stdout);
    rmSync(join(state, 'stage/99/graph'));
    writeFileSync(join(scratch, 'volumes/candidate_graphdb-release99/store'), 'x'.repeat(100000));
    const unmarked = needOf(step('check').stdout);
    expect(unmarked).toBeGreaterThan(marked + 100000);
  });

  it('counts an image once, whatever names it has', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    rmSync(join(state, 'stage/99/images'));
    settle();
    mkdirSync(join(scratch, 'images', REGISTRY), { recursive: true });
    const id = `sha256:${'8'.repeat(64)}\n`;
    writeFileSync(join(scratch, 'images', REGISTRY, `site:${good}`), id);
    const one = needOf(step('check', { STUB_IMAGE_SIZE: '1000000' }).stdout);
    writeFileSync(join(scratch, 'images', REGISTRY, `render:${good}`), id);
    const two = needOf(step('check', { STUB_IMAGE_SIZE: '1000000' }).stdout);
    expect(two).toBe(one);
  });

  it('fails, rather than counting nothing, when an image of the release on the stack cannot be measured', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    rmSync(join(state, 'stage/99/graph'));
    rmSync(join(scratch, 'images/reactome/graphdb_readonly:Release99'), { force: true });
    settle();
    const { status, stdout } = step('check');
    expect(status, stdout).toBe(1);
    expect(stdout).toContain('cannot measure an image of release 99');
  });

  it.each(['0', '0.5', 'x'])('fails with DISK_MARGIN=%s', (margin) => {
    serveOld({ stage: false });
    settle(SETTINGS_TEXT.replace('DISK_MARGIN=1.2', `DISK_MARGIN=${margin}`));
    publish(manifest(good));
    const { status, stdout } = step('check');
    expect(status, stdout).toBe(1);
    expect(stdout).toContain('DISK_MARGIN is not a number from 1 up');
  });

  it('takes a retried first stage on a fresh server as having its images and graph', () => {
    serveOld({ stage: false });
    unstage();
    settle();
    publish(manifest(good));
    const before = needOf(step('check').stdout);
    mkdirSync(join(state, 'stage/99'), { recursive: true });
    writeFileSync(join(state, 'stage/99/graph'), '');
    writeFileSync(join(state, 'stage/99/images'), `${good}\n`);
    const after = needOf(step('check').stdout);
    expect(after).toBe(before - Math.ceil(1.2 * 1000));
  });

  it.each([
    ['the images cannot be listed', { STUB_IMAGE_LS_FAILS: '1' }, 'cannot list the images'],
    [
      'no published image of it is here',
      { STUB_NO_PUBLISHED: '1' },
      'no published image of release 99',
    ],
  ])('fails when %s, rather than counting nothing', (_, env, why) => {
    serveOld();
    expect(step('switch').status).toBe(0);
    rmSync(join(state, 'stage/99/images'));
    // The record names a tag no image here has.
    if ('STUB_NO_PUBLISHED' in env) {
      const record = join(state, 'record');
      writeFileSync(
        record,
        readFileSync(record, 'utf8').replace(/^image_tag=.*$/m, `image_tag=${'e'.repeat(40)}`)
      );
    }
    settle();
    const { status, stdout } = step('check', env);
    expect(status, stdout).toBe(1);
    expect(stdout).toContain(why);
  });

  it('counts the largest file once more, an analysis file too', () => {
    serveOld({ stage: false });
    unstage();
    settle();
    const big = 10_000_000;
    publish(manifest(good, { listed: { 'analysis-data': { bytes: big } } }));
    const { stdout } = step('check');
    const keys = KEYS();
    const archives = [keys['solr-index'], keys['release-files']].map((key) => described(key).bytes);
    const files =
      archives.reduce((a, b) => a + 3 * b, 0) +
      big +
      described(keys['analysis-experiments']).bytes +
      big;
    expect(needOf(stdout)).toBe(Math.ceil(1.2 * 1000) + Math.ceil(1.2 * files));
  });

  it('measures what serves after a rollback, not the release rolled back from', () => {
    serveOld();
    // Release 98's published image, which serves again after the rollback.
    writeFileSync(
      join(scratch, 'images', REGISTRY, `content-node:${'a'.repeat(40)}`),
      `sha256:${'5'.repeat(64)}\n`
    );
    expect(step('switch').status).toBe(0);
    expect(step('rollback').status).toBe(0);
    rmSync(join(state, 'stage/99/images'));
    // 99's graph image pruned since: what serves is 98's, measured instead.
    rmSync(join(state, 'stage/99/graph'));
    rmSync(join(scratch, 'images/reactome/graphdb_readonly:Release99'));
    settle();
    const { status, stdout } = step('check');
    expect(status, stdout).toBe(0);
    // Measured, not BASE_NEED_BYTES: the images' sizes count.
    expect(needOf(step('check', { STUB_IMAGE_SIZE: '9000000' }).stdout)).toBeGreaterThan(
      needOf(stdout) + 9_000_000
    );
  });

  it.each([
    [
      'an image tag not a commit',
      () =>
        writeFileSync(join(oldTree, '.env'), OLD_ENV.replace(/^IMAGE_TAG=.*$/m, 'IMAGE_TAG=main')),
    ],
    ['no release content-node answered', () => writeFileSync(join(scratch, 'answers'), '')],
  ])('after a rollback to %s, counts BASE_NEED_BYTES rather than failing', (_, make) => {
    serveOld();
    make();
    expect(step('switch').status).toBe(0);
    writeFileSync(join(scratch, 'answers'), '98');
    expect(step('rollback').status).toBe(0);
    settle();
    rmSync(join(state, 'stage/99/images'));
    try {
      const { status, stdout } = step('check');
      expect(status, stdout).toBe(0);
      // BASE_NEED_BYTES (1000), whatever the images' sizes.
      expect(needOf(step('check', { STUB_IMAGE_SIZE: '9000000' }).stdout)).toBe(needOf(stdout));
    } finally {
      writeFileSync(join(oldTree, '.env'), OLD_ENV);
    }
  });

  it('fails with no release to measure and no BASE_NEED_BYTES', () => {
    serveOld({ stage: false });
    unstage();
    settle(SETTINGS_TEXT.replace('BASE_NEED_BYTES=1000\n', ''));
    publish(manifest(good));
    const { status, stdout } = step('check');
    expect(status, stdout).toBe(1);
    expect(stdout).toContain('no BASE_NEED_BYTES in the settings');
  });

  it('counts no link inside a kind folder, however large what it names', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    settle();
    rmSync(join(state, 'stage/99/solr-index'));
    const before = needOf(step('check').stdout);
    mkdirSync(join(scratch, 'large-elsewhere'), { recursive: true });
    writeFileSync(join(scratch, 'large-elsewhere/big'), 'x'.repeat(5_000_000));
    symlinkSync(join(scratch, 'large-elsewhere'), join(releases, '99/search/elsewhere'));
    try {
      expect(needOf(step('check').stdout)).toBeLessThan(before + 1_000_000);
    } finally {
      rmSync(join(releases, '99/search/elsewhere'));
    }
  });

  it('measures a linked kind folder by what it links to', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    settle();
    rmSync(join(state, 'stage/99/solr-index'));
    const small = needOf(step('check').stdout);
    // The release on the stack's search folder, a link to where it really is.
    const folder = join(releases, '99/search');
    const real = join(scratch, 'elsewhere-search');
    rmSync(real, { recursive: true, force: true });
    renameSync(folder, real);
    writeFileSync(join(real, 'big'), 'x'.repeat(5_000_000));
    symlinkSync(real, folder);
    try {
      const large = needOf(step('check').stdout);
      expect(large).toBeGreaterThan(small + 5_000_000);
    } finally {
      rmSync(folder);
      renameSync(real, folder);
    }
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

/**
 * Production (T040): the manifest's tag is the release's, `Release99`, which spec 032's
 * workflow makes on the day, by digest from the commit's images, then the git tag. The
 * registry here is a folder of the images it holds; the git tag is pushed to the bare
 * repository by the case that needs it.
 */
const registry = join(scratch, 'registry');
const PRODUCTION_STAGE = STAGE_SETTINGS.replace('TARGET=dev\n', 'TARGET=production\n');
const PRODUCTION_SWITCH = SWITCH_SETTINGS.replace('TARGET=dev\n', 'TARGET=production\n');
/** Puts `<name>:<tag>` in the registry: image `id` (a digit), built from `label`. */
function inRegistry(name: string, tag: string, id: number, label = good): void {
  mkdirSync(join(registry, REGISTRY), { recursive: true });
  writeFileSync(
    join(registry, REGISTRY, `${name}:${tag}`),
    `sha256:${String(id).repeat(64)} ${label}\n`
  );
}
/** The git tag Release99 on `commit`, annotated as the workflow makes it; none: removed. */
function gitTag(commit: string | null): void {
  spawnSync('/usr/bin/git', ['--git-dir', bare, 'update-ref', '-d', 'refs/tags/Release99']);
  if (commit === null) return;
  git(work, 'tag', '-f', '-a', 'Release99', '-m', 'Reactome release 99', commit);
  git(work, 'push', '-q', '-f', bare, 'refs/tags/Release99');
}
/** Release 98 serving, release 99 staged for production; the commit's images published. */
function stageProduction(): ReturnType<typeof step> {
  serveOld({ stage: false });
  rmSync(registry, { recursive: true, force: true });
  inRegistry('content-node', good, 1);
  inRegistry('site', good, 2);
  gitTag(null);
  settle(PRODUCTION_STAGE);
  publish(manifest(good, { target: 'production' }), 99, 'production');
  unstage();
  const staged = step('stage');
  settle(PRODUCTION_SWITCH);
  return staged;
}
const pulledAt = (tag: string) =>
  readdirSync(join(scratch, 'images', REGISTRY)).filter((name) => name.endsWith(`:${tag}`));
/** Nothing moved: release 98's tree serves, and no switch was recorded. */
function nothingMoved(): void {
  expect(readlinkSync(checkout)).toBe(oldTree);
  expect(existsSync(join(state, 'record'))).toBe(false);
  expect(readlinkSync(join(serving, 'solr-core'))).toBe(join(serving, 'old/search'));
}

describe('production: the release tag (T040)', () => {
  afterAll(() => {
    rmSync(registry, { recursive: true, force: true });
    gitTag(null);
  });

  it("stages with the commit's images while Release99 does not exist yet", () => {
    const { status, stdout } = stageProduction();
    expect(status, stdout).toBe(0);
    expect(stdout).toContain(`stage 99: images at ${good}: pulled\n`);
    expect(stdout.endsWith('stage 99: staged 99 Release99\nstage 99: ok\n'), stdout).toBe(true);
    expect(pulledAt(good).sort()).toEqual([`content-node:${good}`, `site:${good}`]);
    expect(pulledAt('Release99')).toEqual([]);
    // The tree's .env keeps the release's tag, which the switch runs at.
    expect(imageTag(join(tree, '.env'))).toBe('Release99');
  });

  it('refuses (66) to switch with no git tag Release99, moving nothing', () => {
    expect(stageProduction().status).toBe(0);
    inRegistry('content-node', 'Release99', 1);
    inRegistry('site', 'Release99', 2);
    const { status, stdout, calls } = step('switch');
    expect(status, stdout).toBe(66);
    expect(stdout).toContain('there is no git tag Release99 yet: make the release tag');
    nothingMoved();
    expect(calls.filter((call) => call.includes(':Release99'))).toEqual([]);
  });

  it('refuses (66) the git tag Release99 on another commit, moving nothing', () => {
    expect(stageProduction().status).toBe(0);
    inRegistry('content-node', 'Release99', 1);
    inRegistry('site', 'Release99', 2);
    gitTag(changed);
    const { status, stdout } = step('switch');
    expect(status, stdout).toBe(66);
    expect(stdout).toContain(
      `the git tag Release99 names ${changed}, not the manifest's commit ${good}`
    );
    nothingMoved();
  });

  it('refuses (66) while an image has no Release99, moving nothing', () => {
    expect(stageProduction().status).toBe(0);
    inRegistry('content-node', 'Release99', 1);
    gitTag(good);
    const { status, stdout } = step('switch');
    expect(status, stdout).toBe(66);
    expect(stdout).toContain('could not pull site at Release99: make the release tag');
    nothingMoved();
  });

  it("refuses (66) Release99 on an image other than the commit's, moving nothing", () => {
    expect(stageProduction().status).toBe(0);
    inRegistry('content-node', 'Release99', 1);
    // Built from the commit, even: another image all the same.
    inRegistry('site', 'Release99', 3);
    gitTag(good);
    const { status, stdout } = step('switch');
    expect(status, stdout).toBe(66);
    expect(stdout).toContain(`site's Release99 is not commit ${good}'s image`);
    nothingMoved();
  });

  it('switches once the tag is on the commit and on every image, and runs at it', () => {
    expect(stageProduction().status).toBe(0);
    inRegistry('content-node', 'Release99', 1);
    inRegistry('site', 'Release99', 2);
    gitTag(good);
    const { status, stdout } = step('switch');
    expect(status, stdout).toBe(0);
    expect(stdout).toContain(`switch 99: git tag Release99: on ${good}\n`);
    expect(stdout).toContain(`switch 99: images at Release99: commit ${good}'s\n`);
    expect(stdout.endsWith('switch 99: serving 99 Release99\nswitch 99: ok\n'), stdout).toBe(true);
    expect(readlinkSync(checkout)).toBe(tree);
    expect(imageTag(join(checkout, '.env'))).toBe('Release99');
    expect(pulledAt('Release99').sort()).toEqual(['content-node:Release99', 'site:Release99']);
    expect(readFileSync(join(state, 'record'), 'utf8')).toContain('image_tag=Release99\n');
  });

  it('checks nothing of the kind on dev, which runs at the commit', () => {
    rmSync(registry, { recursive: true, force: true });
    gitTag(null);
    serveOld();
    const { status, stdout } = step('switch');
    expect(status, stdout).toBe(0);
    expect(stdout).not.toContain('Release99:');
  });
});

/**
 * content-node's search (T083): Solr's settings in the credentials file, checked at stage
 * and at switch before anything moves, and the switch waiting for a search to find
 * entries before it calls the release served.
 */
describe("content-node's search (T083)", () => {
  // A value that must never reach the output.
  const SECRET = 'never-printed-9f3c';
  // Removed first: what a test left there may be a FIFO, which a write would wait on.
  const withCredentials = (text: string) => {
    rmSync(credentials, { force: true });
    writeFileSync(credentials, text, { mode: 0o600 });
  };
  afterEach(() => {
    withCredentials(CREDENTIALS);
    writeFileSync(join(oldTree, '.env'), OLD_ENV);
  });
  const searched = (calls: string[]) =>
    calls.filter((call) => call.startsWith('curl ') && call.includes('/ContentService/search/'));

  /**
   * Stage with this credentials file, release 98 serving (whatever the tests before left
   * serving): what it said, and whether it pulled anything.
   */
  function stageWith(text: string) {
    serveOld({ stage: false });
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    withCredentials(text);
    const result = step('stage');
    return { ...result, pulled: result.calls.some((call) => call.startsWith('docker compose')) };
  }

  it('refuses at stage a credentials file without SOLR_URL, naming it and printing no value', () => {
    const { status, stdout, pulled } = stageWith(`NEO4J_PASSWORD=${SECRET}\n`);
    expect(status, stdout).toBe(1);
    expect(stdout).toContain(
      "stage 99: failed: the credentials file (CONTENT_NODE_ENV_FILE) has no SOLR_URL: content-node's search needs it\n"
    );
    expect(stdout).not.toContain(SECRET);
    expect(pulled).toBe(false);
  });

  it('refuses at stage an empty SOLR_URL, and one only a comment gives', () => {
    for (const text of [
      'SOLR_URL=\n',
      'SOLR_URL=   \n',
      '# SOLR_URL=http://127.0.0.1:8983/solr/reactome\n',
      'SOLR_URL=http://127.0.0.1:8983/solr/reactome\nSOLR_URL=\n',
    ]) {
      const { status, stdout, pulled } = stageWith(text);
      expect(status, text).toBe(1);
      expect(stdout, text).toContain('has no SOLR_URL');
      expect(pulled).toBe(false);
    }
  });

  it('refuses at stage a SOLR_URL carrying credentials, or one without the other of user and password, printing no value', () => {
    for (const [text, said] of [
      [
        `SOLR_URL=http://solr:${SECRET}@127.0.0.1:8983/solr/reactome\n`,
        'SOLR_URL is not an http(s) URL without credentials',
      ],
      [`SOLR_URL=${SECRET}\n`, 'SOLR_URL is not an http(s) URL without credentials'],
      [`${CREDENTIALS}SOLR_USER=${SECRET}\n`, 'has SOLR_USER but no SOLR_PASSWORD'],
      [`${CREDENTIALS}SOLR_PASSWORD=${SECRET}\nSOLR_USER=\n`, 'has SOLR_PASSWORD but no SOLR_USER'],
    ] as const) {
      const { status, stdout, pulled } = stageWith(text);
      expect(status, text).toBe(1);
      expect(stdout, text).toContain(said);
      expect(stdout).not.toContain(SECRET);
      expect(pulled).toBe(false);
    }
  });

  it('stages with SOLR_URL, alone or with both user and password, read as content-node reads them', () => {
    for (const text of [
      CREDENTIALS,
      ` SOLR_URL = http://127.0.0.1:8983/solr/reactome/ \r\nSOLR_USER=solr\nSOLR_PASSWORD=${SECRET}#$x\n`,
    ]) {
      const { status, stdout } = stageWith(text);
      expect(status, stdout).toBe(0);
      expect(stdout).not.toContain(SECRET);
    }
  });

  it('stages with a byte-order mark before SOLR_URL, which content-node trims', () => {
    const { status, stdout } = stageWith('\uFEFFSOLR_URL=http://127.0.0.1:8983/solr/reactome\n');
    expect(status, stdout).toBe(0);
  });

  it("stages with SOLR_URL's scheme in capitals, a URL as content-node reads one", () => {
    const { status, stdout } = stageWith('SOLR_URL=HTTP://127.0.0.1:8983/solr/reactome\n');
    expect(status, stdout).toBe(0);
  });

  it('refuses at once a credentials file that is a FIFO, never waiting on it', () => {
    serveOld({ stage: false });
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    rmSync(credentials, { force: true });
    expect(spawnSync('mkfifo', [credentials]).status).toBe(0);
    const started = Date.now();
    const { status, stdout } = step('stage');
    expect(status, stdout).toBe(1);
    expect(stdout).toContain(
      'stage 99: failed: CONTENT_NODE_ENV_FILE names no file root can read\n'
    );
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it("reads the serving .env for the credentials file only once it is checked root's alone", () => {
    serveOld({ stage: false });
    writeFileSync(
      join(oldTree, '.env'),
      OLD_ENV.replace(
        /^CONTENT_NODE_ENV_FILE=.*$/m,
        'CONTENT_NODE_ENV_FILE=/elsewhere/content-node.env'
      )
    );
    chmodSync(join(oldTree, '.env'), 0o666);
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    try {
      const { status, stdout } = step('stage');
      expect(status, stdout).toBe(1);
      expect(stdout).toContain("the checkout's .env is not root's");
      expect(stdout).not.toContain('CONTENT_NODE_ENV_FILE');
    } finally {
      chmodSync(join(oldTree, '.env'), 0o644);
    }
  });

  it('gives up reading a credentials file that never answers, after 5 s', () => {
    serveOld({ stage: false });
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    // head, for the script's one read of the file, hangs (a mount that stopped
    // answering, say); every other head is head.
    const head = join(bin, 'head');
    writeFileSync(
      head,
      '#!/bin/bash\ncase "$*" in *1048576*) exec /bin/sleep 30 ;; esac\nexec env PATH=/usr/bin:/bin head "$@"\n',
      { mode: 0o755 }
    );
    try {
      const started = Date.now();
      const { status, stdout } = step('stage');
      expect(status, stdout).toBe(1);
      expect(stdout).toContain(
        'stage 99: failed: cannot read the credentials file (CONTENT_NODE_ENV_FILE)\n'
      );
      expect(Date.now() - started).toBeLessThan(20_000);
    } finally {
      rmSync(head, { force: true });
    }
  }, 60_000);

  // compose mounts content-node the credentials file the serving .env names: the one
  // checked must be that one.
  for (const [how, env] of [
    [
      'names another credentials file',
      OLD_ENV.replace(
        /^CONTENT_NODE_ENV_FILE=.*$/m,
        'CONTENT_NODE_ENV_FILE=/elsewhere/content-node.env'
      ),
    ],
    [
      'names none (compose would mount its default)',
      OLD_ENV.replace(/^CONTENT_NODE_ENV_FILE=.*\n/m, ''),
    ],
    // compose takes the last line, in a form env_value does not read.
    [
      'sets it twice, in two forms',
      `${OLD_ENV}CONTENT_NODE_ENV_FILE = /elsewhere/content-node.env\n`,
    ],
  ] as const) {
    it(`refuses at stage when the serving .env ${how}, pulling nothing`, () => {
      serveOld({ stage: false });
      writeFileSync(join(oldTree, '.env'), env);
      settle(STAGE_SETTINGS);
      publish(manifest(good));
      unstage();
      const { status, stdout, calls } = step('stage');
      expect(status, stdout).toBe(1);
      expect(stdout).toContain(
        "stage 99: failed: the serving .env does not name the settings' CONTENT_NODE_ENV_FILE: content-node would be given another credentials file than the one checked\n"
      );
      expect(stdout).not.toContain('/elsewhere');
      expect(calls.some((call) => call.startsWith('docker compose'))).toBe(false);
    });

    it(`refuses at switch when the serving .env ${how}, moving nothing`, () => {
      serveOld();
      writeFileSync(join(oldTree, '.env'), env);
      const { status, stdout } = step('switch');
      expect(status, stdout).toBe(1);
      expect(stdout).toContain(
        "switch 99: failed: the serving .env does not name the settings' CONTENT_NODE_ENV_FILE"
      );
      nothingMoved();
    });
  }

  it('refuses at switch a credentials file without SOLR_URL, moving nothing', () => {
    serveOld();
    withCredentials(`NEO4J_PASSWORD=${SECRET}\nSOLR_URL=\n`);
    const { status, stdout, calls } = step('switch');
    expect(status, stdout).toBe(1);
    expect(stdout).toContain(
      "switch 99: failed: the credentials file (CONTENT_NODE_ENV_FILE) has no SOLR_URL: content-node's search needs it\n"
    );
    expect(stdout).not.toContain(SECRET);
    nothingMoved();
    expect(
      calls.filter((call) =>
        /^(docker (compose|tag)|next-release|systemctl (?!is-active))/.test(call)
      )
    ).toEqual([]);
  });

  it('rolls back whatever the credentials file says: the way back never waits on search', () => {
    serveOld();
    expect(step('switch').status).toBe(0);
    withCredentials('NEO4J_USER=neo4j\n');
    const { status, stdout, calls } = step('rollback', { STUB_SEARCH: 'fails' });
    expect(status, stdout).toBe(0);
    expect(readlinkSync(checkout)).toBe(oldTree);
    expect(searched(calls)).toEqual([]);
  });

  it("switches once content-node's search finds entries, asked of content-node itself", () => {
    serveOld();
    const { status, stdout, calls } = step('switch');
    expect(status, stdout).toBe(0);
    expect(searched(calls)).toEqual([
      'curl -sf -m 10 http://127.0.0.1:4400/ContentService/search/query?query=TP53&cluster=true',
    ]);
  });

  for (const [how, stub] of [
    ['answers an error', 'fails'],
    ['finds nothing', 'none'],
  ] as const)
    it(`fails the switch, rolled back, when content-node's search ${how} once it answers the release`, () => {
      serveOld();
      const { status, stdout, calls } = step('switch', { STUB_SEARCH: stub });
      expect(status, stdout).toBe(1);
      expect(stdout).toContain(
        "switch 99: content-node's search finds nothing: Solr does not answer it\n"
      );
      expect(stdout).toContain("switch 99: the release's search does not answer: rolling back\n");
      expect(stdout).toContain('switch 99: failed: the switch failed, and was rolled back\n');
      // Asked again and again (the stub's sleep is instant), then given up.
      expect(searched(calls)).toHaveLength(30);
      expect(readlinkSync(checkout)).toBe(oldTree);
      expect(readlinkSync(join(serving, 'solr-core'))).toBe(join(serving, 'old/search'));
    });
});

describe("content-node's interactor folders (review of 22 Dec, A-M1)", () => {
  afterEach(() => writeFileSync(join(oldTree, '.env'), OLD_ENV));
  // The serving .env with $key's lines replaced by $line (none when empty).
  const envWith = (key: string, line: string) =>
    OLD_ENV.replace(new RegExp(`^${key}=.*\\n`, 'm'), line ? `${line}\n` : '');
  const NEEDS = {
    PSICQUIC_CACHE_DIR: "content-node's PSICQUIC answers would go uncached",
    CUSTOM_INTERACTORS_DIR: 'custom interactor uploads and token reads would answer 503',
  } as const;

  for (const [key, why] of Object.entries(NEEDS)) {
    const refused = `the serving .env does not set ${key}, once, to a folder by its absolute path: ${why}`;
    for (const [how, line] of [
      ['leaves it out', ''],
      ['sets it empty', `${key}=`],
      ['only comments it', `# ${key}=${psicquicCache}`],
      // compose would take a bare name for a named volume, and a relative path for a
      // folder of the checkout.
      ['names a volume', `${key}=psicquic-cache`],
      ['names a relative path', `${key}=./data`],
      ['names a folder that is not there', `${key}=${join(scratch, 'no-such-folder')}`],
      ['names a file', `${key}=${credentials}`],
      // A folder that is there from where the script runs, which compose would still
      // take as one of the checkout's.
      ['names a relative folder that is there', `${key}=deploy`],
      // compose keeps the last line of any form, here one the check cannot read
      // (an unset variable, so a named volume), so a key set twice is refused.
      ['sets it twice', `${key}=${psicquicCache}\n${key}=\${UNSET_FOLDER}`],
      ['sets it twice, the second in another form', `${key}=${psicquicCache}\n${key} = ./data`],
    ] as const) {
      it(`refuses at stage when the serving .env ${how} for ${key}, pulling nothing`, () => {
        serveOld({ stage: false });
        writeFileSync(join(oldTree, '.env'), envWith(key, line));
        settle(STAGE_SETTINGS);
        publish(manifest(good));
        unstage();
        const { status, stdout, calls } = step('stage');
        expect(status, stdout).toBe(1);
        expect(stdout).toContain(`stage 99: failed: ${refused}\n`);
        expect(calls.some((call) => call.startsWith('docker compose'))).toBe(false);
      });
    }

    it(`refuses at switch when the serving .env leaves out ${key}, moving nothing`, () => {
      serveOld();
      writeFileSync(join(oldTree, '.env'), envWith(key, ''));
      const { status, stdout, calls } = step('switch');
      expect(status, stdout).toBe(1);
      expect(stdout).toContain(`switch 99: failed: ${refused}\n`);
      nothingMoved();
      expect(
        calls.filter((call) =>
          /^(docker (compose|tag)|next-release|systemctl (?!is-active))/.test(call)
        )
      ).toEqual([]);
    });
  }

  it('stages and switches with both set to folders, each on one line', () => {
    serveOld({ stage: false });
    writeFileSync(join(oldTree, '.env'), OLD_ENV);
    settle(STAGE_SETTINGS);
    publish(manifest(good));
    unstage();
    const staged = step('stage');
    expect(staged.status, staged.stdout).toBe(0);
    settle(SWITCH_SETTINGS);
    const { status, stdout } = step('switch');
    expect(status, stdout).toBe(0);
  });
});
