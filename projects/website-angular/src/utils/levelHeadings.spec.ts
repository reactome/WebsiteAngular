import { describe, expect, it } from 'vitest';
import levelHeadings from './levelHeadings';

describe('levelHeadings', () => {
  it('moves sections written as h3 under the page h1 up to h2, keeping their look', () => {
    expect(levelHeadings('<h3 id="a">A</h3><p>x</p><h3>B</h3>')).toBe(
      '<h2 id="a" class="look-h3">A</h2><p>x</p><h2 class="look-h3">B</h2>'
    );
  });

  it('keeps the shape beneath a moved heading', () => {
    expect(levelHeadings('<h4>A</h4><h5>A1</h5><h4>B</h4>')).toBe(
      '<h2 class="look-h4">A</h2><h3 class="look-h5">A1</h3><h2 class="look-h4">B</h2>'
    );
  });

  it('closes a gap inside a body that starts right', () => {
    expect(levelHeadings('<h2>A</h2><h4>A1</h4><h2>B</h2><h3>B1</h3>')).toBe(
      '<h2>A</h2><h3 class="look-h4">A1</h3><h2>B</h2><h3>B1</h3>'
    );
  });

  it('never moves a heading down', () => {
    expect(levelHeadings('<h1>A</h1><h2>B</h2>')).toBe('<h1>A</h1><h2>B</h2>');
    expect(levelHeadings('<h2>A</h2>', 3)).toBe('<h2>A</h2>');
  });

  it('starts at the level it is given', () => {
    expect(levelHeadings('<p>x</p><h4>Key</h4>', 3)).toBe('<p>x</p><h3 class="look-h4">Key</h3>');
  });

  it('adds the look to a class the heading has', () => {
    expect(levelHeadings('<h3 class="note">A</h3>')).toBe('<h2 class="note look-h3">A</h2>');
  });

  it('leaves a body without headings as it is', () => {
    expect(levelHeadings('<p>No <b>headings</b></p>')).toBe('<p>No <b>headings</b></p>');
  });
});
