import {
  Component,
  computed,
  effect,
  ElementRef,
  linkedSignal,
  signal,
  Signal,
  untracked,
  viewChild,
  inject,
  DestroyRef,
} from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AnalysisService } from '../../../services/analysis.service';
import { AnalysisSummaryComponent } from '../../../analysis-summary/analysis-summary.component';
import { RevealDirective } from '../../../utils/reveal.directive';
import { MatTableDataSource, MatTableModule } from '@angular/material/table';
import type * as Analysis from '../../../model/analysis.model';
import { MatPaginator, MatPaginatorModule } from '@angular/material/paginator';
import { MatSort, MatSortModule, Sort } from '@angular/material/sort';
import { DecimalPipe, DOCUMENT } from '@angular/common';
import { ScientificNumberPipe } from '../../../pipes/scientific-number.pipe';
import { UrlStateService } from '../../../services/url-state.service';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { DataStateService } from '../../../services/data-state.service';
import { TypeSafeMatCellDef } from '../../../utils/type-safe-mat-cell-def.directive';
import { TypeSafeMatRowDef } from '../../../utils/type-safe-mat-row-def.directive';
import { NotFoundTableComponent } from './not-found-table/not-found-table.component';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatMenuModule } from '@angular/material/menu';
import { MatCheckbox, MatCheckboxChange } from '@angular/material/checkbox';
import { MatRadioButton, MatRadioGroup } from '@angular/material/radio';
import { ExpressionTagComponent } from './expression-tag/expression-tag.component';
import { MatExpansionModule } from '@angular/material/expansion';
import { FoundTableComponent } from './found-table/found-table.component';
import { MatSliderModule } from '@angular/material/slider';
import { fieldByName, getArrayStats, textField } from '../../../services/utils';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDivider } from '@angular/material/divider';
import { sortKey, sortRows, valueAtPath } from './sort-rows';
import { MatFormField, MatOption, MatSelect } from '@angular/material/select';
import { PhoneService } from '../../../shared/phone/phone';
import { counted, foundOfSubmitted, rankOf, SIGNIFICANT_FDR } from './phone-results';
import { isResultsView, ResultsViewService } from './results-view.service';
import { MatBottomSheet } from '@angular/material/bottom-sheet';
import {
  ShareSheetComponent,
  type ShareSheetData,
} from '../../../shared/share-sheet/share-sheet.component';
import { resultAddress } from '../../../shared/share-sheet/share-address';
import { pathwayCsvUrl } from '../download-tab/pathway-csv-url';
import { ANALYSIS_SERVICE } from '../../../../environments/environment';
import { RouterLink } from '@angular/router';
import { BesideSortHeaderDirective } from '../../../shared/beside-sort-header/beside-sort-header';
import { StateMessageComponent } from '../../../../../../website-angular/src/app/shared/state-message/state-message.component';

/**
 * A pathway's value for one sample. Out of range it compares false, as reading
 * past the end always did; a null stays null, as the filters always saw it.
 */
function expressionAt(pathway: { entities: { exp: number[] } }, sample: number): number {
  const value = pathway.entities.exp[sample];
  return value === undefined ? NaN : value;
}

@Component({
  selector: 'cr-result-tab',
  imports: [
    AnalysisSummaryComponent,
    StateMessageComponent,
    RouterLink,
    MatTableModule,
    RevealDirective,
    MatSortModule,
    MatPaginatorModule,
    DecimalPipe,
    ScientificNumberPipe,
    MatIconModule,
    MatTooltip,
    TypeSafeMatCellDef,
    TypeSafeMatRowDef,
    NotFoundTableComponent,
    FormsModule,
    MatButtonModule,
    MatMenuModule,
    MatCheckbox,
    MatRadioGroup,
    MatRadioButton,
    ExpressionTagComponent,
    MatExpansionModule,
    FoundTableComponent,
    MatSliderModule,
    MatButtonToggleModule,
    MatDivider,
    MatSelect,
    MatOption,
    MatFormField,
    BesideSortHeaderDirective,
  ],
  templateUrl: './result-tab.component.html',
  styleUrl: './result-tab.component.scss',
})
export class ResultTabComponent {
  analysis = inject(AnalysisService);
  state = inject(UrlStateService);

  /** Back to the analysis form, holding whatever data it was given. */
  backToForm(): void {
    this.state.analysisTab.set('qualitative');
  }
  data = inject(DataStateService);

  /** At phone width the results are a ranked list (spec 034, FR-030). */
  readonly isPhone = inject(PhoneService).isPhone;
  private readonly resultsView = inject(ResultsViewService);
  private readonly bottomSheet = inject(MatBottomSheet);
  private readonly document = inject(DOCUMENT);
  /** The phone's List / Overview switch. */
  readonly view = this.resultsView.view;

  readonly analysisType = computed(
    () =>
      this.analysis.summary()?.gsaMethod?.toUpperCase() ||
      titleCase(this.analysis.summary()?.type || '').replace('_', ' ')
  );

  trackBy = (index: number, pathway: Analysis.Pathway) => pathway.stId + '-' + index;

  readonly hasExpression = computed(() => this.analysis.result()?.expression.min !== undefined);

  /**
   * Expression of the entity currently selected in the diagram, across every
   * sample.
   *
   * The pathway table answers "which pathways came up"; this answers "and what
   * did the thing I just clicked do", which otherwise meant stepping through
   * the samples one at a time and reading the value off the diagram.
   *
   * undefined when nothing is selected, when the selection is a complex or a
   * set (whose own identifier means nothing to an analysis), or when the
   * molecule was not in the submitted data.
   */
  readonly selectedExpression = computed<{ name: string; values: number[] } | undefined>(() => {
    const element = this.data.selectedElement();
    if (!element || this.analysis.samples().length === 0) return undefined;
    // A molecule's own identifier, or its reference entity's (its isoform's
    // too); each read as text, which is all the analysis matches on.
    const reference = fieldByName(element, 'referenceEntity');
    const values = this.analysis.expressionFor([
      textField(element, 'identifier'),
      textField(reference, 'identifier'),
      textField(reference, 'variantIdentifier'),
    ]);
    return values ? { name: element.displayName, values } : undefined;
  });
  readonly minExpression = computed(() => {
    const min = this.analysis.result()?.expression.min;
    return min === undefined ? 0 : Math.floor(min);
  });
  readonly maxExpression = computed(() => {
    const max = this.analysis.result()?.expression.max;
    return max === undefined ? 1 : Math.ceil(max);
  });

  readonly pValuesColumnIds = computed(() =>
    this.analysis.hasPValues() ? ['entities-pValue', 'entities-fdr'] : []
  );

  readonly expressionColumnNames = computed(
    () => this.analysis.result()?.expression.columnNames || []
  );

  readonly expressionColumnIds = computed(() =>
    this.expressionColumnNames().map((_, i) => `entities-exp-${i}`)
  );

  readonly displayedColumns: Signal<string[]> = computed(() => [
    'name',
    'expand-entities',
    'entities-found',
    'entities-total',
    ...this.pValuesColumnIds(),
    // 'entities-ratio',
    ...this.expressionColumnIds(),
    'reactions-found',
    'reactions-total',
    // 'reactions-ratio',
    'species-name',
  ]);

  dataSource = new MatTableDataSource<Analysis.Pathway>();

  /**
   * The phone's rows (spec 034, FR-030): the page shown, in the table's order
   * (`sort-rows.ts`, through the data source, which pages and sorts with the
   * phone's paginator and sort as with the table's), each with its rank in the
   * whole list.
   */
  readonly phoneRows = toSignal(
    this.dataSource.connect().pipe(
      map((rows) => {
        const paginator = this.dataSource.paginator;
        return rows.map((pathway, i) => ({
          pathway,
          rank: paginator ? rankOf(paginator.pageIndex, paginator.pageSize, i) : i + 1,
        }));
      })
    ),
    { initialValue: [] }
  );

  /**
   * How many of the submitted identifiers were found, for the phone's summary:
   * the analysis gateway's count, asked on a phone only. Null while it loads,
   * or if it fails, when the summary leaves it out.
   */
  private readonly identifierCounts = rxResource({
    params: () => (this.isPhone() ? this.analysis.summary()?.token : undefined),
    stream: ({ params }) => this.analysis.identifierCounts(params).pipe(map(foundOfSubmitted)),
  });
  readonly identifiersLine = computed(() =>
    this.identifierCounts.hasValue() ? this.identifierCounts.value() : null
  );
  readonly counted = counted;

  /**
   * Whether the filter menu filters the list by more than the phone's chip
   * does, for the Filters button to say so.
   */
  readonly otherFiltersActive = computed(
    () =>
      (this.fdrFilterActive() && !this.significantOnly()) ||
      this.sizeFilterActive() ||
      this.expressionFilterActive() ||
      this.gsaFilterActive() ||
      !this.includeGrouping() ||
      !this.includeDisease() ||
      this.analysis.resourceFilterActive() ||
      this.analysis.speciesFilterActive()
  );

  /** The phone's "FDR ≤ 0.05" chip: on when the FDR filter is at 0.05, as the desktop's slider sets it. */
  readonly significantOnly = computed(() => this.fdrValues[this.fdrIndex()] === SIGNIFICANT_FDR);

  // The table's, or on a phone the list's: each made in a branch of the
  // template, so none until that branch is, and another when the width
  // crosses a phone's.
  readonly paginator = viewChild(MatPaginator);
  readonly sort = viewChild(MatSort);
  readonly container = viewChild.required<ElementRef<HTMLDivElement>>('container');

  readonly headerRowHeight = signal('56px');
  readonly expandedRowHeight = signal('56px');

  sizeObserver = new ResizeObserver(() => {
    setTimeout(() => {
      this.headerRowHeight.set(
        (document.querySelector('tr.pathway-header-row')?.clientHeight || 56) + 'px'
      );
      this.expandedRowHeight.set(
        (document.querySelector('tr.pathway-row.expanded')?.clientHeight || 56) + 'px'
      );
    });
  });

  readonly currentSort = linkedSignal<Sort>(() =>
    this.analysis.hasPValues()
      ? {
          active: 'entities-fdr',
          direction: 'asc',
        }
      : {
          active: `entities-exp-${this.analysis.sampleIndex()}`,
          direction: 'desc',
        }
  );

  fdrValues = [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1];
  readonly filterFDR = linkedSignal(() => this.state.fdrFilter() ?? 1);
  readonly fdrIndex = linkedSignal(() => this.fdrValues.indexOf(this.filterFDR()));
  fdrLabel = (index: number) => '' + this.fdrValues[index];

  readonly fdrFilterActive = computed(() => this.fdrIndex() < this.fdrValues.length - 1);

  readonly filterMinSize = linkedSignal(
    () => this.state.pathwayMinSizeFilter() ?? this.pathwaySizeStats().min
  );
  readonly filterMaxSize = linkedSignal(
    () => this.state.pathwayMaxSizeFilter() ?? this.pathwaySizeStats().max
  );
  readonly sizeFilterActive = computed(
    () =>
      this.filterMinSize() !== this.pathwaySizeStats().min ||
      this.filterMaxSize() !== this.pathwaySizeStats().max
  );

  readonly filterMinExpression = linkedSignal(
    () => this.state.minExpressionFilter() ?? this.minExpression()
  );
  readonly filterMaxExpression = linkedSignal(
    () => this.state.maxExpressionFilter() ?? this.maxExpression()
  );
  readonly expressionFilterActive = computed(
    () =>
      this.filterMinExpression() !== this.minExpression() ||
      this.filterMaxExpression() !== this.maxExpression()
  );

  readonly filterViewMode = linkedSignal(() => this.state.filterViewMode() || 'focus');
  readonly includeGrouping = linkedSignal(() => this.state.includeGrouping() !== false);
  readonly includeDisease = linkedSignal(() => this.state.includeDisease() !== false);

  readonly filteredDataNoSize = computed(() => {
    let data = this.analysis.result()?.pathways || [];
    if (this.includeGrouping() === false) {
      data = data.filter((p) => p.llp);
    }
    if (this.includeDisease() === false) {
      data = data.filter((p) => !p.inDisease);
    }
    const fdr = this.state.fdrFilter();
    if (fdr !== undefined) {
      data = data.filter((p) => p.entities.fdr <= fdr);
    }
    const minExpression = this.state.minExpressionFilter();
    if (minExpression !== undefined) {
      data = data.filter((p) => expressionAt(p, this.analysis.sampleIndex()) >= minExpression);
    }
    const maxExpression = this.state.maxExpressionFilter();
    if (maxExpression !== undefined) {
      data = data.filter((p) => expressionAt(p, this.analysis.sampleIndex()) <= maxExpression);
    }
    if (this.state.gsaFilter().length !== 0) {
      data = data.filter((p) =>
        this.gsaFilterSet().has(expressionAt(p, this.analysis.sampleIndex()))
      );
    }
    return data;
  });

  readonly pathwaySizeStats = computed(() =>
    getArrayStats(this.filteredDataNoSize().map((p) => p.entities.total))
  );

  readonly filteredData = computed(() => {
    let data = this.filteredDataNoSize();
    const minSize = this.state.pathwayMinSizeFilter();
    if (minSize) {
      data = data.filter((p) => p.entities.total >= minSize);
    }
    const maxSize = this.state.pathwayMaxSizeFilter();
    if (maxSize) {
      data = data.filter((p) => p.entities.total <= maxSize);
    }
    return data;
  });

  readonly speciesOptions = computed(() => {
    const activatedFilters = new Set(untracked(this.state.speciesFilter));
    return this.analysis
      .speciesOptions()
      .map((s) => ({ ...s, value: activatedFilters.has(s.taxId) }));
  });

  readonly gsaFilterActive = computed(
    () => this.state.gsaFilter().length !== 0 && this.state.gsaFilter().length !== 5
  );

  readonly gsaFilterSet = computed(() => new Set(this.state.gsaFilter()));

  readonly gsaOptions = computed(() => {
    const activatedFilters = untracked(this.gsaFilterSet);
    return [...gsaValueToLabel].map(([exp, label]) => ({
      exp,
      value: activatedFilters.has(exp),
      label,
    }));
  });

  constructor() {
    // The viewport sizes the details panel by the phone's List / Overview.
    effect(() => this.resultsView.shownOnPhone.set(this.isPhone()));
    // Each analysis opens on its list.
    effect(() => this.resultsView.showing(this.analysis.summary()?.token));
    inject(DestroyRef).onDestroy(() => this.resultsView.shownOnPhone.set(false));
    this.dataSource.sortData = (rows, sort) =>
      sortRows(rows, sort, (row, columnId) => sortKey(valueAtPath(row, columnId)));
    effect(() => {
      this.sizeObserver.observe(this.container().nativeElement);
    });
    effect(() => {
      const paginator = this.paginator();
      const sort = this.sort();
      if (!paginator || !sort) return;
      this.dataSource.paginator = paginator;
      this.dataSource.sort = sort;
    });
    effect(() => (this.dataSource.data = this.filteredData()));
    // Read to follow the sort: a new sort starts at the first page.
    effect(() => {
      this.currentSort();
      this.paginator()?.firstPage();
    });
    effect(() => {
      this.currentSort();
      setTimeout(() => {
        const sort = this.sort();
        if (sort) this.dataSource.sort = sort;
      });
    });
    effect(() => {
      const stId = this.data.selectedPathwayStId();
      if (!stId) return;
      setTimeout(() => {
        const paginator = this.paginator();
        const sort = this.sort();
        if (!paginator || !sort) return;
        const index = this.dataSource
          .sortData(this.dataSource.filteredData, sort)
          .findIndex((p) => p.stId === stId);
        const pageSize = paginator.pageSize || paginator.pageSizeOptions[0] || 20;
        const pageIndex = Math.floor(index / pageSize);

        paginator.pageIndex = pageIndex;
        paginator.page.emit({
          length: paginator.length,
          pageSize,
          pageIndex,
        });
        // The row brings itself into view once it is on the page -- see
        // RevealDirective in the template. This effect only has to get the
        // paginator to the page the row is on.
      });
    });

    // Update URL from value change
    effect(() =>
      this.state.filterViewMode.set(
        this.filterViewMode() === 'focus' ? undefined : this.filterViewMode()
      )
    );
    effect(() => this.state.includeGrouping.set(this.includeGrouping() ? undefined : false));
    effect(() => this.state.includeDisease.set(this.includeDisease() ? undefined : false));
    effect(() =>
      this.state.pathwayMinSizeFilter.set(
        this.filterMinSize() !== this.pathwaySizeStats().min ? this.filterMinSize() : undefined
      )
    );
    effect(() =>
      this.state.pathwayMinSizeFilter.set(
        this.filterMinSize() !== this.pathwaySizeStats().min ? this.filterMinSize() : undefined
      )
    );
    effect(() =>
      this.state.pathwayMaxSizeFilter.set(
        this.filterMaxSize() !== this.pathwaySizeStats().max ? this.filterMaxSize() : undefined
      )
    );
    effect(() =>
      this.state.minExpressionFilter.set(
        this.filterMinExpression() !== this.minExpression() ? this.filterMinExpression() : undefined
      )
    );
    effect(() =>
      this.state.maxExpressionFilter.set(
        this.filterMaxExpression() !== this.maxExpression() ? this.filterMaxExpression() : undefined
      )
    );
    effect(() =>
      this.state.fdrFilter.set(this.fdrFilterActive() ? this.fdrValues[this.fdrIndex()] : undefined)
    );
  }

  selectPathway(pathway: Analysis.Pathway) {
    // if (this.state.select() !== pathway.stId) {
    this.data.selectedPathwayStId.set(pathway.stId);
    this.state.select.set(pathway.stId);
    if (this.expandedPathway() !== undefined && this.expandedPathway() !== pathway)
      this.expandedPathway.set(pathway);
    // } else {
    //   this.data.selectedPathwayStId.set(undefined)
    //   this.state.select.set(null)
    // }
  }

  visitPathway(pathway: Analysis.Pathway) {
    this.data.selectedPathwayStId.set(pathway.stId);
    //console.log("Navigating to " + pathway.stId)
    void this.state.navigateTo(pathway.stId, {
      queryParamsHandling: 'preserve',
      preserveFragment: true,
    });
  }

  /**
   * A row tapped on a phone: the table row's click, which selects the pathway,
   * and then the overview, where the selection is shown; a tap on the row
   * already selected opens it, as the table row's double-click does.
   */
  tapPathway(pathway: Analysis.Pathway) {
    if (pathway.stId === this.data.selectedPathwayStId()) {
      this.openPathway(pathway);
      return;
    }
    this.selectPathway(pathway);
    this.view.set('overview');
  }

  /** A pathway opened from the phone's list: its picture shown, not the list over it. */
  openPathway(pathway: Analysis.Pathway) {
    this.view.set('overview');
    this.visitPathway(pathway);
  }

  /** The List / Overview switch's choice, a toggle's value (typed `any` by Material). */
  showView(view: unknown) {
    if (isResultsView(view)) this.view.set(view);
  }

  /**
   * The phone's "Share link" (FR-031): the share sheet, with the result's
   * address (the pathway open, by its stable id; the resource and sample
   * shown) and the Download tab's pathway CSV, which a ReactomeGSA result
   * does not have.
   */
  openShare() {
    const token = this.analysis.summary()?.token;
    if (!token) return;
    // The pathway open: by the address's stable id, or for one opened by a
    // dbId, the stable id it was found under.
    const open = this.state.pathwayId();
    const pathway = open && /^\d+$/.test(open) ? this.data.currentPathway()?.stId : open;
    const resource = this.analysis.resourceFilterActive() ? this.analysis.resourceFilter() : null;
    const data: ShareSheetData = {
      address: resultAddress(this.document.baseURI, token, pathway, {
        resource,
        sample: this.analysis.samples().length > 1 ? this.state.sample() : null,
      }),
      csv: this.analysis.isGSA() ? undefined : pathwayCsvUrl(ANALYSIS_SERVICE, token, resource),
      title: `Reactome: ${this.analysisType()} analysis results`,
    };
    this.bottomSheet.open<ShareSheetComponent, ShareSheetData>(ShareSheetComponent, {
      data,
      ariaLabel: 'Share this result',
    });
  }

  /** The "FDR ≤ 0.05" chip: the FDR filter at 0.05, or off. */
  toggleSignificant() {
    this.fdrIndex.set(
      this.significantOnly() ? this.fdrValues.length - 1 : this.fdrValues.indexOf(SIGNIFICANT_FDR)
    );
  }

  onTogglableFilterClick(event: MouseEvent, checkbox: MatCheckbox) {
    event.stopPropagation(); // Avoid closing menu
    checkbox.toggle();
  }

  onToggleSpecies(event: MatCheckboxChange) {
    const value = event.source.value;
    this.state.speciesFilter.update((filters) =>
      event.checked ? [...filters, value] : filters.filter((f) => f !== value)
    );
  }

  onToggleGsaFilter(event: MatCheckboxChange) {
    const value = +event.source.value;
    this.state.gsaFilter.update((filters) =>
      event.checked ? [...filters, value] : filters.filter((f) => f !== value)
    );
  }

  isExpanded = (_index: number, pathway: Analysis.Pathway) => {
    return this.expandedPathway() === pathway;
  };

  readonly expandedPathway = signal<Analysis.Pathway | undefined>(undefined);

  toggle(pathway: Analysis.Pathway) {
    this.expandedPathway.set(this.isExpanded(0, pathway) ? undefined : pathway);
  }

  formatExpression = (expression: number) =>
    this.analysis.expressionScientificFormat()
      ? expression.toExponential(0)
      : expression.toFixed(0);

  colorExpression = (expression: number | undefined) =>
    this.analysis.palette().scale(expression).hex();

  readonly localMinExpression = linkedSignal(
    () => this.filterMinExpression() || this.minExpression()
  );
  readonly localMaxExpression = linkedSignal(
    () => this.filterMaxExpression() || this.maxExpression()
  );
  readonly expressionRange = computed(() => this.maxExpression() - this.minExpression());
  readonly gradientMask = computed(() => {
    const startPercentage =
      ((this.localMinExpression() - this.minExpression()) / this.expressionRange()) * 100;
    const endPercentage =
      ((this.localMaxExpression() - this.minExpression()) / this.expressionRange()) * 100;
    return `linear-gradient(to right,
                             black       ${startPercentage}%,
                             transparent ${startPercentage}%,
                             transparent ${endPercentage}%,
                             black       ${endPercentage}%)`;
  });
}

const gsaValueToLabel = new Map([
  [2, 'Sig. up regulated'],
  [1, 'Up regulated'],
  [0, 'Not regulated'],
  [-1, 'Down regulated'],
  [-2, 'Sig. down regulated'],
]);

const titleCase = (s: string) =>
  s
    .split(' ')
    .map((ss) => ss.charAt(0).toUpperCase() + ss.slice(1).toLowerCase())
    .join(' ');
