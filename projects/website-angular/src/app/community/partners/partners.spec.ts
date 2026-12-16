import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import imageSize from '../../../utils/imageSize';
import { REACTOME_PARTNERS } from './partners';

// The page reserves each logo's box from these numbers before the file loads.
// A replaced logo with the old numbers would be drawn at the wrong shape.
describe('partner logos', () => {
  it.each(REACTOME_PARTNERS.map((p) => [p.name, p] as const))(
    "%s's recorded size is its file's",
    (_name, partner) => {
      const bytes = readFileSync(join(__dirname, '../../..', partner.logosrc));
      const size = imageSize(bytes);
      expect(size && [size.width, size.height]).toEqual(partner.logoSize);
    }
  );
});

// Whether each address still answers is for the release's external-link report,
// which reads the rendered page (#1412). These are the rules the data itself
// can be held to: a secure address, and none carrying an advertising click's
// tracking parameters, as Metabolon's did.
describe('partner addresses', () => {
  const linked = REACTOME_PARTNERS.filter((p) => p.url !== undefined);

  it('are secure', () => {
    expect(linked.filter((p) => !p.url?.startsWith('https://')).map((p) => p.name)).toEqual([]);
  });

  it('carry no tracking parameters', () => {
    const tracking = /[?&](gclid|_gl|utm_[a-z]+|fbclid)=/;
    expect(linked.filter((p) => tracking.test(p.url ?? '')).map((p) => p.name)).toEqual([]);
  });
});
