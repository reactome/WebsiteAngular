/**
 * Every article carries the date it was published (specs/038 T022).
 *
 * The news list and the research spotlights are ordered by it, and the
 * sitemap of the site's pages gives it as each article's `<lastmod>`, which is
 * how a search engine notices a new article without fetching every page. An
 * article without one sorted as if published at build time, and is listed
 * with no date for a search engine to go by.
 *
 * The FAQ's questions came from the old site without dates; they are listed
 * below, and the list only shrinks: a question given its date leaves it, and a
 * new one must have one.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import parseFrontmatter from '../../utils/parseFrontmatter';

const CONTENT = 'projects/website-angular/content';

/** The collections whose files are dated articles (documentation/tina-cms.md). */
const ARTICLES = ['about/news', 'content/reactome-research-spotlight', 'documentation/faq'];

/**
 * Undated when they were imported from the old site, which kept no date for
 * them. Not to be filled in by guessing: a date here is a claim about when the
 * answer was written.
 */
const UNDATED = [
  'documentation/faq/analysis/api-and-r/215-pathway-analysis-api.mdx',
  'documentation/faq/analysis/api-and-r/216-gene-symbol.mdx',
  'documentation/faq/analysis/api-and-r/217-pathway-analysis-r.mdx',
  'documentation/faq/analysis/fiviz/218-non-human-fiviz.mdx',
  'documentation/faq/analysis/fiviz/219-fiviz-differential-expression.mdx',
  'documentation/faq/analysis/general/197-convert-to-human.mdx',
  'documentation/faq/analysis/general/207-statistical-analysis.mdx',
  'documentation/faq/analysis/general/208-visualizing-gene-expression.mdx',
  'documentation/faq/analysis/general/209-expanded-event-hierarchy.mdx',
  'documentation/faq/analysis/general/210-query-genes-per-pathway.mdx',
  'documentation/faq/analysis/general/211-permanent-analysis-results.mdx',
  'documentation/faq/analysis/reactome-gsa/212-gsa-training-material.mdx',
  'documentation/faq/analysis/reactome-gsa/213-differentially-expressed-genes.mdx',
  'documentation/faq/analysis/reactome-gsa/214-truncated-gsa-analysis-output.mdx',
  'documentation/faq/general-website/195-no-results.mdx',
  'documentation/faq/general-website/199-non-human-species.mdx',
  'documentation/faq/general-website/201-identifiers.mdx',
  'documentation/faq/general-website/202-earlier-versions.mdx',
  'documentation/faq/general-website/203-pathways-per-organ.mdx',
  'documentation/faq/general-website/204-kegg-to-reactome.mdx',
  'documentation/faq/general-website/205-inferred-pathways-download.mdx',
  'documentation/faq/graph-database-and-cypher-query/198-install-neo4j.mdx',
  'documentation/faq/graph-database-and-cypher-query/221-cypher-gene-list-to-pathways.mdx',
  'documentation/faq/graph-database-and-cypher-query/222-disease-to-pathways-api-or-neo4j.mdx',
  'documentation/faq/graph-database-and-cypher-query/223-neo4j-all-genes-for-a-pathway.mdx',
  'documentation/faq/graph-database-and-cypher-query/224-ppi-to-pathways-graph.mdx',
  'documentation/faq/illustrations-figures/38-illustrations-figures.mdx',
];

function articleFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return articleFiles(path);
    return /\.mdx?$/.test(path) ? [path] : [];
  });
}

/**
 * A date as the template asks for it (`2026-12-14`), or with the time and zone
 * the imported articles carry (`2018-03-26T16:00:21-04:00`); a real day.
 */
export function isArticleDate(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const match =
    /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/.exec(
      value.trim()
    );
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

describe('article dates', () => {
  const files = ARTICLES.flatMap((collection) => articleFiles(join(CONTENT, collection)));
  const undated = files
    .filter(
      (file) => !isArticleDate(parseFrontmatter(readFileSync(file, 'utf8')).frontmatter['date'])
    )
    .map((file) => relative(CONTENT, file))
    .sort();

  it('finds the articles', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it('gives every article a date, as YYYY-MM-DD', () => {
    // A file named here has no `date:` line, or one that is not a real day:
    // add `date: YYYY-MM-DD` to its frontmatter, the day it is published.
    expect(undated.filter((file) => !UNDATED.includes(file))).toEqual([]);
  });

  it('lists only questions still undated', () => {
    // A question named here now has its date: take it off UNDATED.
    expect(UNDATED.filter((file) => !undated.includes(file))).toEqual([]);
  });

  it('tells a date from what is not one', () => {
    expect(isArticleDate('2026-12-14')).toBe(true);
    expect(isArticleDate('2018-03-26T16:00:21-04:00')).toBe(true);
    expect(isArticleDate('2026-02-30')).toBe(false);
    expect(isArticleDate('14/12/2026')).toBe(false);
    expect(isArticleDate('December 2026')).toBe(false);
    expect(isArticleDate('')).toBe(false);
    expect(isArticleDate(undefined)).toBe(false);
  });
});
