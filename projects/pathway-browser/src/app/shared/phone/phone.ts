import { BreakpointObserver } from '@angular/cdk/layout';
import { inject, Injectable, Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';

/**
 * A phone, as spec 034 has it (research R1): a viewport 700 CSS pixels wide or
 * narrower, the width the Pathway Browser's viewport has always used. The
 * stylesheets have the same number from `_phone.scss`'s `$phone-width`, and
 * `phone.spec.ts` holds the two to one value.
 */
export const PHONE_WIDTH_PX = 700;
export const PHONE_QUERY = `(max-width: ${PHONE_WIDTH_PX}px)`;

/**
 * A reader who points with a finger: the primary pointer is coarse (research
 * R4). Not `any-pointer`, which would give a laptop with a touch screen and a
 * mouse the touch words.
 */
export const COARSE_POINTER_QUERY = '(pointer: coarse)';

/**
 * Where the views have the phone's controls (spec 034, FR-021): a phone's width
 * and a finger. A desktop reader in a narrow window, or zoomed to 400% (WCAG
 * 1.4.10), points with a mouse and keeps the direction pad, the zoom slider,
 * the minimap and the legend's tab on the view's edge; a pinch and a drag, and
 * so a lone Fit button, are a finger's. `_controls.scss`'s `phone-controls`
 * asks the same.
 */
export const PHONE_CONTROLS_QUERY = `${PHONE_QUERY} and ${COARSE_POINTER_QUERY}`;

/**
 * The two signals the phone layout decides by, read live: they change as a
 * phone turns or a window is resized, where a one-time `matchMedia` read kept
 * whatever the page started with. Through the CDK's `BreakpointObserver`, which
 * answers false where there is no `matchMedia` (a server render, a test
 * without one).
 */
@Injectable({ providedIn: 'root' })
export class PhoneService {
  private readonly observer = inject(BreakpointObserver);

  /** Whether the viewport is a phone's (`PHONE_QUERY`). */
  readonly isPhone: Signal<boolean> = this.live(PHONE_QUERY);

  /** Whether the reader points with a finger (`COARSE_POINTER_QUERY`). */
  readonly pointerCoarse: Signal<boolean> = this.live(COARSE_POINTER_QUERY);

  /**
   * Whether the views have the phone's controls (`PHONE_CONTROLS_QUERY`): Fit
   * in place of the pad, slider and minimap, and the legend in the details
   * panel's Legend tab in place of the view's edge. Everything else a phone
   * changes (the top bar, the drawer, the details' layout) follows `isPhone`.
   */
  readonly phoneControls: Signal<boolean> = this.live(PHONE_CONTROLS_QUERY);

  private live(query: string): Signal<boolean> {
    // observe() answers at once with the current state, then each change.
    return toSignal(this.observer.observe(query).pipe(map((state) => state.matches)), {
      requireSync: true,
    });
  }
}
