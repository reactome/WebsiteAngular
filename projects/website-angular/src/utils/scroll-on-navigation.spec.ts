import { describe, expect, it } from 'vitest';
import { opensNewPage } from './scroll-on-navigation';

describe('opensNewPage', () => {
  it('is true for another page, as the documentation sidebar opens', () => {
    expect(
      opensNewPage('/documentation/userguide/pathway-browser', '/documentation/userguide/analysis')
    ).toBe(true);
  });

  it('is false for the first page of a visit', () => {
    expect(opensNewPage(null, '/documentation/userguide/analysis')).toBe(false);
  });

  it('is false when only the query changes, as a search filter does', () => {
    expect(opensNewPage('/content/query?q=a', '/content/query?q=a&species=Homo%20sapiens')).toBe(
      false
    );
  });

  it('is false for an anchor on the same page, which scrolls to it instead', () => {
    expect(
      opensNewPage('/documentation/userguide/analysis', '/documentation/userguide/analysis#results')
    ).toBe(false);
  });

  it("is true for another page's anchor: the top first, then the anchor", () => {
    expect(opensNewPage('/about', '/documentation/userguide/analysis#results')).toBe(true);
  });

  it('is true when the path changes and the query too', () => {
    expect(opensNewPage('/content/query?q=a', '/content/detail/R-HSA-1?x=1')).toBe(true);
  });
});
