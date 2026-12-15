/**
 * The content pages' heads, made from the repository's content as the server
 * makes them (specs/038 T016): every page titled as its tab is and described
 * in plain text, cut at a word. Here rather than beside the module: it reads
 * the content.
 */
import { describe, expect, it } from 'vitest';
import { headSource } from '../../../../tools/site-head/head.ts';
import { pageDescription } from '../utils/page-description';
import { siteSearchItems } from './site-search-items';

const CONTENT = 'projects/website-angular/content';

describe("a content page's description", () => {
  it('is its description frontmatter, as plain text, where it has one', () => {
    expect(pageDescription({ description: 'A **short** [summary](/x).' }, 'First paragraph.')).toBe(
      'A short summary.'
    );
  });

  it('is else its first paragraph, past headings, imports and pictures', () => {
    const body = [
      "import Thing from './thing';",
      '# A heading',
      '![a picture](/a.png)',
      '<Figure src="/b.png" />',
      'The *first* paragraph,\nover two lines.',
      'The second.',
    ].join('\n\n');
    expect(pageDescription({}, body)).toBe('The first paragraph, over two lines.');
  });

  it('is cut at a word, and none for a page without text', () => {
    const long = pageDescription({}, 'word '.repeat(100));
    expect(long?.length).toBeLessThanOrEqual(160);
    expect(long?.endsWith('word…')).toBe(true);
    expect(pageDescription({}, '# Only a heading')).toBeUndefined();
  });
});

describe("the content pages' heads", () => {
  const index = siteSearchItems(CONTENT);
  const { headFor } = headSource({
    origin: 'https://test.example.org',
    pageIndex: index,
    contentService: 'http://content.invalid',
    fetchContent: () => Promise.reject(new Error('no content service in this test')),
  });

  it('titles and describes every content page, at its own address', async () => {
    expect(index.length).toBeGreaterThan(200);
    for (const page of index) {
      const head = await headFor(page.url);
      expect(head.status, page.url).toBe(200);
      expect(head.canonical, page.url).toBe(`https://test.example.org${encodeURI(page.url)}`);
      expect(head.title, page.url).toMatch(/ · Reactome$/);
      expect(head.description?.length, page.url).toBeLessThanOrEqual(160);
      expect(head.description, page.url).not.toMatch(/[<>]|\]\(|\*\*/);
    }
  });

  it('describes a page by its first paragraph', async () => {
    const head = await headFor('/about/what-is-reactome');
    expect(head.title).toMatch(/^What is Reactome ?\? · Reactome$/);
    expect(head.description).toMatch(/^REACTOME is an open-source, open access, manually curated/);
  });
});
