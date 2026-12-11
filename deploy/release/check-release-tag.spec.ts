// @vitest-environment node
//
// deploy/release/check-release-tag.sh (spec 035 T041): the Release tag stage, after the
// approval. It runs here in a checkout whose `origin` is a bare repository with `main`,
// and the git tag pushed there by the case that needs it, with docker as a stand-in on
// PATH (the registry's manifests, each tag's from a list).
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, 'check-release-tag.sh');
const scratch = mkdtempSync(join(tmpdir(), 'check-release-tag-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const bin = join(scratch, 'bin');
mkdirSync(bin);

const stub = (name: string, body: string) => {
  writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`);
  chmodSync(join(bin, name), 0o755);
};
// docker: `manifest inspect <registry>/<name>:<tag>` prints the manifest that tag names:
// at the commit, the image's own; at a Release tag the same, unless the image is listed
// in STUB_UNTAGGED (none: exit 1) or STUB_MOVED (another manifest).
stub(
  'docker',
  `printf 'docker %s\\n' "$*" >>"$STUB_CALLS"
ref="\${@: -1}"; name="\${ref##*/}"; tag="\${name#*:}"; name="\${name%%:*}"
if [[ $tag == Release* ]]; then
  case " \${STUB_UNTAGGED:-} " in *" $name "*) exit 1 ;; esac
  case " \${STUB_MOVED:-} " in *" $name "*) echo "{\\"config\\": \\"another $name\\"}"; exit 0 ;; esac
fi
echo "{\\"config\\": \\"$name\\"}"`
);

const origin = join(scratch, 'origin.git');
const checkout = join(scratch, 'checkout');
// Never the caller's environment: inside a worktree's pre-push hook git exports GIT_DIR
// and the like, and a git run with them acts on the repository being pushed.
const GIT_ENV = {
  PATH: '/usr/bin:/bin',
  HOME: scratch,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example',
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: GIT_ENV }).trim();
const COMPOSE = [
  'services:',
  '  render:',
  '    image: ${REGISTRY:-registry.invalid}/render:${IMAGE_TAG:-main}',
  '  graphdb:',
  '    image: reactome/graphdb_readonly:Release99',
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
writeFileSync(join(checkout, 'docker-compose.yml'), COMPOSE);
git(checkout, 'add', '.');
git(checkout, 'commit', '--quiet', '-m', 'release 99');
const released = git(checkout, 'rev-parse', 'HEAD');
writeFileSync(join(checkout, 'extra'), 'x\n');
git(checkout, 'add', '.');
git(checkout, 'commit', '--quiet', '-m', 'later');
const later = git(checkout, 'rev-parse', 'HEAD');
git(checkout, 'push', '--quiet', 'origin', 'main');

/** The git tag Release99 on `commit` in origin, annotated as the workflow makes it; none: removed. */
function tagged(commit: string | null): void {
  // Never the caller's environment here either: removing a tag with GIT_DIR set
  // would remove it from the repository being pushed.
  spawnSync('git', ['--git-dir', origin, 'update-ref', '-d', 'refs/tags/Release99'], {
    env: GIT_ENV,
  });
  spawnSync('git', ['-C', checkout, 'tag', '-d', 'Release99'], { env: GIT_ENV });
  if (commit === null) return;
  git(checkout, 'tag', '-a', 'Release99', '-m', 'Reactome release 99', commit);
  git(checkout, 'push', '--quiet', 'origin', 'refs/tags/Release99');
}
beforeEach(() => tagged(released));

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
      REGISTRY: 'registry.example/reactome',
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

describe('check-release-tag.sh', () => {
  it("accepts Release99 on the commit and on every image at the commit's manifest", () => {
    const { code, out, err, calls } = run(['99', released]);
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(out).toContain(`release tag: the git tag Release99 names ${released}`);
    expect(out).toContain('release tag: ok');
    for (const name of ['render', 'content-node', 'nginx-candidate', 'nginx-production']) {
      expect(calls).toContain(
        `docker manifest inspect registry.example/reactome/${name}:${released}`
      );
      expect(calls).toContain(
        `docker manifest inspect registry.example/reactome/${name}:Release99`
      );
    }
  });

  it('refuses with no git tag, reminding of the workflow, asking the registry nothing', () => {
    tagged(null);
    const { code, err, calls } = run(['99', released]);
    expect(code).toBe(1);
    expect(err).toContain(
      'there is no git tag Release99: make it with the "Tag release images" workflow'
    );
    expect(calls).toBe('');
  });

  it('refuses the git tag on another commit', () => {
    tagged(later);
    const { code, err } = run(['99', released]);
    expect(code).toBe(1);
    expect(err).toContain(`the git tag Release99 names ${later}, not ${released}`);
  });

  it('refuses an image without the tag', () => {
    const { code, err } = run(['99', released], { STUB_UNTAGGED: 'nginx-production' });
    expect(code).toBe(1);
    expect(err).toContain('image nginx-production has no Release99: make it with');
  });

  it("refuses an image whose tag names another manifest than the commit's", () => {
    const { code, err } = run(['99', released], { STUB_MOVED: 'content-node' });
    expect(code).toBe(1);
    expect(err).toContain(`image content-node's Release99 is not its ${released}`);
  });

  it('refuses bad parameters before anything is asked', () => {
    for (const [args, env] of [
      [['099', released], {}],
      [['99', released.slice(1)], {}],
      [['99', released, '7'], {}],
      [['99', released], { REGISTRY: 'reactome' }],
    ] as [string[], Record<string, string>][]) {
      const { code, calls } = run(args, env);
      expect(code, `${args.join(' ')} ${JSON.stringify(env)}`).toBe(2);
      expect(calls).toBe('');
    }
  });
});
