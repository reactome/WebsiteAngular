/**
 * The contact endpoint's server-attested ORCID iD (spec 031 T029, FR-039):
 * through the whole service, signed in through the stub ORCID, Turnstile a
 * local stand-in and SES's client spied on, so nothing is sent. C37.
 */
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import type { SendEmailCommand } from '@aws-sdk/client-sesv2';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrcidContactSubject } from '../../projects/contract/orcid.ts';
import { app } from './server.ts';
import { TOKEN_PARAMETER } from './contact-endpoints.ts';
import { startStubOrcid } from '../orcid-stub/stub.ts';
import { PLACEHOLDERS, PLACEHOLDER_RESEARCHER } from '../orcid-stub/placeholders.ts';
import {
  CALLBACK,
  SETTING_NAMES,
  SITE,
  listen,
  signInCookie,
  stubSettings,
  type Send,
  type Served,
} from '../orcid-stub/harness.ts';

process.env['AWS_EC2_METADATA_DISABLED'] = 'true';

const SUBJECT: OrcidContactSubject = '[ORCID] Please add my orcid into Reactome';
const CONTACT_SETTINGS = [
  'CONTACT_SUPPORT_ADDRESS',
  'CLOUDFLARE_SECRET_KEY',
  'TURNSTILE_VERIFY_URL',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
];

const stub = await startStubOrcid({ redirectUris: [CALLBACK], workOrigin: SITE });

/** Turnstile, passing every token. */
let turnstile: Server;
beforeAll(async () => {
  turnstile = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end('{"success":true}');
  });
  await new Promise<void>((resolve) => turnstile.listen(0, '127.0.0.1', () => resolve()));
});
afterAll(async () => {
  await new Promise<void>((resolve) => turnstile.close(() => resolve()));
  await stub.close();
});

let served: Served | undefined;
let base = '';
const send: Send = (path, init = {}) => fetch(`${base}${path}`, { redirect: 'manual', ...init });
/** The message bodies SES was handed. */
let sent: string[] = [];

beforeEach(async () => {
  Object.assign(process.env, stubSettings(stub), {
    CONTACT_SUPPORT_ADDRESS: 'support@example.org',
    CLOUDFLARE_SECRET_KEY: 'test-secret',
    TURNSTILE_VERIFY_URL: `http://127.0.0.1:${(turnstile.address() as AddressInfo).port}/`,
    // Placeholders: the client's send is replaced, so nothing is signed or sent.
    AWS_ACCESS_KEY_ID: 'placeholder',
    AWS_SECRET_ACCESS_KEY: 'placeholder',
  });
  sent = [];
  vi.spyOn(SESv2Client.prototype, 'send').mockImplementation(((command: SendEmailCommand) => {
    sent.push(command.input.Content?.Simple?.Body?.Text?.Data ?? '');
    return Promise.resolve({ MessageId: 'stub' });
  }) as unknown as SESv2Client['send']);
  stub.approveAs(PLACEHOLDER_RESEARCHER);
  served = await listen(app());
  base = served.base;
});
afterEach(async () => {
  for (const name of [...SETTING_NAMES, ...CONTACT_SETTINGS]) delete process.env[name];
  vi.restoreAllMocks();
  await served?.close();
  served = undefined;
});

/** Posts the help-desk form, from the site unless another origin is given. */
function contact(
  cookie: string,
  fields: { subject?: string; message?: string } = {},
  origin: string | null = SITE
): Promise<Response> {
  const body = new URLSearchParams({
    contactName: 'A Researcher',
    mailAddress: 'researcher@example.org',
    subject: fields.subject ?? SUBJECT,
    message: fields.message ?? 'Please add my ORCID.',
    [TOKEN_PARAMETER]: 'token',
  });
  return fetch(`${base}/ContentService/contact`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(origin ? { Origin: origin } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body.toString(),
  });
}

const LINE = `\n\n----- Added by the server -----\nSigned-in ORCID iD: ${PLACEHOLDER_RESEARCHER.orcid}`;

describe('POST /contact, signed in to ORCID (C37)', () => {
  it("adds the session's iD after the message, whatever iD the visitor typed", async () => {
    const cookie = await signInCookie(send);
    const typed = `My iD is ${PLACEHOLDERS.find((one) => one.orcid !== PLACEHOLDER_RESEARCHER.orcid)?.orcid ?? ''}.`;
    expect((await contact(cookie, { message: typed })).status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(new RegExp(`\\n\\n${typed.replace('.', '\\.')}${LINE}$`));
  });

  it('adds nothing from another origin, without a session, or under another subject', async () => {
    const cookie = await signInCookie(send);
    expect((await contact(cookie, {}, 'https://sibling.site.example')).status).toBe(200);
    expect((await contact(cookie, {}, null)).status).toBe(200);
    expect((await contact('')).status).toBe(200);
    expect((await contact(cookie, { subject: 'A question' })).status).toBe(200);
    expect(sent).toHaveLength(4);
    for (const body of sent) expect(body).not.toContain('Added by the server');
  });

  it('adds nothing once the session has ended', async () => {
    const cookie = await signInCookie(send);
    const out = await fetch(`${base}/orcid/disconnect`, {
      method: 'POST',
      headers: { Origin: SITE, Cookie: cookie },
    });
    expect(out.status).toBe(204);
    expect((await contact(cookie)).status).toBe(200);
    expect(sent[0]).not.toContain('Added by the server');
  });
});
