// @vitest-environment node
//
// What the render endpoint accepts, and what it refuses.
//
// Refusing an unrecognised parameter is a deliberate reversal of the usual web
// convention, so it is worth asserting rather than leaving to a comment. The
// reason it matters twice over: an ignored parameter is a silent wrong answer
// (`?quality=10` served at the default size, 200, undetectable), and an
// unbounded set of accepted URLs is an unbounded set of cache entries for one
// picture -- `.png` is cached by extension on our zone, so only the response
// header currently keeps junk out of Cloudflare.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  ACCEPTED,
  BOUNDS,
  ENUMS,
  REACTION_CLASSES,
  badEnums,
  bracketed,
  figureCacheControl,
  canonicalUrl,
  inBounds,
  repeated,
} from './params.ts';

describe('what the render endpoint accepts', () => {
  it('names every parameter the handler reads, checked against the handler', () => {
    // Asserting a literal list only catches someone editing the list. This
    // reads what `service.ts` actually pulls out of the query string, so a
    // parameter added to the handler and not to ACCEPTED fails here -- which is
    // the real failure: it would work in development and be refused in
    // production, since nothing in the handler rejects on its own.
    const handler = readFileSync(new URL('./service.ts', import.meta.url), 'utf8');
    // `req.query.x` or, typed, `req.query['x']`.
    const read = [
      ...handler.matchAll(/req\.query(?:\.([A-Za-z_$][\w$]*)|\['([A-Za-z_$][\w$]*)'\])/g),
    ].map((m) => m[1] ?? m[2]);
    expect(read.length, 'the handler reads the query string at all').toBeGreaterThan(0);
    for (const name of new Set(read)) expect(ACCEPTED).toContain(name);
  });

  it('bounds every numeric parameter it accepts', () => {
    for (const key of Object.keys(BOUNDS)) expect(ACCEPTED).toContain(key);
  });

  it('constrains every closed-set parameter it accepts', () => {
    // An enum for a parameter that is not accepted is dead configuration: the
    // parameter is refused by name before its value is ever looked at, so the
    // rule would never run and nobody would know.
    for (const key of Object.keys(ENUMS)) expect(ACCEPTED).toContain(key);
  });
});

describe('bounds', () => {
  it('accepts values inside the range, including the ends', () => {
    expect(inBounds('scale', 0.25)).toBe(true);
    expect(inBounds('scale', 2)).toBe(true);
    expect(inBounds('scale', 1)).toBe(true);
  });

  it('refuses values outside it rather than clamping them', () => {
    // Clamping is what this replaced: `scale=4` used to return a smaller image
    // than asked for, with a 200 the caller could not distinguish from success.
    expect(inBounds('scale', 4)).toBe(false);
    expect(inBounds('scale', 0)).toBe(false);
  });

  it('takes maxSize as 0, none, or at least 200 pixels, never a few', () => {
    expect([0, '0', 200, 1200, 8000].map((value) => inBounds('maxSize', value))).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect([1, 0.001, 199, 8001, -1].map((value) => inBounds('maxSize', value))).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it('refuses anything that is not a number', () => {
    expect(inBounds('scale', 'abc')).toBe(false);
    expect(inBounds('scale', '')).toBe(false);
    expect(inBounds('scale', NaN)).toBe(false);
    expect(inBounds('scale', Infinity)).toBe(false);
  });
});

describe('the canonical url offered back to a refused caller', () => {
  it('is the bare path when nothing usable was sent', () => {
    expect(canonicalUrl('R-HSA-109606', 'png', { bogus: '1' })).toBe('/render/R-HSA-109606.png');
  });

  it('keeps the parameters that were understood', () => {
    expect(canonicalUrl('R-HSA-109606', 'png', { scale: '1', bogus: '1' })).toBe(
      '/render/R-HSA-109606.png?scale=1'
    );
  });

  it('states them in one fixed order however they arrived', () => {
    // The point of offering it: two callers asking the same question land on
    // one cache entry rather than on a permutation of one.
    const a = canonicalUrl('R-HSA-1', 'png', { scale: '1', layout: 'reaction' });
    const b = canonicalUrl('R-HSA-1', 'png', { layout: 'reaction', scale: '1' });
    expect(a).toBe(b);
    expect(a).toBe('/render/R-HSA-1.png?layout=reaction&scale=1');
  });

  it('drops a parameter whose value was out of range', () => {
    // Quoting it back would recommend the very URL just refused.
    expect(canonicalUrl('R-HSA-1', 'png', { scale: '9' })).toBe('/render/R-HSA-1.png');
  });

  it('encodes values rather than pasting them in', () => {
    expect(canonicalUrl('R-HSA-1', 'png', { token: 'a b&c=d' })).toBe(
      '/render/R-HSA-1.png?token=a%20b%26c%3Dd'
    );
  });
});

describe('values from a closed set', () => {
  it('accepts the values it names', () => {
    expect(badEnums({ layout: 'reaction', subpathways: 'false', dark: 'true' })).toEqual([]);
  });

  it('refuses a boolean that is not true or false, rather than guessing', () => {
    // `subpathways` was `!== 'false'`, so this meant *true* -- the opposite of
    // what was asked, with a 200.
    expect(badEnums({ subpathways: 'no' })).toEqual(['"subpathways" must be "true" or "false"']);
    // `dark` was `=== 'true'`, so this meant *false*.
    expect(badEnums({ dark: 'yes' })).toEqual(['"dark" must be "true" or "false"']);
  });

  it('refuses a layout it does not draw', () => {
    expect(badEnums({ layout: 'banana' })).toEqual(['"layout" must be "reaction"']);
  });

  it('says every problem at once, not the first', () => {
    expect(badEnums({ dark: 'yes', layout: 'banana' })).toHaveLength(2);
  });

  it('ignores parameters it has no closed set for', () => {
    // `select` and `token` are deliberately unchecked: one is handed to the
    // diagram's own lookup, the other is opaque.
    expect(badEnums({ select: 'anything at all', token: 'x' })).toEqual([]);
  });
});

describe('the classes layout=reaction can mean something for', () => {
  it('holds the six the graph reports, including the two easily forgotten', () => {
    expect([...REACTION_CLASSES].sort()).toEqual([
      'BlackBoxEvent',
      'CellDevelopmentStep',
      'Depolymerisation',
      'FailedReaction',
      'Polymerisation',
      'Reaction',
    ]);
  });

  it('excludes the pathway classes, which is the case that used to hang', () => {
    for (const c of ['Pathway', 'TopLevelPathway', 'CellLineagePath']) {
      expect(REACTION_CLASSES.has(c)).toBe(false);
    }
  });
});

describe('a parameter given more than once', () => {
  it('is named, so the caller is not left guessing which one was taken', () => {
    expect(repeated({ dark: ['true', 'false'] })).toEqual(['dark']);
  });

  it('catches token, which used to be dropped silently', () => {
    // `typeof req.query.token === 'string' ? … : ''` -- an array failed the
    // check and became the empty string, so the figure rendered with no
    // analysis overlay and a 200.
    expect(repeated({ token: ['a', 'b'] })).toEqual(['token']);
  });

  it('passes a single value of each', () => {
    expect(repeated({ dark: 'true', token: 'a', scale: '2' })).toEqual([]);
  });

  it('is left out of the canonical url, which has no single value to offer', () => {
    expect(canonicalUrl('R-HSA-1', 'png', { token: ['a', 'b'], scale: '1' })).toBe(
      '/render/R-HSA-1.png?scale=1'
    );
  });
});

describe('a parameter given with brackets', () => {
  it('catches token, select and highlight, which were dropped silently', () => {
    // Read only when they are text, so `token[a]=x` drew the figure with no
    // analysis overlay, and a 200.
    expect(
      bracketed({ token: { a: 'x' }, select: { 0: 'R-HSA-1' }, highlight: 'R-HSA-2' })
    ).toEqual(['token', 'select']);
  });

  it('is not a repeated one, nor a value', () => {
    expect(bracketed({ token: ['a', 'b'], dark: 'true', scale: '2' })).toEqual([]);
  });

  it('is left out of the canonical url, which would offer [object Object]', () => {
    expect(canonicalUrl('R-HSA-1', 'png', { token: { a: 'x' }, scale: '1' })).toBe(
      '/render/R-HSA-1.png?scale=1'
    );
  });
});

describe("a figure's caching label (spec 038 T020)", () => {
  const card = 'public, max-age=3600, s-maxage=31536000';
  it("keeps a pathway's card, a PNG or JPEG with maxSize alone, at the edge", () => {
    expect(figureCacheControl('png', '/render/R-HSA-1.png?maxSize=1200')).toBe(card);
    expect(figureCacheControl('jpeg', '/render/R-HSA-1.jpeg?maxSize=1200')).toBe(card);
  });

  it('keeps every other figure private: another format, size, parameter or spelling', () => {
    for (const [format, url] of [
      ['png', '/render/R-HSA-1.png'],
      ['gif', '/render/R-HSA-1.gif?maxSize=1200'],
      ['svg', '/render/R-HSA-1.svg?maxSize=1200'],
      ['png', '/render/R-HSA-1.png?maxSize=1200&scale=1'],
      ['png', '/render/R-HSA-1.png?scale=1&maxSize=1200'],
      ['png', '/render/R-HSA-1.png?maxSize=01200'],
      ['png', '/render/R-HSA-1.png?maxSize=0'],
      ['png', '/render/R-HSA-1.png?maxSize=9000'],
      ['png', '/render/R-HSA-1.png?maxSize=1199'],
      ['jpeg', '/render/R-HSA-1.jpeg?maxSize=800'],
      ['png', '/render/R-HSA-1.png?maxSize=1200&token=T'],
    ] as const) {
      expect(figureCacheControl(format, url), url).toBe('private, no-cache');
    }
  });
});
