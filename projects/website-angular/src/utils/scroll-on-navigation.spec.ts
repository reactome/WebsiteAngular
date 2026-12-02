import { describe, expect, it } from 'vitest';
import { opensNewPage, ScrollOnNavigation } from './scroll-on-navigation';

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

describe('ScrollOnNavigation', () => {
  /** The first page of a visit, then a link to `/b`, started by `trigger`. */
  function toSecondPage(trigger: 'imperative' | 'popstate'): boolean {
    const scroll = new ScrollOnNavigation();
    scroll.started('imperative');
    scroll.ended('/a');
    scroll.started(trigger);
    return scroll.ended('/b');
  }

  it('brings a new page to its top when a link opens it', () => {
    expect(toSecondPage('imperative')).toBe(true);
  });

  it('leaves Back and Forward where the browser puts them', () => {
    expect(toSecondPage('popstate')).toBe(false);
  });

  it('forgets a Back once a link starts the next navigation', () => {
    // A Back that a guard redirects: the router cancels it and starts anew.
    const scroll = new ScrollOnNavigation();
    scroll.started('imperative');
    scroll.ended('/a');
    scroll.started('popstate');
    scroll.started('imperative');
    expect(scroll.ended('/b')).toBe(true);
  });

  it('keeps the place when only the query changes', () => {
    const scroll = new ScrollOnNavigation();
    scroll.started('imperative');
    scroll.ended('/content/query?q=a');
    scroll.started('imperative');
    expect(scroll.ended('/content/query?q=b')).toBe(false);
  });
});
