/**
 * The claim log's writer (spec 031 T017, FR-023): its lines, appended in
 * order, and a failure that is logged by its code and never thrown. The
 * claim that writes it is in orcid-claim.spec.ts (C19, C34).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { recordClaimed } from './orcid-claim-log.ts';
import { toWork } from './orcid-works.ts';
import { PLACEHOLDER_RESEARCHER } from '../orcid-stub/placeholders.ts';

const folder = mkdtempSync(join(tmpdir(), 'orcid-claim-log-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
afterEach(() => {
  vi.restoreAllMocks();
});

const ID = PLACEHOLDER_RESEARCHER.orcid;
const AT = new Date('2026-12-04T09:30:00.000Z');
const work = (stId: string) =>
  toWork(
    {
      event: {
        dbId: 1,
        stId,
        displayName: `Placeholder ${stId}`,
        schemaClass: 'Pathway',
        dateTime: '2019-06-06 10:20:30',
        authorDbId: 1,
        labels: ['Pathway', 'Event', 'DatabaseObject'],
      },
      author: true,
      reviewer: false,
    },
    'https://site.example'
  );
const added = (stId: string, putCode: number) => ({
  work: work(stId),
  putCode,
  createdDate: '2026-12-04T09:29:59.000Z',
  lastModifiedDate: '',
});
const lines = (path: string) =>
  readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);

describe('recordClaimed', () => {
  it("appends a batch's lines, then the next's after them, the file kept private", async () => {
    const path = join(folder, 'two-batches.jsonl');
    await recordClaimed(path, ID, [added('R-HSA-1', 11), added('R-HSA-2', 12)], () => AT);
    await recordClaimed(path, ID, [added('R-HSA-3', 13)], () => AT);
    expect(lines(path)).toEqual([
      {
        stId: 'R-HSA-1',
        orcid: ID,
        putCode: 11,
        created: '2026-12-04T09:29:59.000Z',
        lastModified: '',
        action: 'claimed',
        at: '2026-12-04T09:30:00.000Z',
      },
      expect.objectContaining({ stId: 'R-HSA-2', putCode: 12 }),
      expect.objectContaining({ stId: 'R-HSA-3', putCode: 13 }),
    ]);
    // Read and written by its owner, read by the group, nothing for others.
    expect(statSync(path).mode & 0o137).toBe(0);
  });

  it('writes nothing, not even the file, for a batch that added nothing', async () => {
    const path = join(folder, 'nothing.jsonl');
    await recordClaimed(path, ID, []);
    expect(existsSync(path)).toBe(false);
  });

  it('logs a failure by its code alone, never the iD, and resolves', async () => {
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });
    await expect(
      recordClaimed(join(folder, 'missing', 'claims.jsonl'), ID, [added('R-HSA-1', 1)])
    ).resolves.toBeUndefined();
    // A folder where the file should be: another code.
    await expect(recordClaimed(folder, ID, [added('R-HSA-1', 1)])).resolves.toBeUndefined();
    expect(errors).toEqual([
      '[ORCID] claim log not written: ENOENT',
      '[ORCID] claim log not written: EISDIR',
    ]);
  });
});
