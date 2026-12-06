import { CONTENT_SERVICE } from '../../../../../pathway-browser/src/environments/environment';
import { PHONE_QUERY } from '../../../../../pathway-browser/src/app/shared/phone/phone';
import { ILLUSTRATED } from './illustrated';

/** One slide: a pathway's illustration, opening the pathway in the browser. */
export interface Slide {
  stId: string;
  name: string;
  /** The picture: on every screen, or on a wider one where there is a phoneImage. */
  image: string;
  /** The same picture, smaller, for a phone (PHONE); none for a drawing, which any width suits. */
  phoneImage?: string;
  /** "V98" for the release's featured pathway, which the caption says is new. */
  release?: string;
}

/**
 * A phone: the spec 034 breakpoint (`PHONE_QUERY`, shared/phone), where a
 * featured pathway's picture is asked for at PHONE_QUALITY.
 */
export const PHONE = PHONE_QUERY;

/**
 * The exporter's quality on a wider screen, and on a phone. Its only option
 * that sizes a picture: it takes no width, and every illustration is drawn on
 * the same 1600 x 1000 page, so 3 is 880 x 550 pixels (540 KB for V98's
 * featured pathway) and 2 is 520 x 325 (220 KB), about 1.6 pixels to each of
 * a 390-pixel phone's.
 */
const QUALITY = 3;
const PHONE_QUALITY = 2;

/** The content service's picture of a pathway: for a top-level pathway, its illustration. */
const pictureOf = (stId: string, quality: number) =>
  `${CONTENT_SERVICE}/exporter/diagram/${stId}.png?quality=${quality}`;

/**
 * The release's featured pathway: a PNG, for a wider screen and for a phone.
 * Not its drawing: whatever a release features is drawn at whatever size, and
 * V98's (Developmental Cell Lineages of the Endocrine Pancreas) is a 15 MB SVG,
 * 6 MB on the wire, where its PNG is 540 KB, or 220 KB on a phone.
 */
export const picturesOf = (stId: string) => ({
  image: pictureOf(stId, QUALITY),
  phoneImage: pictureOf(stId, PHONE_QUALITY),
});

/**
 * The content service's drawing of an illustrated pathway: its illustration as
 * the exporter's SVG, on the same 1600 x 1000 page as its PNG, the text drawn
 * as paths, so it needs no font and is sharp at any width. The seven of
 * ILLUSTRATED are 75-265 KB on the wire (V98), where their quality-3 PNGs are
 * 210-660 KB and the phone's quality-2 ones 90-280 KB;
 * e2e/release/home-carousel.spec.ts holds each to 1 MB unpacked.
 */
const drawingOf = (stId: string) => `${CONTENT_SERVICE}/exporter/diagram/${stId}.svg`;

/** The featured pathway first, then the illustrated ones, without it twice. */
export function slidesWith(featured: Slide | null): Slide[] {
  const rest = ILLUSTRATED.filter((p) => p.stId !== featured?.stId).map((p) => ({
    ...p,
    image: drawingOf(p.stId),
  }));
  return featured ? [featured, ...rest] : rest;
}
