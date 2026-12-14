import { spawnSync } from 'node:child_process';
import path from 'node:path';
import type { FullConfig } from '@playwright/test';

/**
 * After a recording run, placeholder people for real ones
 * (tools/har-check/people.ts) -- however it was started. scripts/record-e2e.mjs
 * runs the same again after trimming; a run started by hand
 * (`E2E_RECORD=1 npx playwright test`) has only this. Playwright has written
 * every HAR by now: each is written as its test's context closes.
 *
 * Run as its own process, as the recorder runs it: Node runs the tools'
 * TypeScript as it is, and Playwright's loader need not.
 */
export default function placeholderPeople(config: FullConfig): void {
  const testDir = config.projects.find((project) => project.name === 'code')?.testDir;
  if (!testDir) throw new Error('no code project to find the recordings by');
  const script = path.join(testDir, '..', 'tools', 'har-check', 'scrub-people.ts');
  const run = spawnSync('node', [script, path.join(testDir, 'har')], { stdio: 'inherit' });
  if (run.status !== 0) throw new Error('placing people in the recordings failed: see above');
}
