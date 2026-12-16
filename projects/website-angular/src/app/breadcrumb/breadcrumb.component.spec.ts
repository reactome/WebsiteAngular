import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ChangeDetectorRef, signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, UrlSegment } from '@angular/router';
import { of, Subject } from 'rxjs';
import { BreadcrumbComponent } from './breadcrumb.component';
import { NavOptionsService } from '../../services/nav-options.service';
import { ContentService } from '../../services/content.service';
import { NavOption } from '../../types/link';

const url = (path: string) => path.split('/').map((part) => new UrlSegment(part, {}));

describe('BreadcrumbComponent', () => {
  let component: BreadcrumbComponent;
  let http: HttpTestingController;
  let segments: Subject<UrlSegment[]>;
  const navOptions = signal<Record<string, NavOption>>({});

  beforeEach(() => {
    vi.useFakeTimers();
    navOptions.set({});
    segments = new Subject();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        // Constructed directly, with no host view: see search.component.spec.ts.
        {
          provide: ChangeDetectorRef,
          useValue: { markForCheck: () => {}, detectChanges: () => {} },
        },
        { provide: ActivatedRoute, useValue: { url: segments } },
        { provide: NavOptionsService, useValue: { navOptions } },
        {
          provide: ContentService,
          useValue: {
            // The list's index, as the article page reads it: one article known.
            getArticleIndexItem: (_path: string, slug: string) =>
              of(
                slug === '300-single-cell-multiomics'
                  ? { slug, title: 'Multiomics, cell by cell' }
                  : null
              ),
          },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    component = TestBed.runInInjectionContext(() => new BreadcrumbComponent());
    component.ngOnInit();
  });

  afterEach(() => vi.useRealTimers());

  const person = (id: string) =>
    http.expectOne((request) => request.url.endsWith(`/data/person/${id}`));

  it("names the contributor once the site's navigation has loaded", () => {
    segments.next(url('content/detail/person/69596'));
    person('69596').flush({ displayName: 'Hoffmann, I' });
    navOptions.set({ about: { label: 'About', link: '/about' } as NavOption });
    vi.advanceTimersByTime(100);
    expect(component.breadcrumbs.map((crumb) => crumb.label)).toEqual(['Search', 'Hoffmann, I']);
  });

  it('leaves out a contributor navigated away from before it was named', () => {
    // Both wait for the site's navigation; only the one now shown is added.
    segments.next(url('content/detail/person/141896'));
    segments.next(url('content/detail/person/69596'));
    navOptions.set({ about: { label: 'About', link: '/about' } as NavOption });
    person('69596').flush({ displayName: 'Hoffmann, I' });
    person('141896').flush({ displayName: 'Wang, X' });
    vi.advanceTimersByTime(100);
    expect(component.breadcrumbs).toEqual([
      { label: 'Search', link: '/content/query' },
      { label: 'Hoffmann, I', link: '/content/detail/person/69596' },
    ]);
  });

  it('stops waiting for the navigation once it is gone', () => {
    segments.next(url('content/detail/person/69596'));
    person('69596').flush({ displayName: 'Hoffmann, I' });
    vi.advanceTimersByTime(100);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    // The navigation never loads; the page is left.
    TestBed.resetTestingModule();
    vi.advanceTimersByTime(100);
    expect(vi.getTimerCount()).toBe(0);
  });

  // The last crumb of an article was its file's name ("300 Single Cell
  // Multiomics"): the branch for articles read the last segment, which is the
  // file, so only the list itself matched it.
  it("names a news story by its title, after its list, once the site's navigation has loaded", () => {
    segments.next(url('about/news/300-single-cell-multiomics'));
    navOptions.set({
      about: {
        label: 'About',
        link: '/about',
        dropdownLinks: { news: { label: 'News', link: '/about/news' } },
      } as NavOption,
    });
    TestBed.tick();
    vi.advanceTimersByTime(100);
    expect(component.breadcrumbs).toEqual([
      { label: 'About', link: '/about' },
      { label: 'News', link: '/about/news' },
      { label: 'Multiomics, cell by cell', link: '/about/news/300-single-cell-multiomics' },
    ]);
  });

  it("falls back to the file's name, less its number, for an article the index does not list", () => {
    navOptions.set({ about: { label: 'About', link: '/about' } as NavOption });
    segments.next(url('content/reactome-research-spotlight/12-a-spotlight'));
    TestBed.tick();
    vi.advanceTimersByTime(100);
    expect(component.breadcrumbs.at(-1)).toEqual({
      label: 'A Spotlight',
      link: '/content/reactome-research-spotlight/12-a-spotlight',
    });
  });

  it("names an FAQ question by its file's name without the file's number", () => {
    navOptions.set({ documentation: { label: 'Docs', link: '/documentation' } as NavOption });
    segments.next(url('documentation/faq/analysis/215-pathway-analysis-api'));
    TestBed.tick();
    expect(component.breadcrumbs.map((crumb) => crumb.label)).toEqual([
      'Docs',
      'FAQ',
      'Pathway Analysis API',
    ]);
  });

  it("links an FAQ question's crumb to the question, not to an address without its category", () => {
    navOptions.set({ documentation: { label: 'Docs', link: '/documentation' } as NavOption });
    segments.next(url('documentation/faq/analysis/215-pathway-analysis-api'));
    TestBed.tick();
    expect(component.breadcrumbs.at(-1)).toEqual({
      label: 'Pathway Analysis API',
      link: '/documentation/faq/analysis/215-pathway-analysis-api',
    });
  });

  it('keeps a segment that is only a number', () => {
    navOptions.set({ about: { label: 'About', link: '/about' } as NavOption });
    segments.next(url('dataSchema/Pathway/instance/109581'));
    TestBed.tick();
    expect(component.breadcrumbs.at(-1)?.label).toBe('109581');
  });
});
