// @vitest-environment node
//
// deploy/release/upload-files.sh (spec 035 T023, research R3): the release's four
// files packed and uploaded to its `website` folder, and the two manifests written
// from what was uploaded. The release server has neither node nor the AWS CLI (research
// R20), so neither is on the script's PATH here: docker is a stand-in, running the AWS
// CLI's part against a folder standing for S3, and content-node's node as this node,
// on tools/release-check/manifest.ts through the mounts it is given; tar and sha256sum
// are the real ones.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { validate } from '../../tools/release-check/manifest.ts';

const SCRIPT = join(import.meta.dirname, 'upload-files.sh');
const scratch = mkdtempSync(join(tmpdir(), 'upload-files-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const bin = join(scratch, 'bin');
mkdirSync(bin);
const BUCKET = 'bucket';
const PREFIX = 'releases';
const COMMIT = 'a'.repeat(40);
const REGISTRY = 'registry.example/reactome';
const IMAGE_ID = `sha256:${'c'.repeat(64)}`;
const AWS_IMAGE = /^AWS_CLI_IMAGE=(.*)$/m.exec(
  readFileSync(join(import.meta.dirname, 'tool-images.env'), 'utf8')
)?.[1];

// The script's PATH: the stand-in, and the host's own tools it may use, one by one, so
// neither node nor aws can be reached however the host running this is set up.
const tools = join(scratch, 'tools');
mkdirSync(tools);
for (const tool of [
  'bash',
  'cat',
  'cp',
  'cut',
  'dirname',
  'gzip',
  'id',
  'mkdir',
  'rm',
  'sed',
  'sha256sum',
  'stat',
  'tar',
]) {
  const found = (process.env['PATH'] ?? '')
    .split(delimiter)
    .map((folder) => join(folder, tool))
    .find((path) => existsSync(path));
  if (!found) throw new Error(`${tool} is not on this PATH`);
  symlinkSync(found, join(tools, tool));
}

// docker, standing in for the registry and the two images. `pull` succeeds but for an
// image STUB_PULL_FAIL names; `image inspect` answers IMAGE_ID and the revision label
// STUB_LABEL. `run`, its options read and its mounts' sources put back for their
// targets in the arguments (a mount not read-only refused): the AWS CLI's image copies
// `s3 cp <file> s3://…` into the folder STUB_S3 names (failing for a key STUB_FAIL_KEY
// ends with), and head-object prints the stored size, or STUB_SIZE; IMAGE_ID with
// node as its entry point is this node. Each call is logged, whole, to STUB_CALLS.
writeFileSync(
  join(bin, 'docker'),
  `#!/bin/bash
printf 'docker %s\\n' "$*" >>"$STUB_CALLS"
case "$1" in
  pull)
    [ -n "\${STUB_PULL_FAIL:-}" ] && [ "\${@: -1}" = "$STUB_PULL_FAIL" ] && exit 1
    exit 0 ;;
  image)
    echo "${IMAGE_ID} $STUB_LABEL"; exit 0 ;;
  run) shift ;;
  *) exit 1 ;;
esac
sources=(); targets=(); entrypoint=''
while [ $# -gt 0 ]; do
  case "$1" in
    --rm|--read-only) shift ;;
    --mount)
      [[ $2 =~ ^type=bind,source=([^,]+),target=([^,]+),readonly$ ]] || exit 99
      sources+=("\${BASH_REMATCH[1]}"); targets+=("\${BASH_REMATCH[2]}"); shift 2 ;;
    --entrypoint) entrypoint="$2"; shift 2 ;;
    --*) shift 2 ;;
    *) break ;;
  esac
done
image="$1"; shift
args=()
for arg in "$@"; do
  for i in "\${!targets[@]}"; do
    t="\${targets[$i]}"
    if [ "$arg" = "$t" ]; then arg="\${sources[$i]}"; elif [[ $arg == "$t"/* ]]; then arg="\${sources[$i]}\${arg#"$t"}"; fi
  done
  args+=("$arg")
done
set -- "\${args[@]}"
if [ "$image" = "${IMAGE_ID}" ] && [ "$entrypoint" = node ]; then exec "${process.execPath}" "$@"; fi
[ "$image" = "${AWS_IMAGE}" ] || exit 98
if [ "$1 $2" = "s3 cp" ]; then
  to="\${@: -1}"; from="\${@: -2:1}"
  [ -n "\${STUB_FAIL_KEY:-}" ] && [[ $to == *"$STUB_FAIL_KEY" ]] && exit 1
  mkdir -p "$(dirname "$STUB_S3/\${to#s3://}")" && cp "$from" "$STUB_S3/\${to#s3://}"; exit
fi
if [ "$1 $2" = "s3api head-object" ]; then
  f="$STUB_S3/$4/$6"; [ -f "$f" ] || exit 254
  if [ -n "\${STUB_SIZE:-}" ]; then echo "$STUB_SIZE"; else stat -c %s "$f"; fi; exit
fi
exit 1
`
);
chmodSync(join(bin, 'docker'), 0o755);

// The release server's sources: the index folder, the two analysis files, and the
// files folder with the three parts the stack reads, and the Fireworks layouts and
// another folder, which it does not.
const sources = join(scratch, 'sources');
const index = join(sources, 'solr/reactome');
const files = join(sources, 'download/99');
mkdirSync(join(index, 'data'), { recursive: true });
writeFileSync(join(index, 'data/segment'), 'index\n');
for (const part of ['diagram', 'ehld', 'figures', 'fireworks', 'other']) {
  mkdirSync(join(files, part), { recursive: true });
  writeFileSync(join(files, part, 'file'), `${part}\n`);
}
const data = join(sources, 'analysis/analysis_v99.bin');
const experiments = join(sources, 'analysis/experiments.bin');
mkdirSync(dirname(data), { recursive: true });
writeFileSync(data, 'analysis data\n');
writeFileSync(experiments, 'experiments\n');
const SOURCES = [
  `solr-index=${index}`,
  `analysis-data=${data}`,
  `analysis-experiments=${experiments}`,
  `release-files=${files}`,
].join('\n');

let runs = 0;
function run(args: string[], env: Record<string, string> = {}) {
  const dir = join(scratch, `run-${++runs}`);
  mkdirSync(dir);
  const calls = join(dir, 'calls.log');
  writeFileSync(calls, '');
  const s3 = join(dir, 's3');
  const result = spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      PATH: `${bin}:${tools}`,
      HOME: scratch,
      S3_PREFIX: `s3://${BUCKET}/${PREFIX}`,
      FILE_SOURCES: SOURCES,
      WORK: join(dir, 'work'),
      REGISTRY,
      STUB_CALLS: calls,
      STUB_S3: s3,
      STUB_LABEL: COMMIT,
      ...env,
    },
  });
  const folder = join(s3, BUCKET, PREFIX, '99', 'website');
  return {
    code: result.status,
    out: result.stdout,
    err: result.stderr,
    calls: readFileSync(calls, 'utf8'),
    folder,
  };
}
const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const listed = (archive: string) =>
  execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).trim().split('\n').sort();

describe('upload-files.sh', () => {
  it("uploads the four files to the release's website folder, and both manifests", () => {
    const { code, out, err, folder } = run(['99', COMMIT, '7']);
    expect(err).not.toContain('failed');
    expect(code).toBe(0);
    expect(out).toContain('upload: ok');
    // The two analysis files whole, by their own names.
    expect(readFileSync(join(folder, 'analysis_v99.bin'), 'utf8')).toBe('analysis data\n');
    expect(readFileSync(join(folder, 'experiments.bin'), 'utf8')).toBe('experiments\n');
    // The index folder's contents at the archive's top; the files folder's four parts only.
    expect(listed(join(folder, 'solr-index.tar.gz'))).toContain('./data/segment');
    const parts = listed(join(folder, 'release-files.tar.gz'));
    for (const part of ['diagram', 'ehld', 'figures']) expect(parts).toContain(`${part}/file`);
    // Nothing else: the Fireworks layouts are retired (the species overview is
    // Reacfoam) and not shipped, nor the rest of the download folder.
    expect(parts.filter((path) => !/^(diagram|ehld|figures)(\/|$)/.test(path))).toEqual([]);

    for (const target of ['dev', 'production'] as const) {
      const manifest = JSON.parse(
        readFileSync(join(folder, `manifest-${target}.json`), 'utf8')
      ) as {
        imageTag: string;
        commit: string;
        createdBy: string;
        files: { name: string; key: string; bytes: number; sha256: string }[];
      };
      expect(validate(manifest, { release: 99, target, prefix: PREFIX })).toEqual([]);
      expect(manifest.imageTag).toBe(target === 'dev' ? COMMIT : 'Release99');
      expect(manifest.createdBy).toBe('7');
      for (const file of manifest.files) {
        expect(file.key.startsWith(`${PREFIX}/99/website/`), file.key).toBe(true);
        const stored = join(folder, file.key.slice(`${PREFIX}/99/website/`.length));
        expect(file.sha256, file.name).toBe(sha256(stored));
        expect(file.bytes, file.name).toBe(readFileSync(stored).length);
      }
    }
  });

  it('runs node and the AWS CLI only in their images, as the invoking user, cut off from the host', () => {
    const { code, calls } = run(['99', COMMIT, '7']);
    expect(code).toBe(0);
    const lines = calls.trim().split('\n');
    const user = `--user ${process.getuid?.()}:${process.getgid?.()}`;
    // content-node's image at the commit, pulled and inspected, then run by its ID.
    expect(lines).toContain(`docker pull --quiet -- ${REGISTRY}/content-node:${COMMIT}`);
    expect(lines).toContain(`docker pull --quiet -- ${AWS_IMAGE}`);
    const node = lines.filter((line) => line.includes('--entrypoint node'));
    // Written and checked, for each target.
    expect(node).toHaveLength(4);
    for (const line of node) {
      for (const flag of [
        '--network none',
        '--read-only',
        '--cap-drop ALL',
        '--security-opt no-new-privileges',
        '--pull never',
        user,
      ])
        expect(line, flag).toContain(flag);
      expect(line).toContain(`${IMAGE_ID} /release-check/manifest.ts `);
      expect(line).toMatch(/,target=\/release-check,readonly /);
    }
    const aws = lines.filter((line) => line.includes(` ${AWS_IMAGE} `));
    // Four files uploaded and asked for, two manifests uploaded.
    expect(aws).toHaveLength(10);
    for (const line of aws) {
      for (const flag of ['--network host', '--read-only', '--cap-drop ALL', '--pull never', user])
        expect(line, flag).toContain(flag);
      // No credentials: the instance role answers.
      expect(line).not.toMatch(/AWS_(ACCESS_KEY|SECRET|SESSION|PROFILE)|\.aws/);
    }
    // Every docker call is one of those: nothing else runs.
    expect(lines.length).toBe(2 + 1 + node.length + aws.length);
  });

  it("refuses content-node's image unless it was built from the commit, uploading nothing", () => {
    for (const label of ['b'.repeat(40), '']) {
      const { code, err, calls, folder } = run(['99', COMMIT, '7'], { STUB_LABEL: label });
      expect(code, label).toBe(1);
      expect(err).toContain(`content-node's image tagged ${COMMIT} was not built from it`);
      expect(calls).not.toContain(' run ');
      expect(existsSync(folder)).toBe(false);
    }
    const unpulled = run(['99', COMMIT, '7'], {
      STUB_PULL_FAIL: `${REGISTRY}/content-node:${COMMIT}`,
    });
    expect(unpulled.code).toBe(1);
    expect(unpulled.err).toContain("could not pull content-node's image at commit");
    expect(unpulled.calls).not.toContain(' run ');
  });

  it('fails when an upload fails, or S3 keeps another size, writing no manifest', () => {
    const failed = run(['99', COMMIT, '7'], { STUB_FAIL_KEY: 'experiments.bin' });
    expect(failed.code).toBe(1);
    expect(failed.err).toContain('could not upload analysis-experiments');
    expect(existsSync(join(failed.folder, 'manifest-dev.json'))).toBe(false);
    const short = run(['99', COMMIT, '7'], { STUB_SIZE: '1' });
    expect(short.code).toBe(1);
    expect(short.err).toMatch(/solr-index is 1 bytes in S3, not \d+/);
    expect(existsSync(join(short.folder, 'manifest-dev.json'))).toBe(false);
  });

  it('refuses sources that are missing, misnamed, or not what the stack reads, uploading nothing', () => {
    for (const given of [
      SOURCES.replace(/^solr-index=.*$/m, ''),
      `${SOURCES}\nsolr-index=${index}`,
      SOURCES.replace(`solr-index=${index}`, 'solr-index=relative/path'),
      SOURCES.replace(`solr-index=${index}`, `solr-index=${data}`),
      SOURCES.replace(
        `analysis-experiments=${experiments}`,
        `analysis-experiments=${join(sources, 'analysis/none.bin')}`
      ),
      SOURCES.replace(`analysis-experiments=${experiments}`, `analysis-experiments=${data}`),
      SOURCES.replace(`release-files=${files}`, `release-files=${join(files, 'diagram')}`),
    ]) {
      const { code, calls } = run(['99', COMMIT, '7'], { FILE_SOURCES: given });
      expect([1, 2], given).toContain(code);
      expect(calls, given).toBe('');
    }
  });

  it('refuses a part that is a link to a folder, which tar would pack as a link', () => {
    const linked = join(scratch, 'linked');
    mkdirSync(join(linked, 'real/diagram'), { recursive: true });
    for (const part of ['ehld', 'figures']) mkdirSync(join(linked, part));
    symlinkSync(join(linked, 'real/diagram'), join(linked, 'diagram'));
    const { code, err, calls } = run(['99', COMMIT, '7'], {
      FILE_SOURCES: SOURCES.replace(`release-files=${files}`, `release-files=${linked}`),
    });
    expect(code).toBe(1);
    expect(err).toContain('is a link');
    expect(calls).toBe('');
  });

  it('takes the index folder and the files folder through a link, packing what they hold', () => {
    const linkedIndex = join(scratch, 'index-link');
    const linkedFiles = join(scratch, 'files-link');
    symlinkSync(index, linkedIndex);
    symlinkSync(files, linkedFiles);
    const { code, folder } = run(['99', COMMIT, '7'], {
      FILE_SOURCES: SOURCES.replace(`solr-index=${index}`, `solr-index=${linkedIndex}`).replace(
        `release-files=${files}`,
        `release-files=${linkedFiles}`
      ),
    });
    expect(code).toBe(0);
    expect(listed(join(folder, 'solr-index.tar.gz'))).toContain('./data/segment');
    expect(listed(join(folder, 'release-files.tar.gz'))).toContain('diagram/file');
  });

  it("leaves nothing of an earlier run's in its folder for the job to keep", () => {
    const work = join(scratch, 'reused-work');
    mkdirSync(work);
    for (const name of ['manifest-dev.json', 'manifest-production.json', 'listing.json']) {
      writeFileSync(join(work, name), 'an earlier run\n');
    }
    const failed = run(['99', COMMIT, '7'], { WORK: work, STUB_FAIL_KEY: 'experiments.bin' });
    expect(failed.code).toBe(1);
    // Also when it stops before uploading anything.
    writeFileSync(join(work, 'manifest-dev.json'), 'an earlier run\n');
    const refused = run(['99', COMMIT, '7'], {
      WORK: work,
      FILE_SOURCES: SOURCES.replace(
        `release-files=${files}`,
        `release-files=${join(files, 'diagram')}`
      ),
    });
    expect(refused.code).toBe(1);
    expect(existsSync(join(work, 'manifest-dev.json'))).toBe(false);
    expect(existsSync(join(work, 'manifest-production.json'))).toBe(false);
  });

  it('refuses bad arguments and settings, uploading nothing', () => {
    for (const [args, env] of [
      [['099', COMMIT, '7'], {}],
      [['99', 'main', '7'], {}],
      [['99', COMMIT, 'x'], {}],
      [['99', COMMIT], {}],
      [['99', COMMIT, '7'], { S3_PREFIX: 'bucket/releases' }],
      [['99', COMMIT, '7'], { FILE_SOURCES: '' }],
      [['99', COMMIT, '7'], { REGISTRY: '' }],
      [['99', COMMIT, '7'], { REGISTRY: 'reactome' }],
    ] as [string[], Record<string, string>][]) {
      const { code, calls } = run(args, env);
      expect(code, `${args.join(' ')} ${JSON.stringify(env)}`).toBe(2);
      expect(calls).toBe('');
    }
  });
});
