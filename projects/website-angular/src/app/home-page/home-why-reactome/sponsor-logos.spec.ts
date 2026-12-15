import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import imageSize from '../../../utils/imageSize';

// The sponsor logos on the home page are drawn inside a small box (the
// stylesheet's max-width and max-height), whatever the width of the screen.
// A file far bigger than that box is downloaded by every reader and never
// shown: the OHSU logo was 1926 × 3300, 234 KB, for a 29 × 50 box (spec 034,
// T011). Three times the box covers the densest phone screens; anything more
// is weight no one sees.
const MOST_PIXELS_PER_BOX_PIXEL = 3;

// Logos over that limit today, each held at what it is: the number may fall
// (resize the file and delete its line), never rise.
const OVER_THE_LIMIT_TODAY: Readonly<Record<string, number>> = {
  'assets/logo/sponsor/sju_logo.png': 258 / 60,
};

const here = __dirname;
const template = readFileSync(join(here, 'home-why-reactome.component.html'), 'utf8');
const stylesheet = readFileSync(join(here, 'home-why-reactome.component.scss'), 'utf8');

/**
 * The smallest box any .sponsor-logo rule gives (a phone's, in a media query,
 * is smaller than the desktop's): the densest the file is drawn.
 */
function boxLimit(property: 'max-width' | 'max-height'): number {
  const sizes = [...stylesheet.matchAll(/\.sponsor-logo\s*\{([^}]*)\}/g)].flatMap((rule) => {
    const px = new RegExp(`(?:^|[\\s;])${property}:\\s*(\\d+)px`).exec(rule[1] ?? '')?.[1];
    return px === undefined ? [] : [Number(px)];
  });
  if (!sizes.length) throw new Error(`.sponsor-logo has no ${property} in px`);
  return Math.min(...sizes);
}

interface Logo {
  src: string;
  width: number;
  height: number;
}

function logos(): Logo[] {
  // Every image in the logos' row, whatever classes it carries.
  const row = /<div class="sponsor-logos">([\s\S]*?)<\/div>/.exec(template)?.[1];
  if (row === undefined) throw new Error('the template has no sponsor-logos row');
  return [...row.matchAll(/<img\b[^>]*>/g)]
    .map((match) => match[0])
    .map((tag) => {
      const attribute = (name: string): string => {
        const value = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
        if (value === undefined) throw new Error(`a sponsor logo has no ${name}: ${tag}`);
        return value;
      };
      return {
        src: attribute('ngSrc'),
        width: Number(attribute('width')),
        height: Number(attribute('height')),
      };
    });
}

describe('home page sponsor logos', () => {
  const maxWidth = boxLimit('max-width');
  const maxHeight = boxLimit('max-height');

  it('are found in the template', () => {
    expect(logos().map((logo) => logo.src)).toEqual([
      'assets/logo/sponsor/ohsu_logo.png',
      'assets/logo/sponsor/oicr_logo.png',
      'assets/logo/sponsor/sju_logo.png',
    ]);
  });

  it.each(Object.keys(OVER_THE_LIMIT_TODAY))(
    'lists %s as over the limit only while it is',
    (src) => {
      const size = imageSize(readFileSync(join(here, '../../..', src)));
      expect(size).not.toBeNull();
      const { width, height } = size ?? { width: 0, height: 0 };
      expect(Math.max(width / maxWidth, height / maxHeight)).toBeGreaterThan(
        MOST_PIXELS_PER_BOX_PIXEL
      );
    }
  );

  describe.each(logos().map((logo) => [logo.src, logo] as const))('%s', (_src, logo) => {
    const size = imageSize(readFileSync(join(here, '../../..', logo.src)));

    it('has its width and height recorded as its file has them', () => {
      expect(size && [size.width, size.height]).toEqual([logo.width, logo.height]);
    });

    const limit = OVER_THE_LIMIT_TODAY[logo.src] ?? MOST_PIXELS_PER_BOX_PIXEL;

    it(`is at most ${limit.toFixed(2)} times the box it is drawn in`, () => {
      expect(size).not.toBeNull();
      const { width, height } = size ?? { width: 0, height: 0 };
      // Drawn at its own size, or shrunk to fit the box keeping its shape.
      const pixelsPerBoxPixel = Math.max(width / maxWidth, height / maxHeight);
      expect(pixelsPerBoxPixel).toBeLessThanOrEqual(limit);
    });
  });
});
