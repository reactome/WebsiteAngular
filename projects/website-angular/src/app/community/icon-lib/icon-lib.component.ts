import { PageHeaderComponent } from '../../reactome-components/page-header/page-header.component';
import { IconCategory, IconEntry } from '../../../model/icon.model';
import { Component, OnInit, OnDestroy, ChangeDetectorRef, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { debounceTime, takeUntil } from 'rxjs/operators';
import { PageLayoutComponent } from '../../page-layout/page-layout.component';
import { IconService } from '../../../services/icon.service';
import { StateMessageComponent } from '../../shared/state-message/state-message.component';
import { classifyFailure, type FailureClass } from '../../../utils/failure';

const ICONS_PER_PAGE = 28;

//TODO: this is in url remove and replace with config or fetch
const URL_MAPPING: Record<string, string> = {
  UNIPROT: 'https://www.uniprot.org/entry/###ID###',
  'UNIPROT-T': 'https://www.uniprot.org/taxonomy/###ID###',
  UNIPROTKB: 'https://www.uniprot.org/entry/###ID###',
  CHEBI: 'https://www.ebi.ac.uk/chebi/searchId.do?chebiId=CHEBI:###ID###',
  ENSEMBL: 'https://www.ensembl.org/Homo_sapiens/geneview?gene=###ID###',
  GO: 'https://www.ebi.ac.uk/QuickGO/term/GO:###ID###',
  ECO: 'https://www.ebi.ac.uk/QuickGO/term/ECO:###ID###',
  RFAM: 'http://rfam.org/family/###ID###',
  PFAM: 'http://pfam.xfam.org/family/###ID###',
  MESH: 'https://www.ncbi.nlm.nih.gov/mesh/###ID###',
  PUBCHEM: 'https://pubchem.ncbi.nlm.nih.gov/compound/###ID###',
  'PUBCHEM-SUBSTANCE': 'https://pubchem.ncbi.nlm.nih.gov/substance/###ID###',
  INTERPRO: 'https://www.ebi.ac.uk/interpro/entry/###ID###',
  KEGG: 'https://www.kegg.jp/entry/###ID###',
  ENA: 'https://www.ebi.ac.uk/ena/data/view/###ID###',
  COMPLEXPORTAL: 'https://www.ebi.ac.uk/complexportal/complex/###ID###',
  EFO: 'https://www.ebi.ac.uk/ols/ontologies/efo/terms?obo_id=EFO:###ID###',
  SO: 'https://www.ebi.ac.uk/ols/ontologies/so/terms?obo_id=SO:###ID###',
  BTO: 'https://www.ebi.ac.uk/ols/ontologies/bto/terms?obo_id=BTO:###ID###',
  CL: 'https://www.ebi.ac.uk/ols/ontologies/cl/terms?obo_id=CL:###ID###',
  DOID: 'https://www.ebi.ac.uk/ols/ontologies/doid/terms?obo_id=DOID:###ID###',
  NCIT: 'https://www.ebi.ac.uk/ols/ontologies/ncit/terms?obo_id=NCIT:###ID###',
  OMIT: 'https://www.ebi.ac.uk/ols/ontologies/omit/terms?obo_id=OMIT:###ID###',
  OPL: 'https://www.ebi.ac.uk/ols/ontologies/opl/terms?obo_id=OPL:###ID###',
  UBERON: 'https://www.ebi.ac.uk/ols/ontologies/uberon/terms?obo_id=UBERON:###ID###',
  FMA: 'https://www.ebi.ac.uk/ols/ontologies/fma/terms?obo_id=FMA:###ID###',
  NCBI: 'https://www.ncbi.nlm.nih.gov/protein/###ID###',
  IUPHAR: 'https://www.guidetopharmacology.org/GRAC/LigandDisplayForward?ligandId=###ID###',
};

type View = 'grid' | 'detail';

interface ParsedReference {
  db: string;
  id: string;
  url: string | null;
}

@Component({
  selector: 'app-icon-lib',
  imports: [PageHeaderComponent, PageLayoutComponent, StateMessageComponent],
  templateUrl: './icon-lib.component.html',
  styleUrl: './icon-lib.component.scss',
})
export class IconLibComponent implements OnInit, OnDestroy {
  private iconService = inject(IconService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  // Async callbacks assign to plain fields, so Angular has to be told
  // explicitly that the view needs re-rendering.
  private cdr = inject(ChangeDetectorRef);
  view: View = 'grid';
  loading = true;
  /** Why the icons could not be read, if they could not. */
  failure: FailureClass | undefined;

  // Categories for filtering
  /** The library's categories, merged by display name: each has one. */
  categories: (IconCategory & { name: string })[] = [];
  totalIcons = 0;

  // Grid view
  selectedCategory = '';
  icons: IconEntry[] = [];
  currentPage = 1;
  totalEntries = 0;
  searchQuery = '';

  // Detail view
  selectedIcon: IconEntry | null = null;
  detailLoading = false;
  parsedReferences: Map<string, ParsedReference[]> = new Map();

  // Debounced search
  private searchSubject = new Subject<string>();
  private destroy$ = new Subject<void>();

  ngOnInit() {
    this.searchSubject
      // Not distinctUntilChanged: clearing the box does not pass through here,
      // so the same term typed again would look like no change and be dropped.
      .pipe(debounceTime(300), takeUntil(this.destroy$))
      .subscribe(() => {
        this.searchIcons();
      });

    this.loadCategories();
    const iconId = this.route.snapshot.paramMap.get('id');
    if (iconId) {
      this.loadIconById(iconId);
    } else {
      this.loadIcons();
    }
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }

  get maxPage(): number {
    return Math.ceil(this.totalEntries / ICONS_PER_PAGE);
  }

  get formattedCategory(): string {
    return this.formatCategoryName(this.selectedCategory);
  }

  loadCategories() {
    this.iconService.getFacets().subscribe({
      next: (data) => {
        const merged = new Map<string, number>();
        for (const c of data.iconCategoriesFacet?.available || []) {
          // A count with no name has no category to list.
          if (!c.name) continue;
          const name = this.formatCategoryName(c.name);
          merged.set(name, (merged.get(name) || 0) + c.count);
        }
        this.categories = Array.from(merged, ([name, count]) => ({ name, count })).sort((a, b) =>
          a.name.localeCompare(b.name)
        );
        this.totalIcons = data.totalNumFount;
        this.cdr.markForCheck();
      },
      error: () => {},
    });
  }

  selectCategory(name: string) {
    this.selectedCategory = this.selectedCategory === name ? '' : name;
    this.currentPage = 1;
    this.searchQuery = '';
    this.loadIcons();
  }

  loadIcons() {
    this.loading = true;
    this.failure = undefined;
    this.view = 'grid';
    const rawCategory = this.selectedCategory
      ? this.selectedCategory.toLowerCase().replace(/\s+/g, '_')
      : undefined;
    this.iconService
      .queryIcons({
        category: rawCategory,
        query: this.searchQuery || undefined,
        page: this.currentPage,
        pageSize: ICONS_PER_PAGE,
      })
      .subscribe({
        next: (data) => {
          this.icons = (data.entries || []).sort((a, b) =>
            (a.iconName || a.name || '').localeCompare(b.iconName || b.name || '')
          );
          this.totalEntries = data.entriesCount;
          this.loading = false;
          this.cdr.markForCheck();
        },
        error: (error: unknown) => {
          this.icons = [];
          this.totalEntries = 0;
          this.failure = classifyFailure(error);
          this.loading = false;
          this.cdr.markForCheck();
        },
      });
  }

  /**
   * Try again: the icons, and the categories too if they failed with them (one
   * service answers both, and a failed category list is otherwise silent).
   */
  retry() {
    if (!this.categories.length) this.loadCategories();
    this.loadIcons();
  }

  searchIcons() {
    this.currentPage = 1;
    this.selectedCategory = '';
    this.loadIcons();
  }

  prevPage() {
    if (this.currentPage > 1) {
      this.currentPage--;
      this.loadIcons();
    }
  }

  nextPage() {
    if (this.currentPage < this.maxPage) {
      this.currentPage++;
      this.loadIcons();
    }
  }

  openDetail(icon: IconEntry) {
    this.detailLoading = true;
    this.view = 'detail';
    // `id`, not `stId`: the library's search is highlighted, and a search for
    // an icon's own id wraps its `stId` in markup.
    void this.router.navigate(['/community/icon-lib', icon.id], { replaceUrl: false });
    this.iconService.getIcon(icon.id).subscribe({
      next: (entry) => {
        this.selectedIcon = entry;
        this.parsedReferences = this.prepareReferences(entry);
        this.detailLoading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.selectedIcon = icon;
        this.parsedReferences = this.prepareReferences(icon);
        this.detailLoading = false;
        this.cdr.markForCheck();
      },
    });
  }

  backToGrid() {
    this.view = 'grid';
    this.selectedIcon = null;
    void this.router.navigate(['/community/icon-lib'], { replaceUrl: false });
  }

  private loadIconById(id: string) {
    this.detailLoading = true;
    this.view = 'detail';
    this.loading = false;
    this.iconService.getIcon(id).subscribe({
      next: (entry) => {
        this.selectedIcon = entry;
        this.parsedReferences = this.prepareReferences(entry);
        this.detailLoading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.view = 'grid';
        this.detailLoading = false;
        this.loadIcons();
        this.cdr.markForCheck();
      },
    });
  }

  clearFilters() {
    this.selectedCategory = '';
    this.searchQuery = '';
    this.currentPage = 1;
    this.loadIcons();
  }

  /** Null until the release the icon belongs to is known. */
  iconSvgUrl(icon: IconEntry): string | null {
    return this.iconService.iconUrl(icon.id);
  }

  iconPngUrl(icon: IconEntry): string {
    return this.iconService.pngUrl(icon.id);
  }

  formatCategoryName(name: string): string {
    if (!name) return '';
    const spaced = name.replace(/_/g, ' ');
    return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
  }

  getReferenceUrl(db: string, id: string): string | null {
    const template = URL_MAPPING[db.toUpperCase()];
    if (!template) return null;
    return template.replace('###ID###', id);
  }

  get referenceGroups(): { db: string; refs: ParsedReference[] }[] {
    const groups: { db: string; refs: ParsedReference[] }[] = [];
    this.parsedReferences.forEach((refs, db) => {
      groups.push({ db, refs });
    });
    return groups.sort((a, b) => a.db.localeCompare(b.db));
  }

  formatIconCategories(icon: IconEntry): string[] {
    return (icon.iconCategories || []).map((c) => this.formatCategoryName(c));
  }

  onImgError(event: Event) {
    const img = event.target as HTMLImageElement;
    img.style.display = 'none';
    const fallback = document.createElement('span');
    fallback.className = 'material-symbols-rounded img-fallback';
    fallback.textContent = 'image';
    img.parentElement?.appendChild(fallback);
  }

  onSearchInput(event: Event) {
    const value = (event.target as HTMLInputElement).value;
    this.searchQuery = value;
    this.searchSubject.next(value);
  }

  onSearchKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter') {
      this.searchIcons();
    }
  }

  private prepareReferences(icon: IconEntry): Map<string, ParsedReference[]> {
    const map = new Map<string, ParsedReference[]>();
    if (!icon.iconReferences) return map;
    for (const xref of icon.iconReferences) {
      const [db, id] = xref.split(':');
      if (db !== undefined && id !== undefined) {
        const url = this.getReferenceUrl(db, id);
        const references = map.get(db);
        if (references) references.push({ db, id, url });
        else map.set(db, [{ db, id, url }]);
      }
    }
    return map;
  }
}
