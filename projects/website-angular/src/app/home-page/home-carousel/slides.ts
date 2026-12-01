import { CONTENT_SERVICE } from '../../../../../pathway-browser/src/environments/environment';
import { ILLUSTRATED } from './illustrated';

/** One slide: a pathway's illustration, opening the pathway in the browser. */
export interface Slide {
  stId: string;
  name: string;
  image: string;
  /** "V98" for the release's featured pathway, which the caption says is new. */
  release?: string;
}

/** The content service's picture of a pathway: for a top-level pathway, its illustration. */
export const pictureOf = (stId: string) =>
  `${CONTENT_SERVICE}/exporter/diagram/${stId}.png?quality=3`;

/** The featured pathway first, then the illustrated ones, without it twice. */
export function slidesWith(featured: Slide | null): Slide[] {
  const rest = ILLUSTRATED.filter((p) => p.stId !== featured?.stId).map((p) => ({
    ...p,
    image: pictureOf(p.stId),
  }));
  return featured ? [featured, ...rest] : rest;
}
