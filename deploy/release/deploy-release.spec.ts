import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * The deploy key's forced command (deploy/release/deploy-release.sh, spec 035 T008,
 * contracts/deploy-command.md). The script's paths are fixed, never taken from the
 * environment, so it is run here as a copy whose three fixed lines name stand-ins:
 * its installed path (the copy itself), its PATH (stand-ins first) and root's uid (the
 * test's own). Every command it could reach logs its arguments; a refusal must leave
 * nothing in that log but the syslog line saying so.
 */
const SCRIPT = join(__dirname, 'deploy-release.sh');
const source = readFileSync(SCRIPT, 'utf8');
const scratch = mkdtempSync(join(tmpdir(), 'deploy-release-'));
const bin = join(scratch, 'bin');
mkdirSync(bin);
const calls = join(scratch, 'calls.log');
const uid = process.getuid?.() ?? 1000;

/** The script with its fixed lines replaced, each of which must be there exactly once. */
function build(name: string, rootUid: number): string {
  const path = join(scratch, name);
  const fixed: [RegExp, string][] = [
    [/^readonly INSTALLED=.*$/m, `readonly INSTALLED=${path}`],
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

// sudo runs what it is given, as root would (the copy takes this uid for root's).
// The others are what a request smuggled past the grammar would run.
const stubs: Record<string, string> = {
  sudo: '[ "$1" = -n ] && [ "$2" = -- ] && shift 2 && exec "$@"; exit 1',
  logger: 'true',
  id: 'true',
  sh: 'true',
  reboot: 'true',
};
for (const [name, body] of Object.entries(stubs))
  writeFileSync(
    join(bin, name),
    `#!/bin/bash\nprintf '%s\\n' "${name} $*" >> "${calls}"\n${body}\n`,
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
