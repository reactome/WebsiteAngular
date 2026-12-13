import { PageHeaderComponent } from '../../reactome-components/page-header/page-header.component';
import { Contributor, SimplePerson } from '../../../model/content.model';
import { Component, OnInit, OnDestroy, ChangeDetectorRef, inject } from '@angular/core';
import { Subject } from 'rxjs';
import { debounceTime, takeUntil } from 'rxjs/operators';
import { PageLayoutComponent } from '../../page-layout/page-layout.component';
import { ContentDataService } from '../../../services/content-data.service';
import { StateMessageComponent } from '../../shared/state-message/state-message.component';
import { classifyFailure, type FailureClass } from '../../../utils/failure';

/** A contributor's counts, each a column to sort by: a count renamed in the contract fails here. */
type CountKey = Exclude<keyof Contributor, 'person'>;
type SortKey = 'displayName' | CountKey;
type SortDir = 'asc' | 'desc';

const PAGE_SIZE = 50;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

@Component({
  selector: 'app-contributors',
  imports: [PageHeaderComponent, PageLayoutComponent, StateMessageComponent],
  templateUrl: './contributors.component.html',
  styleUrl: './contributors.component.scss',
})
export class ContributorsComponent implements OnInit, OnDestroy {
  private contentDataService = inject(ContentDataService);

  // Async callbacks assign to plain fields, so Angular has to be told
  // explicitly that the view needs re-rendering.
  private cdr = inject(ChangeDetectorRef);
  loading = true;
  /** Why the list could not be read, if it could not. */
  failure: FailureClass | undefined;

  allContributors: Contributor[] = [];
  filteredContributors: Contributor[] = [];
  pagedContributors: Contributor[] = [];

  searchQuery = '';
  activeLetter = '';
  sortKey: SortKey = 'displayName';
  sortDir: SortDir = 'asc';
  currentPage = 1;

  letters = LETTERS;

  private searchSubject = new Subject<string>();
  private destroy$ = new Subject<void>();

  ngOnInit() {
    this.searchSubject
      // Not distinctUntilChanged: clearing the box does not pass through here,
      // so the same term typed again would look like no change and be dropped.
      .pipe(debounceTime(300), takeUntil(this.destroy$))
      .subscribe(() => {
        this.activeLetter = '';
        this.applyFilter();
        // Run after the keystroke's own redraw: nothing else would show it.
        this.cdr.markForCheck();
      });

    this.loadData();
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }

  loadData() {
    this.loading = true;
    this.failure = undefined;
    this.contentDataService.getContributors().subscribe({
      next: (data) => {
        this.allContributors = data;
        this.applyFilter();
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: (error: unknown) => {
        this.failure = classifyFailure(error);
        this.loading = false;
        this.cdr.markForCheck();
      },
    });
  }

  onSearchInput(event: Event) {
    const value = (event.target as HTMLInputElement).value;
    this.searchQuery = value;
    this.searchSubject.next(value);
  }

  clearSearch() {
    this.searchQuery = '';
    this.activeLetter = '';
    this.applyFilter();
  }

  selectLetter(letter: string) {
    this.searchQuery = '';
    this.activeLetter = this.activeLetter === letter ? '' : letter;
    this.applyFilter();
  }

  selectAll() {
    this.activeLetter = '';
    this.searchQuery = '';
    this.applyFilter();
  }

  applyFilter() {
    let results = this.allContributors;

    if (this.searchQuery.trim()) {
      const q = this.searchQuery.toLowerCase().trim();
      results = results.filter(
        (c) =>
          c.person.displayName.toLowerCase().includes(q) ||
          c.person.surname.toLowerCase().includes(q) ||
          c.person.firstname?.toLowerCase().includes(q) ||
          c.person.orcidId?.toLowerCase().includes(q)
      );
    } else if (this.activeLetter) {
      results = results.filter((c) => {
        const surname = c.person.surname || c.person.displayName || '';
        return surname.toUpperCase().startsWith(this.activeLetter);
      });
    }

    this.filteredContributors = this.sortList(results);
    this.currentPage = 1;
    this.updatePage();
  }

  toggleSort(key: SortKey) {
    if (this.sortKey === key) {
      this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc';
    } else {
      this.sortKey = key;
      this.sortDir = key === 'displayName' ? 'asc' : 'desc';
    }
    this.filteredContributors = this.sortList(this.filteredContributors);
    this.updatePage();
  }

  sortIcon(key: SortKey): string {
    if (this.sortKey !== key) return 'unfold_more';
    return this.sortDir === 'asc' ? 'arrow_upward' : 'arrow_downward';
  }

  private sortList(list: Contributor[]): Contributor[] {
    const dir = this.sortDir === 'asc' ? 1 : -1;
    const key = this.sortKey;
    return [...list].sort((a, b) => {
      if (key === 'displayName') {
        const va = (a.person.surname || a.person.displayName || '').toLowerCase();
        const vb = (b.person.surname || b.person.displayName || '').toLowerCase();
        return va < vb ? -dir : va > vb ? dir : 0;
      }
      return (a[key] - b[key]) * dir;
    });
  }

  updatePage() {
    const start = (this.currentPage - 1) * PAGE_SIZE;
    this.pagedContributors = this.filteredContributors.slice(start, start + PAGE_SIZE);
  }

  get maxPage(): number {
    return Math.ceil(this.filteredContributors.length / PAGE_SIZE) || 1;
  }

  prevPage() {
    if (this.currentPage > 1) {
      this.currentPage--;
      this.updatePage();
    }
  }

  nextPage() {
    if (this.currentPage < this.maxPage) {
      this.currentPage++;
      this.updatePage();
    }
  }

  personUrl(person: SimplePerson): string {
    // Prefer the ORCID in the URL (matches production reactome.org's
    // /content/detail/person/<orcid> format); fall back to dbId when a
    // person has no ORCID recorded. The /content/detail/person/:id
    // route accepts both.
    return `/content/detail/person/${person.orcidId || person.dbId}`;
  }

  orcidUrl(orcidId: string): string {
    return `https://orcid.org/${orcidId}`;
  }

  get resultCount(): number {
    return this.filteredContributors.length;
  }
}
