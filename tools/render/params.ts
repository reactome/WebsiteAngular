/**
 * What the render endpoint accepts, kept apart from the server so it can be
 * read and tested without starting one.
 */
/**
 * Everything this endpoint understands, in the order a canonical URL states them.
 *
 * A parameter outside this list is **refused, not ignored**, and that is a
 * deliberate reversal of the usual web convention. Two reasons, and the second
 * is the one that matters.
 *
 * Ignoring one is a silent wrong answer. `?quality=10` served at the default
 * size, or `?flg=TP53` served unflagged, comes back 200 and the caller cannot
 * tell. That is exactly the shape of every bug worth having found this month,
 * and it is the failure mode to expect when these paths take over what the Java
 * exporter serves -- which have eleven parameters of their own.
 *
 * And it is what lets these responses ever be cached. `.png`, `.svg` and `.gif`
 * are cached by extension on our zone already: only `Cache-Control: private,
 * no-cache` below keeps render output out of Cloudflare, so the moment that
 * header is relaxed to cache the good URLs, `?x=<random>` becomes cacheable too
 * -- unbounded entries for one picture, with no rule involved and nothing to
 * connect the bloat to the change. Refusing unknown parameters bounds what can
 * ever be stored, and bounding it is the precondition for caching at all rather
 * than a tidiness argument.
 *
 * `genome-wide` and the id itself are in the path, not here.
 */
export const ACCEPTED = [
  'layout',
  'select',
  'highlight',
  'scale',
  'subpathways',
  'dark',
  'delay',
  'maxSize',
  'token',
  'species',
];

/**
 * Bounds for the parameters that take a number, so a value can be refused too.
 *
 * `maxSize` is 0 (the diagram's own size) or at least 200 pixels: since it
 * fits PNG and JPEG too (spec 038 T020), a few pixels' worth drew a whole
 * diagram only to fail the render's own size floor, a 500 for the client's
 * mistake. 200 is well above that floor on a large diagram.
 */
export const BOUNDS: Record<string, [low: number, high: number]> = {
  scale: [0.25, 2],
  delay: [50, 10_000],
  maxSize: [200, 8000],
};

/** The parameters for which 0 means "none", whatever their bounds. */
const ZERO_IS_NONE = new Set(['maxSize']);

/** What a refused value of `key` should have been, for the error body. */
export function boundsRule(key: string) {
  const [low, high] = BOUNDS[key] ?? [];
  return `"${key}" must be ${ZERO_IS_NONE.has(key) ? '0 or ' : ''}a number between ${low} and ${high}`;
}

/** A request's query, as express parses it. */
type Query = Record<string, unknown>;

/**
 * The URL this request should have used, for the error body to quote.
 *
 * Only the parameters that were understood, in ACCEPTED's order, so following
 * it lands on one cache entry rather than on a permutation of one.
 */
export function canonicalUrl(name: string, format: string, query: Query) {
  const kept = ACCEPTED.filter(
    (key) =>
      key in query &&
      // Text only. A repeated parameter has no single value to suggest, and
      // joining the array would recommend `token=a%2Cb` -- a different URL
      // that is also wrong; a bracketed one's object would be `[object Object]`.
      typeof query[key] === 'string' &&
      !(key in BOUNDS && !inBounds(key, query[key]))
  ).map((key) => `${key}=${encodeURIComponent(String(query[key]))}`);
  return `/render/${name}.${format}${kept.length ? `?${kept.join('&')}` : ''}`;
}

export function inBounds(key: string, value: unknown) {
  const number = Number(value);
  const bounds = BOUNDS[key];
  // Every caller has checked `key in BOUNDS`.
  if (!bounds) throw new Error(`no bounds for ${key}`);
  const [low, high] = bounds;
  if (ZERO_IS_NONE.has(key) && number === 0) return true;
  return Number.isFinite(number) && number >= low && number <= high;
}

/**
 * Parameters whose values are a closed set, so a value outside it is refused.
 *
 * These were the quiet ones. `subpathways` was `!== 'false'`, so `?subpathways=no`
 * meant *true*; `dark` was `=== 'true'`, so `?dark=yes` meant *false*; and
 * `layout` fell back to the default for anything but the one word. Each is a
 * caller asking for something and being given the opposite, with a 200.
 */
export const ENUMS: Record<string, string[]> = {
  layout: ['reaction'],
  subpathways: ['true', 'false'],
  dark: ['true', 'false'],
};

/**
 * `layout=reaction` draws a reaction's own layout, so it needs a reaction.
 *
 * Asked of a pathway the render page never becomes ready, the wait runs its
 * full 45 seconds and the caller gets a Playwright timeout as a 500 — holding
 * one of only two render slots while it does. Read from the graph rather than
 * recalled: `CellDevelopmentStep` and `CellLineagePath` are both easy to miss.
 */
export const REACTION_CLASSES = new Set([
  'BlackBoxEvent',
  'CellDevelopmentStep',
  'Depolymerisation',
  'FailedReaction',
  'Polymerisation',
  'Reaction',
]);

/**
 * `select` and `token` are deliberately not shape-checked.
 *
 * `select` is handed to the diagram's own lookup, which resolves more than
 * stable ids, and a token is opaque to us. Inventing a pattern for either would
 * refuse callers over a rule we made up — the guessing this whole change exists
 * to stop, pointed the other way.
 */
export function badEnums(query: Query) {
  return Object.entries(ENUMS)
    .filter(([key, values]) => key in query && !values.includes(String(query[key])))
    .map(([key, values]) => `"${key}" must be ${values.map((v) => `"${v}"`).join(' or ')}`);
}

/**
 * `species` picks whose overview the genome-wide view draws, by taxId (spec
 * 006 T093: the old fireworks exporter's URL names one). A pathway decides
 * its own species, so naming one there is a question with two answers.
 */
export function speciesProblem(name: string, query: Query) {
  if (!('species' in query)) return undefined;
  if (name !== 'genome-wide')
    return '"species" applies only to genome-wide; a pathway is its own species';
  return /^[1-9]\d*$/.test(String(query['species']))
    ? undefined
    : '"species" must be a taxId, e.g. 9606';
}

/**
 * Parameters given more than once, which express hands over as an array.
 *
 * Refused rather than resolved to a first or last value, because "which one did
 * it take" is not a question a caller should have to ask. It was also a real
 * hole: `token` was read as `typeof … === 'string' ? … : ''`, so
 * `?token=a&token=b` rendered with **no token at all** — an analysis overlay
 * silently not applied, with a 200. The others were refused already, but only
 * as a side effect of their value checks failing on `"a,b"`; this makes it the
 * rule rather than an accident.
 */
export function repeated(query: Query) {
  return Object.keys(query).filter((key) => Array.isArray(query[key]));
}

/**
 * Parameters given with brackets -- `token[a]=x` -- which the query parser
 * (Express 4's, kept: service.ts) hands over as an object.
 *
 * The same hole as a repeated one: `token`, `select` and `highlight` are read
 * only when they are text, so `?token[a]=x` drew the figure with no analysis
 * overlay, and a 200. The others were refused only because their value checks
 * failed on the object. Refused as a rule.
 */
export function bracketed(query: Query) {
  return Object.keys(query).filter((key) => {
    const value = query[key];
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  });
}

/** A figure's label: asked again before it is reused, and never by the edge. */
const FIGURE_CACHE = 'private, no-cache';
/** A card's: kept at the edge until the release purge, an hour in a browser (spec 011). */
const CARD_CACHE = 'public, max-age=3600, s-maxage=31536000';
/**
 * A card's longest side, as the page's head names it (`CARD_SIZE` in the
 * site's utils/site-text.ts, which imports nothing, so it cannot share this
 * one; tools/render/card-size.spec.ts holds the two together).
 */
const CARD_SIZE = '1200';

/**
 * The caching label on a figure (spec 038 T020, research R8). A pathway's link
 * card -- a PNG or JPEG asked for with `maxSize` and nothing else, exactly as
 * the page's head names it -- is the same for everyone for the whole release,
 * and link readers give up within seconds, so the edge keeps it, as it keeps
 * the content service's release-fixed answers. Every other figure stays
 * `private, no-cache`: a download outlived the renderer that drew it when the
 * edge kept one (service.ts). Only the card's one spelling, as sent and at the
 * card's size, is public, so the edge holds at most one card per pathway and
 * format, whatever is asked: a run through every size from 1 to 8000 is not
 * kept there 8000 times over.
 */
export function figureCacheControl(format: string, originalUrl: string) {
  if (format !== 'png' && format !== 'jpeg') return FIGURE_CACHE;
  const query = originalUrl.includes('?') ? originalUrl.slice(originalUrl.indexOf('?') + 1) : '';
  return query === `maxSize=${CARD_SIZE}` ? CARD_CACHE : FIGURE_CACHE;
}
