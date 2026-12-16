import type { Page } from '@playwright/test';
import {
  brokenLinks as unresolvedLinks,
  contentUrls,
  routePaths,
} from '../../projects/website-angular/src/scripts/check-links';

/**
 * Every link in the site navigation, visited (the code suite's
 * nav-links.spec.ts on a locally served site, the release suite's
 * release/navigation-links.spec.ts on the deployed one).
 *
 * This is the check the curators' release document spends its longest
 * paragraph on -- "mouse over each of these drop-down menus in turn, ensure
 * that each link leads to a valid web page" -- and the one that has actually
 * broken: their QA pass found Analyse Gene Expression 404ing and Species
 * Comparison landing on a blank panel. Both would have failed here.
 *
 * The dropdown contents come from CMS content at runtime, not from
 * nav-options.json, so the list is read from the rendered navigation rather
 * than from config. That way a link added by an editor is covered without
 * anyone remembering to add it to a test.
 */

/** The navigation's own links on the page now open: paths on this site, once each. */
export async function navigationLinks(page: Page): Promise<string[]> {
  // The menus render their links even while collapsed, so there is no need to
  // open each one -- which also keeps this independent of hover behaviour.
  await page.waitForTimeout(2500);
  return page.evaluate(() => {
    const nav = document.querySelector('app-navigation-bar') ?? document.body;
    return [
      ...new Set(
        [...nav.querySelectorAll('a[href]')]
          .map((anchor) => anchor.getAttribute('href') ?? '')
          .filter((href) => href.startsWith('/') && !href.startsWith('//'))
      ),
    ];
  });
}

/** Archives of articles: their links are their files' text, which check-links reads. */
const ARCHIVES = ['/about/news/', '/content/reactome-research-spotlight/'];

/**
 * The pages the release crawl opens: the navigation's, every page of the
 * router that takes no parameter, and every content page but the articles of
 * the archives. A page reached only from another page's text -- a User Guide
 * chapter, the Partners page before it was in a menu -- is opened as surely as
 * one in a menu.
 */
export async function releasePages(page: Page): Promise<string[]> {
  const pages = [
    ...(await navigationLinks(page)),
    ...routePaths(),
    ...[...contentUrls()].filter((url) => !ARCHIVES.some((archive) => url.startsWith(archive))),
  ];
  // The not-found page is a page, but not one to find.
  return [...new Set(pages)].filter((url) => url !== '/404');
}

// 400 characters is well under the smallest real page (1,299 at the time of
// writing) and well over an empty shell, which is the "blank panel" the
// curators reported.
const ENOUGH = 400;

/** What a crawl found. */
interface Crawl {
  /** Each page that did not render, with why: the not-found page, or too little text. */
  broken: string[];
  /** The links each page renders, as absolute addresses, with the page they are on. */
  links: { url: string; where: string }[];
  /** Links to a section of their own page (`#name`) that names nothing on it, with the page. */
  deadSections: string[];
}

/**
 * Opens each page and judges whether it rendered. With `links`, also reads
 * what each page draws, however it is written -- content, template, or data
 * in code (#1412: three dead partner links were built from data no check
 * read) -- once it has settled: its links, and its links to a section of
 * itself that names nothing there (#1422's page had seven).
 */
export async function crawl(
  page: Page,
  hrefs: readonly string[],
  { links = false } = {}
): Promise<Crawl> {
  const found: Crawl = { broken: [], links: [], deadSections: [] };
  // The menu and the footer are on every page: their links are read from the
  // first page only, or each would be reported as found on every page.
  let chrome = true;
  for (const href of hrefs) {
    await page.goto(href, { waitUntil: 'domcontentloaded' });
    // Until the page has rendered -- enough text, or the not-found page -- or
    // the ceiling. This slept a fixed 900ms, and the Pathway Browser, the
    // heaviest page here, was sometimes still blank then under load: the test
    // failed on a slow page, not a missing one. A page that never renders
    // reaches the ceiling and is judged below exactly as before.
    await page
      .waitForFunction(
        (enough) =>
          !!document.querySelector('.not-found') ||
          document.body.innerText.replace(/\s+/g, ' ').trim().length >= enough,
        ENOUGH,
        { timeout: 15_000 }
      )
      .catch(() => undefined);

    // The app answers 200 for everything -- it is a single page -- so the
    // status says nothing. What matters is whether a page rendered.
    const notFound = await page.locator('.not-found').count();
    const text = (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim();
    if (notFound) found.broken.push(`${href} — not-found page`);
    else if (text.length < ENOUGH) {
      found.broken.push(`${href} — only ${text.length} characters rendered`);
    }
    if (!links) continue;

    // Cards and lists can fill in after the first text, from a request.
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
    const drawn = await page.evaluate((withChrome) => {
      const anchors = [...document.querySelectorAll('a[href]')].filter(
        (anchor) => withChrome || !anchor.closest('app-navigation-bar, app-copyright-footer')
      );
      const written = (anchor: Element) => anchor.getAttribute('href') ?? '';
      const named = (fragment: string) => {
        let id = fragment;
        try {
          id = decodeURIComponent(fragment);
        } catch {
          // A malformed escape names nothing; look for it as written.
        }
        return !!document.getElementById(id) || document.getElementsByName(id).length > 0;
      };
      return {
        // A same-page link is judged on the page itself, below, not as a link
        // to the home page its address resolves to against the base.
        urls: [
          ...new Set(
            anchors
              .filter((anchor) => !written(anchor).startsWith('#'))
              .map((anchor) => (anchor as HTMLAnchorElement).href)
              .filter((url) => /^https?:\/\//i.test(url))
          ),
        ],
        // `#/…` is a route inside a page (the API pages' operations), not a section.
        dead: [
          ...new Set(
            anchors.map(written).filter((href) => /^#[^/]/.test(href) && !named(href.slice(1)))
          ),
        ],
      };
    }, chrome);
    chrome = false;
    for (const url of drawn.urls) found.links.push({ url, where: `rendered on ${href}` });
    for (const section of drawn.dead) found.deadSections.push(`${href}${section}`);
  }
  return found;
}

/**
 * The links among `links` to the site at `origin` that lead nowhere: to no
 * page, route or file the site has, or to a section a content page does not
 * render. Resolved as check-links resolves the links it reads from the files,
 * never by fetching (a missing page answers 200).
 */
export function deadInternalLinks(
  links: readonly { url: string; where: string }[],
  origin: string
): string[] {
  const internal = links.flatMap((link) => {
    const url = new URL(link.url);
    return url.origin === origin
      ? [{ file: link.where, line: 0, url: `${url.pathname}${url.search}${url.hash}` }]
      : [];
  });
  return [...new Set(unresolvedLinks(internal).map((link) => `${link.url} (${link.file})`))].sort();
}
