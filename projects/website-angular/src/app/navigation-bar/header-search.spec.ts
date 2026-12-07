import { describe, expect, it } from 'vitest';
import { showsHeaderSearch } from './header-search';

describe('showsHeaderSearch', () => {
  it('leaves it out on Home, which has the search bar in its hero', () => {
    for (const url of ['/', '', '/?tab=x', '/#top'])
      expect(showsHeaderSearch(url), url).toBe(false);
  });

  it('leaves it out on the search page, whatever its query', () => {
    for (const url of ['/content/query', '/content/query/', '/content/query?q=TP53&types=Protein'])
      expect(showsHeaderSearch(url), url).toBe(false);
  });

  it('shows it everywhere else', () => {
    for (const url of [
      '/about',
      '/about/news',
      '/content/detail/R-HSA-1640170',
      '/content/query-help',
      '/documentation/faq?x=/content/query',
    ])
      expect(showsHeaderSearch(url), url).toBe(true);
  });
});
