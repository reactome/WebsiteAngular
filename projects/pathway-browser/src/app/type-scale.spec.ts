import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The Pathway Browser's type scale: three sizes (a title, the body, small text),
 * defined once in src/styles.scss, in rem. The details panel had seven sizes
 * from 10px to 22px, and its side links were the loudest text on the panel
 * (raised at the release review, 8 Dec 2026).
 *
 * Every font size in the Pathway Browser is one of the three, except an icon's
 * (sized as an icon), `inherit`, and the phone layout's own (spec 034, designed
 * apart). A `font` shorthand counts too: a Material type token sets a size, and
 * only those already one of the three (14px and 12px, in rem) pass.
 *
 * Labels drawn in the diagram's canvas are not text styles: they are set in
 * code, not here.
 */

const ROOT = join(__dirname, '..', '..', '..', '..');
const APP = join(ROOT, 'projects/pathway-browser/src/app');
const SCALE = /^var\(--pb-text-(title|body|small), [0-9.]+rem\)$/;

/** Where the scale applies: the whole app. */
const COVERED = [APP];

/**
 * Left out: the DeltaSignal panel is another feature, built and styled in its
 * own work and switched on per deployment; its sizes are its owners' to bring
 * onto the scale, not this test's to change under them.
 */
const LEFT_OUT = [join(APP, 'deltasignal')];

/** Material type tokens whose size is already a step: 14px and 12px, in rem. */
const ON_SCALE_TOKEN =
  /^var\(--mat-sys-(body-medium|label-large|title-small|body-small|label-medium)\)( !important)?$/;

function scssFiles(path: string): string[] {
  if (LEFT_OUT.includes(path)) return [];
  if (statSync(path).isFile()) return path.endsWith('.scss') ? [path] : [];
  return readdirSync(path).flatMap((name) => scssFiles(join(path, name)));
}

interface Size {
  file: string;
  line: number;
  selector: string;
  /** The selectors and at-rules it sits in, outermost first. */
  context: string;
  /** `font-size`, or the `font` shorthand. */
  property: string;
  value: string;
}

/** Each `font-size` and `font` with the innermost selector (or list) it is set in. */
function sizes(file: string): Size[] {
  const found: Size[] = [];
  const selectors: string[] = [];
  // A selector list's earlier lines, each ending in a comma.
  let list = '';
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((text, index) => {
      const code = text.replace(/\/\/.*$/, '');
      const open = /^\s*([^{}]*?)\s*\{/.exec(code);
      if (open) selectors.push(list + (open[1] ?? ''));
      list = /^[^{};]*,\s*$/.test(code) ? `${list}${code.trim()} ` : '';
      for (const size of code.matchAll(/(?<![\w-])(font-size|font):\s*([^;]+);/g))
        found.push({
          file: relative(ROOT, file),
          line: index + 1,
          selector: selectors.at(-1) ?? '',
          context: selectors.join(' '),
          property: size[1] ?? '',
          value: (size[2] ?? '').trim(),
        });
      for (const _ of code.matchAll(/\}/g)) selectors.pop();
    });
  return found;
}

/**
 * The phone layout's own (spec 034): under its media query or a phone-named
 * selector, and the parts drawn only on a phone, whose names do not say so:
 * the bottom sheet's handle and summary, the drawer's head, the share sheet,
 * the Fit button and the touch hint.
 */
const PHONE_FILES = [
  '/phone-list/',
  '/sheet-summary/',
  '/share-sheet/',
  '/fit-button/',
  '/touch-hint/',
];
const PHONE = /phone|\.sheet-title|\.drawer-head/i;

/** Glyphs drawn as icons whose selectors do not say so: the summary's "i" and sparkle. */
const ICONS = new Set(
  ['.info', '.sparkle'].map(
    (selector) =>
      `projects/pathway-browser/src/app/analysis-summary/analysis-summary.component.scss ${selector}`
  )
);

/** An icon's size, one inherited, text hidden (0), or the phone layout's. */
function exempt(size: Size): boolean {
  return (
    /icon/i.test(size.selector) ||
    ICONS.has(`${size.file} ${size.selector}`) ||
    /^calc\(var\(--size/.test(size.value) ||
    size.value === 'inherit' ||
    size.value === '0' ||
    PHONE.test(size.context) ||
    PHONE_FILES.some((part) => size.file.includes(part))
  );
}

describe('the Pathway Browser type scale', () => {
  const all = COVERED.flatMap(scssFiles).flatMap(sizes);

  it('reads the files it covers', () => {
    expect(all.length).toBeGreaterThan(200);
  });

  it('sizes all text in the Pathway Browser from the scale', () => {
    const outside = all
      .filter(
        (size) =>
          !exempt(size) &&
          !(size.property === 'font-size' ? SCALE : ON_SCALE_TOKEN).test(size.value)
      )
      .map((size) => `${size.file}:${size.line} ${size.selector} ${size.property}: ${size.value}`);
    expect(outside).toEqual([]);
  });

  it("sets the panels' headings in the title step, sections' in the body", () => {
    const at = (file: string, context: string) =>
      all
        .filter(
          (size) =>
            size.property === 'font-size' && size.file.endsWith(file) && size.context === context
        )
        .map((size) => size.value);
    const form = (type: string) => `analysis-form/${type}-analysis/${type}-analysis.component.scss`;
    // Each analysis form's heading heads the whole panel, as the entity popup's does.
    for (const type of ['qualitative', 'quantitative', 'species', 'tissue'])
      expect(at(form(type), '.header .title')).toEqual(['var(--pb-text-title, 1.125rem)']);
    expect(at('entity-popup.component.scss', '.entity-popup__title')).toEqual([
      'var(--pb-text-title, 1.125rem)',
    ]);
    // The analysis summary heads a section of the Results tab.
    expect(at('analysis-summary.component.scss', 'h3')).toEqual(['var(--pb-text-body, 0.875rem)']);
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

  it('leaves out the DeltaSignal panel alone, a folder that is there', () => {
    expect(LEFT_OUT.map((path) => statSync(path).isDirectory())).toEqual([true]);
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
