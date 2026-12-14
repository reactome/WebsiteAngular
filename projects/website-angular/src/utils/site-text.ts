/**
 * The words a page's head is made of, shared by the site (page-title.ts, the
 * page search's index) and the server, which fills each page's head before
 * any script runs (tools/site-head/head.ts, specs/038 T016). Kept here, with
 * no import, so Node loads it as it is and the tab and the served head never
 * disagree.
 */

/** The site's name, last in every title. */
export const SITE_NAME = 'Reactome';

/** The home page's title. */
export const HOME_TITLE = 'Reactome Pathway Knowledgebase';

/** Between the parts of a title. */
const TITLE_SEPARATOR = ' · ';

/**
 * The site's description: one sentence, for the home page and for any page
 * that has none of its own (contracts/head.md).
 */
export const SITE_DESCRIPTION =
  'Reactome is a free, open-source, curated and peer-reviewed pathway database, ' +
  'with tools to visualise, interpret and analyse pathway knowledge.';

/** About as long as a search result shows a description. */
const DESCRIPTION_LENGTH = 160;

/**
 * A page's title: what it shows, most specific first, then the site's name
 * ("Apoptosis (R-HSA-109581) · Reactome"). Every page was titled "Reactome",
 * so every tab, bookmark and search result read the same.
 */
export function pageTitle(...parts: (string | null | undefined)[]): string {
  const named = parts.map((part) => part?.trim()).filter((part): part is string => !!part);
  return [...named, SITE_NAME].join(TITLE_SEPARATOR);
}

/** A title without the site's name after it, as a link card shows it beside the site's. */
export function titleWithoutSite(title: string): string {
  const suffix = TITLE_SEPARATOR + SITE_NAME;
  return title.endsWith(suffix) ? title.slice(0, -suffix.length) : title;
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
};

/**
 * Text written as HTML (an object's summation) as plain text: tags dropped,
 * entities read, white space run together. A tag that breaks a line leaves a
 * space, so words either side of it stay apart.
 */
export function plainText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?(p|br|div|li|ul|ol|h[1-6]|tr|td|th|table|blockquote)\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
      if (name[0] === '#') {
        const code =
          name[1] === 'x' || name[1] === 'X'
            ? parseInt(name.slice(2), 16)
            : parseInt(name.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : whole;
      }
      return ENTITIES[name.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Text at most `max` characters long, cut at a word: what fits, up to the last
 * space before the limit, and an ellipsis to say there is more. A single word
 * longer than the limit is cut where the limit falls.
 */
export function cutAtWord(text: string, max = DESCRIPTION_LENGTH): string {
  const whole = text.replace(/\s+/g, ' ').trim();
  const chars = [...whole];
  if (chars.length <= max) return whole;
  const room = chars.slice(0, max - 1).join('');
  // The room ends at a word's end when a space comes next; else back to the last.
  const space = chars[max - 1] === ' ' ? room.length : room.lastIndexOf(' ');
  const kept = space > 0 ? room.slice(0, space) : room;
  return kept.replace(/[\s,;:.–—-]+$/, '') + '…';
}
