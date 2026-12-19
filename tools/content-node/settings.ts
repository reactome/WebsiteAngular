/**
 * Every setting the content service reads but the graph's own (NEO4J_*,
 * GRAPH_POOL_SIZE and CONTENT_NODE_ENV_FILE, which graph.ts reads where it
 * uses them): one name each, its default, and where it may come from.
 *
 * Each is read when asked, as it was where it is used: the service reads its
 * address, the render service and the deep-query share once at start, Solr's
 * concurrency at the first Solr call (kept for the life of the process), and
 * the rest per request -- the specs change the environment between cases.
 * The ones read through envSetting may also come from the credentials file
 * (graph.ts); the rest are the environment's alone.
 */
import path from 'node:path';
import { envSetting } from './graph.ts';

/**
 * A setting that must be a positive whole number, or its default: an unset,
 * empty, fractional or non-numeric value never stops the service, and never
 * becomes 0 (which would turn a limit off).
 */
export function positiveInteger(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export const settings = {
  /**
   * The release and the day it went live on this deployment, RELEASE_LIVE
   * (`99:2026-12-18`, written by the release switch), for the health report:
   * as it is, or null when unset or of another form. One string, never an
   * object: the release scripts read the report's top-level `release`.
   */
  releaseLive: (): string | null => {
    const said = process.env['RELEASE_LIVE'] ?? '';
    return /^[1-9]\d{0,3}:\d{4}-\d{2}-\d{2}$/.test(said) ? said : null;
  },
  /** The port to listen on: CONTENT_NODE_PORT, a number, or 4400. */
  port: (): number => Number(process.env['CONTENT_NODE_PORT']) || 4400,
  /** The address to listen on: loopback unless CONTENT_NODE_HOST says otherwise. */
  host: (): string => process.env['CONTENT_NODE_HOST'] || '127.0.0.1',
  /** DEEP_QUERY_LIMIT as given; deepLimit (server.ts) bounds it. */
  deepQueryLimit: (): string | undefined => process.env['DEEP_QUERY_LIMIT'],
  /** Where the render service listens: loopback only, never public. */
  renderService: (): string => process.env['RENDER_SERVICE_URL'] || 'http://127.0.0.1:4310',
  /**
   * Where the SBML service listens (spec 015, deploy/java-library), read per
   * request; none set, SBML answers 503 rather than another implementation.
   */
  sbmlService: (): string => process.env['SBML_SERVICE'] || '',
  /**
   * Where the AnalysisService is asked for a stored result (eventsHierarchy's
   * overlay, spec 006 T103c): through the analysis gateway, which passes reads
   * through unchanged.
   */
  analysisService: (): string => process.env['ANALYSIS_SERVICE'] || 'http://127.0.0.1:4350',
  /**
   * Where the PDF service listens (pdf-export's single-event service,
   * deploy/pdf-export, spec 006 T100), read per request; none set, an
   * event's PDF answers 503 rather than another implementation.
   */
  pdfService: (): string => process.env['PDF_SERVICE'] || '',
  /**
   * The release's diagram files, `{stId}.json`, as the content service's
   * diagramJsonFolder holds them (an event's SBGN, sbgn-exporter spec 001
   * T018), read per request; none set, a pathway's SBGN answers 503 rather
   * than another implementation or a fetch.
   */
  diagramFiles: (): string => process.env['DIAGRAM_FILES'] || '',

  // The interactor operations moved from Java (spec 033, contracts/settings.md).
  /** The PSICQUIC answers' cache folder; none set, nothing is cached. */
  psicquicCache: (): string => process.env['PSICQUIC_CACHE'] || '',
  /** How long a cached PSICQUIC answer is kept, in seconds: a day. */
  psicquicCacheSeconds: (): number => positiveInteger('PSICQUIC_CACHE_SECONDS', 86_400),
  /** The cache's cap on disk, in bytes: 2 GiB. */
  psicquicCacheBytes: (): number => positiveInteger('PSICQUIC_CACHE_BYTES', 2 * 1024 ** 3),
  /** The longest one fetch from a third-party PSICQUIC server may take. */
  psicquicTimeoutMs: (): number => positiveInteger('PSICQUIC_TIMEOUT_MS', 30_000),
  /**
   * The largest answer a registry PSICQUIC service may give for one
   * accession: 16 MiB. The largest measured is BioGRID's for P04637,
   * 6.8 MB (6,121 lines); BioGRID's line counts for the most studied
   * proteins asked (P0DTC2 6,340, Q13618 4,888) put none much past 7 MB.
   */
  psicquicMaxBytes: (): number => positiveInteger('PSICQUIC_MAX_BYTES', 16 * 1024 ** 2),
  /**
   * The largest answer a custom PSICQUIC service may give for one
   * accession, as a registry service's (16 MiB): anyone can register a
   * service, and its answer is read, clustered and scored for each
   * accession asked (UPLOAD_MAX_BYTES, 50 MB, took 10 s and 0.6 GB).
   */
  customPsicquicMaxBytes: (): number =>
    positiveInteger('CUSTOM_PSICQUIC_MAX_BYTES', 16 * 1024 ** 2),
  /**
   * The largest answer one read of a custom PSICQUIC token may write, its
   * accessions' entities together, in UTF-8: 8 MiB. The largest entity of a
   * real answer measured is 89 KB (BioGRID's P04637), so this is some 94 of
   * the largest. An answer at the cap costs the service's thread some 55 ms
   * in all, in steps (joining, the token's name, its bytes, the ETag's hash,
   * the cache's input); 32 MiB cost 230 ms.
   */
  customPsicquicReadMaxBytes: (): number =>
    positiveInteger('CUSTOM_PSICQUIC_READ_MAX_BYTES', 8 * 1024 ** 2),
  /** Reads of custom PSICQUIC tokens under way at once from one client: past it, the 429. */
  customPsicquicReadsAtOncePerClient: (): number =>
    positiveInteger('CUSTOM_PSICQUIC_READS_AT_ONCE_PER_CLIENT', 2),
  /** Fetches at once to any one third-party server. */
  psicquicPerServer: (): number => positiveInteger('PSICQUIC_PER_SERVER', 4),
  /** Fetches that may wait for one server; past it a fetch fails as a timed-out one does. */
  psicquicQueue: (): number => positiveInteger('PSICQUIC_QUEUE', 200),
  /**
   * The longest a read of a custom PSICQUIC token may spend fetching, all its
   * accessions together: 20 s inside nginx's read timeout for the content
   * service (300 s, content-node-proxy.conf), so that a read past it is
   * node's own 504 rather than nginx's HTML one (deploy/nginx/limits.spec.ts).
   */
  customPsicquicRequestMs: (): number => positiveInteger('CUSTOM_PSICQUIC_REQUEST_MS', 280_000),
  /** The custom interactors' token store; none set, uploads and token reads answer 503. */
  customInteractors: (): string => process.env['CUSTOM_INTERACTORS'] || '',
  /** The longest an upload by address may take. */
  uploadFetchTimeoutMs: (): number => positiveInteger('UPLOAD_FETCH_TIMEOUT_MS', 15_000),
  /** The largest upload, as content, form or address: Java's 50 MB. */
  uploadMaxBytes: (): number => positiveInteger('UPLOAD_MAX_BYTES', 52_428_800),
  /** Uploads a minute from one client. */
  uploadRatePerMinute: (): number => positiveInteger('UPLOAD_RATE_PER_MINUTE', 10),
  /** Uploads (and registrations) under way at once from one client: past it, the 429 before the body. */
  uploadsAtOncePerClient: (): number => positiveInteger('UPLOADS_AT_ONCE_PER_CLIENT', 1),
  /**
   * The bytes of new token files one client may have stored in a day: past
   * it, the 429 (a stored copy is never refused). 32 MiB, so that no one
   * client can fill the store and have the least recently read files of
   * everyone else removed, and at least 32 clients are needed to use up
   * the day of all clients together (1 GiB): beta's largest real token
   * file is 13 KB, its whole store 11 MB after years.
   */
  uploadStoredBytesPerDay: (): number => positiveInteger('UPLOAD_STORED_BYTES_PER_DAY', 33_554_432),
  /**
   * The bytes of new token files all clients together may have stored in a
   * day: past it, the 503 with Retry-After. 1 GiB, so that the store's
   * 2.5 GiB of everyone's files takes at least two and a half days of
   * sustained uploads to be removed to make room, however many clients
   * send them; real use is a few megabytes a year.
   */
  uploadStoredBytesPerDayTotal: (): number =>
    positiveInteger('UPLOAD_STORED_BYTES_PER_DAY_TOTAL', 1_073_741_824),
  /** Reads of a custom interactors token a minute from one client. */
  tokenReadRatePerMinute: (): number => positiveInteger('TOKEN_READ_RATE_PER_MINUTE', 120),
  /**
   * The token store's cap on disk (Java's checker's own, 2.5 GB): past it,
   * a new upload or registration makes room by removing the least recently
   * read files, however recent; the 503 only when nothing can be removed.
   */
  customInteractorsMaxBytes: (): number =>
    positiveInteger('CUSTOM_INTERACTORS_MAX_BYTES', 2_684_354_560),

  /** The Solr core's URL, without credentials (solr.ts refuses one with them). */
  solrUrl: (): string => envSetting('SOLR_URL'),
  solrUser: (): string => envSetting('SOLR_USER'),
  solrPassword: (): string => envSetting('SOLR_PASSWORD'),
  /** SOLR_CONCURRENCY as given, or 8 (speed.md, #952); solr.ts bounds it to 1-16. */
  solrConcurrency: (): string => envSetting('SOLR_CONCURRENCY', '8'),

  /** The report app; none set, no report is sent. */
  reportUrl: (): string => envSetting('REPORT_URL'),
  /** Java's report.user and report.password default to "default". */
  reportUser: (): string => envSetting('REPORT_USER', 'default'),
  reportPassword: (): string => envSetting('REPORT_PASSWORD', 'default'),

  /**
   * The help-desk form's mail (POST /contact, contact.ts): the support
   * address and name messages go to and come from (Java's
   * cnf.mail.support.address and cnf.mail.support.name), and the Amazon SES
   * region they are sent through. No credentials: the AWS SDK finds the
   * instance's role. Without the address, the form answers 503.
   */
  contactSupportAddress: (): string => envSetting('CONTACT_SUPPORT_ADDRESS'),
  contactSupportName: (): string => envSetting('CONTACT_SUPPORT_NAME'),
  contactSesRegion: (): string => envSetting('CONTACT_SES_REGION', 'us-east-1'),

  /**
   * Cloudflare Turnstile's secret, under the names the site's own gate reads
   * (projects/website-angular/src/scripts/human-gate.js): one secret, one
   * convention. None, and nothing that needs it can pass.
   */
  turnstileSecret: (): string =>
    envSetting('CLOUDFLARE_SECRET_KEY') || envSetting('TURNSTILE_SECRET'),
  /** Turnstile's siteverify, replaced only in tests. */
  turnstileVerifyUrl: (): string =>
    envSetting('TURNSTILE_VERIFY_URL', 'https://challenges.cloudflare.com/turnstile/v0/siteverify'),

  /** Europe PMC's search, for citations of PubMed ids. */
  europePmcUrl: (): string =>
    envSetting('EUROPE_PMC_URL', 'https://www.ebi.ac.uk/europepmc/webservices/rest/search'),
  /** The longest a request to Europe PMC may take, past which a citation is the 504. */
  europePmcTimeoutMs: (): number => positiveInteger('EUROPE_PMC_TIMEOUT_MS', 30_000),
  /**
   * The ORCID sign-in and claim (spec 031), each as given; orcidSettings
   * below decides whether they turn the feature on. ORCID_CLIENT_SECRET may
   * come from the credentials file, as the others may.
   */
  orcidClientId: (): string => envSetting('ORCID_CLIENT_ID'),
  orcidClientSecret: (): string => envSetting('ORCID_CLIENT_SECRET'),
  orcidAuthBase: (): string => envSetting('ORCID_AUTH_BASE'),
  orcidApiBase: (): string => envSetting('ORCID_API_BASE'),
  orcidRedirectUri: (): string => envSetting('ORCID_REDIRECT_URI'),
  siteOrigin: (): string => envSetting('SITE_ORIGIN'),
  workSiteOrigin: (): string => envSetting('WORK_SITE_ORIGIN'),
  orcidClaimLog: (): string => envSetting('ORCID_CLAIM_LOG'),
  orcidTestPerson: (): string => envSetting('ORCID_TEST_PERSON'),
  orcidProduction: (): boolean => envSetting('ORCID_PRODUCTION') === '1',
  orcidStub: (): boolean => envSetting('ORCID_STUB') === '1',
  /** The longest one call to ORCID may take (contracts/orcid-works.md). */
  orcidTimeoutMs: (): number => positiveInteger('ORCID_TIMEOUT_MS', 30_000),

  /** The PSICQUIC registry, read at start and every five minutes. */
  psicquicRegistryUrl: (): string =>
    envSetting(
      'PSICQUIC_REGISTRY_URL',
      'http://www.ebi.ac.uk/Tools/webservices/psicquic/registry/'
    ),
};

/**
 * ORCID's hosts, by environment, as each setting must name them (FR-020):
 * the exact text, so that a variant by case, a trailing dot, a port or a
 * path is refused rather than normalised. ORCID's other environments (its
 * QA hosts, say) are on no list. The stub is any loopback port, and only
 * with ORCID_STUB=1; production only with ORCID_PRODUCTION=1.
 */
const ORCID_HOSTS = {
  sandbox: { auth: 'https://sandbox.orcid.org', api: 'https://api.sandbox.orcid.org' },
  production: { auth: 'https://orcid.org', api: 'https://api.orcid.org' },
};
const LOOPBACK = /^http:\/\/(?:127\.0\.0\.1|\[::1\]):([1-9]\d{0,4})$/;

/** A loopback address with a port a socket can have. */
function isLoopback(base: string): boolean {
  const port = LOOPBACK.exec(base)?.[1];
  return port !== undefined && Number(port) <= 65_535;
}

/** An ORCID iD's form: four groups of four, the last character a digit or X. */
export const ORCID_ID = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;

/** An origin as the browser writes it: scheme, host and any port, nothing else. */
function isOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
  } catch {
    return false;
  }
}

/**
 * Which ORCID the two hosts name, the same one for both, or why neither:
 * the reason names settings, never their values.
 */
function orcidEnvironment(
  auth: string,
  api: string
): { environment: 'sandbox' | 'production' | 'stub' } | { problem: string } {
  if (auth === ORCID_HOSTS.sandbox.auth && api === ORCID_HOSTS.sandbox.api)
    return { environment: 'sandbox' };
  if (auth === ORCID_HOSTS.production.auth && api === ORCID_HOSTS.production.api)
    return settings.orcidProduction()
      ? { environment: 'production' }
      : { problem: "ORCID's production hosts need ORCID_PRODUCTION=1" };
  if (isLoopback(auth) && isLoopback(api))
    return settings.orcidStub()
      ? { environment: 'stub' }
      : { problem: 'a loopback ORCID needs ORCID_STUB=1' };
  return { problem: 'ORCID_AUTH_BASE and ORCID_API_BASE are not one allowed ORCID' };
}

/**
 * The ORCID feature's settings when it is on (R8): every setting present
 * and valid, ORCID's hosts on FR-020's allowlist, and ORCID_TEST_PERSON, if
 * given, well formed and not beside production (FR-022). Otherwise off, with
 * one reason fit for the start-up line: it names a setting, never a value.
 * Read when asked, as the other settings are.
 */
export function orcidSettings() {
  const required = {
    ORCID_CLIENT_ID: settings.orcidClientId(),
    ORCID_CLIENT_SECRET: settings.orcidClientSecret(),
    ORCID_AUTH_BASE: settings.orcidAuthBase(),
    ORCID_API_BASE: settings.orcidApiBase(),
    ORCID_REDIRECT_URI: settings.orcidRedirectUri(),
    SITE_ORIGIN: settings.siteOrigin(),
    WORK_SITE_ORIGIN: settings.workSiteOrigin(),
    ORCID_CLAIM_LOG: settings.orcidClaimLog(),
  };
  const off = (problem: string) => ({ enabled: false as const, problem });
  const missing = Object.entries(required).find(([, value]) => !value.trim());
  if (missing) return off(`${missing[0]} is not set`);

  const hosts = orcidEnvironment(required.ORCID_AUTH_BASE, required.ORCID_API_BASE);
  if ('problem' in hosts) return off(hosts.problem);
  for (const name of ['SITE_ORIGIN', 'WORK_SITE_ORIGIN'] as const)
    if (!isOrigin(required[name])) return off(`${name} is not an origin`);
  if (required.ORCID_REDIRECT_URI !== `${required.SITE_ORIGIN}/content/orcid/callback`)
    return off('ORCID_REDIRECT_URI is not SITE_ORIGIN/content/orcid/callback');
  if (!path.isAbsolute(required.ORCID_CLAIM_LOG)) return off('ORCID_CLAIM_LOG is not absolute');

  let testPerson: { orcid: string; dbId: number } | undefined;
  const mapping = settings.orcidTestPerson();
  if (mapping) {
    // "Production settings" are ORCID's production hosts: ORCID_PRODUCTION=1
    // beside the sandbox's writes to no real record.
    if (hosts.environment === 'production')
      return off('ORCID_TEST_PERSON is refused with production ORCID');
    const [orcid = '', dbId = ''] = mapping.split(':');
    if (
      !ORCID_ID.test(orcid) ||
      !/^[1-9]\d*$/.test(dbId) ||
      !Number.isSafeInteger(Number(dbId)) ||
      mapping.split(':').length !== 2
    )
      return off('ORCID_TEST_PERSON is not <ORCID iD>:<dbId>');
    testPerson = { orcid, dbId: Number(dbId) };
  }

  return {
    enabled: true as const,
    environment: hosts.environment,
    clientId: required.ORCID_CLIENT_ID,
    clientSecret: required.ORCID_CLIENT_SECRET,
    authBase: required.ORCID_AUTH_BASE,
    apiBase: required.ORCID_API_BASE,
    redirectUri: required.ORCID_REDIRECT_URI,
    siteOrigin: required.SITE_ORIGIN,
    workSiteOrigin: required.WORK_SITE_ORIGIN,
    claimLog: required.ORCID_CLAIM_LOG,
    testPerson,
  };
}
