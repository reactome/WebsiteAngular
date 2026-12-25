// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * deploy/analysis/check.sh, against a stand-in docker that answers for one
 * image: its labels (`docker image inspect`) and its COMMITS file (`docker run
 * … cat <file>`, any other file not found). Both analysis images are checked
 * by it: today's Java AnalysisService (five repositories, COMMITS in Tomcat's
 * folder) and the analysis exporter (three, COMMITS in /export).
 *
 * Seen failing (the periodic review of 25 Dec 2026): the exporter's image, its
 * COMMITS file named, refused by the script as it was (five repositories,
 * Tomcat's file alone), so the exporter's labels were never checked.
 */
const SCRIPT = join(__dirname, 'check.sh');
const scratch = mkdtempSync(join(tmpdir(), 'analysis-check-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const docker = join(scratch, 'docker');
writeFileSync(
  docker,
  `#!/bin/bash
# docker run --rm --network none --entrypoint cat IMAGE FILE
if [ "$1" = run ]; then
  [ "\${@: -1}" = "$STUB_FILE" ] || { echo "cat: \${@: -1}: No such file" >&2; exit 1; }
  printf '%s' "$STUB_COMMITS"
  exit 0
fi
# docker image inspect --format FORMAT IMAGE
if [ "$1 $2" = "image inspect" ]; then
  if [[ "$4" == *range* ]]; then
    printf '%s\\n' "$STUB_LABELS" | sed -n 's/=.*//p'
    echo
  else
    name=$(sed -n 's/.*index .Config.Labels "\\([^"]*\\)".*/\\1/p' <<<"$4")
    printf '%s\\n' "$STUB_LABELS" | sed -n "s/^$name=//p"
  fi
  exit 0
fi
exit 2
`
);
chmodSync(docker, 0o755);

const c = (digit: string) => digit.repeat(40);
const SERVICE = {
  'reactome-parent': c('1'),
  'graph-core': c('2'),
  'analysis-core': c('3'),
  'analysis-report': c('4'),
  'analysis-service': c('5'),
};
const EXPORTER = { 'reactome-parent': c('1'), 'graph-core': c('2'), 'analysis-core': c('3') };
const TOMCAT = '/usr/local/tomcat/COMMITS';

function check(
  labels: Record<string, string>,
  commits: Record<string, string>,
  file: string,
  args: string[] = [],
  env: Record<string, string> = {}
) {
  const run = spawnSync('bash', [SCRIPT, 'image', ...args], {
    encoding: 'utf8',
    env: {
      PATH: `${scratch}:/usr/bin:/bin`,
      STUB_FILE: file,
      // A base image's own label, which is no repository.
      STUB_LABELS: [
        'org.opencontainers.image.version=24.04',
        ...Object.entries(labels).map(([r, v]) => `org.reactome.analysis.${r}=${v}`),
      ].join('\n'),
      STUB_COMMITS: Object.entries(commits)
        .map(([r, v]) => `${r}=${v}\n`)
        .join(''),
      ...env,
    },
  });
  return { code: run.status, out: run.stdout, err: run.stderr };
}

describe('deploy/analysis/check.sh', () => {
  it('passes the service image whose labels are what it fetched', () => {
    const { code, out } = check(SERVICE, SERVICE, TOMCAT);
    expect(code).toBe(0);
    expect(out.trim().split('\n')).toHaveLength(5);
  });

  it('passes the exporter image, its COMMITS file named', () => {
    const { code, out, err } = check(EXPORTER, EXPORTER, '/export/COMMITS', ['/export/COMMITS']);
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(out).toContain(`analysis-core: ${c('3')}`);
  });

  it('refuses a label that is not what was fetched, or not a full commit', () => {
    const wrong = check({ ...EXPORTER, 'graph-core': c('9') }, EXPORTER, '/export/COMMITS', [
      '/export/COMMITS',
    ]);
    expect(wrong.code).toBe(1);
    expect(wrong.err).toContain(`graph-core: labelled ${c('9')}, built from '${c('2')}'`);
    const short = check({ ...SERVICE, 'analysis-core': 'main' }, SERVICE, TOMCAT);
    expect(short.code).toBe(1);
    expect(short.err).toContain("analysis-core: the label is 'main', not a full commit");
  });

  it('refuses a repository fetched that no label names, and an image with no such label', () => {
    const { 'analysis-report': _report, ...fewer } = SERVICE;
    const extra = check(fewer, SERVICE, TOMCAT);
    expect(extra.code).toBe(1);
    expect(extra.err).toContain('COMMITS names other repositories');
    expect(check({}, {}, TOMCAT).code).toBe(1);
  });

  it('holds each commit to EXPECT_<ARGUMENT>, the argument named from the repository', () => {
    const given = (commit: string) =>
      check(EXPORTER, EXPORTER, '/export/COMMITS', ['/export/COMMITS'], {
        EXPECT_REACTOME_PARENT_COMMIT: commit,
      });
    expect(given(c('1').slice(0, 7)).code).toBe(0);
    const other = given(c('8'));
    expect(other.code).toBe(1);
    expect(other.err).toContain(`given ${c('8')} (REACTOME_PARENT_COMMIT)`);
  });
});
