/**
 * The site's pages as the page search finds them, one entry per content file:
 * its address, title, plain text and date. generate-index.ts writes them to
 * `site-search-index.json`, which the site's search reads and serve-prod.js
 * makes the pages sitemap from (specs/038 T022, tools/site-head/sitemap.ts).
 */
import * as fs from 'fs';
import * as path from 'path';
import { SiteSearchIndexItem } from '../types/site-search';
import parseFrontmatter from '../utils/parseFrontmatter';
import { pageDescription, stripMarkdown } from '../utils/page-description';

/**
 * Recursively find all .mdx/.md files in a directory
 */
function findAllMdxFiles(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findAllMdxFiles(fullPath));
    } else if (entry.name.endsWith('.mdx') || entry.name.endsWith('.md')) {
      // Skip index.json artifacts
      if (entry.name !== 'index.json') {
        results.push(fullPath);
      }
    }
  }
  return results;
}

/**
 * Map a file path to its site URL
 * e.g. content/about/what-is-reactome.mdx → /about/what-is-reactome
 *      content/about/news/article-1.mdx   → /about/news/article-1
 *      content/documentation/dev/index.mdx → /documentation/dev
 */
function filePathToUrl(filePath: string, contentRoot: string): string {
  let relative = path.relative(contentRoot, filePath);
  // Remove extension
  relative = relative.replace(/\.(mdx|md)$/, '');
  // Remove trailing /index
  relative = relative.replace(/\/index$/, '');
  // Convert to URL
  return '/' + relative.replace(/\\/g, '/');
}

/**
 * Infer a human-readable category from the top-level directory
 */
function inferCategory(url: string): string {
  const categoryMap: Record<string, string> = {
    about: 'About',
    content: 'Content',
    documentation: 'Documentation',
    community: 'Community',
    tools: 'Tools',
  };
  const topDir = url.split('/')[1] || '';
  // Special sub-categories
  if (url.startsWith('/about/news/')) return 'News';
  if (url.startsWith('/content/reactome-research-spotlight/')) return 'Research Spotlight';
  return categoryMap[topDir] || 'Other';
}

/** Every content page under `contentRoot`, as the site search index lists it. */
export function siteSearchItems(contentRoot: string): SiteSearchIndexItem[] {
  const allFiles = findAllMdxFiles(contentRoot);
  const items: SiteSearchIndexItem[] = [];
  const seenUrls = new Set<string>();
  let nextId = 1;

  for (const filePath of allFiles) {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const { frontmatter, body } = parseFrontmatter(raw);

    const url = filePathToUrl(filePath, contentRoot);

    // Skip duplicates (e.g. collaboration.mdx and collaboration/index.mdx)
    if (seenUrls.has(url)) continue;
    seenUrls.add(url);
    const title =
      (frontmatter['title'] as string) ||
      path
        .basename(filePath)
        .replace(/\.(mdx|md)$/, '')
        .replace(/-/g, ' ');
    const category = (frontmatter['category'] as string) ? inferCategory(url) : inferCategory(url);
    const plainBody = stripMarkdown(body);
    const excerpt = plainBody.slice(0, 200) + (plainBody.length > 200 ? '...' : '');

    items.push({
      id: nextId++,
      title,
      category,
      url,
      body: plainBody,
      excerpt,
      date: (frontmatter['date'] as string) || undefined,
      description: pageDescription(frontmatter, body),
      ...(typeof frontmatter['author'] === 'string' &&
        frontmatter['author'].trim() && { author: frontmatter['author'] }),
    });
  }

  return items;
}
