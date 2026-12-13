import { SearchFilters } from '../../../model/search.model';
import {
  AfterViewInit,
  Component,
  ElementRef,
  inject,
  OnChanges,
  SimpleChanges,
  signal,
  computed,
  linkedSignal,
  ChangeDetectorRef,
  DestroyRef,
  input,
  output,
  viewChild,
} from '@angular/core';
import { isActive, IsActiveMatchOptions, Router, RouterLink } from '@angular/router';
import { SearchService } from 'projects/website-angular/src/services/search.service';
import { MatTooltip } from '@angular/material/tooltip';
import { getProfile, SELECTED_PROFILE_NAME } from '../../../config/environments';
import {
  ASK_AI_LABEL,
  askAiAction,
  AskAiRequest,
  offersAskAi,
  OPEN_CHAT_LABEL,
} from '../answer/ask-ai';

/**
 * Every filter the search page understands.
 *
 * `pageCategories` was missing from the two copies of this list, so selecting a
 * Pages facet and then searching again from the bar dropped it without saying
 * so. Named once because two copies is how it went missing.
 */
const FILTER_KEYS = ['species', 'types', 'compartments', 'keywords', 'pageCategories'] as const;

/**
 * The hint in the empty box, longest first. The box shows the first that fits
 * whole: on a phone the full hint was cut mid-word ("Search proteins, pathw")
 * beside the sparkle and the search button, and at 1024px it read "Search
 * proteins, pathways, comple". A textarea's hint is not given an ellipsis.
 */
export const PLACEHOLDERS = [
  'Search proteins, pathways, complexes',
  'Search proteins, pathways',
  'Search Reactome',
  'Search',
] as const;

/** The longest hint whose width, as `width` measures it, fits in `room` px. */
export function fittingPlaceholder(room: number, width: (text: string) => number): string {
  return PLACEHOLDERS.find((hint) => width(hint) <= room) ?? 'Search';
}

/** The same search: the same page, query and filters. */
const EXACTLY: IsActiveMatchOptions = {
  paths: 'exact',
  queryParams: 'exact',
  matrixParams: 'ignored',
  fragment: 'ignored',
};

@Component({
  selector: 'app-search-bar',
  host: {
    '(window:keydown.arrowdown)': 'onKeyDownArrowDown($event)',
    '(window:keydown.arrowup)': 'onKeyDownArrowUp($event)',
  },
  standalone: true,
  imports: [RouterLink, MatTooltip],
  templateUrl: './search-bar.component.html',
  styleUrl: './search-bar.component.scss',
})
export class SearchBarComponent implements OnChanges, AfterViewInit {
  private router = inject(Router);
  private searchService = inject(SearchService);
  private cdr = inject(ChangeDetectorRef);
  private askAiRequest = inject(AskAiRequest);
  private destroyRef = inject(DestroyRef);
  /** The query the page is showing; it seeds, and resets, what the bar holds. */
  readonly query = input<string | null | undefined>('');
  /** What the bar holds: the page's query until the reader types or picks one. */
  readonly text = linkedSignal(() => this.query() || '');
  /** The query syntax help: on the search page, not wherever the bar is put (the home page). */
  readonly syntaxHelp = input(false);

  /**
   * The filters currently applied, read from the URL by the page.
   *
   * This used to be the bar's own state and nothing else's: `advancedFilters`
   * started empty and was only ever changed by the bar's own controls. Since
   * submitting *replaces* the query string, a reader who narrowed by species in
   * the sidebar and then searched again from here had that narrowing written
   * over with the bar's empty copy, silently.
   *
   * The URL is the one place both halves of the page agree on, so it is the
   * source of truth and this is how it reaches the bar.
   */
  readonly activeFilters = input<SearchFilters>({});
  readonly queryChange = output<string>();

  /** The "Ask AI" sparkle: only on deployments that offer the answer. */
  readonly askAi = offersAskAi(getProfile(SELECTED_PROFILE_NAME));
  /** What it says it will do, which depends on whether there is text to ask about. */
  readonly askAiLabel = computed(() => (this.text().trim() ? ASK_AI_LABEL : OPEN_CHAT_LABEL));

  readonly queryInput = viewChild<ElementRef<HTMLTextAreaElement>>('queryInput');
  private readonly syntaxHelpButton = viewChild<ElementRef<HTMLButtonElement>>('syntaxHelpButton');

  /** The hint the box has room for; see `PLACEHOLDERS`. */
  readonly placeholder = signal<string>(PLACEHOLDERS[0]);
  /** What the hints are measured with, made on first use. */
  private measure?: CanvasRenderingContext2D | null;

  suggestions: string[] = [];
  highlightedIndex: number = -1;
  syntaxHelpOpen = false;
  advancedFilters: SearchFilters = {};

  // A signal because hideDropdownDelayed closes the dropdown from a
  // setTimeout, which Angular cannot see -- with zones off, a plain field
  // would leave the suggestions list stuck open after blur.
  readonly showSuggestions = signal(false);

  ngAfterViewInit(): void {
    // Initial size sync in case the bar mounted with a pre-filled query.
    this.autoGrow();
    // And again once the fonts are in. Until the icon font loads, each icon in
    // the bar is its ligature's literal name, wide enough on a phone to wrap a
    // one-word query onto a second line just as it is measured -- and the box
    // kept that height after the icons shrank back. (`document.fonts` is
    // missing in some environments, jsdom among them.)
    if ('fonts' in document) {
      void document.fonts.ready.then(() => {
        this.autoGrow();
        this.fitPlaceholder();
      });
      // A face that arrives after `ready` (the text font is swapped in when
      // it loads) changes the hints' widths too.
      const refit = () => this.fitPlaceholder();
      document.fonts.addEventListener('loadingdone', refit);
      this.destroyRef.onDestroy(() => document.fonts.removeEventListener('loadingdone', refit));
    }
    this.fitPlaceholder();
    // The box's width follows the screen's and the page's (the search page's
    // bar has the help button too), so the hint is chosen again when it changes.
    const box = this.queryInput()?.nativeElement;
    if (box && typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => this.fitPlaceholder());
      observer.observe(box);
      this.destroyRef.onDestroy(() => observer.disconnect());
    }
  }

  /** Shows the longest hint that fits the box's text area whole. */
  private fitPlaceholder(): void {
    const box = this.queryInput()?.nativeElement;
    if (!box) return;
    const style = getComputedStyle(box);
    const room = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    // Not laid out (hidden, or a test's DOM): keep the hint it has.
    if (!(room > 0)) return;
    if (this.measure === undefined)
      this.measure = document.createElement('canvas').getContext('2d');
    const measure = this.measure;
    if (!measure) return;
    measure.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    // A pixel spare: the canvas and the page's own layout of the text can
    // differ by a fraction of one.
    this.placeholder.set(fittingPlaceholder(room - 1, (hint) => measure.measureText(hint).width));
  }

  /**
   * Opens the query syntax help from elsewhere on the page (the search page's
   * no-results message), and takes the reader to it: focus on its toggle, the
   * table just below.
   */
  openSyntaxHelp(): void {
    this.syntaxHelpOpen = true;
    this.cdr.markForCheck();
    const button = this.syntaxHelpButton()?.nativeElement;
    button?.focus();
    button?.scrollIntoView({ block: 'nearest' });
  }

  onInput(event: Event): void {
    const ta = event.target as HTMLTextAreaElement;
    this.text.set(ta.value);
    this.autoGrow();
    this.getSuggestions(this.text());
  }

  onEnter(event: Event): void {
    // Plain Enter submits; Shift+Enter inserts a newline so a multi-line
    // boolean query is still possible.
    const kb = event as KeyboardEvent;
    if (kb.shiftKey) return;
    event.preventDefault();
    this.onSubmit(event);
  }

  // Resize the textarea to match its content so the bar looks like a
  // single-line input at rest and grows naturally for long boolean queries.
  private autoGrow(): void {
    const ta = this.queryInput()?.nativeElement;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = ta.scrollHeight + 'px';
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['suggestions']) {
      this.suggestions = [...this.suggestions];
    }
    if (changes['activeFilters']) {
      // Each array is copied, not just the object, so nothing done to the
      // bar's copy can rewrite what the page believes is applied.
      const applied = this.activeFilters();
      this.advancedFilters = Object.fromEntries(
        Object.entries(applied).map(([key, values]) => [key, [...values]])
      ) as SearchFilters;
    }
    if (changes['query']) {
      // Defer to next tick so the textarea has the bound value before measuring.
      setTimeout(() => this.autoGrow(), 0);
    }
  }

  onSubmit(event: Event): void {
    event.preventDefault();
    this.showSuggestions.set(false);

    const q = this.text().trim();
    if (!q) {
      return;
    }

    // A plain search, so no answer: not even one the sparkle asked for and
    // the page has not yet started.
    this.askAiRequest.clear();
    void this.router.navigate(['/content/query'], { queryParams: this.searchParams(q) });
    this.highlightedIndex = -1;

    this.queryChange.emit(q);
  }

  /**
   * The sparkle: search for the text and start the answer at once, or, with no
   * text, open the guest chat. See `answer/ask-ai.ts`.
   *
   * `queryChange` is not emitted, unlike a plain search. The search page
   * answers it by closing the answer panel until the new query's results
   * arrive, and asking about the query already on show navigates nowhere, so
   * nothing would arrive to open it again -- the request would be left with no
   * panel to take it.
   */
  onAskAi(): void {
    this.showSuggestions.set(false);
    const action = askAiAction(this.text(), window.location.origin);
    if (!action) return;
    if (action.kind === 'chat') {
      // Another application, so a page load rather than a route.
      window.location.assign(action.url);
      return;
    }
    this.highlightedIndex = -1;
    const queryParams = this.searchParams(action.query);
    const target = this.router.createUrlTree(['/content/query'], { queryParams });
    // The page already shows this search: no navigation would happen, so ask
    // it directly rather than leave a request waiting for one.
    if (isActive(target, this.router, EXACTLY)()) {
      this.askAiRequest.askHere(action.query);
      return;
    }
    this.askAiRequest.request(action.query, () => this.router.navigateByUrl(target));
  }

  /** The search page's address for `q`, keeping the filters applied. */
  private searchParams(q: string): Record<string, string | string[] | null> {
    const params: Record<string, string | string[] | null> = { q, page: null };
    for (const key of FILTER_KEYS) {
      const values = this.advancedFilters[key];
      params[key] = values?.length ? values : null;
    }
    return params;
  }

  hideTimeout?: number;

  hideDropdownDelayed(): void {
    this.hideTimeout = window.setTimeout(() => {
      this.showSuggestions.set(false);
    }, 150);
  }

  showDropdown(): void {
    clearTimeout(this.hideTimeout);
    this.showSuggestions.set(true);
  }

  selectSuggestion(s: string): void {
    this.showSuggestions.set(false);
    s = s.trim();
    if (!s) {
      return;
    }

    this.highlightedIndex = -1;
    this.text.set(s);

    this.askAiRequest.clear();
    void this.router.navigate(['/content/query'], { queryParams: this.searchParams(s) });
    this.queryChange.emit(s);
  }

  private getSuggestions(query: string): void {
    if (!query) {
      this.suggestions = [];
      return;
    }
    this.searchService.getSuggestedTerms(query).subscribe({
      next: (terms) => {
        this.suggestions = terms;
        this.cdr.markForCheck();
      },
      error: () => {
        this.suggestions = [];
        this.cdr.markForCheck();
      },
    });
  }

  /**
   * The arrow keys step through the suggestions while they are open, and are
   * otherwise left to the page. They are heard on the window, and always held
   * back, which was harmless while the bar was only on Home and the search
   * page; in the header of every page on a phone-width window (spec 034) it
   * stopped the arrow keys scrolling any page, or moving in any list on it.
   */
  onKeyDownArrowDown(event: Event): void {
    if (this.suggestions.length > 0 && this.showSuggestions()) {
      event.preventDefault();
      this.highlightedIndex = (this.highlightedIndex + 1) % this.suggestions.length;
      this.text.set(this.suggestions[this.highlightedIndex] ?? '');
    }
  }

  onKeyDownArrowUp(event: Event): void {
    if (this.suggestions.length > 0 && this.showSuggestions()) {
      event.preventDefault();
      this.highlightedIndex =
        (this.highlightedIndex - 1 + this.suggestions.length) % this.suggestions.length;
      this.text.set(this.suggestions[this.highlightedIndex] ?? '');
    }
  }
}
