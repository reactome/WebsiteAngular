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

  private live(query: string): Signal<boolean> {
    // observe() answers at once with the current state, then each change.
    return toSignal(this.observer.observe(query).pipe(map((state) => state.matches)), {
      requireSync: true,
    });
  }
}
