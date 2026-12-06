import {
  ChangeDetectorRef,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
  WritableSignal,
} from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { FormsModule } from '@angular/forms';
import { rxResource, toObservable } from '@angular/core/rxjs-interop';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { CONTENT_SERVICE } from '../../../environments/environment';
import {
  BehaviorSubject,
  catchError,
  map,
  throwError,
  Observable,
  of,
  Subscription,
  switchMap,
  take,
  tap,
} from 'rxjs';
import { SpeciesService } from '../../services/species.service';
import { UrlStateService } from '../../services/url-state.service';
import { CollectionViewer, DataSource } from '@angular/cdk/collections';
import {
  CdkFixedSizeVirtualScroll,
  CdkVirtualForOf,
  CdkVirtualScrollViewport,
} from '@angular/cdk/scrolling';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { IconService } from '../../services/icon.service';
import { MatTooltip } from '@angular/material/tooltip';
import { MatCheckbox } from '@angular/material/checkbox';
import { FlagButtonComponent } from '../../details/common/flag-button/flag-button.component';
import { ShadowScrollComponent } from '../../shared/shadow-scroll/shadow-scroll.component';
import { RevealDirective } from '../../utils/reveal.directive';
import { fieldByName } from '../../services/utils';
import Entry = Search.Entry;
import * as Search from '../../model/search.model';
import { asksForCloseMatches, CLOSE_MATCH_ROWS, closeNameMatches } from './close-matches';

const MIN_SUGGEST_LENGTH = 2;
const AVAILABLE_IN_HEIGHT = 20;

type Scope = 'local' | 'global';

@Component({
  selector: 'cr-search',
  imports: [
    MatIconButton,
    MatIcon,
    FormsModule,
    CdkVirtualScrollViewport,
    CdkFixedSizeVirtualScroll,
    CdkVirtualForOf,
    MatProgressSpinner,
    MatTooltip,
    MatCheckbox,
    FlagButtonComponent,
    ShadowScrollComponent,
    RevealDirective,
  ],
  templateUrl: './search.component.html',
  styleUrl: './search.component.scss',
})
export class SearchComponent {
  private http: HttpClient = inject(HttpClient);
  private species: SpeciesService = inject(SpeciesService);
  public state: UrlStateService = inject(UrlStateService);
  public icons: IconService = inject(IconService);
  private cdr: ChangeDetectorRef = inject(ChangeDetectorRef);

  readonly searchText = signal('');

  /**
   * A result chosen: one in the current pathway, now selected in its diagram,
   * or a pathway to see one in. The phone's drawer closes on it (spec 034,
   * T025); a result found elsewhere first lists its pathways, and leaves it open.
   */
  readonly chosen = output<void>();
  readonly hasFocus = signal<boolean>(false);

  readonly inputBox = viewChild.required<ElementRef<HTMLDivElement>>('inputBox');
  readonly query = viewChild.required<ElementRef<HTMLInputElement>>('query');

  suggestions = rxResource({
    params: this.searchText,
    stream: (params) =>
      params.params.length >= MIN_SUGGEST_LENGTH
        ? this.http.get<string[]>(`${CONTENT_SERVICE}/search/suggest`, {
            params: { query: params.params },
          })
        : of([]),
  });

  readonly suggestionResults = linkedSignal<
    { value: string[] | undefined; loading: boolean },
    string[]
  >({
    source: () => ({ value: this.suggestions.value(), loading: this.suggestions.isLoading() }),
    computation: (source, previous) => (source.loading ? previous?.value : source.value) || [],
  });

  // Back to no suggestion whenever the suggestions change.
  readonly suggestionIndex: WritableSignal<number> = linkedSignal({
    source: this.suggestionResults,
    computation: () => -1,
  });
  readonly currentSuggest = computed(() =>
    suggestPreview(this.searchText(), this.suggestionResults(), this.suggestionIndex())
  );

  readonly resultsScroll = viewChild<CdkVirtualScrollViewport>('resultScroll');
  readonly resultPathways = viewChild<ShadowScrollComponent>('resultPathways');

  readonly localHasNoResult = signal<boolean>(false);
  readonly globalHasNoResult = signal<boolean>(false);
  readonly searchErrorMessage = signal<string>('');
  readonly searchedNoResult = computed(() => this.localHasNoResult() && this.globalHasNoResult());

  /**
   * What could not be searched at all, said as such, or empty when nothing failed.
   *
   * Only a failure that left a scope with nothing: a failed later page is told
   * apart below the results. A failed search of the current pathway also hides
   * its tab, so it is named even while the other scope's results show.
   */
  readonly searchFailed = computed(() => {
    const local =
      this.scopes.local.failed() && !this.scopes.local.found() && !!this.state.pathwayId();
    const global = this.scopes.global.failed() && !this.scopes.global.found();
    if (local && global) return "Couldn't search right now.";
    // The other scope's answer is said too, when it was "nothing".
    if (global && this.localHasNoResult())
      return "Nothing was found in the current pathway, and couldn't search all pathways.";
    if (global) return "Couldn't search all pathways.";
    if (local && this.globalHasNoResult())
      return "Nothing was found in any pathway, and couldn't search the current pathway.";
    if (local) return "Couldn't search the current pathway.";
    return '';
  });

  constructor() {
    effect(() => {
      const diagram = this.diagram();
      if (diagram) this.searchParams.update((params) => params && { ...params, diagram });
    });
    effect(() => {
      // Read to subscribe: the effect re-runs when the results panel is resized or replaced.
      this.resultHeight();
      this.resultsScroll();
      setTimeout(() => this.resultsScroll()?.checkViewportSize(), 500); // After opening animation
    });
    effect(() => {
      if (!this.state.pathwayId()) this.currentScopeName.set('global');
    });
    effect(() => {
      const loading = this.scopes.local.isLoading();
      const local = this.scopes.local.found();
      const global = this.scopes.global.found();
      if (!loading && local === 0 && global !== 0) this.currentScopeName.set('global');
    });
    effect(() => {
      const [active, inactive] =
        this.currentScopeName() === 'global'
          ? [this.scopes.global, this.scopes.local]
          : [this.scopes.local, this.scopes.global];
      active.active = true;
      inactive.active = false;
    });
    effect(() => {
      const pathways = this.selectedResultPathwaysStable();
      const only = pathways.length === 1 ? pathways[0] : undefined;
      if (only) this.selectAndSetPathway(only.stId);
    });

    effect(() => {
      // The selected pathway brings itself into view -- see RevealDirective in
      // the template. This only has to tell the scroller to redraw the shadows
      // that say there is more above or below.
      if (this.selectedResultPathwaysStable().length > 1)
        setTimeout(() => this.resultPathways()?.updateShadows(), 600);
    });
  }

  nextSuggest(event?: Event) {
    const length = this.suggestionResults().length - 1;
    this.suggestionIndex.update((i) => (i + 1 <= length ? i + 1 : length));
    event?.preventDefault();
  }

  previousSuggest(event?: Event) {
    this.suggestionIndex.update((i) => (i > 0 ? i - 1 : 0));
    event?.preventDefault();
  }

  search(searchText?: string, event?: Event) {
    searchText = searchText || this.searchText();
    this.query().nativeElement.blur();
    this.hasFocus.set(false);
    this.cdr.detectChanges(); // Close suggestions immediately; zone coalescing defers the normal CD tick
    this.searchText.set(searchText);
    if (event) event.preventDefault();
    this.collapsed.set('opened');
    this.typeFilter.set([]);
    this.selectedResult.set(undefined);
    this.localHasNoResult.set(false);
    this.globalHasNoResult.set(false);
    this.searchErrorMessage.set('');
    this.searchParams.set({
      query: searchText,
      diagram: this.state.pathwayId() || '',
      species: this.species.currentSpecies().displayName,
    });
  }

  clear($event: Event) {
    this.searchText.set('');
    this.searchParams.set(undefined);
    this.hasFocus.set(false);
    this.localHasNoResult.set(false);
    this.globalHasNoResult.set(false);
    this.searchErrorMessage.set('');
    $event.preventDefault();
    $event.stopPropagation();
  }

  focusIn($event: FocusEvent, query: HTMLInputElement) {
    if ($event.target === query) this.hasFocus.set(true);
  }

  focusOut($event: FocusEvent) {
    if (!this.inputBox().nativeElement.contains($event.relatedTarget as Node))
      this.hasFocus.set(false);
  }

  readonly typeFilter = signal<string[]>([]);
  diagram = this.state.pathwayId;
  readonly searchParams = signal<Search.Params | undefined>(undefined);
  searchParams$ = toObservable(this.searchParams);

  readonly currentScopeName = signal<Scope>('local');

  scopes: Record<Scope, SearchDataSource> = {
    local: new SearchDataSource(
      this.searchParams$,
      (page, pageSize, params) => {
        if (params.diagram && params.query.length === 0) {
          this.localHasNoResult.set(false);
          return of(Search.EMPTY_RESULTS);
        }
        return this.http
          .get<Search.Result>(`${CONTENT_SERVICE}/search/diagram/${params.diagram}`, {
            // The diagram is the path; neither it nor the species is a parameter
            // here, and either would keep the answer out of the edge cache
            // (spec 011).
            params: {
              ...withoutKeys(params, 'diagram', 'species'),
              start: page * pageSize,
              rows: pageSize,
              includeInteractors: false,
              scope: 'REFERENCE_ENTITY',
            } as Search.Paginated<Search.Params>,
          })
          .pipe(
            catchError((error: HttpErrorResponse) => {
              return this.handleSearchError('local', error);
            }),
            tap((result) => {
              this.setNoSearchResult('local', result);
            })
          );
      },
      (params) =>
        params.diagram
          ? this.closeMatches(`${CONTENT_SERVICE}/search/diagram/${params.diagram}`, params, false)
          : of([])
    ),
    global: new SearchDataSource(
      this.searchParams$,
      (page, pageSize, params) => {
        if (params.query.length === 0) {
          this.globalHasNoResult.set(false);
          return of(Search.EMPTY_RESULTS);
        }
        return this.http
          .get<Search.Result>(`${CONTENT_SERVICE}/search/fireworks`, {
            params: {
              ...withoutKeys(params, 'diagram'),
              start: page * pageSize,
              rows: pageSize,
              includeInteractors: false,
              scope: 'REFERENCE_ENTITY',
            } as Search.Paginated<Search.Params>,
          })
          .pipe(
            catchError((error: HttpErrorResponse) => {
              return this.handleSearchError('global', error);
            }),
            tap((result) => {
              this.setNoSearchResult('global', result);
            })
          );
      },
      (params) => this.closeMatches(`${CONTENT_SERVICE}/search/fireworks`, params, true)
    ),
  };

  readonly currentScope = computed(() => this.scopes[this.currentScopeName()]);

  /**
   * The entities named as the query is, which the grouped list leaves out (see
   * closeNameMatches): a second, narrow request, made only for a query long
   * enough to name one. The diagram's search takes no species (spec 011).
   */
  private closeMatches(
    url: string,
    params: Search.Params,
    bySpecies: boolean
  ): Observable<Search.Entry[]> {
    if (!asksForCloseMatches(params.query)) return of([]);
    const request: Record<string, string | number | boolean | readonly string[]> = {
      query: params.query,
      ...(bySpecies && params.species ? { species: params.species } : {}),
      ...(params.types?.length ? { types: params.types } : {}),
      start: 0,
      rows: CLOSE_MATCH_ROWS,
      includeInteractors: false,
      scope: 'PHYSICAL_ENTITY',
    };
    return this.http.get<Search.Result>(url, { params: request }).pipe(
      map((result) => closeNameMatches(params.query, result.entries ?? [])),
      // A 404 is "none"; and any failure only leaves the list as it was.
      catchError(() => of([]))
    );
  }

  readonly resultHeight = computed(() => {
    const [scope] = [
      this.currentScopeName(),
      this.scopes.local.found(),
      this.scopes.global.found(),
    ];
    return Math.min(this.scopes[scope].found(), 10) * this.entryHeight();
  });

  readonly resultPathwaysHeight = computed(
    () =>
      AVAILABLE_IN_HEIGHT +
      Math.min(this.selectedResultPathwaysStable().length, 10) * this.entryHeight()
  );

  readonly selectedResult = signal<Search.Entry | undefined>(undefined);
  readonly selectedResultId = computed(() => this.selectedResult()?.dbId);
  selectedResultPathways = rxResource({
    params: this.selectedResultId,
    stream: ({ params }) =>
      this.http.get<Search.PathwayOf[]>(`${CONTENT_SERVICE}/search/pathways/of/${params}`, {
        params: {
          includeInteractors: false,
          directlyInDiagram: true,
          species: this.species.currentSpecies().displayName,
          fields: ['DB_ID', 'ST_ID', 'NAME', 'HAS_EHLD'],
        },
      }),
  });

  readonly selectedResultPathwaysStable = linkedSignal<
    { results: Search.PathwayOf[] | undefined; loading: boolean },
    Search.PathwayOf[]
  >({
    source: () => ({
      results: this.selectedResultPathways.value(),
      loading: this.selectedResultPathways.isLoading(),
    }),
    computation: ({ results, loading }, previous) => (loading ? previous?.value : results) || [],
  });

  selectAndSetPathway(pathwayId: string) {
    this.state.select.set(this.selectedResult()?.stId || null);
    this.state.pathwayId.set(pathwayId);
    this.chosen.emit();
  }

  readonly entryHeight = input(24);
  trackEntry = (index: number, value: Search.Entry | undefined) => value?.dbId || index;

  toggleTypeFacet(name: string) {
    this.typeFilter.update((filter) =>
      filter.includes(name) ? filter.filter((f) => f !== name) : [...filter, name]
    );
    this.searchParams.update((params) =>
      params ? { ...params, types: this.typeFilter() } : undefined
    );
  }

  readonly collapsed = signal<'collapsed' | 'opened'>('opened');

  toggleCollapse() {
    this.collapsed.update((c) => (c === 'collapsed' ? 'opened' : 'collapsed'));
  }

  toggleSelection(entry: Entry | undefined) {
    if (entry) this.selectedResult.update((current) => (current === entry ? undefined : entry));
    this.state.select.set(this.selectedResult()?.stId || null);
    if (this.selectedResult() && this.currentScopeName() === 'local') this.chosen.emit();
  }

  handleSearchError(scope: Scope, error: HttpErrorResponse) {
    if (error.status === 404) {
      const message = noEntriesMessage(error.error);
      this.searchErrorMessage.set(message);

      if (scope === 'local') this.localHasNoResult.set(true);
      if (scope === 'global') this.globalHasNoResult.set(true);
      return of(Search.EMPTY_RESULTS);
    }
    // Anything else is a failure, not an empty answer: the data source says so.
    if (scope === 'local') this.localHasNoResult.set(false);
    if (scope === 'global') this.globalHasNoResult.set(false);
    return throwError(() => error);
  }

  setNoSearchResult(scope: Scope, results: Search.Result) {
    if (results.found > 0) {
      if (scope === 'local') this.localHasNoResult.set(false);
      if (scope === 'global') this.globalHasNoResult.set(false);
      this.searchErrorMessage.set('');
    }
  }
}

// TODO find a way to avoid the break in scroll when loading a new page
export class SearchDataSource extends DataSource<Search.Entry | undefined> {
  private readonly _result = signal<Search.Result | undefined>(undefined);
  // A count Solr gives under no name is written without one: nothing to show
  // or filter by, as on the site's search page.
  readonly facets = computed(() =>
    (this._result()?.facets || []).filter(
      (facet): facet is Search.Facet & { name: string } => !!facet.name
    )
  );
  /**
   * Entries shown before the search's own pages, all at once: the close name
   * matches its scope leaves out.
   */
  private leading: Search.Entry[] = [];
  private readonly leadingCount = signal(0);
  private leadingRequest = new Subscription();
  readonly found = computed(() => (this._result()?.found || 0) + this.leadingCount());
  readonly isLoading = signal<boolean>(false);
  /** Pages that could not be loaded, until asked for again. */
  private readonly failedPages = signal<ReadonlySet<number>>(new Set());
  /** Some page could not be loaded: what is shown is short of what there is. */
  readonly failed = computed(() => this.failedPages().size > 0);
  /** Bumped by every new search: answers to an earlier one are dropped. */
  private generation = 0;
  pageSize = 30;
  private fetchedPages = new Set<number>();
  private cachedEntries: (Search.Entry | undefined)[] = [];
  private dataStream = new BehaviorSubject<(Search.Entry | undefined)[]>(this.cachedEntries);
  private subscription = new Subscription();
  private viewerToSubscription = new Map<CollectionViewer, Subscription>();
  active = false;

  constructor(
    private param$: Observable<Search.Params | undefined>,
    private fetcher: (
      page: number,
      pageSize: number,
      params: Search.Params
    ) => Observable<Search.Result>,
    private leadingFetcher?: (params: Search.Params) => Observable<Search.Entry[]>
  ) {
    super();
    param$.subscribe(() => this.clear());
  }

  clear(): void {
    this.generation++;
    this.failedPages.set(new Set());
    this.cachedEntries.splice(0, this.cachedEntries.length);
    this.fetchedPages.clear();
    this.fetchLeading();
    this.fetchPage(0);
  }

  /** Abandons the last search's leading entries, asked for or arrived, and asks for this one's. */
  private fetchLeading() {
    this.leadingRequest.unsubscribe();
    if (this.leading.length) {
      this.leading = [];
      this.leadingCount.set(0);
      this.emit();
    }
    const fetcher = this.leadingFetcher;
    if (!fetcher) return;
    this.leadingRequest = this.param$
      .pipe(
        take(1),
        switchMap((param) => (param ? fetcher(param) : of([])))
      )
      .subscribe((entries) => {
        this.leading = entries;
        this.leadingCount.set(entries.length);
        this.emit();
      });
  }

  private emit() {
    this.dataStream.next(
      this.leading.length ? [...this.leading, ...this.cachedEntries] : this.cachedEntries
    );
  }

  override connect(collectionViewer: CollectionViewer): Observable<(Search.Entry | undefined)[]> {
    const subscribe = collectionViewer.viewChange.subscribe((range) => {
      if (!this.active) return;
      // The search's own pages start after the leading entries.
      const startPage = this.getPageForIndex(range.start - this.leading.length);
      const endPage = this.getPageForIndex(range.end - 1 - this.leading.length);
      for (let i = startPage; i <= endPage; i++) {
        this.fetchPage(i);
      }
    });
    this.subscription.add(subscribe);
    this.viewerToSubscription.set(collectionViewer, subscribe);
    return this.dataStream;
  }

  override disconnect(collectionViewer: CollectionViewer): void {
    const subscription = this.viewerToSubscription.get(collectionViewer);
    if (subscription) this.subscription.remove(subscription);
    this.viewerToSubscription.delete(collectionViewer);
  }

  private getPageForIndex(index: number): number {
    return Math.floor(Math.max(index, 0) / this.pageSize);
  }

  private fetchPage(page: number) {
    if (this.fetchedPages.has(page)) {
      return;
    }
    this.isLoading.set(true);
    this.fetchedPages.add(page);
    const generation = this.generation;
    const current = () => generation === this.generation;
    const markFailed = (failed: boolean) =>
      this.failedPages.update((pages) => {
        const next = new Set(pages);
        if (failed) next.add(page);
        else next.delete(page);
        return next;
      });
    // Use `setTimeout` to simulate fetching data from server.
    this.param$
      .pipe(
        take(1),
        switchMap((param) =>
          param ? this.fetcher(page, this.pageSize, param) : of(Search.EMPTY_RESULTS)
        )
      )
      .subscribe({
        next: (result) => {
          if (!current()) return;
          this._result.set(result);
          if (this.cachedEntries.length !== result.found) this.cachedEntries.length = result.found;
          this.cachedEntries.splice(page * this.pageSize, this.pageSize, ...(result.entries ?? []));
          this.emit();
          markFailed(false);
          this.isLoading.set(false);
        },
        // Not an empty page: that wiped the whole list, and the page was never
        // asked for again. What was found stays, and the next scroll retries.
        error: () => {
          if (!current()) return;
          this.fetchedPages.delete(page);
          if (page === 0) {
            this._result.set(undefined);
            this.cachedEntries.length = 0;
            this.emit();
          }
          markFailed(true);
          this.isLoading.set(false);
        },
      });
  }
}

/**
 * The text typed, completed by the suggestion at `index`, or nothing when no
 * suggestion is chosen (-1) or there is none at `index`. Up from no suggestion
 * chooses the first, whether or not there is one, so with no suggestions it
 * named one that was not there: the preview threw, and so did Enter.
 */
export function suggestPreview(
  text: string,
  suggestions: readonly string[],
  index: number
): string | undefined {
  if (index === -1) return undefined;
  const suggestion = suggestions.at(index);
  return suggestion === undefined ? undefined : text + suggestion.slice(text.length);
}

/**
 * What a search's 404 says: the first of its body's `messages`, where that is
 * text, or "No entries found".
 */
export function noEntriesMessage(body: unknown): string {
  const messages = typeof body === 'object' && body !== null ? fieldByName(body, 'messages') : null;
  const first: unknown = Array.isArray(messages) ? messages[0] : null;
  return (typeof first === 'string' && first) || 'No entries found';
}

/** `params` without the named keys. */
function withoutKeys<T extends object>(params: T, ...keys: string[]): Partial<T> {
  return Object.fromEntries(
    Object.entries(params).filter(([key]) => !keys.includes(key))
  ) as Partial<T>;
}
