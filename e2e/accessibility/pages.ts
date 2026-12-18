/**
 * The pages the accessibility check visits (spec 038, contracts/accessibility-check.md).
 *
 * One page of each kind, not every page: pages of one kind share a template, so
 * checking all 221 content pages would add hundreds of runs to every pull
 * request for problems the template already shows (research R3). A new route or
 * content layout joins this list in the pull request that adds it;
 * `pages.spec.ts` fails on a route that is neither listed nor named below.
 *
 * Each entry waits for something drawn from the page's own data before it is
 * checked, never for a fixed time: a page that never loaded must fail, not be
 * reported clean (constitution I).
 */
import { expect, type Page } from '@playwright/test';

export type Screen = 'desktop' | 'phone';
export type Theme = 'light' | 'dark';
/** The four views: `desktop-light`, `desktop-dark`, `phone-light`, `phone-dark`. */
export type View = `${Screen}-${Theme}`;

export interface CheckedPage {
  /** Stable key in the known-problems list, e.g. "pb-diagram". */
  readonly key: string;
  /** The address, with its query (a tab, an analysis token from the recordings). */
  readonly url: string;
  /** What must be visible before the check runs (a Playwright selector; the first match). */
  readonly ready: string;
  /**
   * Steps after loading, e.g. open a details tab or the analysis form's next
   * step. On a phone the Pathway Browser shows the diagram and drawers only
   * (spec 034), so a panel that is closed there is opened here: a closed panel
   * has nothing on screen to check, and the first measurement read 0 for it.
   */
  readonly open?: (page: Page, screen: Screen) => Promise<void>;
  /** The screens it is checked on, when not both (a phone-only tab). */
  readonly screens?: readonly Screen[];
  /** How long the page may take to be ready; the Pathway Browser boots slowly. */
  readonly load?: number;
  /**
   * Why this page's counts move from run to run with nothing changed here
   * (data read live: a published Google Sheet, UniProt; or a layout that
   * differs between machines). Such a page is held to the list by rule, not by
   * count: a rule the list does not name fails; a listed rule's count may move,
   * and a listed rule that is gone is reported in the test's notes rather than
   * failing, since it may come back on the next run.
   */
  readonly countsVary?: string;
}

const PB_LOAD = 90_000;

const SHEET = 'drawn from a published Google Sheet, read live';

/** Intrinsic Pathway for Apoptosis: a diagram, with an analysis result recorded. */
const DIAGRAM = 'R-HSA-109606';
/**
 * The pathway e2e/interactors.spec.ts overlays. Opening the panel asks every
 * PSICQUIC resource about the diagram's molecules; on this pathway the answers
 * are the ones already recorded, rather than a second set the API types check
 * (tools/api-types) would count again.
 */
const INTERACTORS = 'R-HSA-1368108';
/** Apoptosis: an illustration. */
const ILLUSTRATION = 'R-HSA-109581';
/**
 * An expression analysis of ten apoptosis genes, run on the local backend when
 * the recordings were taken. The recording holds its answer; the service has
 * long forgotten it, which does not matter under replay.
 */
const ANALYSIS_TOKEN = 'MjAyNjEyMTIyMzU1MjJfNg%3D%3D';

/** A detail page's overview: the overview on a desktop, its first screen on a phone (spec 034). */
const DETAIL_READY = 'app-detail :is(cr-description-overview, cr-first-screen)';

/** The diagram's canvas has nodes: drawn, not just mounted. */
async function diagramDrawn(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const c = document.querySelector('cr-diagram #cytoscape') as
        (HTMLElement & { _cyreg?: { cy?: { nodes(): { length: number } } } }) | null;
      return (c?._cyreg?.cy?.nodes().length ?? 0) > 0;
    },
    null,
    { timeout: PB_LOAD }
  );
}

/** On a phone, the hierarchy drawer opened from the top bar, so the tree is checked. */
async function openHierarchy(page: Page, screen: Screen): Promise<void> {
  if (screen !== 'phone') return;
  await page.locator('.phone-bar').getByRole('button', { name: 'Pathway hierarchy' }).click();
  await expect(page.getByRole('dialog', { name: 'Pathway hierarchy' })).toBeVisible();
  await expect(
    page.getByRole('dialog', { name: 'Pathway hierarchy' }).locator('[st-id]').first()
  ).toBeVisible({ timeout: PB_LOAD });
}

/** The analysis form's type, open on its first step. */
function analysisForm(param: string, title: string): CheckedPage {
  return {
    key: `pb-analysis-${param}`,
    url: `/PathwayBrowser/${DIAGRAM}?analysisTab=${param}`,
    ready: `cr-analysis-form .mat-mdc-tab-body-active :text-is("${title}")`,
    load: PB_LOAD,
  };
}

/** A details tab of the diagram, named by the address (on a phone the sheet opens at half). */
function detailsTab(tab: string, ready: string, screens?: readonly Screen[]): CheckedPage {
  return {
    key: `pb-tab-${tab}`,
    url: `/PathwayBrowser/${DIAGRAM}?tab=${tab}`,
    ready,
    load: PB_LOAD,
    open: async (page) => {
      await diagramDrawn(page);
    },
    ...(screens ? { screens } : {}),
  };
}

// The calendars, resources and collaboration read published Google Sheets,
// live, as the site does (e2e/support/backend.ts allows that host): each waits
// for the sheet's rows, so it is never checked half drawn. A sheet that changes
// shape can change their counts; that is the sheet's owners' change, so they
// are held to the list by rule, not by count (`countsVary`).
export const PAGES: readonly CheckedPage[] = [
  // The home page and the content pages, one of each layout.
  { key: 'home', url: '/', ready: 'app-home-help .link-card' },
  {
    key: 'section-index',
    url: '/about',
    ready: 'app-page article a[href="about/what-is-reactome"]',
  },
  { key: 'content-page', url: '/about/what-is-reactome', ready: 'app-page .page-body p' },
  { key: 'documentation', url: '/documentation', ready: 'app-page article .page-body h2' },
  // A content page that includes a site component (page/content-components.ts):
  // the release's statistics, drawn as charts and a table.
  {
    key: 'statistics',
    url: '/about/statistics',
    ready: 'app-page reactome-species-stats .species-table tbody tr',
  },
  {
    key: 'user-guide',
    url: '/documentation/userguide/pathway-browser',
    ready: 'app-page .page-body p',
  },
  { key: 'news-list', url: '/about/news', ready: 'app-article-page a[href^="/about/news/"]' },
  {
    key: 'news-article',
    url: '/about/news/238-version-87-released',
    ready: 'app-article h1.article-title',
  },
  {
    key: 'spotlight-list',
    url: '/content/reactome-research-spotlight',
    ready: 'app-article-page a[href^="/content/reactome-research-spotlight/"]',
  },
  {
    key: 'spotlight-article',
    url: '/content/reactome-research-spotlight/180-reactome-spotlight',
    ready: 'app-article h1.article-title',
  },

  // Each route with a component of its own.
  { key: 'download-data', url: '/download-data', ready: 'app-download-data h1' },
  { key: 'faq', url: '/documentation/faq', ready: 'app-faq .faq-tab' },
  { key: 'icon-library', url: '/community/icon-lib', ready: 'app-icon-lib .icon-card' },
  {
    key: 'icon-library-icon',
    url: '/community/icon-lib/R-ICO-012449',
    ready: 'app-icon-lib article h2',
  },
  { key: 'icon-detail', url: '/content/detail/icon/R-ICO-012449', ready: 'app-icon-detail h1' },
  {
    key: 'contributors',
    url: '/community/contributors',
    ready: 'app-contributors a[href*="/content/detail/person/"]',
  },
  { key: 'partners', url: '/community/partners', ready: 'app-partners h1' },
  {
    key: 'resources',
    url: '/community/resources',
    ready: 'app-resources .table-wrapper',
    countsVary: SHEET,
  },
  {
    key: 'collaboration',
    url: '/community/collaboration',
    ready: 'app-collaboration .summary',
    countsVary: SHEET,
  },
  {
    key: 'release-calendar',
    url: '/about/release-calendar',
    ready: '.release-card',
    countsVary: SHEET,
  },
  {
    key: 'editorial-calendar',
    url: '/about/editorial-calendar',
    ready: 'app-editorial-calendar .table-wrapper',
    countsVary: SHEET,
  },
  { key: 'toc', url: '/content/toc', ready: '.pathway-row .pathway-name' },
  { key: 'doi', url: '/content/doi', ready: 'app-doi :text-matches("10\\\\.\\\\d{4,}")' },
  { key: 'schema', url: '/content/schema', ready: 'app-schema h1' },
  { key: 'schema-class', url: '/dataSchema/Pathway', ready: 'app-schema h1' },
  {
    key: 'api-content',
    url: '/ContentService',
    ready: '.swagger-ui .opblock',
    countsVary: 'the phone layout counts 4-5 more small targets in CI than locally',
  },
  {
    key: 'api-analysis',
    url: '/AnalysisService',
    ready: '.swagger-ui .opblock',
    countsVary: 'the phone layout counts 4-5 more small targets in CI than locally',
  },
  // The form only: a gene's results come from the IDG portal's own service.
  { key: 'idg', url: '/idg', ready: 'app-idg-page input[name="gene"]' },
  { key: 'logo', url: '/about/logo', ready: 'app-logo-page h1' },

  // Detail pages; people are placeholders in the recordings.
  { key: 'detail-pathway', url: `/content/detail/${ILLUSTRATION}`, ready: DETAIL_READY },
  { key: 'detail-reaction', url: '/content/detail/R-HSA-6805479', ready: DETAIL_READY },
  { key: 'detail-complex', url: '/content/detail/R-HSA-114268', ready: DETAIL_READY },
  {
    key: 'detail-protein',
    url: '/content/detail/R-HSA-50757',
    ready: DETAIL_READY,
    countsVary: "part of the page is UniProt's record, read live",
  },
  {
    key: 'detail-interactor',
    url: '/content/detail/interactor/P38398',
    ready: 'app-interactor-detail h1',
  },
  { key: 'detail-person', url: '/content/detail/person/69596', ready: 'h1.person-name' },

  // Search, and the pages a reader meets when something is missing.
  { key: 'search-results', url: '/content/query?q=apoptosis', ready: '.search-entry' },
  {
    // The no-results page carries the form that tells Reactome what was missing.
    key: 'search-no-results',
    url: '/content/query?q=xyzzy_no_match_99999',
    ready: '.no-results #contact-form',
  },
  {
    key: 'search-syntax-help',
    url: '/content/query?q=apoptosis',
    ready: '.search-entry',
    open: async (page) => {
      await page.getByRole('button', { name: 'Toggle query syntax help' }).click();
      await expect(page.locator('.syntax-help')).toBeVisible();
    },
  },
  { key: 'not-found', url: '/no-such-page-here', ready: 'app-page .not-found h1' },
  { key: 'not-found-route', url: '/404', ready: 'app-page-not-found p' },

  // The Pathway Browser.
  {
    key: 'pb-reacfoam',
    url: '/PathwayBrowser',
    ready: 'cr-reacfoam canvas',
    load: PB_LOAD,
    open: openHierarchy,
  },
  {
    key: 'pb-illustration',
    url: `/PathwayBrowser/${ILLUSTRATION}`,
    ready: 'cr-ehld #ehld svg',
    load: PB_LOAD,
  },
  {
    key: 'pb-diagram',
    url: `/PathwayBrowser/${DIAGRAM}`,
    ready: 'cr-diagram #cytoscape canvas',
    load: PB_LOAD,
    open: async (page, screen) => {
      await diagramDrawn(page);
      await openHierarchy(page, screen);
    },
  },
  detailsTab('details', 'cr-description-tab :is(cr-description-overview, cr-first-screen)'),
  detailsTab('molecule', 'cr-molecule-tab cr-object-tree .mat-tree-node'),
  detailsTab('expression', 'cr-expression-tab .counts'),
  detailsTab('info', 'cr-info-tab li'),
  detailsTab('download', 'cr-download-tab h3.category'),
  detailsTab('legend', 'cr-legend-tab #legend', ['phone']),
  analysisForm('qualitative', 'Qualitative Entity Enrichment Analysis'),
  {
    key: 'pb-analysis-qualitative-options',
    url: `/PathwayBrowser/${DIAGRAM}?analysisTab=qualitative`,
    ready: 'cr-analysis-form reactome-table',
    load: PB_LOAD,
    open: async (page) => {
      await page.getByRole('button', { name: 'Gene Name', exact: true }).click();
      const next = page.getByRole('button', { name: 'Next', exact: true });
      await expect(next).toBeEnabled({ timeout: 20_000 });
      await next.click();
      await expect(page.getByText('Project to Human')).toBeVisible({ timeout: 20_000 });
    },
  },
  analysisForm('quantitative', 'Quantitative Entity Enrichment Analysis (Reactome GSA)'),
  analysisForm('species', 'Species comparison analysis'),
  analysisForm('tissue', 'Tissue expression overview'),
  {
    key: 'pb-analysis-result',
    url: `/PathwayBrowser/${DIAGRAM}?analysis=${ANALYSIS_TOKEN}&tab=results`,
    ready: 'cr-result-tab :is(tr.pathway-row, .phone-row)',
    load: PB_LOAD,
    open: async (page) => {
      await diagramDrawn(page);
    },
  },
  {
    key: 'pb-interactors',
    url: `/PathwayBrowser/${INTERACTORS}`,
    ready: 'cr-diagram #cytoscape canvas',
    load: PB_LOAD,
    screens: ['desktop'],
    open: async (page) => {
      await diagramDrawn(page);
      await page.locator('.species-interactor-container .interactor').click();
      await expect(page.locator('cr-interactors')).toBeVisible();
    },
  },
];

/**
 * Routes that are not pages of their own, and why. `pages.spec.ts` reads the
 * route tables and fails on a route that is neither listed in PAGES nor here.
 * Routes with `redirectTo` are recognised as redirects without being named.
 */
export const NOT_CHECKED: Readonly<Record<string, string>> = {
  gsa: "a redirect: every address under it goes to the Pathway Browser's quantitative form",
  tag: "a redirect: the old site's tag pages, every address under it, go to the News page",
  dataSchema: "the schema component's start, as at 'content/schema', which is checked",
  'dataSchema/:className/:dbId':
    "the schema component, as at 'dataSchema/:className'; an instance's page differs only in its data",
  'content/schema/:className': "the legacy address of 'dataSchema/:className', the same component",
  render:
    "the Pathway Browser's headless rendering, for build steps and the render service: no reader sees it",
};
