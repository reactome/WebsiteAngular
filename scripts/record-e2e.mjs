/**
 * Record the e2e backend fixtures, then drop what nothing references and put
 * placeholder people in place of real ones (tools/har-check/people.ts).
 *
 * Playwright writes each response body beside the HAR as a content-addressed
 * file, and writes the HAR index when the browser context closes. A test that
 * fails partway leaves its bodies on disk with no index entry pointing at them --
 * 78 files and 6.2 MB of them after one full run, roughly half the total, all of
 * it destined for a public repository for no reason.
 *
 * Exits with the *recording's* status first, then the scrub's, the prune's and
 * the check's. Chaining these with `;`
 * in an npm script would report success whenever the prune succeeded, which is
 * the silent-failure shape this repository keeps being bitten by.
 */
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';

const recording = spawn('npx', ['playwright', 'test', '--project=code', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, E2E_RECORD: '1' },
});
// Stopped -- Ctrl-C, or a kill -- the recording stops, and what it has written
// is still trimmed and scrubbed below: a stopped recording used to leave real
// names on disk. The steps after it run in a process group of their own, so a
// second Ctrl-C at the terminal does not stop them half done.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (recording.exitCode === null && recording.signalCode === null) recording.kill(signal);
  });
}
const recorded = await new Promise((resolve) => {
  recording.on('close', (status) => resolve(status));
  recording.on('error', () => resolve(null));
});

const step = (script) =>
  spawnSync('node', [script], { stdio: 'inherit', detached: true }).status ?? 1;
const trimmed = step(path.join(import.meta.dirname, 'trim-har.mjs'));
// Placeholder people for real ones, before anything is committed: the
// recordings are real answers, and this repository is public. A failure here
// fails the recording, and tools/har-check/people.spec.ts refuses one anyway,
// as does the pre-commit check of staged recordings (check-people.ts).
const people = step(path.join(import.meta.dirname, '..', 'tools', 'har-check', 'scrub-people.ts'));
// Says at once if this recording caught an answer cut off mid-response, rather
// than leaving it for CI.
const check = step(path.join(import.meta.dirname, 'check-har.mjs'));

// The recording's failure first; a stopped recording (no status) is a failure too.
process.exit((recorded ?? 1) || people || trimmed || check);
