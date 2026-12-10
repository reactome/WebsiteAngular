/**
 * The claim log (spec 031 FR-023, data-model "Claim record"): a JSON-lines
 * file on the server, at the path `ORCID_CLAIM_LOG` names, one line per work
 * ORCID added. Outreach reads it when it wants a report; nothing is sent
 * anywhere. The old module recorded nothing when a claim stopped part-way
 * (FR-036): the lines here are written as each batch is answered, so a
 * stopped claim's earlier batches are recorded as a finished one's are.
 *
 * The line holds the iD with each work and nothing else of the session: no
 * token, no name, no session id (FR-024). A write that fails is logged by
 * its error code alone, and never reaches the researcher's answer.
 */
import { appendFile } from 'node:fs/promises';
import type { Work } from './orcid-client.ts';
import type { OrcidWork } from '../../projects/contract/orcid.ts';

/** One line of the claim log. The first five fields are the old `OrcidClaimRecord`'s. */
interface ClaimRecord {
  stId: string;
  orcid: string;
  putCode: number;
  /** ORCID's `created-date`, ISO 8601, or empty. */
  created: string;
  /** ORCID's `last-modified-date`, ISO 8601, or empty. */
  lastModified: string;
  action: 'claimed' | 'removed';
  /** When the line was written, ISO 8601, UTC. */
  at: string;
}

/** A work ORCID added, as the job reports it after a batch. */
export interface AddedWork {
  work: Work;
  putCode: number;
  createdDate: string;
  lastModifiedDate: string;
}

/** The work's stable id: the `other-id` it carries (orcid-works' toWork). */
function stIdOf(work: Work): string {
  return (
    work['external-ids']['external-id'].find((id) => id['external-id-type'] === 'other-id')?.[
      'external-id-value'
    ] ?? ''
  );
}

/** A failure's code, when it is a system error's (`EACCES`, `ENOENT`), else `unknown`. */
function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^E[A-Z]+$/.test(code) ? code : 'unknown';
}

/**
 * Appends a line per work a batch added, in one write so a batch's lines
 * stay together and in order. Never rejects: a failure is logged by code.
 */
export async function recordClaimed(
  path: string,
  orcid: string,
  added: readonly AddedWork[],
  now: () => Date = () => new Date()
): Promise<void> {
  if (added.length === 0) return;
  const at = now().toISOString();
  const lines = added.map((one) =>
    JSON.stringify({
      stId: stIdOf(one.work),
      orcid,
      putCode: one.putCode,
      created: one.createdDate,
      lastModified: one.lastModifiedDate,
      action: 'claimed',
      at,
    } satisfies ClaimRecord)
  );
  await append(path, lines);
}

/**
 * Appends a line per work a removal deleted (FR-042, C42), written as each
 * few are removed, as a claim's are. Never rejects.
 */
export async function recordRemoved(
  path: string,
  orcid: string,
  removed: readonly OrcidWork[],
  now: () => Date = () => new Date()
): Promise<void> {
  if (removed.length === 0) return;
  const at = now().toISOString();
  const lines = removed.map((work) =>
    JSON.stringify({
      stId: work.stId,
      orcid,
      putCode: work.putCode,
      created: work.createdDate,
      lastModified: work.lastModifiedDate,
      action: 'removed',
      at,
    } satisfies ClaimRecord)
  );
  await append(path, lines);
}

/** The lines in one write, so they stay together and in order. A failure is logged by code. */
async function append(path: string, lines: readonly string[]): Promise<void> {
  try {
    await appendFile(path, `${lines.join('\n')}\n`, { encoding: 'utf8', mode: 0o640 });
  } catch (error) {
    console.error(`[ORCID] claim log not written: ${codeOf(error)}`);
  }
}
