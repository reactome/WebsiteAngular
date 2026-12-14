import { Component, output } from '@angular/core';

/**
 * The one control a view keeps on a phone (spec 034, FR-021): Fit, which shows
 * the whole diagram, illustration or overview again after a pinch and a drag.
 * Its corners are the Fit at the centre of the desktop's direction pad.
 *
 * Shown only where the page asks for the phone's controls: hidden by
 * `diagram/_controls.scss`, shown at phone width to a finger by its
 * `phone-controls`, which the site includes and the embeddable diagram does not.
 */
@Component({
  selector: 'cr-fit-button',
  standalone: true,
  templateUrl: './fit-button.component.html',
  styleUrl: './fit-button.component.scss',
})
export class FitButtonComponent {
  /** The reader asked to see the whole view again. */
  readonly fit = output<void>();
}
