import { PageHead } from '../../utils/page-head';
import { pageTitle } from '../../utils/page-title';
import { isTypingTarget } from '../../utils/typing-target';
import {
  SearchResult,
  SearchEntry,
  FacetResponse,
  SearchFilters,
  Facet,
  NamedFacetCount,
  ShownGroup,
  ShownResult,
} from '../../model/search.model';
import {
  Component,
  inject,
  OnInit,
  OnDestroy,
  ElementRef,
  ChangeDetectorRef,
  viewChild,
  signal,
  effect,
  untracked,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink, type Params } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { Subscription, forkJoin, catchError, map, Observable } from 'rxjs';
import { of } from 'rxjs';
import { IconService } from '../../services/icon.service';
import { HttpClient } from '@angular/common/http';
import { PageLayoutComponent } from '../page-layout/page-layout.component';
import { TileComponent } from '../reactome-components/tile/tile.component';
import { SearchBarComponent } from './search-bar/search-bar.component';
import { SearchService } from '../../services/search.service';
import { DatePipe } from '@angular/common';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { getSubjectIcon, SubjectIcon } from '../../utils/subjectIcons';
import { SiteSearchService, SitePageHit } from '../../services/site-search.service';
import { ChallengeWidget, renderWidget } from './answer/turnstile';

/** The site's own help-desk route (contact-route.js), which also gives the Turnstile sitekey. */
const CONTACT_ROUTE = '/contact';
import { SearchAnswerComponent } from './answer/search-answer.component';
import { BestMatchComponent } from './best-match/best-match.component';
import { bestMatchOf } from './best-match/best-match';
import { AskAiRequest, type AskNow } from './answer/ask-ai';
import { PhoneService } from '../../../../pathway-browser/src/app/shared/phone/phone';
import { StateMessageComponent } from '../shared/state-message/state-message.component';
import { stillWaiting } from '../shared/state-message/still-waiting';
import { classifyFailure } from '../../utils/failure';

/**
 * Why a search could not be answered, as the page says it
 * (specs/038-site-quality/contracts/messages.md): a wait the reader can sit
 * out, or the service's own fault. A search names no object, so a 404 is not
 * "not found", and the query is not data the reader submitted to be read.
 */
type SearchFailure = 'unavailable' | 'slow' | 'failed';

export function searchFailureOf(error: unknown): SearchFailure {
  const failure = classifyFailure(error);
  return failure === 'unavailable' || failure === 'slow' ? failure : 'failed';
}

/** One kind of filter in the phone's second row of chips. */
export interface FilterChipGroup {
  /** Its query parameter, as `toggleFacet` takes it. */
  category: keyof SearchFilters;
  label: string;
  items: NamedFacetCount[];
}

@Component({
  selector: 'app-search',
  standalone: true,
  imports: [
    PageLayoutComponent,
    TileComponent,
    RouterLink,
    SearchBarComponent,
    FormsModule,
    DatePipe,
    MatIcon,
    MatTooltip,
    SearchAnswerComponent,
    BestMatchComponent,
    StateMessageComponent,
  ],
  templateUrl: './search.component.html',
  styleUrl: './search.component.scss',
  host: { '(document:keydown.escape)': 'onEscape($event)' },
})
export class SearchComponent implements OnInit, OnDestroy {
  private icons = inject(IconService);
  private route = inject(ActivatedRoute);
  private head = inject(PageHead);
  private router = inject(Router);
  private searchService = inject(SearchService);
  private siteSearch = inject(SiteSearchService);
  private http = inject(HttpClient);
  // This component keeps its state in plain fields (Records and Maps mutated
  // in place), not signals, so nothing tells Angular when an async callback
  // changes it. Under zones that worked by accident -- zone.js re-checked the
  // whole tree after every completed XHR. Zoneless needs the notification to be
  // explicit, hence markForCheck() at each async boundary below. Converting all
  // ~20 fields to signals would be the idiomatic fix, but that is a rewrite of
  // this component rather than a refactor.
  private cdr = inject(ChangeDetectorRef);
  private askAiRequest = inject(AskAiRequest);
  /**
   * A phone (spec 034, FR-011): the filters are two rows of chips above the
   * results instead of the drawer, and each result a compact row.
   */
  readonly isPhone = inject(PhoneService).isPhone;

  // Optional: the container is drawn only on the no-results form, inside an
  // @if. It was declared `!`, which the query migration read as "required",
  // and a required query throws (NG0951) wherever the form is not shown.
  readonly captchaContainer = viewChild<ElementRef<HTMLDivElement>>('captchaContainer');
  private readonly searchBar = viewChild.required<SearchBarComponent>('searchBar');

  captchaToken: string | null = null;
  private challenge: ChallengeWidget | undefined;
  private challengeSub?: Subscription;
  /** A message is on its way: Send waits for its answer, so it goes once. */
  contactSending = false;

  constructor() {
    // A widget per form: a search that finds nothing again draws a new form,
    // whose container had no challenge when it was drawn only once.
    effect(() => {
      const container = this.captchaContainer()?.nativeElement;
      untracked(() => this.prepareChallenge(container));
    });
  }

  query = '';
  searchSubmitted = false;
  /**
   * The query of the search on show, from the address: empty on the page with
   * nothing searched. `query` can run ahead of it while a new search is on its
   * way; this changes only when the address does.
   */
  private searchedFor = '';
  onQueryInput(newQuery: string): void {
    // The search already on show, asked for again: the address does not
    // change, so the router ignores it and nothing would reopen what this
    // closes -- the sidebar emptied and the prompt sat above the results.
    // (Never true on the empty page: an empty box does not search.)
    if (newQuery.trim() === this.searchedFor.trim()) return;
    this.query = newQuery;
    this.getSuggestions(newQuery);
    this.searchSubmitted = false;
    // This component keeps its state in plain fields, and the app is zoneless,
    // so a write here tells Angular nothing on its own -- see the note at the
    // top of the class. Without this, `searchSubmitted = false` does not close
    // the `@if` that depends on it, and whatever is inside keeps whatever state
    // it had. That is how one query's answer came to sit above another query's
    // results.
    this.cdr.markForCheck();
  }
  suggestedTerms: string[] = [];
  results: ShownResult | null = null;
  /** The gene or protein the query names exactly, on the first page of results (spec 034, FR-012). */
  bestMatch: SearchEntry | undefined;
  facets: FacetResponse | null = null;
  /**
   * The filters the results on show were found with: the address's change at
   * once, and the results only when the next search answers.
   */
  private shownFilters: SearchFilters | null = null;
  /**
   * A signal behind the plain field the rest of the component uses, so that
   * the wait can be timed: loading long enough for a reader to wonder, the page
   * says it is still working.
   */
  private readonly searching = signal(false);
  get loading(): boolean {
    return this.searching();
  }
  set loading(value: boolean) {
    this.searching.set(value);
  }
  readonly stillWaiting = stillWaiting(this.searching);
  /**
   * The search could not be answered: never "no results", and never the report
   * form, which is for what Reactome lacks rather than an outage (research R6).
   */
  failure: SearchFailure | null = null;
  hasNoResults = false;
  formSubmitted = false;
  /** The help-desk message could not be sent; the form stays, with what was written. */
  contactFailed = false;
  /**
   * The form cannot be sent from here: this deployment does not send, or the
   * check that the reader is a person could not be loaded.
   */
  contactUnavailable = false;
  /**
   * Email and message are filled in. Held as a signal set on input: the button
   * read the fields directly, and with nothing to re-check it when they were
   * typed in, solving the captcha first left Send disabled for good.
   */
  readonly contactReady = signal(false);

  currentPage = 0;
  pageSize = 30;
  totalPages = 0;

  filters: SearchFilters = {};

  grouped = true;

  // Filter panel visibility. Defaults to visible on desktop; on narrow
  // screens the user can collapse it via the toggle button.
  // Default to the sidebar being open on wide layouts and collapsed on
  // narrow layouts (kept in sync with the 1024px breakpoint in the
  // component scss — see the .filters-toggle-btn / .facet-sidebar
  // @media (max-width: 1024px) block).
  filtersVisible = typeof window === 'undefined' || window.innerWidth > 1024;

  private readonly filtersToggle = viewChild<ElementRef<HTMLButtonElement>>('filtersToggle');
  private readonly filtersClose = viewChild<ElementRef<HTMLButtonElement>>('filtersClose');

  /** Whether the filters are a drawer over the results (the scss's 1024px). */
  private filtersAreDrawer(): boolean {
    return typeof window !== 'undefined' && window.matchMedia('(max-width: 1024px)').matches;
  }

  toggleFilters() {
    if (this.filtersVisible) {
      this.closeFilters();
      return;
    }
    this.filtersVisible = true;
    // Into the drawer, at its close button, once it is drawn: the drawer
    // covers the page, so the reader's place is in it.
    if (this.filtersAreDrawer()) {
      setTimeout(() => this.filtersClose()?.nativeElement.focus());
    }
  }

  /** Closes the drawer and gives focus back to the button that opened it. */
  closeFilters() {
    this.filtersVisible = false;
    setTimeout(() => this.filtersToggle()?.nativeElement.focus());
  }

  /**
   * Escape closes the drawer; on a wide screen the filters are the page's own
   * column, and stay. Not while typing: Escape in the search box is the box's.
   */
  onEscape(event: Event) {
    if (isTypingTarget(event.target)) return;
    // Not on a phone, which has no drawer: one left open at a wider width is hidden.
    if (this.filtersVisible && this.filtersAreDrawer() && !this.isPhone()) {
      this.closeFilters();
    }
  }

  collapsedFacets: Record<string, boolean> = {};
  collapsedGroups: Record<string, boolean> = {};
  expandedForms: Record<string, boolean> = {};
  groupPages: Record<string, number> = {};
  groupPageSize = 10;
  groupPageEntries: Record<string, SearchEntry[]> = {};
  groupLoading: Record<string, boolean> = {};

  // Site-search hit counts by category, populated from the merged Pages
  // results so the sidebar can offer them as a facet group.
  pageCategoryCounts: NamedFacetCount[] = [];

  // Protein deduplication: all forms grouped by referenceIdentifier
  proteinForms = new Map<string, SearchEntry[]>();
  uniqueProteins: SearchEntry[] = [];
  proteinTotalForms = 0;
  proteinLoading = false;
  /** Some batches of the protein list failed, so it is short of them. */
  proteinsIncomplete = false;
  /** Groups whose last page change failed, and stayed on the page they show. */
  groupPageFailed: Record<string, boolean> = {};
  /** The website's pages could not be searched; only data results are shown. */
  pagesFailed = false;

  private paramsSub?: Subscription;
  private askedHereSub?: Subscription;

  /**
   * The query the reader asked the AI about with the search bar's sparkle, if
   * that is how they came to it. Its answer stays even when the search finds
   * nothing: they asked for it, and the call is paid for.
   */
  answerAskedFor: string | null = null;
  /** The sparkle's request, handed to the answer panel, which starts it once. */
  askNow: AskNow | null = null;

  private askAiFor(query: string): void {
    this.answerAskedFor = query;
    this.askNow = { query };
  }

  /**
   * Facets for the whole database, for the page with nothing searched: its
   * sidebar offers them, as a results page offers its own.
   */
  allFacets: FacetResponse | null = null;
  /** The whole database's facets, on their way. */
  private allFacetsLoading = false;
  /** How often they failed: retried once, on a later visit, then left. */
  private allFacetsFailures = 0;

  /** Nothing searched, by the address: the prompt, and the whole database's facets. */
  get browsing(): boolean {
    return !this.searchedFor;
  }

  /** The facets the sidebar offers. */
  get shownFacets(): FacetResponse | null {
    return this.browsing ? this.allFacets : this.facets;
  }

  /**
   * Loads them once. Every change of the address on the empty page asks --
   * picking a filter is one -- so a request on its way is shared rather than
   * sent again, and a failure is retried once, not on every change.
   */
  private loadAllFacets(): void {
    if (this.allFacets || this.allFacetsLoading || this.allFacetsFailures > 1) return;
    this.allFacetsLoading = true;
    this.searchService.getAllFacets().subscribe({
      next: (facets) => {
        this.allFacetsLoading = false;
        this.allFacets = facets;
        this.cdr.markForCheck();
      },
      error: () => {
        this.allFacetsLoading = false;
        this.allFacetsFailures += 1;
        this.cdr.markForCheck();
      },
    });
  }

  /**
   * Back to nothing searched. The page is reused, so whatever the last search
   * left -- its results, its no-results form, the class that hides the
   * sidebar with it -- would otherwise sit beside the prompt, and a search
   * still running would write into it.
   */
  private clearSearch(): void {
    this.cancelSearchRequests();
    this.searchSubmitted = false;
    this.loading = false;
    this.failure = null;
    this.results = null;
    this.shownFilters = null;
    this.facets = null;
    this.hasNoResults = false;
    this.pagesFailed = false;
    this.pageCategoryCounts = [];
    this.suggestedTerms = [];
    this.totalPages = 0;
  }

  /** Whether the answer panel is on the page. */
  get showsAnswer(): boolean {
    if (!this.query || !this.searchSubmitted) return false;
    // A failed search has no results below to be "ready now"; only the
    // sparkle's own request keeps the answer then.
    return (!this.hasNoResults && !this.failure) || this.answerAskedFor === this.query.trim();
  }

  ngOnInit(): void {
    // The sparkle, about the search already on show: no navigation, so no new
    // parameters; the request comes straight here.
    this.askedHereSub = this.askAiRequest.askedHere.subscribe((query) => {
      if (query !== this.searchedFor.trim()) return;
      this.askAiFor(query);
      this.cdr.markForCheck();
    });
    this.paramsSub = this.route.queryParams.subscribe((params) => {
      // Check query params first, then fall back to query embedded in URL path (e.g. /content/query=kj)
      // the router gives a parameter given twice as a list: its first value is the query
      const given = paramValues(params, 'q');
      let q = (Array.isArray(given) ? given[0] : given) || '';
      if (!q) {
        const pathSegments = this.route.snapshot.url;
        const querySegment = pathSegments.length === 2 ? pathSegments[1] : undefined;
        if (querySegment?.path.startsWith('query=')) {
          q = decodeURIComponent(querySegment.path.substring('query='.length));
        }
      }
      // "TP53 · Search · Reactome"; the route's own "Search · Reactome" without a query
      this.head.set({ title: pageTitle(q, 'Search') });

      this.query = q;
      this.searchedFor = q;
      const pages = paramValues(params, 'page');
      const page = Array.isArray(pages) ? pages[0] : pages;
      this.currentPage = page ? parseInt(page, 10) - 1 : 0;

      this.filters = {
        species: toArray(paramValues(params, 'species')),
        types: toArray(paramValues(params, 'types')),
        compartments: toArray(paramValues(params, 'compartments')),
        keywords: toArray(paramValues(params, 'keywords')),
        pageCategories: toArray(paramValues(params, 'pageCategories')),
      };

      // ?advanced / ?reference / ?site-search URL params from legacy inbound
      // links are accepted silently — the unified search behaves the same
      // regardless. Solr handles boolean / phrase / wildcard syntax natively.

      // Taken now, while the sparkle's navigation activates this page, or
      // never: every other arrival -- a reload, Back, a link -- is a plain one.
      this.answerAskedFor = null;
      this.askNow = null;
      if (this.query && this.askAiRequest.take(this.query)) this.askAiFor(this.query.trim());

      if (this.query) {
        this.searchSubmitted = true;
        this.doSearch();
        this.getSuggestions(this.query);
      } else {
        this.clearSearch();
        this.loadAllFacets();
      }
      this.cdr.markForCheck();
    });
  }

  ngOnDestroy(): void {
    this.paramsSub?.unsubscribe();
    this.askedHereSub?.unsubscribe();
    this.cancelSearchRequests();
    this.prepareChallenge(undefined);
  }

  /** Requests of an earlier search, which must not write into this one. */
  private searchSub?: Subscription;
  private proteinSub?: Subscription;
  private groupPageSubs: Record<string, Subscription> = {};

  private cancelSearchRequests(): void {
    this.searchSub?.unsubscribe();
    this.proteinSub?.unsubscribe();
    this.proteinLoading = false;
    Object.values(this.groupPageSubs).forEach((sub) => sub.unsubscribe());
    this.groupPageSubs = {};
  }

  private getSuggestions(query: string): void {
    if (!query) {
      this.suggestedTerms = [];
      return;
    }
    this.searchService.getSpellCheckTerms(query).subscribe({
      next: (terms) => {
        this.suggestedTerms = terms;
        this.cdr.markForCheck();
      },
      error: () => {
        this.suggestedTerms = [];
        this.cdr.markForCheck();
      },
    });
  }

  /**
   * Readies the help form drawn into `container`, or clears up after the one
   * that has gone. The reader proves they are a person with Turnstile, whose
   * sitekey comes from the route the message goes to: a deployment that cannot
   * send says so there.
   */
  private prepareChallenge(container: HTMLDivElement | undefined): void {
    // Whatever the last form's challenge said does not belong to this one, and
    // its widget must not go on writing into this form's token.
    this.challengeSub?.unsubscribe();
    this.challenge?.remove();
    this.challenge = undefined;
    this.captchaToken = null;
    this.contactUnavailable = false;
    if (!container) return;
    const unavailable = (error: unknown) => {
      console.error('The help form cannot be sent from here', error);
      if (this.captchaContainer()?.nativeElement !== container) return;
      this.contactUnavailable = true;
      this.cdr.markForCheck();
    };
    this.challengeSub = this.http.get<{ sitekey: string }>(CONTACT_ROUTE).subscribe({
      next: ({ sitekey }) =>
        void renderWidget(container, sitekey, (token) => {
          this.captchaToken = token;
          this.cdr.markForCheck();
        }).then((widget) => {
          // Gone already: a later search replaced the form while this loaded.
          if (this.captchaContainer()?.nativeElement !== container) widget.remove();
          else this.challenge = widget;
        }, unavailable),
      error: unavailable,
    });
  }

  /** The no-results message's "Search syntax help": the bar's own table, opened. */
  openSyntaxHelp(): void {
    this.searchBar().openSyntaxHelp();
  }

  /** "Try again" on a failed search: asks again in place, without a reload. */
  retrySearch(): void {
    this.doSearch();
    this.cdr.markForCheck();
  }

  private doSearch(): void {
    this.cancelSearchRequests();
    // The query the results answer: the box may change before they arrive.
    const query = this.query;
    // The first failure of this search's requests, the results' before the
    // filters': what the page says went wrong.
    let failed: SearchFailure | undefined;
    this.loading = true;
    this.failure = null;
    this.hasNoResults = false;
    // A new search shows a new help form, if any.
    this.formSubmitted = false;
    this.contactFailed = false;
    this.contactReady.set(false);
    this.groupLoading = {};

    this.searchSub = forkJoin({
      results: this.searchService
        // Grouped, the first page always: each type pages itself below. A
        // later page of the whole search held only the larger types' rest,
        // each shown again under its heading, the same count beside it (#1273).
        .search(this.query, this.filters, this.grouped ? 0 : this.currentPage, this.pageSize)
        .pipe(
          catchError((err: unknown) => {
            if (!meansNoEntries(err)) failed = searchFailureOf(err);
            return this.handleSearchError(err);
          })
        ),
      facets: this.searchService.getFacets(this.query, this.filters).pipe(
        catchError((err: unknown) => {
          failed ??= searchFailureOf(err);
          return of(null);
        })
      ),
      pages: this.siteSearch.search(this.query).pipe(
        map((hits) => ({ hits, failed: false })),
        catchError(() => of({ hits: [] as SitePageHit[], failed: true }))
      ),
    }).subscribe({
      next: ({ results, facets, pages: { hits: pages, failed: pagesFailed } }) => {
        this.pagesFailed = pagesFailed;
        // If either API call failed, say why
        if (!results || !facets) {
          this.failure = failed ?? 'failed';
          this.results = null;
          this.shownFilters = null;
          this.facets = null;
          this.hasNoResults = false;
        } else {
          // Successful API response - check if we have results
          const answer = results as SearchResult;
          const res: ShownResult = {
            ...answer,
            results: answer.results.map((group) => ({
              ...group,
              entries: group.entries ?? [],
              typeName: group.typeName ?? '',
            })),
          };
          // Solr's true total across the whole result set; per-group
          // pagination chops each `group.entries` down to ~30, so we
          // must NOT recompute this from entries.length later.
          const biologyTotal = res.numberOfMatches;
          const hasNonDeleted = res.results.some((group) => group.entries.some((e) => !e.deleted));
          res.results = res.results
            .map((group) => {
              const entries = hasNonDeleted
                ? group.entries.filter((e) => !e.deleted)
                : group.entries;

              return {
                ...group,
                entries,
                entriesCount: entries.length,
              };
            })
            .filter((group) => group.entries.length > 0);
          // Build the Pages facet counts from the raw site-search hits so
          // the sidebar shows the full set of categories even when one is
          // currently selected (matches how Species / Types behave).
          const countMap = new Map<string, number>();
          for (const p of pages) {
            countMap.set(p.category, (countMap.get(p.category) || 0) + 1);
          }
          this.pageCategoryCounts = Array.from(countMap.entries())
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count);

          // Apply the user's Pages category filter (if any) before injecting
          // the Pages group into the results. When a Pages category is
          // selected, drop the biology groups entirely so the user only sees
          // the page hits they asked for.
          const selectedCats = this.filters.pageCategories || [];
          const biologyFilterActive = !!(
            this.filters.species?.length ||
            this.filters.types?.length ||
            this.filters.compartments?.length ||
            this.filters.keywords?.length
          );
          // Pages have no biology metadata, so any biology facet selection
          // means the user is narrowing to biology results — drop Pages.
          // Conversely, a Pages-category selection means the user is
          // narrowing to documentation — drop biology groups.
          const visiblePages = biologyFilterActive
            ? []
            : selectedCats.length
              ? pages.filter((p) => selectedCats.includes(p.category))
              : pages;
          if (selectedCats.length) {
            res.results = [];
          }

          // Append site-search hits as a "Pages" group at the bottom so
          // documentation/news/blog hits show up alongside biology entities.
          if (visiblePages.length) {
            const pageEntries = visiblePages.map(
              (p) =>
                ({
                  dbId: -p.id,
                  id: p.url,
                  stId: p.url,
                  name: p.title,
                  referenceName: p.title,
                  exactType: 'Pages',
                  type: 'Pages',
                  species: [],
                  compartmentNames: [],
                  summation: p.excerpt,
                  pageCategory: p.category,
                  pageUrl: p.url,
                  pageExcerpt: p.excerpt,
                }) as unknown as SearchEntry
            );
            res.results = [
              ...res.results,
              {
                typeName: 'Pages',
                entries: pageEntries,
                entriesCount: pageEntries.length,
              } as ShownGroup,
            ];
          }
          // Keep Solr's biology total; add Pages count (when shown); zero
          // out biology when the user selected a Pages-only filter.
          res.numberOfMatches = (selectedCats.length ? 0 : biologyTotal) + visiblePages.length;
          this.results = res;
          this.bestMatch = this.currentPage === 0 ? bestMatchOf(query, res.results) : undefined;
          this.shownFilters = this.filters;
          this.facets = facets;
          this.totalPages = this.totalPages = Math.max(
            ...results.results.map((group) => Math.ceil((group.entriesCount || 0) / this.pageSize)),
            0
          );
          this.hasNoResults = ((results as SearchResult).numberOfMatches || 0) === 0;
          this.failure = null;

          // Reset per-group pagination state
          this.groupPages = {};
          this.groupPageEntries = {};
          this.groupLoading = {};
          this.groupPageFailed = {};
          this.expandedForms = {};

          // If there's a Protein group, fetch ALL protein entries for deduplication
          const proteinGroup = this.results.results.find((g) => g.typeName === 'Protein');
          if (proteinGroup && proteinGroup.entriesCount > 0) {
            this.fetchAllProteins(proteinGroup.entriesCount);
          } else {
            this.proteinForms = new Map();
            this.uniqueProteins = [];
            this.proteinTotalForms = 0;
          }
        }
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: (err) => {
        console.error('Search error:', err);
        this.failure = searchFailureOf(err);
        this.hasNoResults = false;
        this.results = null;
        this.shownFilters = null;
        this.facets = null;
        this.loading = false;
        this.cdr.markForCheck();
      },
    });
  }

  private handleSearchError(err: unknown): Observable<SearchResult | null> {
    // Check if this is a 404 with "No entries found" message
    if (meansNoEntries(err)) {
      // Return empty results instead of throwing error
      return of({
        results: [],
        rowCount: 0,
        numberOfGroups: 0,
        numberOfMatches: 0,
      });
    }
    // For other errors, return null
    return of(null);
  }

  private fetchAllProteins(totalCount: number): void {
    this.proteinLoading = true;
    this.proteinsIncomplete = false;
    this.proteinForms = new Map();
    this.uniqueProteins = [];
    this.proteinTotalForms = 0;

    const batchSize = 500;
    const proteinFilters = { ...this.filters, types: ['Protein'] };

    const batchRequests: Observable<SearchResult | null>[] = [];
    for (let offset = 0; offset < totalCount; offset += batchSize) {
      const batchPage = Math.floor(offset / batchSize);
      batchRequests.push(
        this.searchService
          .search(this.query, proteinFilters, batchPage, batchSize)
          .pipe(catchError((err) => this.handleSearchError(err)))
      );
    }

    this.proteinSub = forkJoin(batchRequests).subscribe((results) => {
      // null is a batch that failed, rather than one that found nothing.
      this.proteinsIncomplete = results.some((result) => result === null);
      const allProteins: SearchEntry[] = [];
      for (const result of results) {
        if (!result?.results.length) continue;
        const group = result.results.find((g) => g.typeName === 'Protein');
        if (group) allProteins.push(...(group.entries ?? []));
      }

      // Group by referenceIdentifier, else the entry's own id (its stId, or
      // its dbId when it has none, so never empty).
      const formsMap = new Map<string, SearchEntry[]>();
      const representativeMap = new Map<string, SearchEntry>();

      for (const entry of allProteins) {
        const key = entry.referenceIdentifier || entry.id;
        const forms = formsMap.get(key);
        if (forms) forms.push(entry);
        else {
          formsMap.set(key, [entry]);
          representativeMap.set(key, entry);
        }
      }

      this.proteinForms = formsMap;
      this.uniqueProteins = [...representativeMap.values()];
      this.proteinTotalForms = allProteins.length;
      this.proteinLoading = false;
      this.cdr.markForCheck();
    });
  }

  toggleForms(entry: SearchEntry): void {
    const key = entry.referenceIdentifier || entry.id;
    this.expandedForms[key] = !this.expandedForms[key];
  }

  getProteinForms(entry: SearchEntry): SearchEntry[] {
    const key = entry.referenceIdentifier || entry.id;
    return this.proteinForms.get(key) || [];
  }

  getProteinFormCount(entry: SearchEntry): number {
    return this.getProteinForms(entry).length;
  }

  isFormsExpanded(entry: SearchEntry): boolean {
    const key = entry.referenceIdentifier || entry.id;
    return !!this.expandedForms[key];
  }

  // Resolve the Reactome subject icon (Protein, Pathway, Complex, …) for a
  // search result so the row renders the same SVG icon as the pathway-browser
  // search.
  getSubjectIcon(entry: SearchEntry): SubjectIcon {
    return getSubjectIcon(entry.exactType || entry.type);
  }

  iconSvgUrl(entry: SearchEntry): string | null {
    // `id` is the stId, never highlighted: a search for the id itself wraps
    // `stId` in markup.
    return this.icons.iconUrl(entry.id);
  }

  /**
   * Not every search hit that looks like an icon has an SVG behind it, and a
   * broken image box next to a result reads as a broken page. Hide the image
   * and let the rest of the result stand on its own.
   *
   * The template has always called this; until strictTemplates was switched on
   * nothing noticed that it did not exist, so a failed icon load threw instead.
   */
  onImgError(event: Event): void {
    const img = event.target as HTMLImageElement | null;
    if (img) img.style.display = 'none';
  }

  get allEntries(): SearchEntry[] {
    if (!this.results?.results) return [];
    return this.results.results.flatMap((g) => this.filterDeletedEntries(g.entries));
  }

  toggleFacet(category: string, value: string): void {
    const key = category as keyof SearchFilters;
    const current = this.filters[key] || [];
    const index = current.indexOf(value);

    if (index >= 0) {
      current.splice(index, 1);
    } else {
      current.push(value);
    }

    this.updateQueryParams({
      [category]: current.length ? current : null,
      page: null,
    });
  }

  isFacetSelected(category: string, value: string): boolean {
    const current = this.filters[category as keyof SearchFilters] || [];
    return current.includes(value);
  }

  goToPage(page: number): void {
    if (page < 0 || page >= this.totalPages) return;
    this.updateQueryParams({ page: page > 0 ? (page + 1).toString() : null });
  }

  toggleFacetSection(section: string): void {
    this.collapsedFacets[section] = !this.collapsedFacets[section];
  }

  toggleGroup(group: string): void {
    this.collapsedGroups[group] = !this.collapsedGroups[group];
  }

  collapseAllGroups(): void {
    for (const group of this.results?.results || []) {
      this.collapsedGroups[group.typeName] = true;
    }
  }

  expandAllGroups(): void {
    for (const group of this.results?.results || []) {
      this.collapsedGroups[group.typeName] = false;
    }
  }

  allGroupsCollapsed(): boolean {
    const groups = this.results?.results || [];
    if (!groups.length) return false;
    return groups.every((g) => this.collapsedGroups[g.typeName]);
  }

  // toggleAdvancedMode(): void {
  //   this.advancedMode = !this.advancedMode;
  // }

  private filterDeletedEntries(entries: SearchEntry[]): SearchEntry[] {
    if (!entries.length) return [];

    const nonDeleted = entries.filter((e) => !e.deleted);
    if (nonDeleted.length > 0) {
      return nonDeleted;
    }

    return entries;
  }

  private updateQueryParams(params: Record<string, string | string[] | null>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: params,
      queryParamsHandling: 'merge',
    });
  }

  /** The counts that can be shown and chosen: an unnamed one cannot. */
  getFacetItems(facet: Facet | undefined): NamedFacetCount[] {
    if (!facet) return [];
    return [...(facet.selected || []), ...(facet.available || [])].filter(
      (item): item is NamedFacetCount => !!item.name
    );
  }

  /**
   * The phone's chips are drawn: whenever there are facets to offer. Without
   * them (no results, an error) the row of chosen filters stays, so each can
   * still be taken off.
   */
  get showsChips(): boolean {
    return this.isPhone() && !this.hasNoResults && !!this.shownFacets;
  }

  /** The phone's first row: a chip per type, with its count. */
  get typeChips(): NamedFacetCount[] {
    return this.getFacetItems(this.shownFacets?.typeFacet);
  }

  /**
   * "All"'s count: the matches the page would show with no type chosen, under
   * the other filters -- the website's pages among them, which are no type.
   *
   * With no type chosen that is the search's own total. With one chosen, the
   * types' counts still give the entries of every type: the content service
   * counts each type without the type filter (Solr's tagged filter), and each
   * entry has one type. The pages are added as the search adds them: none
   * under another biology filter, only the chosen categories' under a Pages
   * filter, which leaves out the entries. With nothing searched, the whole
   * database's types.
   */
  get allTypesCount(): number {
    const everyType = [
      ...(this.shownFacets?.typeFacet?.selected ?? []),
      ...(this.shownFacets?.typeFacet?.available ?? []),
    ].reduce((sum, item) => sum + item.count, 0);
    if (this.browsing || !this.results) return everyType;
    // Read by the filters of the results on show, until the next answer.
    const filters = this.shownFilters ?? this.filters;
    if (!filters.types?.length) return this.results.numberOfMatches;
    const { species, compartments, keywords, pageCategories = [] } = filters;
    const otherBiologyFilter = !!(species?.length || compartments?.length || keywords?.length);
    const pages = otherBiologyFilter
      ? 0
      : this.pageCategoryCounts
          .filter((item) => !pageCategories.length || pageCategories.includes(item.name))
          .reduce((sum, item) => sum + item.count, 0);
    return (pageCategories.length ? 0 : everyType) + pages;
  }

  /** The phone's second row: every other filter, in the order the sidebar has them. */
  get filterChipGroups(): FilterChipGroup[] {
    const facets = this.shownFacets;
    const groups: FilterChipGroup[] = [
      { category: 'species', label: 'Species', items: this.getFacetItems(facets?.speciesFacet) },
      {
        category: 'compartments',
        label: 'Compartments',
        items: this.getFacetItems(facets?.compartmentFacet),
      },
      { category: 'pageCategories', label: 'Pages', items: this.pageCategoryCounts },
      { category: 'keywords', label: 'Keywords', items: this.getFacetItems(facets?.keywordFacet) },
    ];
    return groups.filter((group) => group.items.length);
  }

  /** Drops every value of one filter: the type row's "All". */
  clearFacet(category: keyof SearchFilters): void {
    this.updateQueryParams({ [category]: null, page: null });
  }

  getActiveFilters(): { category: string; label: string; value: string }[] {
    const active: { category: string; label: string; value: string }[] = [];
    const labels: Record<string, string> = {
      species: 'Species',
      types: 'Type',
      compartments: 'Compartment',
      keywords: 'Keyword',
      pageCategories: 'Pages',
    };
    for (const [key, values] of Object.entries(this.filters)) {
      if (values.length) {
        for (const v of values) {
          active.push({ category: key, label: labels[key] || key, value: v });
        }
      }
    }
    return active;
  }

  getDetailLink(entry: SearchEntry): string {
    // Site-search hits carry their own absolute URL into pageUrl.
    if (entry.exactType === 'Pages') {
      return 'pageUrl' in entry && typeof entry.pageUrl === 'string' && entry.pageUrl
        ? entry.pageUrl
        : '/';
    }
    // Search aggregates by reference entity (one TP53, its forms collapsed
    // under it), so an entry links to its reference id where it has one.
    const id = entry.id || entry.stId;
    if (entry.exactType === 'Interactor') return '/content/detail/interactor/' + id;
    if (entry.exactType === 'Icon') return '/content/detail/icon/' + id;
    // A person's own page, with their ORCID sign-in and claims, not the general one.
    if (entry.exactType === 'Person') return '/content/detail/person/' + id;
    return '/content/detail/' + id;
  }

  getReferencePageNumbers(): (number | '...')[] {
    return this.buildPageNumbers(this.currentPage, this.totalPages);
  }

  private buildPageNumbers(current: number, total: number): (number | '...')[] {
    if (total <= 7) {
      return Array.from({ length: total }, (_, i) => i);
    }

    const pages: (number | '...')[] = [0];

    if (current > 2) {
      pages.push('...');
    }

    const start = Math.max(1, current - 1);
    const end = Math.min(total - 2, current + 1);
    for (let i = start; i <= end; i++) {
      pages.push(i);
    }

    if (current < total - 3) {
      pages.push('...');
    }

    pages.push(total - 1);
    return pages;
  }

  // Per-group pagination
  getGroupPage(group: ShownGroup): number {
    return this.groupPages[group.typeName] || 0;
  }

  getGroupTotalPages(group: ShownGroup): number {
    if (group.typeName === 'Protein') {
      return Math.ceil(this.uniqueProteins.length / this.groupPageSize) || 1;
    }
    return Math.ceil(group.entriesCount / this.groupPageSize);
  }

  getGroupPageEntries(group: ShownGroup): SearchEntry[] {
    if (group.typeName === 'Protein') {
      // While still loading all proteins, show nothing (loading message is displayed)
      if (this.proteinLoading) return [];
      const page = this.groupPages['Protein'] || 0;
      const start = page * this.groupPageSize;
      return this.uniqueProteins.slice(start, start + this.groupPageSize);
    }
    if (group.typeName === 'Pages') {
      const start = (this.groupPages['Pages'] || 0) * this.groupPageSize;
      return group.entries.slice(start, start + this.groupPageSize);
    }
    return this.groupPageEntries[group.typeName] || group.entries.slice(0, this.groupPageSize);
  }

  goToGroupPage(group: ShownGroup, page: number): void {
    const total = this.getGroupTotalPages(group);
    if (page < 0 || page >= total) return;

    // Protein and Pages groups are paginated client-side — no server call
    // needed, and Pages are not in the search service to be asked for.
    if (group.typeName === 'Protein' || group.typeName === 'Pages') {
      this.groupPages[group.typeName] = page;
      return;
    }

    // Only the last page asked for may answer.
    this.groupPageSubs[group.typeName]?.unsubscribe();
    this.groupLoading[group.typeName] = true;
    this.groupPageSubs[group.typeName] = this.searchService
      .search(this.query, { ...this.filters, types: [group.typeName] }, page, this.groupPageSize)
      .pipe(catchError((err) => this.handleSearchError(err)))
      .subscribe((result) => {
        this.groupLoading[group.typeName] = false;
        // Failed, or empty although the count said otherwise: the page number
        // stays on the entries still shown.
        const entries = result?.results[0]?.entries;
        this.groupPageFailed[group.typeName] = !entries?.length;
        if (!entries?.length) {
          this.cdr.markForCheck();
          return;
        }
        // The number moves with the entries, not ahead of them.
        this.groupPages[group.typeName] = page;
        this.groupPageEntries[group.typeName] = entries;
        this.cdr.markForCheck();
      });
  }

  getGroupPageNumbers(group: ShownGroup): (number | '...')[] {
    return this.buildPageNumbers(this.getGroupPage(group), this.getGroupTotalPages(group));
  }

  submitContactForm(event: Event): void {
    event.preventDefault();
    event.stopPropagation();

    if (!this.captchaToken || this.contactSending) {
      return;
    }

    const form = new FormData(event.target as HTMLFormElement);
    const field = (name: string) => String(form.get(name) ?? '');
    const message = {
      contactName: field('contactName'),
      mailAddress: field('mailAddress'),
      subject: field('subject'),
      message: field('message'),
      token: this.captchaToken,
    };

    this.contactFailed = false;
    this.contactSending = true;
    // A token is good for one try; this one is spent whatever the answer.
    this.captchaToken = null;
    this.http.post(CONTACT_ROUTE, message).subscribe({
      next: () => {
        this.contactSending = false;
        this.formSubmitted = true;
        this.cdr.markForCheck();
      },
      error: (err) => {
        this.contactSending = false;
        console.error('Error submitting contact form:', err);
        // Not sent, so not thanked for: the form stays, with what was written,
        // and a fresh challenge, as a token is good for one try.
        this.contactFailed = true;
        this.challenge?.reset();
        this.cdr.markForCheck();
      },
    });
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** A query parameter's values as the router gives them: one, several (given more than once), or none. */
function paramValues(params: Params, key: string): string | string[] | undefined {
  const value: unknown = params[key];
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  return undefined;
}

/** The content service's 404 for a search with no results: its first message says so. */
/** The search service's 404 for a query that matched nothing: an answer, not a failure. */
function meansNoEntries(err: unknown): boolean {
  return isRecord(err) && err['status'] === 404 && saysNoEntries(err['error']);
}

function saysNoEntries(body: unknown): boolean {
  const messages = isRecord(body) ? body['messages'] : undefined;
  const first: unknown = Array.isArray(messages) ? messages[0] : undefined;
  return typeof first === 'string' && first.includes('No entries found');
}

function toArray(value: string | string[] | undefined): string[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}
