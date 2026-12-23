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
const CONFIGS = readdirSync(DIR).filter((name) => name.endsWith('.conf'));

/**
 * The idle timeout, in seconds, of each backend that names one, as it
 * answers (`Keep-Alive: timeout=`), measured against the running services:
 * node's default for the site, the content service, the render service and
 * MCP; the analysis gateway's own (tools/analysis-gateway/gateway.ts); and
 * uvicorn's default for the chatbot. The pool must let go before it.
 */
const BACKEND_IDLE_S: Record<string, number> = {
  site: 5,
  content_node: 5,
  render: 5,
  mcp: 5,
  chatbot: 5,
};
/** dev's `analysis` is the gateway in front of the AnalysisService. */
const GATEWAY_IDLE_S = 15;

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
  const text = readFileSync(path.join(DIR, config), 'utf8');
  return [...text.matchAll(/^upstream\s+(\S+)\s*\{([^}]*)\}/gm)].map(([, name = '', body = '']) => {
    const directives = body.replace(/#.*$/gm, '');
    const timeout = /^\s*keepalive_timeout\s+(\S+);/m.exec(directives)?.[1];
    return {
      config,
      name,
      keepalive: /^\s*keepalive\s+\d+;/m.test(directives),
      timeout: timeout === undefined ? undefined : seconds(timeout),
    };
  });
}

const pooled = CONFIGS.flatMap(upstreams).filter((upstream) => upstream.keepalive);

describe("nginx's connection pools", () => {
  it('finds the pools it checks', () => {
    expect(CONFIGS).toContain('production.conf');
    expect(pooled.map((u) => `${u.config} ${u.name}`)).toContain('production.conf content_node');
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
      if (idle === undefined) return; // a backend that names no idle timeout of its own
      expect(upstream.timeout ?? 60).toBeLessThan(idle);
    }
  );

  it('reads nginx times as nginx does', () => {
    expect([seconds('4s'), seconds('500ms'), seconds('1m'), seconds('10')]).toEqual([
      4, 0.5, 60, 10,
    ]);
  });
});
