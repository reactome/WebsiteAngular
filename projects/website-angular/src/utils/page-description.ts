/**
 * A content page's description, as its head gives it (specs/038 T016, T018):
 * read by the page index the server describes each page from
 * (site-search-items.ts) and by the site, which keeps the head current as a
 * reader moves from page to page (page-head.ts). No file or Node module here,
 * so the site can load it.
 */
import { cutAtWord } from './site-text';

/**
 * Strip markdown/MDX syntax to produce plain text for search indexing
 */
export function stripMarkdown(md: string): string {
  return md
    .replace(/^---[\s\S]*?---\n?/, '') // frontmatter
    .replace(/import\s+.*?from\s+['"].*?['"]\s*;?\n?/g, '') // ESM imports
    .replace(/<[^>]+>/g, '') // HTML/JSX tags
    .replace(/!\[.*?\]\(.*?\)/g, '') // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // links → text
    .replace(/#{1,6}\s+/g, '') // headings
    .replace(/(\*{1,3}|_{1,3})(.*?)\1/g, '$2') // bold/italic
    .replace(/`{1,3}[^`]*`{1,3}/g, '') // inline/block code
    .replace(/>\s?/gm, '') // blockquotes
    .replace(/[-*+]\s+/gm, '') // list markers
    .replace(/\d+\.\s+/gm, '') // ordered list markers
    .replace(/\n{2,}/g, '\n') // collapse blank lines
    .replace(/\s+/g, ' ') // normalize whitespace
    .trim();
}

/**
 * What a page's head describes it with (contracts/head.md): its `description`
 * frontmatter, else its first paragraph -- the first block of text that is
 * not a heading, an import, a picture or markup alone -- as plain text, cut at
 * a word. None when the page has no text.
 */
export function pageDescription(
  frontmatter: Record<string, unknown>,
  body: string
): string | undefined {
  const own = frontmatter['description'];
  if (typeof own === 'string' && own.trim()) return cutAtWord(stripMarkdown(own));
  for (const block of body.replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const first = block.trim();
    if (!first || /^(#|import\s|export\s|!\[|---|\||```)/.test(first)) continue;
    const text = stripMarkdown(first);
    if (text) return cutAtWord(text);
  }
  return undefined;
}
