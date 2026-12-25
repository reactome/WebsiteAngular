// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Today's Java AnalysisService as compose runs it (spec 040 T005a, spec 010
 * T037): where it listens, what it reads and keeps, and the commits it is
 * built from. Read from `docker compose config` itself, as
 * deploy/compose-ports.spec.ts reads the ports, so a default compose reads
 * differently from how it looks is still caught.
 */
const ROOT = join(__dirname, '../..');
const PROFILE = 'analysis-candidate';
const SERVICE = 'analysis-java';

/** The build arguments, each the commit of the repository it names. */
const COMMITS = {
  REACTOME_PARENT_COMMIT: 'reactome-parent',
  GRAPH_CORE_COMMIT: 'graph-core',
  ANALYSIS_CORE_COMMIT: 'analysis-core',
  ANALYSIS_REPORT_COMMIT: 'analysis-report',
  ANALYSIS_SERVICE_COMMIT: 'analysis-service',
} as const;
type Commit = keyof typeof COMMITS;
const ARGS = Object.keys(COMMITS) as Commit[];

interface Service {
  profiles?: string[];
  image?: string;
  restart?: string;
  user?: string;
  network_mode?: string;
  ports?: { host_ip?: string; published?: string; target?: number }[];
  environment?: Record<string, string | null>;
  healthcheck?: { test?: string[] };
  build?: { dockerfile?: string; args?: Record<string, string> };
  volumes?: {
    type: string;
    source?: string;
    target: string;
    read_only?: boolean;
    bind?: { create_host_path?: boolean };
  }[];
  tmpfs?: string[];
  mem_limit?: string;
}
interface Config {
  services: Record<string, Service>;
  volumes?: Record<string, unknown>;
}

const scratch = mkdtempSync(join(tmpdir(), 'analysis-compose-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** `docker compose config` with only `settings`: no `.env`, nothing from this shell. */
function config(settings: Record<string, string> = {}, profiles: string[] = [PROFILE]): Config {
  const envFile = join(scratch, `${Object.keys(settings).length}-${profiles.length}.env`);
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

const serverXml = readFileSync(join(__dirname, 'server.xml'), 'utf8');
const startScript = readFileSync(join(__dirname, 'start.sh'), 'utf8');
const dockerfile = readFileSync(join(__dirname, 'Dockerfile'), 'utf8');

/**
 * Everything that would make the service reachable beyond the host's
 * loopback, as compose and Tomcat's server.xml read: a published port (in the
 * host's network compose ignores it, off it the port would be the service's
 * door), a network other than the host's (Tomcat's own 127.0.0.1 would then be
 * the container's, and nothing on the host could reach it but through a
 * published port), and any connector or shutdown port that is not on
 * loopback. Comments are not configuration.
 */
function beyondLoopback(service: Service, xml: string): string[] {
  const wrong: string[] = [];
  for (const port of service.ports ?? [])
    wrong.push(`publishes ${port.host_ip ?? '0.0.0.0'}:${port.published} to ${port.target}`);
  if (service.network_mode !== 'host')
    wrong.push(`network ${service.network_mode ?? 'default'}, not the host's`);
  const live = xml.replace(/<!--[\s\S]*?-->/g, '');
  const connectors = [...live.matchAll(/<Connector\b[^>]*>/g)].map(([tag]) => tag);
  if (connectors.length === 0) wrong.push('no connector');
  for (const tag of connectors) {
    const address = /\baddress="([^"]*)"/.exec(tag)?.[1];
    if (address !== '127.0.0.1') wrong.push(`connector on ${address ?? 'every address'}`);
  }
  const shutdown = /<Server\b[^>]*\bport="([^"]*)"/.exec(live)?.[1];
  if (shutdown !== '-1') wrong.push(`shutdown port ${shutdown ?? '8005'}`);
  return wrong;
}

const service = config().services[SERVICE] ?? {};

describe('today’s Java AnalysisService in compose', () => {
  it('starts only under the analysis-candidate profile', () => {
    expect(service.profiles).toEqual([PROFILE]);
    expect(Object.keys(config({}, []).services)).not.toContain(SERVICE);
  });

  it('is reached on the host’s loopback only', () => {
    expect(beyondLoopback(service, serverXml)).toEqual([]);
  });

  it('listens where its health check and its callers look', () => {
    const port = service.environment?.['ANALYSIS_PORT'];
    expect(port).toBe('4380');
    expect(/port="\$\{analysis\.port\}"/.test(serverXml)).toBe(true);
    expect(startScript).toMatch(/-Danalysis\.port=\$\{ANALYSIS_PORT:\?/);
    expect(service.healthcheck?.test?.at(-1)).toBe(
      `http://127.0.0.1:${port}/AnalysisService/database/version`
    );
    const moved = config({ ANALYSIS_JAVA_PORT: '4381' }).services[SERVICE];
    expect(moved?.environment?.['ANALYSIS_PORT']).toBe('4381');
    expect(moved?.healthcheck?.test?.at(-1)).toMatch(/^http:\/\/127\.0\.0\.1:4381\//);
  });

  it('sees a published port, another network, and a connector or shutdown port off loopback', () => {
    expect(
      beyondLoopback(
        { ...service, ports: [{ host_ip: '0.0.0.0', published: '4380', target: 4380 }] },
        serverXml
      )
    ).toEqual(['publishes 0.0.0.0:4380 to 4380']);
    expect(beyondLoopback({ ...service, network_mode: 'bridge' }, serverXml)).toEqual([
      "network bridge, not the host's",
    ]);
    expect(
      beyondLoopback(service, serverXml.replace('address="127.0.0.1"', 'address="0.0.0.0"'))
    ).toEqual(['connector on 0.0.0.0']);
    expect(beyondLoopback(service, serverXml.replace('address="127.0.0.1" ', ''))).toEqual([
      'connector on every address',
    ]);
    expect(
      beyondLoopback(
        service,
        serverXml.replace('</Service>', '<Connector port="8009" protocol="AJP/1.3" /></Service>')
      )
    ).toEqual(['connector on every address']);
    expect(beyondLoopback(service, serverXml.replace('port="-1"', 'port="8005"'))).toEqual([
      'shutdown port 8005',
    ]);
  });

  it('reads the release’s data read-only, and will not start without it', () => {
    const at = (target: string) => service.volumes?.find((volume) => volume.target === target);
    expect(at('/data/analysis.bin')).toMatchObject({ type: 'bind', read_only: true });
    // A missing file is an error, not a directory compose makes in its place.
    expect(at('/data/analysis.bin')?.bind?.create_host_path ?? false).toBe(false);
    expect(
      config({ ANALYSIS_BIN: '/release/analysis.bin' }).services[SERVICE]?.volumes?.find(
        (volume) => volume.target === '/data/analysis.bin'
      )?.source
    ).toBe('/release/analysis.bin');
    expect(at('/files')).toMatchObject({ type: 'bind', read_only: true });
    expect(at('/run/secrets/content-node.env')).toMatchObject({ type: 'bind', read_only: true });
    expect(service.environment?.['PDF_EXPORT_ENV_FILE']).toBe('/run/secrets/content-node.env');
    expect(service.environment?.['ANALYSIS_DATA_FILE']).toBe('/data/analysis.bin');
  });

  it('keeps its tokens in a volume of its own, and its exports in memory', () => {
    const tokens = service.volumes?.find((volume) => volume.target === '/tokens');
    expect(tokens).toMatchObject({ type: 'volume', source: 'analysis-java-tokens' });
    expect(Object.keys(config().volumes ?? {})).toContain('analysis-java-tokens');
    expect(service.environment?.['ANALYSIS_DATA_TMP']).toBe('/tokens');
    expect(service.tmpfs?.some((mount) => mount.startsWith('/export:'))).toBe(true);
    expect(service.environment?.['ANALYSIS_EXPORT_TEMP_FOLDER']).toBe('/export');
  });

  it('keeps its heap within its limit, as given at run time', () => {
    const gib = (text: string) => {
      const [, size = '', unit = ''] = /^(\d+)([gm]?)$/i.exec(text) ?? [];
      return Number(size) / (unit.toLowerCase() === 'g' ? 1 : unit ? 1024 : 1024 ** 3);
    };
    const within = (read: Service | undefined) => {
      const options = read?.environment?.['ANALYSIS_JAVA_OPTS'] ?? '';
      const heap = /-Xmx(\d+[gm])\b/i.exec(options)?.[1];
      expect(heap, options).toBeDefined();
      return [gib(heap ?? ''), gib(read?.mem_limit ?? '')] as const;
    };
    const [heap, limit] = within(service);
    expect([heap, limit]).toEqual([3, 4]);
    // The slot's settings (spec 040 research R9) pass through unchanged.
    const slot = config({
      ANALYSIS_JAVA_OPTS: '-Xms6g -Xmx6g -XX:+UseG1GC',
      ANALYSIS_JAVA_MEM_LIMIT: '8g',
    }).services[SERVICE];
    expect(slot?.environment?.['ANALYSIS_JAVA_OPTS']).toBe('-Xms6g -Xmx6g -XX:+UseG1GC');
    expect(within(slot)).toEqual([6, 8]);
  });

  it('is built here, never pulled or pushed, and never restarted on its own', () => {
    expect(service.build?.dockerfile).toBe('deploy/analysis/Dockerfile');
    expect(service.image).toBeUndefined();
    expect(service.restart ?? 'no').toBe('no');
  });

  // Never root (spec 010 T036): the image's own user is nobody, and the user
  // compose gives it (the host's, for the files it shares) is not root either.
  it('never runs as root', () => {
    const runtime = dockerfile.split(/^FROM /m)[2] ?? '';
    expect([...runtime.matchAll(/^USER (\S+)/gm)].map(([, user]) => user).at(-1)).toBe('nobody');
    expect(service.user === undefined || !/^(0|root)(:|$)/.test(service.user)).toBe(true);
  });

  it('passes each commit it is given to the build, and the Dockerfile’s default otherwise', () => {
    const given = Object.fromEntries(ARGS.map((arg, i) => [arg, String(i).repeat(40)]));
    expect(config(given).services[SERVICE]?.build?.args).toEqual(given);
    expect(service.build?.args ?? {}).toEqual({});
  });
});

/**
 * The Dockerfile's build arguments, each carried from the global default
 * into both stages: fetched in the build, and named in the image's labels.
 * An argument a stage does not declare again is empty there (Docker's scope
 * rule), so a stage that fetched or labelled it would do so quietly with
 * nothing. deploy/analysis/check.sh holds the built image's labels to what it
 * fetched.
 */
describe('the image’s build arguments', () => {
  const stages = dockerfile.split(/^FROM /m);
  const [global = '', build = '', runtime = ''] = stages;

  it('has the two stages, the build and the runtime', () => {
    expect(stages).toHaveLength(3);
    expect(build).toMatch(/^maven:\S+-eclipse-temurin-11 AS build$/m);
    expect(runtime).toMatch(/^tomcat:\S+-jre11-\S+$/m);
  });

  it.each(ARGS)('%s: a full commit by default, fetched and labelled', (arg) => {
    expect(global).toMatch(new RegExp(`^ARG ${arg}=[0-9a-f]{40}$`, 'm'));
    expect(build).toMatch(new RegExp(`^ARG ${arg}$`, 'm'));
    expect(build).toMatch(new RegExp(`fetch ${COMMITS[arg]} "\\$${arg}";`));
    expect(runtime).toMatch(new RegExp(`^ARG ${arg}$`, 'm'));
    expect(runtime).toMatch(
      new RegExp(`org\\.reactome\\.analysis\\.${COMMITS[arg]}=\\$${arg}(?: \\\\)?$`, 'm')
    );
  });

  it('takes its defaults from deploy/java/PINS.md', () => {
    const pins = readFileSync(join(ROOT, 'deploy/java/PINS.md'), 'utf8');
    const section = pins.slice(pins.indexOf('## The AnalysisService'));
    for (const arg of ARGS) {
      const commit = new RegExp(`^ARG ${arg}=([0-9a-f]{40})$`, 'm').exec(global)?.[1] ?? '';
      expect(section, arg).toMatch(
        new RegExp(`\\| \`reactome/${COMMITS[arg]}\` +\\| \`${commit}\``)
      );
    }
  });
});
