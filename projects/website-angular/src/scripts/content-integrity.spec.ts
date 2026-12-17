import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import articleExcerpt from '../utils/articleExcerpt';
import parseFrontmatter from '../utils/parseFrontmatter';
import { duplicateArticles } from './article-duplicates';

/**
 * Checks over the authored content tree that no single page's test would catch.
 *
 * The page component renders a file's frontmatter title as its heading, and the
 * importer that brought pages over from the old site wrote `title: Untitled`
 * when it found none -- so Digital Preservation went out headed "UNTITLED" and
 * nothing failed.
 */
const CONTENT = path.resolve(__dirname, '../../content');

function contentFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return contentFiles(full);
    return /\.mdx?$/.test(entry.name) ? [full] : [];
  });
}

describe('authored content', () => {
  const files = contentFiles(CONTENT);

  it('finds the content tree', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it('gives every page a real title', () => {
    const untitled = files
      .filter((file) => {
        const title = parseFrontmatter(fs.readFileSync(file, 'utf8')).frontmatter['title'];
        return typeof title !== 'string' || !title.trim() || /^untitled$/i.test(title.trim());
      })
      .map((file) => path.relative(CONTENT, file));
    expect(untitled).toEqual([]);
  });

  // A citation manager's shared-collection link opens only for whoever holds
  // the collection, so every reader met a dead end (#1410: the Cytomics guide's
  // references). Cite the paper itself: PubMed or its DOI.
  it('links no private citation-manager collection', () => {
    const privateCollection = /paperpile\.com\/c\//;
    const found = files
      .filter((file) => privateCollection.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(CONTENT, file));
    expect(found).toEqual([]);
  });

  // The old site hid its email addresses from spambots with a script; the
  // importer kept the script's placeholder text, not the address, so pages
  // offered "This email address is being protected from spambots" where the
  // link to write to was (#107).
  it('has no spambot placeholder in place of an email address', () => {
    const found = files
      .filter((file) => /protected from spambots/i.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(CONTENT, file));
    expect(found).toEqual([]);
  });

  // #1414: the Events page still called a November 2025 meeting "Upcoming" a
  // year later. Its years run newest first, and only the current year (or a
  // later one) may have an "Upcoming" heading.
  it('lists events newest year first, with nothing upcoming in a past year', () => {
    const body = parseFrontmatter(
      fs.readFileSync(path.join(CONTENT, 'community/events.mdx'), 'utf8')
    ).body;
    const years: number[] = [];
    const staleUpcoming: number[] = [];
    for (const line of body.split('\n')) {
      const year = /^##\s+(\d{4})\s*$/.exec(line);
      if (year) years.push(Number(year[1]));
      else if (/^##\s+Upcoming/i.test(line) && years.length > 0) {
        const under = years[years.length - 1];
        if (under !== undefined && under < new Date().getFullYear()) staleUpcoming.push(under);
      }
    }
    expect(years.length).toBeGreaterThan(1);
    expect(years).toEqual([...years].sort((a, b) => b - a));
    expect(staleUpcoming).toEqual([]);
  });

  // #1433: the guide sent readers to tabs the Pathway Browser no longer has.
  // Its details panel's tabs are Details, Molecules, Results, Expression,
  // Info and Download; the old browser's Description, Structures, Analysis
  // and Downloads tabs are gone (structures are in the Details tab). Saying
  // there is no Structure tab is allowed.
  it("names only the Pathway Browser's own tabs", () => {
    const oldTab = /\b(?:description|downloads|structures?|['‘]analysis['’]) tab\b/gi;
    const found = files.flatMap((file) =>
      [...fs.readFileSync(file, 'utf8').matchAll(oldTab)]
        .filter(
          (m) =>
            !/no separate $/i.test(
              fs.readFileSync(file, 'utf8').slice(Math.max(0, m.index - 12), m.index)
            )
        )
        .map((m) => `${path.relative(CONTENT, file)}: ${m[0]}`)
    );
    expect(found).toEqual([]);
  });

  // Each listing -- news, spotlights -- shows every article once.
  for (const listing of ['about/news', 'content/reactome-research-spotlight']) {
    it(`lists each article in ${listing} once`, () => {
      const dir = path.join(CONTENT, listing);
      const items = fs
        .readdirSync(dir)
        .filter((f) => /\.mdx?$/.test(f))
        .map((f) => ({
          slug: f,
          title: parseFrontmatter(fs.readFileSync(path.join(dir, f), 'utf8')).frontmatter['title'],
        }));
      expect(duplicateArticles(items)).toEqual([]);
    });

    // #951: the list showed excerpts' Markdown -- `**` and links written out
    // as `[Name](</content/detail/…>)` -- to readers. Each excerpt, as the
    // index (generate-index.ts) writes it, holds words and HTML only.
    it(`writes no Markdown into an excerpt in ${listing}`, () => {
      const dir = path.join(CONTENT, listing);
      const markdown = fs
        .readdirSync(dir)
        .filter((f) => /\.mdx?$/.test(f))
        .filter((f) => {
          const excerpt = articleExcerpt(
            parseFrontmatter(fs.readFileSync(path.join(dir, f), 'utf8')).body
          );
          return excerpt.includes('**') || excerpt.includes('](');
        });
      expect(markdown).toEqual([]);
    });
  }
});
