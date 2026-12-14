import { afterNextRender, Directive, ElementRef, inject, Renderer2 } from '@angular/core';

/**
 * A control in a sortable column's header, beside the sort control rather than
 * inside it (spec 038, T011).
 *
 * Material's sort header puts all of a header's content inside its sort
 * control, an element with the role of a button: a button there is a control
 * inside a control, which a screen reader cannot reach as itself (axe's
 * `nested-interactive`). Material gives no place outside it, so once drawn the
 * control is moved out, to follow the sort control in the same header cell.
 *
 * Keys pressed on it are its own: the header sorts on Enter and Space, and
 * cancels the key, which would otherwise sort the column and keep the control
 * from working. A click is stopped for the same reason.
 */
@Directive({
  selector: '[crBesideSortHeader]',
  host: {
    '(click)': '$event.stopPropagation()',
    '(keydown.enter)': '$event.stopPropagation()',
    '(keydown.space)': '$event.stopPropagation()',
  },
})
export class BesideSortHeaderDirective {
  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const renderer = inject(Renderer2);
    afterNextRender({
      write: () => {
        const header = element.closest('[mat-sort-header]');
        if (header && element.parentElement !== header) renderer.appendChild(header, element);
      },
    });
  }
}
