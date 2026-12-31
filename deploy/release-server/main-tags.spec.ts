// The publish workflow's last step points each image's `main` tag at the
// commit's image and reads the tag back. ECR Public answers that read with the
// old digest for a few seconds after the push, and the step used to stop at the
// first image, leaving every image after `site` behind (seen on every merge of
// 6 Dec 2026). This runs the step's own script against stand-ins for aws,
// docker and gh that answer the way the registry did, in a folder standing for
// the commit's checkout. analysis-node is moved only for a commit that has its
// Dockerfile, as the publish job builds it only then (spec 040 T029b).
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const ROOT = join(__dirname, '../..');
const SHA = 'b'.repeat(40);
const OLD = 'a'.repeat(40);
const IMAGES = [
  'site',
  'content-node',
  'render',
  'analysis-gateway',
  'analysis-node',
  'mcp',
  'nginx-dev',
  'nginx-release',
  'nginx-production',
  'nginx-candidate',
];

interface Step {
  name?: string;
  run?: string;
}
interface Workflow {
  jobs: Record<string, { steps?: Step[] }>;
}

function stepScript(): string {
  const workflow = parse(
    readFileSync(join(ROOT, '.github/workflows/publish-images.yml'), 'utf8')
  ) as Workflow;
  for (const job of Object.values(workflow.jobs)) {
    for (const step of job.steps ?? []) {
      if (step.name === "Point main at this commit's images" && step.run) return step.run;
    }
  }
  throw new Error('no step that points main at the images');
}

// Each stand-in keeps its state in files under $STATE. aws logs the images
// and tags it is asked about.
const AWS = `#!/bin/bash
echo "$*" >> "$STATE/aws"
exit 0
`;
const GH = `#!/bin/bash
echo ahead
`;
// inspect REF --format '{{json .Image}}' gives main's commit label;
// inspect REF --format '{{json .Manifest}}' gives a digest: the commit's own,
// or main's, which stays the old one for $STALE reads after main is moved.
const DOCKER = `#!/bin/bash
set -euo pipefail
ref=""; format=""; tag=""; src=""
args=("$@")
for ((i = 0; i < \${#args[@]}; i++)); do
  case "\${args[i]}" in
    --format) format="\${args[i+1]}" ;;
    --tag) tag="\${args[i+1]}"; src="\${args[i+2]}" ;;
  esac
done
sub="\${args[2]}"
if [ "$sub" = create ]; then
  name="\${tag##*/}"; name="\${name%%:*}"
  touch "$STATE/moved-$name"
  exit 0
fi
ref="\${args[3]}"
name="\${ref##*/}"; name="\${name%%:*}"; t="\${ref##*:}"
digest() { printf 'sha256:%064d' "$1"; }
if [ "$format" = '{{json .Image}}' ]; then
  echo '{"config":{"Labels":{"org.opencontainers.image.revision":"'"$OLD"'"}}}'
  exit 0
fi
if [ "$t" != main ]; then echo '{"digest":"'"$(digest 2)"'"}'; exit 0; fi
if [ ! -e "$STATE/moved-$name" ]; then echo '{"digest":"'"$(digest 1)"'"}'; exit 0; fi
reads=$(cat "$STATE/reads-$name" 2>/dev/null || echo 0)
echo $((reads + 1)) > "$STATE/reads-$name"
if [ "$reads" -lt "$STALE" ]; then echo '{"digest":"'"$(digest 1)"'"}'; else echo '{"digest":"'"$(digest 2)"'"}'; fi
`;

let dir: string;
let bin: string;
let state: string;
let commit: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'main-tags-'));
  bin = join(dir, 'bin');
  state = join(dir, 'state');
  commit = join(dir, 'commit');
  for (const d of [bin, state, join(commit, 'deploy/analysis-node')])
    mkdirSync(d, { recursive: true });
  writeFileSync(join(commit, 'deploy/analysis-node/Dockerfile'), 'FROM scratch\n');
  for (const [name, body] of [
    ['aws', AWS],
    ['gh', GH],
    ['docker', DOCKER],
  ] as const) {
    writeFileSync(join(bin, name), body);
    chmodSync(join(bin, name), 0o755);
  }
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(stale: number, tries?: number) {
  const result = spawnSync('bash', ['-c', stepScript()], {
    cwd: commit,
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env['PATH'] ?? ''}`,
      STATE: state,
      STALE: String(stale),
      OLD,
      SHA,
      REGISTRY: 'registry.example/reactome',
      GITHUB_REPOSITORY: 'owner/repo',
      READBACK_WAIT: '0',
      ...(tries === undefined ? {} : { READBACK_TRIES: String(tries) }),
    },
  });
  const moved = readdirSync(state)
    .filter((f) => f.startsWith('moved-'))
    .map((f) => f.slice('moved-'.length))
    .sort();
  const asked = readFileSync(join(state, 'aws'), 'utf8');
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, moved, asked };
}

describe("pointing main at a commit's images", () => {
  it('moves every image when the registry answers at once', () => {
    const { status, stderr, moved } = run(0);
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(moved).toEqual([...IMAGES].sort());
  });

  it('waits out a registry that still names the old image for a few reads', () => {
    const { status, stderr, moved } = run(3);
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(moved).toEqual([...IMAGES].sort());
  });

  // main's commits until v100 is merged: no analysis-node image was built, so
  // it is neither confirmed nor moved, and every other image still moves.
  it('leaves analysis-node out for a commit without its Dockerfile', () => {
    rmSync(join(commit, 'deploy/analysis-node'), { recursive: true });
    const { status, stdout, stderr, moved, asked } = run(0);
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(stdout).toContain(`analysis-node: ${SHA} has no deploy/analysis-node/Dockerfile`);
    expect(moved).toEqual(IMAGES.filter((name) => name !== 'analysis-node').sort());
    expect(asked).toContain('--repository-name site ');
    expect(asked).not.toContain('analysis-node');
  });

  it('still fails when main never names the commit’s image', () => {
    const { status, stderr } = run(100, 3);
    expect(status).toBe(1);
    expect(stderr).toContain('site: main names sha256:');
  });
});
