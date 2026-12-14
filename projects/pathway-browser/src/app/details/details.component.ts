import { Component, computed, effect, inject, linkedSignal, untracked } from '@angular/core';
import { UntilDestroy } from '@ngneat/until-destroy';
import { AnalysisService } from '../services/analysis.service';
import { DataStateService } from '../services/data-state.service';
import { UrlStateService } from '../services/url-state.service';
import { MatTabGroup, MatTab, MatTabLabel, MatTabContent } from '@angular/material/tabs';
import { MatIcon } from '@angular/material/icon';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { DescriptionTabComponent } from './tabs/description-tab/description-tab.component';
import { MoleculeTabComponent } from './tabs/molecule-tab/molecule-tab.component';
import { ResultTabComponent } from './tabs/result-tab/result-tab.component';
import { ExpressionTabComponent } from './tabs/expression-tab/expression-tab.component';
import { InfoTabComponent } from './tabs/info-tab/info-tab.component';
import { DownloadTabComponent } from './tabs/download-tab/download-tab.component';
import { LegendTabComponent } from './tabs/legend-tab/legend-tab.component';
import { PhoneService } from '../shared/phone/phone';
import { ViewLegendService } from '../legend/view-legend.service';
import { IS_CURATOR } from '../../environments/environment';
import { ScrollableTabsDirective } from '../shared/scrollable-tabs/scrollable-tabs';
import type { SelectableObject } from '../services/event.service';

@Component({
  selector: 'cr-details-panel',
  templateUrl: './details.component.html',
  styleUrls: ['./details.component.scss'],
  standalone: true,
  imports: [
    MatTabGroup,
    MatTab,
    MatTabLabel,
    MatTabContent,
    MatIcon,
    MatProgressSpinner,
    DescriptionTabComponent,
    MoleculeTabComponent,
    ResultTabComponent,
    ExpressionTabComponent,
    InfoTabComponent,
    DownloadTabComponent,
    LegendTabComponent,
    ScrollableTabsDirective,
  ],
})
@UntilDestroy()
export class DetailsComponent {
  // The curator build is a tool, not the public site: several panels are
  // hidden there. Gated rather than commented out, which is how they went
  // missing from the public site in the first place.
  readonly isCurator = IS_CURATOR;

  protected analysis: AnalysisService = inject(AnalysisService);
  public dataState: DataStateService = inject(DataStateService);
  public state: UrlStateService = inject(UrlStateService);

  obj = this.dataState.selectedElement;

  /**
   * The phone's controls, where the legend is a tab of this panel (spec 034,
   * T026): a phone's width and a finger. A mouse in a narrow window keeps the
   * legend on the view's edge.
   */
  protected readonly phone = inject(PhoneService).phoneControls;
  /** The view's legend, for that tab: none on the overview. */
  protected readonly viewLegend = inject(ViewLegendService).legend;

  /**
   * The molecule tab's object: the selection, and while a new one loads, the
   * last one. The selection reads as nothing while it loads, and the tab was
   * drawn only while there was one, so every change of selection -- even one
   * inside the open pathway, which changes nothing but the highlighting --
   * destroyed the tab and built it again: its list vanished behind a spinner,
   * and the pathway's molecules were fetched again.
   */
  readonly moleculeTabObj = linkedSignal<
    { obj: SelectableObject | undefined; loading: boolean },
    SelectableObject | undefined
  >({
    source: () => ({ obj: this.obj(), loading: this.dataState.selectedElementLoading() }),
    computation: (source, previous) => source.obj ?? (source.loading ? previous?.value : undefined),
  });
  /**
   * Whether the molecule tab is being given the last selection as a stand-in
   * while a new one loads. It shows its list then but no highlighting: the
   * stand-in may belong to another pathway (opening a sub-pathway clears the
   * selection), and its highlights would mark the new pathway's molecules.
   */
  readonly moleculeTabPending = computed(() => !this.obj() && !!this.moleculeTabObj());
  readonly hasResult = computed(() => !!this.analysis.result());
  readonly hasDetail = computed(() => this.dataState.hasDetail());

  /**
   * The tab names, in the order the template renders them.
   *
   * This has to be derived rather than a fixed list: Results, Expression and
   * Download are only rendered outside the curator build, and Legend only with
   * the phone's controls, last so that it moves no other. A static array puts
   * the wrong name against an index as soon as one is absent. It was already
   * wrong that way once -- clicking Results wrote ?tab=expression -- and adding
   * the Expression tab back broke it again, so the ordering here has to mirror
   * the template exactly.
   */
  readonly tabs = computed<string[]>(() => [
    'details',
    'molecule',
    ...(this.isCurator ? [] : ['results', 'expression']),
    'info',
    ...(this.isCurator ? [] : ['download']),
    ...(this.phone() ? ['legend'] : []),
  ]);

  readonly selectedTabIndex = linkedSignal<number>(() =>
    Math.max(0, this.tabs().indexOf(this.state.tab() || 'info'))
  );

  constructor() {
    // Did the link that opened this panel name a tab? Captured once, before any
    // effect runs, because the effect below writes the tab into the URL as soon
    // as one is selected -- so reading it later cannot tell an explicit choice
    // from something we just set ourselves.
    const tabCameFromUrl = !!untracked(this.state.tab);

    effect(() => {
      const tab = this.tabs()[this.selectedTabIndex()] ?? null;
      // With no tab in the address the index falls back to Info, and writing that
      // back is filling in a default, not a choice: settled, so it replaces the
      // history entry. Written as a step of its own, it was the second entry for
      // a pathway opened from within the browser, which Back then had to undo
      // (#168). A tab the reader clicks still adds a step.
      // Only the fallback itself: a different tab is the reader's click, even
      // when the address had no tab, and that adds a step.
      // So is a tab the panel does not have (Legend, the width now wider than
      // a phone's or the pointer a mouse; spec 034, T026), which it falls back from.
      const current = untracked(this.state.tab);
      const fallback = current === null ? tab === 'info' : !this.tabs().includes(current);
      if (fallback) this.state.settle(() => this.state.tab.set(tab));
      else this.state.tab.set(tab);
    });

    effect(() => {
      // A shared link that says ?tab=download has to land on Download. These
      // branches are defaults for links that name no tab, and they used to run
      // unconditionally -- only the first checked -- so every deep link was
      // rewritten to details or results on arrival.
      //
      // Links without a tab keep the old behaviour, including moving to Results
      // when an analysis finishes, which is the point of running one.
      if (tabCameFromUrl) return;

      // A default, not a choice. The URL still has to say what is on screen so a
      // link is shareable, but being given a tab should not cost the reader a
      // press of Back the way choosing one does.
      this.state.settle(() => {
        if (this.state.section()) this.state.tab.set('details');
        else if (this.hasResult()) this.state.tab.set('results');
        else if (this.hasDetail()) this.state.tab.set('details');
        else this.state.tab.set('info');
      });
    });
  }
}
