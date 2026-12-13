import { PageHeaderComponent } from '../../reactome-components/page-header/page-header.component';
import { TocPathway, SimplePerson } from '../../../model/content.model';
import { Component, OnInit, OnDestroy, ChangeDetectorRef, inject } from '@angular/core';
import { Subject } from 'rxjs';
import { debounceTime, takeUntil } from 'rxjs/operators';
import { PageLayoutComponent } from '../../page-layout/page-layout.component';
import { ReleaseLineComponent } from '../../reactome-components/release-line/release-line.component';
import { ContentDataService } from '../../../services/content-data.service';
import { StateMessageComponent } from '../../shared/state-message/state-message.component';
import { classifyFailure, type FailureClass } from '../../../utils/failure';

type SortKey = 'displayName' | 'releaseDate';
type SortDir = 'asc' | 'desc';

type PeopleRole = 'authors' | 'reviewers' | 'editors';

/** Names shown in a row's list before "+ n more". */
const PEOPLE_SHOWN = 3;

@Component({
  selector: 'app-toc',
  imports: [PageHeaderComponent, PageLayoutComponent, ReleaseLineComponent, StateMessageComponent],
  templateUrl: './toc.component.html',
  styleUrl: './toc.component.scss',
})
export class TocComponent implements OnInit, OnDestroy {
  private contentDataService = inject(ContentDataService);

  // Async callbacks assign to plain fields, so Angular has to be told
  // explicitly that the view needs re-rendering.
  private cdr = inject(ChangeDetectorRef);
  loading = true;
  /** Why the list could not be read, if it could not. */
  failure: FailureClass | undefined;

  allPathways: TocPathway[] = [];
  filteredPathways: TocPathway[] = [];
  searchQuery = '';
  statusFilter: '' | 'NEW' | 'UPDATED' = '';
  sortKey: SortKey = 'displayName';
  sortDir: SortDir = 'asc';
  expandedStIds = new Set<string>();
  /** Rows' people lists the reader opened, by "stId role". */
  private readonly peopleInFull = new Set<string>();

  private searchSubject = new Subject<string>();
  private destroy$ = new Subject<void>();

  ngOnInit() {
    this.searchSubject
      // Not distinctUntilChanged: clearing the box does not pass through here,
      // so the same term typed again would look like no change and be dropped.
      .pipe(debounceTime(300), takeUntil(this.destroy$))
      .subscribe(() => {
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

  /**
   * `stId` -> DOI, for the subpathways whose DOI the table of contents cannot
   * see on its own.
   *
   * Java's `/data/content/toc` sends three fields for a child -- `stId`,
   * `displayName`, `speciesName` -- and no `doi`, measured over all 215 children
   * it returns, so a DOI link for a child could never appear from the answer
   * alone. (The node port sends a child's `doi` when it has one; `loadData`
   * tells the two apart.)
   *
   * It is not markup for a case that never existed. Production's own
   * `/content/toc` carries **44 DOIs, of which 41 are subpathways** -- so all
   * but three of the DOIs a reader expects on this page were missing here, with
   * nothing logged and nothing to notice.
   *
   * `/data/content/doi` lists every pathway that has one (669 of them, 107
   * matching a child in this table), so the join is done here rather than
   * waiting on the endpoint's child projection to grow a field. If it ever does,
   * `sub.doi` will win on its own and this lookup will quietly stop mattering.
   */
  private doiByStId = new Map<string, string>();

  doiFor(pathway: { stId: string; doi?: string }): string | null {
    return pathway.doi ?? this.doiByStId.get(pathway.stId) ?? null;
  }

  loadData() {
    this.loading = true;
    this.failure = undefined;
    this.contentDataService.getTocPathways().subscribe({
      next: (data) => {
        this.allPathways = data;
        this.filteredPathways = data;
        this.loading = false;
        this.cdr.markForCheck();
        // Only ask for the DOI list if this response did not already carry the
        // children's DOIs. The node port of the endpoint does; Java does not,
        // because ContentPageManager passes null where a subpathway's DOI
        // belongs. Deployments are mid-migration, so which one answered is not
        // knowable from here -- but it is visible in the answer.
        if (!data.some((pathway) => (pathway.subpathways ?? []).some((sub) => sub.doi))) {
          this.loadDoisForSubpathways();
        }
      },
      error: (error: unknown) => {
        this.failure = classifyFailure(error);
        this.loading = false;
        this.cdr.markForCheck();
      },
    });
  }

  /**
   * Fill in subpathway DOIs the contents endpoint did not send.
   *
   * 796kB, which is why it is conditional now: a deployment served by the node
   * port never requests it, and one served by Java still gets the 107 links
   * that would otherwise be missing.
   *
   * Kept rather than deleted for that second case. Removing it would take the
   * links away wherever Java still answers, and nothing would say so -- which
   * is precisely how they came to be missing in the first place.
   */
  private loadDoisForSubpathways() {
    // Deliberately not blocking the table: the DOI list is the larger request
    // of the two, and a reader wants the contents before they want a citation
    // link. A failure here costs the links and nothing else.
    this.contentDataService
      .getDoiPathways()
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (rows) => {
          this.doiByStId = new Map(rows.map((row) => [row.stId, row.doi]));
          this.cdr.markForCheck();
        },
        error: (err) => {
          // Said out loud rather than swallowed. The whole reason this fix
          // exists is that missing DOI links look exactly like pathways that
          // have no DOI -- nothing thrown, nothing logged, nothing to notice.
          // A silent catch here would rebuild that.
          console.error('Could not load DOIs for the table of contents:', err);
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
    this.applyFilter();
  }

  setStatusFilter(status: '' | 'NEW' | 'UPDATED') {
    this.statusFilter = this.statusFilter === status ? '' : status;
    this.applyFilter();
  }

  applyFilter() {
    const q = this.searchQuery.toLowerCase().trim();
    let results = this.allPathways;

    if (this.statusFilter) {
      results = results.filter((p) => p.releaseStatus === this.statusFilter);
    }

    if (q) {
      results = results.filter(
        (p) =>
          p.displayName.toLowerCase().includes(q) ||
          p.species.toLowerCase().includes(q) ||
          p.doi?.toLowerCase().includes(q) ||
          this.personsMatch(p.authors, q) ||
          this.personsMatch(p.reviewers, q) ||
          this.personsMatch(p.editors, q) ||
          p.subpathways?.some((s) => s.displayName.toLowerCase().includes(q))
      );
    }

    this.filteredPathways = this.sortList(results);
  }

  toggleSort(key: SortKey) {
    if (this.sortKey === key) {
      this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc';
    } else {
      this.sortKey = key;
      this.sortDir = 'asc';
    }
    this.filteredPathways = this.sortList(this.filteredPathways);
  }

  sortIcon(key: SortKey): string {
    if (this.sortKey !== key) return 'unfold_more';
    return this.sortDir === 'asc' ? 'arrow_upward' : 'arrow_downward';
  }

  private sortList(list: TocPathway[]): TocPathway[] {
    const dir = this.sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const va = (a[this.sortKey] || '').toLowerCase();
      const vb = (b[this.sortKey] || '').toLowerCase();
      return va < vb ? -dir : va > vb ? dir : 0;
    });
  }

  private personsMatch(persons: SimplePerson[] | undefined, q: string): boolean {
    return !!persons?.some(
      (p) =>
        p.displayName.toLowerCase().includes(q) ||
        p.surname.toLowerCase().includes(q) ||
        p.firstname?.toLowerCase().includes(q)
    );
  }

  toggleExpand(stId: string) {
    if (this.expandedStIds.has(stId)) {
      this.expandedStIds.delete(stId);
    } else {
      this.expandedStIds.add(stId);
    }
  }

  isExpanded(stId: string): boolean {
    return this.expandedStIds.has(stId);
  }

  /**
   * A row's people, the first few until the reader asks for the rest: Cell
   * Cycle's authors and reviewers ran most of a screen. Shown in full while
   * searching, so a name searched for is never the one hidden.
   */
  shown(people: SimplePerson[] | undefined, stId: string, role: PeopleRole): SimplePerson[] {
    if (!people) return [];
    return this.inFull(stId, role) ? people : people.slice(0, PEOPLE_SHOWN);
  }

  /** How many of a row's people are hidden; 0 when all are shown. */
  hiddenCount(people: SimplePerson[] | undefined, stId: string, role: PeopleRole): number {
    if (!people || this.inFull(stId, role)) return 0;
    return Math.max(0, people.length - PEOPLE_SHOWN);
  }

  showAll(stId: string, role: PeopleRole): void {
    this.peopleInFull.add(`${stId} ${role}`);
  }

  /**
   * Whether a list the reader opened can be folded again: long enough to have
   * been cut, opened by asking (not by a search, which shows every list in
   * full).
   */
  canFold(people: SimplePerson[] | undefined, stId: string, role: PeopleRole): boolean {
    return (
      (people?.length ?? 0) > PEOPLE_SHOWN &&
      this.searchQuery.trim() === '' &&
      this.peopleInFull.has(`${stId} ${role}`)
    );
  }

  showFewer(stId: string, role: PeopleRole): void {
    this.peopleInFull.delete(`${stId} ${role}`);
  }

  private inFull(stId: string, role: PeopleRole): boolean {
    return this.searchQuery.trim() !== '' || this.peopleInFull.has(`${stId} ${role}`);
  }

  personNames(persons: SimplePerson[] | undefined): string {
    if (!persons?.length) return '';
    return persons.map((p) => p.displayName).join(', ');
  }

  personUrl(person: SimplePerson): string {
    return `/content/detail/person/${person.orcidId || person.dbId}`;
  }

  doiUrl(doi: string): string {
    return `https://doi.org/${doi}`;
  }

  get resultCount(): number {
    return this.filteredPathways.length;
  }

  get newCount(): number {
    return this.allPathways.filter((p) => p.releaseStatus === 'NEW').length;
  }

  get updatedCount(): number {
    return this.allPathways.filter((p) => p.releaseStatus === 'UPDATED').length;
  }
}
