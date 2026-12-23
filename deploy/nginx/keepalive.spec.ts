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
 * The ports of the services behind nginx, as `.env.example` lists them: today's
 * (beta's, and every single-project host's) and the candidate's. A pool is
 * checked against the service on the port its `server` names, so moving one
 * onto another service (dev's `analysis` onto the gateway) is checked against
 * that service's timeout, whatever the upstream is called.
 */
function portsOf(setting: string): number[] {
  const example = readFileSync(path.join(DIR, '../../.env.example'), 'utf8');
  const ports = [...example.matchAll(new RegExp(`^# ${setting}=(\\d+)\\b`, 'gm'))].map(
    ([, port = '']) => Number(port)
  );
  if (ports.length === 0) throw new Error(`.env.example lists no ${setting}`);
  return ports;
}

/**
 * The analysis gateway's idle timeout is its own: read from its start, so a
 * change there is seen here.
 */
const GATEWAY_IDLE_S = gatewayIdleSeconds();
function gatewayIdleSeconds(): number {
  const gateway = readFileSync(path.join(DIR, '../../tools/analysis-gateway/gateway.ts'), 'utf8');
  const ms = /^\s*server\.keepAliveTimeout = ([\d_]+);/m.exec(gateway)?.[1];
  if (ms === undefined) throw new Error('gateway.ts sets no server.keepAliveTimeout');
  return Number(ms.replaceAll('_', '')) / 1000;
}

/**
 * The idle timeout, in seconds, of the backend on each port, as it answers
 * (`Keep-Alive: timeout=`), measured against the running services: node's
 * default for the site, the content service, the render service and MCP; the
 * gateway's own; Tomcat's default keepAliveTimeout, measured at 20.0 s (the
 * configurations' `content` upstreams say so). The chatbot sends no such
 * header: its 5 s is uvicorn's default (`--timeout-keep-alive`), measured as
 * dev.conf's chatbot upstream says. The pool must let go before it.
 */
const BACKEND_IDLE_S = new Map<number, number>([
  ...['SITE_PORT', 'CONTENT_NODE_PORT', 'RENDER_PORT', 'MCP_PORT'].flatMap((setting) =>
    portsOf(setting).map((port) => [port, 5] as const)
  ),
  ...portsOf('ANALYSIS_GATEWAY_PORT').map((port) => [port, GATEWAY_IDLE_S] as const),
  [8080, 20], // Tomcat: the Java services
  [8000, 5], // the chatbot
]);
/**
 * The pooled backends with no idle timeout known to be shorter than any pool's,
 * so any pool timeout is let go first: the DeltaSignal server (it held an idle
 * socket past 25 s when measured, dev.conf) and the download site. A pool in
 * front of a port in neither list fails, so a new one is not skipped.
 */
const NO_IDLE_TIMEOUT = new Set([8090, 443]);

interface Upstream {
  config: string;
  name: string;
  /** The port of its (first) `server`. */
  port: number | undefined;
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
      const port = /^\s*server\s+\S*:(\d+)[\s;]/m.exec(directives)?.[1];
      return {
        config,
        name,
        port: port === undefined ? undefined : Number(port),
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
      expect(upstream.port, 'a pool whose server names no port').toBeDefined();
      const port = upstream.port ?? 0;
      const idle = BACKEND_IDLE_S.get(port);
      if (idle === undefined) {
        // A backend that names no idle timeout of its own, or one this does not know.
        expect(
          NO_IDLE_TIMEOUT,
          `a pool in front of port ${port}: name its backend above`
        ).toContain(port);
        return;
      }
      expect(upstream.timeout ?? 60).toBeLessThan(idle);
    }
  );

  it("reads the gateway's idle timeout from its code, and each service's ports", () => {
    expect(GATEWAY_IDLE_S).toBeGreaterThan(0);
    // dev's `analysis` is the gateway, everywhere else's Tomcat: both checked by port.
    const analysis = (config: string) =>
      pooled.find((u) => u.config === config && u.name === 'analysis')?.port ?? 0;
    expect(BACKEND_IDLE_S.get(analysis('dev.conf'))).toBe(GATEWAY_IDLE_S);
    expect(BACKEND_IDLE_S.get(analysis('production.conf'))).toBe(20);
    expect(BACKEND_IDLE_S.get(4201)).toBe(5); // the candidate's site
  });

  it('reads nginx times as nginx does', () => {
    expect([seconds('4s'), seconds('500ms'), seconds('1m'), seconds('10')]).toEqual([
      4, 0.5, 60, 10,
    ]);
  });
});
