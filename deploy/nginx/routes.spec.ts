import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Where nginx sends a ContentService request, against where the dev proxy
 * sends it.
 *
 * The two tables are kept by hand, so they can drift: a route added to one
 * and not the other answers from node under `ng serve` and from Java on
 * beta, or the other way round. So nginx's own order is run here -- exact
 * locations, then the regex locations in file order -- over every URL the
 * dev proxy's test names (projects/website-angular/src/scripts/
 * proxy-order.spec.ts), each also with a trailing slash, and must agree with
 * the dev proxy on every one.
 *
 * The slash because Spring matches `/x/` wherever it matches `/x`, on every
 * ContentService endpoint. While Java serves what nginx does not route to
 * node, a slashed URL that missed node's route still got Java's answer; once
 * Java is switched off it would get none.
 */
const root = process.cwd();
// In nginx's order: routes.conf includes routes-core.conf before any location
// of its own, so routes-core's regexes are tried first. routes.conf was once
// left out, and with it the rate-limited exporter location -- a route added
// to routes-core for an exporter path would have silently dropped that limit.
const core = readFileSync(join(__dirname, 'common/routes-core.conf'), 'utf8');
const deployed = readFileSync(join(__dirname, 'common/routes.conf'), 'utf8');
const conf = `${core}\n${deployed}`;

/**
 * What answers behind each upstream name. An upstream nobody has classified
 * fails the test below, so a new Java service cannot be added without saying
 * which side it is: node, Tomcat (the Java being retired), or a Java service
 * of spec 010.
 */
const UPSTREAMS: Record<string, string> = {
  content_node: 'node',
  content: 'tomcat',
  analysis: 'tomcat',
  site: 'site',
  render: 'render',
  mcp: 'other',
  chatbot: 'other',
  deltasignal: 'other',
  gsa: 'other',
};

/**
 * The upstream a location's proxy_pass names: `http://site/` names `site`, and
 * a variable resolved per request (`https://$gsa_upstream`) names `gsa`.
 */
const upstreamName = (body: string): string =>
  (body.match(/proxy_pass\s+https?:\/\/(\$?[\w-]+)/)?.[1] ?? '').replace(/^\$(.*)_upstream$/, '$1');

type Location = { kind: string; path: string; target: string; body: string };
/**
 * The text with what is not structure blanked, at the same offsets: a
 * comment's text, and what a quoted string holds (a quoted regex may hold a
 * brace or a '#'). Braces are counted on this, and the text taken from the
 * original.
 */
const masked = (text: string) =>
  text
    .replace(/"[^"\n]*"/g, (q) => `"${'x'.repeat(q.length - 2)}"`)
    .replace(
      /(^|\s)#.*$/gm,
      (comment, before: string) => before + ' '.repeat(comment.length - before.length)
    );
/** The offset of the brace that closes the block opened at `open`, in masked text. */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let at = open; at < text.length; at++) {
    if (text[at] === '{') depth++;
    else if (text[at] === '}' && --depth === 0) return at;
  }
  return text.length;
}
/**
 * A file's locations, in file order: indented ones too (local.conf's are),
 * each body to its own closing brace, a block nested in it (an `if`) included.
 */
const parse = (text: string): Location[] => {
  const plainText = masked(text);
  return [...plainText.matchAll(/^\s*location\s+(=|~\*?|\^~)?\s*("[^"]*"|\S+)\s*\{/gm)].map((m) => {
    const open = m.index + m[0].length - 1;
    const body = text.slice(open + 1, closing(plainText, open));
    // The path from the original: masking blanked a quoted one.
    const header = text.slice(m.index, open);
    const path = /location\s+(?:=|~\*?|\^~)?\s*("[^"]*"|\S+)\s*$/.exec(header)?.[1] ?? m[2];
    return {
      kind: m[1] ?? '',
      // A quoted path is nginx's way to write one holding ';' or '{'.
      path: path.replace(/^"(.*)"$/, '$1'),
      target: body.includes('content-node-proxy.conf')
        ? 'node'
        : (UPSTREAMS[upstreamName(body)] ?? (/proxy_pass/.test(body) ? 'unclassified' : 'none')),
      body,
    };
  });
};
const locations = parse(conf);

/**
 * local.conf (the compose setup): its own locations, then routes-core.conf's,
 * which its server block includes last. Not routes.conf -- local has no render
 * budget -- so a route only routes.conf carries is not routed locally, and
 * the species overview reached Java there while the dev proxy sent it to node.
 */
const localConf = readFileSync(join(__dirname, 'local.conf'), 'utf8');
const localLocations = [...parse(localConf), ...parse(core)];

// routes-core.conf's `if ($request_uri ~ "…") { return 418; }`, which hands
// a matrix parameter to node to refuse whatever location would match.
const refusing = conf.match(/^if \(\$request_uri ~ "([^"]+)"\) \{ return 418; \}$/m)?.[1];

/**
 * The location nginx chooses: an exact match; else the first regex, in file
 * order; else the longest prefix. (No `^~` locations exist; a test below
 * says so.)
 */
function nginxLocation(url: string, within = locations): Location | undefined {
  const path = url.split('?')[0];
  // The server-level refusal, before any location: on the path as sent.
  if (refusing && new RegExp(refusing).test(url))
    return within.find((l) => l.path === '@content_node_refuses');
  const exact = within.find((l) => l.kind === '=' && l.path === path);
  if (exact) return exact;
  const regex = within.find(
    (l) => l.kind.startsWith('~') && new RegExp(l.path, l.kind === '~*' ? 'i' : '').test(path)
  );
  if (regex) return regex;
  return within
    .filter((l) => l.kind === '' && path.startsWith(l.path))
    .sort((a, b) => b.path.length - a.path.length)[0];
}

const nginxTarget = (url: string, within = locations) =>
  nginxLocation(url, within)?.target ?? 'none';

/**
 * A deployment's locations in nginx's order: its own before its routes.conf
 * include, then the shared ones, then its own after the include (the release
 * server's catch-all to node). local.conf's are localLocations.
 */
function deployment(name: string): Location[] {
  if (name === 'local.conf') return localLocations;
  const text = readFileSync(join(__dirname, name), 'utf8');
  const at = text.indexOf('include /etc/nginx/common/routes.conf;');
  // Without the include, slicing at -1 would read nearly the whole file.
  if (at === -1) throw new Error(`${name} does not include routes.conf`);
  return [...parse(text.slice(0, at)), ...locations, ...parse(text.slice(at))];
}
const nginxSendsToNode = (url: string) => nginxTarget(url) === 'node';

// The dev proxy, read as `ng serve` reads it (see proxy-order.spec.ts).
const load = createRequire(join(root, 'package.json'))(
  join(root, 'node_modules/@angular/build/src/utils/load-proxy-config.js')
) as {
  loadProxyConfiguration(root: string, file: string): Promise<Record<string, { target?: string }>>;
};
const contentNode = process.env['CONTENT_NODE_TARGET'] || 'http://127.0.0.1:4400';
async function proxySendsToNode(url: string): Promise<boolean> {
  const table = await load.loadProxyConfiguration(root, 'proxy.conf.js');
  const context = Object.keys(table).find(
    (key) => (key.startsWith('^') && new RegExp(key).test(url)) || url.startsWith(key)
  );
  return context !== undefined && table[context]?.target === contentNode;
}

const slashed = (url: string) => {
  const at = url.indexOf('?');
  const [path, query] = at === -1 ? [url, ''] : [url.slice(0, at), url.slice(at)];
  return path.endsWith('/') ? url : `${path}/${query}`;
};

const named = [
  ...readFileSync(join(root, 'projects/website-angular/src/scripts/proxy-order.spec.ts'), 'utf8')
    // Literal URLs only: a template's ${...} is filled in at run time there.
    .matchAll(/['`](\/ContentService\/[^'`$]*)['`]/g),
].map((m) => m[1]);
const urls = [...new Set(named.flatMap((url) => [url, slashed(url)]))];

describe('nginx and the dev proxy agree', () => {
  it('reading every location the file has', () => {
    // A block the parser cannot read (an indented one, a brace in a comment)
    // would otherwise count as Java without a word.
    expect(locations).toHaveLength(conf.match(/^\s*location\s/gm)?.length ?? 0);
    expect(locations.filter((l) => l.target === 'node')).toHaveLength(
      conf.match(/content-node-proxy\.conf/g)?.length ?? 0
    );
  });

  it("reading every location local.conf has, so its routing is local's", () => {
    expect(localLocations).toHaveLength(
      `${localConf}\n${core}`.match(/^\s*location\s/gm)?.length ?? 0
    );
  });

  it('on a list long enough to mean something', () => {
    expect(urls.length).toBeGreaterThan(150);
  });

  for (const url of urls)
    it(`on ${url}`, async () => {
      expect([url, nginxSendsToNode(url)]).toEqual([url, await proxySendsToNode(url)]);
    });

  // And every node location is written to take one -- the URLs above do
  // not reach all of them (some of the proxy test's are built at run time).
  const exact = new Set(locations.filter((l) => l.kind === '=').map((l) => l.path));
  // Not the named location a refusal is handed to: it matches no path.
  for (const { kind, path } of locations.filter(
    (l) => l.target === 'node' && !l.path.startsWith('@')
  )) {
    if (kind === '=') {
      if (!path.endsWith('/'))
        it(`has ${path} with its slashed twin`, () => {
          expect(exact.has(`${path}/`)).toBe(true);
        });
    } else
      it(`takes a trailing slash at ${path}`, () => {
        expect(kind.startsWith('~') && path.endsWith('/?$')).toBe(true);
      });
  }

  // Every node route takes the slash: the slashed form of a URL nginx sends
  // to node goes to node too.
  for (const url of named.filter(nginxSendsToNode))
    it(`takes ${url} with a trailing slash`, () => {
      expect([slashed(url), nginxSendsToNode(slashed(url))]).toEqual([slashed(url), true]);
    });
});

/**
 * Every endpoint node answers, as the registry lists them (tools/content-node/registry.ts),
 * filled with sample ids. A node route answered by Java -- Tomcat or a Java
 * service -- is the one thing the routing must never do.
 */
const NOT_YET_ROUTED: Record<string, string> = {
  // Routed on beta and the release server (dev.conf, release.conf: the
  // owner's decision of 4 Dec 2026) until production runs the services and
  // FR-009's open differences are settled there: see "SBML, SBGN, BioPAX and
  // the event PDF, on beta and the release server" below.
  '/ContentService/exporter/event/{id}': 'spec 015 T068',
  '/ContentService/exporter/sbml/{id}': 'spec 015 T068',
  // Routed on beta and the release server until production runs the PDF
  // service (deploy/pdf-export).
  '/ContentService/exporter/document/event/{id}': 'spec 006 T100',
  // Routed on beta and the release server (dev.conf, release.conf) until
  // production has its PSICQUIC cache folder: see "the PSICQUIC queries, on
  // beta and the release server" below.
  '/ContentService/interactors/psicquic/molecule/{resource}/{acc}/details': 'spec 033 T016a',
  '/ContentService/interactors/psicquic/molecules/{resource}/details': 'spec 033 T016a',
  '/ContentService/interactors/psicquic/molecule/{resource}/{acc}/summary': 'spec 033 T016a',
  '/ContentService/interactors/psicquic/molecules/{resource}/summary': 'spec 033 T016a',
  // Routed on beta and the release server (dev.conf, release.conf) until
  // production's token store is converted and compared: see "the custom
  // interactors, on beta and the release server" below.
  '/ContentService/interactors/token/{token}': 'spec 033 T025a',
  '/ContentService/interactors/upload/tuple/form': 'spec 033 T025a',
  '/ContentService/interactors/upload/tuple/content': 'spec 033 T025a',
  '/ContentService/interactors/upload/tuple/url': 'spec 033 T025a',
  '/ContentService/interactors/upload/psicquic/url': 'spec 033 T025a',
};
// node's own list, as the service builds it -- some paths are template
// literals, which a reading of the source text missed (four person lists,
// the species lists, in-depth, suggest and spellcheck).
const { endpoints } = await import('../../tools/content-node/registry.ts');
// The largest upload node takes, as deployed (the service's default).
const { settings } = await import('../../tools/content-node/settings.ts');
const nodeEndpoints = endpoints.map((e) => e.path);
/** An endpoint as a URL: its own sample id where it has one. */
const sample = (path: string) => {
  // A sample may carry a query; it goes on the end, not into the path.
  const [id, query] = (endpoints.find((e) => e.path === path)?.sample ?? '').split('?');
  const filled = id ? path.replace(/\{[^}]+\}/, id) : path;
  return `${filled
    .replace(/\/schema\/\{id\}/, '/schema/Pathway')
    .replace(/\{(id|diagram|pathwayId)\}/g, 'R-HSA-109581')
    .replace(/\{[^}]+\}/g, 'X1')}${query ? `?${query}` : ''}`;
};

describe('where nginx sends things', () => {
  it('knows what is behind every upstream it names', () => {
    expect(locations.filter((l) => l.target === 'unclassified').map((l) => l.path)).toEqual([]);
  });

  it('has no ^~ location, which its order above leaves out', () => {
    expect(locations.filter((l) => l.kind === '^~').map((l) => l.path)).toEqual([]);
  });

  it('reads the endpoints node answers', () => {
    expect(nodeEndpoints.length).toBeGreaterThan(55);
  });

  for (const path of nodeEndpoints.filter((p) => !(p in NOT_YET_ROUTED)))
    it(`sends what node answers to node: ${path}`, () => {
      expect([sample(path), nginxTarget(sample(path))]).toEqual([sample(path), 'node']);
    });

  for (const path of nodeEndpoints.filter((p) => !(p in NOT_YET_ROUTED)))
    it(`sends what node answers to node locally too (local.conf): ${path}`, () => {
      expect([sample(path), nginxTarget(sample(path), localLocations)]).toEqual([
        sample(path),
        'node',
      ]);
    });

  for (const [path, why] of Object.entries(NOT_YET_ROUTED))
    it(`still lists ${path} as unrouted (${why}) only while it is`, () => {
      expect(nodeEndpoints).toContain(path);
      expect(nginxTarget(sample(path))).not.toBe('node');
    });

  // The exporters share the render budget whichever side draws them
  // (routes.conf); a location that won the match without it would drop it.
  for (const kind of ['diagram', 'voronoi', 'fireworks', 'reaction', 'document/event', 'event'])
    for (const ext of ['png', 'svg', 'pdf'])
      it(`keeps the render budget on /ContentService/exporter/${kind}/….${ext}`, () => {
        const url = `/ContentService/exporter/${kind}/R-HSA-109581.${ext}`;
        const location = nginxLocation(url);
        expect([url, /limit_req\s+zone=render_rate/.test(location?.body ?? '')]).toEqual([
          url,
          true,
        ]);
      });

  // The help-desk form sends mail for each request it lets through
  // (spec 006 T085), so it has a budget of its own in every deployment.
  for (const url of ['/ContentService/contact', '/ContentService/contact/'])
    it(`keeps the contact budget on ${url}`, () => {
      const location = nginxLocation(url);
      expect([
        url,
        location?.target,
        /limit_req\s+zone=contact_rate/.test(location?.body ?? ''),
      ]).toEqual([url, 'node', true]);
    });

  // A form of a few fields: nginx refuses a larger body before node reads it.
  for (const [where, list] of [
    ['the deployments', locations],
    ['local', localLocations],
  ] as const)
    for (const url of ['/ContentService/contact', '/ContentService/contact/'])
      it(`caps the contact body at 64k in ${where}: ${url}`, () => {
        const location = nginxLocation(url, list);
        expect([url, /client_max_body_size\s+64k;/.test(location?.body ?? '')]).toEqual([
          url,
          true,
        ]);
      });

  it('defines the contact budget in every deployment', () => {
    for (const name of ['dev.conf', 'release.conf', 'production.conf', 'candidate.conf'])
      expect([
        name,
        /^limit_req_zone\s+\$binary_remote_addr\s+zone=contact_rate:\S+\s+rate=\S+;$/m.test(
          readFileSync(join(__dirname, name), 'utf8')
        ),
      ]).toEqual([name, true]);
  });
});

/**
 * ORCID's endpoints and its sign-in's callback (spec 031 T020, C23): outside
 * /ContentService, so the checks above, which read the registry's routes
 * and the proxy test's URLs, never reach them. Node's in nginx, deployed and
 * local, and in the dev proxy alike; the callback, whose query holds ORCID's
 * code, in no access log; the budget on each in every deployment.
 */
describe("ORCID's routes", () => {
  const ORCID_URLS = [
    '/orcid/status',
    '/orcid/sign-in?return=%2Fcontent%2Fdetail%2Fperson%2F1',
    '/orcid/claim',
    '/orcid/remove',
    '/orcid/job',
    '/orcid/works',
    '/orcid/disconnect',
    '/orcid/status/',
    '/orcid/job/',
    '/content/orcid/callback?code=placeholder&state=placeholder',
    '/content/orcid/callback/?code=placeholder&state=placeholder',
  ];
  const CALLBACKS = ['/content/orcid/callback', '/content/orcid/callback/'];

  for (const url of ORCID_URLS)
    it(`sends ${url} to node in nginx, deployed and local, and in the dev proxy`, async () => {
      expect([url, nginxTarget(url), nginxTarget(url, localLocations)]).toEqual([
        url,
        'node',
        'node',
      ]);
      expect([url, await proxySendsToNode(url)]).toEqual([url, true]);
    });

  // Only the callback: the site's own /content/ pages stay the site's.
  for (const url of [
    '/content/orcid',
    '/content/orcid/callbackx',
    '/content/detail/R-HSA-1',
    '/orcid/elsewhere',
  ])
    it(`leaves ${url} to the site`, async () => {
      expect([url, nginxTarget(url), await proxySendsToNode(url)]).toEqual([url, 'site', false]);
    });

  for (const [where, list] of [
    ['the deployments', locations],
    ['local', localLocations],
  ] as const)
    for (const url of CALLBACKS)
      it(`logs nothing of the callback in ${where}: ${url}`, () => {
        expect([url, /^\s*access_log\s+off;/m.test(nginxLocation(url, list)?.body ?? '')]).toEqual([
          url,
          true,
        ]);
      });

  for (const url of ['/orcid/status', ...CALLBACKS])
    it(`keeps the ORCID budget on ${url}`, () => {
      expect([url, /limit_req\s+zone=orcid_rate/.test(nginxLocation(url)?.body ?? '')]).toEqual([
        url,
        true,
      ]);
    });

  it('defines the ORCID budget in every deployment', () => {
    for (const name of ['dev.conf', 'release.conf', 'production.conf', 'candidate.conf'])
      expect([
        name,
        /^limit_req_zone\s+\$binary_remote_addr\s+zone=orcid_rate:\S+\s+rate=\S+;$/m.test(
          readFileSync(join(__dirname, name), 'utf8')
        ),
      ]).toEqual([name, true]);
  });
});

/**
 * SBML is node's on beta (spec 015 T066): dev.conf routes it before its
 * routes.conf include, so before Java's exporter location there, under the
 * exporters' budget. An event's SBGN is node's on beta the same way
 * (sbgn-exporter spec 001 T018), and its BioPAX (spec 015 T071), and its PDF
 * (spec 006 T100). The release server routes the same, and the rest of
 * /exporter/event/, /exporter/sbml/ and /exporter/document/, by the owner's
 * decision of 4 Dec 2026 (spec 033 T027r): it runs the library and PDF
 * services and has the release's diagram files. Production keeps Java's
 * until it runs them and FR-009's open differences are settled (spec 015
 * T068).
 */
describe('SBML, SBGN, BioPAX and the event PDF, on beta and the release server', () => {
  const EXPORTS = [
    '/ContentService/exporter/event/R-HSA-109581.sbml',
    '/ContentService/exporter/event/R-HSA-109581.4.sbml/',
    '/ContentService/exporter/sbml/R-HSA-109581.xml',
    '/ContentService/exporter/event/R-HSA-109581.sbgn',
    '/ContentService/exporter/event/R-HSA-109581.4.sbgn/',
    '/ContentService/exporter/event/R-HSA-109581.sbml.sbgn',
    '/ContentService/exporter/event/R-HSA-109581.biopax',
    '/ContentService/exporter/event/R-HSA-109581.4.biopax/',
    '/ContentService/exporter/event/109581.biopax',
    '/ContentService/exporter/document/event/R-HSA-109581.pdf',
    '/ContentService/exporter/document/event/R-HSA-109581.4.pdf/',
    '/ContentService/exporter/document/event/109581.pdf?token=MjAyNjExMDcxNjE3MzZfNA%3D%3D',
  ];
  for (const url of EXPORTS)
    it(`sends ${url} to node on beta, under the render budget`, () => {
      const location = nginxLocation(url, deployment('dev.conf'));
      const budget = /limit_req\s+zone=render_rate/.test(location?.body ?? '');
      expect([url, location?.target, budget]).toEqual([url, 'node', true]);
    });
  for (const url of EXPORTS) {
    it(`sends ${url} to node on the release server, under the render budget`, () => {
      const location = nginxLocation(url, deployment('release.conf'));
      const budget = /limit_req\s+zone=render_rate/.test(location?.body ?? '');
      expect([url, location?.target, budget]).toEqual([url, 'node', true]);
    });
    it(`leaves ${url} to Java in production.conf`, () => {
      expect([url, nginxTarget(url, deployment('production.conf'))]).toEqual([url, 'tomcat']);
    });
  }
  it('leaves what is not an event’s SBML, SBGN, BioPAX or PDF to Java on beta', () => {
    for (const url of [
      // No address of Java's or node's: the PDF is under /document/.
      '/ContentService/exporter/event/R-HSA-109581.sbgn.pdf',
      '/ContentService/exporter/event/R-HSA-109581.biopax.pdf',
      '/ContentService/exporter/document/event/R-HSA-109581.png',
      '/ContentService/exporter/document/event/R-HSA-109581.pdf/x',
    ])
      expect([url, nginxTarget(url, deployment('dev.conf'))]).toEqual([url, 'tomcat']);
  });
  // Locally and under ng serve, as on beta: the list above keeps them out of
  // the shared checks.
  for (const url of EXPORTS)
    it(`sends ${url} to node locally and through the dev proxy`, async () => {
      expect([url, nginxTarget(url, localLocations), await proxySendsToNode(url)]).toEqual([
        url,
        'node',
        true,
      ]);
    });
});

/**
 * The PSICQUIC queries are node's on beta (spec 033 T016) and the release
 * server (T016a): node keeps their answers a day in a cache folder production
 * does not have yet, and without it every visitor's request would go to the
 * third-party services. Locally and through the dev proxy too, as on beta.
 */
describe('the PSICQUIC queries, on beta and the release server', () => {
  const QUERIES = [
    '/ContentService/interactors/psicquic/molecule/MINT/P04637/details',
    '/ContentService/interactors/psicquic/molecule/MINT/P04637/summary/',
    '/ContentService/interactors/psicquic/molecule/InnateDB-All/CHEBI:15377/summary?x=1',
    '/ContentService/interactors/psicquic/molecule/APID%20Interactomes/P04637-2/details',
    '/ContentService/interactors/psicquic/molecules/IntAct/details',
    '/ContentService/interactors/psicquic/molecules/Reactome-FIs/summary/',
  ];
  const NEIGHBOURS = [
    '/ContentService/interactors/psicquic/molecule/MINT/details',
    '/ContentService/interactors/psicquic/molecule/MINT/P04637/x/details',
    '/ContentService/interactors/psicquic/molecule/MINT/P04637/pathways',
    '/ContentService/interactors/psicquic/molecules/IntAct/x/details',
    '/ContentService/interactors/psicquic/molecules/details',
  ];
  for (const url of QUERIES) {
    it(`sends ${url} to node on beta and the release server, locally and through the dev proxy`, async () => {
      expect([
        url,
        nginxTarget(url, deployment('dev.conf')),
        nginxTarget(url, deployment('release.conf')),
        nginxTarget(url, localLocations),
        await proxySendsToNode(url),
      ]).toEqual([url, 'node', 'node', 'node', true]);
    });
    it(`leaves ${url} to Java in production.conf`, () => {
      expect([url, nginxTarget(url, deployment('production.conf'))]).toEqual([url, 'tomcat']);
    });
  }
  for (const url of NEIGHBOURS)
    it(`leaves ${url} to Java on beta and locally; the release server's catch-all is node's`, async () => {
      expect([
        url,
        nginxTarget(url, deployment('dev.conf')),
        nginxTarget(url, deployment('release.conf')),
        nginxTarget(url, localLocations),
        await proxySendsToNode(url),
      ]).toEqual([url, 'tomcat', 'node', 'tomcat', false]);
    });
});

/**
 * A directive as nginx applies it at a location: the location's own value,
 * else its server block's, else the file's own (the http context), else
 * nginx's default. The shared files a level includes are read in, as nginx
 * reads them, and a nested block's directives are not its parent's.
 */
const COMMON = join(__dirname, 'common');
/** Every `include` of a shared file, wherever on its line, replaced by that file. */
const withIncludes = (text: string): string =>
  text.replace(
    /(^|[\s;{}])include\s+\/etc\/nginx\/common\/([\w.-]+);/g,
    (_line, before: string, name: string) =>
      `${before}${withIncludes(readFileSync(join(COMMON, name), 'utf8'))}`
  );
const plain = (text: string) => masked(withIncludes(text));
/** A level's own directives: every block nested in it taken out. */
const ownLevel = (text: string) => {
  let flat = plain(text);
  for (let before = ''; before !== flat;) {
    before = flat;
    flat = flat.replace(/\{[^{}]*\}/g, ';');
  }
  return flat;
};
const valueAt = (level: string, name: string) =>
  [...level.matchAll(new RegExp(`(?:^|[\\s;{}])${name}\\s+([^;]+);`, 'g'))].at(-1)?.[1].trim();

/**
 * The server block a deployment's ContentService routes are included in, and
 * what lies outside every server block (the http context, as each file is
 * included there).
 */
function serverOf(file: string): { server: string; http: string } {
  const text = masked(readFileSync(join(__dirname, file), 'utf8'));
  const at = text.search(/(?:^|[\s;{}])include\s+\/etc\/nginx\/common\/routes(-core)?\.conf;/);
  if (at === -1) throw new Error(`${file} includes no ContentService routes`);
  const servers = [...text.matchAll(/(?:^|\s)server\s*\{/g)].map((m) => {
    const open = m.index + m[0].length - 1;
    return { start: m.index, open, close: closing(text, open) };
  });
  const around = servers.find((s) => s.open < at && at < s.close);
  if (!around) throw new Error(`${file}'s routes are in no server block`);
  let http = text;
  for (const s of [...servers].reverse()) http = http.slice(0, s.start) + http.slice(s.close + 1);
  return { server: ownLevel(text.slice(around.open + 1, around.close)), http: ownLevel(http) };
}

/** The bytes a `client_max_body_size` value allows; 0 is no limit. */
function bodyBytes(value: string): number {
  const parsed = /^(\d+)([kKmMgG]?)$/.exec(value);
  if (!parsed) return NaN;
  const unit: Record<string, number> = { '': 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 };
  const bytes = Number(parsed[1]) * unit[parsed[2].toLowerCase()];
  return bytes === 0 ? Infinity : bytes;
}

/** A directive's value at the location nginx chooses for a URL, in a deployment's file. */
function applied(file: string, within: Location[], url: string, name: string, fallback: string) {
  const location = nginxLocation(url, within);
  if (!location) throw new Error(`no location for ${url} in ${file}`);
  const { server, http } = serverOf(file);
  return (
    [ownLevel(location.body), server, http].map((level) => valueAt(level, name)).find(Boolean) ??
    fallback
  );
}

/**
 * The custom interactors' uploads and token reads are node's on beta (spec
 * 033 T026) and the release server (T025a): production's token store is
 * converted and compared first (T025), then the route moves there. Locally and through the dev proxy too, as on beta. An upload
 * reaches node whole wherever it is answered: request buffering on, and no
 * body cap at or below UPLOAD_MAX_BYTES, so a larger upload is node's own 413
 * (research R6), never nginx's, and never one cut off on the way.
 */
describe('the custom interactors, on beta and the release server', () => {
  const UPLOADS = [
    '/ContentService/interactors/upload/tuple/content',
    '/ContentService/interactors/upload/tuple/form/',
    '/ContentService/interactors/upload/tuple/url?name=x&url=https%3A%2F%2Fexample.org%2Fa.txt',
    '/ContentService/interactors/upload/psicquic/url',
  ];
  const TOKENS = [
    '/ContentService/interactors/token/0123456789abcdef0123456789abcdef',
    '/ContentService/interactors/token/PSI--2033818852/',
    '/ContentService/interactors/token/PSI-0',
  ];
  const NEIGHBOURS = [
    '/ContentService/interactors/upload/tuple',
    '/ContentService/interactors/upload/tuple/contents',
    '/ContentService/interactors/upload/tuple/form/x',
    '/ContentService/interactors/upload/psicquic/url/x',
    '/ContentService/interactors/upload/psicquic',
    '/ContentService/interactors/token',
    '/ContentService/interactors/token/',
    '/ContentService/interactors/token/T1/x',
    '/ContentService/interactors/tokens/T1',
  ];
  for (const url of [...UPLOADS, ...TOKENS]) {
    it(`sends ${url} to node on beta and the release server, locally and through the dev proxy`, async () => {
      expect([
        url,
        nginxTarget(url, deployment('dev.conf')),
        nginxTarget(url, deployment('release.conf')),
        nginxTarget(url, localLocations),
        await proxySendsToNode(url),
      ]).toEqual([url, 'node', 'node', 'node', true]);
    });
    it(`leaves ${url} to Java in production.conf`, () => {
      expect([url, nginxTarget(url, deployment('production.conf'))]).toEqual([url, 'tomcat']);
    });
  }
  for (const url of NEIGHBOURS)
    it(`leaves ${url} to Java on beta and locally; the release server's catch-all is node's`, async () => {
      expect([
        url,
        nginxTarget(url, deployment('dev.conf')),
        nginxTarget(url, deployment('release.conf')),
        nginxTarget(url, localLocations),
        await proxySendsToNode(url),
      ]).toEqual([url, 'tomcat', 'node', 'tomcat', false]);
    });

  // A server's own locations (site-local/release/*.conf on the release host,
  // site-local/production/*.conf on reactome.org, inside the main server
  // block, after the routes) are written as ^~ prefixes, which nginx tries
  // before any regex: one that took these paths would send them past node,
  // and past the body check below. None of the examples may. (The
  // http-level site-local/*.conf holds other hosts' server blocks, which
  // this host's requests never reach.)
  for (const host of ['release', 'production'] as const) {
    const SITE_LOCAL = join(__dirname, 'site-local-examples', host);
    for (const name of readdirSync(SITE_LOCAL).filter((f) => f.endsWith('.conf')))
      it(`takes none of these paths in the ${host} server's ${name} example`, () => {
        const own = parse(readFileSync(join(SITE_LOCAL, name), 'utf8'));
        expect(own.length, 'no location read').toBeGreaterThan(0);
        for (const url of [...UPLOADS, ...TOKENS]) {
          const path = url.split('?')[0];
          const takes = own.filter((l) =>
            l.kind === '='
              ? l.path === path
              : l.kind.startsWith('~')
                ? new RegExp(l.path, l.kind === '~*' ? 'i' : '').test(path)
                : path.startsWith(l.path)
          );
          expect([url, takes.map((l) => l.path)]).toEqual([url, []]);
        }
      });
  }

  // Wherever an upload is answered, node now or Java until the route moves
  // there: a body one byte past UPLOAD_MAX_BYTES must reach the service, so
  // that the 413 is the service's own, and whole, as buffering sends it.
  const max = settings.uploadMaxBytes();
  for (const name of ['dev.conf', 'local.conf', 'release.conf', 'production.conf'])
    for (const url of UPLOADS)
      it(`lets an upload past UPLOAD_MAX_BYTES reach ${url} whole in ${name}`, () => {
        const size = applied(name, deployment(name), url, 'client_max_body_size', '1m');
        const buffering = applied(name, deployment(name), url, 'proxy_request_buffering', 'on');
        expect([name, url, size, bodyBytes(size) > max, buffering]).toEqual([
          name,
          url,
          size,
          true,
          'on',
        ]);
      });
});

/**
 * Java's own neighbours of node routes, which a route matching too much
 * would take: the agreement test above compares the two tables only with
 * each other.
 */
const JAVAS = [
  '/ContentService/data/species/9606',
  '/ContentService/data/species/mainx',
  '/ContentService/data/content/tocx',
  '/ContentService/data/content/toc/X1',
  '/ContentService/data/diseases/X1',
  '/ContentService/data/schema/model/X1',
  '/ContentService/data/query/abridged/R-HSA-109581/stId/x',
  '/ContentService/data/query/R-HSA-109581/more/x',
  '/ContentService/interactors/psicquic/resourcesx',
  '/ContentService/search/facet_queryx',
  // An event's other exports, beside its SBML (spec 015 T066), SBGN and BioPAX (T071).
  '/ContentService/exporter/event/R-HSA-109581.pdf',
  '/ContentService/exporter/event/R-HSA-109581.sbgn.pdf',
  '/ContentService/exporter/event/R-HSA-109581.biopax.pdf',
  '/ContentService/exporter/sbml/R-HSA-109581.sbml',
  '/ContentService/exporter/reaction/R-HSA-6805479/diagramx',
];

describe("Java's neighbours of node routes", () => {
  for (const url of JAVAS)
    it(`leaves ${url} to Java`, async () => {
      for (const variant of [url, slashed(url)])
        expect([variant, nginxTarget(variant), await proxySendsToNode(variant)]).toEqual([
          variant,
          'tomcat',
          false,
        ]);
    });
});

/**
 * A matrix parameter -- a raw ';' in the path -- is node's to refuse with
 * Spring's 404, on any segment and whichever endpoint it would be (spec 006
 * T008): a literal location does not match one, so without the refusal it
 * reached Java, which answers it. An encoded ';' and a ';' in the query
 * string are not one.
 */
describe('a matrix parameter', () => {
  const variants = (url: string) => {
    const at = url.indexOf('?');
    const [path, query] = at === -1 ? [url, ''] : [url.slice(0, at), url.slice(at)];
    const segments = path.split('/');
    return segments
      .slice(2)
      .flatMap((segment, i) =>
        segment
          ? [segments.map((s, j) => (j === i + 2 ? `${s};jsessionid=x` : s)).join('/') + query]
          : []
      );
  };
  for (const url of [...urls, ...JAVAS])
    it(`on any segment of ${url} goes to node to be refused`, async () => {
      for (const variant of variants(url))
        expect([variant, nginxTarget(variant), await proxySendsToNode(variant)]).toEqual([
          variant,
          'node',
          true,
        ]);
    });

  it('reaches Java encoded, as sent, so Java cannot drop it as one', () => {
    // A proxy_pass with a URI part sends nginx's decoded path: %3B arrives at
    // Tomcat as ';', which it drops as a matrix parameter, and
    // /data/query%3Bx/{id} -- no node location's -- is answered by Java as
    // node's /data/query/{id}. Without one, Tomcat gets the path as sent;
    // the AnalysisService's too.
    const core = readFileSync(join(__dirname, 'common', 'routes-core.conf'), 'utf8');
    for (const [service, upstream] of [
      ['ContentService', 'content'],
      ['AnalysisService', 'analysis'],
    ]) {
      const block = new RegExp(`^location /${service}/ \\{([^}]*)\\}`, 'm').exec(core)?.[1] ?? '';
      expect([service, block.match(/^\s*proxy_pass\s+[^;]*;/gm)]).toEqual([
        service,
        [`    proxy_pass http://${upstream};`],
      ]);
    }
  });

  it('is not an encoded one, nor one in the query string', async () => {
    for (const url of [
      '/ContentService/data/pathway/R-HSA-109606%3Bx',
      '/ContentService/data/species/9606?a=1;b=2',
    ])
      expect([url, nginxTarget(url), await proxySendsToNode(url)]).toEqual([url, 'tomcat', false]);
  });
});

/**
 * The release server sends nothing to the Java ContentService (spec 033 User
 * Story 3), so its Tomcat can stop the webapp: its own catch-all, a regex
 * after the shared routes, takes what routes-core.conf's prefix would have
 * sent to Tomcat. The shared routes' regexes come first, with their budgets,
 * and the exact locations still win. Production keeps Java's until T027.
 */
describe('the release server and the Java ContentService', () => {
  const release = deployment('release.conf');
  const production = deployment('production.conf');
  const ANY = [
    ...nodeEndpoints.map(sample),
    '/ContentService/no/such/operation',
    '/ContentService/data/query%3Bx/R-HSA-1',
    '/ContentService/exporter/event/R-HSA-109581.sbgn.pdf',
    '/ContentService/exporter/document/event/R-HSA-109581.pdf/x',
    '/ContentService/interactors/psicquic/molecule/MINT/details',
  ];
  it('sends no ContentService path to Tomcat', () => {
    const java = ANY.flatMap((url) => [url, slashed(url)]).filter(
      (url) => nginxTarget(url, release) === 'tomcat'
    );
    expect(java).toEqual([]);
  });
  it('keeps the shared routes first: their budgets, and their exact locations', () => {
    const image = nginxLocation('/ContentService/exporter/diagram/R-HSA-109581.png', release);
    expect([image?.path, /limit_req\s+zone=render_rate/.test(image?.body ?? '')]).toEqual([
      '^/ContentService/exporter/(diagram|reaction)/[^/]+/?$',
      true,
    ]);
    expect(nginxTarget('/ContentService', release)).toBe('site');
    expect(nginxLocation('/ContentService/data/species/main', release)?.kind).toBe('=');
  });
  it("leaves production's catch-all to Java", () => {
    expect(nginxTarget('/ContentService/no/such/operation', production)).toBe('tomcat');
  });
});

/**
 * The site server's /health names its build and the services behind it: for
 * the server, which asks the site's port on loopback, not for anyone outside.
 */
describe("the site's health report", () => {
  for (const name of [
    'dev.conf',
    'release.conf',
    'production.conf',
    'candidate.conf',
    'local.conf',
  ])
    it(`is not served publicly by ${name}`, () => {
      for (const url of ['/health', '/health/', '/HEALTH', '/Health/']) {
        const location = nginxLocation(url, deployment(name));
        expect([url, location?.target, location?.body.trim()]).toEqual([
          url,
          'none',
          'return 404;',
        ]);
      }
    });

  it('leaves the pages beside it to the site', () => {
    for (const url of ['/healthy', '/health/check', '/about/health'])
      expect([url, nginxTarget(url)]).toEqual([url, 'site']);
  });
});

/**
 * The licensed FoamTree (specs/038 T039): served from the server's own folder
 * in every deployment, by nginx itself, so a server without the file answers
 * nginx's 404 rather than the site's page (test-config.sh runs both cases).
 */
describe('the licensed FoamTree', () => {
  const url = '/reacfoam/foamtree-licensed.js';
  const file = '/etc/nginx/site-local/reacfoam/foamtree.js';
  for (const name of ['dev.conf', 'release.conf', 'production.conf', 'candidate.conf'])
    it(`is the server's own file in ${name}`, () => {
      const location = nginxLocation(url, deployment(name));
      expect([location?.kind, location?.target]).toEqual(['=', 'none']);
      expect(location?.body).toContain(`alias ${file};`);
    });

  it('is the file the operators are told to install', () => {
    const readme = readFileSync(join(__dirname, 'site-local-examples/README.md'), 'utf8');
    expect(readme).toContain(file.replace('/etc/nginx/site-local/', ''));
    expect(readme).toContain(url);
  });

  it('leaves the paths beside it to the site', () => {
    for (const other of ['/reacfoam/', '/reacfoam/foamtree.js', '/reacfoam/foamtree-licensed.js/'])
      expect([other, nginxTarget(other)]).toEqual([other, 'site']);
  });
});

/**
 * The old site's tag pages, `/tag/<name>` (`/tag/release` listed the release
 * news). This site has no tag pages: every one, and anything beneath it,
 * leads to the News page, which nginx answers with a 301 in every deployment.
 */
describe("the old site's tag pages", () => {
  for (const name of [
    'dev.conf',
    'release.conf',
    'production.conf',
    'candidate.conf',
    'local.conf',
  ])
    it(`lead to the News page in ${name}`, () => {
      for (const url of ['/tag', '/tag/', '/tag/release', '/tag/release/', '/tag/a/page/2']) {
        const location = nginxLocation(url, deployment(name));
        expect([url, location?.body.trim()]).toEqual([url, 'return 301 /about/news;']);
      }
    });

  it('leaves the pages beside them to the site', () => {
    for (const url of ['/tags', '/tagged/release', '/about/tag/release'])
      expect([url, nginxTarget(url)]).toEqual([url, 'site']);
  });
});

/**
 * Each upstream at an address of its own. The analysis gateway was first
 * given 127.0.0.1:4320, the MCP server's: deployed, every analysis on beta
 * would have gone to MCP, and the gateway would have failed to start.
 */
describe('the upstreams of each deployment', () => {
  for (const file of [
    'dev.conf',
    'release.conf',
    'production.conf',
    'candidate.conf',
    'local.conf',
  ])
    it(`each has its own address in ${file}`, () => {
      const text = readFileSync(join(__dirname, file), 'utf8');
      const addresses = [...text.matchAll(/^upstream\s+([\w-]+)\s*\{([^}]*)\}/gm)].flatMap(
        ([, name, body]) =>
          [...body.matchAll(/^\s*server\s+([^\s;]+)/gm)].map((m) => [m[1], name] as const)
      );
      const byAddress = new Map<string, string[]>();
      for (const [address, name] of addresses)
        byAddress.set(address, [...(byAddress.get(address) ?? []), name]);
      // Tomcat hosts both Java webapps, so `content`, `analysis` where it goes
      // to Tomcat directly, and `analysis_direct` (ReactomeGSA's calls on dev's
      // name, dev.conf) share its address; nothing else may share one.
      const TOMCAT = new Set(['content', 'analysis', 'analysis_direct']);
      const shared = [...byAddress].filter(
        ([, names]) => names.length > 1 && !names.every((name) => TOMCAT.has(name))
      );
      expect(shared).toEqual([]);
    });
});

/**
 * Beta's BioPAX download (spec 015, User Story 3). Both of the site's
 * download links ask the legacy RESTful service for it, which runs in beta's
 * Tomcat; with no location for it the request fell to the site, which
 * answered its own page under a BioPAX name. Only beta's server block
 * routes it: no other deployment is known to have the service.
 */
describe("beta's BioPAX download (dev.conf)", () => {
  // beta's own HTTPS server block, not every location in the file: the
  // location must be in the block that answers beta's pages.
  const blocks = readFileSync(join(__dirname, 'dev.conf'), 'utf8').split(/^server \{$/m);
  const block = blocks.find(
    (text) => text.includes('server_name beta.reactome.org;') && text.includes('listen 443 ssl;')
  );
  const beta = parse(block ?? '');

  it("reads beta's HTTPS server block", () => {
    expect(block).toBeDefined();
  });
  const route = (url: string) =>
    beta.find((l) => l.kind.startsWith('~') && new RegExp(l.path).test(url))?.target ?? 'none';

  it('sends a Level 3 download, by dbId, to Tomcat', () => {
    expect(route('/ReactomeRESTfulAPI/RESTfulWS/biopaxExporter/Level3/109862')).toBe('tomcat');
  });

  it('routes nothing else of the legacy service', () => {
    for (const url of [
      '/ReactomeRESTfulAPI/RESTfulWS/biopaxExporter/Level2/109862',
      '/ReactomeRESTfulAPI/RESTfulWS/biopaxExporter/Level3/R-HSA-109862',
      '/ReactomeRESTfulAPI/RESTfulWS/queryById/Pathway/109862',
    ])
      expect([url, route(url)]).toEqual([url, 'none']);
  });
});

/**
 * How many of an analysis's identifiers were found (spec 034): the analysis
 * gateway's own answer, which the AnalysisService does not have. nginx sends
 * it, with the rest of /AnalysisService/, to the `analysis` upstream, so it
 * is answered only where that upstream is the gateway; elsewhere Tomcat's 404
 * leaves the phone's summary without the count. The dev proxy sends it to the
 * gateway (proxy-order.spec.ts).
 */
describe("the analysis gateway's identifier counts", () => {
  const COUNTS = [
    '/AnalysisService/token/MjAyNjExMjQwMzQzMDRfMTM%3D/counts/TOTAL',
    '/AnalysisService/token/MjAyNjExMjQwMzQzMDRfMTM%3D/counts/TOTAL/',
  ];
  /** The gateway's port, as its image sets it (deploy/analysis-gateway/Dockerfile). */
  const gatewayPort = /^ENV GATEWAY_PORT=(\d+)$/m.exec(
    readFileSync(join(__dirname, '../analysis-gateway/Dockerfile'), 'utf8')
  )?.[1];
  const analysisAt = (file: string) =>
    /^upstream analysis \{[^}]*?^\s*server\s+([^\s;]+)/m.exec(
      readFileSync(join(__dirname, file), 'utf8')
    )?.[1];
  /** Where `analysis` is still Tomcat, so the count is not answered yet. */
  const NOT_YET = new Set(['release.conf', 'production.conf', 'local.conf']);

  for (const file of ['dev.conf', 'release.conf', 'production.conf', 'local.conf']) {
    it(`sends the count to the analysis upstream in ${file}`, () => {
      for (const url of COUNTS) {
        const location = nginxLocation(url, deployment(file));
        expect([url, upstreamName(location?.body ?? '')]).toEqual([url, 'analysis']);
      }
    });
    it(`has ${NOT_YET.has(file) ? 'not yet ' : ''}the gateway behind it in ${file}`, () => {
      expect(gatewayPort).toBeDefined();
      expect(analysisAt(file)?.endsWith(`:${gatewayPort}`)).toBe(!NOT_YET.has(file));
    });
  }
});

/**
 * The reader's address, as the services behind nginx are told it: one
 * address, the one nginx's real-IP module settled on ($remote_addr: from
 * Cloudflare's header for a request from Cloudflare, else the connection's,
 * or the front door's header on the candidate), in every header a service
 * reads it from. Not `$proxy_add_x_forwarded_for`, which is X-Forwarded-For
 * as the request sent it with that address appended: a list whose first
 * entry anyone can choose, where the content service's search report and
 * Java's read one address. Nor CF-Connecting-IP as a request sent it, which
 * a request reaching the origin directly chooses. Every location that
 * proxies includes upstream-proxy.conf, which sets them, but for the few
 * below that keep the reader from a third party or set their own.
 * deploy/nginx/test-config.sh sends a request through each image to see it.
 */
describe("the reader's address upstream", () => {
  /** A file's text without comments or quoted strings, whose braces are not blocks. */
  const plain = (text: string) => text.replace(/#.*$/gm, '').replace(/"[^"\n]*"/g, '""');
  const files = readdirSync(__dirname, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.conf$/.test(file))
    .map((file) => [file, plain(readFileSync(join(__dirname, file), 'utf8'))] as const);
  const ADDRESS_HEADERS = ['X-Forwarded-For', 'X-Real-IP', 'CF-Connecting-IP'];

  /** Each block (or file, outside any) that has a proxy_pass, by its file and target. */
  const proxying = files.flatMap(([file, text]) => {
    const found: { file: string; target: string; body: string }[] = [];
    const open: number[] = [];
    for (let at = 0; at < text.length; at++) {
      if (text[at] === '{') open.push(at);
      else if (text[at] === '}') {
        const from = open.pop() ?? 0;
        // The innermost block: anything nested was cut out as it closed.
        const body = text.slice(from, at + 1);
        const target = /(?:^|[\s;{])proxy_pass\s+([^;\s]+);/.exec(body)?.[1];
        if (target !== undefined) found.push({ file, target, body });
        text = text.slice(0, from) + ' '.repeat(at + 1 - from) + text.slice(at + 1);
      }
    }
    const target = /(?:^|[\s;{])proxy_pass\s+([^;\s]+);/.exec(text)?.[1];
    if (target !== undefined) found.push({ file, target, body: text });
    return found;
  });
  const includesProxy = (body: string) =>
    /include\s+\/etc\/nginx\/common\/(upstream|content-node)-proxy\.conf;/.test(body);
  const sets = (body: string, header: string) =>
    [...body.matchAll(new RegExp(`proxy_set_header\\s+${header}\\s+([^;\\s]+);`, 'gi'))].map(
      (m) => m[1]
    );
  /** Where upstream-proxy.conf is not included, and what each does instead. */
  const OWN_HEADERS: Record<string, (body: string) => boolean> = {
    // ReactomeGSA's server, a third party: the reader's address not sent.
    'common/routes.conf https://$gsa_upstream': (body) =>
      ADDRESS_HEADERS.every((header) => sets(body, header).join() === '""'),
    // The download site: no request header of the reader's at all.
    'common/download-proxy.conf https://download_site': (body) =>
      /proxy_pass_request_headers\s+off;/.test(body),
    // dev's front door: the reader alone, for dev's nginx to believe.
    'dev.conf https://candidate': (body) => sets(body, 'X-Forwarded-For').join() === '$remote_addr',
  };

  it('reads every configuration and every proxying block', () => {
    expect(files.map(([file]) => file)).toEqual(
      expect.arrayContaining([
        'production.conf',
        'candidate.conf',
        'common/upstream-proxy.conf',
        'site-local-examples/production/chat-personal.conf',
      ])
    );
    expect(proxying.length).toBeGreaterThan(20);
  });

  it('sets the address headers wherever a location proxies', () => {
    for (const { file, target, body } of proxying) {
      const key = `${file} ${target}`;
      const own = OWN_HEADERS[key];
      expect([key, own ? own(body) : includesProxy(body)]).toEqual([key, true]);
    }
    const listed = new Set(proxying.map(({ file, target }) => `${file} ${target}`));
    for (const key of Object.keys(OWN_HEADERS)) expect([key, listed.has(key)]).toEqual([key, true]);
  });

  it('is never passed on as a list', () => {
    for (const [file, text] of files) {
      expect([file, text.match(/\$proxy_add_x_forwarded_for/g)]).toEqual([file, null]);
    }
  });

  it('is $remote_addr, or nothing, wherever an address header is set', () => {
    const proxy = files.find(([file]) => file === 'common/upstream-proxy.conf')?.[1] ?? '';
    for (const header of ADDRESS_HEADERS)
      expect([header, sets(proxy, header)]).toEqual([header, ['$remote_addr']]);
    for (const [file, text] of files) {
      for (const header of ADDRESS_HEADERS) {
        for (const value of sets(text, header)) {
          expect([file, header, ['$remote_addr', '""'].includes(value)]).toEqual([
            file,
            header,
            true,
          ]);
        }
      }
    }
  });
});
