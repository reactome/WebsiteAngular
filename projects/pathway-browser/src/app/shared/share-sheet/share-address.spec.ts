import { describe, expect, it } from 'vitest';
import { RESULT_KEPT, resultAddress } from './share-address';

describe("an analysis result's address", () => {
  const BASE = 'https://example.org/';

  it('is the Pathway Browser with the token', () => {
    expect(resultAddress(BASE, 'MjAyNjExMjQwMzQzMDRfMTM%3D')).toBe(
      'https://example.org/PathwayBrowser/?analysis=MjAyNjExMjQwMzQzMDRfMTM%3D'
    );
  });

  // The service's token is percent-encoded already; encoded again it would be
  // "%253D", a token the service does not know.
  it('encodes the token once, as the service gave it or decoded', () => {
    const encoded = resultAddress(BASE, 'abc%3D%3D');
    expect(encoded).toBe(resultAddress(BASE, 'abc=='));
    expect(encoded).toContain('analysis=abc%3D%3D');
    expect(encoded).not.toContain('%25');
  });

  it('opens the pathway, by its stable id', () => {
    expect(resultAddress(BASE, 'T', 'R-HSA-5633007')).toBe(
      'https://example.org/PathwayBrowser/R-HSA-5633007?analysis=T'
    );
  });

  it('leaves out a pathway known only by a dbId', () => {
    expect(resultAddress(BASE, 'T', '5633007')).toBe(
      'https://example.org/PathwayBrowser/?analysis=T'
    );
  });

  it('keeps the path the site is served under', () => {
    expect(resultAddress('https://example.org/site/', 'T')).toBe(
      'https://example.org/site/PathwayBrowser/?analysis=T'
    );
  });
});

describe('how long a result is kept', () => {
  // The words the project's owner confirmed on 7 Dec 2026 (spec 034, FR-031).
  it('is said in the confirmed words', () => {
    expect(RESULT_KEPT).toBe(
      'Reactome keeps this result while there is room. When space runs low, results not opened for a week are removed first.'
    );
  });
});
