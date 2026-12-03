// @vitest-environment node
/**
 * The ORCID feature's on/off rule (spec 031, R8, FR-020, FR-022): checks C16
 * (its settings part: the routes' 404s come with the router, T011) and C44
 * (its start-up part). The iD is ORCID's documented example; the client and
 * secret are placeholders.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { orcidSettings } from './settings.ts';

const SANDBOX = {
  ORCID_CLIENT_ID: 'APP-PLACEHOLDER0000',
  ORCID_CLIENT_SECRET: 'placeholder-secret',
  ORCID_AUTH_BASE: 'https://sandbox.orcid.org',
  ORCID_API_BASE: 'https://api.sandbox.orcid.org',
  ORCID_REDIRECT_URI: 'https://site.example/content/orcid/callback',
  SITE_ORIGIN: 'https://site.example',
  WORK_SITE_ORIGIN: 'https://public.example',
  ORCID_CLAIM_LOG: '/var/placeholder/orcid-claims.jsonl',
};
const NAMES = [...Object.keys(SANDBOX), 'ORCID_TEST_PERSON', 'ORCID_PRODUCTION', 'ORCID_STUB'];
const EXAMPLE_ID = '0000-0002-1825-0097';

function given(values: Record<string, string>) {
  for (const [name, value] of Object.entries(values)) process.env[name] = value;
}

function reset() {
  for (const name of NAMES) delete process.env[name];
  given(SANDBOX);
}

beforeEach(reset);
afterEach(() => {
  for (const name of NAMES) delete process.env[name];
});

describe('orcidSettings: on only when every setting is present and valid', () => {
  it('is on with the sandbox', () => {
    expect(orcidSettings()).toMatchObject({
      enabled: true,
      environment: 'sandbox',
      authBase: SANDBOX.ORCID_AUTH_BASE,
      apiBase: SANDBOX.ORCID_API_BASE,
      testPerson: undefined,
    });
  });

  it.each(Object.keys(SANDBOX))('is off without %s, and says which', (name) => {
    process.env[name] = ' ';
    expect(orcidSettings()).toEqual({ enabled: false, problem: `${name} is not set` });
  });

  it('is off with no settings at all', () => {
    for (const name of NAMES) delete process.env[name];
    expect(orcidSettings()).toMatchObject({
      enabled: false,
      problem: 'ORCID_CLIENT_ID is not set',
    });
  });
});

describe("orcidSettings: ORCID's hosts against FR-020's allowlist", () => {
  it.each([
    ['case', 'https://Sandbox.orcid.org', 'https://api.sandbox.orcid.org'],
    ['a trailing dot', 'https://sandbox.orcid.org.', 'https://api.sandbox.orcid.org'],
    ['a port', 'https://sandbox.orcid.org', 'https://api.sandbox.orcid.org:443'],
    ['a path', 'https://sandbox.orcid.org/oauth', 'https://api.sandbox.orcid.org'],
    ['a trailing slash', 'https://sandbox.orcid.org', 'https://api.sandbox.orcid.org/'],
    ['plain http', 'http://sandbox.orcid.org', 'http://api.sandbox.orcid.org'],
    ['a suffix', 'https://sandbox.orcid.org.example', 'https://api.sandbox.orcid.org.example'],
    ["ORCID's QA hosts", 'https://qa.orcid.org', 'https://api.qa.orcid.org'],
    ['a mixed pair', 'https://sandbox.orcid.org', 'https://api.orcid.org'],
    ['a prefix', 'https://evil-sandbox.orcid.org', 'https://evil.api.sandbox.orcid.org'],
    ['another host', 'https://orcid.example', 'https://api.orcid.example'],
  ])('refuses a variant by %s', (_, auth, api) => {
    given({ ORCID_AUTH_BASE: auth, ORCID_API_BASE: api });
    expect(orcidSettings()).toEqual({
      enabled: false,
      problem: 'ORCID_AUTH_BASE and ORCID_API_BASE are not one allowed ORCID',
    });
  });

  it("refuses ORCID's production hosts without ORCID_PRODUCTION=1", () => {
    given({ ORCID_AUTH_BASE: 'https://orcid.org', ORCID_API_BASE: 'https://api.orcid.org' });
    expect(orcidSettings()).toMatchObject({ enabled: false });
    expect(orcidSettings()).toEqual({
      enabled: false,
      problem: "ORCID's production hosts need ORCID_PRODUCTION=1",
    });
    given({ ORCID_PRODUCTION: 'yes' });
    expect(orcidSettings()).toMatchObject({ enabled: false });
    given({ ORCID_PRODUCTION: '1' });
    expect(orcidSettings()).toMatchObject({ enabled: true, environment: 'production' });
  });

  it('refuses a loopback ORCID without ORCID_STUB=1', () => {
    given({ ORCID_AUTH_BASE: 'http://127.0.0.1:4455', ORCID_API_BASE: 'http://[::1]:4455' });
    expect(orcidSettings()).toEqual({
      enabled: false,
      problem: 'a loopback ORCID needs ORCID_STUB=1',
    });
    given({ ORCID_STUB: '1' });
    expect(orcidSettings()).toMatchObject({ enabled: true, environment: 'stub' });
    for (const base of ['http://localhost:4455', 'http://127.0.0.1:70000', 'http://127.0.0.1']) {
      given({ ORCID_AUTH_BASE: base });
      expect(orcidSettings()).toMatchObject({ enabled: false });
    }
  });
});

describe('orcidSettings: the site', () => {
  it.each([
    ['SITE_ORIGIN', 'https://site.example/'],
    ['SITE_ORIGIN', 'https://site.example/path'],
    ['WORK_SITE_ORIGIN', 'ftp://public.example'],
    ['WORK_SITE_ORIGIN', 'public.example'],
  ])('refuses %s %j, which is not an origin', (name, value) => {
    given({ [name]: value, ORCID_REDIRECT_URI: `${value}/content/orcid/callback` });
    expect(orcidSettings()).toEqual({ enabled: false, problem: `${name} is not an origin` });
  });

  it('refuses a redirect address that is not the callback on SITE_ORIGIN', () => {
    given({ ORCID_REDIRECT_URI: 'https://other.example/content/orcid/callback' });
    expect(orcidSettings()).toMatchObject({ enabled: false, problem: /ORCID_REDIRECT_URI/ });
  });

  it('refuses a relative claim log', () => {
    given({ ORCID_CLAIM_LOG: 'orcid-claims.jsonl' });
    expect(orcidSettings()).toMatchObject({ enabled: false, problem: /ORCID_CLAIM_LOG/ });
  });
});

describe('orcidSettings: ORCID_TEST_PERSON (FR-022, C44)', () => {
  it('maps an iD to a Person with the sandbox', () => {
    given({ ORCID_TEST_PERSON: `${EXAMPLE_ID}:12345` });
    expect(orcidSettings()).toMatchObject({
      enabled: true,
      testPerson: { orcid: EXAMPLE_ID, dbId: 12345 },
    });
  });

  it('maps one with the stub', () => {
    given({
      ORCID_AUTH_BASE: 'http://127.0.0.1:4455',
      ORCID_API_BASE: 'http://127.0.0.1:4455',
      ORCID_STUB: '1',
      ORCID_TEST_PERSON: `${EXAMPLE_ID}:12345`,
    });
    expect(orcidSettings()).toMatchObject({ enabled: true, testPerson: { dbId: 12345 } });
  });

  it('turns the feature off beside production settings', () => {
    given({
      ORCID_AUTH_BASE: 'https://orcid.org',
      ORCID_API_BASE: 'https://api.orcid.org',
      ORCID_PRODUCTION: '1',
      ORCID_TEST_PERSON: `${EXAMPLE_ID}:12345`,
    });
    expect(orcidSettings()).toEqual({
      enabled: false,
      problem: 'ORCID_TEST_PERSON is refused with production ORCID',
    });
  });

  it.each([
    '12345',
    `${EXAMPLE_ID}`,
    `${EXAMPLE_ID}:`,
    `${EXAMPLE_ID}:0`,
    `${EXAMPLE_ID}:12x`,
    `${EXAMPLE_ID}:1:2`,
    `${EXAMPLE_ID}:9999999999999999`,
    '0000-0002-1825-009:12345',
    `${EXAMPLE_ID.toLowerCase().replace('7', 'x')}:12345`,
  ])('turns the feature off for a malformed mapping %j', (value) => {
    given({ ORCID_TEST_PERSON: value });
    expect(orcidSettings()).toEqual({
      enabled: false,
      problem: 'ORCID_TEST_PERSON is not <ORCID iD>:<dbId>',
    });
  });
});

describe('orcidSettings: a reason never carries a value', () => {
  it('names settings only', () => {
    const values = Object.values(SANDBOX);
    const cases: Record<string, string>[] = [
      { ORCID_AUTH_BASE: 'https://secret-host.example' },
      { ORCID_TEST_PERSON: `${EXAMPLE_ID}:nope` },
      { SITE_ORIGIN: 'https://site.example/x' },
      { ORCID_CLAIM_LOG: 'relative/log' },
    ];
    for (const overrides of cases) {
      reset();
      given(overrides);
      const result = orcidSettings();
      expect(result.enabled).toBe(false);
      const problem = 'problem' in result ? result.problem : '';
      for (const value of [...values, ...Object.values(overrides)])
        expect(problem).not.toContain(value);
    }
  });
});
