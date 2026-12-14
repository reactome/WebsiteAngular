// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { blockedMessage, edgeBlock, mayBeBlock } from './edge-block.ts';

// The shape of the page a release run was given on 7 Dec in place of the
// version, cut to what identifies it (the address and the visitor's IP left out).
const ACCESS_DENIED = `<!DOCTYPE html>
<html class="no-js" lang="en-US"><head>
<title>Access denied | example.org used Cloudflare to restrict access</title>
</head><body><div id="cf-wrapper"><div id="cf-error-details">
<h1>Access denied</h1></div>
<span class="cf-footer-item">Cloudflare Ray ID: <strong>0123456789abcdef</strong></span>
</div></body></html>`;

const EDGE = {
  server: 'cloudflare',
  'cf-ray': '0123456789abcdef-LHR',
  'content-type': 'text/html',
};

describe('edgeBlock', () => {
  it("calls Cloudflare's Access denied page a block, naming its Ray ID", () => {
    expect(edgeBlock({ status: 403, headers: EDGE, body: ACCESS_DENIED })).toBe(
      'the edge refused the request (403, Ray ID 0123456789abcdef-LHR)'
    );
  });

  it('calls a challenge a block from its header alone', () => {
    expect(
      edgeBlock({ status: 403, headers: { server: 'cloudflare', 'cf-mitigated': 'challenge' } })
    ).toBe('the edge answered with a challenge (403)');
  });

  it('calls a rate-limit page a block', () => {
    expect(
      edgeBlock({
        status: 429,
        headers: EDGE,
        body: '<html><head><title>Attention Required! | Cloudflare</title></head></html>',
      })
    ).toMatch(/^the edge refused the request \(429/);
  });

  it("leaves the origin's own 403 alone, though it comes through the same edge", () => {
    expect(
      edgeBlock({
        status: 403,
        headers: EDGE,
        body: '<html><head><title>403 Forbidden</title></head><body><center>nginx</center></body></html>',
      })
    ).toBeNull();
  });

  it("leaves the origin's own 503 alone, with the edge's script written into it", () => {
    // Where bot detection is on, the edge adds its script to the origin's pages.
    expect(
      edgeBlock({
        status: 503,
        headers: EDGE,
        body:
          '<html><head><title>503 Service Temporarily Unavailable</title></head><body>nginx' +
          '<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script></body></html>',
      })
    ).toBeNull();
  });

  it('leaves a missing file alone', () => {
    // The download site answers a missing object 403, and that is the site's answer.
    expect(
      edgeBlock({ status: 403, headers: { server: 'AmazonS3' }, body: ACCESS_DENIED })
    ).toBeNull();
  });

  it('leaves an answer alone that is not a refusal', () => {
    expect(edgeBlock({ status: 200, headers: EDGE, body: ACCESS_DENIED })).toBeNull();
    // The origin down is a failure of the site, not a block, and is reported as one.
    expect(edgeBlock({ status: 522, headers: EDGE, body: ACCESS_DENIED })).toBeNull();
  });

  it('does not call a refusal a block without its page', () => {
    expect(edgeBlock({ status: 403, headers: EDGE })).toBeNull();
  });
});

describe('mayBeBlock', () => {
  it('asks for the body only of refusals from the edge', () => {
    expect(mayBeBlock(403, EDGE)).toBe(true);
    expect(mayBeBlock(200, { 'cf-mitigated': 'challenge' })).toBe(true);
    expect(mayBeBlock(200, EDGE)).toBe(false);
    expect(mayBeBlock(403, { server: 'nginx' })).toBe(false);
  });
});

describe('blockedMessage', () => {
  it('says the run was blocked, where, and what to do', () => {
    const message = blockedMessage('https://site/x', 'the edge refused the request (403)');
    expect(message).toMatch(/^This run was blocked by the site's edge/);
    expect(message).toContain('https://site/x');
    expect(message).toContain('E2E_SITE_ADDRESS');
    // The smoke tests read their own name for it.
    expect(message).toMatch(/(^|[^_])SITE_ADDRESS for the smoke tests/);
  });
});
