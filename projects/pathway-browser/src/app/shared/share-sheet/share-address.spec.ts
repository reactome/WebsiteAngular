import { describe, expect, it } from 'vitest';
import { RESULT_KEPT, resultAddress, selectionAddress } from './share-address';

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

  it('keeps the resource and the sample the results are shown for', () => {
    expect(resultAddress(BASE, 'T', undefined, { resource: 'UNIPROT', sample: 'day 2' })).toBe(
      'https://example.org/PathwayBrowser/?analysis=T&resourceFilter=UNIPROT&sample=day__2'
    );
    expect(resultAddress(BASE, 'T', undefined, { resource: null, sample: null })).toBe(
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
  // The sentence itself is RESULT_KEPT's (spec 034, FR-031); here, only that
  // it is one to show: words, and no address in them.
  it('is a sentence, with no address in it', () => {
    expect(RESULT_KEPT.trim()).not.toBe('');
    expect(RESULT_KEPT).toMatch(/\.$/);
    expect(RESULT_KEPT).not.toMatch(/https?:|\/\w+\//);
  });
});

describe("a selection's address (spec 034, FR-024)", () => {
  const base = 'https://example.org/';

  it('opens the pathway with the selection, each by its stable id', () => {
    expect(selectionAddress(base, 'R-HSA-69620', 'R-HSA-141409')).toBe(
      'https://example.org/PathwayBrowser/R-HSA-69620?select=R-HSA-141409'
    );
  });

  it('is the pathway alone when the selection is the pathway, or none', () => {
    expect(selectionAddress(base, 'R-HSA-69620', 'R-HSA-69620')).toBe(
      'https://example.org/PathwayBrowser/R-HSA-69620'
    );
    expect(selectionAddress(base, 'R-HSA-69620')).toBe(
      'https://example.org/PathwayBrowser/R-HSA-69620'
    );
  });

  it('leaves out an id that is not a stable id', () => {
    expect(selectionAddress(base, '69620', '141409')).toBe('https://example.org/PathwayBrowser/');
    expect(selectionAddress(base, 'R-HSA-69620', '141409')).toBe(
      'https://example.org/PathwayBrowser/R-HSA-69620'
    );
  });

  it('keeps the path a site is served under', () => {
    expect(selectionAddress('https://example.org/reactome/', 'R-HSA-69620', 'R-HSA-141409')).toBe(
      'https://example.org/reactome/PathwayBrowser/R-HSA-69620?select=R-HSA-141409'
    );
  });
});
