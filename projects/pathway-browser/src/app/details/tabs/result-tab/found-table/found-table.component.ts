import {
  Component,
  computed,
  effect,
  input,
  Signal,
  untracked,
  viewChild,
  inject,
} from '@angular/core';
import { ExpressionTagComponent } from '../expression-tag/expression-tag.component';
import { MatTableDataSource, MatTableModule } from '@angular/material/table';
import { TypeSafeMatCellDef } from '../../../../utils/type-safe-mat-cell-def.directive';
import { TypeSafeMatRowDef } from '../../../../utils/type-safe-mat-row-def.directive';
import type * as Analysis from '../../../../model/analysis.model';
import { AnalysisService } from '../../../../services/analysis.service';
import { rxResource } from '@angular/core/rxjs-interop';
import { of } from 'rxjs';
import { UrlStateService } from '../../../../services/url-state.service';
import { MatSort, MatSortModule } from '@angular/material/sort';
import { TitleCasePipe } from '@angular/common';
import { MatIcon } from '@angular/material/icon';
import { FlagButtonComponent } from '../../../common/flag-button/flag-button.component';
import { SortKey, sortKey, sortRows, valueAtPath } from '../sort-rows';
import { PhoneService } from '../../../../shared/phone/phone';

type ResourceMap = { [resource: string]: string[] };
export type FoundIdentifier = {
  id: string;
  exp: number[];
  entities: ResourceMap;
  interactors?: string[];
};

@Component({
  selector: 'cr-found-table',
  imports: [
    ExpressionTagComponent,
    MatTableModule,
    TypeSafeMatCellDef,
    TypeSafeMatRowDef,
    MatSortModule,
    TitleCasePipe,
    MatIcon,
    FlagButtonComponent,
  ],
  templateUrl: './found-table.component.html',
  styleUrl: './found-table.component.scss',
})
export class FoundTableComponent {
  analysis = inject(AnalysisService);
  state = inject(UrlStateService);

  readonly pathway = input.required<Analysis.Pathway>();

  readonly headerRowHeight = input<string>('56px');
  readonly parentRowHeight = input<string>('56px');

  dataSource = new MatTableDataSource<FoundIdentifier>([]);

  /** At phone width the identifiers are a list, not a table (spec 034, FR-030). */
  readonly isPhone = inject(PhoneService).isPhone;

  /** The table's sort: none on a phone, which has no table. */
  readonly sort = viewChild(MatSort);

  constructor() {
    this.dataSource.sortData = (rows, sort) => sortRows(rows, sort, foundSortKey);

    effect(() => (this.dataSource.data = this.foundEntities()));
    effect(() => {
      const sort = this.sort();
      if (sort) this.dataSource.sort = sort;
    });
    effect(() => {
      this.found(); // When found entity finished loading
      const stId = untracked(this.pathway).stId;
      setTimeout(() => {
        document.getElementById(`pathway-${stId}-row`)?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
          inline: 'start',
        });
      });
    });
  }

  pathwayFoundEntities = rxResource({
    params: () => ({
      pathway: this.pathway().stId,
      token: this.state.analysis(),
      resource: this.analysis.resourceFilter(),
    }),
    // NG0991: a resource stream must emit; of() completes empty.
    stream: ({ params }) =>
      params.pathway && params.token
        ? this.analysis.foundEntities(params.pathway, params.token, params.resource || undefined)
        : of(undefined),
  });

  /** What was found; undefined while loading or failed, as value() throws then. */
  private readonly found = computed(() =>
    this.pathwayFoundEntities.hasValue() ? this.pathwayFoundEntities.value() : undefined
  );

  readonly foundEntities: Signal<FoundIdentifier[]> = computed(() => {
    const found = this.found();
    if (!found) return [];
    return [
      ...found.entities.map((entity) => ({
        id: entity.id,
        exp: entity.exp,
        entities: entity.mapsTo.reduce(
          (entities, i) => ({ [i.resource]: i.ids, ...entities }),
          {} as ResourceMap
        ),
      })),
      ...(found.interactors?.map((interactor) => ({
        id: interactor.id,
        exp: interactor.exp,
        entities: { [interactor.interactsWith.resource]: interactor.interactsWith.ids },
        interactors: interactor.mapsTo,
      })) || []),
    ];
  });

  readonly resources = computed(() => this.found()?.resources || []);
  readonly resourceColumnIds = computed(() => this.resources().map((r) => `entities-${r}`));
  readonly expressionColumnNames = computed(
    () => this.analysis.result()?.expression.columnNames || []
  );
  readonly expressionColumnIds = computed(() =>
    this.expressionColumnNames().map((_, i) => `exp-${i}`)
  );

  readonly expandedColumns = computed(() =>
    this.found()
      ? [
          'id',
          ...(this.analysis.hasInteractors() ? ['interactors'] : []),
          ...this.resourceColumnIds(),
          ...this.expressionColumnIds(),
        ]
      : []
  );

  resourceToIdentifiersPrefix = new Map<string, string>([
    ['UNIPROT', 'uniprot'],
    ['ENSEMBL', 'ensembl'],
    ['MIRBASE', 'mirbase'],
    ['CHEBI', 'chebi'],
    ['IUPHAR', 'iuphar.ligand'],
    ['NCBI_NUCLEOTIDE', 'nucleotide'],
  ]);
}

/**
 * A found identifier's key in a column: a list (interactors, a resource's
 * entities) by its length and then its items; a falsy value (an expression of
 * 0 among them) as a missing one.
 */
export function foundSortKey(row: FoundIdentifier, columnId: string): SortKey {
  const value = valueAtPath(row, columnId);
  if (Array.isArray(value)) return `${value.length}-${value.join('-')}`;
  return sortKey(value || undefined);
}
