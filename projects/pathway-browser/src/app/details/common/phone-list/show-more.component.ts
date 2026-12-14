import { Component, computed, input, model } from '@angular/core';
import { nextStep, showMoreLabel, STEP } from './phone-list';

/**
 * "Show N more" under a list cut short on a phone (spec 034, FR-016): each tap
 * shows another step of rows. Nothing when every row is shown.
 */
@Component({
  selector: 'cr-show-more',
  template: `
    @if (words(); as words) {
      <button type="button" class="show-more" (click)="more()">{{ words }}</button>
    }
  `,
  styles: `
    .show-more {
      min-height: 40px;
      margin-top: 8px;
      padding: 6px 14px;
      border: 1px solid var(--outline-variant);
      border-radius: 999px;
      background: none;
      color: var(--primary);
      font: inherit;
      font-size: 14px;
      font-weight: 500;
      cursor: pointer;

      &:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 1px;
      }
    }
  `,
})
export class ShowMoreComponent {
  /** How many rows are shown. */
  readonly shown = model.required<number>();
  readonly total = input.required<number>();
  readonly step = input(STEP);

  readonly words = computed(() => showMoreLabel(this.shown(), this.total(), this.step()));

  more() {
    this.shown.update((shown) => shown + nextStep(shown, this.total(), this.step()));
  }
}
