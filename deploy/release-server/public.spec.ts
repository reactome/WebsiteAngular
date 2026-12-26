import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Nothing server-specific in what spec 032 adds (FR-011, SC-006), nor in what
 * spec 035 adds (FR-025, SC-007): the release server's host names beyond its
 * public one, its paths, addresses and other services stay on the server. An
 * allowlist, not a list of what to refuse: a check naming the server's details
 * would publish them itself.
 *
 * Every host name, IP address and absolute path in these files must be one of
 * the public ones below or a placeholder (`*.example`). A new one is either
 * public -- add it here, saying so in review -- or belongs on the server.
 */
const ROOT = join(__dirname, '../..');
const SCANNED = [
  'specs/032-release-server',
  'deploy/release-server',
  'deploy/nginx/site-local-examples',
  'deploy/nginx/release.conf',
  'deploy/site',
  // Not spec 032's own, but changed by it.
  'docker-compose.yml',
  '.env.example',
  'deploy/nginx/README.md',
  // The download proxy on beta and production (T037).
  'deploy/nginx/common/download-site.conf',
  'deploy/nginx/common/download-proxy.conf',
  'deploy/render-service',
  // Spec 035, the release pipeline (T001), and every file it adds: each task
  // names here the files it adds outside the folders above.
  // deploy/graphdb is not scanned: its files name generic system paths this
  // list does not hold. Nor are e2e/release's existing specs, which spec 035
  // changes but did not add. Review covers the lines it changes in both.
  'specs/035-release-pipeline',
  'deploy/release',
  'tools/load-test',
  'deploy/nginx/candidate.conf',
  // The ports as settings (T003).
  'deploy/compose-ports.yml',
  'deploy/compose-ports.spec.ts',
  // The release manifest (T006).
  'tools/release-check/manifest.ts',
  'tools/release-check/manifest.spec.ts',
  // The smoke tests (T007).
  'tools/release-check/smoke.ts',
  'tools/release-check/smoke.spec.ts',
  // dev's nginx (T013).
  'deploy/nginx/candidate.spec.ts',
  'deploy/nginx/common/gsa-automation-exemption.conf',
  // The release checks against real data (T024).
  'e2e/release/database-agreement.spec.ts',
  // A DOI new in this release (T027).
  'e2e/release/new-doi.spec.ts',
  // The release line the ToC and the DOI listing show (T025).
  'projects/website-angular/src/app/reactome-components/release-line',
  // The other deployments' nginx, and what they include, beside release.conf
  // and candidate.conf (review of 17 Dec 2026), and the workflows that build
  // and publish what the servers run.
  'deploy/nginx/dev.conf',
  'deploy/nginx/production.conf',
  'deploy/nginx/local.conf',
  'deploy/nginx/common/logs.conf',
  'deploy/nginx/common/mcp-automation-exemption.conf',
  '.github',
];

/**
 * Entries above that their tasks have not added yet (spec 035). A path that is
 * not there is scanned as nothing, so a mistyped entry would pass unseen:
 * every entry must exist unless it is listed here, and one listed here must
 * not, so the task that adds it takes it off. A file added under another name
 * than its entry's is not caught here: T049 checked every file the spec's
 * commits added against the list. What is left is the load test, deferred with
 * User Story 4, whose task takes it off.
 */
const NOT_YET = ['tools/load-test'];

const HOSTS = [
  'release.reactome.org',
  'download.reactome.org',
  'beta.reactome.org',
  'reactome.org',
  'www.reactome.org',
  'dev.reactome.org',
  '-challenge.dev.reactome.org', // _acme-challenge.dev.reactome.org, as the regex reads it
  'host.docker.internal',
  'public.ecr.aws',
  // GitHub, and its no-reply address for a workflow's commits.
  'github.com',
  'users.noreply.github.com',
  // Microsoft's public registry, Playwright's images.
  'mcr.microsoft.com',
];
const ADDRESSES = [
  /^127\.0\.0\.1$/,
  /^0\.0\.0\.0$/,
  /^203\.0\.113\.\d+$/,
  // The public resolvers nginx asks for the download site's addresses.
  /^1\.1\.1\.1$/,
  /^8\.8\.8\.8$/,
  // Docker's own resolver inside a container's network (local.conf).
  /^127\.0\.0\.11$/,
];
const PATHS = [
  '/etc/nginx/',
  '/etc/letsencrypt',
  '/etc/ssl/cloudflare',
  // The image's CA bundle.
  '/etc/ssl/certs/ca-certificates.crt',
  '/var/www/certbot',
  // nginx's two log folders inside its container, /var/log/reactome and
  // /var/log/reactome-guest-ip (common/logs.conf, T040).
  '/var/log/reactome',
  '/run/php',
  '/run/secrets/',
  '/srv/wiki',
  // Inside the containers.
  '/srv/REVISION',
  '/var/lib/neo4j/',
  '/data/diagram',
  '/data/expression',
  // content-node's two folders for the interactor operations (spec 033 T006).
  '/data/psicquic-cache',
  '/data/custom-interactors',
  // content-node's ORCID claim log folder (spec 031).
  '/data/orcid-claims',
  // The guide's second content-node's token store, for the comparison (§10.2).
  '/data/parity',
  // Today's Java AnalysisService's analysis data, inside its container (spec 040 T005a).
  '/data/analysis.bin',
  // The Node AnalysisService's flat data file, inside its container (spec 040 T029).
  '/data/analysis.flat',
  '/etc/nginx-reactome',
  '/etc/cron.d/certbot',
  '/root/.cache/ms-playwright',
  '/home/node/.cache/ms-playwright',
  // Where deploy/release/README.md installs the deploy script (spec 035 T008): a
  // place this repository chooses, the same on every server, not one a server has.
  '/opt/reactome-deploy-release/',
  // Beta's defaults in docker-compose.yml, a user's own files, named by any checkout.
  '~/.content-node.env',
  '~/.reactome/',
  '~/render-cache',
  '~/render-service.log',
];

/**
 * Allowed only as they are, not as the start of a longer path: the system's own
 * folders, which the deploy script's fixed PATH names, would otherwise let any
 * server's tool under them through (spec 035 T008).
 */
const EXACT_PATHS = [
  '/usr/local/sbin',
  '/usr/local/bin',
  '/usr/sbin',
  '/usr/bin',
  '/usr/bin/git',
  // A script's interpreter line.
  '/usr/bin/env',
  // The deploy script's folder, and its sudo line (deploy/release/README.md, T010).
  '/opt/reactome-deploy-release',
  '/etc/sudoers.d/reactome-deploy-release',
];

function files(path: string): string[] {
  const full = join(ROOT, path);
  if (!existsSync(full)) return [];
  if (!statSync(full).isDirectory()) return [full];
  return readdirSync(full).flatMap((name) => files(join(path, name)));
}

/** What in `text` is not public: host names, addresses and absolute paths. */
function unlisted(text: string): string[] {
  const hosts = [
    ...text.matchAll(
      /\b(?:[a-z0-9-]+\.)+(?:org|com|net|io|ca|uk|edu|aws|internal|local|lan|example)\b/gi
    ),
  ]
    .map(([host]) => host.toLowerCase())
    .filter((host) => !HOSTS.includes(host) && !/(^|\.)example$/.test(host));
  const addresses = [...text.matchAll(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g)]
    .map(([address]) => address)
    .filter((address) => !ADDRESSES.some((allowed) => allowed.test(address)));
  const paths = [
    ...text.matchAll(
      /(?:^|[^\w.~-])(\/(?:usr|opt|home|srv|var|etc|run|mnt|data|tmp|root|nfs|net|scratch|media)\/[\w./-]*|~\/[\w./-]+)/g
    ),
  ]
    .map(([, path = '']) => path)
    .filter(
      (path) => !EXACT_PATHS.includes(path) && !PATHS.some((allowed) => path.startsWith(allowed))
    );
  return [...new Set([...hosts, ...addresses, ...paths])];
}

describe('what specs 032 and 035 add is public', () => {
  const scanned = SCANNED.flatMap(files).filter((file) => !file.endsWith('public.spec.ts'));

  it('scans the guide and the spec', () => {
    expect(scanned.length).toBeGreaterThan(5);
  });

  it('scans what is there, and lists what is still to come', () => {
    const there = (path: string) => existsSync(join(ROOT, path));
    expect(SCANNED.filter((path) => !there(path) && !NOT_YET.includes(path))).toEqual([]);
    expect(NOT_YET.filter(there)).toEqual([]);
    expect(NOT_YET.filter((path) => !SCANNED.includes(path))).toEqual([]);
  });

  it('names no host, address or path of a server', () => {
    const found = scanned.flatMap((file) =>
      unlisted(readFileSync(file, 'utf8')).map((what) => `${relative(ROOT, file)}: ${what}`)
    );
    expect(found).toEqual([]);
  });

  it('sees one when one is there', () => {
    // Made-up details, of each kind the check reads.
    expect(
      unlisted(
        'proxy to build.internal at 10.1.2.3, files in /usr/local/somewhere/download/99, ' +
          'logs in /home/someone/x, and wiki.example at 127.0.0.1 under /etc/nginx/site-local, ' +
          'or Build.Internal, ~/next-step.sh and /nfs/somewhere/x, ' +
          'PATH=/usr/sbin:/usr/bin:/usr/local/bin/sync-tool:/usr/binaries, ' +
          '/opt/reactome-deploy-release-old and /etc/sudoers.d/reactome-deploy-release.bak'
      )
    ).toEqual([
      'build.internal',
      '10.1.2.3',
      '/usr/local/somewhere/download/99',
      '/home/someone/x',
      '~/next-step.sh',
      '/nfs/somewhere/x',
      '/usr/local/bin/sync-tool',
      '/usr/binaries',
      '/opt/reactome-deploy-release-old',
      '/etc/sudoers.d/reactome-deploy-release.bak',
    ]);
  });
});
