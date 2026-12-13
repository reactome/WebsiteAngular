import { afterEveryRender, Directive, ElementRef, inject } from '@angular/core';

/**
 * A tab group whose tab bodies a keyboard can scroll (spec 038, T011).
 *
 * Material scrolls a tab's content in its own element, inside the tab panel,
 * and gives it no Tab stop: a tab of text alone (the details panel's Info, or
 * a tab's description before anything is chosen) was left to the browser,
 * which Chromium and Firefox make focusable and Safari does not (axe's
 * `scrollable-region-focusable`). Each body's scrolling element takes the
 * focus, so the arrows and Page Down scroll it in every browser. A hidden
 * tab's body is inert, so only the tab on show is in the Tab order.
 *
 * Set here, once, for every tab of the group, rather than on each tab's own
 * content; a body Material adds later (a tab shown only on a phone) is given
 * it when it is drawn.
 */
@Directive({ selector: 'mat-tab-group[crScrollableTabs]' })
export class ScrollableTabsDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    afterEveryRender({
      write: () => {
        for (const body of this.host.querySelectorAll<HTMLElement>(
          ':scope > .mat-mdc-tab-body-wrapper > .mat-mdc-tab-body > .mat-mdc-tab-body-content:not([tabindex])'
        ))
          body.tabIndex = 0;
      },
    });
  }
}
