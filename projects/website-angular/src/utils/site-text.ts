/**
 * The words a page's head is made of, and its tags, shared by the site
 * (page-title.ts, page-head.ts, the page search's index) and the server, which fills each page's head before
 * any script runs (tools/site-head/head.ts, specs/038 T016). Kept here, with
 * no import, so Node loads it as it is and the tab and the served head never
 * disagree.
 */

/** The site's name, last in every title. */
const SITE_NAME = 'Reactome';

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
 * An object's summary: the first of its summations with any text, as plain
 * text, whole. A summation written before in the same answer is a bare dbId,
 * or a JSOG reference: none of an object's own is, as the content service
 * writes the object first.
 */
export function summaryOf(summations: unknown): string | undefined {
  if (!Array.isArray(summations)) return undefined;
  const written: readonly unknown[] = summations;
  for (const summation of written) {
    if (typeof summation !== 'object' || summation === null || !('text' in summation)) continue;
    if (typeof summation.text !== 'string') continue;
    const plain = plainText(summation.text);
    if (plain) return plain;
  }
  return undefined;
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

/** A link card's picture. */
export interface Card {
  url: string;
  /** Its size, where known before it is drawn: a diagram's follows its layout. */
  width?: number;
  height?: number;
  alt: string;
}

/** The default card, 1200 × 630 (T015), under the deployment's origin. */
const DEFAULT_CARD_PATH = '/assets/share/reactome-card.png';

/** The site's default card, at `origin`. */
export function defaultCard(origin: string): Card {
  return { url: origin + DEFAULT_CARD_PATH, width: 1200, height: 630, alt: 'The Reactome logo' };
}

/** A pathway's card's longest side, in pixels (research R8). */
const CARD_SIZE = 1200;

/** What an object's card is chosen by, as the content service answers it. */
export interface Pictured {
  stId?: string | undefined;
  displayName: string;
  hasDiagram?: boolean | undefined;
  hasEHLD?: boolean | undefined;
}

/**
 * An object's card (FR-011, T020): a pathway's illustration as JPEG, or its
 * diagram as PNG, drawn by the render service at most CARD_SIZE on the longer
 * side; the default card for anything with neither. Only named: the head never
 * waits on the picture. An illustration is drawn in the render page's 1600 ×
 * 1000 box, so its card's size is known; a diagram's follows its layout.
 */
export function objectCard(origin: string, object: Pictured): Card {
  const { stId, displayName } = object;
  if (stId && /^R-[A-Z]{3}-\d+$/.test(stId)) {
    const render = `${origin}/RenderService/render/${stId}`;
    if (object.hasEHLD) {
      return {
        url: `${render}.jpeg?maxSize=${CARD_SIZE}`,
        width: CARD_SIZE,
        height: (CARD_SIZE * 1000) / 1600,
        alt: `The illustration of ${displayName}`,
      };
    }
    if (object.hasDiagram) {
      return { url: `${render}.png?maxSize=${CARD_SIZE}`, alt: `The diagram of ${displayName}` };
    }
  }
  return defaultCard(origin);
}

/** What a page's head says, before it is written as tags (contracts/head.md). */
export interface HeadParts {
  title: string;
  description?: string | undefined;
  canonical?: string | undefined;
  image?: Card | undefined;
  /** The structured description (T019): the home page's, a pathway's, an article's, an entity's. */
  jsonLd?: Record<string, unknown> | undefined;
  noindex: boolean;
  /** An address that is not a page: its title, noindex and description alone. */
  notFound: boolean;
}

/** One tag of a page's head. */
export type HeadTag =
  | { kind: 'title'; text: string }
  | { kind: 'meta'; attribute: 'name' | 'property'; key: string; content: string }
  | { kind: 'canonical'; href: string }
  | { kind: 'json-ld'; data: Record<string, unknown> };

/**
 * The structured description's element's id: one per page, replaced in place
 * as the reader moves around.
 */
export const STRUCTURED_DATA_ID = 'structured-data';

/**
 * A page's head as the tags contracts/head.md lists, in order: what the server
 * writes (tools/site-head/head.ts) and what the site sets as a reader moves
 * around (page-head.ts), so the two never disagree.
 */
export function headTags(head: HeadParts): HeadTag[] {
  const tags: HeadTag[] = [{ kind: 'title', text: head.title }];
  const meta = (attribute: 'name' | 'property', key: string, content: string) =>
    tags.push({ kind: 'meta', attribute, key, content });
  if (head.noindex) meta('name', 'robots', 'noindex');
  if (head.description) meta('name', 'description', head.description);
  if (head.canonical) tags.push({ kind: 'canonical', href: head.canonical });
  if (head.notFound) return tags;
  meta('property', 'og:type', 'website');
  meta('property', 'og:site_name', SITE_NAME);
  meta('property', 'og:title', titleWithoutSite(head.title));
  if (head.description) meta('property', 'og:description', head.description);
  if (head.canonical) meta('property', 'og:url', head.canonical);
  if (head.image) {
    meta('property', 'og:image', head.image.url);
    if (head.image.width && head.image.height) {
      meta('property', 'og:image:width', String(head.image.width));
      meta('property', 'og:image:height', String(head.image.height));
    }
    meta('property', 'og:image:alt', head.image.alt);
  }
  meta('name', 'twitter:card', 'summary_large_image');
  if (head.jsonLd) tags.push({ kind: 'json-ld', data: head.jsonLd });
  return tags;
}
