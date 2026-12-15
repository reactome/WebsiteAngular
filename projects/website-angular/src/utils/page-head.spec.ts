import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter, TitleStrategy } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderHead } from '../../../../tools/site-head/head.ts';
import { GeneralService } from '../../../pathway-browser/src/app/services/general.service';
import { PageHead, canonicalPath, describeHome, objectDescription } from './page-head';
import { HOME_TITLE, ReactomeTitleStrategy, pageTitle } from './page-title';
import { SITE_DESCRIPTION } from './site-text';
import { dataCatalogLd, datasetLd } from './structured-data';

/** The head's tags a page owns, as `key=value` lines, sorted. */
function owned(): string[] {
  return [
    ...document.head.querySelectorAll(
      'meta[name="description"], meta[name="robots"], meta[name^="twitter:"], meta[property^="og:"], link[rel="canonical"]'
    ),
  ]
    .map((element) =>
      element.tagName === 'LINK'
        ? `canonical=${element.getAttribute('href')}`
        : `${element.getAttribute('name') ?? element.getAttribute('property')}=${element.getAttribute('content')}`
    )
    .sort();
}

const ORIGIN = location.origin;

/** What the server writes into the page before any script runs (T017), for a pathway. */
const SERVED = renderHead({
  kind: 'detail',
  title: 'Apoptosis (R-HSA-109581) · Reactome',
  description: 'Apoptosis is a distinct form of cell death.',
  canonical: `${ORIGIN}/content/detail/R-HSA-109581`,
  image: { url: `${ORIGIN}/card.png`, width: 1200, height: 630, alt: 'The Reactome logo' },
  jsonLd: { '@type': 'Dataset', name: 'Apoptosis' },
  status: 200,
  noindex: false,
});

/** The page's structured descriptions, each read. */
function structured(): unknown[] {
  return [...document.head.querySelectorAll('script[type="application/ld+json"]')].map(
    (script): unknown => JSON.parse(script.textContent)
  );
}

// Specs/038 T018: the head follows the page as a reader moves around without a
// reload. Before, the served head stayed whatever page the reader went on to.
describe("the page's head, kept current", () => {
  beforeEach(() => {
    document.head.innerHTML = `<meta charset="utf-8" /><meta name="theme-color" content="#fff" />${SERVED}`;
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });
  afterEach(() => {
    document.head.innerHTML = '';
  });

  it("replaces the served head's tags in place, each once", () => {
    TestBed.inject(PageHead).set({
      title: 'A page · Reactome',
      description: 'What the page is about.',
      path: '/about/a-page',
    });
    expect(TestBed.inject(Title).getTitle()).toBe('A page · Reactome');
    expect(owned()).toEqual(
      [
        'description=What the page is about.',
        `canonical=${ORIGIN}/about/a-page`,
        'og:type=website',
        'og:site_name=Reactome',
        'og:title=A page',
        'og:description=What the page is about.',
        `og:url=${ORIGIN}/about/a-page`,
        `og:image=${ORIGIN}/assets/share/reactome-card.png`,
        'og:image:width=1200',
        'og:image:height=630',
        'og:image:alt=The Reactome logo',
        'twitter:card=summary_large_image',
      ].sort()
    );
    expect(document.head.querySelectorAll('title')).toHaveLength(1);
    // Tags it does not own are left alone.
    expect(document.head.querySelector('meta[name="theme-color"]')).not.toBeNull();
  });

  it("describes a page with no description of its own by the site's", () => {
    TestBed.inject(PageHead).set({ title: 'News · Reactome', path: '/about/news' });
    expect(owned()).toContain(`description=${SITE_DESCRIPTION}`);
    expect(owned()).toContain(`og:description=${SITE_DESCRIPTION}`);
  });

  it("takes a not-found page's card and address away, and gives them back after", () => {
    const head = TestBed.inject(PageHead);
    head.notFound(pageTitle('Page not found'));
    expect(owned()).toEqual(['robots=noindex']);
    head.set({ title: 'News · Reactome', path: '/about/news' });
    expect(owned()).not.toContain('robots=noindex');
    expect(owned()).toContain(`canonical=${ORIGIN}/about/news`);
  });

  it("shows a pathway's own picture as its card, as the server names it (T020)", () => {
    const head = TestBed.inject(PageHead);
    const pathway = {
      stId: 'R-HSA-109581',
      displayName: 'Apoptosis',
      schemaClass: 'Pathway',
      hasDiagram: true,
      hasEHLD: true,
    };
    const card = () => owned().filter((tag) => tag.startsWith('og:image'));
    head.set({ title: 'Apoptosis · Reactome', ...objectDescription(pathway) });
    expect(card()).toEqual(
      [
        `og:image=${ORIGIN}/RenderService/render/R-HSA-109581.jpeg?maxSize=1200`,
        'og:image:alt=The illustration of Apoptosis',
        'og:image:height=750',
        'og:image:width=1200',
      ].sort()
    );
    // A diagram's size follows its layout: the illustration's is not left behind.
    head.set({
      title: 'Apoptosis · Reactome',
      ...objectDescription({ ...pathway, hasEHLD: false }),
    });
    expect(card()).toEqual(
      [
        `og:image=${ORIGIN}/RenderService/render/R-HSA-109581.png?maxSize=1200`,
        'og:image:alt=The diagram of Apoptosis',
      ].sort()
    );
    const reaction = { stId: 'R-HSA-1', displayName: 'A reaction', schemaClass: 'Reaction' };
    head.set({ title: 'A reaction · Reactome', ...objectDescription(reaction) });
    expect(card()).toContain(`og:image=${ORIGIN}/assets/share/reactome-card.png`);
  });

  it('gives no canonical address where the page has none', () => {
    TestBed.inject(PageHead).set({ title: 'Pathway Browser · Reactome', path: null });
    expect(owned().some((tag) => /^(canonical|og:url)=/.test(tag))).toBe(false);
  });

  it('names a path without its query, fragment or trailing slash', () => {
    expect(canonicalPath('/content/query?q=TP53#top')).toBe('/content/query');
    expect(canonicalPath('/about/news/')).toBe('/about/news');
    expect(canonicalPath('/')).toBe('/');
    expect(canonicalPath('about')).toBe('/about');
  });
});

describe('the title strategy, with the head', () => {
  @Component({ template: '' })
  class Page {}

  beforeEach(() => {
    document.head.innerHTML = SERVED;
  });

  it("gives a page arrived at the route's title, the site's description and its address", async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: '', title: HOME_TITLE, component: Page, pathMatch: 'full' },
          { path: 'news', title: 'News', component: Page },
          { path: 'content/detail/:id', component: Page },
        ]),
        { provide: TitleStrategy, useClass: ReactomeTitleStrategy },
      ],
    });
    const router = await RouterTestingHarness.create();
    await router.navigateByUrl('/news?page=2');
    expect(owned()).toContain(`description=${SITE_DESCRIPTION}`);
    expect(owned()).toContain(`canonical=${ORIGIN}/news`);
    await router.navigateByUrl('/');
    expect(TestBed.inject(Title).getTitle()).toBe(HOME_TITLE);
    expect(owned()).toContain(`canonical=${ORIGIN}/`);
    // A page that names itself once its data arrives: nothing of the page
    // before is left in the meantime.
    await router.navigateByUrl('/content/detail/R-HSA-1');
    expect(owned()).toContain(`og:title=Reactome`);
    expect(owned()).toContain(`canonical=${ORIGIN}/content/detail/R-HSA-1`);
  });
});

// T019: the structured description, kept current as the rest of the head is.
describe("the page's structured description, kept current", () => {
  const release = signal<number | undefined>(undefined);
  const PATHWAY = {
    stId: 'R-HSA-109581',
    displayName: 'Apoptosis',
    schemaClass: 'Pathway',
    speciesName: 'Homo sapiens',
    summation: [
      { text: 'Apoptosis is a <i>distinct</i> form of cell death, described at length.' },
    ],
    literatureReference: [{ pubMedIdentifier: 123 }],
  };

  beforeEach(() => {
    release.set(undefined);
    document.head.innerHTML = SERVED;
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: GeneralService, useValue: { current: release } }],
    });
  });
  afterEach(() => {
    document.head.innerHTML = '';
  });

  it('replaces the served description in place, by its id, and takes it away from a page with none', () => {
    const head = TestBed.inject(PageHead);
    head.set({ title: 'Reactome', path: '/', describe: describeHome });
    expect(structured()).toEqual([dataCatalogLd(ORIGIN, SITE_DESCRIPTION)]);
    expect(document.head.querySelector('script#structured-data')).not.toBeNull();
    head.set({ title: 'News · Reactome', path: '/about/news' });
    expect(structured()).toEqual([]);
    head.set({ title: 'Reactome', path: '/', describe: describeHome });
    head.notFound('Page not found · Reactome');
    expect(structured()).toEqual([]);
  });

  it('describes a pathway as the server does, and names the release once it is known', () => {
    const head = TestBed.inject(PageHead);
    head.set({ title: 'Apoptosis · Reactome', ...objectDescription(PATHWAY) });
    const object = {
      stId: 'R-HSA-109581',
      displayName: 'Apoptosis',
      schemaClass: 'Pathway',
      speciesName: 'Homo sapiens',
      summary: 'Apoptosis is a distinct form of cell death, described at length.',
      citations: ['https://pubmed.ncbi.nlm.nih.gov/123/'],
    };
    expect(structured()).toEqual([datasetLd(ORIGIN, object)]);
    release.set(98);
    TestBed.tick();
    expect(structured()).toEqual([datasetLd(ORIGIN, object, '98')]);
    // A page moved on from is not described again when the release comes.
    release.set(undefined);
    TestBed.tick();
    head.set({ title: 'News · Reactome', path: '/about/news' });
    release.set(99);
    TestBed.tick();
    expect(structured()).toEqual([]);
    // Nor one found missing.
    release.set(undefined);
    TestBed.tick();
    head.set({ title: 'Apoptosis · Reactome', ...objectDescription(PATHWAY) });
    head.notFound('Not found · Reactome');
    release.set(100);
    TestBed.tick();
    expect(structured()).toEqual([]);
  });

  it('describes an object of no described kind with nothing', () => {
    TestBed.inject(PageHead).set({
      title: 'A reaction · Reactome',
      ...objectDescription({ ...PATHWAY, schemaClass: 'Reaction' }),
    });
    expect(structured()).toEqual([]);
  });
});
