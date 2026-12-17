// @vitest-environment node
//
// dev's nginx is production's routing under dev's name (specs/035 research R6,
// T013): candidate.conf is production.conf with a fixed list of differences
// and no others. This builds the candidate's configuration from production's
// by applying that list, and compares it, directive for directive (comments
// and blank lines aside), with candidate.conf. A route, limit or include added
// to one and not the other fails here; so does any difference not on the list.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

/** The loopback port the candidate listens on, behind beta's front door. */
const LISTENER = '127.0.0.1:4443';
const NAME = 'dev.reactome.org';

/** The upstreams the candidate's project runs itself, and their port settings. */
const OWN_UPSTREAMS: Record<string, string> = {
  site: 'SITE_PORT',
  content_node: 'CONTENT_NODE_PORT',
  mcp: 'MCP_PORT',
  render: 'RENDER_PORT',
};

/** The `# KEY=value` lines of .env.example's candidate block (T003). */
function candidatePorts(example: string): Record<string, string> {
  const marker = example.indexOf('\n# candidate ports:\n');
  if (marker < 0) throw new Error('.env.example has no candidate block');
  const block = example.slice(marker + 1).split('\n\n')[0] ?? '';
  return Object.fromEntries(
    [...block.matchAll(/^# (\w+)=(\S+)$/gm)].map(([, key = '', value = '']) => [key, value])
  );
}

/** A configuration's directives, one per line, comments, blank lines and alignment gone. */
function lines(text: string): string[] {
  return text
    .split('\n')
    .map((line) =>
      line
        .replace(/(^|\s)#.*$/, '')
        .trim()
        .replace(/\s+/g, ' ')
    )
    .filter(Boolean);
}

/** Top-level units: a directive, or a block from its opening line to its close. */
function units(text: string): string[][] {
  const out: string[][] = [];
  let depth = 0;
  let unit: string[] = [];
  for (const line of lines(text)) {
    unit.push(line);
    depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
    if (depth < 0) throw new Error(`unbalanced braces at "${line}"`);
    if (depth === 0) {
      out.push(unit);
      unit = [];
    }
  }
  if (unit.length > 0) throw new Error('unclosed block at the end');
  return out;
}

const isServer = (unit: string[]) => unit[0] === 'server {';
const include = (file: string) => [`include /etc/nginx/common/${file};`];

/**
 * candidate.conf as production.conf would make it, with the differences
 * research R6 lists and nothing else.
 */
function fromProduction(production: string, ports: Record<string, string>): string[][] {
  const out: string[][] = [];
  for (const unit of units(production)) {
    const head = unit[0] ?? '';
    // The upstreams the project runs: at its own ports.
    const upstream = /^upstream (\w+) \{$/.exec(head)?.[1];
    const setting = upstream === undefined ? undefined : OWN_UPSTREAMS[upstream];
    if (setting !== undefined) {
      out.push(
        unit.map((line) =>
          line.replace(/^server 127\.0\.0\.1:\d+;$/, `server 127.0.0.1:${ports[setting] ?? '?'};`)
        )
      );
      continue;
    }
    // The reader's address from the front door, not from Cloudflare.
    if (unit.join('\n') === include('cloudflare-real-ip.conf').join('\n')) {
      out.push(['real_ip_header X-Forwarded-For;'], ['set_real_ip_from 127.0.0.1;']);
      continue;
    }
    // Not indexed: the blanket rule, with MCP's and ReactomeGSA's exemptions.
    if (unit.join('\n') === include('block-ai-crawlers.conf').join('\n')) {
      out.push(
        unit,
        include('block-all-automation.conf'),
        include('mcp-automation-exemption.conf'),
        include('gsa-automation-exemption.conf')
      );
      continue;
    }
    if (!isServer(unit)) {
      out.push(unit);
      continue;
    }
    // The servers: the refusal of unknown names and the site, on the loopback
    // listener alone, under dev's name and certificate; no port 80, no www.
    const site = unit.includes('server_name reactome.org;');
    const refusal = unit.includes('server_name _;');
    if (!site && !refusal) continue;
    const server: string[] = [];
    for (const line of unit) {
      if (/^listen 80\b/.test(line)) continue;
      server.push(
        line
          .replace(/^listen 443 ssl( default_server)?;$/, `listen ${LISTENER} ssl$1;`)
          .replace(/^server_name reactome\.org;$/, `server_name ${NAME};`)
          .replace(/\/live\/reactome\.org\//, `/live/${NAME}/`)
      );
      if (site && line === 'if ($blocked_crawler) { return 403; }') {
        server.splice(-1, 0, 'port_in_redirect off;');
        server.push('if ($blocked_automation_candidate) { return 403; }');
      }
    }
    out.push(server);
  }
  return out;
}

const production = read('deploy/nginx/production.conf');
const candidate = read('deploy/nginx/candidate.conf');
const ports = candidatePorts(read('.env.example'));

describe('candidate.conf', () => {
  it('is production.conf but for the listed differences', () => {
    expect(units(candidate)).toEqual(fromProduction(production, ports));
  });

  it('runs its own upstreams at the candidate block’s ports, none of them today’s', () => {
    for (const [upstream, setting] of Object.entries(OWN_UPSTREAMS)) {
      const port = ports[setting];
      expect([upstream, port]).toEqual([upstream, expect.stringMatching(/^\d+$/)]);
      const block = new RegExp(`^upstream ${upstream} \\{[^}]*server 127\\.0\\.0\\.1:(\\d+);`, 'm');
      expect([upstream, block.exec(candidate)?.[1]]).toEqual([upstream, port]);
      expect([upstream, block.exec(production)?.[1]]).not.toEqual([upstream, port]);
    }
  });

  // dev runs a second copy of each of these services; beta holds today's ports.
  it('reaches none of its own services at today’s ports, which beta holds', () => {
    const example = read('.env.example');
    const today = new Set(
      [
        ...example
          .slice(0, example.indexOf('\n# candidate ports:\n'))
          .matchAll(/^# [A-Z_]+_PORT=(\d+)/gm),
      ].map(([, port = '']) => port)
    );
    expect(today.size).toBeGreaterThanOrEqual(8);
    const upstreams = [
      ...candidate.matchAll(/^upstream (\w+) \{[^}]*?server 127\.0\.0\.1:(\d+);/gm),
    ].map(([, name = '', port = '']) => `${name} ${port}`);
    expect(upstreams.length).toBeGreaterThan(4);
    expect(upstreams.filter((upstream) => today.has(upstream.split(' ')[1] ?? ''))).toEqual([]);
  });

  it('listens where beta’s front door sends dev’s name (dev.conf)', () => {
    const door = /^upstream candidate \{[^}]*?server ([^\s;]+);/m.exec(
      read('deploy/nginx/dev.conf')
    );
    expect(door?.[1]).toBe(LISTENER);
  });

  it('listens on loopback alone', () => {
    const listens = lines(candidate).filter((line) => line.startsWith('listen '));
    expect(listens.length).toBeGreaterThan(0);
    for (const line of listens)
      expect(line).toMatch(/^listen 127\.0\.0\.1:4443 ssl( default_server)?;$/);
  });

  it('refuses automation on the site’s server', () => {
    const site = units(candidate).find((unit) => unit.includes(`server_name ${NAME};`)) ?? [];
    expect(site).toContain('if ($blocked_automation_candidate) { return 403; }');
    expect(lines(candidate)).toContain(include('block-all-automation.conf')[0]);
  });
});

/**
 * ReactomeGSA's four calls are the paths exempt from the rule, and only those,
 * as regular expressions that match the whole path, case and all. On beta's
 * host, dev.conf's front door (T014) still sends these four straight to the
 * analysis service (the owner's decision, 8 Dec 2026), so they keep working
 * while dev is down; the exemption covers them where dev's nginx serves them
 * (production's routing, and production itself).
 */
const GSA_PATHS = [
  '~^/AnalysisService/identifiers/projection$',
  '~^/AnalysisService/mapping/projection/$',
  '~^/AnalysisService/import/form$',
  '~^/AnalysisService/download/[^/]+/result\\.json$',
];
describe('the exemption for ReactomeGSA', () => {
  const exemption = read('deploy/nginx/common/gsa-automation-exemption.conf');
  const map = /^map \$uri \$gsa_automation_exempt_path \{\n([\s\S]*?)^\}/m.exec(exemption)?.[1];
  const keys = lines(map ?? '')
    .map((line) => line.split(/\s+/)[0] ?? '')
    .filter((key) => key !== 'default')
    .map((key) => key.replace(/^"(.*)"$/, '$1'));

  it('exempts exactly ReactomeGSA’s four calls, by case-sensitive whole-path expressions', () => {
    expect(keys).toEqual(GSA_PATHS);
  });

  // The smoke tests send the four through dev's name, as ReactomeGSA's workers
  // do (tools/release-check/smoke.ts --target dev): one call per path.
  it('exempts exactly the paths the smoke tests send ReactomeGSA’s calls on', () => {
    const smoke = read('tools/release-check/smoke.ts');
    const body = /^async function gsaCalls\(\)[\s\S]*?^\}$/m.exec(smoke)?.[0] ?? '';
    const sent = [...body.matchAll(/[`']\/AnalysisService\/([^`'?]*)/g)].map(
      ([, path = '']) => `/AnalysisService/${path.replace('${token}', 'T0K3N%3D%3D')}`
    );
    expect(sent).toHaveLength(4);
    const matched = sent.map((path) =>
      GSA_PATHS.filter((key) => new RegExp(key.slice(1)).test(path))
    );
    expect(matched.map((keys) => keys.length)).toEqual([1, 1, 1, 1]);
    expect(new Set(matched.flat()).size).toBe(4);
  });

  it('keeps MCP’s exemption: its default is mcp-automation-exemption.conf’s answer', () => {
    expect(lines(map ?? '')).toContain('default $automation_exempt_path;');
  });
});

// The release server's site blocks automation too, and a release-site analysis
// asks ReactomeGSA to deliver there: without the exemption its worker's four
// calls met the site's own 403 (#1462), whatever the edge allowed.
describe('release.conf: ReactomeGSA’s four calls are let through', () => {
  const release = read('deploy/nginx/release.conf');
  const at = (line: string) => release.indexOf(line);

  it('includes the exemption after the blanket rule and MCP’s, which it reads', () => {
    const blanket = at('include /etc/nginx/common/block-all-automation.conf;');
    const mcp = at('include /etc/nginx/common/mcp-automation-exemption.conf;');
    const gsa = at('include /etc/nginx/common/gsa-automation-exemption.conf;');
    expect(blanket).toBeGreaterThan(-1);
    expect(mcp).toBeGreaterThan(blanket);
    expect(gsa).toBeGreaterThan(mcp);
  });

  it('refuses automation by the variable that honours the exemption, and no other', () => {
    expect(release).toContain('if ($blocked_automation_candidate) { return 403; }');
    expect(release).not.toContain('$blocked_automation_enforced');
  });
});

describe('dev.conf: ReactomeGSA’s four calls skip dev’s nginx', () => {
  const dev = read('deploy/nginx/dev.conf');
  // dev's name's TLS server: the front door.
  const door =
    /^server \{\n(?:(?!^\}).*\n)*?\s*listen 443 ssl;\n(?:(?!^\}).*\n)*?\s*server_name dev\.reactome\.org;\n((?:(?!^\}).*\n)*)^\}/m.exec(
      dev
    )?.[1] ?? '';
  const examples = [
    '/AnalysisService/identifiers/projection',
    '/AnalysisService/mapping/projection/',
    '/AnalysisService/import/form',
    '/AnalysisService/download/T0K3N%3D%3D/result.json',
  ];

  it('sends each straight to this host’s Tomcat, ahead of the front door', () => {
    expect(door).toContain('proxy_pass https://candidate;');
    const locations = lines(door).filter((line) => line.startsWith('location '));
    for (const path of examples) {
      const exact = locations.find((line) => line.startsWith(`location = ${path} `));
      const regex = locations.find((line) => {
        const m = /^location ~ (\S+) \{/.exec(line);
        return m?.[1] !== undefined && new RegExp(m[1]).test(path);
      });
      const chosen = exact ?? regex;
      expect(chosen, path).toBeDefined();
      expect(chosen, path).toContain('proxy_pass http://analysis_direct;');
    }
    expect(/^upstream analysis_direct \{[^}]*?server 127\.0\.0\.1:8080;/m.test(dev)).toBe(true);
  });

  it('sends nothing else for dev’s name to Tomcat', () => {
    const direct = lines(door).filter((line) => line.includes('analysis_direct'));
    expect(direct).toHaveLength(4);
  });
});

describe('the check itself', () => {
  it('sees a route added to production.conf only', () => {
    const added = production.replace(
      'include /etc/nginx/common/routes.conf;',
      'location /x { return 200; }\n    include /etc/nginx/common/routes.conf;'
    );
    expect(units(candidate)).not.toEqual(fromProduction(added, ports));
  });

  it('sees the automation rule’s include removed', () => {
    const removed = candidate.replace('include /etc/nginx/common/block-all-automation.conf;', '');
    expect(units(removed)).not.toEqual(fromProduction(production, ports));
  });
});
