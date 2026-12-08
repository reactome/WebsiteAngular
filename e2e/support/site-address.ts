/**
 * Reaching a published site at an address of our choosing: E2E_SITE_ADDRESS.
 *
 * The release checks run against a site behind an edge (Cloudflare) that turns
 * automated visitors away, and from the machine that serves the site, going out
 * through the edge and back in is the long way round to the server next door.
 * Given an address, every request for the site's host goes there instead, the
 * way curl's `--resolve` does it, keeping the host name -- so the site's
 * certificate, its virtual host and its own links are all as a reader has them:
 *
 *   E2E_BASE_URL=https://<site> E2E_SITE_ADDRESS=127.0.0.1 npm run e2e:release
 *
 * Two things make a request, and both are pointed: the browser, by its host
 * resolver rule, and the test's own API requests, which Playwright makes from
 * Node and resolve through Node's `dns` module.
 */
import dns from 'node:dns';
import { isIP } from 'node:net';
import type { LaunchOptions } from '@playwright/test';

/** The host to map and where to, when both are given; undefined otherwise. */
export function siteAddress(
  baseURL: string | undefined,
  address: string | undefined
): { host: string; address: string } | undefined {
  if (!baseURL || !address) return undefined;
  if (!isIP(address)) throw new Error(`E2E_SITE_ADDRESS must be an IP address, not ${address}`);
  return { host: new URL(baseURL).hostname, address };
}

/** The browser's half: its resolver, and the checks a loopback address trips. */
export function browserOptions(map: { host: string; address: string }): LaunchOptions {
  return {
    args: [
      `--host-resolver-rules=MAP ${map.host} ${map.address}`,
      // A partner's page (e2e/release/embed.spec.ts) is a public origin, and
      // Chrome refuses a public page's requests to a loopback or private
      // address; here that address is the site.
      '--disable-features=LocalNetworkAccessChecks',
    ],
  };
}

type Lookup = typeof dns.promises.lookup;

/**
 * Node's half: lookups of the host answer the address. Playwright resolves an
 * API request's host with `dns.promises.lookup`, once per address family, so a
 * family the address is not answers nothing.
 */
export function resolveInNode(map: { host: string; address: string }): void {
  const family = isIP(map.address);
  const original: Lookup = dns.promises.lookup.bind(dns.promises);
  const lookup = (hostname: string, options?: dns.LookupOptions | number) => {
    if (hostname.toLowerCase() !== map.host.toLowerCase()) {
      return original(hostname, options as dns.LookupOptions);
    }
    const asked = typeof options === 'number' ? options : (options?.family ?? 0);
    const wanted = asked === 'IPv4' ? 4 : asked === 'IPv6' ? 6 : asked;
    const found = wanted && wanted !== family ? [] : [{ address: map.address, family }];
    const all = typeof options === 'object' && options.all;
    if (all) return Promise.resolve(found);
    const first = found[0];
    // Never DNS's answer for the host: that is the edge, which this is here to avoid.
    return first
      ? Promise.resolve(first)
      : Promise.reject(
          Object.assign(new Error(`no IPv${wanted} address for ${hostname}`), { code: 'ENOTFOUND' })
        );
  };
  dns.promises.lookup = lookup as Lookup;
}
