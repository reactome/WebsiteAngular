/**
 * The newest release's featured pathway, read from the news as the home page
 * reads it (home-page.component.ts): of the ten newest stories, the first
 * whose headline announces a release ("V99 Released", "Version 98 Released"),
 * and the first pathway that story links to.
 *
 * From the content, not written into the tests: each release's announcement
 * changes it, and a test that named V98's pathway failed the pull request
 * that added V99's news.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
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
    .map((file) => parseFrontmatter(readFileSync(path.join(NEWS, file), 'utf8')))
    .map(({ frontmatter, body }) => ({
      title: String(frontmatter['title'] ?? ''),
      date: new Date(String(frontmatter['date'] ?? '')).getTime() || 0,
      body,
    }))
    .sort((a, b) => b.date - a.date)
    .slice(0, 10);
  const announcement = stories.find(({ title }) => /^\s*(?:V|Version\s+)\d+\b/i.test(title));
  const link = announcement
    ? /\[([^\]]+)\]\(<?\/PathwayBrowser\/#(?:R-HSA-)?(\d+)>?\)/.exec(announcement.body)
    : null;
  if (!link?.[1] || !link[2]) {
    throw new Error('No release announcement among the ten newest news stories links to a pathway');
  }
  return { name: link[1].trim(), stId: `R-HSA-${link[2]}` };
}

export const FEATURED: Featured = readFeatured();

/** A name as a part of a regular expression, matched as written. */
export const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
