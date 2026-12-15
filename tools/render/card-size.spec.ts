// The site's head names a pathway's link card at one size, and the render
// service labels a figure public only at that size (spec 038 T020): the two
// files cannot share the number (the site's site-text.ts imports nothing, and
// the render image holds only tools/render), so this holds them together. A
// card named at another size would be drawn on every link reader's visit.
import { describe, expect, it } from 'vitest';
import { objectCard } from '../../projects/website-angular/src/utils/site-text.ts';
import { figureCacheControl } from './params.ts';

describe("a pathway's link card", () => {
  const origin = 'https://site.invalid';
  const named = (object: Parameters<typeof objectCard>[1]) => {
    const url = new URL(objectCard(origin, object).url);
    return {
      format: url.pathname.slice(url.pathname.lastIndexOf('.') + 1),
      path: url.pathname + url.search,
    };
  };

  it('is kept at the edge, for a diagram and for an illustration', () => {
    for (const object of [
      { stId: 'R-HSA-1', displayName: 'A pathway', hasDiagram: true },
      { stId: 'R-HSA-2', displayName: 'An illustrated pathway', hasDiagram: true, hasEHLD: true },
    ]) {
      const { format, path } = named(object);
      expect(figureCacheControl(format, path), path).toMatch(/^public,/);
    }
  });
});
