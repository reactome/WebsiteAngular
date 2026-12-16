import type { Page } from '@playwright/test';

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

// 400 characters is well under the smallest real page (1,299 at the time of
// writing) and well over an empty shell, which is the "blank panel" the
// curators reported.
const ENOUGH = 400;

/** Each link that does not render a page, with why: the not-found page, or too little text. */
export async function brokenLinks(page: Page, hrefs: readonly string[]): Promise<string[]> {
  const broken: string[] = [];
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

    if (notFound) broken.push(`${href} — not-found page`);
    else if (text.length < ENOUGH) broken.push(`${href} — only ${text.length} characters rendered`);
  }
  return broken;
}

/**
 * The links to other sites each page renders, with the page they are on.
 *
 * The external-link report read links from the content files, the templates
 * and the menu file, so a link a page builds from its own data -- the Partners
 * page's cards, the download page's tools -- was never asked (#1412: three
 * dead partner links reached the release unreported). Reading the rendered
 * page covers whatever a page draws, however it is written.
 */
export async function renderedOutsideLinks(
  page: Page,
  hrefs: readonly string[]
): Promise<{ url: string; where: string }[]> {
  const found: { url: string; where: string }[] = [];
  // The menu and the footer are on every page: their links are read from the
  // first page only, or each would be reported as found on every page.
  let chrome = true;
  for (const href of hrefs) {
    await page.goto(href, { waitUntil: 'domcontentloaded' });
    await page
      .waitForFunction(
        (enough) =>
          !!document.querySelector('.not-found') ||
          document.body.innerText.replace(/\s+/g, ' ').trim().length >= enough,
        ENOUGH,
        { timeout: 15_000 }
      )
      .catch(() => undefined);
    // Cards and lists can fill in after the first text, from a request.
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
    const urls = await page.evaluate(
      (withChrome) => [
        ...new Set(
          [...document.querySelectorAll('a[href]')]
            .filter(
              (anchor) => withChrome || !anchor.closest('app-navigation-bar, app-copyright-footer')
            )
            .map((anchor) => (anchor as HTMLAnchorElement).href)
            .filter((url) => /^https?:\/\//i.test(url) && new URL(url).origin !== location.origin)
        ),
      ],
      chrome
    );
    chrome = false;
    for (const url of urls) found.push({ url, where: `rendered on ${href}` });
  }
  return found;
}
