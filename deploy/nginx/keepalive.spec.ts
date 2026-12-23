/**
 * nginx's pooled connections to each backend are let go before the backend
 * lets them go.
 *
 * An upstream with `keepalive` keeps idle connections for reuse, for
 * `keepalive_timeout` (60 s when it is not set). A backend that closes an idle
 * connection sooner leaves the pool holding one that is already gone: the next
 * request sent on it is reset, and nginx does not send a POST again, so it is
 * answered 502. Node closes an idle connection after 5 s
 * (server.keepAliveTimeout, the default where a service sets none), so a pool
 * in front of node lets go after 4 s, as `site` always has.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = import.meta.dirname;
/** Every deployment's configuration, and what they share (common/: the download site's pool). */
const CONFIGS = [
  ...readdirSync(DIR).filter((name) => name.endsWith('.conf')),
  ...readdirSync(path.join(DIR, 'common'))
    .filter((name) => name.endsWith('.conf'))
    .map((name) => path.join('common', name)),
];

/**
 * The idle timeout, in seconds, of each backend that names one, as it
 * answers (`Keep-Alive: timeout=`), measured against the running services:
 * node's default for the site, the content service, the render service and
 * MCP, and the analysis gateway's own (tools/analysis-gateway/gateway.ts).
 * The chatbot sends no such header: its 5 s is uvicorn's default
 * (`--timeout-keep-alive`), measured as dev.conf's chatbot upstream says. The
 * pool must let go before it.
 */
const BACKEND_IDLE_S: Record<string, number> = {
  site: 5,
  content_node: 5,
  render: 5,
  mcp: 5,
  chatbot: 5,
};
/**
 * dev's `analysis` is the gateway in front of the AnalysisService, whose
 * idle timeout is its own: read from its start, so a change there is seen here.
 */
const GATEWAY_IDLE_S = gatewayIdleSeconds();
function gatewayIdleSeconds(): number {
  const gateway = readFileSync(path.join(DIR, '../../tools/analysis-gateway/gateway.ts'), 'utf8');
  const ms = /^\s*server\.keepAliveTimeout = ([\d_]+);/m.exec(gateway)?.[1];
  if (ms === undefined) throw new Error('gateway.ts sets no server.keepAliveTimeout');
  return Number(ms.replaceAll('_', '')) / 1000;
}
/**
 * The pooled backends that name no idle timeout of their own, so any pool
 * timeout is let go first: Tomcat (`content`, and `analysis` but on dev), the
 * DeltaSignal server (measured past 25 s, dev.conf) and the download site. A
 * pool with a name in none of these lists fails, so a new one is not skipped.
 */
const NO_IDLE_TIMEOUT = new Set([
  'content',
  'analysis',
  'analysis_direct',
  'deltasignal',
  'download_site',
]);

interface Upstream {
  config: string;
  name: string;
  keepalive: boolean;
  timeout: number | undefined;
}

/** Seconds in an nginx time: `4s`, `500ms`, `1m`, or a bare number of seconds. */
function seconds(value: string): number {
  const match = /^(\d+)(ms|s|m)?$/.exec(value);
  if (!match) throw new Error(`not an nginx time: ${value}`);
  const n = Number(match[1]);
  return match[2] === 'ms' ? n / 1000 : match[2] === 'm' ? n * 60 : n;
}

/** Every upstream block of a configuration, with its pool and timeout. */
function upstreams(config: string): Upstream[] {
  // Comments first, so a brace or a directive in one is neither a block's end nor a setting.
  const text = readFileSync(path.join(DIR, config), 'utf8').replace(/#.*$/gm, '');
  return [...text.matchAll(/^\s*upstream\s+(\S+)\s*\{([^}]*)\}/gm)].map(
    ([, name = '', directives = '']) => {
      const timeout = /^\s*keepalive_timeout\s+(\S+);/m.exec(directives)?.[1];
      return {
        config,
        name,
        keepalive: /^\s*keepalive\s+\d+;/m.test(directives),
        timeout: timeout === undefined ? undefined : seconds(timeout),
      };
    }
  );
}

const pooled = CONFIGS.flatMap(upstreams).filter((upstream) => upstream.keepalive);

describe("nginx's connection pools", () => {
  it('finds the pools it checks', () => {
    expect(CONFIGS).toContain('production.conf');
    expect(pooled.map((u) => `${u.config} ${u.name}`)).toContain('production.conf content_node');
    expect(pooled.map((u) => `${u.config} ${u.name}`)).toContain(
      'common/download-site.conf download_site'
    );
    // Every upstream block is read, however it is commented or indented.
    for (const config of CONFIGS) {
      const text = readFileSync(path.join(DIR, config), 'utf8').replace(/#.*$/gm, '');
      expect(upstreams(config), config).toHaveLength(text.match(/^\s*upstream\s/gm)?.length ?? 0);
    }
  });

  it.each(pooled.map((u) => [`${u.config} ${u.name}`, u] as const))(
    '%s says how long it keeps an idle connection',
    (_, upstream) => {
      expect(upstream.timeout).toBeDefined();
    }
  );

  it.each(pooled.map((u) => [`${u.config} ${u.name}`, u] as const))(
    '%s lets an idle connection go before its backend does',
    (_, upstream) => {
      const idle =
        upstream.config === 'dev.conf' && upstream.name === 'analysis'
          ? GATEWAY_IDLE_S
          : BACKEND_IDLE_S[upstream.name];
      if (idle === undefined) {
        // A backend that names no idle timeout of its own, or one this does not know.
        expect(NO_IDLE_TIMEOUT, 'a pool this does not know: name its backend above').toContain(
          upstream.name
        );
        return;
      }
      expect(upstream.timeout ?? 60).toBeLessThan(idle);
    }
  );

  it("reads the gateway's idle timeout from its code", () => {
    expect(GATEWAY_IDLE_S).toBeGreaterThan(0);
  });

  it('reads nginx times as nginx does', () => {
    expect([seconds('4s'), seconds('500ms'), seconds('1m'), seconds('10')]).toEqual([
      4, 0.5, 60, 10,
    ]);
  });
});
