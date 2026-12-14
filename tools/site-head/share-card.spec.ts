/**
 * The committed default link card (spec 038 T015) against what Open Graph
 * readers take: a PNG at 1200 × 630, well under the megabyte some refuse past.
 * A card re-rendered at another size, or left out of the build's assets, fails
 * here rather than as a blank preview where a page is shared.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const CARD = path.join(
  import.meta.dirname,
  '../../projects/website-angular/src/assets/share/reactome-card.png'
);

describe('the default link card', () => {
  const bytes = readFileSync(CARD);

  it('is a PNG of 1200 × 630', () => {
    expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
    expect(bytes.subarray(12, 16).toString('latin1')).toBe('IHDR');
    expect({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }).toEqual({
      width: 1200,
      height: 630,
    });
  });

  it('is small enough for every link reader', () => {
    expect(bytes.length).toBeLessThan(300_000);
  });
});
