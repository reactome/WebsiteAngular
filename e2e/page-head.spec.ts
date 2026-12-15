import { test, expect } from './support/backend';
import type { Page } from '@playwright/test';
import {
  SITE_DESCRIPTION,
  pageTitle,
  titleWithoutSite,
} from '../projects/website-angular/src/utils/site-text';
import { dataCatalogLd } from '../projects/website-angular/src/utils/structured-data';

// Specs/038 T018: the head follows the reader. The server writes the first
// page's head (T017); moving on without a reload left it as it was, so the
// description, the card and the canonical address went on naming the first
// page whatever the reader moved to.
const LOAD = 90_000;

/** The head's tags the server writes for a page, as the browser now has them. */
async function head(page: Page) {
  return page.evaluate(() => {
    const all = (selector: string) =>
      [...document.head.querySelectorAll(selector)].map(
        (element) => element.getAttribute('content') ?? element.getAttribute('href') ?? ''
      );
    return {
      title: document.title,
      description: all('meta[name="description"]'),
      canonical: all('link[rel="canonical"]'),
      ogTitle: all('meta[property="og:title"]'),
      ogDescription: all('meta[property="og:description"]'),
      ogUrl: all('meta[property="og:url"]'),
      ogImage: all('meta[property="og:image"]'),
      twitterCard: all('meta[name="twitter:card"]'),
      // T019: the structured descriptions, each read.
      structured: [...document.head.querySelectorAll('script[type="application/ld+json"]')].map(
        (script) => ({ id: script.id, data: JSON.parse(script.textContent) as unknown })
      ),
    };
  });
}

/**
 * Moves to `path` inside the app, as its links and the back button do: the
 * router hears the history change, and the page is not loaded again.
 */
async function moveTo(page: Page, path: string) {
  await page.evaluate((to) => {
    history.pushState(null, '', to);
    dispatchEvent(new PopStateEvent('popstate', { state: null }));
  }, path);
}

test.describe("The page's head on navigation", () => {
  test('follows the reader from the home page to a content page to a pathway and its page', async ({
    page,
  }) => {
    await page.goto('/');
    const origin = new URL(page.url()).origin;
    await expect(page).toHaveTitle('Reactome Pathway Knowledgebase', { timeout: LOAD });
    // Marked, so a page loaded again on the way would show.
    await page.evaluate(() => Object.assign(window, { stayed: true }));
    expect(await head(page)).toEqual({
      title: 'Reactome Pathway Knowledgebase',
      description: [SITE_DESCRIPTION],
      canonical: [`${origin}/`],
      ogTitle: ['Reactome Pathway Knowledgebase'],
      ogDescription: [SITE_DESCRIPTION],
      ogUrl: [`${origin}/`],
      ogImage: [`${origin}/assets/share/reactome-card.png`],
      twitterCard: ['summary_large_image'],
      structured: [{ id: 'structured-data', data: dataCatalogLd(origin, SITE_DESCRIPTION) }],
    });

    // A content page: described as the server describes it, from the page index.
    const index: unknown = await (await page.request.get('/site-search-index.json')).json();
    const entry = (Array.isArray(index) ? index : []).find(
      (page: unknown): page is { title: string; description?: string } =>
        typeof page === 'object' &&
        page !== null &&
        'url' in page &&
        page.url === '/about/what-is-reactome'
    );
    const described = entry?.description;
    expect(described, "the page index's description").toBeTruthy();
    const named = pageTitle(entry?.title);
    await moveTo(page, '/about/what-is-reactome');
    await expect(page).toHaveTitle(named, { timeout: LOAD });
    expect(await head(page)).toEqual({
      title: named,
      description: [described],
      canonical: [`${origin}/about/what-is-reactome`],
      ogTitle: [titleWithoutSite(named)],
      ogDescription: [described],
      ogUrl: [`${origin}/about/what-is-reactome`],
      ogImage: [`${origin}/assets/share/reactome-card.png`],
      twitterCard: ['summary_large_image'],
      // The home page's catalogue, taken away.
      structured: [],
    });

    // A pathway in the Pathway Browser: its summary, at its stable id's address.
    await moveTo(page, '/PathwayBrowser/R-HSA-109581');
    await expect(page).toHaveTitle('Apoptosis · Pathway Browser · Reactome', { timeout: LOAD });
    const browsed = await head(page);
    expect(browsed.canonical).toEqual([`${origin}/PathwayBrowser/R-HSA-109581`]);
    expect(browsed.ogUrl).toEqual([`${origin}/PathwayBrowser/R-HSA-109581`]);
    expect(browsed.ogTitle).toEqual(['Apoptosis · Pathway Browser']);
    expect(browsed.description).toHaveLength(1);
    expect(browsed.description[0]).toMatch(/^Apoptosis is a distinct form of cell death/);
    expect((browsed.description[0] ?? '').length).toBeLessThanOrEqual(160);
    expect(browsed.ogDescription).toEqual(browsed.description);
    // T019: the pathway as a dataset of the release, described as on its detail page.
    const dataset = {
      '@type': 'Dataset',
      '@id': `${origin}/content/detail/R-HSA-109581`,
      identifier: 'R-HSA-109581',
      name: 'Apoptosis',
      keywords: ['pathway', 'Homo sapiens'],
      version: expect.stringMatching(/^\d+$/),
      isPartOf: { '@type': 'DataCatalog', '@id': `${origin}/`, name: 'Reactome' },
      creator: { '@type': 'Organization', name: 'Reactome' },
    };
    await expect
      .poll(async () => (await head(page)).structured, { timeout: LOAD })
      .toEqual([{ id: 'structured-data', data: expect.objectContaining(dataset) }]);
    const datasetFound = (await head(page)).structured[0]?.data;

    // Its detail page: the same description.
    await moveTo(page, '/content/detail/R-HSA-109581');
    await expect(page).toHaveTitle('Apoptosis (R-HSA-109581) · Reactome', { timeout: LOAD });
    await expect
      .poll(async () => (await head(page)).structured, { timeout: LOAD })
      .toEqual([{ id: 'structured-data', data: datasetFound }]);
    expect((await head(page)).canonical).toEqual([`${origin}/content/detail/R-HSA-109581`]);
    expect(await page.evaluate(() => 'stayed' in window)).toBe(true);
  });
});
