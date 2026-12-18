// @vitest-environment node
/**
 * `npm run e2e:record` (scripts/record-e2e.mjs) stopped part way -- Ctrl-C, a
 * kill -- still trims and scrubs what the recording wrote: stopped, it used to
 * leave real names on disk. Run on a copy of the script beside stand-ins for
 * its steps, and a stand-in recording that waits to be stopped.
 */
import { spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = path.join(import.meta.dirname, '..', '..', 'scripts', 'record-e2e.mjs');

let root = '';
const log = () => path.join(root, 'log');
const said = () => (existsSync(log()) ? readFileSync(log(), 'utf8').trim().split('\n') : []);

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'record-e2e-'));
  for (const dir of ['bin', 'scripts', 'tools/har-check'])
    mkdirSync(path.join(root, dir), { recursive: true });
  copyFileSync(SCRIPT, path.join(root, 'scripts', 'record-e2e.mjs'));
  const marks = (what: string) =>
    `import { appendFileSync } from 'node:fs';\nappendFileSync(process.env.STUB_LOG, '${what}\\n');\n`;
  writeFileSync(path.join(root, 'scripts', 'trim-har.mjs'), marks('trimmed'));
  writeFileSync(path.join(root, 'scripts', 'check-har.mjs'), marks('checked'));
  writeFileSync(path.join(root, 'tools', 'har-check', 'scrub-people.ts'), marks('scrubbed'));
  // The recording: started, then waiting until it is stopped (at most 10 s).
  writeFileSync(
    path.join(root, 'bin', 'npx'),
    '#!/usr/bin/env bash\n' +
      'trap \'echo "stopped by $1"; exit 130\' TERM INT\n' +
      'echo recording >> "$STUB_LOG"\n' +
      'for _ in $(seq 100); do sleep 0.1; done\n',
    { mode: 0o755 }
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('a recording stopped part way', () => {
  it.each(['SIGINT', 'SIGTERM'] as const)(
    'by %s, is still trimmed, scrubbed and checked, and fails',
    async (signal) => {
      const run = spawn(process.execPath, [path.join(root, 'scripts', 'record-e2e.mjs')], {
        env: { PATH: `${path.join(root, 'bin')}:${process.env['PATH'] ?? ''}`, STUB_LOG: log() },
        stdio: 'ignore',
      });
      const status = new Promise<number | null>((resolve) =>
        run.on('close', (code) => resolve(code))
      );
      const started = Date.now();
      while (!said().includes('recording') && Date.now() - started < 10_000)
        await new Promise((resolve) => setTimeout(resolve, 50));
      run.kill(signal);
      expect(await status).not.toBe(0);
      expect(said()).toEqual(['recording', 'trimmed', 'scrubbed', 'checked']);
    }
  );
});
