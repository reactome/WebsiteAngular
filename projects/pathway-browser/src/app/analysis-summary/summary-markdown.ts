import { marked } from 'marked';

/**
 * The summary's text as HTML: the model writes Markdown, and shown as plain text
 * its bold arrived as stars round the words (#1358).
 *
 * Done as the search page's answer does it. `&` and `<` are escaped first, so
 * nothing in the text reaches the page as markup of its own, only what
 * Markdown makes of it; Angular's sanitiser then sees it on the way in.
 *
 * Runs on partial text on every token: a `**` whose closing pair has not yet
 * arrived shows as stars until it does, then as bold.
 */
export function summaryHtml(text: string): string {
  if (!text) return '';
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return marked.parse(escaped, { async: false }) as string;
}
