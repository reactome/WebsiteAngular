/**
 * Every setting the analysis service reads (spec 040 T029): one name each,
 * its default, read from the environment when asked, so the specs can change
 * it between cases. A number is decimal digits alone: `0x63`, `99.0` and
 * ` 99 ` are not 99. One that is set but not such a number is a problem the
 * service reports (`problem`), never quietly replaced by a default.
 */

/** A setting's whole number above 0; undefined when unset or empty; 'bad' when set to anything else. */
function wholeNumber(name: string, max = Number.MAX_SAFE_INTEGER): number | undefined | 'bad' {
  const given = process.env[name] ?? '';
  if (given === '') return undefined;
  const value = /^[0-9]+$/.test(given) ? Number(given) : NaN;
  return value > 0 && value <= max ? value : 'bad';
}

const PORT = 4385;
const port = () => wholeNumber('ANALYSIS_NODE_PORT', 65_535);
const release = () => wholeNumber('ANALYSIS_RELEASE');

export const settings = {
  /**
   * The port to listen on: ANALYSIS_NODE_PORT, or 4385 when it is unset or
   * not a port number (`problem` then says so, and the service is not ready).
   */
  port: (): number => {
    const given = port();
    return typeof given === 'number' ? given : PORT;
  },
  /** The address to listen on: loopback unless ANALYSIS_NODE_HOST says otherwise. */
  host: (): string => process.env['ANALYSIS_NODE_HOST'] || '127.0.0.1',
  /** The flat data file (contracts/data-file.md): ANALYSIS_DATA_FILE, no default. */
  dataFile: (): string | undefined => process.env['ANALYSIS_DATA_FILE'] || undefined,
  /**
   * The release the service answers for, ANALYSIS_RELEASE: the data file must
   * be that release's, or it is refused (core/data.ts). No default, so a file
   * left from the release before is never taken for this one.
   */
  release: (): number | undefined => {
    const given = release();
    return typeof given === 'number' ? given : undefined;
  },
  /**
   * What `/database/name` answers, ANALYSIS_DATABASE_NAME: the graph's DBInfo
   * name, which analysis.bin carries and Java answers, but the data file's
   * header does not (contracts/data-file.md). `reactome`, the name Java's own
   * test of that operation expects (analysis-service's DatabaseControllerTest).
   */
  databaseName: (): string => process.env['ANALYSIS_DATABASE_NAME'] || 'reactome',
  /** A setting given a value it cannot take, in words; undefined when there is none. */
  problem: (): string | undefined => {
    if (release() === 'bad') return 'ANALYSIS_RELEASE is not a release number';
    if (port() === 'bad') return 'ANALYSIS_NODE_PORT is not a port number';
    return undefined;
  },
};
