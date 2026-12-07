import { computed, Injectable, signal } from '@angular/core';

/**
 * The legend of the view on show, a diagram's or an illustration's, as the
 * view offers it to be shown somewhere other than its own edge.
 */
export interface ViewLegend {
  /**
   * The legend's element, or one around it. Moved, not copied: a diagram's legend is a graph
   * of its own that the diagram keeps in step with it (hovering a molecule
   * marks its kind in the legend, a tap on a kind marks those in the diagram,
   * dark mode restyles both), and a copy would be a second graph that did none
   * of that.
   */
  readonly element: HTMLElement;
  /** Lays the legend out again for the box it is in now, if it does not itself. */
  readonly fit?: () => void;
}

/**
 * Where the view on show leaves its legend for the details panel's Legend tab,
 * which shows it on a phone in place of the tab on the view's edge (spec 034,
 * T026). Each view offers its legend when it is drawn and takes it back when it
 * goes; the overview has none. The embeddable diagram offers one too, and as
 * nothing there has a Legend tab, its legend stays where it is.
 */
@Injectable({ providedIn: 'root' })
export class ViewLegendService {
  private readonly offered = signal<{ owner: object; legend: ViewLegend } | null>(null);

  /** The legend of the view on show, or null for none (the overview). */
  readonly legend = computed(() => this.offered()?.legend ?? null);

  /** `owner`'s legend is the one on show. */
  offer(owner: object, legend: ViewLegend): void {
    this.offered.set({ owner, legend });
  }

  /** `owner` has gone; its legend with it, unless another view's is on show. */
  withdraw(owner: object): void {
    if (this.offered()?.owner === owner) this.offered.set(null);
  }
}
