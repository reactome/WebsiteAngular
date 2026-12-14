/**
 * A content body's headings, levelled to follow on from the page's own heading
 * (spec 038, T012).
 *
 * Most content files were written with their title as `##`, which the page
 * shows as its h1 (`stripFirstH` drops it from the body), and their sections as
 * `###` or deeper. So the outline a screen reader lists jumped from the h1 to an
 * h3, with nothing between: axe's heading-order rule, and 24 of the content
 * files began that way. Each heading here is moved up to one level below the
 * heading it sits under, and never down. A heading that moves keeps the size it
 * was written at, through its `look-hN` class (src/styles.scss), so the page
 * looks as it did.
 *
 * `top` is the level of a body's first heading: 2 under a page's h1, 3 in a
 * news card under its title's h2.
 */
export default function levelHeadings(html: string, top = 2): string {
  const open: { written: number; level: number }[] = [];
  return html.replace(
    /<h([1-6])(\s[^>]*)?>([\s\S]*?)<\/h\1\s*>/gi,
    (whole: string, n: string, attributes: string | undefined, inner: string) => {
      const written = Number(n);
      let parent = open.at(-1);
      while (parent && parent.written >= written) {
        open.pop();
        parent = open.at(-1);
      }
      const level = Math.min(written, parent ? parent.level + 1 : top);
      open.push({ written, level });
      if (level === written) return whole;
      return `<h${level}${withLook(attributes ?? '', written)}>${inner}</h${level}>`;
    }
  );
}

/** The heading's attributes with `look-hN` added to its class. */
function withLook(attributes: string, written: number): string {
  const look = `look-h${written}`;
  const classed = /(\sclass\s*=\s*)(["'])(.*?)\2/i;
  if (classed.test(attributes))
    return attributes.replace(
      classed,
      (_m, start: string, quote: string, names: string) =>
        `${start}${quote}${names ? `${names} ` : ''}${look}${quote}`
    );
  return `${attributes} class="${look}"`;
}
