import {
  AfterViewInit,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  linkedSignal,
  model,
  output,
  OnDestroy,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { EhldService, LegendGroup } from '../services/ehld.service';
import { UntilDestroy } from '@ngneat/until-destroy';
import { UrlStateService } from '../services/url-state.service';
import SvgPanZoom from 'svg-pan-zoom';
import { AnalysisService } from '../services/analysis.service';
import type * as Analysis from '../model/analysis.model';
import { isDefined } from '../services/utils';
import { Style } from 'ngx-reactome-cytoscape-style';
import { rxResource } from '@angular/core/rxjs-interop';
import { DataStateService } from '../services/data-state.service';
import { Point } from '@angular/cdk/drag-drop';
import {
  defaultDownloadOptions,
  DownloadFormat,
  DownloadService,
  DownloadTarget,
} from '../services/download.service';
import { SvgExporterService } from '../reacfoam/svg-exporter.service';
import { map } from 'rxjs';
import { CdkDrag, CdkDragHandle } from '@angular/cdk/drag-drop';
import { MatSlider, MatSliderThumb } from '@angular/material/slider';
import { MatTooltip } from '@angular/material/tooltip';
import { AnalysisLegendComponent } from '../legend/analysis-legend/analysis-legend.component';
import { ViewLegendService } from '../legend/view-legend.service';
import { parseEhldSvg } from './ehld-svg';
import { HierarchyHoverService } from '../services/hierarchy-hover.service';
import { FitButtonComponent } from '../diagram/fit-button/fit-button.component';
import { ClientPoint, DRAG_SLOP_PX, listenForTouchGestures } from '../shared/touch/touch-gestures';
import { stateWords } from '../../../../website-angular/src/app/shared/state-message/state-words';

@Component({
  selector: 'cr-ehld',
  templateUrl: './ehld.component.html',
  styleUrls: ['./ehld.component.scss'],
  standalone: true,
  imports: [
    CdkDrag,
    CdkDragHandle,
    MatSlider,
    MatSliderThumb,
    MatTooltip,
    AnalysisLegendComponent,
    FitButtonComponent,
  ],
})
@UntilDestroy()
export class EhldComponent implements AfterViewInit, OnDestroy {
  private ehldService: EhldService = inject(EhldService);
  public analysis: AnalysisService = inject(AnalysisService);
  public state: UrlStateService = inject(UrlStateService);
  private data: DataStateService = inject(DataStateService);
  private download: DownloadService = inject(DownloadService);
  private svgExporter: SvgExporterService = inject(SvgExporterService);
  private hierarchyHover = inject(HierarchyHoverService);
  private readonly viewLegend = inject(ViewLegendService);

  readonly ehldContainer = viewChild.required<ElementRef<HTMLDivElement>>('ehld');
  private readonly legendElement = viewChild.required<ElementRef<HTMLDivElement>>('legend');
  readonly pathwayId = model.required<string>();
  readonly hovering = signal(false);
  /**
   * The analysis result last coloured on the illustration: undefined for none,
   * null before it has been drawn at all. The render page waits until it is the
   * result on show, so a figure is not captured before its colouring.
   */
  readonly appliedAnalysis = signal<Analysis.Result | undefined | null>(null);
  /** Set when the fetched file cannot be drawn; the template says so instead of showing nothing. */
  readonly drawError = signal<string | null>(null);
  /** The illustration is on screen, for its pathway id. */
  readonly illustrationLoaded = output<string>();
  /** It could not be shown: its file failed to arrive, or failed to draw. */
  readonly illustrationFailed = output<string>();
  /**
   * The stable id of the region the pointer has entered, and null when it
   * leaves: what the embedded diagram reports as `entityhovered`, since the
   * regions are not on the diagram's event stream.
   */
  readonly regionHovered = output<string | null>();

  /**
   * Whether the pathway on screen is known to have an illustration.
   *
   * Double-clicking a region sets `pathwayId` at once, but whether that pathway
   * has an illustration arrives later with its data; most sub-pathways have a
   * diagram instead, and their illustration request fails. Until the data says
   * this pathway has an illustration, a failed fetch is expected, not an error
   * to announce -- the viewport is about to swap this component out.
   */
  private readonly expectsIllustration = computed(() => {
    const pathway = this.data.currentPathway();
    const id = this.pathwayId();
    return !!pathway?.hasEHLD && (pathway.stId === id || String(pathway.dbId) === id);
  });

  /** A fetch that failed for a pathway that should have had an illustration. */
  readonly loadError = computed(() => !!this.svgData.error() && this.expectsIllustration());
  /**
   * What the reader is told when it could not be shown: a file that did not
   * arrive in the shared words (spec 038); one that arrived and could not be
   * drawn is no load failure, and says so.
   */
  protected readonly failureMessage = computed(() =>
    this.drawError()
      ? 'This illustration could not be drawn.'
      : stateWords('part-failed', { part: 'this illustration' }).sentence
  );

  readonly svgData = rxResource({
    params: () => ({ id: this.pathwayId() }),
    stream: (params) =>
      this.ehldService
        .getSVGData(params.params.id)
        .pipe(
          map((data) =>
            data
              .replaceAll('opacity="0.01"', 'opacity="0"')
              .replaceAll('opacity: 0.01', 'opacity: 0')
          )
        ),
  });

  style!: Style;
  ratio = 0.384;

  readonly stIdToSVGGElement = signal(new Map<string, SVGGElement>());
  readonly subpathwayStIds = computed(() => [...this.stIdToSVGGElement().keys()]);
  readonly selectedElement = linkedSignal(() => {
    const select = this.state.select();
    return select ? this.stIdToSVGGElement().get(select) : undefined;
  });
  readonly flaggedElements = computed(() =>
    this.data
      .flagIdentifiers()
      .map((stId) => this.stIdToSVGGElement().get(stId))
      .filter(isDefined)
  );
  panZoomInstance: SvgPanZoom.Instance | undefined;
  legendItems: LegendGroup[] = [...this.ehldService.legendItems];
  private readonly resizeObserver = new ResizeObserver(() => {
    if (!this.panZoomInstance) return;
    this.handleResize();
  });
  readonly controlZoom = signal<number>(0);
  readonly controlMinZoom = signal<number>(1);
  readonly controlMaxZoom = signal<number>(15);

  private initialZoom = 1;
  private initialPan = { x: 0, y: 0 };
  currentSample: string | undefined;

  /** The last download request this view took up (see the download effect). */
  private handled = 0;

  constructor() {
    // The selected region is outlined, and loses it when the selection moves
    // or is cleared: cleared from outside too (the embed's resetSelection(),
    // the state's select set to null), where no click took it off.
    effect((onCleanup) => {
      const selected = this.selectedElement();
      if (!selected) return;
      this.ehldService.applyOutline(selected, this.flaggedElements());
      onCleanup(() => this.ehldService.removeOutline(selected, untracked(this.flaggedElements)));
    });
    effect(() => this.flaggedElements().forEach((g) => this.ehldService.applyFlagOutline(g)));
    // A sub-pathway hovered in the hierarchy lights up here as if hovered here.
    effect((onCleanup) => {
      const stId = this.hierarchyHover.hovered();
      const region = stId ? this.stIdToSVGGElement().get(stId) : undefined;
      // Tracked, so flagging the region while it is hovered redraws the shadow
      // with the flag outline rather than leaving the old one.
      const flagged = this.flaggedElements();
      if (!region || region === this.selectedElement()) return;
      untracked(() => this.ehldService.applyShadow(region, flagged));
      onCleanup(() => {
        if (region !== untracked(this.selectedElement)) {
          this.ehldService.removeShadow(region, untracked(this.flaggedElements));
        }
      });
    });
    effect(() => {
      // value() throws while the resource is in error; loadError says so.
      const text = this.svgData.hasValue() ? this.svgData.value() : undefined;
      if (text) {
        let svg: SVGSVGElement;
        try {
          svg = parseEhldSvg(text);
        } catch (error) {
          this.clearDrawing();
          this.drawError.set(error instanceof Error ? error.message : String(error));
          return;
        }
        this.drawError.set(null);
        this.ehldContainer().nativeElement.replaceChildren(svg);
        this.stIdToSVGGElement.set(this.ehldService.setStIdToSVGGElementMap(this.ehldContainer()));
        this.addEventListenerToSvg();
        this.initializePanAndZoom();
        this.download.figureState(this, DownloadTarget.DIAGRAM, 'ready');
        this.illustrationLoaded.emit(untracked(this.pathwayId));
      }
    });
    effect(() => {
      if (this.loadError() || this.drawError()) {
        this.download.figureState(this, DownloadTarget.DIAGRAM, 'failed');
        this.illustrationFailed.emit(untracked(this.pathwayId));
      }
    });
    // A file that fails to arrive must not leave the previous pathway's drawing
    // on screen under a message saying this one could not be loaded.
    effect(() => this.loadError() && untracked(() => this.clearDrawing()));
    // A message about one pathway's file says nothing about the next one's.
    effect(() => {
      this.pathwayId();
      untracked(() => this.drawError.set(null));
    });
    effect(() => {
      this.loadAnalysis();
      this.currentSample = this.state.sample() || undefined;
    });

    // A new illustration is on its way: nothing to make a figure of until it
    // is drawn.
    effect(() => {
      if (this.svgData.isLoading())
        untracked(() => this.download.figureState(this, DownloadTarget.DIAGRAM, 'loading'));
    });

    effect(() => {
      const request = this.download.downloadRequest();
      const options = request?.options || defaultDownloadOptions;
      // Read up front, not after the await below: a signal read after an await
      // runs outside the effect's tracking, so this one was never a dependency.
      const pathwayId = this.pathwayId();
      // The request stays set until its file is saved, and this effect also
      // runs again when a signal the export reads changes -- the selection,
      // say. Once per request, or the figure is made and saved twice.
      if (request?.owner !== this || request.id === this.handled) return;
      this.handled = request.id;

      if (this.download.isRasterFormat(request.format)) {
        void this.ehldService
          .downloadImage(request.format)
          .then(() => this.download.finished(request.id))
          .catch((error) => this.download.failed(error, 'EHLD image export failed', request.id));
      } else if (request.format === DownloadFormat.SVG) {
        void this.svgExporter
          .exportEHLD(this, options)
          .then((svg) => {
            this.download.export(svg, request.format, pathwayId);
            this.download.finished(request.id);
          })
          .catch((error) => this.download.failed(error, 'EHLD SVG export failed', request.id));
      }
    });
  }

  private clearDrawing(): void {
    this.panZoomInstance?.destroy();
    this.panZoomInstance = undefined;
    this.ehldContainer().nativeElement.replaceChildren();
    this.stIdToSVGGElement.set(new Map());
  }

  ngAfterViewInit(): void {
    this.style = new Style(this.ehldContainer().nativeElement);

    this.resizeObserver.observe(this.ehldContainer().nativeElement);
    this.stopGestures = listenForTouchGestures(this.ehldContainer().nativeElement, {
      pinchStart: (centre) => this.pinchStart(centre),
      pinch: (scale, centre) => this.pinch(scale, centre),
      pinchEnd: () => (this.pinching = undefined),
    });
    this.stopTaps = this.listenForTaps(this.ehldContainer().nativeElement);
    // For the details panel's Legend tab on a phone (spec 034, T026).
    this.viewLegend.offer(this, { element: this.legendElement().nativeElement });
  }

  /** Stops listening for a pinch. */
  private stopGestures: (() => void) | undefined;
  /** Stops listening for a finger's taps. */
  private stopTaps: (() => void) | undefined;

  /**
   * A finger's tap on a section selects it, as a click does (spec 034, T029,
   * FR-025): svg-pan-zoom takes the touch, and no click follows it. A tap
   * on the section already selected opens its diagram, as a double-click
   * does (T030, FR-026), and a tap on no section clears the selection, as
   * one on a diagram's background does. A finger that moves past the slop drags, and selects nothing, even
   * if it comes back to where it started; a second finger makes a pinch,
   * which selects nothing either.
   */
  private listenForTaps(container: HTMLElement): () => void {
    let press: { readonly id: number; readonly x: number; readonly y: number } | undefined;
    const down = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return;
      press = event.isPrimary
        ? { id: event.pointerId, x: event.clientX, y: event.clientY }
        : undefined;
    };
    const moved = (event: PointerEvent, tap: NonNullable<typeof press>) =>
      Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > DRAG_SLOP_PX;
    const move = (event: PointerEvent) => {
      if (press?.id === event.pointerId && moved(event, press)) press = undefined;
    };
    const up = (event: PointerEvent) => {
      const tap = press;
      press = undefined;
      if (tap?.id !== event.pointerId || moved(event, tap)) return;
      const region =
        event.target instanceof Element
          ? event.target.closest<SVGGElement>('g[id^="REGION"]')
          : null;
      if (!region || !container.contains(region)) this.state.select.set(null);
      // A finger's double-click: a tap on the section already selected (T030).
      else if (region === this.selectedElement()) this.openSelectedRegion();
      else this.selectRegion(region);
    };
    const cancel = () => (press = undefined);
    const options = { capture: true, passive: true };
    container.addEventListener('pointerdown', down, options);
    container.addEventListener('pointermove', move, options);
    container.addEventListener('pointerup', up, options);
    container.addEventListener('pointercancel', cancel, options);
    return () => {
      container.removeEventListener('pointerdown', down, options);
      container.removeEventListener('pointermove', move, options);
      container.removeEventListener('pointerup', up, options);
      container.removeEventListener('pointercancel', cancel, options);
    };
  }

  /**
   * Moves the selected section into view when the view no longer shows it all,
   * as when a phone's sheet has risen under it (spec 034, T029); the zoom is
   * left as the reader had it.
   */
  keepSelectionInView(): void {
    const region = this.selectedElement();
    const panZoom = this.panZoomInstance;
    if (!region || !panZoom) return;
    const view = this.ehldContainer().nativeElement.getBoundingClientRect();
    const box = region.getBoundingClientRect();
    const margin = 16;
    const inView =
      box.left >= view.left + margin &&
      box.top >= view.top + margin &&
      box.right <= view.right - margin &&
      box.bottom <= view.bottom - margin;
    if (inView) return;
    panZoom.panBy({
      x: view.left + view.width / 2 - (box.left + box.width / 2),
      y: view.top + view.height / 2 - (box.top + box.height / 2),
    });
  }
  /** The zoom a pinch began at, and where its centre last was. */
  private pinching: { readonly zoom: number; centre: ClientPoint } | undefined;

  /**
   * A pinch zooms the illustration (spec 034, FR-021). svg-pan-zoom takes one
   * finger as a mouse, so it panned by the first of two and never zoomed;
   * the pinch's touches are now this view's alone (`listenForTouchGestures`),
   * and a drag of one finger is still svg-pan-zoom's.
   */
  private pinchStart(centre: ClientPoint) {
    const zoom = this.panZoomInstance?.getZoom();
    this.pinching = zoom === undefined ? undefined : { zoom, centre };
  }

  /** Zooms about the fingers, and moves with them. */
  private pinch(scale: number, centre: ClientPoint) {
    const panZoom = this.panZoomInstance;
    const pinching = this.pinching;
    if (!panZoom || !pinching) return;
    // In the svg's own px, which are the page's from its top left.
    const box = this.ehldContainer().nativeElement.getBoundingClientRect();
    panZoom.zoomAtPoint(pinching.zoom * scale, { x: centre.x - box.left, y: centre.y - box.top });
    panZoom.panBy({ x: centre.x - pinching.centre.x, y: centre.y - pinching.centre.y });
    pinching.centre = centre;
  }

  readonly legendPosition = signal<Point>({ x: 0, y: 0 });
  readonly animateLegend = signal(false);

  /** The view, whose height sizes the legend (the template's `legendWidth`). */
  private readonly legendHost = viewChild.required<ElementRef<HTMLElement>>('container');

  /**
   * The legend tab's own toggle, at the width its button passes, for a control
   * outside this view: the Pathway Browser's menu at a phone's width with a
   * mouse (spec 034, T023, FR-021), where the legend stays on the edge.
   */
  toggleLegendAtItsWidth() {
    this.toggleLegend(this.ratio * this.legendHost().nativeElement.clientHeight);
  }

  toggleLegend(legendWidth: number) {
    this.animateLegend.set(true);
    if (this.legendPosition().x <= -legendWidth + 5) this.legendPosition.set({ x: 0, y: 0 });
    else this.legendPosition.set({ x: -legendWidth, y: 0 });
    setTimeout(() => this.animateLegend.set(false), 500);
  }

  // Example of zooming: https://stackblitz.com/edit/svg-pan-zoom?file=src%2Fapp%2Fapp.component.html,src%2Fapp%2Fapp.component.ts,src%2Fapp%2Fapp.module.ts
  // SVG pan zoom documentation: https://github.com/bumbu/svg-pan-zoom?tab=readme-ov-file
  initializePanAndZoom() {
    const svgElement = this.ehldContainer().nativeElement.querySelector('svg');
    if (svgElement) {
      // Disable default tooltips to be shown when hovering on svg element
      svgElement.querySelectorAll('title').forEach((item) => {
        item.innerHTML = '';
      });
      svgElement.setAttribute('width', '100%');
      svgElement.setAttribute('height', '100%');
      this.panZoomInstance = SvgPanZoom(svgElement, {
        zoomEnabled: true,
        controlIconsEnabled: false,
        dblClickZoomEnabled: false,
        panEnabled: true,
        fit: true,
        center: true,
        minZoom: this.controlMinZoom(),
        maxZoom: this.controlMaxZoom(),
        onZoom: (newScale) => {
          this.controlZoom.set(newScale);
        },
      });
      // initial default state
      this.initialZoom = this.panZoomInstance.getZoom();
      this.initialPan = this.panZoomInstance.getPan();
    }
  }

  private addEventListenerToSvg(): void {
    const svgElement = this.ehldContainer().nativeElement.querySelectorAll(
      'g[id^="REGION"]'
    ) as NodeListOf<SVGGElement>;

    svgElement.forEach((element: SVGGElement) => {
      // Entering and leaving the region itself, whatever is selected; mouseover
      // and mouseout below also fire between the region's own parts.
      const stId = this.ehldService.getStableId(element.getAttribute('id') ?? '');
      if (stId) {
        element.addEventListener('mouseenter', () => this.regionHovered.emit(stId));
        element.addEventListener('mouseleave', () => this.regionHovered.emit(null));
      }
      element.addEventListener('mouseover', () => {
        if (element !== this.selectedElement()) {
          this.ehldService.applyShadow(element, this.flaggedElements());
          this.hovering.set(true);
        }
      });

      element.addEventListener('mouseout', () => {
        if (element !== this.selectedElement()) {
          this.ehldService.removeShadow(element, this.flaggedElements());
          this.hovering.set(false);
        }
      });

      element.addEventListener('click', () => this.selectRegion(element));

      element.addEventListener('dblclick', () => this.openSelectedRegion());
    });
  }

  /** The selected section's own diagram, as a double-click opens it. */
  private openSelectedRegion(): void {
    const idAttr = this.selectedElement()?.getAttribute('id');
    const stId = idAttr ? this.ehldService.getStableId(idAttr) : undefined;
    if (stId) this.pathwayId.set(stId);
  }

  /** A section selected: outlined, and written to the address. */
  private selectRegion(element: SVGGElement): void {
    const selected = this.selectedElement();
    if (selected) this.ehldService.removeOutline(selected, this.flaggedElements());
    this.selectedElement.set(element);

    const idAttr = this.selectedElement()?.getAttribute('id');
    if (idAttr) {
      const stId = this.ehldService.getStableId(idAttr);
      if (stId) this.state.select.set(stId);
    }

    this.ehldService.applyOutline(element, this.flaggedElements());
  }

  private loadAnalysis() {
    const elementsMap = this.stIdToSVGGElement();
    // Not there until the illustration has loaded.
    const svg = this.ehldContainer().nativeElement.querySelector('svg');
    if (!svg) return;
    this.ehldService.clearExistingPatterns(svg);
    this.ehldService.clearAllOverlay(elementsMap);
    this.ehldService.clearAnalysisInfo(elementsMap);

    const bg = svg.querySelector<SVGGElement>('#BG');
    const fg = svg.querySelector<SVGGElement>('#FG');

    const allPathwayStIds = this.subpathwayStIds();
    if (!this.analysis.result()) {
      bg?.removeAttribute('style');
      fg?.removeAttribute('style');
    } else {
      if (bg) bg.style.filter = 'saturate(0)';
      if (fg) fg.style.filter = 'saturate(0)';

      allPathwayStIds.forEach((stId) => {
        const regionElement = elementsMap.get(stId);
        const pathwayData = this.analysis.pathwayStIdToData().get(stId);

        if (!regionElement) return;

        this.ehldService.createOverlay(stId, pathwayData, regionElement);
        this.ehldService.showAnalysisInfo(regionElement, pathwayData);
      });
    }
    this.appliedAnalysis.set(this.analysis.result());
  }

  private handleResize() {
    if (!this.panZoomInstance) return;

    const rect = this.ehldContainer().nativeElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return; // skip updates if container width or height is 0.

    const zoom = this.panZoomInstance.getZoom();
    const pan = this.panZoomInstance.getPan();
    // detect if user has zoomed or panned
    const isDefaultView =
      Math.abs(zoom - this.initialZoom) < 0.01 &&
      Math.abs(pan.x - this.initialPan.x) < 1 &&
      Math.abs(pan.y - this.initialPan.y) < 1;
    // detect if user is zoomed all the way in
    const isZoomOut = Math.abs(zoom - 1) < 0.01;

    // only fit & center if user hasn’t interacted or zoom all the way in
    if (isDefaultView || isZoomOut) {
      this.panZoomInstance.resize();
      this.panZoomInstance.fit();
      this.panZoomInstance.center();

      this.initialZoom = this.panZoomInstance.getZoom();
      this.initialPan = this.panZoomInstance.getPan();
    }
  }

  ngOnDestroy(): void {
    this.resizeObserver.disconnect();
    this.stopGestures?.();
    this.stopTaps?.();
    this.download.figureGone(this);
    this.viewLegend.withdraw(this);
    if (this.panZoomInstance) {
      this.panZoomInstance.destroy();
    }
  }

  // needs Input event binding to react to mouse drag instead of mouse drop on slider
  zoom(inputEvent: Event) {
    const level = (inputEvent.target as HTMLInputElement).valueAsNumber;
    this.panZoomInstance?.zoom(level);
  }

  fitScreen() {
    this.panZoomInstance?.resize();
    this.panZoomInstance?.fit();
    this.panZoomInstance?.center();
  }

  move(direction: 'up' | 'right' | 'down' | 'left', distance = 50) {
    const x = direction === 'right' ? -distance : direction === 'left' ? distance : 0;
    const y = direction === 'up' ? distance : direction === 'down' ? -distance : 0;
    this.panZoomInstance?.panBy({ x, y });
  }
}
