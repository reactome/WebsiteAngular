import { describe, expect, it } from 'vitest';
import { EXTERNAL_LINKS } from './external-links';

describe('EXTERNAL_LINKS', () => {
  // Feedback is sent to the help address; the Google Form it used to open is
  // no longer read.
  it('sends feedback to the help address', () => {
    expect(EXTERNAL_LINKS.feedback.link).toBe('mailto:help@reactome.org');
  });

  it('links no Google Form', () => {
    const links = Object.values(EXTERNAL_LINKS).map((entry) => entry.link);
    expect(links.filter((link) => /forms\.gle|docs\.google\.com\/forms/.test(link))).toEqual([]);
  });
});
