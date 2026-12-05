// @vitest-environment node
//
// The icon list against the icons the source names (spec 034 T004,
// contracts/icon-list.md). The font request is built from the list, so a name
// it lacks draws as its own text, and a name nothing uses is downloaded for
// nothing.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ROOT,
  type IconList,
  type Uses,
  axisProblems,
  collect,
  fontRequest,
  fontRequests,
  jsonIcons,
  markdownIcons,
  problems,
  readList,
  styleSources,
  templateIcons,
  typescriptIcons,
} from './icons.ts';

describe('the icon list', () => {
  const list = readList();
  const uses = collect();

  it('names every icon the site uses, and only those', () => {
    expect(problems(list, uses)).toEqual([]);
  });

  // The embed (projects/reactome-diagram-element) draws the Pathway Browser's
  // components and has no icons of its own; it is read all the same.
  it('reads the Pathway Browser and the libraries too', () => {
    const files = [...uses.values()].flatMap((f) => [...f]);
    for (const dir of [
      'projects/website-angular/',
      'projects/pathway-browser/',
      'projects/reactome-gsa-form/',
      'projects/reactome-table/',
    ])
      expect(files.some((f) => f.startsWith(dir))).toBe(true);
  });

  // Names drawn by code the check cannot read: Angular Material's stepper
  // (its header draws 'create', 'done' and 'warning' with the default font
  // set, in the analysis forms and the GSA form) and a DOM write.
  it('lists the names drawn where the check cannot read, each named where it is said to be', () => {
    for (const name of ['create', 'done', 'warning', 'image'])
      expect(list.dynamic.map((d) => d.name)).toContain(name);
    for (const { name, from } of list.dynamic)
      expect(readFileSync(path.join(ROOT, from), 'utf8')).toContain(`'${name}'`);
  });
});

// The site and the embed's loader ask for the font with the list's names, so
// an icon added to the list reaches the font (contracts/icon-list.md).
describe('the font request', () => {
  const list = readList();
  for (const file of [
    'src/index.html',
    'projects/reactome-diagram-element/src/loader/reactome-diagram.js',
  ])
    it(`${file} asks for Material Symbols Rounded with the list's names, and no other icon font`, () => {
      const icons = fontRequests(readFileSync(path.join(ROOT, file), 'utf8')).filter((url) =>
        /Material\+(?:Icons|Symbols)/.test(url)
      );
      expect(icons).toEqual([fontRequest(list.names)]);
    });

  // The axes are cut to what the stylesheets ask for: a variation outside them
  // would be clamped, and the icon drawn differently, without a word.
  it('cuts no variation a stylesheet asks for', () => {
    expect(axisProblems(styleSources())).toEqual([]);
  });

  it('refuses a variation outside the axes, but not opsz under the font’s floor', () => {
    const styles = new Map([
      ['a.scss', "font-variation-settings: 'wght' 600, 'opsz' 10;"],
      ['b.scss', "font-variation-settings: 'GRAD' -25, 'FILL' 1;"],
    ]);
    expect(axisProblems(styles)).toEqual([
      "axis: a.scss asks for 'wght' 600, outside the font's 300..500",
      "axis: b.scss asks for 'GRAD' -25, outside the font's 0..0",
    ]);
  });

  it('reads a request as the browser sends it', () => {
    const html = '<link href="https://fonts.googleapis.com/css2?family=A&amp;icon_names=b,c" />';
    expect(fontRequests(html)).toEqual([
      'https://fonts.googleapis.com/css2?family=A&icon_names=b,c',
    ]);
    expect(fontRequest(['b', 'c'])).toMatch(/&icon_names=b,c$/);
  });
});

describe('what the check refuses', () => {
  const uses: Uses = new Map([
    ['search', new Set(['a.html'])],
    ['menu', new Set(['b.ts'])],
  ]);
  const good: IconList = { names: ['menu', 'search'], dynamic: [] };

  it('passes a list that matches', () => {
    expect(problems(good, uses)).toEqual([]);
  });

  it('refuses a used name missing from the list, naming it and its file', () => {
    expect(problems({ ...good, names: ['menu'] }, uses)).toEqual([
      'missing: "search" used in a.html is not in the list',
    ]);
  });

  it('refuses a listed name nothing uses, unless it is built at run time', () => {
    const unused = { ...good, names: ['menu', 'search', 'zoom_in'] };
    expect(problems(unused, uses)).toEqual([
      'unused: "zoom_in" is in the list but nothing uses it',
    ]);
    const dynamic = { ...unused, dynamic: [{ name: 'zoom_in', from: 'tools/icons/icons.ts' }] };
    expect(problems(dynamic, uses)).toEqual([]);
  });

  it('refuses a name that is not a Material Symbols name, listed or used', () => {
    expect(problems({ ...good, names: ['Menu-Icon', 'menu', 'search'] }, uses)).toContain(
      'malformed: "Menu-Icon" is not a Material Symbols name'
    );
    const used: Uses = new Map([...uses, ['{{ x }}', new Set(['c.html'])]]);
    expect(problems(good, used)).toEqual(['malformed: "{{ x }}" used in c.html']);
  });

  it('refuses a dynamic name not in the names, or whose file is gone', () => {
    expect(
      problems({ ...good, dynamic: [{ name: 'zoom_in', from: 'gone/nowhere.ts' }] }, uses)
    ).toEqual([
      'missing: dynamic "zoom_in" is not in the names',
      'dynamic: "zoom_in" is built in gone/nowhere.ts, which does not exist',
    ]);
  });

  it('refuses names out of order or repeated', () => {
    expect(problems({ ...good, names: ['search', 'menu'] }, uses)).toEqual([
      'order: the names are not sorted and unique',
    ]);
    expect(problems({ ...good, names: ['menu', 'menu', 'search'] }, uses)).toEqual([
      'order: the names are not sorted and unique',
    ]);
  });
});

describe('what the check reads', () => {
  it('reads a template’s font icons, not its SVG ones', () => {
    const template = `
      <mat-icon>home</mat-icon>
      <mat-icon fontSet="symbols">{{ open ? 'expand_less' : 'expand_more' }}</mat-icon>
      <mat-icon>{{ label.icon }}</mat-icon>
      <mat-icon svgIcon="pathway">not_drawn</mat-icon>
      <mat-icon [svgIcon]="x ? 'a-b' : 'c-d'"></mat-icon>
      <mat-icon [fontIcon]="playing ? 'pause' : 'play_arrow'"></mat-icon>
      <mat-icon fontSet="gsa">resume</mat-icon>
      <span class="material-symbols-rounded big">{{ sortIcon('displayName') }}</span>
      <span class="material-symbols-rounded">database</span>
      <span class="title">not_an_icon</span>
      <app-sidebar sectionsIcon="list" />
      <app-download [icon]="{ id: 'image' }" />
      <app-download [icon]="{ id: 'newt', svg: true }" />
      <mat-icon data-icon="remove" />
      <mat-icon [attr.data-icon]="up ? 'north' : 'south'" />
      @if (on) { <mat-icon>check</mat-icon> }`;
    expect(templateIcons(template, 'fixture.html').sort()).toEqual(
      [
        'check',
        'database',
        'expand_less',
        'expand_more',
        'home',
        'image',
        'list',
        'north',
        'pause',
        'play_arrow',
        'remove',
        'resume',
        'south',
      ].sort()
    );
  });

  it('reads icon properties, icon signals, the functions that choose one, and inline templates', () => {
    const source = `
      const tabs = [{ id: 'molecules', label: 'Molecules', icon: 'hub' }];
      const download = { icon: { id: 'table' } };
      const diagram = { icon: { id: 'newt', svg: true } };
      const ICON_BY_ANCHOR: Record<string, string> = { API: 'code' };
      const ICON_HOST = 'https://example.org';
      const ICON_BY_KIND = { pdf: 'picture_as_pdf' } as const;
      class A {
        readonly copyIcon = signal('content_copy');
        // Not read: a computed icon may be an SVG one (the publication's toggleIcon).
        readonly toggleIcon = computed(() => (this.on ? 'collapse' : 'expand'));
        copied() { this.copyIcon.set('done'); }
        sortIcon(key: string): string {
          if (key === 'name') return 'unfold_more';
          return this.ascending ? 'arrow_upward' : 'arrow_downward';
        }
        getIcon(node: Node) { return { name: 'pathway-ehld', tooltip: 'x' }; }
        title = 'not_an_icon';
      }
      @Component({ template: '<mat-icon>close</mat-icon>' })
      class B {}`;
    expect(typescriptIcons(source, 'fixture.ts').sort()).toEqual(
      [
        'arrow_downward',
        'arrow_upward',
        'close',
        'code',
        'content_copy',
        'done',
        'hub',
        'picture_as_pdf',
        'table',
        'unfold_more',
      ].sort()
    );
  });

  it('reads icon properties in data files, and icon-font elements in content', () => {
    expect(
      jsonIcons('{"about": {"icon": "info", "label": "About", "links": [{"icon": "school"}]}}')
    ).toEqual(['info', 'school']);
    expect(
      markdownIcons(
        '<span class="material-symbols-rounded module-icon">groups</span><span class="label">About</span>'
      )
    ).toEqual(['groups']);
  });
});
