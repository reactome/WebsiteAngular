import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { CustomInteraction } from '../../../interactors/model/interactor.model';
import { CONTENT_QUERY } from '../../../../environments/environment';
import {
  MatTable,
  MatColumnDef,
  MatHeaderCell,
  MatCell,
  MatHeaderCellDef,
  MatCellDef,
  MatHeaderRow,
  MatRow,
  MatHeaderRowDef,
  MatRowDef,
} from '@angular/material/table';
import { MatAnchor } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { DecimalPipe } from '@angular/common';
import { PhoneService } from '../../../shared/phone/phone';
import { FilterChipsComponent } from '../phone-list/filter-chips.component';
import { ShowMoreComponent } from '../phone-list/show-more.component';
import { FIRST_ROWS, withAll } from '../phone-list/phone-list';

/** The phone's chips over the interactors: whether Reactome has entities for each. */
type InReactome = 'in' | 'out';

@Component({
  selector: 'cr-interactors-table',
  templateUrl: './interactors-table.component.html',
  styleUrls: ['../phone-list/cards.scss', './interactors-table.component.scss'],
  standalone: true,
  imports: [
    MatTable,
    MatColumnDef,
    MatHeaderCell,
    MatCell,
    MatHeaderCellDef,
    MatCellDef,
    MatHeaderRow,
    MatRow,
    MatHeaderRowDef,
    MatRowDef,
    MatAnchor,
    MatIcon,
    MatTooltip,
    DecimalPipe,
    FilterChipsComponent,
    ShowMoreComponent,
  ],
})
export class InteractorsTableComponent {
  /** At phone width each interactor is a card, with chips (spec 034, FR-016). */
  readonly isPhone = inject(PhoneService).isPhone;
  readonly interactors = input.required<CustomInteraction[]>();

  readonly rows = computed(() => {
    const interactors = this.interactors();
    return interactors.map((interactor) => ({
      ...interactor,
      finalGeneName: interactor.geneName?.[0] || interactor.variantIdentifier,
      formattedIdentifier: `${interactor.databaseName}:${interactor.identifier}`,
    }));
  });

  /** The chips: all, those with entities in Reactome, those with none; none when all are one kind. */
  readonly chips = computed(() => {
    const rows = this.rows();
    const inReactome = rows.filter((row) => row.entitiesCount > 0).length;
    return withAll<InReactome>(rows.length, [
      { key: 'in', label: 'In Reactome', count: inReactome },
      { key: 'out', label: 'Not in Reactome', count: rows.length - inReactome },
    ]);
  });
  readonly chip = linkedSignal<CustomInteraction[], string>({
    source: this.interactors,
    computation: () => 'all',
  });
  readonly filtered = computed(() => {
    const chip = this.chip();
    return this.rows().filter((row) => chip === 'all' || (chip === 'in') === row.entitiesCount > 0);
  });
  /** How many cards are shown: the first few again for each filter. */
  readonly shown = linkedSignal<unknown[], number>({
    source: this.filtered,
    computation: () => FIRST_ROWS,
  });

  // displayedColumns: string[] = Object.keys(this.rows()[0] || {});
  displayedColumns = [
    'geneName',
    'identifier',
    'speciesName',
    'entitiesCount',
    'evidenceCount',
    'score',
  ];

  protected readonly CONTENT_QUERY = CONTENT_QUERY;
}
