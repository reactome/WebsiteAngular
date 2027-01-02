// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { settings } from '../../tools/analysis-node/settings.ts';

/**
 * The Node AnalysisService and its own gateway as compose runs them (spec 040
 * T029, research R11): in the candidate slot only, on the host's loopback
 * only, never as root, the release's data file read-only. Read from `docker
 * compose config` itself, as deploy/analysis/compose.spec.ts reads
 * analysis-java, so a default compose reads differently from how it looks is
 * still caught.
 */
const ROOT = join(__dirname, '../..');
const PROFILE = 'analysis-candidate';
const NODE = 'analysis-node';
const GATEWAY = 'analysis-node-gateway';

interface Service {
  profiles?: string[];
  user?: string;
  network_mode?: string;
  ports?: { host_ip?: string; published?: string; target?: number }[];
  environment?: Record<string, string | null>;
  healthcheck?: { test?: string[] };
  build?: { dockerfile?: string };
  volumes?: {
    type: string;
    source?: string;
    target: string;
    read_only?: boolean;
  }[];
}
interface Config {
  services: Record<string, Service>;
}

const scratch = mkdtempSync(join(tmpdir(), 'analysis-node-compose-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let configs = 0;
/** `docker compose config` with only `settings`: no `.env`, nothing from this shell. */
function config(settings: Record<string, string> = {}, profiles: string[] = [PROFILE]): Config {
  const envFile = join(scratch, `${configs++}.env`);
  writeFileSync(
    envFile,
    Object.entries(settings)
      .map(([key, value]) => `${key}=${value}\n`)
      .join('')
  );
  const json = execFileSync(
    'docker',
    [
      'compose',
      '--project-directory',
      ROOT,
      '--env-file',
      envFile,
      ...profiles.flatMap((profile) => ['--profile', profile]),
      'config',
      '--format',
      'json',
    ],
    {
      cwd: ROOT,
      env: { PATH: process.env['PATH'], HOME: process.env['HOME'] },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  return JSON.parse(json) as Config;
}

const dockerfile = (name: string) =>
  readFileSync(join(ROOT, 'deploy', name, 'Dockerfile'), 'utf8').replace(/^#.*$/gm, '');
/** The value a Dockerfile's ENV gives a name, or undefined. */
const env = (file: string, name: string) => new RegExp(`^ENV ${name}=(\\S+)$`, 'm').exec(file)?.[1];
/** The image's user: the last USER of its last stage. */
const imageUser = (file: string) =>
  [...(file.split(/^FROM /m).at(-1) ?? '').matchAll(/^USER (\S+)$/gm)].map(([, u]) => u).at(-1);

/**
 * A service's block of docker-compose.yml, to the next service: what `config`
 * cannot show, as it writes `create_host_path: false` as nothing at all.
 */
function block(name: string) {
  const compose = readFileSync(join(ROOT, 'docker-compose.yml'), 'utf8');
  const start = compose.indexOf(`\n  ${name}:\n`);
  const next = /\n {2}[a-z][a-z-]*:\n/g;
  next.lastIndex = start + 1;
  return start === -1 ? '' : compose.slice(start, next.exec(compose)?.index ?? compose.length);
}

const NODE_IMAGE = dockerfile('analysis-node');
const GATEWAY_IMAGE = dockerfile('analysis-gateway');
const services = config().services;
const node = services[NODE] ?? {};
const gateway = services[GATEWAY] ?? {};

/**
 * Everything that would make a service reachable beyond the host's loopback:
 * a published port; a network other than the host's (its own 127.0.0.1 would
 * then be the container's, and only a published port would reach it); the
 * address it listens on, from the image or compose, not 127.0.0.1.
 */
function beyondLoopback(service: Service, image: string, hostSetting: string): string[] {
  const wrong: string[] = [];
  for (const port of service.ports ?? [])
    wrong.push(`publishes ${port.host_ip ?? '0.0.0.0'}:${port.published} to ${port.target}`);
  if (service.network_mode !== 'host')
    wrong.push(`network ${service.network_mode ?? 'default'}, not the host's`);
  const host = service.environment?.[hostSetting] ?? env(image, hostSetting);
  if (host !== '127.0.0.1') wrong.push(`listens on ${host ?? 'every address'}`);
  return wrong;
}

/** Root, by the user compose gives it or, with none, by the image's. */
const asRoot = (service: Service, image: string) =>
  /^(0|root)(:|$)/.test(service.user ?? imageUser(image) ?? 'root');

describe('the Node AnalysisService and its gateway in compose', () => {
  it('start only under the analysis-candidate profile', () => {
    expect(node.profiles).toEqual([PROFILE]);
    expect(gateway.profiles).toEqual([PROFILE]);
    const without = Object.keys(config({}, []).services);
    expect(without).not.toContain(NODE);
    expect(without).not.toContain(GATEWAY);
  });

  it('are reached on the host’s loopback only', () => {
    expect(beyondLoopback(node, NODE_IMAGE, 'ANALYSIS_NODE_HOST')).toEqual([]);
    expect(beyondLoopback(gateway, GATEWAY_IMAGE, 'GATEWAY_HOST')).toEqual([]);
  });

  it('sees a published port, another network, and an address off loopback', () => {
    expect(
      beyondLoopback(
        { ...node, ports: [{ host_ip: '0.0.0.0', published: '4385', target: 4385 }] },
        NODE_IMAGE,
        'ANALYSIS_NODE_HOST'
      )
    ).toEqual(['publishes 0.0.0.0:4385 to 4385']);
    expect(
      beyondLoopback({ ...gateway, network_mode: 'bridge' }, GATEWAY_IMAGE, 'GATEWAY_HOST')
    ).toEqual(["network bridge, not the host's"]);
    expect(
      beyondLoopback(
        { ...node, environment: { ...node.environment, ANALYSIS_NODE_HOST: '0.0.0.0' } },
        NODE_IMAGE,
        'ANALYSIS_NODE_HOST'
      )
    ).toEqual(['listens on 0.0.0.0']);
    expect(
      beyondLoopback(
        node,
        NODE_IMAGE.replace(/^ENV ANALYSIS_NODE_HOST=.*$/m, ''),
        'ANALYSIS_NODE_HOST'
      )
    ).toEqual(['listens on every address']);
  });

  it('never run as root', () => {
    expect(imageUser(NODE_IMAGE)).toBe('node');
    expect(asRoot(node, NODE_IMAGE)).toBe(false);
    expect(asRoot(gateway, GATEWAY_IMAGE)).toBe(false);
    // Seen failing: root given by compose, or by an image with no USER.
    expect(asRoot({ ...node, user: '0:0' }, NODE_IMAGE)).toBe(true);
    expect(asRoot(node, NODE_IMAGE.replace(/^USER node$/m, ''))).toBe(true);
  });

  it('reads the release’s data file read-only, and will not start without it', () => {
    const data = node.volumes?.find((volume) => volume.target === '/data/analysis.flat');
    expect(data).toMatchObject({ type: 'bind', read_only: true });
    // A missing file is an error, not a directory compose makes in its place.
    expect(block(NODE)).toMatch(/^ {10}create_host_path: false$/m);
    expect(node.environment?.['ANALYSIS_DATA_FILE']).toBe('/data/analysis.flat');
    expect(env(NODE_IMAGE, 'ANALYSIS_DATA_FILE')).toBe('/data/analysis.flat');
    expect(
      config({ ANALYSIS_FLAT: '/release/analysis_v100.flat' }).services[NODE]?.volumes?.find(
        (volume) => volume.target === '/data/analysis.flat'
      )?.source
    ).toBe('/release/analysis_v100.flat');
    // Every other mount is read-only too, but the results folder.
    expect(node.volumes?.filter((volume) => !volume.read_only).map((v) => v.target)).toEqual([
      '/tokens',
    ]);
  });

  it('keeps its results in a volume of its own, which the image gives its user', () => {
    const tokens = node.volumes?.find((volume) => volume.target === '/tokens');
    expect(tokens).toMatchObject({ type: 'volume', source: 'analysis-node-tokens' });
    expect(tokens?.source).not.toBe('analysis-java-tokens');
    expect(node.environment?.['ANALYSIS_RESULTS_FOLDER']).toBe('/tokens');
    // compose names it; the image sets no default, as settings.ts has none.
    expect(env(NODE_IMAGE, 'ANALYSIS_RESULTS_FOLDER')).toBeUndefined();
    expect(NODE_IMAGE).toMatch(/^RUN mkdir \/tokens && chown node:node \/tokens$/m);
    // The bound unset is the service's default (settings.ts); the slot may set it.
    expect(node.environment?.['ANALYSIS_RESULTS_BOUND']).toBe('');
    expect(
      config({ ANALYSIS_NODE_RESULTS_BOUND: '1000000' }).services[NODE]?.environment?.[
        'ANALYSIS_RESULTS_BOUND'
      ]
    ).toBe('1000000');
  });

  it('fetches only public addresses unless a test run names its fixture (T040)', () => {
    expect(node.environment?.['ANALYSIS_FETCH_ALLOWLIST']).toBe('');
    expect(env(NODE_IMAGE, 'ANALYSIS_FETCH_ALLOWLIST')).toBeUndefined();
    expect(
      config({ ANALYSIS_NODE_FETCH_ALLOWLIST: '127.0.0.1:4391' }).services[NODE]?.environment?.[
        'ANALYSIS_FETCH_ALLOWLIST'
      ]
    ).toBe('127.0.0.1:4391');
    // The rate and the fetches at once by client: the service's defaults unless a run raises them.
    for (const [name, slot] of [
      ['ANALYSIS_FETCH_RATE_PER_MINUTE', 'ANALYSIS_NODE_FETCH_RATE_PER_MINUTE'],
      ['ANALYSIS_FETCHES_AT_ONCE_PER_CLIENT', 'ANALYSIS_NODE_FETCHES_AT_ONCE_PER_CLIENT'],
    ] as const) {
      expect(node.environment?.[name]).toBe('');
      expect(config({ [slot]: '1000' }).services[NODE]?.environment?.[name]).toBe('1000');
    }
  });

  it('keeps the fetches by address at once below the gateway’s analyses at once (T040)', () => {
    // So that fetches cannot hold every analysis's place (the periodic review of 2 Jan 2027):
    // the service's own default below the gateway's, and a slot of its own (nothing links the
    // two: lowering ANALYSIS_LIMIT, lower ANALYSIS_NODE_FETCHES_AT_ONCE with it).
    delete process.env['ANALYSIS_FETCHES_AT_ONCE'];
    expect(node.environment?.['ANALYSIS_FETCHES_AT_ONCE']).toBe('');
    expect(settings.fetchesAtOnce()).toBeLessThan(Number(gateway.environment?.['ANALYSIS_LIMIT']));
    const lowered = config({ ANALYSIS_LIMIT: '2', ANALYSIS_NODE_FETCHES_AT_ONCE: '1' }).services;
    expect(lowered[NODE]?.environment?.['ANALYSIS_FETCHES_AT_ONCE']).toBe('1');
    expect(lowered[GATEWAY]?.environment?.['ANALYSIS_LIMIT']).toBe('2');
  });

  it('dates and reads tokens in the zone the Java AnalysisService did (T033c)', () => {
    // The last stage's last TZ, the one Docker applies, in an ENV of its own or a
    // line of a longer one.
    const zone = (file: string) =>
      [...(file.split(/^FROM /m).at(-1) ?? '').matchAll(/^(?:ENV +| +)TZ=([^\s\\]+)/gm)]
        .map(([, z]) => z)
        .at(-1);
    expect(zone(dockerfile('analysis'))).toBe('UTC');
    expect(zone(NODE_IMAGE)).toBe(zone(dockerfile('analysis')));
    // Nor does compose set another in its place, nor the JVM's own setting
    // (-Duser.timezone, which Java reads over TZ) anywhere the repository starts it.
    expect(node.environment?.['TZ']).toBeUndefined();
    for (const file of [
      'deploy/analysis/Dockerfile',
      'deploy/analysis/start.sh',
      'docker-compose.yml',
    ])
      expect(readFileSync(join(ROOT, file), 'utf8')).not.toMatch(/user\.timezone/);
  });

  it('is given the release only when one is set', () => {
    expect(node.environment?.['ANALYSIS_RELEASE']).toBe('');
    expect(config({ ANALYSIS_RELEASE: '100' }).services[NODE]?.environment).toMatchObject({
      ANALYSIS_RELEASE: '100',
    });
  });

  it('listens where its health check and its gateway look, moved together', () => {
    const port = node.environment?.['ANALYSIS_NODE_PORT'];
    expect(port).toBe(env(NODE_IMAGE, 'ANALYSIS_NODE_PORT'));
    expect(node.healthcheck?.test?.at(-1)).toBe(`http://127.0.0.1:${port}/health`);
    expect(gateway.environment?.['ANALYSIS_UPSTREAM']).toBe(`http://127.0.0.1:${port}`);
    const moved = config({ ANALYSIS_NODE_PORT: '4386' }).services;
    expect(moved[NODE]?.environment?.['ANALYSIS_NODE_PORT']).toBe('4386');
    expect(moved[NODE]?.healthcheck?.test?.at(-1)).toBe('http://127.0.0.1:4386/health');
    expect(moved[GATEWAY]?.environment?.['ANALYSIS_UPSTREAM']).toBe('http://127.0.0.1:4386');
  });

  it('gives the gateway a port of its own, beside the site’s gateway', () => {
    const own = gateway.environment?.['GATEWAY_PORT'];
    expect(own).toMatch(/^\d+$/);
    // The site's gateway takes its image's port.
    expect(services['analysis-gateway']?.environment?.['GATEWAY_PORT']).toBeUndefined();
    expect(own).not.toBe(env(GATEWAY_IMAGE, 'GATEWAY_PORT'));
  });

  it('gives the gateway the candidate’s secret, never the site’s', () => {
    const secret = (read: Service | undefined) =>
      read?.volumes?.find((volume) => volume.target === '/run/secrets/answer.env');
    expect(secret(gateway)).toMatchObject({ type: 'bind', read_only: true });
    expect(block(GATEWAY)).toMatch(/^ {10}create_host_path: false$/m);
    // Not the site's file by default either: the two defaults, as compose
    // expands them, are different files (the review of #1547).
    expect(secret(gateway)?.source).toBeDefined();
    expect(secret(gateway)?.source).not.toBe(secret(services['analysis-gateway'])?.source);
    // Nor the site's secret by the environment, which the gateway reads before
    // any file (human-pass.ts: ANSWER_IDENTITY_SECRET first).
    expect(Object.keys(gateway.environment ?? {}).filter((name) => /^ANSWER_/.test(name))).toEqual(
      []
    );
    // The site's file, named for the site's gateway, does not reach this one.
    const site = config({ ANSWER_ENV_FILE: '/site/answer.env' }).services;
    expect(secret(site['analysis-gateway'])?.source).toBe('/site/answer.env');
    expect(secret(site[GATEWAY])?.source).not.toBe('/site/answer.env');
    expect(
      secret(config({ ANALYSIS_CANDIDATE_SECRET_FILE: '/slot/secret.env' }).services[GATEWAY])
        ?.source
    ).toBe('/slot/secret.env');
  });

  it('keeps the site’s gateway’s limits, and is built from its image', () => {
    const site = services['analysis-gateway'] ?? {};
    for (const name of ['ANALYSIS_LIMIT', 'QUEUE_LENGTH', 'PER_CLIENT', 'MAX_WAIT_MS'])
      expect(gateway.environment?.[name], name).toBe(site.environment?.[name]);
    expect(gateway.build?.dockerfile).toBe('deploy/analysis-gateway/Dockerfile');
    expect(node.build?.dockerfile).toBe('deploy/analysis-node/Dockerfile');
  });
});
