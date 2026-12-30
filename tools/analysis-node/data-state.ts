/**
 * Whether the service holds its data (spec 040 T029, FR-028): loading, ready
 * with the data file the core accepted, or not ready and why. Until it is
 * ready, `/health` says so and every operation answers 503 (server.ts). A
 * refused file (a DataFileError: its version, release, checksum or layout,
 * contracts/data-file.md) is never ready; nor is a file that cannot be read,
 * or a service with no file or release configured. The process stays up and
 * says why, rather than restarting into the same refusal.
 */
import { DataFileError, readData } from './core/data.ts';
import type { AnalysisData, Refusal } from './core/data.ts';
import { readDataFile } from './data-file.ts';

/** Why the service is not ready: the core's refusal, or what came before it. */
type Problem = Refusal | 'settings' | 'unreadable';

export type DataState =
  | { readonly kind: 'loading'; readonly release: number | undefined }
  | { readonly kind: 'ready'; readonly data: AnalysisData }
  | {
      readonly kind: 'not-ready';
      readonly release: number | undefined;
      readonly problem: Problem;
      readonly message: string;
    };

/**
 * The data file at `file`, read and checked for `release`: ready, or why not.
 * A setting given a value it cannot take (`settingsProblem`, settings.ts) is
 * not ready before any file is read.
 */
export async function loadData(
  file: string | undefined,
  release: number | undefined,
  settingsProblem?: string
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
  try {
    return { kind: 'ready', data: readData(await readDataFile(file), release) };
  } catch (failure) {
    if (failure instanceof DataFileError) return notReady(failure.refusal, failure.message);
    // The whole message to the log; to /health, Node's code alone (ENOENT,
    // EACCES), as its message names the path.
    console.error(`the analysis data file: ${String(failure)}`);
    const code =
      failure instanceof Error && 'code' in failure && typeof failure.code === 'string'
        ? ` (${failure.code})`
        : '';
    return notReady('unreadable', `the analysis data file could not be read${code}`);
  }
}
