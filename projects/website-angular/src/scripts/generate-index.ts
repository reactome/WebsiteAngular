import * as fs from 'fs';
import * as path from 'path';
import { ArticleIndexItem } from '../types/article';
import parseFrontmatter from '../utils/parseFrontmatter';
import articleExcerpt from '../utils/articleExcerpt';
import { duplicateArticles } from './article-duplicates';
import { siteSearchItems } from './site-search-items';

/**
 * Generate a consolidated site search index covering all content
 */
function generateSiteSearchIndex(): void {
  const contentRoot = path.resolve(process.cwd(), 'projects', 'website-angular', 'content');

  if (!fs.existsSync(contentRoot)) {
    console.warn('Content directory not found:', contentRoot);
    return;
  }

  const items = siteSearchItems(contentRoot);

  // Write to public assets so it can be fetched at runtime
  const outputDir = path.resolve(process.cwd(), 'projects', 'website-angular', 'public');
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  const outputPath = path.join(outputDir, 'site-search-index.json');
  fs.writeFileSync(outputPath, JSON.stringify(items));
  // console.log(
  //   `Site search index generated: ${items.length} entries → ${outputPath}`
  // );
}

/** An article as the index file holds it: its date as written, if it has one. */
type IndexEntry = Omit<ArticleIndexItem, 'date'> & { date?: string };

function loadNewsArticlesFromDir(dir: string): IndexEntry[] {
  if (!fs.existsSync(dir)) return [];

  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.mdx') || f.endsWith('.md'));

  const articles = files
    .map((filename) => {
      const filePath = path.join(dir, filename);
      const content = fs.readFileSync(filePath, 'utf-8');
      const { frontmatter, body } = parseFrontmatter(content);

      return {
        title: frontmatter['title'] || filename.replace(/\.(mdx|md)$/, ''),
        author: frontmatter['author'] || undefined,
        excerpt: articleExcerpt(body || ''),
        // An undated file (the FAQ's questions) stays undated: "now" made the
        // FAQ's order change from one build to the next.
        ...(frontmatter['date'] ? { date: frontmatter['date'] } : {}),
        slug: filename.replace(/\.(mdx|md)$/, ''),
        tags:
          typeof frontmatter['tags'] === 'string'
            ? frontmatter['tags']
                .split(',')
                .map((t: string) => t.trim().replace(/^[["']+|[\]'"]+$/g, ''))
            : frontmatter['tags'],
      } as IndexEntry;
    })
    // Newest first; the undated after, by name, so the order is the same on
    // every build.
    .sort(
      (a, b) =>
        (b.date ? new Date(b.date).getTime() : -Infinity) -
          (a.date ? new Date(a.date).getTime() : -Infinity) || a.slug.localeCompare(b.slug)
    );

  const duplicates = duplicateArticles(articles);
  if (duplicates.length) {
    throw new Error(
      `${dir} lists the same article more than once:\n` +
        duplicates.map((slugs) => `  ${slugs.join('  =  ')}`).join('\n')
    );
  }
  return articles;
}

/** A folder's index: its own articles under `articles`, and each subfolder's index by its name. */
interface ArticleTree {
  [name: string]: ArticleTree | IndexEntry[];
}

function buildRecursiveIndex(dir: string): ArticleTree {
  const result: ArticleTree = {};

  // Root-level articles
  const rootArticles = loadNewsArticlesFromDir(dir);
  if (rootArticles.length > 0) {
    result['articles'] = rootArticles;
  }

  // Subdirectories
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.isDirectory()) {
      const subdirPath = path.join(dir, entry.name);
      const subIndex = buildRecursiveIndex(subdirPath);

      // Only include if it has content
      if (Object.keys(subIndex).length > 0) {
        result[entry.name] = subIndex;
      }
    }
  }

  return result;
}

/**
 * Generate a JSON file with optional recursive indexing
 */
function generateIndex(directories: string[], recursive: boolean = true): void {
  const outputDir = path.resolve(process.cwd(), ...directories);

  if (!fs.existsSync(outputDir)) {
    console.warn('Directory not found:', outputDir);
    return;
  }

  const index = recursive
    ? buildRecursiveIndex(outputDir)
    : { articles: loadNewsArticlesFromDir(outputDir) };

  const outputPath = path.join(outputDir, 'index.json');
  fs.writeFileSync(outputPath, JSON.stringify(index, null, 2));
}

// Run on module load
generateIndex(['projects', 'website-angular', 'content', 'about', 'news']);
generateIndex(['projects', 'website-angular', 'content', 'content', 'reactome-research-spotlight']);
generateIndex(['projects', 'website-angular', 'content', 'documentation', 'faq'], true);
generateSiteSearchIndex();
