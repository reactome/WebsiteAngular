import { Component, effect, ElementRef, inject, viewChild } from '@angular/core';
import { DomPortal, DomPortalOutlet } from '@angular/cdk/portal';
import { AnalysisService } from '../../../services/analysis.service';
import { UrlStateService } from '../../../services/url-state.service';
import { ViewLegendService } from '../../../legend/view-legend.service';
import { AnalysisLegendComponent } from '../../../legend/analysis-legend/analysis-legend.component';

/** The class a view's legend has while this tab shows it, by which the view styles it here. */
const IN_LEGEND_TAB = 'in-legend-tab';

/**
 * The legend on a phone (spec 034, T026): the details panel's Legend tab, in
 * place of the tab on the view's right edge, which covered the diagram and is
 * hidden at a phone's width with a finger (`diagram/_controls.scss`). It shows what that tab
 * shows: the analysis's colour scale, with an analysis, and the view's own
 * legend, moved here from the edge while this tab is open and given back when
 * it closes. The overview has no legend, as on a desktop.
 */
@Component({
  selector: 'cr-legend-tab',
  imports: [AnalysisLegendComponent],
  templateUrl: './legend-tab.component.html',
  styleUrl: './legend-tab.component.scss',
})
export class LegendTabComponent {
  protected readonly analysis = inject(AnalysisService);
  protected readonly state = inject(UrlStateService);
  protected readonly legend = inject(ViewLegendService).legend;

  private readonly outlet = viewChild<ElementRef<HTMLElement>>('outlet');

  constructor() {
    effect((onCleanup) => {
      const legend = this.legend();
      const outlet = this.outlet()?.nativeElement;
      if (!legend || !outlet) return;
      const { element, fit } = legend;
      const portalOutlet = new DomPortalOutlet(outlet);
      portalOutlet.attach(new DomPortal(element));
      element.classList.add(IN_LEGEND_TAB);
      // Laid out again for each box it is given: this one first, then as the
      // panel is resized or the phone turned. The outlet's box, as the element
      // moved may have none of its own.
      const resized = fit && new ResizeObserver(() => fit());
      resized?.observe(outlet);
      onCleanup(() => {
        resized?.disconnect();
        element.classList.remove(IN_LEGEND_TAB);
        // Back to its place at the view's edge, where it is laid out again
        // when next opened. Detached, not disposed: disposing removes the
        // outlet too, where the next view's legend may be put.
        portalOutlet.detach();
      });
    });
  }
}
