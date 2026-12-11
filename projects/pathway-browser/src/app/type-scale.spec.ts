import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The Pathway Browser's type scale: three sizes (a title, the body, small text),
 * defined once in src/styles.scss, in rem. The details panel had seven sizes
 * from 10px to 22px, and its side links were the loudest text on the panel
 * (raised at the release review, 8 Dec 2026).
 *
 * Every font size in the details panel, the event tree and the tabs is one of
 * the three, except an icon's (sized as an icon) and the phone layout's own
 * (spec 034, designed apart).
 */

const ROOT = join(__dirname, '..', '..', '..', '..');
const APP = join(ROOT, 'projects/pathway-browser/src/app');
const SCALE = /^var\(--pb-text-(title|body|small), [0-9.]+rem\)$/;

/** Where the scale applies: folders read whole, and single files. */
const COVERED = [
  join(APP, 'details/tabs'),
  join(APP, 'details/common'),
  join(APP, 'details/details.component.scss'),
  join(APP, 'event-hierarchy'),
];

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

/** An icon's size, or the phone layout's: not text the scale governs. */
function exempt(size: Size): boolean {
  return (
    /icon/i.test(size.selector) ||
    /^calc\(var\(--size/.test(size.value) ||
    size.value === 'inherit' ||
    /phone/i.test(size.selector) ||
    size.file.includes('/phone-list/')
  );
}

describe('the Pathway Browser type scale', () => {
  const all = COVERED.flatMap(scssFiles).flatMap(sizes);

  it('reads the files it covers', () => {
    expect(all.length).toBeGreaterThan(40);
  });

  it('sizes all text in the details panel, the tree and the tabs from the scale', () => {
    const outside = all
      .filter((size) => !exempt(size) && !SCALE.test(size.value))
      .map((size) => `${size.file}:${size.line} ${size.selector} ${size.value}`);
    expect(outside).toEqual([]);
  });

  it('defines the three sizes once, in rem', () => {
    const styles = readFileSync(join(ROOT, 'src/styles.scss'), 'utf8');
    for (const [step, rem] of [
      ['title', '1.125rem'],
      ['body', '0.875rem'],
      ['small', '0.75rem'],
    ] as const)
      expect(styles).toContain(`--pb-text-${step}: ${rem};`);
  });

  it('falls back to the same sizes wherever it is used', () => {
    const fallbacks = new Set(all.flatMap((size) => (SCALE.test(size.value) ? [size.value] : [])));
    expect([...fallbacks].sort()).toEqual([
      'var(--pb-text-body, 0.875rem)',
      'var(--pb-text-small, 0.75rem)',
      'var(--pb-text-title, 1.125rem)',
    ]);
  });
});
