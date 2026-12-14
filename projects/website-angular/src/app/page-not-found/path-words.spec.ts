import { describe, expect, it } from 'vitest';
import { pathWords } from './path-words';

describe('pathWords', () => {
  it('splits the path into words on / - _ and .', () => {
    expect(pathWords('no-such-page')).toBe('no such page');
    expect(pathWords('about/old_news/2019.archive')).toBe('about old news 2019 archive');
  });

  it('decodes each part, and keeps a part that is not valid encoding', () => {
    expect(pathWords('cell%20cycle/%E2%80%9Cmitosis%E2%80%9D')).toBe('cell cycle “mitosis”');
    expect(pathWords('100%25-sure/50%off')).toBe('100% sure 50%off');
  });

  it("drops a page's file extension, and only that", () => {
    expect(pathWords('userguide/analysis.html')).toBe('userguide analysis');
    expect(pathWords('cgi-bin/search.PHP')).toBe('cgi bin search');
    expect(pathWords('downloads/models.sbml')).toBe('downloads models sbml');
  });

  it('keeps a stable id whole', () => {
    expect(pathWords('content/R-HSA-69620')).toBe('content R-HSA-69620');
    expect(pathWords('R-ICO-012449.2')).toBe('R-ICO-012449.2');
  });

  it('has no words for an empty path or one of separators alone', () => {
    expect(pathWords('')).toBe('');
    expect(pathWords('/-/_/')).toBe('');
  });
});
