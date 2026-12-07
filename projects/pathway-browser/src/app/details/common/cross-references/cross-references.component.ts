import { Component, computed, input, inject, linkedSignal } from '@angular/core';
import { EntityService } from '../../../services/entity.service';
import { DatabaseIdentifier } from '../../../model/graph/database-identifier.model';
import { KeyValuePipe } from '@angular/common';
import { SortByTextPipe } from '../../../pipes/sort-by-text.pipe';
import { PhoneService } from '../../../shared/phone/phone';
import { FilterChipsComponent } from '../phone-list/filter-chips.component';
import { ShowMoreComponent } from '../phone-list/show-more.component';
import { databaseChips, FIRST_ROWS, inDatabaseChip } from '../phone-list/phone-list';

@Component({
  selector: 'cr-cross-references',
  templateUrl: './cross-references.component.html',
  imports: [KeyValuePipe, SortByTextPipe, FilterChipsComponent, ShowMoreComponent],
  styleUrls: ['../phone-list/cards.scss', './cross-references.component.scss'],
})
export class CrossReferencesComponent {
  private entity = inject(EntityService);
  /** At phone width the identifiers are cards, with chips by database (spec 034, FR-016). */
  readonly isPhone = inject(PhoneService).isPhone;

  readonly crossRefs = input.required<DatabaseIdentifier[]>();

  readonly crossReferences = computed(() => {
    if (this.crossRefs().length == 0) return new Map<string, DatabaseIdentifier[]>();
    const refs = [...this.crossRefs()];
    const grouped = this.entity.getGroupedData(refs, (ref) => ref.databaseName);
    // Sort the identifiers within each database group so e.g. RefSeq IDs
    // come out in stable, human-friendly order. numeric: true keeps
    // "NM_000546.5" before "NM_000546.10" instead of lexicographic.
    for (const list of grouped.values()) {
      list.sort((a, b) =>
        a.identifier.localeCompare(b.identifier, undefined, { numeric: true, sensitivity: 'base' })
      );
    }
    return grouped;
  });

  /** Every identifier, in the desktop's order: by database, then as each database's are sorted. */
  private readonly ordered = computed(() =>
    [...this.crossReferences()].sort(([a], [b]) => a.localeCompare(b)).flatMap(([, refs]) => refs)
  );

  readonly chips = computed(() => databaseChips(this.ordered()));
  /** The chip chosen: All again for another list. */
  readonly chip = linkedSignal<DatabaseIdentifier[], string>({
    source: this.crossRefs,
    computation: () => 'all',
  });
  readonly filtered = computed(() => {
    const chip = this.chip();
    const chips = this.chips();
    return this.ordered().filter((ref) => inDatabaseChip(chip, ref.databaseName, chips));
  });
  /** How many cards are shown: the first few again for each filter. */
  readonly shown = linkedSignal<DatabaseIdentifier[], number>({
    source: this.filtered,
    computation: () => FIRST_ROWS,
  });
}
