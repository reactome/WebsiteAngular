// @vitest-environment node
//
// deploy/release/production-checks.sh (spec 035 T042): what production's checks do
// when one fails. It runs here as a copy beside stand-ins for its two neighbours,
// release-checks.sh and remote-step.sh, which log how they were run and answer as
// each case says.
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const scratch = mkdtempSync(join(tmpdir(), 'production-checks-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const here = join(scratch, 'deploy-release');
mkdirSync(here);
const SCRIPT = join(here, 'production-checks.sh');
copyFileSync(join(import.meta.dirname, 'production-checks.sh'), SCRIPT);
chmodSync(SCRIPT, 0o755);
const calls = join(scratch, 'calls.log');
const stub = (name: string, body: string) => {
  writeFileSync(
    join(here, name),
    `#!/bin/bash\nprintf '%s\\n' "${name} $*" >>'${calls}'\n${body}\n`
  );
  chmodSync(join(here, name), 0o755);
};
// Which server the smoke tests are run as, beside how they were asked.
stub(
  'release-checks.sh',
  `printf 'TARGET=%s\\n' "\${TARGET:-}" >>'${calls}'\n[ -z "\${STUB_SMOKE_FAILS:-}" ]`
);
stub('remote-step.sh', '[ -z "${STUB_ROLLBACK_FAILS:-}" ]');

const COMMIT = 'c'.repeat(40);
function run(args: string[], env: Record<string, string> = {}) {
  writeFileSync(calls, '');
  const result = spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { PATH: '/usr/bin:/bin', ...env },
  });
  return {
    code: result.status,
    out: result.stdout + result.stderr,
    calls: readFileSync(calls, 'utf8').split('\n').filter(Boolean),
  };
}

describe('production-checks.sh smoke', () => {
  it('passes, rolling nothing back, when the smoke tests pass', () => {
    const { code, calls } = run(['smoke', '99', COMMIT]);
    expect(code).toBe(0);
    expect(calls).toEqual([`release-checks.sh smoke 99 ${COMMIT}`, 'TARGET=production']);
  });

  it('rolls production back at once when they fail, asking no one, and fails', () => {
    const { code, out, calls } = run(['smoke', '99', COMMIT], { STUB_SMOKE_FAILS: '1' });
    expect(code).toBe(1);
    expect(calls).toEqual([
      `release-checks.sh smoke 99 ${COMMIT}`,
      'TARGET=production',
      'remote-step.sh 99 rollback',
    ]);
    expect(out).toContain('rolled back: release 99 does not serve (its smoke tests failed)');
  });

  it('says production needs a person when that rollback fails too', () => {
    const { code, out } = run(['smoke', '99', COMMIT], {
      STUB_SMOKE_FAILS: '1',
      STUB_ROLLBACK_FAILS: '1',
    });
    expect(code).toBe(1);
    expect(out).toContain('the rollback did not finish: production needs a person now');
  });
});

describe('production-checks.sh decide', () => {
  it('keeps the release serving when the person says keep, sending nothing', () => {
    const { code, out, calls } = run(['decide', '99', COMMIT], { DECISION: 'keep' });
    expect(code).toBe(0);
    expect(calls).toEqual([]);
    expect(out).toContain('kept: release 99 serves');
  });

  it('rolls back when the person says so, and fails the run', () => {
    const { code, calls } = run(['decide', '99', COMMIT], { DECISION: 'roll back' });
    expect(code).toBe(1);
    expect(calls).toEqual(['remote-step.sh 99 rollback']);
  });

  it('refuses any other answer, or none, changing nothing', () => {
    for (const decision of [undefined, '', 'Keep', 'roll back; id', 'rollback']) {
      const { code, calls } = run(
        ['decide', '99', COMMIT],
        decision === undefined ? {} : { DECISION: decision }
      );
      expect(code, String(decision)).toBe(2);
      expect(calls).toEqual([]);
    }
  });
});

describe('production-checks.sh itself', () => {
  it('refuses bad arguments, running nothing', () => {
    for (const args of [
      ['suite', '99', COMMIT],
      ['smoke', '099', COMMIT],
      ['smoke', '99', COMMIT.slice(1)],
      ['smoke', '99'],
    ]) {
      const { code, calls } = run(args, { DECISION: 'roll back' });
      expect(code, args.join(' ')).toBe(2);
      expect(calls).toEqual([]);
    }
  });
});
