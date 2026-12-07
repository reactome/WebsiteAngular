import { computed, Injectable, signal } from '@angular/core';

/** What the results show on a phone: the list, or the overview picture above it. */
export type ResultsView = 'list' | 'overview';

/** Whether a value is one of the two views. */
export function isResultsView(value: unknown): value is ResultsView {
  return value === 'list' || value === 'overview';
}

/**
 * The results' List / Overview switch on a phone (spec 034, FR-030), which
 * the viewport reads to size the details panel: the list fills the screen
 * under the top bar, the overview gives the picture (the overview, or the
 * pathway's diagram or illustration) its room back. Set by the Results tab
 * while it is shown at phone width, and only then; the view chosen is kept
 * while the reader is on another tab.
 */
@Injectable({ providedIn: 'root' })
export class ResultsViewService {
  /** The view chosen; the list until the reader asks for the overview. */
  readonly view = signal<ResultsView>('list');

  /** Whether the Results tab is shown at phone width. */
  readonly shownOnPhone = signal(false);

  /** The analysis the view was chosen for. */
  private token: string | undefined;

  /** The results of an analysis shown: the list again when it is another analysis's. */
  showing(token: string | undefined) {
    if (token === this.token) return;
    this.token = token;
    this.view.set('list');
  }

  /** Whether the details panel takes the whole height for the list. */
  readonly listFills = computed(() => this.shownOnPhone() && this.view() === 'list');
}
