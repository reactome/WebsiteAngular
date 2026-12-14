/**
 * The short version of a Research Spotlight, from its markdown body: the text
 * of the `<!-- short-version ... -->` block at the end of the article, or null
 * when the article has none.
 *
 * The long form is the article itself. The short form rides along in a block a
 * browser does not show, so the article page is unchanged, and the home page
 * shows this text in full instead of cutting the long form short.
 */
export default function shortVersion(markdown: string): string | null {
  const match = markdown.match(/<!--\s*short-version[ \t]*\r?\n([\s\S]*?)-->/);
  const text = match?.[1]?.trim();
  return text ? text : null;
}
