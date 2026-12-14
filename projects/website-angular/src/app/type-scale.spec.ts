import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The site's type scale: seven sizes (display, title, heading, subheading,
 * body, small, caption), defined once in src/styles.scss, in rem so a reader's
 * larger browser font enlarges them (WCAG 1.4.4). The site had about 45 sizes,
 * px and rem mixed.
 *
 * Every font size in the site's pages and the global stylesheet is one of the
 * seven, except an icon's (sized as an icon), one relative to its parent (em,
 * %, inherit) and the phone layout's own (spec 034, designed apart). The
 * Pathway Browser has its own three sizes (projects/pathway-browser/src/app/
 * type-scale.spec.ts).
 */

const ROOT = join(__dirname, '..', '..', '..', '..');
const STYLES = join(ROOT, 'src/styles.scss');
const SCALE = /^var\(--text-(display|title|heading|subheading|body|small|caption), [0-9.]+rem\)$/;
const STEPS = {
  display: '2.5rem',
  title: '1.75rem',
  heading: '1.5rem',
  subheading: '1.125rem',
  body: '1rem',
  small: '0.875rem',
  caption: '0.75rem',
} as const;

/** Where the scale applies: the site's pages, and the global stylesheet. */
const COVERED = [join(ROOT, 'projects/website-angular/src/app'), STYLES];

function scssFiles(path: string): string[] {
  if (statSync(path).isFile()) return path.endsWith('.scss') ? [path] : [];
  return readdirSync(path).flatMap((name) => scssFiles(join(path, name)));
}

interface Size {
  file: string;
  line: number;
  selector: string;
  value: string;
}

/** Each `font-size` with the innermost selector it is set in. */
function sizes(file: string): Size[] {
  const found: Size[] = [];
  const selectors: string[] = [];
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((text, index) => {
      const code = text.replace(/\/\/.*$/, '');
      const open = /^\s*([^{}]*?)\s*\{/.exec(code);
      if (open) selectors.push(open[1] ?? '');
      const size = /font-size:\s*([^;]+);/.exec(code);
      if (size)
        found.push({
          file: relative(ROOT, file),
          line: index + 1,
          selector: selectors.at(-1) ?? '',
          value: (size[1] ?? '').trim(),
        });
      for (const _ of code.matchAll(/\}/g)) selectors.pop();
    });
  return found;
}

const ICON = /icon|material-symbols|mat-icon|img-fallback|right-button|left-button|arrow|chevron/i;

/** An icon's size, one relative to its parent, or the phone layout's. */
function exempt(size: Size): boolean {
  return (
    ICON.test(size.selector) ||
    /^[0-9.]+(em|%)$/.test(size.value) ||
    size.value === 'inherit' ||
    /^var\(--pb-text-/.test(size.value) ||
    /phone/i.test(size.selector)
  );
}

describe('the site type scale', () => {
  const all = COVERED.flatMap(scssFiles).flatMap(sizes);

  it('reads the files it covers', () => {
    expect(all.length).toBeGreaterThan(300);
  });

  it('sizes all text in the site from the scale', () => {
    const outside = all
      .filter((size) => !exempt(size) && !SCALE.test(size.value))
      .map((size) => `${size.file}:${size.line} ${size.selector} ${size.value}`);
    expect(outside).toEqual([]);
  });

  it('defines the seven sizes once, in rem', () => {
    const styles = readFileSync(STYLES, 'utf8');
    for (const [step, rem] of Object.entries(STEPS)) {
      expect(styles).toContain(`--text-${step}: ${rem};`);
      expect(styles.split(`--text-${step}:`).length).toBe(2);
    }
  });

  it('falls back to the same sizes wherever it is used', () => {
    const wrong = all.flatMap((size) => {
      const step = /^var\(--text-([a-z]+), ([0-9.]+rem)\)$/.exec(size.value);
      if (!step) return [];
      const [, name = '', rem] = step;
      return new Map(Object.entries(STEPS)).get(name) === rem
        ? []
        : [`${size.file}:${size.line} ${size.value}`];
    });
    expect(wrong).toEqual([]);
  });
});
