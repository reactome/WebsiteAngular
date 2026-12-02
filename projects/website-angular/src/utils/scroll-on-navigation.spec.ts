import { describe, expect, it } from 'vitest';
import { opensNewPage } from './scroll-on-navigation';

describe('opensNewPage', () => {
  it('is true for another page, as the documentation sidebar opens', () => {
    expect(opensNewPage('/userguide/pathway-browser', '/userguide/analysis')).toBe(true);
  });

  it('is false for the first page of a visit', () => {
    expect(opensNewPage(null, '/userguide/analysis')).toBe(false);
  });

  it('is false when only the query changes, as a search filter does', () => {
    expect(opensNewPage('/content/query?q=a', '/content/query?q=a&species=Homo%20sapiens')).toBe(
      false
    );
  });

  it('is false for an anchor, which scrolls to it instead', () => {
    expect(opensNewPage('/userguide/analysis', '/userguide/analysis#results')).toBe(false);
    expect(opensNewPage('/about', '/userguide/analysis#results')).toBe(false);
  });

  it('is true when the path changes and the query too', () => {
    expect(opensNewPage('/content/query?q=a', '/content/detail/R-HSA-1?x=1')).toBe(true);
  });
});
