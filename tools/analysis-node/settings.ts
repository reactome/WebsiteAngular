/**
 * Every setting the analysis service reads (spec 040 T029): one name each,
 * its default, read from the environment when asked, so the specs can change
 * it between cases. A number is decimal digits alone: `0x63`, `99.0` and
 * ` 99 ` are not 99. One that is set but not such a number is a problem the
 * service reports (`problem`), never quietly replaced by a default.
 */
import { isIP } from 'node:net';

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
/** Java's checker's bound on its folder (analysis-service's WebConfig: 2.5 GB). */
const RESULTS_BOUND = 2_684_354_560;
const resultsBound = () => wholeNumber('ANALYSIS_RESULTS_BOUND');
/** The longest a fetch by address may take, redirects and body included (spec 040 T040). */
const FETCH_TIMEOUT_MS = 30_000;
/** The longest a timer may wait (AbortSignal.timeout's bound: past it, it fires at once or throws). */
const TIMER_MAX_MS = 2_147_483_647;
const fetchTimeout = () => wholeNumber('ANALYSIS_FETCH_TIMEOUT_MS', TIMER_MAX_MS);
/** Fetches by address a minute from one client, as content-node's uploads. */
const FETCH_RATE = 10;
const fetchRate = () => wholeNumber('ANALYSIS_FETCH_RATE_PER_MINUTE');
/**
 * Fetches by address under way at once: from one client (as content-node's
 * uploads), and from all together, below the gateway's ANALYSIS_LIMIT (4),
 * so that fetches cannot hold every analysis's place.
 */
const FETCHES_PER_CLIENT = 1;
const FETCHES_AT_ONCE = 3;
const fetchesPerClient = () => wholeNumber('ANALYSIS_FETCHES_AT_ONCE_PER_CLIENT');
const fetchesAtOnce = () => wholeNumber('ANALYSIS_FETCHES_AT_ONCE');

/**
 * ANALYSIS_FETCH_ALLOWLIST's entries, each an IP address and its port as a
 * URL's host writes them (`127.0.0.1:8080`, `[::1]:8080`), comma-separated,
 * in the form the fetch compares (the URL parser's, under a scheme with no
 * default port, so that 80 is kept); 'bad' for an entry that is not one.
 */
function fetchAllowlist(): string[] | 'bad' {
  const given = (process.env['ANALYSIS_FETCH_ALLOWLIST'] ?? '').trim();
  if (given === '') return [];
  const entries: string[] = [];
  for (const entry of given.split(',').map((one) => one.trim())) {
    const url = URL.canParse(`x://${entry}/`) ? new URL(`x://${entry}/`) : null;
    const address = url?.hostname.replace(/^\[(.*)\]$/, '$1') ?? '';
    if (!url || url.port === '' || !isIP(address) || url.host !== entry.toLowerCase()) return 'bad';
    entries.push(url.host);
  }
  return entries;
}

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
  /**
   * The results folder (results.ts), ANALYSIS_RESULTS_FOLDER: no default, so
   * that a service never keeps its results where nobody chose. It must exist.
   */
  resultsFolder: (): string | undefined => process.env['ANALYSIS_RESULTS_FOLDER'] || undefined,
  /**
   * The bytes the results folder may hold, ANALYSIS_RESULTS_BOUND: 2.5 GB,
   * Java's checker's bound, unless set.
   */
  resultsBound: (): number => {
    const given = resultsBound();
    return typeof given === 'number' ? given : RESULTS_BOUND;
  },
  /**
   * The longest a fetch by address may take (operations 9, 10, 15, 16, 19),
   * ANALYSIS_FETCH_TIMEOUT_MS: 30 s unless set, and at most 2,147,483,647 ms,
   * a timer's bound (past it, a problem).
   */
  fetchTimeoutMs: (): number => {
    const given = fetchTimeout();
    return typeof given === 'number' ? given : FETCH_TIMEOUT_MS;
  },
  /** Fetches by address a minute from one client, ANALYSIS_FETCH_RATE_PER_MINUTE: 10 unless set. */
  fetchRatePerMinute: (): number => {
    const given = fetchRate();
    return typeof given === 'number' ? given : FETCH_RATE;
  },
  /** Fetches by address under way at once from one client, ANALYSIS_FETCHES_AT_ONCE_PER_CLIENT: 1 unless set. */
  fetchesAtOncePerClient: (): number => {
    const given = fetchesPerClient();
    return typeof given === 'number' ? given : FETCHES_PER_CLIENT;
  },
  /** Fetches by address under way at once from all clients, ANALYSIS_FETCHES_AT_ONCE: 3 unless set. */
  fetchesAtOnce: (): number => {
    const given = fetchesAtOnce();
    return typeof given === 'number' ? given : FETCHES_AT_ONCE;
  },
  /**
   * The addresses, not public, a fetch by address may reach all the same,
   * ANALYSIS_FETCH_ALLOWLIST: for the replay's fixture server alone, on a
   * test run (spec 040 T009, T045), and empty by default, as in any
   * deployment; one it cannot read leaves it empty (`problem` says so).
   */
  fetchAllowlist: (): string[] => {
    const given = fetchAllowlist();
    return given === 'bad' ? [] : given;
  },
  /** A setting given a value it cannot take, in words; undefined when there is none. */
  problem: (): string | undefined => {
    if (release() === 'bad') return 'ANALYSIS_RELEASE is not a release number';
    if (port() === 'bad') return 'ANALYSIS_NODE_PORT is not a port number';
    if (resultsBound() === 'bad') return 'ANALYSIS_RESULTS_BOUND is not a number of bytes';
    if (fetchTimeout() === 'bad')
      return 'ANALYSIS_FETCH_TIMEOUT_MS is not a number of milliseconds up to 2147483647';
    if (fetchesPerClient() === 'bad') return 'ANALYSIS_FETCHES_AT_ONCE_PER_CLIENT is not a number';
    if (fetchesAtOnce() === 'bad') return 'ANALYSIS_FETCHES_AT_ONCE is not a number';
    if (fetchRate() === 'bad') return 'ANALYSIS_FETCH_RATE_PER_MINUTE is not a number';
    if (fetchAllowlist() === 'bad')
      return 'ANALYSIS_FETCH_ALLOWLIST is not a list of addresses with their ports';
    return undefined;
  },
};
