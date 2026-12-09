import { afterNextRender, Component, DestroyRef, ElementRef, inject, signal } from '@angular/core';

/** Where the hint's dismissal is kept: this browser only (spec 034, FR-023). */
export const TOUCH_HINT_KEY = 'reactome-hint-diagram-touch';

/** Whether this browser has put the hint away. Storage that throws counts as no. */
function dismissedBefore(): boolean {
  try {
    return localStorage.getItem(TOUCH_HINT_KEY) === 'dismissed';
  } catch {
    return false;
  }
}

/** Remembers the dismissal if the browser lets us; the hint goes either way. */
function remember(): void {
  try {
    localStorage.setItem(TOUCH_HINT_KEY, 'dismissed');
  } catch {
    // Storage refused (blocked or full): the hint is gone for this page only.
  }
}

/**
 * The one-time hint over a diagram on a phone (spec 034, FR-023): "Pinch to
 * zoom · tap a molecule". It goes for good with its ✕ or with the reader's
 * first touch on the diagram, which is the hint taken.
 *
 * Shown only where the page asks for the phone's controls: hidden by
 * `diagram/_controls.scss` and shown at phone width to a finger by its
 * `phone-controls`, as the Fit button is, so the embeddable diagram never shows
 * it. Its text lets touches through to the diagram beneath.
 */
@Component({
  selector: 'cr-touch-hint',
  standalone: true,
  templateUrl: './touch-hint.component.html',
  styleUrl: './touch-hint.component.scss',
})
export class TouchHintComponent {
  protected readonly shown = signal(!dismissedBefore());

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const view = host.parentElement;
      if (!view || !this.shown()) return;
      const touched = (event: PointerEvent) => {
        if (event.pointerType === 'touch') this.dismiss();
      };
      view.addEventListener('pointerdown', touched, { capture: true });
      destroyRef.onDestroy(() =>
        view.removeEventListener('pointerdown', touched, { capture: true })
      );
    });
  }

  dismiss(): void {
    if (!this.shown()) return;
    this.shown.set(false);
    remember();
  }
}
