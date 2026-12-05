import { CONTENT_SERVICE } from '../../../../../pathway-browser/src/environments/environment';
import { ILLUSTRATED } from './illustrated';

/** One slide: a pathway's illustration, opening the pathway in the browser. */
export interface Slide {
  stId: string;
  name: string;
  /** The picture on a wider screen. */
  image: string;
  /** The same picture, smaller, for a phone (PHONE). */
  phoneImage: string;
  /** "V98" for the release's featured pathway, which the caption says is new. */
  release?: string;
}

/**
 * A phone: the spec 034 breakpoint (the width the Pathway Browser's viewport
 * already uses), where the pictures are asked for at PHONE_QUALITY.
 */
export const PHONE = '(max-width: 700px)';

/**
 * The exporter's quality on a wider screen, and on a phone. Its only option
 * that sizes a picture: it takes no width, and every illustration is drawn on
 * the same 1600 x 1000 page, so 3 is 880 x 550 pixels (200-660 KB for these
 * pathways) and 2 is 520 x 325 (90-280 KB), about 1.6 pixels to each of a
 * 390-pixel phone's.
 */
const QUALITY = 3;
const PHONE_QUALITY = 2;

/** The content service's picture of a pathway: for a top-level pathway, its illustration. */
const pictureOf = (stId: string, quality = QUALITY) =>
  `${CONTENT_SERVICE}/exporter/diagram/${stId}.png?quality=${quality}`;

/** A pathway's pictures, for a wider screen and for a phone. */
export const picturesOf = (stId: string) => ({
  image: pictureOf(stId),
  phoneImage: pictureOf(stId, PHONE_QUALITY),
});

/** The featured pathway first, then the illustrated ones, without it twice. */
export function slidesWith(featured: Slide | null): Slide[] {
  const rest = ILLUSTRATED.filter((p) => p.stId !== featured?.stId).map((p) => ({
    ...p,
    ...picturesOf(p.stId),
  }));
  return featured ? [featured, ...rest] : rest;
}
