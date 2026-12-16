import { describe, expect, it } from 'vitest';
import {
  allNonImages,
  brokenLinks,
  nonImages,
  internalPath,
  linksInCode,
  linksInContent,
  linksInTemplate,
  resolves,
  routePaths,
  routePatterns,
} from './check-links';

const pages = new Set(['/about/what-is-reactome', '/documentation/userguide']);
const routes = [/^\/content\/detail\/[^/]+$/];
const noFiles = () => false;

describe('which links are internal', () => {
  it('treats reactome.org as this site, as the page renderer does', () => {
    // and where the page is now, not the old address app.routes.ts redirects
    expect(internalPath('https://reactome.org/what-is-reactome')).toBe('/about/what-is-reactome');
    expect(internalPath('https://reactome.org/about/license')).toBe('/about/license');
    expect(internalPath('https://www.reactome.org/')).toBe('/');
  });

  it('resolves a path without a leading slash from the root', () => {
    expect(internalPath('about/license')).toBe('/about/license');
  });

  it('ignores other hosts, anchors, mail links and query strings', () => {
    expect(internalPath('https://download.reactome.org/97/x.tgz')).toBeNull();
    expect(internalPath('#top')).toBeNull();
    expect(internalPath('mailto:help@reactome.org')).toBeNull();
    expect(internalPath('/documentation/userguide?x=1#y')).toBe('/documentation/userguide');
  });
});

describe('whether a link leads somewhere', () => {
  it('accepts a content page, a router path and a service path', () => {
    expect(resolves('/about/what-is-reactome', pages, routes, noFiles)).toBe(true);
    expect(resolves('/content/detail/R-HSA-109581', pages, routes, noFiles)).toBe(true);
    expect(resolves('/PathwayBrowser/R-HSA-109581', pages, routes, noFiles)).toBe(true);
    expect(resolves('/ContentService/data/database/version', pages, routes, noFiles)).toBe(true);
  });

  it('rejects the old paths that answered 200 with the not-found page', () => {
    expect(resolves('/what-is-reactome', pages, routes, noFiles)).toBe(false);
    expect(resolves('/community/training', pages, routes, noFiles)).toBe(false);
  });

  it('accepts a static file only if it is there', () => {
    expect(resolves('/uploads/x.png', pages, routes, (p) => p === '/uploads/x.png')).toBe(true);
    expect(resolves('/uploads/y.png', pages, routes, (p) => p === '/uploads/x.png')).toBe(false);
  });
});

describe('the rules the first version got wrong', () => {
  it('reads autolinks, which the site renders as links', () => {
    const links = linksInContent(
      'n.mdx',
      '---\ntitle: x\n---\nSee <https://reactome.org/userguide> now.'
    );
    expect(links.map((l) => [l.url, l.line])).toEqual([['https://reactome.org/userguide', 4]]);
  });

  it('does not take any slug a collection route would accept', () => {
    const newsRoute = [/^\/about\/news\/[^/]+$/];
    expect(resolves('/about/news/typo', pages, newsRoute, noFiles)).toBe(false);
  });

  it('does not take /chatX for the chat', () => {
    expect(resolves('/chatX', pages, routes, noFiles)).toBe(false);
    expect(resolves('/chat', pages, routes, noFiles)).toBe(true);
  });

  it('does not take /PathwayBrowserX for the pathway browser', () => {
    expect(resolves('/PathwayBrowserX', pages, routes, noFiles)).toBe(false);
    expect(resolves('/PathwayBrowser', pages, routes, noFiles)).toBe(true);
  });

  it('checks a moved link where the renderer sends it', () => {
    expect(internalPath('https://reactome.org/gsa/home')).toBe('/PathwayBrowser');
  });
});

describe('finding links', () => {
  it('reads markdown links in both spellings, and HTML attributes', () => {
    const text = 'a [one](</x>) b [two](/y)\n<a href="/z">three</a> <img src="/w.png">';
    expect(linksInContent('f.mdx', text).map((l) => [l.url, l.line])).toEqual([
      ['/x', 1],
      ['/y', 1],
      ['/z', 2],
      ['/w.png', 2],
    ]);
  });

  it('reads literal template links and skips bound ones', () => {
    const html =
      '<a href="/a">x</a> <a [href]="b">y</a> <a routerLink="/c">z</a> <a href="{{ d }}">w</a>';
    expect(linksInTemplate('t.html', html).map((l) => l.url)).toEqual(['/a', '/c']);
  });
});

describe('links a page builds in code', () => {
  // As the Partners page's data was before #1412: no check read it.
  it('reads the links given in data, with constants of the file put in', () => {
    const ts = [
      "const BASE = 'https://files.example.org/tools';",
      'const FI = `${BASE}/fi`;',
      "export const CARDS = [{ name: 'Open Targets', url: 'http://www.targetvalidation.org/target/X' },",
      "  { label: 'Search', link: '/content/query' }, { href: \"/about\" },",
      '  { url: `${FI}/a.zip` }, { url: `${environment.host}/x` }];',
    ].join('\n');
    expect(linksInCode('p.ts', ts).map((l) => [l.url, l.line])).toEqual([
      ['http://www.targetvalidation.org/target/X', 3],
      ['/content/query', 4],
      ['/about', 4],
      ['https://files.example.org/tools/fi/a.zip', 5],
    ]);
  });

  it('gives the external-link report the Partners page and the Download page', async () => {
    const { allLinks } = await import('./check-links');
    const files = new Set(allLinks().map((l) => l.file));
    expect(files).toContain('projects/website-angular/src/app/community/partners/partners.ts');
    expect(files).toContain('projects/website-angular/src/app/download-data/download-data.data.ts');
  });
});

describe('links to a section of the same page', () => {
  it('must name an id the page renders', async () => {
    // As the Analysis Service developer page was (#1422): "Figure 1" linked a
    // section that no longer had its id.
    const { brokenLinks } = await import('./check-links');
    const file = 'projects/website-angular/content/documentation/dev/analysis.mdx';
    const broken = brokenLinks([
      { file, line: 1, url: '#AnalysisResult' },
      { file, line: 2, url: '#NoSuchFigure' },
    ]);
    expect(broken.map((b) => b.url)).toEqual(['#NoSuchFigure']);
  });
});

describe('image sources', () => {
  it('flags an image whose source is a web page', () => {
    // As imported: the preprint's page, beside the figure that belongs there.
    const text =
      '![](https://www.biorxiv.org/content/10.64898/2025.12.12.693752v1)' +
      '![F1](/uploads/a/F1.large.jpg)\n<img src="https://example.org/logo.png?v=2">';
    expect(nonImages('f.mdx', text).map((i) => i.url)).toEqual([
      'https://www.biorxiv.org/content/10.64898/2025.12.12.693752v1',
    ]);
  });
});

describe('the site as it stands', () => {
  it('has no image source that is not an image', () => {
    expect(allNonImages().map((i) => `${i.file}:${i.line} ${i.url}`)).toEqual([]);
  });

  it('parses the real router', () => {
    expect(routePatterns().length).toBeGreaterThan(20);
  });

  it('lists the pages that take no parameter, for the release crawl', () => {
    const paths = routePaths();
    expect(paths).toContain('/community/partners');
    expect(paths).toContain('/download-data');
    expect(paths.some((p) => p.includes(':') || p.includes('['))).toBe(false);
    // A redirect is not a page.
    expect(paths).not.toContain('/userguide');
  });

  it('does not count a redirect as a destination', () => {
    // /userguide redirects for other people's old links; our own content has to
    // link the page itself.
    expect(routePatterns().some((r) => r.test('/userguide'))).toBe(false);
    expect(routePatterns().some((r) => r.test('/community/icon-lib'))).toBe(true);
  });

  it('lists nothing as waiting that is no longer broken', async () => {
    // A stale entry would hide the next real break at the same address.
    const { KNOWN_BROKEN } = await import('./check-links');
    const broken = new Set(brokenLinks().map((b) => b.path));
    expect(Object.keys(KNOWN_BROKEN).filter((p) => !broken.has(p))).toEqual([]);
  });

  it('has no broken internal link beyond those listed as waiting', async () => {
    const { KNOWN_BROKEN } = await import('./check-links');
    const unexplained = brokenLinks().filter((b) => !(b.path in KNOWN_BROKEN));
    expect(unexplained.map((b) => `${b.file}:${b.line} ${b.url}`)).toEqual([]);
  });
});

// The analysis service's methods take submitted data or a token; opened in a
// browser they answer an error page. Three of them were links on the
// developer page (#1422). Its documentation is the one page to link to.
describe('links into the analysis service', () => {
  it('lead only to its documentation, never to a method', async () => {
    const { allLinks } = await import('./check-links');
    const methods = allLinks().filter((link) => {
      const match = /^(?:https?:\/\/(?:www\.)?reactome\.org)?\/AnalysisService\/?([^#?]*)/i.exec(
        link.url
      );
      return match !== null && match[1] !== '';
    });
    expect(methods.map((link) => `${link.file}:${link.line} ${link.url}`)).toEqual([]);
  });
});

// A pathway's database id is not stable: the V99 news linked its new pathways
// as `/PathwayBrowser/#9987681`, which opened nothing on a site still serving
// the release before (#1385). A link names the pathway by its stable id.
describe('links into the Pathway Browser', () => {
  it('name a stable id, never a database id', async () => {
    const { allLinks } = await import('./check-links');
    const byDbId = allLinks().filter((link) =>
      /^(?:https?:\/\/(?:www\.)?reactome\.org)?\/PathwayBrowser\/(?:#\/?)?\d+\b/i.test(link.url)
    );
    expect(byDbId.map((link) => `${link.file}:${link.line} ${link.url}`)).toEqual([]);
  });
});

// An email link is not resolved by any check of pages. The imported content
// carried the old site's spambot placeholder in place of its addresses (#107),
// and one news item's link ended in the sentence's full stop.
describe('email links', () => {
  it('name one well-formed address', async () => {
    const { allLinks } = await import('./check-links');
    const malformed = allLinks().filter((link) => {
      const mail = /^mailto:([^?]*)/i.exec(link.url);
      if (!mail) return false;
      let address = mail[1] ?? '';
      try {
        address = decodeURIComponent(address);
      } catch {
        // A malformed escape is not a well-formed address.
      }
      return !/^[^@\s,;]+@[^@\s,;]+\.[a-z]{2,}$/i.test(address);
    });
    expect(malformed.map((link) => `${link.file}:${link.line} ${link.url}`)).toEqual([]);
  });
});
