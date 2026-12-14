import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { settings } from '../../tools/content-node/settings.ts';

/**
 * A page's own requests must fit inside the per-client limits.
 *
 * Over HTTP/2 nginx counts every stream against `limit_conn`, so the limit is
 * the number of requests one visitor may have in flight at once. A cold load of
 * the Pathway Browser or the home page asks for about 40 files, 28 or more of
 * them in flight together; beta's limit of 24 refused the rest with 503, and a
 * page missing script chunks is blank. Measured with a fresh browser on beta's
 * origin, 13 Oct 2026.
 */
const A_PAGE_IN_FLIGHT = 40;

function limitConns(file: string): number[] {
  const conf = readFileSync(join(__dirname, file), 'utf8');
  return [...conf.matchAll(/^\s*limit_conn\s+\S+\s+(\d+);/gm)].map((m) => Number(m[1]));
}

describe('per-client request limits', () => {
  for (const file of ['dev.conf', 'release.conf', 'production.conf', 'candidate.conf']) {
    it(`${file} lets one page's requests through at once`, () => {
      const limits = limitConns(file);
      expect(limits.length, 'no limit_conn found').toBeGreaterThan(0);
      for (const limit of limits) expect(limit).toBeGreaterThanOrEqual(A_PAGE_IN_FLIGHT);
    });
  }
});

/**
 * Uploads must reach the services: Java's own cap is 50 MiB, and a result for
 * many samples is several megabytes. local.conf once set nothing, so nginx's
 * 1 MB default refused local uploads that every deployment accepted.
 */
const JAVA_UPLOAD_CAP_MB = 50;

describe('request body limits', () => {
  for (const file of [
    'dev.conf',
    'release.conf',
    'production.conf',
    'candidate.conf',
    'local.conf',
  ]) {
    it(`${file} lets an upload of Java's size through`, () => {
      // The contact form's location is held smaller on purpose, a form of a
      // few fields (routes.spec.ts holds it at 64k); every other value counts.
      const conf = readFileSync(join(__dirname, file), 'utf8').replace(
        /location ~ \^\/ContentService\/contact\/\?\$ \{[^}]*\}/g,
        ''
      );
      // Every value, in any unit nginx takes: matching only "64m" let a smaller
      // limit written as "512k" pass unseen. A value it cannot read fails.
      const values = [...conf.matchAll(/^\s*client_max_body_size\s+(\S+);/gm)].map((m) => m[1]);
      expect(values.length, 'no client_max_body_size').toBeGreaterThan(0);
      const unit: Record<string, number> = { '': 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 };
      for (const value of values) {
        const parsed = /^(\d+)([kKmMgG]?)$/.exec(value);
        const bytes = parsed ? Number(parsed[1]) * unit[parsed[2].toLowerCase()] : NaN;
        expect([value, bytes >= JAVA_UPLOAD_CAP_MB * 1024 ** 2]).toEqual([value, true]);
      }
    });
  }
});

/**
 * A custom PSICQUIC token's read must end in node's own answer (its 504
 * envelope with "timed out"), not in nginx's HTML 504: so it stops fetching,
 * at CUSTOM_PSICQUIC_REQUEST_MS, while nginx still waits for it, with time
 * left to write the answer.
 */
describe("a custom PSICQUIC token's read", () => {
  const MARGIN_MS = 10_000;
  const proxied = readFileSync(join(__dirname, 'common/content-node-proxy.conf'), 'utf8');
  const seconds = (conf: string) =>
    [...conf.matchAll(/(?:^|[\s;{])proxy_read_timeout\s+(\d+)s;/g)].map((m) => Number(m[1]));

  it('ends before nginx stops waiting for node', () => {
    const [nginxSeconds] = seconds(proxied);
    expect(nginxSeconds).toBeGreaterThan(0);
    delete process.env['CUSTOM_PSICQUIC_REQUEST_MS'];
    expect(settings.customPsicquicRequestMs() + MARGIN_MS).toBeLessThanOrEqual(
      (nginxSeconds ?? 0) * 1000
    );
  });

  for (const file of ['dev.conf', 'local.conf', 'common/routes-core.conf']) {
    it(`${file} proxies a token read with content-node-proxy.conf's timeout alone`, () => {
      const conf = readFileSync(join(__dirname, file), 'utf8');
      const location = /location ~ \^\/ContentService\/interactors\/token\/[^{]*\{([^}]*)\}/.exec(
        conf
      );
      // Not routed to node there yet (spec 033 T025a): nothing to hold.
      if (!location) return;
      const body = location[1] ?? '';
      expect(body).toContain('include /etc/nginx/common/content-node-proxy.conf;');
      expect(seconds(body)).toEqual([]);
    });
  }
});
