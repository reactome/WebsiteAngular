import { PageHead, objectDescription } from '../../../../website-angular/src/utils/page-head';
import { pageTitle } from '../../../../website-angular/src/utils/page-title';
import { cutAtWord, summaryOf } from '../../../../website-angular/src/utils/site-text';
import { StateMessageComponent } from '../../../../website-angular/src/app/shared/state-message/state-message.component';
import { stillWaiting } from '../../../../website-angular/src/app/shared/state-message/still-waiting';
import {
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  linkedSignal,
  model,
  signal,
  untracked,
  viewChild,
  WritableSignal,
} from '@angular/core';
import { DiagramComponent } from '../diagram/diagram.component';
import { InteractorsComponent } from '../interactors/interactors.component';
import { SpeciesService } from '../services/species.service';
import { InteractorService } from '../interactors/services/interactor.service';
import { InteractorThresholdComponent } from '../interactors/interactor-threshold/interactor-threshold.component';
import { UntilDestroy } from '@ngneat/until-destroy';
import { AnalysisService, RESULT_GONE } from '../services/analysis.service';
import { DarkService } from '../services/dark.service';
import { EventService } from '../services/event.service';
import { UrlStateService } from '../services/url-state.service';
import { NgTemplateOutlet } from '@angular/common';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { GeneralService } from '../services/general.service';
import { DataStateService } from '../services/data-state.service';
import { isPathway } from '../services/utils';
import { Pathway } from '../model/graph/event/pathway.model';
import { CitationService } from '../services/citation.service';
import { of } from 'rxjs';
import { rxResource } from '@angular/core/rxjs-interop';
import { IS_CURATOR, SHOW_DELTASIGNAL } from '../../environments/environment';
import { FigureService } from '../details/tabs/description-tab/figure/figure.service';
import { ResultsViewService } from '../details/tabs/result-tab/results-view.service';
// angular-split 20 renamed IOutputData -> SplitGutterInteractionEvent; same
// shape ({gutterNum, sizes}).
import { SplitGutterInteractionEvent, AngularSplitModule } from 'angular-split';
import { EhldComponent } from '../ehld/ehld.component';
import { ViewLegendService } from '../legend/view-legend.service';
import { ReacfoamComponent } from '../reacfoam/reacfoam.component';
import { FoamTreeBuildService } from '../reacfoam/foamtree-build';
import { SpeciesComponent } from '../species/species.component';
import { EventHierarchyComponent } from '../event-hierarchy/event-hierarchy.component';
import { DetailsComponent } from '../details/details.component';
import { SearchComponent } from './search/search.component';
import { MatIcon } from '@angular/material/icon';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { MatRipple } from '@angular/material/core';
import { MatTooltip } from '@angular/material/tooltip';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatDivider } from '@angular/material/divider';

import { AnalysisFormComponent } from './analysis-form/analysis-form.component';
import { FormsModule } from '@angular/forms';
import { MatRadioButton, MatRadioGroup } from '@angular/material/radio';
import { DeltaSignalPanelComponent } from '../deltasignal/deltasignal-panel.component';
import { MatDialog } from '@angular/material/dialog';
import {
  ANALYSIS_DETAIL_SHARE,
  DEFAULT_DETAIL_SHARE,
  defaultDetailShare,
  defaultHierarchyShare,
  followPhone,
  type LayoutControl,
  nearestSheetHeight,
  type SheetHeight,
  sheetShares,
  togglePanels,
  TOUR_VIDEO_URL,
} from './layout';
import { PhoneService } from '../shared/phone/phone';
import { DividerDirective } from './divider.directive';
import { TourDialogComponent } from './tour-dialog/tour-dialog.component';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import { SheetSummaryComponent } from './sheet-summary/sheet-summary.component';

const DETAIL_MIN_HEIGHT = 0;

/**
 * The details panel's tabs only a reader chooses: a link naming one opens a
 * phone's sheet at half. The others are defaults the panel writes itself.
 */
const CHOSEN_TABS: ReadonlySet<string> = new Set(['molecule', 'expression', 'download', 'legend']);

/**
 * How long the sheet takes to rise, in ms: angular-split's transition (0.3 s)
 * and a frame or two for the views to learn their new size.
 */
const SHEET_SETTLE_MS = 400;

/** How far a finger on the sheet's handle moves before it drags rather than taps, in px. */
const SHEET_TAP_SLOP = 6;

/** The sheet's heights as the divider reads them out. */
const SHEET_HEIGHT_TEXT: Record<SheetHeight, string> = {
  peek: "Peek: the pathway's name",
  half: 'Half height',
  full: 'Full height',
};

const DROPDOWN_DURATION = 500;

/** A stable id, whose address is canonical before its pathway has answered (as the server's). */
const STABLE_ID = /^R-[A-Z]{3}-\d+$/;

@Component({
  selector: 'cr-viewport',
  templateUrl: './viewport.component.html',
  styleUrls: ['./viewport.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [
    AngularSplitModule,
    NgTemplateOutlet,
    SearchComponent,
    MatIcon,
    SpeciesComponent,
    InteractorsComponent,
    EventHierarchyComponent,
    MatSlideToggle,
    FormsModule,
    MatProgressSpinner,
    MatRipple,
    MatTooltip,
    MatMenu,
    MatMenuItem,
    MatMenuTrigger,
    MatButton,
    MatIconButton,
    MatRadioGroup,
    MatRadioButton,
    DiagramComponent,
    EhldComponent,
    ReacfoamComponent,
    DetailsComponent,
    AnalysisFormComponent,
    InteractorThresholdComponent,
    DeltaSignalPanelComponent,
    DividerDirective,
    MatDivider,
    CdkTrapFocus,
    SheetSummaryComponent,
    StateMessageComponent,
  ],
})
@UntilDestroy()
export class ViewportComponent {
  public speciesService: SpeciesService = inject(SpeciesService);
  private interactorService: InteractorService = inject(InteractorService);
  private figure: FigureService = inject(FigureService);
  /** The analysis results' List / Overview on a phone (spec 034, FR-030). */
  private readonly resultsView = inject(ResultsViewService);
  /** The details panel fills the content for the results' list on a phone. */
  private readonly resultsListFills = computed(
    () => this.isPhone() && this.resultsView.listFills()
  );
  public analysis: AnalysisService = inject(AnalysisService);
  public dark: DarkService = inject(DarkService);
  public eventService: EventService = inject(EventService);
  public state: UrlStateService = inject(UrlStateService);
  public general: GeneralService = inject(GeneralService);
  public dataState: DataStateService = inject(DataStateService);
  public citation: CitationService = inject(CitationService);
  private readonly dialog = inject(MatDialog);

  /**
   * A phone's width (proposal, UI review of 23 Nov 2026): the diagram first, the
   * event tree opened from the Layout menu and then most of the width, as a
   * drawer. Side by side, the tree took half a phone and cut every name short.
   */
  protected readonly isPhone = inject(PhoneService).isPhone;
  private readonly layout = followPhone(this.isPhone);

  /**
   * Which panels the reader has chosen to show from the Layout menu, back to
   * the width's default when a phone turns or a window crosses a phone's.
   */
  readonly panels = this.layout.panels;

  /**
   * The hierarchy's share of the width, as last dragged. Bound rather than left
   * to the library, which re-derives both areas' sizes whenever one is hidden
   * and would put a dragged width back to the default.
   */
  readonly hierarchyShare = this.layout.hierarchyShare;
  /**
   * Whether the way home is drawn in the hierarchy panel, over its search row.
   * Not when the panel is closed, and not when it has been dragged narrow: the
   * panel has no minimum, and dragged to nothing it took the logo with it,
   * leaving no way home on screen. Below this share of the width it moves to
   * the top bar instead.
   */
  readonly homeInPanel = computed(
    () => !this.isPhone() && this.panels().hierarchy && this.hierarchyShare() >= 12
  );

  onSideDragEnd($event: SplitGutterInteractionEvent) {
    this.hierarchyShare.set($event.sizes[0] as number);
  }

  /**
   * Puts the bottom of the hierarchy's species row, and of the diagram, where
   * the dividers' stylesheet reads them, measured from the top of the page.
   */
  private placeDividerStrips() {
    const container = this.container().nativeElement;
    const top = container.getBoundingClientRect().top;
    const bottom = (element: ElementRef<HTMLElement>) =>
      `${element.nativeElement.getBoundingClientRect().bottom - top}px`;
    container.style.setProperty('--hierarchy-head', bottom(this.speciesRow()));
    container.style.setProperty('--view-bottom', bottom(this.viewArea()));
  }

  /** A double-click on the divider beside the hierarchy: its first width again. */
  resetHierarchy() {
    this.hierarchyShare.set(defaultHierarchyShare(this.isPhone()));
  }

  toggleLayout(control: LayoutControl) {
    this.panels.update((layout) => togglePanels(layout, control));
  }

  /** Whether there is a tour video to offer (#446: not until a new one is made). */
  readonly hasTour = TOUR_VIDEO_URL !== undefined;

  openTour() {
    this.dialog.open(TourDialogComponent, { maxWidth: '95vw', autoFocus: 'dialog' });
  }

  readonly pathwayId = this.state.pathwayId as WritableSignal<string>;

  // Ancestors are part of deciding what to draw (see hasDiagram), so keep the
  // spinner up until they have settled too - otherwise the "no diagram" notice
  // flashes for pathways that do have one further up their lineage.
  readonly loadingPathwayData = computed(
    () => this.dataState._currentPathway.isLoading() || this.dataState.ancestorsLoading()
  );
  /** Loading long enough for a reader to wonder: the view says it is still working. */
  readonly stillWaiting = stillWaiting(this.loadingPathwayData);
  readonly hasEHLD = computed(() => this.dataState.currentPathway()?.hasEHLD === true);
  // An event without a diagram of its own is still drawable when an ancestor
  // has one - cr-diagram walks up, renders the parent and selects the event,
  // e.g. the subpathway /R-HSA-69541 or the reaction /R-HSA-9824849.
  // An event with neither, such as a newly cloned curation pathway that hangs
  // off no top-level pathway, has nothing to draw and gets a notice instead.
  readonly hasDiagram = computed(() => {
    const event = this.dataState.currentPathway();
    if (!event) return false;
    if (isPathway(event) && event.hasDiagram) return true;
    return (event.ancestors || []).some((ancestor) => isPathway(ancestor) && ancestor.hasDiagram);
  });
  readonly title = computed(() => this.dataState.currentPathway()?.displayName);

  /**
   * The phone bar's line under the name (spec 034, T023): the species and the
   * stable id of the pathway on show, or the species alone on the overview.
   */
  readonly phoneSpecies = computed(
    () =>
      this.dataState.currentPathway()?.speciesName ??
      this.speciesService.currentSpecies().displayName
  );
  readonly phoneId = computed(() => this.dataState.currentPathway()?.stId ?? this.pathwayId());

  /**
   * Whether the hierarchy's drawer is open (spec 034, T025): a phone's alone,
   * and closed whenever the width crosses a phone's.
   */
  readonly drawerOpen = linkedSignal({ source: this.isPhone, computation: () => false });
  /** The bar's button the drawer was opened from, which has the focus back. */
  private drawerOpener: 'hierarchy' | 'search' = 'hierarchy';
  // Read as elements: the names alone give the buttons' components.
  private readonly drawerButton = viewChild<unknown, ElementRef<HTMLButtonElement>>(
    'drawerButton',
    { read: ElementRef }
  );
  private readonly searchButton = viewChild<unknown, ElementRef<HTMLButtonElement>>(
    'searchButton',
    { read: ElementRef }
  );
  private readonly drawerClose = viewChild<unknown, ElementRef<HTMLButtonElement>>('drawerClose', {
    read: ElementRef,
  });
  private readonly search = viewChild(SearchComponent);
  private readonly eventHierarchy = viewChild(EventHierarchyComponent);
  private readonly injector = inject(Injector);

  /**
   * Opens the drawer, on the current pathway: from the hierarchy button with
   * the focus on its close button, from the search icon with it in the search.
   * The bar's search is the drawer's: one search, its results kept between
   * openings, rather than a second under the bar with results of its own.
   */
  openDrawer(from: 'hierarchy' | 'search') {
    this.drawerOpener = from;
    this.drawerOpen.set(true);
    afterNextRender(
      () => {
        const field = from === 'search' ? this.search()?.query().nativeElement : undefined;
        (field ?? this.drawerClose()?.nativeElement)?.focus();
        this.eventHierarchy()?.revealCurrent();
      },
      { injector: this.injector }
    );
  }

  /**
   * Closes the drawer, the focus back on the button it was opened from: on the
   * close button, the scrim, Escape, and a choice in it (a pathway or a
   * reaction in the tree, a result in the search).
   */
  closeDrawer() {
    if (!this.drawerOpen()) return;
    this.drawerOpen.set(false);
    const opener = this.drawerOpener === 'search' ? this.searchButton() : this.drawerButton();
    opener?.nativeElement.focus();
  }

  /** Escape in the drawer, unless a panel in it (the species') took it first. */
  onDrawerEscape(event: Event) {
    if (event.defaultPrevented) return;
    this.closeDrawer();
  }

  /**
   * The view's legend, which the phone menu's Legend opens in the details
   * panel's Legend tab (spec 034, T026): none on the overview.
   */
  protected readonly viewLegend = inject(ViewLegendService).legend;

  /** Whether the views have the phone's controls, the Legend tab among them (FR-021). */
  private readonly phoneControls = inject(PhoneService).phoneControls;

  /** The view whose edge legend the menu's Legend slides with a mouse: none on the overview. */
  private readonly ehld = viewChild(EhldComponent);
  /** The overview, which the sheet's Up a level asks (spec 034, T030). */
  protected readonly reacfoam = viewChild(ReacfoamComponent);
  /** The FoamTree the overview draws with, loaded when the overview is first shown. */
  protected readonly foamTreeBuild = inject(FoamTreeBuildService);
  private readonly legendHolder = computed(() => this.diagram() ?? this.ehld());

  /**
   * The phone menu's Legend. With a finger the legend is the details panel's
   * Legend tab, which it selects; with a mouse in a narrow window the legend
   * stays on the view's edge (the tab is not there), which it slides out or
   * back as the edge tab's own button does.
   */
  openLegend() {
    if (this.phoneControls()) this.openTab('legend');
    else this.legendHolder()?.toggleLegendAtItsWidth();
  }

  /**
   * The phone menu's Download and Legend: the details panel's tab, as a click on
   * that tab selects it, with the panel brought back if the reader hid it or a
   * dropdown (the analysis form, Perturb) had taken its place.
   */
  openTab(tab: 'download' | 'legend') {
    if (this.dropdown()) this.closeAnalysis();
    if (!this.panels().details) this.toggleLayout('details');
    // On a phone, a sheet at peek shows no tab: up to half, where it does.
    if (this.sheet() === 'peek') this.sheet.set('half');
    this.state.tab.set(tab);
  }

  /**
   * The tab's title follows the pathway on show, "Apoptosis · Pathway Browser ·
   * Reactome"; the route's own "Pathway Browser · Reactome" until one is open.
   * Only the site's Pathway Browser route uses this component, never the embed.
   */
  private readonly head = inject(PageHead);

  /**
   * Switch the diagram to another pathway for comparison.
   *
   * Goes through navigateTo so the PathwayBrowser base is resolved: a plain
   * routerLink of ['/', stId] is absolute against the host, which dropped the
   * /PathwayBrowser prefix and navigated out of the app entirely. Clearing
   * `select` because a selection from the previous diagram means nothing in
   * the new one.
   */
  compareWith(stId: string) {
    void this.state.navigateTo(stId, {
      queryParams: { select: null },
      queryParamsHandling: 'merge',
    });
  }

  /**
   * Disease variants that can actually be compared against this pathway.
   *
   * Comparison is a feature of the cytoscape diagram, and a pathway with an
   * enhanced illustration renders the illustration instead -- there is no
   * toggle back to the diagram -- so choosing one just navigated to a picture
   * with no comparison happening (#147). They are left out of the menu rather
   * than offered and then quietly doing nothing; if that empties the list the
   * button disables itself.
   */
  readonly diseasePathways = computed(() => {
    const pathway = this.dataState.currentPathway();
    if (pathway && isPathway(pathway)) {
      return (pathway.diseasePathways || []).filter((diseasePathway) => !diseasePathway.hasEHLD);
    }
    return [] as Pathway[];
  });
  readonly normalPathway = computed(() => {
    const pathway = this.dataState.currentPathway();
    if (pathway && isPathway(pathway)) {
      return pathway.normalPathway;
    }
    return undefined;
  });

  dropdownDuration = DROPDOWN_DURATION;
  readonly isCurator = IS_CURATOR;
  /** Whether this deployment offers DeltaSignal at all. */
  readonly showDeltaSignal = SHOW_DELTASIGNAL;

  // The analysis form and the DeltaSignal panel open here. There was a 'compare' state too, with a
  // panel of its own in the template, and nothing anywhere set it -- the form
  // behind it was the CLI's `<p>compare-form works!</p>` scaffold, shipped in
  // the initial commit and never written. Comparing against a disease variant
  // is the Compare button in the toolbar, which navigates rather than opening a
  // panel.
  readonly dropdown = signal<'analysis' | 'deltasignal' | null>(null);

  toggleAnalysis() {
    this.dropdown.set(this.dropdown() ? null : 'analysis');
    if (this.dropdown() !== 'analysis') this.closeAnalysis();
  }

  toggleDeltaSignal() {
    this.dropdown.update((open) => (open === 'deltasignal' ? null : 'deltasignal'));
  }

  closeAnalysis() {
    this.dropdown.set(null);
    if (this.state.analysisTab()) this.state.analysisTab.set(null);
  }

  private readonly analyzeButton = viewChild<unknown, ElementRef<HTMLButtonElement>>(
    'analyzeButton',
    {
      read: ElementRef,
    }
  );

  /**
   * Escape closes the analysis form, from the form or from the button that
   * opened it, and the focus goes back to that button (spec 038, T011). Not
   * while a list inside the form is open (a select's, a field's suggestions):
   * the Escape is that list's, and reaches its overlay only after this.
   */
  closeAnalysisFromKeyboard(event: Event) {
    if (this.dropdown() !== 'analysis' || event.defaultPrevented) return;
    const opener = this.analyzeButton()?.nativeElement;
    const target = event.target;
    if (
      target instanceof Element &&
      target !== opener &&
      target.getAttribute('aria-expanded') === 'true'
    )
      return;
    event.preventDefault();
    this.closeAnalysis();
    this.analyzeButton()?.nativeElement.focus();
  }

  readonly contentHeight = linkedSignal(() => this.content().nativeElement.clientHeight);
  sizeObserver = new ResizeObserver(() => {
    this.contentHeight.set(this.content().nativeElement.clientHeight);
  });

  readonly detailMinSize = computed(() => (DETAIL_MIN_HEIGHT * 100) / this.contentHeight());
  // Use bellow when fixed layout solution found
  readonly detailDraggedSize = signal(DEFAULT_DETAIL_SHARE);
  readonly detailShare = signal(DEFAULT_DETAIL_SHARE);
  readonly detailVisible = signal(true);
  // detailShare = computed(() => 20)
  // All of it when the details panel is not there, so the view is not left
  // sized as though it were (the library would only warn and share it out).
  readonly viewShare = computed(() =>
    this.detailVisible() && this.panels().details ? 100 - this.detailShare() : 100
  );

  /**
   * Whether the address named one of the details panel's tabs on arrival that
   * only a reader chooses, as a shared link to its Download or Legend does.
   * Not the panel's defaults (Info, Details, Results), which it writes into
   * the address itself on every load: a reload, or the address bar shared,
   * would otherwise always open the sheet at half.
   */
  private readonly tabInLink = CHOSEN_TABS.has(untracked(this.state.tab) ?? '');
  /** Whether it named a selection, which the sheet then shows as a tap would (T029). */
  private readonly selectionInLink = untracked(this.state.select) !== null;
  /**
   * On a phone the details panel is a bottom sheet (spec 034, T028, FR-024):
   * the height it rests at. Peek to begin with, and again whenever the width
   * comes back to a phone's; half for a link that names a tab or a
   * selection, which is there to be read.
   */
  readonly sheet = linkedSignal<boolean, SheetHeight>({
    source: this.isPhone,
    computation: (_phone, previous) =>
      previous === undefined && (this.tabInLink || this.selectionInLink) ? 'half' : 'peek',
  });
  /**
   * The selection the sheet tells of (T029, FR-024): what is selected, once
   * loaded, and not the pathway itself, which the top bar names.
   */
  readonly sheetSelection = computed(() => {
    const selected = this.state.select();
    const obj = this.dataState.selectedElement();
    if (selected === null || !obj || this.dataState.selectedElementLoading()) return undefined;
    return obj.stId === this.pathwayId() ? undefined : obj;
  });
  /** The sheet's handle: the selection's name, or with none the pathway's. */
  readonly sheetTitle = computed(
    () => this.sheetSelection()?.displayName ?? this.title() ?? 'Pathway Browser'
  );
  /** Each of the sheet's heights as a share of the height under the top bar. */
  readonly sheetShares = computed(() => sheetShares(this.contentHeight()));
  /** While a finger drags the sheet, which follows it without easing. */
  readonly sheetDragging = signal(false);
  /**
   * The divider's value, read out on a phone as the sheet's height while it is
   * at it: not while a finger drags it, nor while an expanded figure or the
   * results' list fills the screen, when its percent is read out instead.
   */
  readonly sheetValueText = computed(() => {
    if (!this.isPhone() || this.sheetDragging()) return undefined;
    const height = this.sheet();
    return this.detailShare() === this.sheetShares()[height]
      ? SHEET_HEIGHT_TEXT[height]
      : undefined;
  });
  /**
   * The details panel's share when nothing else sizes it: the sheet's height
   * on a phone, and on a desktop the share the reader dragged it to.
   */
  private readonly restingShare = computed(() =>
    this.isPhone() ? this.sheetShares()[this.sheet()] : this.detailDraggedSize()
  );
  /** Its share once settled: all of it for an expanded figure or the results' list. */
  private readonly settledShare = computed(() =>
    this.figure.expanded() || this.resultsListFills() ? 100 : this.restingShare()
  );

  readonly diagram = viewChild(DiagramComponent);
  private keepInViewTimer?: ReturnType<typeof setTimeout>;
  readonly content = viewChild.required<ElementRef<HTMLDivElement>>('content');
  private readonly container = viewChild.required<ElementRef<HTMLElement>>('container');
  private readonly leftTop = viewChild.required<ElementRef<HTMLDivElement>>('leftTop');
  private readonly speciesRow = viewChild.required<ElementRef<HTMLDivElement>>('speciesRow');
  private readonly viewArea = viewChild.required<unknown, ElementRef<HTMLElement>>('view', {
    read: ElementRef,
  });
  /** The Overlay panel, which the diagram asks for interactors (in the panel's template). */
  readonly interactors = viewChild(InteractorsComponent);
  readonly darkToggle = viewChild.required<MatSlideToggle>('darkToggle');

  currentInteractorResource = this.interactorService.currentResource;
  /** Whether any interactors are drawn, which is when the threshold matters. */
  readonly showingInteractors = this.interactorService.showingInteractors;
  /** A chosen resource that had nothing for this diagram, which is worth saying. */
  readonly badgesHiddenByZoom = this.interactorService.badgesHiddenByZoom;
  readonly resourceFoundNothing = this.interactorService.resourceFoundNothing;

  exampleAnalysis = rxResource({
    params: this.state.example,
    // NG0991: a resource stream must emit; of() completes empty.
    stream: ({ params }) => (params ? this.analysis.loadDefaultExample(params) : of(undefined)),
  });

  /** What a result not on this server is said to be. */
  protected readonly resultGone = RESULT_GONE;

  readonly analysisLoading = computed(
    () => this.exampleAnalysis.isLoading() || this.analysis.isLoading()
  );

  /** The two header controls, so focus can be put back where it came from. */
  readonly speciesControl = viewChild<ElementRef<HTMLElement>>('speciesControl');
  readonly interactorControl = viewChild<ElementRef<HTMLElement>>('interactorControl');

  visibility = {
    species: false,
    interactor: false,
  };

  sun =
    'M8 12C8 10.8887 8.389 9.94434 9.167 9.167C9.94433 8.389 10.8887 8 12 8C13.1113 8 14.0557 8.389 14.833 9.167C15.611 9.94433 16 10.8887 16 12C16 13.1113 15.611 14.0557 14.833 14.833C14.0557 15.611 13.1113 16 12 16C10.8887 16 9.94434 15.611 9.167 14.833C8.389 14.0557 8 13.1113 8 12ZM11.25 3.75C11.25 3.542 11.323 3.365 11.469 3.219C11.615 3.073 11.792 3 12 3C12.208 3 12.385 3.073 12.531 3.219C12.677 3.365 12.75 3.542 12.75 3.75L12.75 5.75C12.75 5.958 12.677 6.135 12.531 6.281C12.385 6.427 12.208 6.5 12 6.5C11.792 6.5 11.615 6.427 11.469 6.281C11.323 6.135 11.25 5.958 11.25 5.75L11.25 3.75ZM11.25 18.25C11.25 18.042 11.323 17.865 11.469 17.719C11.615 17.573 11.792 17.5 12 17.5C12.208 17.5 12.385 17.573 12.531 17.719C12.677 17.865 12.75 18.042 12.75 18.25L12.75 20.25C12.75 20.458 12.677 20.635 12.531 20.781C12.385 20.927 12.208 21 12 21C11.792 21 11.615 20.927 11.469 20.781C11.323 20.635 11.25 20.458 11.25 20.25L11.25 18.25ZM17.5 12C17.5 11.792 17.573 11.615 17.719 11.469C17.865 11.323 18.042 11.25 18.25 11.25L20.25 11.25C20.458 11.25 20.635 11.323 20.781 11.469C20.927 11.615 21 11.792 21 12C21 12.208 20.927 12.385 20.781 12.531C20.635 12.677 20.458 12.75 20.25 12.75L18.25 12.75C18.042 12.75 17.865 12.677 17.719 12.531C17.573 12.385 17.5 12.208 17.5 12ZM3 12C3 11.792 3.073 11.615 3.219 11.469C3.365 11.323 3.542 11.25 3.75 11.25L5.75 11.25C5.958 11.25 6.135 11.323 6.281 11.469C6.427 11.615 6.5 11.792 6.5 12C6.5 12.208 6.427 12.385 6.281 12.531C6.135 12.677 5.958 12.75 5.75 12.75L3.75 12.75C3.542 12.75 3.365 12.677 3.219 12.531C3.073 12.385 3 12.208 3 12ZM15.896 7.042L16.958 6C17.0973 5.84733 17.2677 5.771 17.469 5.771C17.6703 5.771 17.8473 5.84733 18 6C18.1527 6.13867 18.229 6.31233 18.229 6.521C18.229 6.729 18.1527 6.90267 18 7.042L16.958 8.104C16.8053 8.25667 16.6283 8.333 16.427 8.333C16.2257 8.333 16.0487 8.25667 15.896 8.104C15.7433 7.96533 15.667 7.79167 15.667 7.583C15.667 7.375 15.7433 7.19467 15.896 7.042ZM6 16.958L7.042 15.896C7.19467 15.7433 7.37167 15.667 7.573 15.667C7.77434 15.667 7.95134 15.7433 8.104 15.896C8.25667 16.0347 8.333 16.2083 8.333 16.417C8.333 16.625 8.25667 16.8053 8.104 16.958L7.042 18C6.90267 18.1527 6.73234 18.229 6.531 18.229C6.32967 18.229 6.15267 18.1527 6 18C5.84734 17.8473 5.771 17.6737 5.771 17.479C5.771 17.285 5.84734 17.1113 6 16.958ZM15.896 15.896C16.0347 15.7433 16.2083 15.667 16.417 15.667C16.625 15.667 16.8053 15.7433 16.958 15.896L18 16.958C18.1527 17.1113 18.2257 17.285 18.219 17.479C18.2117 17.6737 18.1387 17.8473 18 18C17.8473 18.1527 17.6737 18.229 17.479 18.229C17.285 18.229 17.1113 18.1527 16.958 18L15.896 16.958C15.7433 16.8053 15.667 16.6283 15.667 16.427C15.667 16.2257 15.7433 16.0487 15.896 15.896ZM6 6C6.13867 5.84734 6.31233 5.771 6.521 5.771C6.729 5.771 6.90267 5.84734 7.042 6L8.104 7.042C8.24267 7.19467 8.312 7.37167 8.312 7.573C8.312 7.77434 8.24267 7.95134 8.104 8.104C7.95133 8.25667 7.77433 8.32967 7.573 8.323C7.37167 8.31567 7.19467 8.24267 7.042 8.104L6 7.042C5.84733 6.90267 5.771 6.73234 5.771 6.531C5.771 6.32967 5.84733 6.15267 6 6Z';
  moon =
    'M12.5 19.5001C10.4167 19.5001 8.646 18.7708 7.188 17.3121C5.72933 15.8541 5 14.0834 5 12.0001C5 10.1254 5.57633 8.51775 6.729 7.17708C7.88167 5.83708 9.361 5.00042 11.167 4.66708C11.6943 4.56975 12.0797 4.66342 12.323 4.94808C12.5663 5.23275 12.549 5.63908 12.271 6.16708C12.1043 6.48642 11.9757 6.81975 11.885 7.16708C11.795 7.51442 11.75 7.87542 11.75 8.25008C11.75 9.50008 12.1873 10.5627 13.062 11.4381C13.9373 12.3127 15 12.7501 16.25 12.7501C16.6247 12.7501 16.9857 12.7051 17.333 12.6151C17.6803 12.5244 18.0137 12.3958 18.333 12.2291C18.875 11.9511 19.2883 11.9234 19.573 12.1461C19.8577 12.3681 19.9513 12.7431 19.854 13.2711C19.5487 15.0491 18.7327 16.5318 17.406 17.7191C16.08 18.9064 14.4447 19.5001 12.5 19.5001Z';

  constructor() {
    // The tab's title follows the pathway on show, and is the Pathway Browser's
    // alone with none: the router no longer resets it while this page stays
    // (page-title.ts), so a name gone must be taken off here. The rest of the
    // head with it (T018), as the server writes it for this address: the
    // pathway's summary, and its stable id's address whatever the query or
    // the rest of the path; the browser's own without a pathway.
    effect(() => {
      const pathway = this.dataState.currentPathway();
      const id = pathway?.stId ?? this.pathwayId();
      const summary = summaryOf(pathway?.summation);
      this.head.set({
        title: pageTitle(this.title(), 'Pathway Browser'),
        description: summary && cutAtWord(summary),
        path:
          id && (pathway || STABLE_ID.test(id))
            ? `/PathwayBrowser/${encodeURIComponent(id)}`
            : null,
        // The pathway as a dataset (T019), as its detail page has it.
        ...objectDescription(pathway),
      });
    });
    // A result that could not be loaded is said on the page until the reader
    // acts on it (the template), not in a notice that passes. It belongs to this
    // page and this moment: leaving the pathway browser forgets it, so it does
    // not reappear on a later visit.
    inject(DestroyRef).onDestroy(() => this.analysis.dismissLoadFailure());
    effect(() => this.detailShare.set(this.settledShare()));
    // A drag is forgotten when the width crosses a phone's: its handle has gone,
    // or has just come, and no pointer event may finish it.
    effect(() => {
      this.isPhone();
      untracked(() => {
        this.sheetDrag = undefined;
        this.sheetDragging.set(false);
      });
    });
    // On a phone a selection raises the sheet to half, where it is told of,
    // and clearing it lowers the sheet again (T029, FR-025): a tap on a
    // molecule, a section or a pathway, or on empty space, and a choice in the
    // drawer. Only a change does: what the address held on arrival is the
    // sheet's first height's to show.
    let lastSelected = untracked(this.state.select);
    effect(() => {
      const selected = this.state.select();
      if (selected === lastSelected) return;
      lastSelected = selected;
      untracked(() => {
        if (!this.isPhone()) return;
        if (selected !== null && this.sheet() === 'peek') {
          this.sheet.set('half');
          // Once the sheet has risen, what was tapped may be under it.
          clearTimeout(this.keepInViewTimer);
          this.keepInViewTimer = setTimeout(() => {
            this.diagram()?.keepSelectionInView();
            this.ehld()?.keepSelectionInView();
          }, SHEET_SETTLE_MS);
        } else if (selected === null && this.sheet() === 'half') {
          this.sheet.set('peek');
        }
      });
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.keepInViewTimer));
    // An analysis's results get room: at a fifth of a laptop's height its
    // table showed its header and one row (second UI review). Not when the
    // reader has sized the panel. A phone too: its panel is the same split, and
    // at a fifth of its height showed the first result's name and nothing else.
    effect(() => {
      const hasResult = this.analysis.result() !== undefined;
      untracked(() => {
        if (!hasResult || this.detailDragged) return;
        if (this.detailDraggedSize() < ANALYSIS_DETAIL_SHARE) {
          this.detailDraggedSize.set(ANALYSIS_DETAIL_SHARE);
        }
        if (this.sheet() === 'peek') this.sheet.set('half');
      });
    });
    effect((onCleanup) => {
      if (this.dropdown() === null) {
        // As the effect above has it: an expanded figure and the results' list
        // keep all of it, whatever else changes the sheet's share.
        this.detailShare.set(this.settledShare());
        this.detailVisible.set(true);
      } else {
        // Cancelled when the dropdown closes: a dropdown closed within the
        // slide left these to hide the details panel after it had come back.
        let hide: ReturnType<typeof setTimeout> | undefined;
        const shrink = setTimeout(() => {
          this.detailShare.set(this.detailMinSize());
          hide = setTimeout(() => {
            this.detailVisible.set(false);
          }, 245);
        }, this.dropdownDuration);
        onCleanup(() => {
          clearTimeout(shrink);
          clearTimeout(hide);
        });
      }
    });
    effect(() => {
      const pathway = this.dataState.currentPathway();
      if (pathway) this.eventService.setDiagramPathway(pathway);
    });
    effect(() => this.sizeObserver.observe(this.content().nativeElement));
    // Where the dividers' strips may reach (see .divider in the stylesheet):
    // the tree starts below the search and the species row, which the search's
    // results push down, and the diagram ends where the details panel starts.
    // Followed into the drawer and back, as the width crosses a phone's.
    const placeStrips = new ResizeObserver(() => this.placeDividerStrips());
    afterRenderEffect((onCleanup) => {
      const elements = [this.leftTop(), this.speciesRow(), this.viewArea()].map(
        (element) => element.nativeElement
      );
      for (const element of elements) placeStrips.observe(element);
      onCleanup(() => {
        for (const element of elements) placeStrips.unobserve(element);
      });
    });
    inject(DestroyRef).onDestroy(() => placeStrips.disconnect());
    effect(() => {
      if (this.exampleAnalysis.value()) this.state.example.set(null);
    });
    effect(() => {
      if (this.state.analysisTab()) this.dropdown.set('analysis');
    });
    // effect(() => this.dropdown() === null && this.detailVisible.set(true));
  }

  /**
   * Swap Material's switch glyphs for a moon and a sun.
   *
   * Deferred because the switch renders its own SVG after this hook, and run
   * through `afterNextRender` rather than `setTimeout(..., 200)`.
   *
   * The timeout outlived the view. `darkToggle` is a **required** query, so a
   * timer that fired after this component was torn down read a query with no
   * value and threw `NG0951: Child query result is required but no value is
   * available` -- intermittently, because it needs a teardown inside a 200ms
   * window. It surfaced in an e2e test that asserts nothing threw, on a run under
   * load, and would not reproduce in isolation: five runs of that test, the whole
   * spec, and 37 tests across four workers were all clean (#231).
   *
   * `afterNextRender` is tied to the injector, so it does not run after
   * destruction, and it waits for a render rather than guessing at 200ms.
   */
  readonly glyphs = afterNextRender(() => {
    const element = this.darkToggle()._switchElement.nativeElement;
    element
      .querySelector('.mdc-switch__icon--on')
      ?.querySelector('path')
      ?.setAttribute('d', this.moon);
    element
      .querySelector('.mdc-switch__icon--off')
      ?.querySelector('path')
      ?.setAttribute('d', this.sun);
  });

  /**
   * Put both panels away.
   *
   * Escape, from the control or from inside the panel. One that opens with a key
   * and closes only by shift-tabbing back to the control is a trap of a mild
   * kind: every other disclosure on the page closes this way, so a reader will
   * try it and be surprised when nothing happens.
   */
  closePanels(event?: Event) {
    // Which one was open, before it is not.
    const wasOpen = this.visibility.species || this.visibility.interactor;
    const control = this.visibility.species
      ? this.speciesControl()
      : this.visibility.interactor
        ? this.interactorControl()
        : undefined;

    this.visibility.species = false;
    this.visibility.interactor = false;
    // Taken: the Escape that closed a panel in the drawer leaves the drawer open.
    if (wasOpen) event?.preventDefault();

    // Focus goes back to the control that opened it. Without this it falls to
    // <body> -- measured -- and a reader who closed the panel from inside has
    // lost their place entirely and must tab from the top of the page.
    control?.nativeElement.focus();
  }

  toggleVisibility(type: string) {
    if (type === 'species') {
      this.visibility.species = !this.visibility.species;
      this.visibility.interactor = false;
    } else if (type === 'interactor') {
      this.visibility.interactor = !this.visibility.interactor;
      this.visibility.species = false;
    }
  }

  interval: number | undefined;
  readonly isFirstProfile = computed(() => this.analysis.sampleIndex() === 0);
  readonly isLastProfile = computed(
    () => this.analysis.sampleIndex() >= this.analysis.samples().length - 1
  );
  readonly hasMultipleProfile = computed(() => this.analysis.samples().length > 1);
  readonly playSpeed = model(2);

  updateSpeed = effect(() => {
    // console.log('Update play speed', this.playSpeed());
    if (this.interval) {
      this.pause();
      this.play();
    }
  });

  previousProfile() {
    this.updateProfile(this.analysis.sampleIndex() - 1);
  }

  nextProfile() {
    this.updateProfile(this.analysis.sampleIndex() + 1);
  }

  clear() {
    this.pause();
    this.analysis.clearAnalysis();
  }

  updateProfile(index: number) {
    this.analysis.sampleIndex.set(index);
    this.state.sample.set(this.analysis.samples()[index] ?? null);
  }

  toggleIterate() {
    if (this.interval === undefined) {
      this.play();
    } else {
      this.pause();
    }
  }

  play() {
    this.interval = window.setInterval(this.iterate.bind(this), this.playSpeed() * 1000);
  }

  pause() {
    window.clearInterval(this.interval);
    this.interval = undefined;
  }

  iterate() {
    if (!this.isLastProfile()) this.nextProfile();
    else this.updateProfile(0);
  }

  openCitationDialog() {
    // A failed fetch of the dialog's code would otherwise go unreported.
    this.citation
      .openDialog()
      .catch((error) => console.error('Could not open the citation', error));
  }

  onViewDetailDragEnd($event: SplitGutterInteractionEvent) {
    this.onDetailMoved($event.sizes[1] as number);
  }

  /** The details panel sized from the keyboard, kept as a drag is. */
  onDetailMoved(share: number) {
    this.detailDragged = true;
    // A drag down from the results' list on a phone is a turn to the picture.
    if (this.resultsListFills() && share < 100) this.resultsView.view.set('overview');
    if (this.isPhone()) this.settleSheet(nearestSheetHeight(share, this.sheetShares()));
    else this.detailDraggedSize.set(share);
  }

  /**
   * The sheet put at a height, and its share set again even when the height is
   * the one it had: a drag that comes back to where it started has left the
   * share wherever the finger let go.
   */
  private settleSheet(height: SheetHeight) {
    this.sheet.set(height);
    this.detailShare.set(this.settledShare());
  }

  /** A finger (or a mouse) on the sheet's handle or its divider, on a phone. */
  private sheetDrag:
    { pointer: number; startY: number; startShare: number; moved: boolean } | undefined;

  onSheetPointerDown(event: PointerEvent) {
    if (!this.isPhone() || !event.isPrimary || event.button !== 0) return;
    const handle = event.currentTarget;
    if (!(handle instanceof Element)) return;
    // The handle's own controls, when it has some, take their taps.
    if (event.target instanceof Element && event.target.closest('button, a') !== null) return;
    handle.setPointerCapture(event.pointerId);
    this.sheetDrag = {
      pointer: event.pointerId,
      startY: event.clientY,
      startShare: this.detailShare(),
      moved: false,
    };
  }

  onSheetPointerMove(event: PointerEvent) {
    const drag = this.sheetDrag;
    if (!this.isPhone() || drag?.pointer !== event.pointerId) return;
    const rise = drag.startY - event.clientY;
    // A finger is never still: under a few pixels it is a tap, not a drag.
    if (!drag.moved && Math.abs(rise) < SHEET_TAP_SLOP) return;
    drag.moved = true;
    this.sheetDragging.set(true);
    const height = this.contentHeight();
    if (height <= 0) return;
    const share = drag.startShare + (rise * 100) / height;
    this.detailShare.set(Math.min(100, Math.max(this.sheetShares().peek, share)));
  }

  onSheetPointerUp(event: PointerEvent) {
    const drag = this.sheetDrag;
    if (drag?.pointer !== event.pointerId) return;
    this.sheetDrag = undefined;
    this.sheetDragging.set(false);
    // Off a phone since the drag began (a phone turned), there is no sheet.
    if (!this.isPhone()) return;
    if (drag.moved) {
      this.onDetailMoved(this.detailShare());
    } else if (event.type === 'pointerup') {
      // A tap on the handle: up to half from peek, and back down from higher.
      // Over the results' list filling the screen, a turn to the picture, as a
      // drag down is.
      this.detailDragged = true;
      if (this.resultsListFills()) this.resultsView.view.set('overview');
      this.settleSheet(this.sheet() === 'peek' ? 'half' : 'peek');
    }
  }

  /**
   * A double-click on the divider above the details panel: the height it would
   * have had undragged, which then follows an analysis's results again.
   */
  resetDetails() {
    // A phone's sheet has its heights, and two taps on its handle are two taps.
    if (this.isPhone()) return;
    this.detailDragged = false;
    this.detailDraggedSize.set(defaultDetailShare(this.analysis.result() !== undefined));
  }

  /** Whether the reader has sized the details panel themselves, which then stands. */
  private detailDragged = false;
}
