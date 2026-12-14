// @vitest-environment node
//
// deploy/release/finish.sh (spec 035 T042): the Finish stage prints what is left for a
// person, and does none of it.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, 'finish.sh');
const run = (args: string[], env: Record<string, string> = {}) => {
  const result = spawnSync('/bin/bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    // No PATH of tools: printing needs none, and nothing else may run.
    env: { PATH: '/nonexistent', ...env },
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
};

describe('finish.sh', () => {
  it('prints the purge, the warming at the release and the cleanups, naming the site alone', () => {
    const { code, out, err } = run(['99'], { SITE: 'site.example 203.0.113.7' });
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(out).toContain('purge the edge cache for site.example');
    // In the content-node image at the release tag: the release server has no node.
    expect(out).toContain(
      '<registry>/content-node:Release99 node tools/content-node/warm.ts https://site.example 99'
    );
    expect(out).toContain('docker run --rm --read-only --cap-drop ALL');
    expect(out).toContain('ACTION=cleanup-production');
    expect(out).not.toContain('203.0.113.7');
  });

  it('refuses bad arguments and settings', () => {
    for (const [args, env] of [
      [['099'], { SITE: 'site.example 203.0.113.7' }],
      [['99', '98'], { SITE: 'site.example 203.0.113.7' }],
      [['99'], {}],
      [['99'], { SITE: '; id' }],
    ] as [string[], Record<string, string>][]) {
      expect(run(args, env).code, `${args.join(' ')} ${JSON.stringify(env)}`).toBe(2);
    }
  });
});
