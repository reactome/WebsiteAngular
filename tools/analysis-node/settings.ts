/**
 * Every setting the analysis service reads (spec 040 T029): one name each,
 * its default, read from the environment when asked, so the specs can change
 * it between cases.
 */

/** A whole number above 0, or undefined: an unset, empty, fractional or other value is none. */
function positiveInteger(name: string): number | undefined {
  const value = Number(process.env[name] || undefined);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

export const settings = {
  /** The port to listen on: ANALYSIS_NODE_PORT, or 4385. */
  port: (): number => positiveInteger('ANALYSIS_NODE_PORT') ?? 4385,
  /** The address to listen on: loopback unless ANALYSIS_NODE_HOST says otherwise. */
  host: (): string => process.env['ANALYSIS_NODE_HOST'] || '127.0.0.1',
  /** The flat data file (contracts/data-file.md): ANALYSIS_DATA_FILE, no default. */
  dataFile: (): string | undefined => process.env['ANALYSIS_DATA_FILE'] || undefined,
  /**
   * The release the service answers for, ANALYSIS_RELEASE: the data file must
   * be that release's, or it is refused (core/data.ts). No default, so a file
   * left from the release before is never taken for this one.
   */
  release: (): number | undefined => positiveInteger('ANALYSIS_RELEASE'),
  /**
   * What `/database/name` answers, ANALYSIS_DATABASE_NAME: the graph's DBInfo
   * name, which analysis.bin carries and Java answers, but the data file's
   * header does not (contracts/data-file.md). `reactome`, the name Java's own
   * test of that operation expects (analysis-service's DatabaseControllerTest).
   */
  databaseName: (): string => process.env['ANALYSIS_DATABASE_NAME'] || 'reactome',
};
