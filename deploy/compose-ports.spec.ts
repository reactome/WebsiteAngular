// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Every port in docker-compose.yml is a setting with today's value as its
 * default (specs/035 T003, research R6). beta keeps today's ports, so its
 * configuration is checked as compose reads it with no `.env`; dev, a second
 * project on the same host, takes the set .env.example's candidate block
 * names, and none of today's may remain there, or the two projects fight for
 * a port that beta already holds.
 *
 * Read from `docker compose config` itself, not from the file's text, so a
 * default compose reads differently from how it looks is still caught.
 */
const ROOT = join(__dirname, '..');

/** Today's ports: beta's, and every single-project host's. */
const TODAY = {
  SITE_PORT: 4200,
  SITE_ADMIN_PORT: 4001,
  RENDER_PORT: 4310,
  MCP_PORT: 4320,
  ANALYSIS_GATEWAY_PORT: 4350,
  JAVA_LIBRARY_PORT: 4360,
  PDF_EXPORT_PORT: 4370,
  CONTENT_NODE_PORT: 4400,
} as const;
type Setting = keyof typeof TODAY;
const SETTINGS = Object.keys(TODAY) as Setting[];

/**
 * Where each port reaches the host today, as compose reads the file: what is
 * published, what a service in the host's network names on loopback, and what
 * a bridged one names on the host's gateway. A service's ports inside its own
 * container (render's 4310 to the site's development container, MCP's 4320 to
 * the chat) are its own and do not move. Nor do the graph's (7687) and
 * Tomcat's (8080): one of each serves both projects.
 */
const TODAY_REFERENCES = [
  'analysis-gateway ANALYSIS_UPSTREAM 8080',
  'analysis-gateway REPORT_UPSTREAM 4370',
  'app REACTOME_BACKEND 8080',
  'app publishes 4001',
  'app publishes 4200',
  'content-node ANALYSIS_SERVICE 4350',
  'content-node PDF_SERVICE 4370',
  'content-node SBML_SERVICE 4360',
  'graphdb publishes 7687',
  'java-library healthcheck 4360',
  'mcp publishes 4320',
  'pdf-export ANALYSIS_SERVICE 8080',
  'pdf-export NEO4J_URI 7687',
  'pdf-export RENDER_SERVICE 4310',
  'pdf-export healthcheck 4370',
  'render RENDER_BASE 4200',
  'render publishes 4310',
];

/**
 * Where each port reaches the host on a server (spec 032's override), on
 * today's ports: the release server's and production's. The override resets
 * the site's development container (on a server the site is the published
 * image, in the host's network), and puts the render service in the host's
 * network beside it (T041): it publishes nothing, listens on the port its
 * callers name, checks itself there, and draws the site on loopback.
 */
const SERVER_REFERENCES = [
  ...TODAY_REFERENCES.filter(
    (reference) => !reference.startsWith('app ') && reference !== 'render publishes 4310'
  ),
  'render RENDER_PORT 4310',
  'render healthcheck 4310',
].sort();

/**
 * What deploy/compose-ports.yml adds for a project on another set: where the
 * services in the host's network listen, and where they reach the others,
 * which their images otherwise fix at today's ports. The site's is its
 * published image, on a server (the override's `app`).
 */
const OVERLAY: Record<string, Setting> = {
  'app PORT': 'SITE_PORT',
  'app CONTENT_NODE_TARGET': 'CONTENT_NODE_PORT',
  'app ANALYSIS_GATEWAY_TARGET': 'ANALYSIS_GATEWAY_PORT',
  'app RENDER_TARGET': 'RENDER_PORT',
  'app HEALTH_CONTENT_NODE': 'CONTENT_NODE_PORT',
  'app HEALTH_RENDER': 'RENDER_PORT',
  'app HEALTH_MCP': 'MCP_PORT',
  'content-node RENDER_SERVICE_URL': 'RENDER_PORT',
  'analysis-gateway GATEWAY_PORT': 'ANALYSIS_GATEWAY_PORT',
  'content-node CONTENT_NODE_PORT': 'CONTENT_NODE_PORT',
  'java-library SERVER_PORT': 'JAVA_LIBRARY_PORT',
  'pdf-export PORT': 'PDF_EXPORT_PORT',
};

interface Service {
  network_mode?: string;
  networks?: Record<string, { aliases?: string[] } | null>;
  ports?: { published?: string; target?: number }[];
  environment?: Record<string, string | null>;
  healthcheck?: { test?: string[] };
  build?: { context?: string; dockerfile?: string };
}

/** Every port on the host the configuration names, as `<service> <where> <port>`. */
function references(config: Config): string[] {
  const found: string[] = [];
  for (const [name, service] of Object.entries(config.services)) {
    const host = service.network_mode === 'host';
    // On the host's own loopback only from the host's network; from a bridged
    // container, only through the host's gateway.
    const named = host
      ? /(?:\b127\.0\.0\.1|\blocalhost|\[::1\]):(\d+)/g
      : /\bhost\.docker\.internal:(\d+)/g;
    for (const port of service.ports ?? []) found.push(`${name} publishes ${port.published}`);
    for (const [key, value] of Object.entries(service.environment ?? {})) {
      if (value === null) continue;
      if (host && /PORT$/.test(key)) found.push(`${name} ${key} ${value}`);
      for (const [, port] of value.matchAll(named)) found.push(`${name} ${key} ${port}`);
    }
    for (const word of service.healthcheck?.test ?? []) {
      for (const [, port] of word.matchAll(named)) found.push(`${name} healthcheck ${port}`);
    }
  }
  return found.sort();
}

const scratch = mkdtempSync(join(tmpdir(), 'compose-ports-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Config {
  services: Record<string, Service>;
  networks?: Record<string, { name?: string; external?: boolean }>;
}

/** `docker compose config` with only `settings`: no `.env`, nothing from this shell. */
function config(settings: Record<string, string>, files: string[]) {
  const envFile = join(scratch, `${files.length}.env`);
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
      '--profile',
      'graph',
      ...files.flatMap((file) => ['-f', file]),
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

/** The commented `# KEY=value` lines of .env.example, before and after `# candidate ports:`. */
const example = readFileSync(join(ROOT, '.env.example'), 'utf8');
const marker = example.indexOf('\n# candidate ports:\n');
const block = example.slice(marker + 1).split('\n\n')[0] ?? '';
function settingsIn(text: string): Record<string, string> {
  return Object.fromEntries(
    [...text.matchAll(/^# ([A-Z_]+)=(\S+)/gm)].map(([, key = '', value = '']) => [key, value])
  );
}
const listed = settingsIn(example.slice(0, marker));
const candidate = settingsIn(block);

/**
 * The MCP service's place beside the chat (specs/035 T015, research R6), and
 * beta's values, which are the defaults: the chat is beta's.
 */
const MCP = {
  MCP_CHAT_NETWORK: 'reactome_beta',
  MCP_CHAT_NETWORK_EXTERNAL: 'true',
  MCP_CHAT_ALIAS: 'reactome_mcp',
  MCP_REACTOME_BASE_URL: 'https://beta.reactome.org',
} as const;

/**
 * The server's override, as spec 032's contract fixes its shape, so dev's site
 * is the published image it will run, with the settings it requires given
 * placeholders.
 */
function override(): { file: string; settings: Record<string, string> } {
  const contract = readFileSync(
    join(ROOT, 'specs/032-release-server/contracts/compose-override.md'),
    'utf8'
  );
  const yaml = /```yaml\n([\s\S]*?)```/.exec(contract)?.[1] ?? '';
  const file = join(scratch, 'docker-compose.override.yml');
  writeFileSync(file, yaml);
  const answers = join(scratch, 'answer.env');
  const key = join(scratch, 'caller-token.key');
  writeFileSync(answers, '');
  writeFileSync(key, '');
  return {
    file,
    settings: {
      REGISTRY: 'registry.example',
      IMAGE_TAG: '0123456789abcdef0123456789abcdef01234567',
      NGINX_ENV: 'candidate',
      SITE_PROFILE: 'candidate',
      ANSWER_ENV_FILE: answers,
      CALLER_TOKEN_KEY_FILE: key,
    },
  };
}

describe('the ports in docker-compose.yml', () => {
  it('lists every setting in .env.example with today’s value', () => {
    expect(marker).toBeGreaterThan(0);
    const today = Object.fromEntries(SETTINGS.map((name) => [name, String(TODAY[name])]));
    expect(Object.fromEntries(Object.entries(listed).filter(([key]) => key in TODAY))).toEqual(
      today
    );
  });

  it('are today’s with no settings, as beta’s are', () => {
    expect(references(config({}, ['docker-compose.yml']))).toEqual(TODAY_REFERENCES);
  });

  it('gives the candidate a set of its own, none of it today’s', () => {
    const ports = SETTINGS.map((name) => Number(candidate[name]));
    expect(Object.keys(candidate).filter((key) => key !== 'COMPOSE_FILE' && !(key in MCP))).toEqual(
      SETTINGS
    );
    expect(ports.every((port) => Number.isInteger(port) && port > 1024)).toBe(true);
    expect(new Set([...ports, ...Object.values(TODAY)]).size).toBe(ports.length * 2);
  });

  it('are today’s on a server on today’s ports, as the release server’s and production’s are', () => {
    const server = override();
    expect(references(config(server.settings, ['docker-compose.yml', server.file]))).toEqual(
      SERVER_REFERENCES
    );
  });

  it('are the candidate’s set everywhere with it, today’s nowhere', () => {
    expect(candidate['COMPOSE_FILE']).toBe(
      'docker-compose.yml:docker-compose.override.yml:deploy/compose-ports.yml'
    );
    const server = override();
    const settings = { ...server.settings };
    for (const name of SETTINGS) settings[name] = candidate[name] ?? '';
    const found = references(
      config(settings, ['docker-compose.yml', server.file, 'deploy/compose-ports.yml'])
    );

    const moved = (reference: string) => {
      const port = Number(reference.split(' ').at(-1));
      const name = SETTINGS.find((setting) => TODAY[setting] === port);
      return name ? reference.replace(/\d+$/, candidate[name] ?? '') : reference;
    };
    const expected = [
      ...SERVER_REFERENCES.map(moved),
      ...Object.entries(OVERLAY).map(([where, name]) => `${where} ${candidate[name]}`),
    ].sort();
    expect(found).toEqual(expected);
    const today = new Set(Object.values(TODAY).map(String));
    expect(found.filter((reference) => today.has(reference.split(' ').at(-1) ?? ''))).toEqual([]);
  });

  it('sets, for the candidate, every address an image defaults to today’s port', () => {
    // A service's own default (`process.env.X || 'http://127.0.0.1:4310'`) is
    // invisible to compose: unless the candidate's configuration sets X, dev's
    // service reaches beta's. So every loopback address at one of today's ports
    // in the code a service's image runs must be such a default, for a setting
    // the candidate's configuration gives, or be listed below with its reason.
    // Every module under a service's folder, its subfolders too; not its specs or
    // their fixtures.
    const sources = (dir: string) =>
      readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.(ts|js|mjs)$/.test(file) && !/\.spec\./.test(file))
        .filter(
          (file) => !file.split('/').some((part) => part === 'fixtures' || part === 'node_modules')
        )
        .map((file) => `${dir}/${file}`);
    const SOURCES: Record<string, string[]> = {
      // What deploy/site/Dockerfile copies.
      app: [
        'proxy.conf.js',
        ...['serve-prod.js', 'search-answer-proxy.js', 'contact-route.js', 'human-gate.js'].map(
          (file) => `projects/website-angular/src/scripts/${file}`
        ),
        'tools/site-head/sitemap.ts',
      ],
      'content-node': sources('tools/content-node'),
      'analysis-gateway': sources('tools/analysis-gateway'),
    };
    const NOT_DEFAULTS: Record<string, string> = {
      // Command-line tools beside the service, run by hand against a host.
      'tools/content-node/diff.ts': 'a tool',
      'tools/content-node/people-name-check.ts': 'a tool',
      // A function's default, which the service's start (gateway.ts's last
      // lines) always overrides from REPORT_UPSTREAM.
      "tools/analysis-gateway/gateway.ts:  reportUpstream = 'http://127.0.0.1:4370',": 'overridden',
    };
    const today = new Set(Object.values(TODAY).map(String));
    const loopback = /(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)/gi;
    const fromEnv =
      /env(?:\.([A-Z_][A-Z0-9_]*)|\[\s*['"`]([A-Z_][A-Z0-9_]*)['"`]\s*\])\s*(?:\|\||\?\?)\s*['"`](?:https?:\/\/)?(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)/i;
    const defaults: string[] = [];
    const unexplained: string[] = [];
    for (const [service, files] of Object.entries(SOURCES))
      for (const file of files) {
        if (NOT_DEFAULTS[file]) continue;
        for (const line of readFileSync(join(ROOT, file), 'utf8').split('\n')) {
          if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
          if (![...line.matchAll(loopback)].some(([, port]) => today.has(port ?? ''))) continue;
          const [, dotted, quoted] = fromEnv.exec(line) ?? [];
          if (dotted ?? quoted) defaults.push(`${service} ${dotted ?? quoted}`);
          else if (!NOT_DEFAULTS[`${file}:${line}`]) unexplained.push(`${file}: ${line.trim()}`);
        }
      }
    expect(unexplained).toEqual([]);
    expect(defaults.length).toBeGreaterThan(5);
    const server = override();
    const settings = { ...server.settings };
    for (const name of SETTINGS) settings[name] = candidate[name] ?? '';
    const services = config(settings, [
      'docker-compose.yml',
      server.file,
      'deploy/compose-ports.yml',
    ]).services;
    const unset = defaults.filter((where) => {
      const [service = '', key = ''] = where.split(' ');
      return !services[service]?.environment?.[key];
    });
    expect(unset).toEqual([]);
  });

  it('stops a project naming deploy/compose-ports.yml without a port', () => {
    const server = override();
    const settings: Record<string, string> = { ...server.settings };
    for (const name of SETTINGS) settings[name] = candidate[name] ?? '';
    delete settings['CONTENT_NODE_PORT'];
    expect(() =>
      config(settings, ['docker-compose.yml', server.file, 'deploy/compose-ports.yml'])
    ).toThrow(/CONTENT_NODE_PORT must be set/);
  });
});

/**
 * What is wrong with how a server's services reach each other (spec 032 T041).
 * On a server every service the stack reaches on the host listens on the
 * host's loopback: the site image (HOST=127.0.0.1), content-node, the gateway,
 * java-library, pdf-export, and the ports compose publishes. A bridged
 * container's `host.docker.internal` is the bridge's gateway, never that
 * loopback, so an address through it is refused: the render service drawing
 * the site that way failed every figure. And a service in the host's network
 * that listens on 0.0.0.0 is on the host's public interface: an image whose
 * own setting says 0.0.0.0 (right for a bridged container behind a
 * loopback-published port) must be told loopback there.
 */
function serverReach(read: Config, dockerfiles: Record<string, string>): string[] {
  const wrong: string[] = [];
  const loopback = /^(127\.0\.0\.1|localhost|::1)$/;
  for (const [name, service] of Object.entries(read.services)) {
    const words = [
      ...Object.entries(service.environment ?? {}).map(([key, value]) => [key, value ?? '']),
      ...(service.healthcheck?.test ?? []).map((word) => ['healthcheck', word]),
    ];
    if (service.network_mode !== 'host') {
      // Its own loopback is its own: the ports it listens on there are fine.
      const own = new Set([
        ...(service.ports ?? []).map((port) => String(port.target)),
        ...Object.entries(service.environment ?? {})
          .filter(([key]) => /PORT$/.test(key))
          .map(([, value]) => value ?? ''),
      ]);
      for (const [key, value = ''] of words) {
        if (/\bhost\.docker\.internal\b/.test(value))
          wrong.push(`${name} ${key}: ${value} is the bridge's gateway, not the host's loopback`);
        for (const [, port = ''] of value.matchAll(/(?:\b127\.0\.0\.1|\blocalhost|\[::1\]):(\d+)/g))
          if (!own.has(port))
            wrong.push(`${name} ${key}: ${value} is its own loopback, not the host's`);
      }
      continue;
    }
    for (const [key = '', value = ''] of words)
      if (/(^|_)(HOST|BIND_ADDRESS)$/.test(key) && !loopback.test(value))
        wrong.push(`${name} ${key}=${value} listens beyond loopback`);
    const dockerfile = dockerfiles[name];
    if (!dockerfile) continue;
    for (const [, key = ''] of readFileSync(dockerfile, 'utf8').matchAll(
      /\b([A-Z][A-Z0-9_]*)=0\.0\.0\.0\b/g
    ))
      if (!loopback.test(service.environment?.[key] ?? ''))
        wrong.push(`${name} ${key}: its image's 0.0.0.0, not told loopback`);
  }
  return wrong;
}

/**
 * Each service's Dockerfile, as the base file builds it; `app`'s on a server
 * is the site's published image (the override's), from deploy/site.
 */
function dockerfilesOf(read: Config): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [name, service] of Object.entries(read.services)) {
    const { context, dockerfile } = service.build ?? {};
    if (context) files[name] = join(context, dockerfile ?? 'Dockerfile');
  }
  files['app'] = join(ROOT, 'deploy/site/Dockerfile');
  return files;
}

describe('a server’s services reaching each other', () => {
  const dockerfiles = dockerfilesOf(config({}, ['docker-compose.yml']));
  /** The server's configuration, on today's ports or on the candidate's. */
  const serverConfig = (set: 'today' | 'candidate'): Config => {
    const server = override();
    if (set === 'today') return config(server.settings, ['docker-compose.yml', server.file]);
    const settings = { ...server.settings };
    for (const name of SETTINGS) settings[name] = candidate[name] ?? '';
    return config(settings, ['docker-compose.yml', server.file, 'deploy/compose-ports.yml']);
  };

  it('reads each image’s Dockerfile', () => {
    expect(Object.keys(dockerfiles)).toEqual(
      expect.arrayContaining(['app', 'render', 'content-node', 'mcp'])
    );
    for (const file of Object.values(dockerfiles))
      expect(readFileSync(file, 'utf8')).toMatch(/^FROM /m);
  });

  it.each(['today', 'candidate'] as const)(
    'reach the host only on its loopback, and listen on nothing else, on %s’s ports',
    (set) => {
      expect(serverReach(serverConfig(set), dockerfiles)).toEqual([]);
    }
  );

  it('sees a bridged service reaching the site through the bridge’s gateway', () => {
    const read = serverConfig('today');
    const render = read.services['render'] ?? {};
    const bridged: Config = {
      ...read,
      services: {
        ...read.services,
        render: {
          ...render,
          network_mode: 'bridge',
          environment: { ...render.environment, RENDER_BASE: 'http://host.docker.internal:4200' },
        },
      },
    };
    expect(serverReach(bridged, dockerfiles)).toEqual([
      "render RENDER_BASE: http://host.docker.internal:4200 is the bridge's gateway, not the host's loopback",
    ]);
    const own = {
      ...bridged,
      services: {
        ...bridged.services,
        render: {
          ...bridged.services['render'],
          environment: { ...render.environment, RENDER_BASE: 'http://127.0.0.1:4200' },
        },
      },
    };
    expect(serverReach(own, dockerfiles)).toEqual([
      "render RENDER_BASE: http://127.0.0.1:4200 is its own loopback, not the host's",
    ]);
  });

  it('sees a service in the host’s network listening on its image’s 0.0.0.0', () => {
    const read = serverConfig('today');
    const render = read.services['render'] ?? {};
    const environment = { ...render.environment };
    delete environment['RENDER_HOST'];
    const open: Config = {
      ...read,
      services: { ...read.services, render: { ...render, environment } },
    };
    expect(serverReach(open, dockerfiles)).toEqual([
      "render RENDER_HOST: its image's 0.0.0.0, not told loopback",
    ]);
    const told: Config = {
      ...read,
      services: {
        ...read.services,
        render: { ...render, environment: { ...environment, RENDER_HOST: '0.0.0.0' } },
      },
    };
    expect(serverReach(told, dockerfiles)).toEqual([
      'render RENDER_HOST=0.0.0.0 listens beyond loopback',
      "render RENDER_HOST: its image's 0.0.0.0, not told loopback",
    ]);
  });
});

/**
 * Where MCP is joined to the chat, as compose reads a configuration: each
 * network it is on, by the name compose gives it, whether it is another
 * stack's (external), and the aliases it answers to there; and the address
 * its answers link to.
 */
function mcpPlace(read: Config) {
  const mcp = read.services['mcp'];
  const networks = Object.entries(mcp?.networks ?? {}).map(([key, joined]) => {
    const network = read.networks?.[key];
    return {
      name: network?.name ?? key,
      external: network?.external === true,
      aliases: joined?.aliases ?? [],
    };
  });
  return { networks, links: mcp?.environment?.['REACTOME_BASE_URL'] };
}

/** The candidate's whole configuration: its block's settings, the override, the ports' file. */
function candidateConfig(block: Record<string, string>): Config {
  const server = override();
  const settings: Record<string, string> = { ...server.settings };
  for (const [key, value] of Object.entries(block))
    if (key !== 'COMPOSE_FILE') settings[key] = value;
  return config(settings, ['docker-compose.yml', server.file, 'deploy/compose-ports.yml']);
}

describe('MCP beside the chat', () => {
  it('lists beta’s values in .env.example, and the candidate’s in its block', () => {
    expect(Object.fromEntries(Object.entries(listed).filter(([key]) => key in MCP))).toEqual(MCP);
    expect(Object.keys(MCP).filter((key) => !(key in candidate))).toEqual([]);
  });

  it('joins the chat’s network under its alias with no settings, as beta’s does', () => {
    const place = mcpPlace(config({}, ['docker-compose.yml']));
    expect(place.networks).toContainEqual({
      name: MCP.MCP_CHAT_NETWORK,
      external: true,
      aliases: [MCP.MCP_CHAT_ALIAS],
    });
    expect(place.links).toBe(MCP.MCP_REACTOME_BASE_URL);
  });

  // The service's hash covers the network's key, not only its name: renamed,
  // beta's MCP would be recreated at its next `up`, its name and place the same.
  it('keeps the network’s key as beta’s configuration names it', () => {
    const read = config({}, ['docker-compose.yml']);
    expect(Object.keys(read.services['mcp']?.networks ?? {}).sort()).toEqual([
      'default',
      'reactome_beta',
    ]);
    expect(read.networks?.['reactome_beta']).toMatchObject({
      name: 'reactome_beta',
      external: true,
    });
  });

  it('is the same with beta’s values given, as with none', () => {
    expect(mcpPlace(config({ ...MCP }, ['docker-compose.yml']))).toEqual(
      mcpPlace(config({}, ['docker-compose.yml']))
    );
  });

  it('keeps the candidate’s off the chat’s network, linking to dev’s name', () => {
    const place = mcpPlace(candidateConfig(candidate));
    expect(place.networks.length).toBeGreaterThan(0);
    for (const network of place.networks) {
      expect(network.name).not.toBe(MCP.MCP_CHAT_NETWORK);
      expect(network.external).toBe(false);
      expect(network.aliases).not.toContain(MCP.MCP_CHAT_ALIAS);
    }
    expect(place.links).toBe('https://dev.reactome.org');
  });

  it('sees a candidate still on the chat’s network', () => {
    const joined = Object.fromEntries(
      Object.entries(candidate).filter(([key]) => !key.startsWith('MCP_CHAT_'))
    );
    const place = mcpPlace(candidateConfig(joined));
    expect(place.networks).toContainEqual({
      name: MCP.MCP_CHAT_NETWORK,
      external: true,
      aliases: [MCP.MCP_CHAT_ALIAS],
    });
  });
});
