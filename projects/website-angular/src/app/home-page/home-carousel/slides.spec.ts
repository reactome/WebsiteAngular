import { describe, expect, it } from 'vitest';
import { ILLUSTRATED } from './illustrated';
import { PHONE, slidesWith, type Slide } from './slides';

const featured: Slide = {
  stId: 'R-HSA-9820460',
  name: 'Developmental Cell Lineages of the Endocrine Pancreas',
  image: 'x.png',
  phoneImage: 'x-small.png',
  release: 'V98',
};

describe("the homepage carousel's slides", () => {
  it("are the release's featured pathway first, then the illustrated pathways", () => {
    const slides = slidesWith(featured);
    expect(slides[0]).toBe(featured);
    expect(slides.slice(1).map((s) => s.stId)).toEqual(ILLUSTRATED.map((p) => p.stId));
    expect(slides[1]?.image).toMatch(/\/exporter\/diagram\/R-HSA-162582\.png\?quality=3$/);
  });

  it("are asked for at a phone's size on a phone, with the option the exporter takes", () => {
    const [slide] = slidesWith(null);
    expect(slide?.phoneImage).toMatch(/\/exporter\/diagram\/R-HSA-162582\.png\?quality=2$/);
    expect(PHONE).toBe('(max-width: 700px)');
  });

  it('never show the featured pathway twice', () => {
    const illustrated = ILLUSTRATED[2];
    if (!illustrated) throw new Error('too few');
    const slides = slidesWith({ ...featured, stId: illustrated.stId });
    expect(slides.filter((s) => s.stId === illustrated.stId)).toHaveLength(1);
    expect(slides).toHaveLength(ILLUSTRATED.length);
  });

  it('are the illustrated pathways alone without a featured one', () => {
    expect(slidesWith(null).map((s) => s.stId)).toEqual(ILLUSTRATED.map((p) => p.stId));
  });
});
