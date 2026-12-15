/**
 * The newest release's featured pathway, read from the news as the home page
 * reads it (home-page.component.ts): of the ten newest stories (in the news
 * index's order, generate-index.ts), the first whose headline announces a
 * release ("V99 Released", "Version 98 Released"), and the first pathway its
 * excerpt links to (the index's first 50 words, rendered: a later link the
 * page never sees, so neither does this).
 *
 * From the content, not written into the tests: each release's announcement
 * changes it, and a test that named V98's pathway failed the pull request
 * that added V99's news.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import articleExcerpt, {
  firstPathwayLink,
} from '../../projects/website-angular/src/utils/articleExcerpt';
import parseFrontmatter from '../../projects/website-angular/src/utils/parseFrontmatter';

const NEWS = path.join(__dirname, '../../projects/website-angular/content/about/news');

export interface Featured {
  /** "Developmental Cell Lineages of the Endocrine Pancreas", as the link's text. */
  name: string;
  /** "R-HSA-9820460". */
  stId: string;
}

function readFeatured(): Featured {
  const stories = readdirSync(NEWS)
    .filter((file) => /\.mdx?$/.test(file))
    .map((file) => {
      const slug = file.replace(/\.mdx?$/, '');
      const { frontmatter, body } = parseFrontmatter(readFileSync(path.join(NEWS, file), 'utf8'));
      const date = typeof frontmatter['date'] === 'string' ? frontmatter['date'] : '';
      return {
        slug,
        title: typeof frontmatter['title'] === 'string' ? frontmatter['title'] : slug,
        date: date ? new Date(date).getTime() : -Infinity,
        excerpt: articleExcerpt(body),
      };
    })
    // As the index: newest first, the undated after, ties by name.
    .sort((a, b) => b.date - a.date || a.slug.localeCompare(b.slug))
    .slice(0, 10);
  const announcement = stories.find(({ title }) => /^\s*(?:V|Version\s+)\d+\b/i.test(title));
  const link = announcement ? firstPathwayLink(announcement.excerpt) : null;
  if (!link) {
    throw new Error('No release announcement among the ten newest news stories links to a pathway');
  }
  return link;
}

export const FEATURED: Featured = readFeatured();

const SPOTLIGHTS = path.join(
  __dirname,
  '../../projects/website-angular/content/content/reactome-research-spotlight'
);

/**
 * The newest Research Spotlight's title, as the spotlight list and the home
 * page choose it: the latest `date`, ties by file name (generate-index.ts).
 * From the content: a test that named November's spotlight failed the pull
 * request that added December's.
 */
function readNewestSpotlight(): string {
  const [newest] = readdirSync(SPOTLIGHTS)
    .filter((file) => /\.mdx?$/.test(file))
    .map((file) => {
      const slug = file.replace(/\.mdx?$/, '');
      const { frontmatter } = parseFrontmatter(readFileSync(path.join(SPOTLIGHTS, file), 'utf8'));
      const date = typeof frontmatter['date'] === 'string' ? frontmatter['date'] : '';
      return {
        slug,
        // As generate-index.ts: an empty title falls back to the file's name.
        title: (typeof frontmatter['title'] === 'string' && frontmatter['title']) || slug,
        date: date ? new Date(date).getTime() : -Infinity,
      };
    })
    .sort((a, b) => b.date - a.date || a.slug.localeCompare(b.slug));
  if (!newest) throw new Error('No Research Spotlight in the content');
  return newest.title;
}

export const NEWEST_SPOTLIGHT: string = readNewestSpotlight();

/** A name as a part of a regular expression, matched as written. */
export const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
