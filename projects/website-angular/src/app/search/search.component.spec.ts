import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchEntry } from '../../model/search.model';
import { TestBed } from '@angular/core/testing';
import { ChangeDetectorRef } from '@angular/core';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { ActivatedRoute, type Params } from '@angular/router';
import { BehaviorSubject, firstValueFrom, of } from 'rxjs';
import { SearchComponent, searchFailureOf } from './search.component';
import { AskAiRequest } from './answer/ask-ai';

function makeEntry(overrides: Partial<SearchEntry> = {}): SearchEntry {
  return {
    dbId: 1,
    stId: 'R-HSA-123',
    name: 'Test',
    type: 'Pathway',
    exactType: 'Pathway',
    species: ['Homo sapiens'],
    summation: '',
    compartmentNames: [],
    isDisease: false,
    referenceName: '',
    referenceIdentifier: '',
    databaseName: '',
    referenceURL: '',
    ...overrides,
  };
}

describe('SearchComponent', () => {
  let component: SearchComponent;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        // The component is constructed directly (not via createComponent), so
        // there is no host view and ChangeDetectorRef -- a node-level provider
        // -- is not available. These tests exercise pure logic, so a no-op
        // stub is sufficient and keeps them independent of change detection.
        {
          provide: ChangeDetectorRef,
          useValue: { markForCheck: () => {}, detectChanges: () => {} },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            queryParams: of({}),
            snapshot: { url: [] },
          },
        },
      ],
    });
    component = TestBed.runInInjectionContext(() => new SearchComponent());
  });

  describe('allEntries', () => {
    it('should flatten groups into a single array', () => {
      component.results = {
        results: [
          {
            typeName: 'Pathway',
            entries: [makeEntry({ stId: 'R-1' }), makeEntry({ stId: 'R-2' })],
            entriesCount: 2,
            rowCount: 2,
          },
          {
            typeName: 'Reaction',
            entries: [makeEntry({ stId: 'R-3' })],
            entriesCount: 1,
            rowCount: 1,
          },
        ],
        rowCount: 3,
        numberOfMatches: 3,
      };
      expect(component.allEntries.length).toBe(3);
      expect(component.allEntries.map((e) => e.stId)).toEqual(['R-1', 'R-2', 'R-3']);
    });

    it('should return [] when results is null', () => {
      component.results = null;
      expect(component.allEntries).toEqual([]);
    });
  });

  describe('getDetailLink()', () => {
    it('should return interactor path for Interactor type', () => {
      expect(component.getDetailLink(makeEntry({ exactType: 'Interactor', stId: 'Q123' }))).toBe(
        '/content/detail/interactor/Q123'
      );
    });

    it('should return icon path for Icon type', () => {
      expect(component.getDetailLink(makeEntry({ exactType: 'Icon', stId: 'ICO-1' }))).toBe(
        '/content/detail/icon/ICO-1'
      );
    });

    it("should return a person's own page for a Person", () => {
      expect(component.getDetailLink(makeEntry({ exactType: 'Person', stId: '1234' }))).toBe(
        '/content/detail/person/1234'
      );
    });

    it('should return default path for other types', () => {
      expect(component.getDetailLink(makeEntry({ exactType: 'Pathway', stId: 'R-HSA-123' }))).toBe(
        '/content/detail/R-HSA-123'
      );
    });

    it("should return a site page's own address, or the root without one", () => {
      const page = { ...makeEntry({ exactType: 'Pages' }), pageUrl: '/about/placeholder' };
      expect(component.getDetailLink(page)).toBe('/about/placeholder');
      expect(component.getDetailLink(makeEntry({ exactType: 'Pages' }))).toBe('/');
    });
  });

  describe('a failed search', () => {
    const answered = (err: unknown): Promise<unknown> =>
      firstValueFrom(component['handleSearchError'](err));

    it("is no results when the content service's 404 says no entries were found", async () => {
      const noEntries = new HttpErrorResponse({
        status: 404,
        error: { code: 404, messages: ['No entries found for query: placeholder'] },
      });
      expect(await answered(noEntries)).toEqual({
        results: [],
        rowCount: 0,
        numberOfGroups: 0,
        numberOfMatches: 0,
      });
    });

    it('is a failure otherwise', async () => {
      expect(
        await answered(new HttpErrorResponse({ status: 404, error: { messages: ['Not found'] } }))
      ).toBeNull();
      expect(
        await answered(
          new HttpErrorResponse({ status: 500, error: { messages: ['No entries found'] } })
        )
      ).toBeNull();
      expect(await answered(new HttpErrorResponse({ status: 404, error: null }))).toBeNull();
    });
  });

  describe('why a search failed', () => {
    it('is a wait the reader can sit out for 502, 503, 504 and no answer', () => {
      expect(searchFailureOf(new HttpErrorResponse({ status: 503 }))).toBe('unavailable');
      expect(searchFailureOf(new HttpErrorResponse({ status: 502 }))).toBe('unavailable');
      expect(searchFailureOf(new HttpErrorResponse({ status: 0 }))).toBe('unavailable');
      expect(searchFailureOf(new HttpErrorResponse({ status: 504 }))).toBe('slow');
    });

    it("is the service's own fault otherwise: a search names no object to be not found", () => {
      expect(searchFailureOf(new HttpErrorResponse({ status: 500 }))).toBe('failed');
      expect(searchFailureOf(new HttpErrorResponse({ status: 404 }))).toBe('failed');
      expect(searchFailureOf(new HttpErrorResponse({ status: 400 }))).toBe('failed');
    });
  });

  describe('goToPage()', () => {
    it('should be a no-op for negative page', () => {
      component.totalPages = 10;
      component.currentPage = 5;
      component.goToPage(-1);
    });

    it('should be a no-op for page >= totalPages', () => {
      component.totalPages = 10;
      component.currentPage = 5;
      component.goToPage(10);
    });
  });

  describe('getActiveFilters()', () => {
    it('should aggregate filter entries with labels', () => {
      component.filters = {
        species: ['Homo sapiens'],
        types: ['Pathway', 'Reaction'],
      };
      const active = component.getActiveFilters();
      expect(active).toEqual([
        { category: 'species', label: 'Species', value: 'Homo sapiens' },
        { category: 'types', label: 'Type', value: 'Pathway' },
        { category: 'types', label: 'Type', value: 'Reaction' },
      ]);
    });

    it('should return empty array when no filters set', () => {
      component.filters = {};
      expect(component.getActiveFilters()).toEqual([]);
    });
  });

  describe('toggleFacet()', () => {
    it('should add a value when not present', () => {
      component.filters = { species: [] };
      component.toggleFacet('species', 'Homo sapiens');
      expect(component.filters.species).toContain('Homo sapiens');
    });

    it('should remove a value when already present', () => {
      component.filters = { species: ['Homo sapiens'] };
      component.toggleFacet('species', 'Homo sapiens');
      expect(component.filters.species).not.toContain('Homo sapiens');
    });
  });

  describe('getFacetItems()', () => {
    it('should merge selected and available items', () => {
      const facet = {
        selected: [{ name: 'Pathway', count: 10 }],
        available: [{ name: 'Reaction', count: 5 }],
      };
      expect(component.getFacetItems(facet)).toEqual([
        { name: 'Pathway', count: 10 },
        { name: 'Reaction', count: 5 },
      ]);
    });

    it('should return empty array for undefined facet', () => {
      expect(component.getFacetItems(undefined)).toEqual([]);
    });
  });

  // Spec 034, FR-011: on a phone the filters are two rows of chips.
  describe('the phone chips', () => {
    beforeEach(() => {
      // A search on show: its facets are the ones offered.
      component.results = { results: [], rowCount: 0, numberOfMatches: 0 };
      component.facets = {
        totalNumFount: 9,
        typeFacet: {
          selected: [{ name: 'Reaction', count: 5 }],
          available: [{ name: 'Pathway', count: 3 }, { count: 1 }],
        },
        speciesFacet: { available: [{ name: 'Homo sapiens', count: 8 }] },
        keywordFacet: { available: [{ name: 'binds', count: 2 }] },
        compartmentFacet: {},
      };
      component.pageCategoryCounts = [{ name: 'News', count: 1 }];
      // ngOnInit is not run: the address says "TP53", as a search's would.
      Object.assign(component, { searchedFor: 'TP53' });
    });

    it('are a chip per named type, chosen first', () => {
      expect(component.typeChips.map((c) => c.name)).toEqual(['Reaction', 'Pathway']);
    });

    // "TP53" (release 98): its types' counts add up to 3418, and the search found
    // 3425, the seven website pages with them. "All" said 3418.
    it('"All" counts what the search found with no type chosen, the website’s pages too', () => {
      component.facets = {
        totalNumFount: 9,
        typeFacet: {
          available: [{ name: 'Reaction', count: 5 }, { name: 'Pathway', count: 3 }, { count: 1 }],
        },
      };
      component.results = { results: [], rowCount: 0, numberOfMatches: 10 };
      expect(component.allTypesCount).toBe(10);
    });

    it('"All" counts every type and the pages while a type is chosen, as tapping it would show', () => {
      // Reactions only: the search's total is theirs, and the pages are not shown.
      component.filters = { types: ['Reaction'] };
      component.results = { results: [], rowCount: 0, numberOfMatches: 5 };
      expect(component.allTypesCount).toBe(10);
    });

    it('"All" leaves out the pages under another biology filter, as the search does', () => {
      component.filters = { types: ['Reaction'], species: ['Homo sapiens'] };
      component.results = { results: [], rowCount: 0, numberOfMatches: 5 };
      expect(component.allTypesCount).toBe(9);
    });

    it('"All" counts only the chosen pages under a Pages filter, which leaves out the entries', () => {
      component.pageCategoryCounts = [
        { name: 'News', count: 1 },
        { name: 'Documentation', count: 4 },
      ];
      component.filters = { types: ['Reaction'], pageCategories: ['Documentation'] };
      component.results = { results: [], rowCount: 0, numberOfMatches: 0 };
      expect(component.allTypesCount).toBe(4);
    });

    it('"All" counts 0 under a type, a species and a Pages filter, which leave nothing', () => {
      component.filters = {
        types: ['Reaction'],
        species: ['Homo sapiens'],
        pageCategories: ['News'],
      };
      component.results = { results: [], rowCount: 0, numberOfMatches: 0 };
      expect(component.allTypesCount).toBe(0);
    });

    it('"All" keeps counting by the search on show while the next one loads', () => {
      // Reactions only, on show; then "All" is tapped, and the address has no
      // type before the answer comes: the count stays the one for every type.
      component.filters = { types: ['Reaction'] };
      component.results = { results: [], rowCount: 0, numberOfMatches: 5 };
      Object.assign(component, { shownFilters: { types: ['Reaction'] } });
      component.filters = {};
      component.loading = true;
      expect(component.allTypesCount).toBe(10);
    });

    it('"All" counts the whole database’s types with nothing searched', () => {
      Object.assign(component, { searchedFor: '' });
      component.allFacets = component.facets;
      component.results = null;
      expect(component.allTypesCount).toBe(9);
    });

    it('put every other filter in the second row, in the sidebar’s order, leaving out the empty', () => {
      expect(component.filterChipGroups.map((g) => [g.category, g.label, g.items.length])).toEqual([
        ['species', 'Species', 1],
        ['pageCategories', 'Pages', 1],
        ['keywords', 'Keywords', 1],
      ]);
    });

    it('"All" drops every type, and the page with them', () => {
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      component.filters = { types: ['Reaction', 'Pathway'], species: ['Homo sapiens'] };
      component.clearFacet('types');
      expect(navigate).toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          queryParams: { types: null, page: null },
          queryParamsHandling: 'merge',
        })
      );
    });
  });
});

describe('SearchComponent and the Ask AI request', () => {
  const never = () => new Promise<boolean>(() => undefined);

  function pageFor(q: string): SearchComponent {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: ChangeDetectorRef,
          useValue: { markForCheck: () => {}, detectChanges: () => {} },
        },
        { provide: ActivatedRoute, useValue: { queryParams: of({ q }), snapshot: { url: [] } } },
      ],
    });
    return TestBed.runInInjectionContext(() => new SearchComponent());
  }

  it('takes the sparkle’s request as its navigation arrives, and hands it to the panel', () => {
    const page = pageFor('apoptosis');
    const request = TestBed.inject(AskAiRequest);
    request.request('apoptosis', never);
    page.ngOnInit();
    expect(page.askNow).toEqual({ query: 'apoptosis' });
    expect(request.pending()).toBeNull();
  });

  it('keeps the answer through a search that finds nothing, when the sparkle asked', () => {
    const page = pageFor('nothing-matches');
    TestBed.inject(AskAiRequest).request('nothing-matches', never);
    page.ngOnInit();
    page.hasNoResults = true;
    expect(page.showsAnswer).toBe(true);
  });

  it('hides it for a plain search that finds nothing, as before', () => {
    const page = pageFor('nothing-matches');
    page.ngOnInit();
    page.hasNoResults = true;
    expect(page.showsAnswer).toBe(false);
    expect(page.askNow).toBeNull();
  });

  it('leaves a request about another query alone', () => {
    const page = pageFor('TP53');
    const request = TestBed.inject(AskAiRequest);
    request.request('apoptosis', never);
    page.ngOnInit();
    expect(page.askNow).toBeNull();
    expect(request.pending()).toBe('apoptosis');
  });

  it('answers the sparkle about the search already on show, with no navigation', () => {
    const page = pageFor('apoptosis');
    page.ngOnInit();
    TestBed.inject(AskAiRequest).askHere('apoptosis');
    expect(page.askNow).toEqual({ query: 'apoptosis' });
    page.ngOnDestroy();
  });
});

describe('SearchComponent, a page reused between searches', () => {
  let params: BehaviorSubject<Params>;
  let page: SearchComponent;
  let http: HttpTestingController;

  beforeEach(() => {
    params = new BehaviorSubject<Params>({});
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: ChangeDetectorRef,
          useValue: { markForCheck: () => {}, detectChanges: () => {} },
        },
        { provide: ActivatedRoute, useValue: { queryParams: params, snapshot: { url: [] } } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    page = TestBed.runInInjectionContext(() => new SearchComponent());
  });

  const facetRequests = () => http.match((request) => request.url.endsWith('/search/facet'));

  it('asks for the whole database’s facets once, however often the empty page’s address changes', () => {
    page.ngOnInit();
    params.next({ species: 'Homo sapiens' });
    params.next({});
    expect(facetRequests()).toHaveLength(1);
  });

  it('retries the facets once after a failure, on a later visit, and then leaves them', () => {
    page.ngOnInit();
    facetRequests()[0]?.flush('down', { status: 503, statusText: 'Unavailable' });
    params.next({ species: 'Homo sapiens' });
    const retry = facetRequests();
    expect(retry).toHaveLength(1);
    retry[0]?.flush('down', { status: 503, statusText: 'Unavailable' });
    params.next({});
    params.next({ species: 'Mus musculus' });
    expect(facetRequests()).toHaveLength(0);
  });

  it('leaves nothing of the last search on the empty page it goes back to', () => {
    page.ngOnInit();
    params.next({ q: 'nothing-matches' });
    page.hasNoResults = true;
    page.results = { numberOfMatches: 0, results: [] } as unknown as SearchComponent['results'];
    page.failure = 'unavailable';
    params.next({});
    expect(page.hasNoResults).toBe(false);
    expect(page.results).toBeNull();
    expect(page.failure).toBeNull();
    expect(page.loading).toBe(false);
    expect(page.browsing).toBe(true);
  });

  /** Answers the search's requests: the results with `status`, the rest as usual. */
  function answerSearch(status: number, body: unknown = 'down') {
    for (const request of http.match((r) => r.url.endsWith('/search/query')))
      request.flush(body, { status, statusText: String(status) });
    for (const request of http.match((r) => r.url.endsWith('/search/facet_query')))
      request.flush({});
    for (const request of http.match('/site-search-index.json')) request.flush([]);
  }

  for (const [status, failure] of [
    [503, 'unavailable'],
    [502, 'unavailable'],
    [504, 'slow'],
    [500, 'failed'],
  ] as const) {
    it(`says the search is ${failure} when the service answers ${status}, never "no results"`, () => {
      page.ngOnInit();
      params.next({ q: 'apoptosis' });
      answerSearch(status);
      expect(page.failure).toBe(failure);
      expect(page.hasNoResults).toBe(false);
      expect(page.loading).toBe(false);
      // No results below to be "ready now": the answer's invitation goes too.
      expect(page.showsAnswer).toBe(false);
    });
  }

  it('says no results, not a failure, for the 404 that found no entries', () => {
    page.ngOnInit();
    params.next({ q: 'nothing-matches' });
    answerSearch(404, { code: 404, messages: ['No entries found for query: nothing-matches'] });
    expect(page.failure).toBeNull();
    expect(page.hasNoResults).toBe(true);
  });

  it('asks again in place when the reader tries again', () => {
    page.ngOnInit();
    params.next({ q: 'apoptosis' });
    answerSearch(503);
    expect(page.failure).toBe('unavailable');
    page.retrySearch();
    expect(page.loading).toBe(true);
    expect(page.failure).toBeNull();
    expect(http.match((r) => r.url.endsWith('/search/query'))).toHaveLength(1);
  });

  it('keeps the search on show when Enter asks for it again', () => {
    page.ngOnInit();
    params.next({ q: 'apoptosis' });
    page.onQueryInput('apoptosis');
    expect(page.browsing).toBe(false);
    expect(page.searchSubmitted).toBe(true);
  });

  it('ignores the sparkle about a query other than the one on show', () => {
    page.ngOnInit();
    params.next({ q: 'TP53' });
    TestBed.inject(AskAiRequest).askHere('apoptosis');
    expect(page.askNow).toBeNull();
  });
});
