import { Component, computed, input, inject } from '@angular/core';
import { AnalysisService, PaletteName } from '../../services/analysis.service';
import { UrlStateService } from '../../services/url-state.service';
import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { MatTooltip } from '@angular/material/tooltip';
import { MatIcon } from '@angular/material/icon';
import { legendPins } from './legend-pins';

@Component({
  selector: 'cr-analysis-legend',
  imports: [NgTemplateOutlet, MatTooltip, MatIcon, DecimalPipe],
  templateUrl: './analysis-legend.component.html',
  styleUrl: './analysis-legend.component.scss',
})
export class AnalysisLegendComponent {
  analysis = inject(AnalysisService);
  state = inject(UrlStateService);

  readonly radius = input(10);
  readonly viewBox = computed(() => `0 -1 ${this.radius() * 2} ${this.radius()}`);
  readonly d = computed(
    () =>
      `M -1 0
    h 1
    a ${this.radius()} ${this.radius()} 0 0 1 ${this.radius()} ${this.radius()}
    a ${this.radius()} ${this.radius()} 0 0 1 ${this.radius()} -${this.radius()}
    h 1
    v -3
    H 0
    Z`
  );

  readonly floating = input(true);
  /**
   * The values of the entity hovered or selected in the diagram, its hit
   * components' for a complex or set (#154): marked on the gradient, with
   * their median, where the analysis has values to mark (an expression
   * analysis, not an over-representation one, whose found entities all read 0).
   */
  readonly values = input<readonly number[]>([]);
  readonly pins = computed(() => {
    if (this.analysis.result()?.expression.min === undefined) return [];
    if (this.analysis.type() === 'GSA_REGULATION') return [];
    return legendPins(this.values(), this.analysis.palette().domainRange);
  });
  readonly name = computed(() => this.state.sample() || 'FDR');

  selectingPalette = false;

  selectPalette(palette: PaletteName) {
    this.state.palette.set(palette);
    this.selectingPalette = false;
  }
}
