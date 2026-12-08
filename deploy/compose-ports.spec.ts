// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
 * Where the services in the host's network listen, which their images fix
 * unless deploy/compose-ports.yml says otherwise; the site's is its published
 * image's, on a server (the override's `app`).
 */
const LISTENERS: Record<string, Setting> = {
  'app PORT': 'SITE_PORT',
  'analysis-gateway GATEWAY_PORT': 'ANALYSIS_GATEWAY_PORT',
  'content-node CONTENT_NODE_PORT': 'CONTENT_NODE_PORT',
  'java-library SERVER_PORT': 'JAVA_LIBRARY_PORT',
  'pdf-export PORT': 'PDF_EXPORT_PORT',
};

interface Service {
  network_mode?: string;
  ports?: { published?: string }[];
  environment?: Record<string, string | null>;
  healthcheck?: { test?: string[] };
}

/** Every port on the host the configuration names, as `<service> <where> <port>`. */
function references(config: { services: Record<string, Service> }): string[] {
  const found: string[] = [];
  for (const [name, service] of Object.entries(config.services)) {
    const host = service.network_mode === 'host';
    // On the host's own loopback only from the host's network; from a bridged
    // container, only through the host's gateway.
    const named = host ? /\b127\.0\.0\.1:(\d+)/g : /\bhost\.docker\.internal:(\d+)/g;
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
  return JSON.parse(json) as { services: Record<string, Service> };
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
    expect(Object.keys(candidate).filter((key) => key !== 'COMPOSE_FILE')).toEqual(SETTINGS);
    expect(ports.every((port) => Number.isInteger(port) && port > 1024)).toBe(true);
    expect(new Set([...ports, ...Object.values(TODAY)]).size).toBe(ports.length * 2);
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
    // The site's development container's ports and settings are reset by the
    // override: on a server the site is the published image, in the host's
    // network.
    const expected = [
      ...TODAY_REFERENCES.filter((reference) => !reference.startsWith('app ')).map(moved),
      ...Object.entries(LISTENERS).map(([where, name]) => `${where} ${candidate[name]}`),
    ].sort();
    expect(found).toEqual(expected);
    const today = new Set(Object.values(TODAY).map(String));
    expect(found.filter((reference) => today.has(reference.split(' ').at(-1) ?? ''))).toEqual([]);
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
