import { Component, input, model } from '@angular/core';
import type { Chip } from './phone-list';

/**
 * A row of filter chips over a list on a phone (spec 034, FR-016): one chosen
 * at a time, each with the number of rows it leaves. A chip that leaves none
 * cannot be chosen, unless it is the one chosen.
 */
@Component({
  selector: 'cr-filter-chips',
  template: `
    <div class="chips" role="group" [attr.aria-label]="label()">
      @for (chip of chips(); track chip.key) {
        <button
          type="button"
          class="chip"
          [attr.aria-pressed]="selected() === chip.key"
          [disabled]="chip.count === 0 && selected() !== chip.key"
          (click)="selected.set(chip.key)"
        >
          <!-- &ngsp; keeps a space between the two, for a screen reader's name -->
          <span class="chip-label">{{ chip.label }}</span>&ngsp;<span class="chip-count">{{
            chip.count.toLocaleString('en')
          }}</span>
        </button>
      }
    </div>
  `,
  styleUrl: './filter-chips.component.scss',
})
export class FilterChipsComponent<K extends string> {
  readonly chips = input.required<readonly Chip<K>[]>();
  /** What the group is named for a screen reader: "Filter other forms". */
  readonly label = input.required<string>();
  readonly selected = model.required<K>();
}
