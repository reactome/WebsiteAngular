import { marked } from 'marked';
import truncateHtml from './truncateHtml';
import { plainText } from './site-text';

/** How many words of an article an excerpt keeps, in the news index and the listing. */
export const EXCERPT_WORDS = 50;

/**
 * An article's excerpt: its body rendered, then its opening words, ending in
 * "..." only when the body was cut. Both the news index
 * (scripts/generate-index.ts) and an article fetched on its own
 * (ContentService.getArticle) are given this one.
 *
 * HTML, never Markdown (#951). It was cut from the Markdown, so a cut through
 * a link or a bold phrase left half its syntax behind -- `[Name](</content/…`
 * or an unpaired `**` -- which nothing could render any more, and readers of
 * the news list saw it written out. Rendered first, a cut closes the tags it is
 * inside, and the words counted are the ones a reader sees.
 */
export default function articleExcerpt(body: string): string {
  return truncateHtml(marked.parse(body, { async: false }), EXCERPT_WORDS);
}

/**
 * The first pathway an excerpt links to, `/PathwayBrowser/#R-HSA-n` or `#n`,
 * with its link's text: a release announcement's featured pathway, as the home
 * page reads it. A link with no text, a linked picture, is passed over for the
 * next: an announcement that opens with its illustration names its pathway
 * after it.
 */
export function firstPathwayLink(excerpt: string): { name: string; stId: string } | null {
  for (const link of excerpt.matchAll(
    /<a\s[^>]*href="\/PathwayBrowser\/#(?:R-HSA-)?(\d+)"[^>]*>([\s\S]*?)<\/a>/g
  )) {
    const name = link[2] === undefined ? '' : plainText(link[2]);
    if (link[1] && name) return { name, stId: `R-HSA-${link[1]}` };
  }
  return null;
}
