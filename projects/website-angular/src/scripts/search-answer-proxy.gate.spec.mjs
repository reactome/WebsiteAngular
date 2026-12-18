/**
 * The human check on the search page's answer route, /search-answer, and the
 * exchange that passes it, /search-answer/verify.
 *
 * The gate's pieces had tests of their own (human-gate.spec.mjs) and the
 * summary route had its routes tested, but nothing mounted the answer route:
 * its refusal of a caller with no cookie could be switched off, and the gate's
 * refusal to run without a sitekey dropped, with every spec still passing.
 *
 * Nothing here reaches Cloudflare or the chatbot. Turnstile's check is a stub
 * on loopback, and the answer upstream is an address that cannot resolve, so a
 * 502 is the proof a request was forwarded rather than refused.
 *
 * The modules read their configuration when loaded, so each configuration is a
 * fresh load of both, with the environment set first.
 */
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const express = require('express');

/** Turnstile's siteverify, answering yes to the token `pass` and no to any other. */
const siteverify = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    const success = new URLSearchParams(body).get('response') === 'pass';
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ success }));
  });
});
await new Promise((resolve) => siteverify.listen(0, '127.0.0.1', resolve));

// Its own key, never the machine's: left unset, the module reads one from the
// home directory.
const keyFile = path.join(os.tmpdir(), `reactome-test-answer-gate-${process.pid}.pem`);
fs.writeFileSync(
  keyFile,
  crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' })
);

const SITEKEY = '1x00000000000000000000AA';
const CONFIGURED = {
  // Required: the default, which only `0` switches off.
  ANSWER_REQUIRE_HUMAN: undefined,
  ANSWER_IDENTITY_SECRET: 'test-identity-secret',
  TURNSTILE_SECRET: '1x0000000000000000000000000000000AA',
  TURNSTILE_SITEKEY: SITEKEY,
  TURNSTILE_VERIFY_URL: `http://127.0.0.1:${siteverify.address().port}/siteverify`,
  ANSWER_UPSTREAM: 'https://upstream.invalid/api/answer',
  CALLER_TOKEN_KEY: keyFile,
  TRUSTED_PROXIES: '',
};
const MODULES = ['./human-gate.js', './search-answer-proxy.js'].map((m) => require.resolve(m));

/** The gate and the route, loaded afresh under `env` (a value of undefined unsets). */
function load(env) {
  for (const name of ['CLOUDFLARE_SECRET_KEY', 'CLOUDFLARE_SITE_KEY']) delete process.env[name];
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  for (const module of MODULES) delete require.cache[module];
  return { gate: require('./human-gate.js'), proxy: require('./search-answer-proxy.js') };
}

let server;
let base = '';

async function serve(proxy) {
  proxy.__resetLimits();
  const app = express();
  proxy.mountSearchAnswerProxy(app);
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/search-answer`;
}

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});

afterAll(async () => {
  for (const module of MODULES) delete require.cache[module];
  fs.rmSync(keyFile, { force: true });
  await new Promise((resolve) => siteverify.close(resolve));
});

const post = (url, body, cookie) =>
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
const ask = (cookie) => post(base, { question: 'What is apoptosis?' }, cookie);
const verify = (captchaToken) => post(`${base}/verify`, { captchaToken });

describe('the answer route, configured', () => {
  let gate;
  let proxy;
  beforeEach(async () => {
    ({ gate, proxy } = load(CONFIGURED));
    await serve(proxy);
  });

  it('challenges a caller with no cookie, naming the sitekey and where to verify', async () => {
    const response = await ask();
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      sitekey: SITEKEY,
      verify: '/search-answer/verify',
    });
  });

  it('challenges a cookie it did not sign', async () => {
    const response = await ask(`${gate.COOKIE}=someone.9999999999999.forged`);
    expect(response.status).toBe(401);
  });

  it('forwards a caller with a signed identity', async () => {
    // The upstream cannot resolve: a 502 is the request having been sent on.
    const response = await ask(`${gate.COOKIE}=${encodeURIComponent(gate.mintIdentity())}`);
    expect(response.status).toBe(502);
  });

  it('refuses a token Turnstile refuses, and sets no cookie', async () => {
    const response = await verify('fail');
    expect(response.status).toBe(400);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('answers a token Turnstile accepts with a signed identity, which then passes', async () => {
    const response = await verify('pass');
    expect(response.status).toBe(204);
    const cookie = response.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(new RegExp(`^${gate.COOKIE}=[^;]+; .*HttpOnly`));
    expect((await ask(cookie.split(';')[0])).status).toBe(502);
  });

  it('limits verification attempts from one address', async () => {
    const [{ max }] = proxy.VERIFY_LIMITS;
    for (let attempt = 0; attempt < max; attempt++) expect((await verify('fail')).status).toBe(400);
    const response = await verify('pass');
    expect(response.status).toBe(429);
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

describe('the answer route, required but half-configured', () => {
  // Each of the three the gate cannot work without, missing in turn: it
  // refuses, rather than waving callers through or challenging with no way
  // to answer.
  for (const missing of ['TURNSTILE_SITEKEY', 'TURNSTILE_SECRET', 'ANSWER_IDENTITY_SECRET'])
    it(`answers 503 without ${missing}`, async () => {
      const { proxy } = load({ ...CONFIGURED, [missing]: undefined });
      await serve(proxy);
      expect((await ask()).status).toBe(503);
      expect((await verify('pass')).status).toBe(503);
    });
});
