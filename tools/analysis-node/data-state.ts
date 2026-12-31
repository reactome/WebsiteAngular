/**
 * Whether the service holds its data (spec 040 T029, FR-028): loading, ready
 * with the data file the core accepted, or not ready and why. Until it is
 * ready, `/health` says so and every operation answers 503 (server.ts). A
 * refused file (a DataFileError: its version, release, checksum or layout,
 * contracts/data-file.md) is never ready; nor is a file that cannot be read,
 * or a service with no file or release configured. The process stays up and
 * says why, rather than restarting into the same refusal.
 *
 * Asked for its analyses too (T033b), it is ready only once the results
 * folder is open (results.ts: `results` when it cannot be opened, `settings`
 * when ANALYSIS_RESULTS_FOLDER is not set) and every worker of the pool holds
 * the file (pool.ts: `pool` when one refuses it).
 */
import { DataFileError, readData } from './core/data.ts';
import type { AnalysisData, Refusal } from './core/data.ts';
import type { DataSource } from './core/source.ts';
import { readDataFile } from './data-file.ts';
import type { Analyses } from './endpoint.ts';
import { AnalysisPool, type PoolOptions } from './pool.ts';
import { ResultStore } from './results.ts';

/** Why the service is not ready: the core's refusal, or what came before it. */
type Problem = Refusal | 'settings' | 'unreadable' | 'results' | 'pool';

/** What the analyses are started with: the results folder, its bound in bytes, and the pool's options. */
export interface AnalysesSetup {
  readonly folder: string | undefined;
  readonly bound: number;
  readonly pool?: PoolOptions;
}

export type DataState =
  | { readonly kind: 'loading'; readonly release: number | undefined }
  | { readonly kind: 'ready'; readonly data: AnalysisData; readonly analyses?: Analyses }
  | {
      readonly kind: 'not-ready';
      readonly release: number | undefined;
      readonly problem: Problem;
      readonly message: string;
    };

/** Node's code for a failure (ENOENT, EACCES), never its message, which names the path. */
const codeOf = (failure: unknown) =>
  failure instanceof Error && 'code' in failure && typeof failure.code === 'string'
    ? ` (${failure.code})`
    : '';

/**
 * The data file at `file`, read and checked for `release`: ready, or why not.
 * A setting given a value it cannot take (`settingsProblem`, settings.ts) is
 * not ready before any file is read. With `analyses`, the results folder is
 * opened and the pool started on the file, and either failing is not ready.
 */
export async function loadData(
  file: string | undefined,
  release: number | undefined,
  settingsProblem?: string,
  analyses?: AnalysesSetup
): Promise<DataState> {
  const notReady = (problem: Problem, message: string): DataState => ({
    kind: 'not-ready',
    release,
    problem,
    message,
  });
  if (settingsProblem !== undefined) return notReady('settings', settingsProblem);
  if (file === undefined) return notReady('settings', 'ANALYSIS_DATA_FILE is not set');
  if (release === undefined)
    return notReady('settings', 'ANALYSIS_RELEASE is not set to a release number');
  if (analyses && analyses.folder === undefined)
    return notReady('settings', 'ANALYSIS_RESULTS_FOLDER is not set');
  let source: DataSource;
  let data: AnalysisData;
  try {
    source = await readDataFile(file);
    data = readData(source, release);
  } catch (failure) {
    if (failure instanceof DataFileError) return notReady(failure.refusal, failure.message);
    // The whole message to the log; to /health, Node's code alone.
    console.error(`the analysis data file: ${String(failure)}`);
    return notReady('unreadable', `the analysis data file could not be read${codeOf(failure)}`);
  }
  if (!analyses?.folder) return { kind: 'ready', data };
  let results: ResultStore;
  try {
    results = await ResultStore.open(analyses.folder, analyses.bound);
  } catch (failure) {
    console.error(`the results folder: ${String(failure)}`);
    return notReady('results', `the results folder could not be opened${codeOf(failure)}`);
  }
  const pool = new AnalysisPool(source, release, analyses.pool);
  try {
    await pool.ready;
  } catch (failure) {
    await pool.close();
    return notReady('pool', `the analysis workers could not start: ${String(failure)}`);
  }
  return { kind: 'ready', data, analyses: { pool, results } };
}
