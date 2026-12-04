/**
 * What the ORCID specs that serve the content service against the stub
 * share: the settings that switch ORCID on against it, a server on a
 * loopback port, the cookies, and the sign-in's journey through the stub.
 * Each spec keeps its own wrapper for what it records or returns.
 *
 * No vitest here, and nothing done on load: tools/load.spec.ts loads every
 * module at the top of this folder under Node.
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export const SITE = 'https://site.example';
export const CALLBACK = `${SITE}/content/orcid/callback`;
export const SESSION_COOKIE = '__Host-reactome_orcid';
export const PENDING_COOKIE = '__Host-reactome_orcid_pending';

/** The settings that switch ORCID on against the stub at `stub.base`, and any more. */
export function stubSettings(
  stub: { clientId: string; clientSecret: string; base: string },
  more: Record<string, string> = {}
): Record<string, string> {
  return {
    ORCID_CLIENT_ID: stub.clientId,
    ORCID_CLIENT_SECRET: stub.clientSecret,
    ORCID_AUTH_BASE: stub.base,
    ORCID_API_BASE: stub.base,
    ORCID_REDIRECT_URI: CALLBACK,
    SITE_ORIGIN: SITE,
    WORK_SITE_ORIGIN: SITE,
    ORCID_CLAIM_LOG: '/var/placeholder/orcid-claims.jsonl',
    ORCID_STUB: '1',
    ORCID_TIMEOUT_MS: '2000',
    ...more,
  };
}

/** Every setting a spec may have set, for its teardown to delete. */
export const SETTING_NAMES = [
  ...Object.keys(stubSettings({ clientId: '', clientSecret: '', base: '' })),
  'ORCID_TEST_PERSON',
];

/** `name=value` of a Set-Cookie by its name, or undefined. */
export function cookieOf(response: Response, name: string): string | undefined {
  return response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0] ?? '')
    .find((pair) => pair.startsWith(`${name}=`));
}

/** A server listening on a loopback port: its address, and its end. */
export interface Served {
  base: string;
  close(): Promise<void>;
}

/** Listens on a free loopback port; `close` drops kept-alive connections too. */
export async function listen(app: { listen(port: number, host: string): Server }): Promise<Served> {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  return {
    base: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** Sends a request to the service, by path; a spec's own may record what it answers. */
export type Send = (path: string, init?: RequestInit) => Promise<Response>;

/**
 * The sign-in up to ORCID's answer, in a browser holding `session` (or
 * none): the sign-in's answer, the pending cookie it set, and the address
 * the stub sends the browser back to. The stub decides as told beforehand.
 */
export async function toCallback(
  send: Send,
  { session = '', returnTo }: { session?: string; returnTo?: string } = {}
): Promise<{ start: Response; pending: string; back: URL }> {
  const path =
    returnTo === undefined
      ? '/orcid/sign-in'
      : `/orcid/sign-in?return=${encodeURIComponent(returnTo)}`;
  const start = await send(path, { headers: session ? { Cookie: session } : {} });
  const authorize = await fetch(start.headers.get('location') ?? '', { redirect: 'manual' });
  return {
    start,
    pending: cookieOf(start, PENDING_COOKIE) ?? '',
    back: new URL(authorize.headers.get('location') ?? ''),
  };
}

/** The callback, with the pending cookie and the browser's session. */
export function callback(send: Send, back: URL, pending: string, session = ''): Promise<Response> {
  return send(`${back.pathname}${back.search}`, {
    headers: { Cookie: [pending, session].filter(Boolean).join('; ') },
  });
}

/** A whole sign-in; the new session's cookie, or an error when there is none. */
export async function signInCookie(send: Send, session = ''): Promise<string> {
  const { pending, back } = await toCallback(send, { session });
  const cookie = cookieOf(await callback(send, back, pending, session), SESSION_COOKIE);
  if (!cookie) throw new Error('no session');
  return cookie;
}
