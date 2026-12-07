import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { PhoneService } from '../../../shared/phone/phone';

let nextId = 0;

/**
 * An analysis type's description (spec 034, T031, FR-028). Above phone width it
 * is the projected text as it always was: the host and its wrapper take no box
 * of their own (`display: contents`), so the page lays out as before. At phone
 * width it is one sentence, `summary`, taken from that text, and a "More about
 * this" button that shows the full text in its place.
 */
@Component({
  selector: 'cr-type-description',
  templateUrl: './type-description.component.html',
  styleUrl: './type-description.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TypeDescriptionComponent {
  readonly isPhone = inject(PhoneService).isPhone;

  /** The one sentence shown at phone width while the full text is closed. */
  readonly summary = input.required<string>();

  /** Whether the full text is shown at phone width. */
  readonly open = signal(false);

  /** The full text's id, for the button's `aria-controls`. */
  readonly textId = `analysis-type-description-${nextId++}`;

  toggle(): void {
    this.open.update((open) => !open);
  }
}
