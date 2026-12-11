import {
  afterEveryRender,
  afterNextRender,
  DestroyRef,
  Directive,
  ElementRef,
  inject,
  input,
  model,
} from '@angular/core';
import { dividerKeyTarget, sheetKeyTarget, type SheetHeight } from './layout';

/**
 * Makes one of angular-split's gutters a window splitter as WAI-ARIA describes
 * it, from the custom gutter template drawn inside it.
 *
 * The gutter itself is the library's: it takes the focus and the drag, and
 * already says it is a separator. What it says about itself is not quite right
 * for these panels -- its orientation is the split's (a horizontal split's
 * divider is a vertical line), its value is the share of whichever area comes
 * first (the diagram, above the details panel), it names no panel, and its
 * arrow keys move 50 pixels with no Home or End. So this puts the panel's own
 * description on the gutter after every render, which is after the library has
 * written its own, and takes the keys it handles before the library sees them.
 */
@Directive({ selector: '[crDivider]' })
export class DividerDirective {
  /** What the divider does, read out: "Resize the hierarchy panel". */
  readonly label = input.required<string>({ alias: 'crDivider' });
  /** The id of the panel it resizes. */
  readonly controls = input.required<string>();
  /** The line's own direction: the divider beside the hierarchy is vertical. */
  readonly orientation = input.required<'vertical' | 'horizontal'>();
  /** Which side of the line that panel lies on. */
  readonly panel = input.required<'before' | 'after'>();
  /**
   * The panel's share, in percent, of the split's length; a key that moves the
   * divider sets it here at once, so a second press before the page has
   * redrawn steps on from the first.
   */
  readonly value = model.required<number>();
  readonly min = input(0);
  readonly max = input(100);
  /**
   * A phone's sheet (spec 034, FR-027): the heights' shares the keys step
   * between, in place of a few percent at a time; none on a desktop.
   */
  readonly heights = input<Record<SheetHeight, number> | undefined>(undefined);
  /** What the value is read out as, in place of its percent: "Half height". */
  readonly valueText = input<string | undefined>(undefined);

  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    afterEveryRender({ write: () => this.describe() });

    const onKey = (event: KeyboardEvent) => this.onKey(event);
    let split: HTMLElement | null = null;
    afterNextRender(() => {
      // On the split, capturing: before the event reaches the gutter, where the
      // library listens, so a key handled here is not handled twice.
      split = this.gutter()?.parentElement ?? null;
      split?.addEventListener('keydown', onKey, { capture: true });
    });
    inject(DestroyRef).onDestroy(() =>
      split?.removeEventListener('keydown', onKey, { capture: true })
    );
  }

  private gutter(): HTMLElement | null {
    const gutter = this.element.parentElement;
    return gutter?.classList.contains('as-split-gutter') ? gutter : null;
  }

  private onKey(event: KeyboardEvent) {
    if (event.target !== this.gutter() || event.altKey || event.ctrlKey || event.metaKey) return;
    const heights = this.heights();
    const target = heights
      ? sheetKeyTarget(event.key, this.value(), heights)
      : dividerKeyTarget(
          event.key,
          event.shiftKey,
          this.value(),
          { min: this.min(), max: this.max() },
          this.orientation(),
          this.panel()
        );
    if (target === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (target !== this.value()) this.value.set(target);
  }

  private describe() {
    const gutter = this.gutter();
    if (!gutter) return;
    const now = Math.round(this.value());
    const attributes: Record<string, string> = {
      'aria-label': this.label(),
      'aria-controls': this.controls(),
      'aria-orientation': this.orientation(),
      'aria-valuenow': String(now),
      'aria-valuemin': String(Math.round(this.min())),
      'aria-valuemax': String(Math.round(this.max())),
      'aria-valuetext': this.valueText() ?? `${now}%`,
    };
    for (const [name, value] of Object.entries(attributes)) {
      if (gutter.getAttribute(name) !== value) gutter.setAttribute(name, value);
    }
  }
}
