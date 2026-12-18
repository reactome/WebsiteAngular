/**
 * The deployments this repository can build, one row each.
 *
 * A profile names both halves of a deployment: the backend it talks to and the
 * UI variant it presents. They used to be chosen by separate mechanisms -- the
 * backend by an APP_ENV define, the UI by swapping variant.ts through
 * fileReplacements -- and nothing kept the two in step. The curator site could
 * only reach its own backend by editing the *public* site's entry, so someone
 * did, and beta.reactome.org served the curation database to the curators
 * reviewing it. One row per deployment makes that particular mistake unsayable.
 *
 * Adding a deployment (Plant Reactome, say) is a row here plus whatever UI
 * genuinely differs -- not a new environment file, and not a new boolean.
 */

type SiteVariant = 'main' | 'curator';

export type ProfileName =
  | 'production'
  | 'beta'
  | 'release'
  | 'development'
  | 'curator'
  | 'curator-local'
  | 'embed-production'
  | 'embed-beta'
  | 'embed-development';

export interface SiteProfile {
  /** Which UI this deployment presents. */
  variant: SiteVariant;
  /**
   * Whether the DeltaSignal pathway-perturbation UI is offered here.
   *
   * A feature, not a variant: it is per deployment because it depends on a
   * DeltaSignal backend that only some environments can reach, and because it
   * is a research tool rather than something every audience should be shown.
   * The note on SITE_VARIANT below -- that new deployments should compare the
   * variant rather than grow a second boolean -- is about which UI a
   * deployment presents, which is a different question from which features it
   * turns on.
   *
   * Absent means off, so a new profile has to opt in rather than inherit it.
   */
  deltaSignal?: boolean;
  /**
   * Where the search page sends a question for a React-to-Me answer, or absent
   * "this deployment does not offer one".
   *
   * A path, and it must name **our** proxy rather than the chatbot: the proxy is
   * what holds the signing key for the caller token, so a browser able to reach
   * the chatbot directly would need that key shipped to it. See
   * `specs/005-search-page-answers/research.md`, D1 and D3.
   *
   * Absent means off, like `deltaSignal`, so a deployment opts in rather than
   * inherits. `development` and `beta` have it: beta's route is served by
   * serve-prod.js, which holds the signing key (see the beta profile); any other
   * profile would offer a button whose calls fail.
   */
  searchAnswerEndpoint?: string;
  /**
   * Where the analysis summary is asked for, or absent on a deployment that
   * does not offer one. Same proxy and same gate as the answer above; a
   * separate setting because a deployment may reasonably want one and not the
   * other, and because an absent endpoint is how the panel stays hidden
   * without a build flag.
   */
  analysisSummaryEndpoint?: string;
  /**
   * Where "Continue in chat" is minted (serve-prod's chat handoff route).
   * Absent means no button: the chat and the route exist only where the
   * summaries and answers do.
   */
  chatHandoffEndpoint?: string;
  /**
   * Where the services are, or `'origin'` for "wherever this bundle is served
   * from".
   *
   * `'origin'` is what the public deployments want, and it is not a convenience.
   * beta.reactome.org reverse-proxies its own /ContentService to the Tomcat on
   * its box, and that Tomcat serves endpoints the public one does not -- the
   * reaction-diagram exporter among them. Pointing beta at reactome.org by name
   * therefore breaks reaction pages, which is precisely what happened while this
   * field was a fixed string. A site should talk to itself.
   *
   * `'script'` is the same idea for code that runs on someone else's page (the
   * embeddable diagram): wherever this code was loaded from, not the page's
   * origin, which is the partner's. One build then serves beta, the release
   * server and reactome.org, each from itself (spec 009, T043).
   */
  host: 'origin' | 'script' | string;
  /**
   * Used when `host` is `'origin'` and there is no window (SSR, unit tests), or
   * `'script'` and the code was not loaded over HTTP.
   */
  originFallback?: string;
  /**
   * Path appended to the host for the graph API. The curator site serves it
   * under /GraphContentService rather than /ContentService.
   */
  contentServicePath?: string;
  /**
   * Absolute override, for when the graph API is not on `host` at all -- a
   * locally run curator-service answers at its own root, with no path segment.
   */
  contentService?: string;
  s3: string;
  /**
   * The Reactome server ReactomeGSA delivers this site's results to, by its
   * name for it: production (www.reactome.org), dev (dev.reactome.org) or
   * release (release.reactome.org). A result is stored in that server's Analysis
   * Service, so it must be the one this site reads.
   */
  gsaServer: 'production' | 'dev' | 'release';
  /**
   * Google Analytics property, and only reactome.org has one.
   *
   * Absent everywhere else on purpose: a deployment with no property does not
   * load gtag and reports nothing. Sending beta, dev or curation traffic to the
   * public property would inflate the public site's numbers with hits it never
   * received, and nobody reading them afterwards could separate the two.
   */
  gtagId?: string;
  /**
   * Take diagram JSON, EHLDs, figures and icons from the deployment's own host
   * instead of the release bucket.
   *
   * Absent is the norm: released assets live in the bucket, keyed by release
   * number, served by CloudFront with CORS. Only a deployment whose assets are
   * not in a release needs this -- the curator site's diagram JSON is derived
   * from the curation graph and is ahead of any release (18 nodes for Signal
   * Transduction against release 97's 17), so no bucket path holds it.
   *
   * Named for the exception rather than the norm on purpose: the old flag was
   * `preferS3`, which named the common case and read as a soft preference, and a
   * deployment that failed to set it silently fell back to a host path that in
   * some contexts nothing serves.
   */
  assetsFromHost?: true;
  /**
   * Where to ask for the database version when `contentService` cannot answer.
   *
   * Only a curation graph needs this: it has no released version, and one is
   * required to build S3 diagram URLs. A released deployment answers for itself,
   * so its "fallback" is its own service -- deliberately not another
   * deployment's, which would mean quietly reporting someone else's release.
   */
  versionFallback: string;
  /** Absolute, unless a proxy serves the assets at the root. */
  downloadBase?: string;
  /** Where the data-schema instance browser is mounted. */
  schemaPath: string;
}

const S3 = 'https://download.reactome.org';

/**
 * Deployments chosen when the site is served, by serve-prod.js's SITE_PROFILE,
 * which writes `window.__APP_ENV` into the page (read by runtimeProfileName
 * below). Every other deployment is one build's APP_ENV.
 *
 * One name is both, and only one: `production`. It is what a build with no
 * name is for (getProfile below) and the configuration every production-shaped
 * build extends, so a build names it whatever this list says; and reactome.org
 * runs the published site image with SITE_PROFILE=production (specs/032 T034),
 * as the release server runs it with `release`. Both ways it is the same
 * deployment, served from its own origin. Any other name reached two ways would
 * be two deployments sharing hosts by accident, and environments.spec.ts
 * refuses one.
 */
export const RUNTIME_PROFILES: readonly ProfileName[] = ['release', 'production'];

export const SITE_PROFILES: Record<ProfileName, SiteProfile> = {
  production: {
    // reactome.org, the public site. It runs the published site image (beta's
    // build) behind the nginx stack, with SITE_PROFILE=production choosing this
    // row at run time (RUNTIME_PROFILES above), its image pinned to a release
    // tag (specs/032 T034).
    //
    // Its own origin, as beta and the release server: its nginx proxies
    // /ContentService, the render and analysis services and the rest itself
    // (deploy/nginx/production.conf), so the site talks to itself. This row
    // named beta while the build was served from a static file host, which
    // could not answer the services itself; that copy is retired.
    //
    // As the build-time row was, each on purpose:
    // - the public Google property, and only here (environments.spec.ts);
    // - the React-to-Me answer, analysis summary and chat handoff, as on beta
    //   (18 Dec 2026). The server's settings file must name its own chat
    //   (ANSWER_UPSTREAM, SUMMARY_UPSTREAM, HANDOFF_UPSTREAM: unset, they name
    //   beta's; deploy/release-server/README.md);
    // - no DeltaSignal: a per-deployment research feature, off unless a
    //   deployment asks for it;
    // - ReactomeGSA delivers to production's Analysis Service, the one this
    //   site reads.
    variant: 'main',
    searchAnswerEndpoint: '/search-answer',
    analysisSummaryEndpoint: '/analysis-summary',
    chatHandoffEndpoint: '/chat-handoff',
    host: 'origin',
    originFallback: 'https://reactome.org',
    s3: S3,
    gsaServer: 'production',
    gtagId: 'G-EDHZ92GXZP',
    versionFallback: 'https://reactome.org/ContentService/data/database/version',
    schemaPath: '/dataSchema',
  },
  beta: {
    // beta.reactome.org: a production-shaped build of the public site, served
    // from its own origin against the dev backend behind it. It is a deployment
    // in its own right and not "production served elsewhere" -- most visibly in
    // analytics, where its traffic must not land in the public property.
    variant: 'main',
    // Beta is where React-to-Me is reviewed before it goes any further. The
    // route is served by serve-prod.js, which holds the signing key; a
    // deployment without that key answers 503 and the panel renders nothing, so
    // this is safe to name even if the key is ever absent.
    searchAnswerEndpoint: '/search-answer',
    analysisSummaryEndpoint: '/analysis-summary',
    chatHandoffEndpoint: '/chat-handoff',
    // Beta's nginx routes /api/ to the DeltaSignal service on this host
    // (deploy/nginx/common/routes.conf), so the Perturb button's calls are
    // answered here as they are under the dev server's proxy.
    deltaSignal: true,
    host: 'origin',
    originFallback: 'https://beta.reactome.org',
    s3: S3,
    // dev.reactome.org is this box, so results land in the Analysis Service
    // beta reads -- and beta's test runs stay off the production server.
    // Follows the Analysis Service beta reads: when beta runs on the production
    // machine and reads reactome.org's, this becomes 'production'.
    gsaServer: 'dev',
    versionFallback: 'https://beta.reactome.org/ContentService/data/database/version',
    schemaPath: '/dataSchema',
  },

  release: {
    // release.reactome.org: the release being staged, checked in the site
    // production will run before it reaches production (specs/032). Beta's
    // build, chosen at run time: serve-prod.js names this row when SITE_PROFILE
    // says so (RUNTIME_PROFILES below), so the two hosts run one image.
    //
    // How it differs from beta, each on purpose:
    // - no Google property: the host is not indexed, and its visits must land
    //   in neither the public property nor anyone else's (like beta);
    // - no DeltaSignal: a per-deployment research feature nobody has asked for
    //   on this host, and its nginx routes no /api/ to a DeltaSignal service;
    // - ReactomeGSA delivers to the release server's own Analysis Service,
    //   which is the one this site reads there.
    variant: 'main',
    // As beta: each route answers 503 and its panel renders nothing where the
    // host holds no signing key, so naming them is safe either way.
    searchAnswerEndpoint: '/search-answer',
    analysisSummaryEndpoint: '/analysis-summary',
    chatHandoffEndpoint: '/chat-handoff',
    host: 'origin',
    originFallback: 'https://release.reactome.org',
    s3: S3,
    gsaServer: 'release',
    versionFallback: 'https://release.reactome.org/ContentService/data/database/version',
    schemaPath: '/dataSchema',
  },

  development: {
    variant: 'main',
    // proxy.conf.js routes /api to DELTASIGNAL_BACKEND under the dev server;
    // beta's nginx routes it the same way. Turning this on where neither
    // proxies /api would offer a button whose every call fails, so the other
    // profiles leave it absent.
    deltaSignal: true,
    // Same reasoning, and note the path: `/api` above already belongs to the
    // DeltaSignal backend, so the answer proxy cannot live under it.
    searchAnswerEndpoint: '/search-answer',
    analysisSummaryEndpoint: '/analysis-summary',
    chatHandoffEndpoint: '/chat-handoff',
    host: 'origin',
    originFallback: 'https://dev.reactome.org',
    s3: S3,
    gsaServer: 'dev',
    versionFallback: 'https://dev.reactome.org/ContentService/data/database/version',
    schemaPath: '/dataSchema',
  },
  // The embeddable diagram (projects/reactome-diagram-element) runs on other
  // sites' pages, so its host is never 'origin': that would be the partner's
  // own site, and every request would go there. It is 'script', the host its
  // code was loaded from, so the same build answers from beta, the release
  // server or reactome.org, whichever serves it (spec 009, T043): the release
  // server's image is beta's build, and named hosts sent its diagrams to beta.
  // No gtagId, on purpose -- a partner's visitors are not this site's to count.
  'embed-production': {
    variant: 'main',
    host: 'script',
    originFallback: 'https://reactome.org',
    s3: S3,
    gsaServer: 'production',
    versionFallback: 'https://reactome.org/ContentService/data/database/version',
    schemaPath: '/dataSchema',
  },
  'embed-beta': {
    variant: 'main',
    host: 'script',
    originFallback: 'https://beta.reactome.org',
    s3: S3,
    gsaServer: 'dev',
    versionFallback: 'https://beta.reactome.org/ContentService/data/database/version',
    schemaPath: '/dataSchema',
  },
  // The e2e build, served by e2e/support/static-server.mjs with the data beside
  // it, as the served builds' are: 'script' like them, so the e2e suite runs
  // the way they resolve their host (e2e/embed-diagram.spec.ts checks the data
  // comes from the code's origin). The fallback is the e2e dev server's, a host
  // that a build resolving none would fall back to unnoticed: the recordings
  // answer any origin.
  'embed-development': {
    variant: 'main',
    host: 'script',
    originFallback: 'http://localhost:4330',
    s3: S3,
    gsaServer: 'dev',
    versionFallback: 'http://localhost:4330/ContentService/data/database/version',
    schemaPath: '/dataSchema',
  },
  curator: {
    variant: 'curator',
    host: 'https://newcurator.reactome.org',
    contentServicePath: '/GraphContentService',
    s3: S3,
    gsaServer: 'production',
    // No analytics property for the curator site yet. Deliberately absent rather
    // than borrowed: pointing it at the public property would file curation
    // traffic as public traffic, and nobody looking at those numbers would know.
    assetsFromHost: true,
    // A curation graph has no released version, so this asks the released
    // instance on the same host -- not a different deployment.
    // The curator host cannot report a release number: its GraphContentService
    // answers 500 for the version, and the /ContentService this used to name does
    // not exist there at all -- it 404s, so this fallback had never once worked.
    // The number is needed to key bucket paths for the assets curator does take
    // from the release (figures, icons, EHLDs), so it comes from the public site,
    // which is the authority on which release is current.
    versionFallback: 'https://reactome.org/ContentService/data/database/version',
    schemaPath: '/curatorgraph/dataSchema',
  },
  'curator-local': {
    variant: 'curator',
    // Only the graph content API runs locally. The analysis and experiment
    // services, downloads and detail pages have no local equivalent.
    host: 'https://newcurator.reactome.org',
    contentService: 'http://localhost:8686',
    s3: S3,
    gsaServer: 'dev',
    assetsFromHost: true,
    versionFallback: 'https://reactome.org/ContentService/data/database/version',
    // Proxied at the root by proxy.curator-local.conf.json, because
    // newcurator.reactome.org/download sends no Access-Control-Allow-Origin.
    downloadBase: '/download/current',
    schemaPath: '/curatorgraph/dataSchema',
  },
};

// Build-time selector. The `define` option in angular.json replaces this
// identifier with a string literal per build configuration, so it works in the
// browser and under SSR without a `process` shim. A configuration that sets no
// define leaves the identifier absent, which is why this is read through
// `typeof`.
declare const APP_ENV: string | undefined;

function buildTimeProfileName(): string | undefined {
  return typeof APP_ENV !== 'undefined' ? APP_ENV : undefined;
}

// Runtime override, for host pages that embed the pathway-browser element and
// need to choose a deployment without rebuilding. Takes precedence.
function runtimeProfileName(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { __APP_ENV?: string }).__APP_ENV || undefined;
}

export const SELECTED_PROFILE_NAME: string | undefined =
  runtimeProfileName() ?? buildTimeProfileName();

/**
 * Where a profile's services are, from where the page and this code came from.
 *
 * `page` is the page's origin and `script` the address this code was loaded
 * from, each absent where there is none (SSR, unit tests). Only an HTTP(S)
 * address names a host: a file the tests loaded does not.
 */
export function resolveHost(
  profile: Pick<SiteProfile, 'host' | 'originFallback'>,
  where: { page?: string; script?: string }
): string {
  if (profile.host === 'origin') return where.page ?? profile.originFallback ?? '';
  if (profile.host === 'script') {
    let origin: string | undefined;
    try {
      const url = new URL(where.script ?? '');
      if (url.protocol === 'https:' || url.protocol === 'http:') origin = url.origin;
    } catch {
      // No address, or not one: the fallback below.
    }
    return origin ?? profile.originFallback ?? '';
  }
  return profile.host;
}

/**
 * The deployment a build is for.
 *
 * No name means `production`: that is what a bare `ng build` is for, and the
 * public site is the safe default to be wrong about. A name that is *not* a
 * profile is a different matter -- a typo in a define, or a profile renamed
 * while a configuration still asks for it. Answering that with production would
 * point a build confidently at the wrong backend and say nothing, which is the
 * shape of the failure that put curation data on the public beta. It throws
 * instead, at startup, where it can be seen.
 */
export function getProfile(name?: string): SiteProfile {
  if (!name) return SITE_PROFILES.production;
  // Any string can arrive from the environment, and only some name a profile:
  // `toString` names an inherited property, not a deployment.
  const profile = Object.hasOwn(SITE_PROFILES, name)
    ? SITE_PROFILES[name as ProfileName]
    : undefined;
  if (!profile) {
    throw new Error(
      `Unknown APP_ENV "${name}". Known deployments: ${Object.keys(SITE_PROFILES).join(', ')}.`
    );
  }
  return profile;
}
