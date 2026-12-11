// @vitest-environment node
//
// deploy/release/remote-step.sh (spec 035 T023): one deploy step sent to a server,
// a long one polled through `status` until the server records it done or failed.
// ssh is a stand-in on PATH that logs its arguments and answers as a server's
// forced command would (contracts/deploy-command.md).
import { spawnSync } from 'node:child_process';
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

const SCRIPT = join(import.meta.dirname, 'remote-step.sh');
const scratch = mkdtempSync(join(tmpdir(), 'remote-step-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const bin = join(scratch, 'bin');
mkdirSync(bin);
const key = join(scratch, 'key');
const knownHosts = join(scratch, 'known_hosts');
writeFileSync(key, 'not a key\n');
writeFileSync(knownHosts, 'not a host key\n');

// The server: `<release> <step>` as its last argument. A long step answers
// `started`; `status` answers the next of STUB_STATUS's comma-separated states for
// the step last started, as deploy-release.sh's status writes it (`done` is
// `done (exit 0)`; one starting `=` is the whole `last:` line's tail).
// STUB_STATUS_CODE makes every status request exit with that code.
// STUB_CODE makes the first request exit with that code, saying so.
writeFileSync(
  join(bin, 'ssh'),
  `#!/bin/bash
printf '%s\\n' "$*" >>"$STUB_CALLS"
request="\${@: -1}"
release="\${request%% *}"
step="\${request#* }"
if [ -n "\${STUB_CODE:-}" ] && [ ! -e "$STUB_DIR/coded" ]; then
  touch "$STUB_DIR/coded"
  echo "$step $release: refused: as asked"
  exit "$STUB_CODE"
fi
case "$step" in
  check) echo "check $release: ok" ;;
  status)
    [ -z "\${STUB_STATUS_CODE:-}" ] || exit "$STUB_STATUS_CODE"
    n=$(cat "$STUB_DIR/n" 2>/dev/null || echo 0)
    echo $((n + 1)) >"$STUB_DIR/n"
    IFS=, read -ra states <<<"$STUB_STATUS"
    state="\${states[$n]:-\${states[-1]}}"
    case "$state" in
      =*) echo "status $release: last: \${state#=}" ;;
      done) echo "status $release: last: $(cat "$STUB_DIR/started") done (exit 0)" ;;
      *) echo "status $release: last: $(cat "$STUB_DIR/started") $state" ;;
    esac
    echo "status $release: ok"
    ;;
  *)
    echo "$step $release" >"$STUB_DIR/started"
    echo "\${STUB_STARTED:-started $step $release}"
    ;;
esac
`
);
chmodSync(join(bin, 'ssh'), 0o755);

let runs = 0;
function run(args: string[], env: Record<string, string> = {}) {
  const dir = join(scratch, `run-${++runs}`);
  mkdirSync(dir);
  const calls = join(dir, 'calls.log');
  const result = spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    timeout: 20_000,
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      DEPLOY_KEY: key,
      KNOWN_HOSTS: knownHosts,
      SSH_TARGET: 'deploy@203.0.113.7',
      POLL_SECONDS: '1',
      STUB_CALLS: calls,
      STUB_DIR: dir,
      STUB_STATUS: 'done',
      ...env,
    },
  });
  const sent = existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [];
  return { code: result.status, out: result.stdout, err: result.stderr, sent };
}
const requests = (sent: string[]) => sent.map((line) => line.split(' -- deploy@203.0.113.7 ')[1]);

describe('remote-step.sh', () => {
  it('sends a short step once and exits with its code', () => {
    const { code, out, sent } = run(['99', 'check']);
    expect(code).toBe(0);
    expect(out).toBe('check 99: ok\n');
    expect(requests(sent)).toEqual(['99 check']);
  });

  it('checks the host key against the job file alone, with the key alone, asking nothing', () => {
    const { sent } = run(['99', 'status']);
    const line = sent[0] ?? '';
    for (const option of [
      `-i ${key}`,
      '-o IdentitiesOnly=yes',
      '-o IdentityAgent=none',
      '-o BatchMode=yes',
      '-o StrictHostKeyChecking=yes',
      `-o UserKnownHostsFile=${knownHosts}`,
    ]) {
      expect(line).toContain(option);
    }
  });

  it('polls a long step until the server records it done', () => {
    const { code, out, sent } = run(['99', 'stage'], { STUB_STATUS: 'running,running,done' });
    expect(code).toBe(0);
    expect(requests(sent)).toEqual(['99 stage', '99 status', '99 status', '99 status']);
    expect(out).toContain('started stage 99');
    expect(out).toContain('status 99: last: stage 99 done (exit 0)');
  });

  it("reads deploy-release.sh's own status lines", () => {
    // Verbatim, as deploy-release.spec.ts holds the script to print them.
    const done = run(['99', 'switch'], { STUB_STATUS: '=switch 99 done (exit 0)' });
    expect(done.code).toBe(0);
    const bare = run(['99', 'switch'], { STUB_STATUS: '=switch 99 done' });
    expect(bare.code).toBe(1);
  });

  it('asks again only while ssh cannot reach the server; any other failure of status ends it', () => {
    const refused = run(['99', 'stage'], { STUB_STATUS_CODE: '1' });
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('status failed (exit 1)');
    const unreachable = run(['99', 'stage'], { STUB_STATUS_CODE: '255', STEP_DEADLINE: '2' });
    expect(unreachable.code).toBe(1);
    expect(unreachable.err).toContain('status not answered (ssh exit 255)');
    expect(unreachable.err).toContain('still running after 2 s');
  });

  it('fails when the step is recorded failed or interrupted', () => {
    for (const state of ['failed (exit 66)', 'interrupted']) {
      const { code, out } = run(['99', 'switch'], { STUB_STATUS: `running,${state}` });
      expect(code, state).toBe(1);
      expect(out).toContain(`last: switch 99 ${state}`);
    }
  });

  it("fails when the server's last step is another than the one started", () => {
    const { code, err } = run(['99', 'switch'], { STUB_STATUS: '=stage 99 done' });
    expect(code).toBe(1);
    expect(err).toContain("the server's last step is not switch 99");
  });

  it('passes a refusal on with its code, sending nothing more', () => {
    for (const refusal of ['64', '66', '68', '75']) {
      const { code, sent } = run(['99', 'stage'], { STUB_CODE: refusal });
      expect(code, refusal).toBe(Number(refusal));
      expect(requests(sent)).toEqual(['99 stage']);
    }
  });

  it('fails when a long step is not started as asked', () => {
    const { code, err, sent } = run(['99', 'switch'], { STUB_STARTED: 'started switch 98' });
    expect(code).toBe(1);
    expect(err).toContain('did not start switch 99');
    expect(requests(sent)).toEqual(['99 switch']);
  });

  it('gives up at the deadline, saying the step runs on', () => {
    const { code, err } = run(['99', 'stage'], { STUB_STATUS: 'running', STEP_DEADLINE: '2' });
    expect(code).toBe(1);
    expect(err).toContain('still running after 2 s');
  });

  it('refuses a request outside the grammar, and missing settings, sending nothing', () => {
    for (const args of [['099', 'check'], ['99', 'reboot'], ['99'], ['99 check', 'status']]) {
      const { code, sent } = run(args);
      expect(code, args.join(' ')).toBe(2);
      expect(sent).toEqual([]);
    }
    for (const unset of ['DEPLOY_KEY', 'KNOWN_HOSTS', 'SSH_TARGET']) {
      const { code, sent } = run(['99', 'check'], { [unset]: '' });
      expect(code, unset).toBe(2);
      expect(sent).toEqual([]);
    }
    const { code } = run(['99', 'check'], { SSH_TARGET: 'deploy@host;id' });
    expect(code).toBe(2);
  });
});
