/**
 * The accessibility check's page list covers every route (spec 038, T004).
 *
 * A route added without a page in PAGES would be a page the check never sees,
 * and nothing would say so. This reads the two route tables, the site's and the
 * Pathway Browser's, and fails on a route that no listed address reaches first
 * (as Angular matches, in order) and that is neither a redirect nor named in
 * NOT_CHECKED with its reason. It opens no page.
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { NOT_CHECKED, PAGES } from './pages';

const root = path.resolve(__dirname, '..', '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

interface Route {
  readonly path: string;
  /** A page of its own: it loads a component rather than redirecting. */
  readonly page: boolean;
  readonly redirect: boolean;
}

/** Each `path: '…'` in a route table, and what follows it up to the next. */
function routes(source: string): Route[] {
  const found = [...source.matchAll(/\bpath: '([^']*)'/g)];
  return found.map((match, i) => {
    const block = source.slice(match.index, found[i + 1]?.index ?? source.length);
    return {
      path: match[1] ?? '',
      page: /\b(loadComponent|component):/.test(block),
      redirect: /\bredirectTo:/.test(block),
    };
  });
}

/** Whether an address's path matches a route's path, as Angular's default matcher does. */
function matches(route: string, address: string): boolean {
  if (route === '**') return true;
  const want = route.split('/').filter(Boolean);
  const have = address.split('/').filter(Boolean);
  return (
    want.length === have.length && want.every((part, i) => part.startsWith(':') || part === have[i])
  );
}

test("every one of the site's routes is checked, or named as not a page", () => {
  const table = routes(read('projects/website-angular/src/app/app.routes.ts'));
  expect(table.length, 'the route table was read').toBeGreaterThan(40);
  const site = table.filter((r) => r.page);
  const reached = new Set<string>();
  for (const entry of PAGES) {
    const address = new URL(entry.url, 'http://site').pathname;
    if (address.startsWith('/PathwayBrowser')) continue;
    const first = site.find((r) => matches(r.path, address));
    if (first) reached.add(first.path);
  }
  const missing = table
    .filter((r) => !r.redirect && !reached.has(r.path) && !(r.path in NOT_CHECKED))
    .map((r) => r.path || '(the home page)');
  expect(missing, 'routes with no page in e2e/accessibility/pages.ts, nor in NOT_CHECKED').toEqual(
    []
  );
});

test("every one of the Pathway Browser's routes is checked, or named as not a page", () => {
  const source = read('projects/pathway-browser/src/app/app-routing.module.ts');
  // The routes it declares by path, and the one matcher, the viewport, that
  // takes every other address under /PathwayBrowser.
  const named = routes(source).filter((r) => r.path !== '' && !r.path.startsWith(':'));
  const missing = named.map((r) => r.path).filter((p) => !(p in NOT_CHECKED));
  expect(missing, 'Pathway Browser routes with no page, nor in NOT_CHECKED').toEqual([]);
  expect(source.match(/\bmatcher:/g)?.length, 'one matcher, the viewport').toBe(1);
  expect(PAGES.some((p) => p.url.startsWith('/PathwayBrowser'))).toBe(true);
});

test('NOT_CHECKED names only routes that exist', () => {
  const all = new Set([
    ...routes(read('projects/website-angular/src/app/app.routes.ts')).map((r) => r.path),
    ...routes(read('projects/pathway-browser/src/app/app-routing.module.ts')).map((r) => r.path),
  ]);
  expect(Object.keys(NOT_CHECKED).filter((p) => !all.has(p))).toEqual([]);
});

test('every page key is unique', () => {
  const keys = PAGES.map((p) => p.key);
  expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
});
