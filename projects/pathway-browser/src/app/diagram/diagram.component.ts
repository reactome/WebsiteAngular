import {
  AfterViewInit,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  input,
  model,
  output,
  OnDestroy,
  signal,
  viewChild,
  inject,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DiagramService } from '../services/diagram.service';
import { canvasBlob } from './canvas-blob';
import {
  extract,
  interactivityOf,
  ReactomeEvent,
  ReactomeEventTypes,
  Style,
} from 'ngx-reactome-cytoscape-style';
import cytoscape, { BoundingBox12, BoundingBoxWH, ElementsDefinition } from 'cytoscape';
import { InteractorService } from '../interactors/services/interactor.service';
import {
  catchError,
  delay,
  distinctUntilChanged,
  EMPTY,
  filter,
  forkJoin,
  from,
  map,
  Observable,
  of,
  share,
  Subject,
  Subscription,
  switchMap,
  take,
  tap,
} from 'rxjs';
import { UrlStateService } from '../services/url-state.service';
import { diagramFontsReady } from './diagram-fonts';
import { clampThreshold } from '../interactors/interactor-threshold';
import { UntilDestroy } from '@ngneat/until-destroy';
import { AnalysisService } from '../services/analysis.service';
import { average, isDefined, isPathwayWithDiagram, isReferenceEntityStId } from '../services/utils';
import type * as Analysis from '../model/analysis.model';
import { InteractorsComponent } from '../interactors/interactors.component';
import { EventService } from '../services/event.service';
import { Event as EventModel } from '../model/graph/event/event.model';

import { DarkService } from '../services/dark.service';
import {
  DownloadFormat,
  DownloadService,
  DownloadTarget,
  includeSubpathways,
} from '../services/download.service';
import { DataStateService } from '../services/data-state.service';
import { SchemaClasses } from '../constants/constants';
import { Point, CdkDrag, CdkDragHandle } from '@angular/cdk/drag-drop';
import { MatSlider, MatSliderThumb } from '@angular/material/slider';
import { MatTooltip } from '@angular/material/tooltip';
import { MatIcon } from '@angular/material/icon';
import { AnalysisLegendComponent } from '../legend/analysis-legend/analysis-legend.component';
import { ViewLegendService } from '../legend/view-legend.service';
import { EntityPopupComponent } from './entity-popup/entity-popup.component';
import type { EntityPopupTab, EntityPopupTarget } from './entity-popup/entity-popup.component';
import { IS_CURATOR } from '../../environments/environment';
import { FlagBannerComponent } from './flag-banner/flag-banner.component';
import { FitButtonComponent } from './fit-button/fit-button.component';
import { TouchHintComponent } from './touch-hint/touch-hint.component';
import { nodeExpression } from './node-expression';
import { containersByEntity, selectionView } from './selection';
import { smallestHolding } from './beneath';
import {
  graphInside,
  graphLeaves,
  interactorAccessions,
  isGraphNode,
  numberData,
  selectedStId,
  shadowEdges,
  styleOf,
  textData,
} from './element-data';
import { DeltaSignalService } from '../deltasignal/deltasignal.service';
import { HierarchyHoverService } from '../services/hierarchy-hover.service';
import { stateWords } from '../../../../website-angular/src/app/shared/state-message/state-words';

/** An event on one element: what the graph's `add` and `remove` carry. */
type ElementEvent = Omit<cytoscape.EventObject, 'target'> & {
  target: cytoscape.SingularElementArgument;
};

const INIT_RX = 2;

const END_RX = 0;

const FIT_PADDING = 100;

/** How far inside the view's edges a selection kept in view is, in px. */
const IN_VIEW_MARGIN = 16;

/** The boxes that stand for a pathway of their own, opened with a double-click. */
const PATHWAY_NODES = '.SUB.Pathway, .Interacting.Pathway';
/** What a tap selects: the kinds the style says are selected (a reaction by its node). */
const SELECTABLE = '.PhysicalEntity, .Pathway, node.reaction';

/** Whether a finger made the event, not a mouse (cytoscape listens to touches as such). */
function isTouch(event: cytoscape.EventObject): boolean {
  const original = event.originalEvent as Event | undefined;
  return original !== undefined && 'touches' in original;
}

@UntilDestroy({ checkProperties: true })
@Component({
  selector: 'cr-diagram',
  host: {
    '(window:pointermove)': 'onWindowPointerMove($event)',
    '(window:pointerup)': 'endThumbnailDrag()',
    '(window:pointercancel)': 'endThumbnailDrag()',
  },
  templateUrl: './diagram.component.html',
  styleUrls: ['./diagram.component.scss'],
  standalone: true,
  imports: [
    CdkDrag,
    CdkDragHandle,
    MatSlider,
    MatSliderThumb,
    MatTooltip,
    MatIcon,
    FlagBannerComponent,
    AnalysisLegendComponent,
    EntityPopupComponent,
    FitButtonComponent,
    TouchHintComponent,
  ],
})
export class DiagramComponent implements AfterViewInit, OnDestroy {
  // The curator build is a tool, not the public site: several panels are
  // hidden there. Gated rather than commented out, which is how they went
  // missing from the public site in the first place.
  readonly isCurator = IS_CURATOR;

  private diagram = inject(DiagramService);
  private readonly destroyRef = inject(DestroyRef);
  dark = inject(DarkService);
  private interactorsService = inject(InteractorService);
  protected state = inject(UrlStateService);
  analysis = inject(AnalysisService);
  private event = inject(EventService);
  private download = inject(DownloadService);
  private readonly viewLegend = inject(ViewLegendService);
  private data = inject(DataStateService);
  private deltaSignal = inject(DeltaSignalService);

  title = 'pathway-browser';
  readonly cytoscapeContainer = viewChild.required<ElementRef<HTMLDivElement>>('cytoscape');
  // The compare diagram's own canvas: cytoscape's container, which the layer
  // below holds.
  readonly compareContainer = viewChild.required<ElementRef<HTMLDivElement>>('cytoscapeCompare');
  /** The disease layer: slides to set where the normal pathway ends. */
  readonly compareLayer = viewChild<ElementRef<HTMLDivElement>>('compareLayer');
  readonly legendContainer = viewChild.required<ElementRef<HTMLDivElement>>('legend');
  private readonly legendPlace = viewChild.required<ElementRef<HTMLDivElement>>('legendPlace');
  readonly thumbnailRef = viewChild<ElementRef<HTMLImageElement>>('thumbnail');

  readonly interactor = input<InteractorsComponent>();
  readonly pathwayId = model.required<string>();
  /** A diagram has been drawn, with the stable id of the pathway it shows. */
  readonly diagramLoaded = output<string>();
  /** The pathway's diagram could not be loaded. */
  readonly diagramFailed = output<string>();
  /**
   * Whether the diagram says so itself when it could not be loaded. A host
   * with its own message for that, like the embeddable diagram, turns it off.
   */
  readonly reportFailure = input(true);
  /** What the reader is told when it could not be shown: the shared words (spec 038). */
  protected readonly failureSentence = stateWords('part-failed', { part: 'this diagram' }).sentence;
  /** The last diagram asked for could not be loaded or drawn. */
  readonly loadFailed = signal(false);

  /** The entity a right-click landed on, or null when no popup is open. */
  readonly popupTarget = signal<EntityPopupTarget | null>(null);

  /**
   * The viewport as it was when the popup opened.
   *
   * Clicking a molecule flies the diagram to it, so going back has to mean
   * "the view I was looking at", not "fit to the entity" -- the latter lands
   * you at a zoom you were never at, which is its own kind of lost.
   */
  private popupViewport: { zoom: number; pan: cytoscape.Position } | null = null;

  readonly controlZoom = signal<number>(0);
  readonly controlMinZoom = signal<number>(1);
  readonly controlMaxZoom = signal<number>(100);

  readonly controlRange = computed(() => this.controlMaxZoom() - this.controlMinZoom());

  /** The diagram is a disease pathway drawn over its normal one. */
  readonly comparing = signal(false);
  /**
   * The reader is comparing it with the normal pathway: the handle is in, and
   * the normal pathway shows to its left. Off, the disease layer covers the
   * whole diagram -- the disease pathway alone, as it opens.
   */
  readonly compareMode = signal(false);
  /**
   * The handle and the disease side's tint are showing: from the moment a
   * comparison starts until the layer has slid back out of it. Not the same
   * as `compareMode`, which says where it is going and turns at once.
   */
  readonly compareShown = signal(false);
  private compareAnimation = 0;
  /** Where the line is, as a share of the width, so a resize keeps it in view. */
  private compareFraction = 0;
  isInitialLoad: boolean = true;

  private readonly hierarchyHover = inject(HierarchyHoverService);

  constructor() {
    this.isInitialLoad = this.state.isFirstNavigation();
    effect(() => this.pathwayId() && this.loadDiagram());
    // A reaction or sub-pathway pointed at in the hierarchy stands out here,
    // as the old browser drew it in yellow; nothing reached the diagram before.
    // It stands out by fading the rest (see `.hierarchy-dim` in the style), so
    // it reads on any sub-pathway tint.
    effect((onCleanup) => {
      const stId = this.hierarchyHover.hovered();
      if (!stId?.startsWith('R-')) return;
      const changed = untracked(() =>
        this.cys.filter(Boolean).flatMap((cy) => {
          const found = cy.collection().union(this.getElements([stId], cy));
          // A reaction is its node, the lines through it, and what they connect:
          // faded participants would leave a bold line between unreadable names.
          const lines = found.union(found.nodes('.reaction').connectedEdges());
          const lit = lines.union(lines.connectedNodes());
          if (lit.empty()) return [];
          // The reader's own selection and flags stay: sweeping down the tree
          // must not hide them. The hovered sub-pathway's name stays too.
          const litPathways = new Set(lit.edges().map((edge): unknown => edge.data('pathway')));
          const dimmed = cy
            .elements()
            .not(lit)
            .not('.Compartment')
            .not('.flag')
            .not('.always-visible')
            .not(':selected')
            .filter(
              (element) =>
                !element.hasClass('Shadow') || !litPathways.has(element.data('reactomeId'))
            );
          cy.batch(() => {
            lit.addClass('hierarchy-hover');
            dimmed.addClass('hierarchy-dim');
          });
          // The zoom handler owns the sub-pathway bands; let it redraw them.
          // Only that handler: the others (structures, badges) cost as much and
          // have nothing to do with this.
          interactivityOf(cy)?.onZoom.shadow();
          return [{ cy, lit, dimmed }];
        })
      );
      onCleanup(() =>
        changed.forEach(({ cy, lit, dimmed }) => {
          cy.batch(() => {
            lit.removeClass('hierarchy-hover');
            dimmed.removeClass('hierarchy-dim');
          });
          interactivityOf(cy)?.onZoom.shadow();
        })
      );
    });
    // Redraw the interactors whenever the reader moves the confidence control.
    // Both diagrams, because the comparison view has its own graph and an
    // interactor hidden in one but not the other would be a difference the
    // reader did not ask for.
    effect(() => {
      const threshold = clampThreshold(this.state.interactorScore());
      for (const style of [this.reactomeStyle, this.reactomeStyleCompare]) {
        const cy = style?.cy;
        if (cy) this.interactorsService.applyInteractorThreshold(cy, threshold);
      }
    });
    effect(
      () => {
        // Read to subscribe: the effect re-runs when the flagged identifiers change.
        this.data.flagIdentifiers();
        if (!this.data.flagResource.isLoading())
          this.avoidSideEffect(() =>
            this.cys.forEach((cy) => this.flag(this.data.flagIdentifiers(), cy))
          );
        // this.flagging = false;
      },
      { debugName: 'diagram flagging' }
    );
    effect(
      () => {
        const selected = this.state.select();
        if (selected && !this.selecting)
          this.avoidSideEffect(() => this.cys.forEach((cy) => this.select(selected, cy)));
        this.selecting = false;
      },
      { debugName: 'diagram selecting' }
    );
    effect(() => {
      // Both read here, not left to whatever loadAnalysis happens to read: a new
      // token or a new resource each reload the colouring.
      const result = this.state.analysis();
      this.state.resourceFilter();
      this.avoidSideEffect(() => this.loadAnalysis(result));
    });
    effect(() => {
      const scale = this.analysis.palette().scale;
      if (this.cy) this.reactomeStyle?.loadAnalysis(this.cy, scale);
    });
    effect(() => {
      const index = this.analysis.sampleIndex();
      this._loadAnalysisFn?.(index);
    });
    effect(() => {
      // Update style upon dark change
      this.dark.isDark();
      this.updateStyle();
    });
    effect(() => {
      const overlay = this.deltaSignal.overlay();
      const palette = this.deltaSignal.palette();
      this.avoidSideEffect(() => this.applyDeltaSignalOverlay(overlay, palette));
    });

    this.download.figureState(this, DownloadTarget.DIAGRAM, 'loading');
    effect(() => {
      const request = this.download.downloadRequest();
      // Only a request made while this diagram was the one on screen.
      if (request?.owner === this) {
        // Nothing here awaits, so the effect never needed to be async. The
        // export runs on its own and reports its own failure.
        void this.export(request.format).then(
          () => this.download.finished(request.id),
          (error: unknown) =>
            this.download.failed(error, `Diagram ${request.format} export failed`, request.id)
        );
        this.download.resetDownload();
      }
    });
  }

  async export(format: string) {
    // The sub-pathway tints and labels are navigational aids, and in a figure
    // they compete with the biology. Hidden for the duration of the export and
    // put back afterwards, rather than exported and cropped out later.
    const hideSubpathways = !includeSubpathways();
    if (hideSubpathways) {
      this.cys.filter(Boolean).forEach((cy) => this.setSubPathwayVisibility(false, cy));
    }
    try {
      await this.exportRaster(format);
    } finally {
      if (hideSubpathways) {
        // Back to what the view called for, which is not always "visible": with
        // a flag active the diagram deliberately hides them.
        const flagged = this.state.flag().length > 0;
        this.cys.filter(Boolean).forEach((cy) => this.setSubPathwayVisibility(!flagged, cy));
      }
    }
  }

  private async exportRaster(format: string) {
    if (format === DownloadFormat.SVG) {
      this.exportSvg();
      return;
    }

    const isJpeg = format === DownloadFormat.JPEG;
    const options: cytoscape.ExportJpgBlobPromiseOptions = {
      full: true,
      ...(isJpeg ? { quality: 0.9 } : {}),
      // JPEG has no alpha channel, so a transparent background composites to
      // black rather than to nothing. PNG keeps the transparency.
      bg: isJpeg ? '#ffffff' : 'transparent',
      output: 'blob-promise',
    };

    const blobs = this.cys.map((cy) =>
      format === DownloadFormat.PNG ? cy.png(options) : this.jpegBlob(cy, options)
    );
    let blob: Blob;
    if (blobs.length > 1) {
      const images = await Promise.all(blobs.map((blob) => blob.then(createImageBitmap)));
      const bbs = this.cys.map((cy) => cy.elements().boundingBox({ includeLabels: false }));
      // Each layer is drawn in a container; without one, as mergeImages fills a missing colour.
      const bgColors = this.cys.map((cy) => {
        const container = cy.container();
        return container ? getComputedStyle(container).backgroundColor : 'transparent';
      });
      blob = await this.mergeImages(
        images,
        bbs,
        bgColors,
        format === DownloadFormat.JPEG ? 'image/jpeg' : 'image/png',
        options.quality
      );
    } else {
      // The diagram itself is always the first layer.
      const [only] = blobs;
      if (only === undefined) throw new Error('There is no diagram on screen to export');
      blob = await only;
    }

    this.download.export(blob, format as DownloadFormat, this.pathwayId());
  }

  /**
   * The whole diagram on a canvas, including anything drawn by a custom layer.
   *
   * cytoscape has two ways to produce this and only one of them sees
   * everything. The renderer's own bufferCanvasImage draws the graph;
   * cytoscape-layers composes the graph together with the layers on top of it
   * -- which is where the analysis overlay and the interactor decorations live.
   * Ask the layers when there are any, and the renderer when there are not.
   *
   * Public because the headless render page builds animation frames from it.
   * Going through here rather than cy.png() means a frame contains what the
   * screen contains.
   */
  exportCanvas(cy: cytoscape.Core, options: cytoscape.ExportJpgBlobPromiseOptions) {
    const layers = cy.scratch('_layers') as
      { hasCustomLayer?: () => boolean; toCanvas?: (o: unknown) => HTMLCanvasElement } | undefined;

    return layers?.toCanvas && layers.hasCustomLayer?.()
      ? layers.toCanvas({ ...options, bg: options.bg ?? '#fff' })
      : (
          cy as unknown as {
            renderer: () => { bufferCanvasImage: (o: unknown) => HTMLCanvasElement };
          }
        )
          .renderer()
          .bufferCanvasImage(options);
  }

  /**
   * The diagram as JPEG.
   *
   * Not cy.jpg(). cytoscape-layers replaces cy.png/jpg/jpeg on the instance so
   * custom layers appear in an export, and its jpg() ends with
   * `output(o, this.toCanvas(o), 'image/png')` -- the wrong media type in the
   * JPEG branch. The file was named .jpeg and contained PNG bytes.
   *
   * The override only takes effect when a custom layer exists, which the
   * diagram has and a bare graph does not, so this looks like a cytoscape bug
   * until you notice it only happens here.
   *
   * Take the canvas the layers compose -- so nothing is lost from the picture
   * -- and encode it as JPEG.
   */
  private async jpegBlob(
    cy: cytoscape.Core,
    options: cytoscape.ExportJpgBlobPromiseOptions
  ): Promise<Blob> {
    const canvas = this.exportCanvas(cy, options);

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('canvas.toBlob returned null'))),
        'image/jpeg',
        options.quality ?? 0.9
      );
    });
  }

  /**
   * Export the diagram as SVG.
   *
   * cy.svg() comes from Reactome's cytoscape.js fork -- see the overrides entry
   * in package.json -- and is not in upstream cytoscape yet. It runs the
   * renderer's own drawing code against a context that records SVG, so what it
   * produces is what the diagram draws, at any size, with selectable text.
   *
   * No bg is passed: an SVG with no background rect is transparent, which is
   * what the raster exports ask for too.
   */
  private exportSvg() {
    const svgs = this.cys.map((cy) => cy.svg({ full: true }));
    if (!svgs.length) throw new Error('There is no diagram on screen to export');

    const blob = new Blob([this.withDiagramFont(this.composeSvgs(svgs))], {
      type: 'image/svg+xml;charset=utf-8',
    });
    // Saved as every figure is: revoking the link straight after the click, as
    // this used to, can cancel the download before the browser has read it.
    this.download.export(blob, DownloadFormat.SVG, this.pathwayId());
  }

  /**
   * Ask the file to fetch the diagram's font when something opens it.
   *
   * The export names the font the style asks for, and the style asks for
   * Roboto, which the page loads but a saved file does not have. Viewers were
   * substituting their default serif, whose metrics are nothing like Roboto's,
   * so labels laid out to fit their shapes no longer did.
   *
   * The font-family in the style now ends in Helvetica/Arial/sans-serif, which
   * is what this falls back to offline or in an editor that ignores @import --
   * close enough that labels still fit. This gets the real thing when the file
   * is opened in a browser with a network, at the cost of one external request
   * from the saved file.
   */
  private withDiagramFont(svg: string): string {
    // Wrapped in CDATA: SVG is XML, and the ampersand in the font URL is an
    // invalid entity reference otherwise -- it made the whole file unparseable.
    const style =
      `<style type="text/css"><![CDATA[@import url('https://fonts.googleapis.com/css2` +
      `?family=Roboto:wght@300;400;500;600&display=block');]]></style>`;
    return svg.replace(/(<svg\b[^>]*>)/, `$1${style}`);
  }

  /**
   * Lay several exported diagrams side by side, for the comparison view.
   *
   * SVG nests, so each diagram goes in as a child <svg> offset along x rather
   * than having its geometry rewritten -- the raster path has to composite
   * bitmaps to do the same thing.
   */
  private composeSvgs(svgs: string[]): string {
    const [first = ''] = svgs;
    if (svgs.length === 1) return first;

    const sized = svgs.map((svg) => ({
      svg,
      width: Number(/\bwidth="([\d.]+)"/.exec(svg)?.[1] ?? 0),
      height: Number(/\bheight="([\d.]+)"/.exec(svg)?.[1] ?? 0),
    }));

    const width = sized.reduce((total, s) => total + s.width, 0);
    const height = Math.max(...sized.map((s) => s.height));
    if (!width || !height) return first;

    let x = 0;
    const children = sized
      .map((s) => {
        const child = s.svg.replace('<svg ', `<svg x="${x}" y="0" `);
        x += s.width;
        return child;
      })
      .join('');

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"` +
      ` viewBox="0 0 ${width} ${height}">${children}</svg>`
    );
  }

  async mergeImages(
    images: ImageBitmap[],
    bbs: BoundingBox12[],
    bgColors: string[],
    format: 'image/jpeg' | 'image/png',
    quality?: number
  ): Promise<Blob> {
    // Compute merged canvas size in model space
    const xMin = Math.min(...bbs.map((bb) => bb.x1));
    const yMin = Math.min(...bbs.map((bb) => bb.y1));
    const xMax = Math.max(...bbs.map((bb) => bb.x2));
    const yMax = Math.max(...bbs.map((bb) => bb.y2));

    // Calculate scale ratio between pixel space (image) and model space (bounding box)
    // Assume all images have the same scale - use the first one
    const [firstBb] = bbs;
    const [firstImage] = images;
    if (!firstBb || !firstImage) throw new Error('There are no layers to merge.');
    const bbWidth = firstBb.x2 - firstBb.x1;
    const scale = firstImage.width / bbWidth;

    const mergedWidth = (xMax - xMin) * scale;
    const mergedHeight = (yMax - yMin) * scale;

    const canvas = document.createElement('canvas');
    canvas.width = mergedWidth;
    canvas.height = mergedHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('The browser gave no canvas to merge the layers on.');
    if (format === 'image/jpeg') {
      ctx.fillStyle = this.dark.isDark() ? '#000' : '#fff';
      ctx.fillRect(0, 0, mergedWidth, mergedHeight);
    }

    images.forEach((image, i) => {
      // One box and one colour per layer, as images has.
      const bb = bbs[i];
      if (!bb) return;
      const offsetX = (bb.x1 - xMin) * scale; // shift relative to merged bbox, scaled to pixel space
      const offsetY = (bb.y1 - yMin) * scale;

      // Fill background color for this layer
      ctx.fillStyle = bgColors[i] ?? 'transparent';
      ctx.fillRect(0, 0, mergedWidth, mergedHeight);

      // Draw image on top
      ctx.drawImage(image, offsetX, offsetY);
      image.close();
    });

    return canvasBlob(canvas, format, quality);
  }

  zoomToCytoscapeTransform = (x: number) =>
    this.minZoom() *
    Math.pow(this.maxZoom() / this.minZoom(), (x - this.controlMinZoom()) / this.controlRange());
  zoomToControlTransform = (zoomCy: number) =>
    this.controlMinZoom() +
    this.controlRange() *
      (Math.log(zoomCy / this.minZoom()) / Math.log(this.maxZoom() / this.minZoom()));
  readonly thumbnailImg = signal<string>('');
  sizeObserver!: ResizeObserver;
  readonly containerSize = signal<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  readonly thumbnailSize = signal<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  readonly boundingBox = signal<BoundingBoxWH>({ x1: 0, y1: 1, w: 1, h: 1 });

  readonly thumbnailViewBox = computed(
    () => `0 0 ${this.thumbnailSize().width} ${this.thumbnailSize().height}`
  );
  readonly viewportPosition = signal<{ x: number; y: number }>({ x: 0, y: 0 });
  readonly zoomLevel = signal<number>(0.1);
  readonly minZoom = signal<number>(0.1);
  readonly maxZoom = signal<number>(15);

  readonly thumbnailRxA = computed(() => (END_RX - INIT_RX) / (this.maxZoom() - this.minZoom()));
  readonly thumbnailRxB = computed(() => INIT_RX - this.thumbnailRxA() * this.minZoom());
  readonly thumbnailRx = computed(
    () => this.zoomLevel() * this.thumbnailRxA() + this.thumbnailRxB()
  );

  readonly shrunkViewport = computed(() => {
    // Get bounding box of the entire graph
    const bbox = this.boundingBox();

    // Get current zoom and pan
    const zoom = this.zoomLevel();
    const pan = this.viewportPosition(); // {x, y}

    // Get main container size (in pixels)
    const mainWidth = this.containerSize().width;
    const mainHeight = this.containerSize().height;

    // Define your thumbnail size (in pixels)
    const thumbWidth = this.thumbnailSize().width;
    const thumbHeight = this.thumbnailSize().height;

    // Compute scale factor between global graph and thumbnail
    const scaleX = thumbWidth / bbox.w;
    const scaleY = thumbHeight / bbox.h;
    const scale = Math.min(scaleX, scaleY); // uniform scaling

    // Offset to center the graph in the thumbnail
    const offsetX = (thumbWidth - bbox.w * scale) / 2;
    const offsetY = (thumbHeight - bbox.h * scale) / 2;

    // Viewport dimensions in graph coordinate space
    const viewW = mainWidth / zoom;
    const viewH = mainHeight / zoom;

    // Viewport top-left in graph space
    const viewX = -pan.x / zoom;
    const viewY = -pan.y / zoom;

    // Convert to thumbnail coordinates
    return {
      x: (viewX - bbox.x1) * scale + offsetX,
      y: (viewY - bbox.y1) * scale + offsetY,
      width: viewW * scale,
      height: viewH * scale,
    };
  });

  cy?: cytoscape.Core;
  reactomeStyle?: Style;
  cyCompare?: cytoscape.Core;
  reactomeStyleCompare?: Style;
  legend?: cytoscape.Core;
  cys: cytoscape.Core[] = [];
  reactomeStyles: Style[] = [];

  /** The boxes each entity drawn inside others is in, by its id: see containersByEntity. */
  containers = new Map<string, string[]>();

  readonly hovering = signal(false);
  selecting = false; // Avoid zooming in diagram when selection came from in diagram
  flagging = false; // Avoid flagging in diagram when flagging came from in diagram

  ngAfterViewInit(): void {
    const container = this.cytoscapeContainer().nativeElement;
    const compareContainer = this.compareContainer().nativeElement;
    const legendContainer = this.legendContainer().nativeElement;

    Object.values(ReactomeEventTypes).forEach((type) => {
      container.addEventListener(type, (e) => this._reactomeEvents$.next(e as ReactomeEvent));
      compareContainer.addEventListener(type, (e) =>
        this._reactomeEvents$.next(e as ReactomeEvent)
      );
      legendContainer.addEventListener(type, (e) => this._reactomeEvents$.next(e as ReactomeEvent));
    });

    this.reactomeStyle = new Style(container);

    this.underlayPadding = extract(this.reactomeStyle.properties.shadow.padding);

    // Cancelled with the component: a diagram removed while these load would
    // otherwise make its cytoscape instance afterwards, with nothing left to
    // destroy it (see ngOnDestroy).
    this.diagram
      .getLegend()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((legend) => {
        this.legend = cytoscape({
          container: legendContainer,
          elements: legend,
          ...(this.reactomeStyle && { style: this.reactomeStyle.getStyleSheet() }),
          layout: { name: 'preset' },
          boxSelectionEnabled: false,
        });
        this.reactomeStyle?.bindToCytoscape(this.legend);

        this.legend.zoomingEnabled(false);
        this.legend.panningEnabled(false);
        this.legend.minZoom(0);
      });
    // For the details panel's Legend tab on a phone (spec 034, T026).
    const legendPlace = this.legendPlace().nativeElement;
    const inTab = () => !legendPlace.closest('#legend-boundary');
    // There, a finger's swipe scrolls the tab: cytoscape takes a touch that
    // starts on any of the legend's elements as the start of a drag, and stops
    // the page scrolling, so a legend made of little else could not be
    // scrolled past. A tap still selects, as the click the browser makes of
    // it. At the edge, as it was.
    legendPlace.addEventListener(
      'touchstart',
      (event) => {
        if (inTab()) event.stopPropagation();
      },
      { capture: true, passive: true }
    );
    // And there it moves on the page without cytoscape knowing, which keeps
    // where its box was: the tab scrolls, the panel is resized. A tap after a
    // scroll selected the kind drawn above the one tapped. So it is told
    // before each pointer reaches it.
    for (const type of ['pointerdown', 'pointerover']) {
      legendPlace.addEventListener(
        type,
        () => {
          if (inTab()) this.legend?.resize();
        },
        { capture: true, passive: true }
      );
    }
    this.viewLegend.offer(this, {
      element: legendPlace,
      fit: () => this.updateLegend(),
    });

    this.sizeObserver = new ResizeObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.target === container) {
          this.containerSize.set(entry.contentRect);
          this.keepComparePosition();

          // Update min zoom to be able to fit the whole diagram in the resized viewport
          if (this.cy) {
            const bbox = this.boundingBox();
            const minZoom = Math.min(
              this.containerSize().width / (bbox.w + FIT_PADDING),
              this.containerSize().height / (bbox.h + FIT_PADDING)
            );

            this.minZoom.set(minZoom);
            this.cys.forEach((cy) => {
              cy.minZoom(minZoom);
              if (cy.zoom() < minZoom) {
                this.zoomLevel.set(minZoom);
                cy.zoom(minZoom);
              }
            });
          }
        }

        if (entry.target === this.thumbnailRef()?.nativeElement)
          this.thumbnailSize.set(entry.contentRect);
      });
    });

    this.sizeObserver.observe(container);
    const thumbnail = this.thumbnailRef()?.nativeElement;
    if (thumbnail) this.sizeObserver.observe(thumbnail);

    this.loadDiagram();
  }

  /**
  /**
   * Drag state for the thumbnail. Panning follows the pointer once pressed, so
   * the whole gesture is one press-move-release rather than repeated clicks.
   *
   * Deliberately no setPointerCapture: capturing on pointerdown and releasing
   * on pointerup leaks the capture whenever the release does not arrive on the
   * same element, and a retained capture retargets every later pointer event to
   * the thumbnail -- which silently kills right-click, selection and hovering
   * across the whole diagram. Tracking the drag on the window instead cannot
   * leave that behind.
   */
  private thumbnailDragging = false;

  onThumbnailPointerDown(event: PointerEvent) {
    event.preventDefault();
    this.thumbnailDragging = true;
    this.panFromThumbnail(event);
  }

  onWindowPointerMove(event: PointerEvent) {
    if (this.thumbnailDragging) this.panFromThumbnail(event);
  }

  endThumbnailDrag() {
    this.thumbnailDragging = false;
  }

  /**
   * Centre the diagram on the point pressed in the thumbnail.
   *
   * This is the inverse of the mapping shrunkViewport() uses to draw the
   * viewport rectangle: that turns graph coordinates into thumbnail pixels, and
   * this turns thumbnail pixels back into graph coordinates. Keep the two in
   * step -- if the scale or centring offset changes in one, the rectangle and
   * the pointer stop agreeing about where the user is pointing.
   */
  private panFromThumbnail(event: PointerEvent) {
    const cy = this.cy;
    const image = this.thumbnailRef()?.nativeElement;
    if (!cy || !image) return;

    const bbox = this.boundingBox();
    if (!bbox.w || !bbox.h) return;

    const { width: thumbWidth, height: thumbHeight } = this.thumbnailSize();
    const rect = image.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    // thumbnailSize comes from a ResizeObserver on the image's content box,
    // which is the space shrunkViewport() and the svg viewBox both work in.
    // Normalise the pointer into that space rather than assuming it matches
    // the on-screen rectangle.
    // Clamped: the drag is tracked on the window, so the pointer can be well
    // outside the thumbnail and should pin to its edge rather than extrapolate.
    const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);
    const thumbX = clamp(((event.clientX - rect.left) / rect.width) * thumbWidth, thumbWidth);
    const thumbY = clamp(((event.clientY - rect.top) / rect.height) * thumbHeight, thumbHeight);

    const scale = Math.min(thumbWidth / bbox.w, thumbHeight / bbox.h);
    const offsetX = (thumbWidth - bbox.w * scale) / 2;
    const offsetY = (thumbHeight - bbox.h * scale) / 2;

    const graphX = (thumbX - offsetX) / scale + bbox.x1;
    const graphY = (thumbY - offsetY) / scale + bbox.y1;

    const zoom = cy.zoom();
    cy.pan({
      x: this.containerSize().width / 2 - graphX * zoom,
      y: this.containerSize().height / 2 - graphY * zoom,
    });
  }

  thumbnailLoaded() {
    const thumbnail = this.thumbnailRef()?.nativeElement;
    if (thumbnail) this.thumbnailSize.set(thumbnail.getBoundingClientRect());
  }

  /**
   * Moves the selection into view when the view no longer shows it all, as when
   * a phone's sheet has risen under it (spec 034, T029, FR-025); the zoom is
   * left as the reader had it.
   */
  keepSelectionInView(): void {
    const cy = this.cy;
    if (!cy) return;
    const selected = cy.elements(':selected');
    if (selected.empty()) return;
    // The container is shorter now, which cytoscape learns only when told.
    cy.resize();
    const box = selected.renderedBoundingBox();
    const inView =
      box.x1 >= IN_VIEW_MARGIN &&
      box.y1 >= IN_VIEW_MARGIN &&
      box.x2 <= cy.width() - IN_VIEW_MARGIN &&
      box.y2 <= cy.height() - IN_VIEW_MARGIN;
    if (!inView) cy.animate({ center: { eles: selected } }, { duration: 250 });
  }

  ngOnDestroy(): void {
    this.sizeObserver.disconnect();
    this.download.figureGone(this);
    this.viewLegend.withdraw(this);
    // Cytoscape binds resize, scroll and pointer listeners on window, and only
    // destroy() removes them. A new instance in the same container destroys the
    // old one itself, so this is only for the last: without it, every diagram
    // removed from a page -- an embedded one on a partner's single-page app, or
    // this one on leaving the browser -- left its listeners and canvases behind.
    const instances: (cytoscape.Core | undefined)[] = [this.cy, this.cyCompare, this.legend];
    for (const cy of instances) cy?.destroy();
  }

  // The controls below are on screen while the diagram loads, when there is no
  // graph yet to move: until then they do nothing.

  // Needs Input event binding to react to mouse drag instead of mouse drop on slider
  zoom(inputEvent: Event) {
    const cy = this.cy;
    if (!cy) return;
    cy.zoom({
      level: this.zoomToCytoscapeTransform((inputEvent.target as HTMLInputElement).valueAsNumber),
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  }

  zoomIn() {
    const cy = this.cy;
    if (!cy) return;
    cy.zoom({
      level: cy.zoom() * 1.2,
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  }

  zoomOut() {
    const cy = this.cy;
    if (!cy) return;
    cy.zoom({
      level: cy.zoom() / 1.2,
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  }

  move(direction: 'up' | 'right' | 'down' | 'left', distance = 50) {
    const x = direction === 'right' ? -distance : direction === 'left' ? distance : 0;
    const y = direction === 'up' ? distance : direction === 'down' ? -distance : 0;
    this.cy?.panBy({ x, y });
  }

  fitScreen() {
    this.cy?.animate({
      fit: {
        eles: '*',
        padding: FIT_PADDING,
      },
      duration: 1000,
      easing: 'ease-in-out',
    });
  }

  private loadDiagram(): void {
    this.event.diagramPathway$
      .pipe(
        filter(isDefined),
        take(1),
        switchMap((event) => {
          // If the diagramId is a subpathway without diagram, and it is a first load then load parent diagram
          // For instance: ../PathwayBrowser/R-HSA-69541
          if (!isPathwayWithDiagram(event) && this.isInitialLoad) {
            return this.loadSubpathwayWithDiagram(event);
          }
          // Pathway with a diagram
          return this.loadElvDiagram();
        }),
        catchError(() => of(null)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe((drawn) => {
        this.isInitialLoad = false;
        this.loadFailed.set(!drawn);
        this.download.figureState(this, DownloadTarget.DIAGRAM, drawn ? 'ready' : 'failed');
        if (drawn) this.diagramLoaded.emit(this.pathwayId());
        else this.diagramFailed.emit(this.pathwayId());
      });
  }

  /**
   * The pathway being drawn, or last drawn.
   *
   * loadDiagram runs from two places on a first render -- the pathwayId effect
   * and ngAfterViewInit, the second there because the first can run before the
   * container exists -- and both reached this point, so every diagram was
   * fetched and drawn twice (four file requests, two draws). The first one to
   * get here draws; a second for the same pathway has nothing to do.
   */
  private drawing?: string;

  loadElvDiagram(): Observable<ElementsDefinition> {
    // Prevent execution until the view is ready: the style ngAfterViewInit
    // makes for the container, which then loads the diagram itself.
    const style = this.reactomeStyle;
    if (!style) return EMPTY;
    const pathwayId = this.pathwayId();
    if (this.drawing === pathwayId) return EMPTY;
    this.drawing = pathwayId;
    this.loadFailed.set(false);
    this.download.figureState(this, DownloadTarget.DIAGRAM, 'loading');

    const container = this.cytoscapeContainer().nativeElement;
    return this.diagram.getDiagram(pathwayId).pipe(
      // Its labels are measured once, when drawn: in their own fonts, not a
      // fallback's (diagram-fonts.ts).
      switchMap((elements) => from(diagramFontsReady()).pipe(map(() => elements))),
      tap((elements) => {
        this.comparing.set(
          elements.nodes.some((node) => node.data['isFadeOut']) ||
            elements.edges.some((edge) => edge.data['isFadeOut'])
        );
        // Each disease pathway opens on its own, not compared -- including
        // the next one after a comparison, whose layer would start where that
        // one's handle was left.
        this.resetCompare();

        const cy = cytoscape({
          container: container,
          elements: elements,
          style: style.getStyleSheet(),
          layout: { name: 'preset' },
        });
        this.cy = cy;
        this.cys[0] = cy;
        this.reactomeStyles[0] = style;
        // A pathway with no disease has no compare layer: the previous
        // disease pathway's must not stay in the list exports draw from.
        if (!this.comparing()) {
          this.cys.length = 1;
          this.reactomeStyles.length = 1;
        }
        style.bindToCytoscape(cy);

        this.containers = containersByEntity(
          cy.nodes().map((node) => ({
            stId: textData(node, 'graph.stId'),
            inside: graphInside(node),
          }))
        );

        cy.on('zoom', () => this.controlZoom.set(this.zoomToControlTransform(cy.zoom())));

        style.clearCache();
        cy.on('dblclick', '.SUB.Pathway', (e: cytoscape.EventObjectNode) =>
          this.openPathway(e.target)
        );

        // Right-click menu on entities. The old site offered Molecule /
        // Pathways / Interactors here and curators still reach for it; each
        // item is a shortcut to somewhere the details panel already goes.
        cy.on('cxttap', '.PhysicalEntity', (e: cytoscape.EventObjectNode) => {
          const pointer = e.originalEvent as MouseEvent | undefined;
          if (pointer) this.openPopup(cy, e.target, pointer.clientX, pointer.clientY);
        });

        // A finger's way to it, which has no right button: a long press
        // (spec 034, T030, FR-026). A mouse held down is not one.
        cy.on('taphold', '.PhysicalEntity', (e: cytoscape.EventObjectNode) => {
          if (!isTouch(e)) return;
          const view = container.getBoundingClientRect();
          this.openPopup(
            cy,
            e.target,
            view.left + e.renderedPosition.x,
            view.top + e.renderedPosition.y
          );
        });

        // A finger's way into a sub-pathway or an interacting pathway, which
        // a mouse opens with a double-click: a tap on it once selected (spec
        // 034, T030, FR-026). Whether it was selected is read as the finger
        // goes down, before this tap selects it; a long press is not a tap.
        let tappedSelected: cytoscape.NodeSingular | undefined;
        cy.on('tapstart', PATHWAY_NODES, (e: cytoscape.EventObjectNode) => {
          tappedSelected = isTouch(e) && e.target.selected() ? e.target : undefined;
        });
        cy.on('taphold', () => (tappedSelected = undefined));
        cy.on('tap', PATHWAY_NODES, (e: cytoscape.EventObjectNode) => {
          const again = tappedSelected === e.target;
          tappedSelected = undefined;
          if (again) this.openPathway(e.target);
        });

        // Right-clicking the background dismisses it.
        cy.on('cxttap', (e) => {
          if (e.target === cy) this.popupTarget.set(null);
        });

        // Keeps what the reader selected, like the `.SUB.Pathway` handler above.
        //
        // This used to set `select` to the pathway being left, to orient the
        // reader in the diagram they arrived in. It also discarded their own
        // selection: a curator searched for an entity, double-clicked a pathway
        // box, and found it unselected (#168). The two ways out of a diagram
        // disagreed about this, and only one of them told you.
        //
        // Where you came from is still one Back away; what you were looking at
        // was not recoverable at all.
        cy.on('dblclick', '.Interacting.Pathway', (e: cytoscape.EventObjectNode) =>
          this.openPathway(e.target)
        );

        const shadowNodes = cy.nodes('.Shadow');
        this.event.setSubpathwayColors(
          shadowNodes.length > 0
            ? new Map(shadowNodes.map((node) => [node.data('reactomeId'), node.data('color')]))
            : undefined
        );

        // Of whichever diagram is drawn by then.
        setTimeout(() => {
          if (this.cy) this.thumbnailImg.set(this.cy.png({ full: true, maxHeight: 240 }));
        }, 5);
        cy.on('viewport', () => {
          this.zoomLevel.set(cy.zoom());
          this.viewportPosition.set({ ...cy.pan() });
        });

        this.zoomLevel.set(cy.zoom());
        this.minZoom.set(cy.minZoom());
        this.maxZoom.set(cy.maxZoom());
        this.viewportPosition.set({ ...cy.pan() });
        this.boundingBox.set(
          cy.elements().boundingBox({
            includeEdges: true,
            includeNodes: true,

            includeLabels: false,
            includeMainLabels: false,
            includeOverlays: false,
            includeUnderlays: false,
            includeSourceLabels: false,
            includeTargetLabels: false,
          })
        );

        this.loadCompare(cy, elements, container);

        this.avoidSideEffect(() => this.stateToDiagram());
      })
    );
  }

  loadSubpathwayWithDiagram(event: EventModel) {
    return this.event.fetchEventAncestors(this.pathwayId()).pipe(
      map((ancestors) => this.event.getFinalAncestor(ancestors)),
      switchMap((lineage) => {
        // In the ancestors just fetched, not the event's own copy, which the
        // page fills from a fetch of its own: when that one was still on its
        // way, no parent was found and the pathway was reported missing.
        const pathwayWithDiagram = this.event.getPathwayWithDiagram(
          event,
          lineage.length ? lineage : event.ancestors
        );
        if (pathwayWithDiagram) {
          const newDiagramId = pathwayWithDiagram.stId;
          const diagramId = this.pathwayId();
          // The same diagram: another load of this pathway is drawing it, so
          // there is nothing to do -- which is not a failure.
          if (newDiagramId === diagramId) return EMPTY;
          // Showing the parent's diagram is a correction, not a step the reader
          // took, so it replaces the address rather than adding to history.
          // Written as two steps of its own (the pathway, then the selection),
          // Back returned to this pathway, which handed off again: Back did
          // nothing (#168). The diagram loads from the new address, as for any
          // other pathway.
          //
          // The sub-pathway is selected to show where it sits in the parent --
          // unless the address already selects something: an entity a link
          // pointed at is what the reader came for, and selecting the
          // sub-pathway over it landed them on the wrong details.
          const select = untracked(() => this.state.select()) ?? event.stId;
          void this.state
            .navigateTo(newDiagramId, {
              queryParamsHandling: 'merge',
              queryParams: { select },
              replaceUrl: true,
            })
            // Only if this navigation happened: one the reader's next click
            // superseded resolves false, and the selection belongs to it.
            .then((navigated) => navigated && this.state.select.set(select))
            // navigateTo reports a failure itself; this derived promise must
            // not go unhandled.
            .catch(() => undefined);
          return EMPTY;
        }
        return of(null);
      })
    );
  }

  public initialiseReplaceElements() {
    const cy = this.cy;
    if (cy && this.comparing())
      cy.batch(() => {
        cy.elements('[!isBackground]').style('visibility', 'hidden');
        cy.edges('.shadow').style('underlay-padding', 0);
        this.lastIndex = 0;
        this.updateReplacementVisibility();
        cy.elements('.Compartment').style('visibility', 'visible');
      });
  }

  private loadCompare(
    cy: cytoscape.Core,
    elements: cytoscape.ElementsDefinition,
    container: HTMLDivElement
  ) {
    const getPosition = (e: cytoscape.SingularElementArgument) =>
      e.is('.Shadow') ? Number(e.data('triggerPosition')) : e.boundingBox().x1;
    if (this.comparing()) {
      cy.elements('[!isBackground]').style('visibility', 'hidden');
      this.replacedElements = cy
        .elements('[?replacedBy]')
        .add('[?isCrossed]')
        .sort((a, b) => getPosition(a) - getPosition(b))
        .style('visibility', 'hidden')
        .toArray();

      this.replacedElementsPosition = this.replacedElements.map(getPosition);

      cy.on('add', (e: ElementEvent) => {
        const addedElement = e.target;
        if (addedElement.data('replacedBy') || addedElement.data('isCrossed')) {
          const x = getPosition(addedElement);
          let index = this.replacedElementsPosition.findIndex((x1) => x1 >= x);
          if (index === -1) index = this.replacedElements.length;

          this.replacedElements.splice(index, 0, addedElement);
          this.replacedElementsPosition.splice(index, 0, x);
          addedElement.style('visibility', 'hidden');
        }
      });

      cy.on('remove', (e: ElementEvent) => {
        const removedElement = e.target;
        const index = this.replacedElements.indexOf(removedElement);
        if (index > -1) {
          this.replacedElements.splice(index, 1);
          this.replacedElementsPosition.splice(index, 1);
        }
      });

      const compareContainer = this.compareContainer().nativeElement;
      const cyCompare = cytoscape({
        container: compareContainer,
        elements: elements,
        ...(this.reactomeStyle && { style: this.reactomeStyle.getStyleSheet() }),
        layout: { name: 'preset' },
      });
      this.cyCompare = cyCompare;

      cyCompare.elements('[?isFadeOut]').remove();
      cyCompare.elements('.Compartment').remove();
      cy.nodes('.crossed').removeClass('crossed');

      cyCompare.on('viewport', () =>
        this.syncViewports(cyCompare, compareContainer, cy, container)
      );
      cy.on('viewport', () => this.syncViewports(cy, container, cyCompare, compareContainer));
      this.passThrough(cy, cyCompare, compareContainer);

      const compareStyle = new Style(compareContainer);
      this.reactomeStyleCompare = compareStyle;
      compareStyle.bindToCytoscape(cyCompare);
      cyCompare.minZoom(cy.minZoom());
      cyCompare.maxZoom(cy.maxZoom());

      this.cys[1] = cyCompare;
      this.reactomeStyles[1] = compareStyle;

      setTimeout(() => {
        this.syncViewports(cy, container, cyCompare, compareContainer);
        this.initialiseReplaceElements();
        // The disease layer from the left edge: the disease pathway alone.
        this.setComparePosition(0);
      });
    }
  }

  /**
   * The disease layer lets the reader reach the diagram beneath it (#1456).
   *
   * The layer covers the diagram and takes every pointer event, but holds only
   * the disease's own elements: a click on a faded molecule, reaction or
   * sub-pathway box landed on the layer's background, and selected nothing.
   * Where the layer has nothing, what is beneath answers instead: selected as
   * a tap on it selects, so the address, the details panel and both layers
   * follow; its pointer cursor, its right-click menu, and a double-click into
   * a sub-pathway. The two viewports are kept in step, so a point on the layer
   * is the same point in the diagram beneath.
   *
   * The right-click menu and the double-click were on the diagram beneath
   * alone, so the layer's own molecules and sub-pathways had neither: they
   * have them now too.
   */
  private passThrough(
    cy: cytoscape.Core,
    cyCompare: cytoscape.Core,
    compareContainer: HTMLElement
  ): void {
    // Undefined for an event on one of the layer's own elements.
    const beneath = (e: cytoscape.EventObject): cytoscape.NodeSingular | undefined =>
      e.target === cyCompare
        ? smallestHolding(
            cy
              .nodes(SELECTABLE)
              .toArray()
              .filter((node) => node.visible() && node.selectable()),
            (node) => node.boundingBox({ includeLabels: false, includeOverlays: false }),
            e.position
          )
        : undefined;
    const entityBeneath = (e: cytoscape.EventObject) => {
      const node = beneath(e);
      return node?.is('.PhysicalEntity') ? node : undefined;
    };
    // The right-click menu, and a finger's long press, as on the diagram beneath.
    const popup = (node: cytoscape.NodeSingular | undefined, e: cytoscape.EventObject) => {
      const pointer = e.originalEvent as MouseEvent | undefined;
      if (node && pointer) this.openPopup(cy, node, pointer.clientX, pointer.clientY);
    };
    const pressed = (node: cytoscape.NodeSingular | undefined, e: cytoscape.EventObject) => {
      if (!node || !isTouch(e)) return;
      const view = compareContainer.getBoundingClientRect();
      this.openPopup(cy, node, view.left + e.renderedPosition.x, view.top + e.renderedPosition.y);
    };

    cyCompare.on('tap', (e) => {
      if (e.target !== cyCompare) return;
      const node = beneath(e);
      // Nothing beneath either: the background, which clears the selection in
      // both, as it does on a diagram drawn once.
      if (!node) {
        cy.$(':selected').unselect();
        return;
      }
      // A finger's second tap on a pathway box opens it, as on the diagram itself.
      if (isTouch(e) && node.selected() && node.is(PATHWAY_NODES)) {
        this.openPathway(node);
        return;
      }
      cy.$(':selected').unmerge(node).unselect();
      node.select();
    });
    // One of the layer's own, as a tap on an element selects it alone: what
    // was selected beneath goes. Only what is drawn beneath alone, faded: the
    // others are the layer's own elements' counterparts, which follow them.
    cyCompare.on('tap', SELECTABLE, () => cy.$(':selected[?isFadeOut]').unselect());
    cyCompare.on('mousemove', (e) => {
      if (e.target === cyCompare) this.hovering.set(beneath(e) !== undefined);
    });
    cyCompare.on('dblclick', (e) => {
      const node = beneath(e);
      if (node?.is(PATHWAY_NODES)) this.openPathway(node);
    });
    cyCompare.on('dblclick', PATHWAY_NODES, (e: cytoscape.EventObjectNode) =>
      this.openPathway(e.target)
    );
    cyCompare.on('cxttap', (e) => {
      if (e.target !== cyCompare) return;
      const node = entityBeneath(e);
      if (node) popup(node, e);
      else this.popupTarget.set(null);
    });
    cyCompare.on('cxttap', '.PhysicalEntity', (e: cytoscape.EventObjectNode) => popup(e.target, e));
    cyCompare.on('taphold', (e) => pressed(entityBeneath(e), e));
    cyCompare.on('taphold', '.PhysicalEntity', (e: cytoscape.EventObjectNode) =>
      pressed(e.target, e)
    );
  }

  readonly classRegex = /class:(\w+)([!.]drug)?/;

  getElements(
    tokens: (string | number)[],
    cy: cytoscape.Core,
    includeContainers = false
  ): cytoscape.CollectionArgument {
    let elements: cytoscape.Collection;

    elements = cy.collection();
    tokens.forEach((token) => {
      if (typeof token === 'string') {
        if (token.startsWith('R-')) {
          let tokenElements = cy.collection(`[graph.stId="${token}"]`);
          // Load children
          const parents = this.containers.get(token);
          if ((includeContainers || tokenElements.length === 0) && parents)
            parents.forEach(
              (parent) => (tokenElements = tokenElements.or(`[graph.stId="${parent}"]`))
            );
          elements = elements.or(tokenElements);

          // Consider it as a subpathway when there are no elements found and get all reactions
          if (elements.length === 0) {
            const allSubpathwaysElements = elements.or('[subpathways]');
            allSubpathwaysElements.forEach((ele) => {
              const pathwayList: unknown = ele.data('subpathways');
              if (Array.isArray(pathwayList) && pathwayList.includes(token)) {
                elements.merge(ele);
              }
            });
          }
        } else if (token.includes(':') && !token.startsWith('class')) {
          // ReferenceEntity stId
          elements = elements.or(`[graph.standardIdentifier="${token}"]`);
          const parents = this.containers.get(token);
          if ((includeContainers || elements.length === 0) && parents)
            parents.forEach((parent) => (elements = elements.or(`[graph.stId="${parent}"]`)));
        } else {
          // work with class ➡️ [class:Molecule!drug]
          const matchArray = token.match(this.classRegex);
          if (matchArray) {
            const [_, clazz, drug] = matchArray;
            if (drug === '.drug') {
              // Drug physical entity
              elements = elements.or(`.${clazz}`).and('.drug');
            } else if (drug === '!drug') {
              // Non drug physical entity
              elements = elements.or(`.${clazz}`).not('.drug');
            } else {
              // Reactions
              elements = elements.or(`.${clazz}`);
              elements = elements.or(elements.nodes('.reaction').connectedEdges());
            }
          } else {
            elements = elements.or(`[acc="${token}"]`);
          }
        }
      } else {
        elements = elements.or(`[acc="${token}"]`).or(`[reactomeId="${token}"]`);
      }
    });
    return elements;
  }

  /** The lookup for a selection with no box of its own: see selectWhereDrawn. */
  private whereDrawn?: Subscription;

  select(tokens: string | number, cy: cytoscape.Core): cytoscape.CollectionArgument {
    cy.elements(':selected').unselect();
    if (cy === this.cy) this.whereDrawn?.unsubscribe();
    const includeContainers = typeof tokens === 'string' && isReferenceEntityStId(tokens);
    const selected = this.getElements([tokens], cy, includeContainers);
    if (selected.empty() && typeof tokens === 'string') {
      // Read untracked: the selecting effect calls this, and must not run
      // again for the next pathway on the diagram still drawn.
      const diagram = untracked(this.pathwayId);
      // The diagram's own pathway, a search result too, is the whole diagram.
      if (cy === this.cy && tokens === diagram) this.fitScreen();
      else if (cy === this.cy && diagram) this.selectWhereDrawn(diagram, tokens);
      return selected;
    }
    return this.selectElements(selected, cy);
  }

  /**
   * A selection with no box in this diagram, not even one it is inside: an
   * entity drawn only within a sub-pathway's box (#1445). The diagram's flag
   * search names the boxes it is in, as the old diagram asked the same
   * service; they are selected and shown, in every layer. Until then, and if
   * none is found, the view stays as it was.
   */
  private selectWhereDrawn(diagram: string, token: string) {
    this.whereDrawn = this.data
      .getDiagramFlagging(diagram, token)
      .pipe(
        catchError(() => of({ matches: [], interactsWith: [] })),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ matches }) => {
        // An answer for a selection or a diagram since left is dropped.
        const left = this.state.select() !== token || this.pathwayId() !== diagram;
        if (left || matches.length === 0) return;
        this.avoidSideEffect(() =>
          this.cys.forEach((cy) => this.selectElements(this.getElements(matches, cy), cy))
        );
      });
  }

  /** Selects `elements` and, in the main layer, brings them into view (see selectionView). */
  private selectElements(
    elements: cytoscape.CollectionArgument,
    cy: cytoscape.Core
  ): cytoscape.CollectionArgument {
    let selected = elements;
    selected.select();
    if ('connectedNodes' in selected) {
      selected = selected.add(selected.connectedNodes());
    }

    if (cy === this.cy && selected.nonempty()) {
      let running = true;

      cy.animate(
        {
          ...selectionView(
            selected.boundingBox({}),
            { width: cy.width(), height: cy.height() },
            FIT_PADDING,
            { current: cy.zoom(), min: cy.minZoom(), max: cy.maxZoom() }
          ),
          duration: 1000,
          easing: 'ease-in-out',
        },
        {
          complete: () => {
            running = false;
          },
        }
      );

      const cyCompare = this.cyCompare;
      if (cyCompare) {
        const syncFrame = () => {
          if (!running) return;
          this.syncViewports(
            cy,
            this.cytoscapeContainer().nativeElement,
            cyCompare,
            this.compareContainer().nativeElement,
            true
          );
          requestAnimationFrame(syncFrame);
        };
        requestAnimationFrame(syncFrame);
      }
    }

    return selected;
  }

  flag(accs: (string | number)[], cy: cytoscape.Core): cytoscape.CollectionArgument {
    return this.flagElements(this.getElements(accs, cy, true), cy);
  }

  flagElements(
    toFlag: cytoscape.CollectionArgument,
    cy: cytoscape.Core
  ): cytoscape.CollectionArgument {
    if (toFlag.nonempty()) {
      cy.batch(() => {
        this.setSubPathwayVisibility(false, cy);
        cy.elements().removeClass('flag');
        // A flagged reaction is found as its node, and `.edges()` of a node is
        // empty: its lines never got the halo, and a flagged reaction showed as
        // a speck on its small node (#311). The lines through it are flagged too.
        const flagged = cy
          .collection()
          .union(toFlag)
          .union(cy.collection().union(toFlag).nodes('.reaction').connectedEdges());
        // The stylesheet's `edge.flag` rule draws the halo; any inline opacity
        // left from before would beat it.
        flagged.addClass('flag').edges().removeStyle('underlay-opacity');
      });

      return toFlag;
    } else {
      cy.batch(() => {
        // Unflagged first, so the zoom handler this hands the bands back to
        // writes their opacity too; it leaves flagged lines alone.
        cy.elements().removeClass('flag');
        cy.edges().not('[?color]').style({ 'underlay-opacity': 0 });
      });
      // After the batch, not in it: inside one the bands' restored `shadow`
      // class is not yet in their computed style, so the zoom handler read
      // their colour as black, took that for "no bands" and hid them all.
      this.setSubPathwayVisibility(true, cy);

      return cy.collection();
    }
  }

  setSubPathwayVisibility(visible: boolean, cy: cytoscape.Core) {
    const shadowNodes = cy.nodes('.Shadow');
    const shadowEdges = cy.edges('[?color]');
    const trivials = cy.elements('.trivial');
    // Must be this graph's own handler. cy.off() matches on function identity,
    // and the shared Style hands back whichever graph was bound last -- often
    // the legend, whose handler was never registered here, so the diagram's own
    // handler survived and kept re-applying zoom-based opacity to the trivial
    // molecules that flagging had just made visible.
    const onZoomShadow = interactivityOf(cy)?.onZoom.shadow;

    if (visible) {
      shadowNodes.style({ opacity: 1 });
      // Hand the trivial molecules back to the zoom handler, which owns their
      // opacity again from here.
      trivials.removeClass('always-visible');
      shadowEdges.addClass('shadow');
      if (onZoomShadow) {
        cy.on('zoom', onZoomShadow);
        onZoomShadow();
      }
    } else {
      shadowNodes.style({ opacity: 0 });
      shadowEdges.removeClass('shadow');
      if (onZoomShadow) cy.off('zoom', onZoomShadow);
      // A class, not an inline style: with the handler detached nothing would
      // put the opacity back if it were lost, and the base .trivial rule is 0.
      // The inline value the zoom handler last wrote has to go first, because
      // in cytoscape an inline style beats any stylesheet rule -- leaving it in
      // place is what pins the molecules at whatever opacity the zoom level
      // happened to have when flagging started.
      trivials.removeStyle('opacity').addClass('always-visible');
      // Not a flagged reaction's lines: hiding the bands for an export must not
      // take the flag's halo with them.
      cy.edges().not('.flag').style({ 'underlay-opacity': 0 });
    }
  }

  applyEvent(
    event: ReactomeEvent,
    affectedElements: cytoscape.NodeCollection | cytoscape.EdgeCollection
  ) {
    switch (event.type) {
      case ReactomeEventTypes.hover:
        affectedElements.addClass('hover');
        this.hovering.set(true);
        break;
      case ReactomeEventTypes.leave:
        affectedElements.removeClass('hover');
        this.hovering.set(false);
        break;
      case ReactomeEventTypes.select:
        affectedElements.select();
        break;
      case ReactomeEventTypes.unselect:
        affectedElements.unselect();
        break;
    }
  }

  ratio = 0.384;

  replacedElements!: cytoscape.SingularElementArgument[];
  replacedElementsPosition: number[] = [];

  lastIndex = 0;
  underlayPadding = 0;

  private updateReplacementVisibility() {
    // // Calculate the position of the element that is to the right of the separation

    // Only a diagram being compared has elements to show or hide.
    const cyCompare = this.cyCompare;
    if (!cyCompare) return;
    const extent = cyCompare.extent();
    let limitIndex = this.replacedElementsPosition.findIndex((x1) => x1 >= extent.x1);
    if (limitIndex === -1) limitIndex = this.replacedElements.length;
    // The layer across the whole width is the disease pathway alone, wherever
    // the reader has panned: measured in the diagram, its edge is just the
    // viewport's, and panning used to bring the normal versions back.
    if (this.comparePosition() <= 0) limitIndex = 0;

    /// Alternative calculation. In theory more optimised, but seems worse when console is opened for some reason

    // const currentPos = this.cyCompare!.extent().x1;
    // let limitIndex = this.lastIndex;
    // let i = this.lastIndex;
    // if (currentPos > this.lastPosition) { // Dragging to the right
    //   while (i >= 0 && this.replacedElementsPosition[i] < currentPos) i++;
    //   limitIndex = i;
    // } else if (currentPos < this.lastPosition) { // Dragging to the left
    //   do i--;
    //   while (i < this.replacedElementsPosition.length  && this.replacedElementsPosition[i] >= currentPos)
    //   limitIndex = i+1;
    // }
    //
    // this.lastPosition = currentPos;
    // ---------

    if (this.lastIndex !== limitIndex) {
      // If at least one element is switched from left to right
      if (limitIndex < this.lastIndex)
        this.replacedElements
          .slice(limitIndex, this.lastIndex)
          .map((e) => e.style('visibility', 'hidden')) // Hide the range of elements
          .filter((e) => e.is('.Shadow')) // And if it is an shadow
          .forEach((shadow) => shadowEdges(shadow)?.style('underlay-padding', 0)); // Hide as well the associated reaction underlay
      // If at least one element is switched from right to left
      if (limitIndex > this.lastIndex)
        this.replacedElements
          .slice(this.lastIndex, limitIndex)
          .map((e) => e.style('visibility', 'visible')) // Show the range of elements
          .filter((e) => e.is('.Shadow')) // And if it is an shadow
          .forEach((shadow) =>
            shadowEdges(shadow)?.style('underlay-padding', this.underlayPadding)
          ); // Show as well the associated reaction underlay
    }
    this.lastIndex = limitIndex;
  }

  syncing = false;
  syncViewports = (
    source: cytoscape.Core,
    sourceContainer: HTMLElement,
    target: cytoscape.Core,
    targetContainer: HTMLElement,
    overrideIgnore = false
  ) => {
    if (this.syncing && !overrideIgnore) return;
    if (!overrideIgnore) this.syncing = true;
    this.updateReplacementVisibility();

    const position = { ...source.pan() };
    const sourceX = sourceContainer.getBoundingClientRect().x;
    const targetX = targetContainer.getBoundingClientRect().x;
    position.x += sourceX - targetX;
    target.viewport({
      zoom: source.zoom(),
      pan: position,
    });
    if (!overrideIgnore) this.syncing = false;
  };

  /**
   * The analysis results for this diagram could not be loaded. Said on the
   * diagram, which is left uncoloured: before, every element was greyed as
   * though the analysis had hit nothing in it.
   */
  readonly analysisFailed = signal(false);
  readonly analysisNotice = computed(() =>
    this.analysisFailed()
      ? "Couldn't load the analysis results for this diagram, so nothing is coloured. Try again in a moment."
      : null
  );
  /** What the banner says: an analysis that failed, else interactors that did. */
  readonly notice = computed(() => this.analysisNotice() ?? this.interactorsService.loadFailure());

  private analysisLoad?: Subscription;

  /**
   * The analysis now coloured on the diagram: its token and the resource its
   * entities were read for. Null while a load is in flight, or with none. The
   * render page waits on it: the diagram is drawn before its colouring arrives,
   * and a figure captured in between is a 200 nobody can tell from a coloured one.
   */
  readonly appliedAnalysis = signal<{ token: string; resource: Analysis.Resource } | null>(null);

  private loadAnalysis(token: string | null, force = false) {
    if (!force && this.deltaSignal.hasOverlay()) return;
    this.appliedAnalysis.set(null);
    // A load for an earlier token or diagram must neither colour this one nor
    // report its failure here. The notice is left until this load settles, so
    // loading the same failing token again does not announce it twice.
    this.analysisLoad?.unsubscribe();
    const diagramId = this.pathwayId();
    if (!token || !diagramId) {
      this.analysisFailed.set(false);
      this.clearAnalysis();
      return;
    }

    // Read once and given to both loads, so the colouring and appliedAnalysis
    // name the same resource.
    const resource = this.state.resourceFilter() ?? 'TOTAL';
    const load$ = forkJoin({
      entities: this.analysis.foundEntities(
        this.data.currentPathway()?.normalPathway?.stId || diagramId,
        token,
        resource
      ),
      pathways: this.analysis.pathwaysResults(
        this.cy
          ?.nodes('.Pathway')
          .map((p) => numberData(p, 'reactomeId'))
          .filter(isDefined) || [],
        token,
        resource
      ),
      result: this.analysis.result$.pipe(filter(isDefined), take(1)),
    }).pipe(
      catchError((error: unknown) => {
        console.warn('Analysis results for the diagram could not be loaded', error);
        this.clearAnalysis();
        this.analysisFailed.set(true);
        return EMPTY;
      }),
      takeUntilDestroyed(this.destroyRef)
    );
    this.analysisLoad = load$.subscribe(({ entities, pathways, result }) => {
      this.analysisFailed.set(false);
      this._loadAnalysisFn = (analysisIndex) => {
        if (this.deltaSignal.hasOverlay()) return;
        const analysisEntityMap = new Map<string, number>(
          entities.entities.flatMap((entity) =>
            entity.mapsTo
              .flatMap((diagramEntity) => diagramEntity.ids)
              .map((id) => [id, entity.exp[analysisIndex] || 0])
          )
        );

        const analysisPathwayMap = new Map<number, Analysis.Pathway['entities']>(
          pathways.map((p) => [p.dbId, p.entities])
        );
        const includeInteractors = result.summary.interactors;

        this.cys.forEach((cy) => {
          cy.batch(() => {
            const style = styleOf(cy);

            cy.nodes('.InteractorOccurrences').forEach((occurence) => {
              if (includeInteractors) {
                const exps = interactorAccessions(occurence)
                  .map((acc) => analysisEntityMap.get(acc))
                  .filter(isDefined);
                if (exps.length > 0) {
                  occurence.data('exp', [average(exps)]);
                } else {
                  occurence.data('exp', [undefined]);
                }
              } else {
                occurence.removeData('exp');
              }
            });

            cy.nodes('.PhysicalEntity').forEach((node) => {
              if (node.hasClass('Interactor') && !includeInteractors) return; // Avoid coloring interactors when analysis does not include them

              node.data('exp', nodeExpression(node, analysisEntityMap));
            });
            cy.nodes('.Pathway').forEach((node) => {
              const dbId = numberData(node, 'reactomeId');
              const pathwayData = dbId === undefined ? undefined : analysisPathwayMap.get(dbId);
              if (!pathwayData) {
                node.data('exp', [undefined]);
              } else {
                node.data('exp', [
                  [pathwayData.exp[analysisIndex] || pathwayData.fdr, pathwayData.found],
                  [undefined, pathwayData.total - pathwayData.found],
                ]);
              }
            });

            cy.edges('[?color]').style({ 'underlay-padding': 8 });
            if (style)
              cy.nodes('.Shadow').style({
                'font-size': extract(style.properties.shadow.fontSize) / 2,
                'text-outline-width': extract(style.properties.shadow.fontPadding) / 2,
              });

            this.recolourStyles();
          });
        });
      };

      this._loadAnalysisFn(this.analysis.sampleIndex());
      this.appliedAnalysis.set({ token, resource });
    });
  }

  /** Takes any analysis colouring off the diagram. */
  private clearAnalysis() {
    this._loadAnalysisFn = undefined;
    // No style yet means nothing drawn yet, so nothing to clear.
    const shadow = this.reactomeStyle?.properties.shadow;
    if (!shadow) return;

    this.cys.forEach((cy) => {
      cy.batch(() => {
        cy.nodes().removeData('exp');
        cy.edges('[?color]').style({
          'underlay-padding': extract(shadow.padding),
        });
        cy.nodes('.Shadow').style({
          'font-size': extract(shadow.fontSize),
          'text-outline-width': extract(shadow.fontPadding),
        });
      });
    });
    this.recolourStyles();
  }

  /** The analysis colours on every layer; each style is bound to its diagram as it is listed. */
  private recolourStyles() {
    for (const style of this.reactomeStyles) {
      if (style.cy) style.loadAnalysis(style.cy, this.analysis.palette().scale);
    }
  }

  private _loadAnalysisFn: ((analysisIndex: number) => void) | undefined;

  private applyDeltaSignalOverlay(
    overlay: Map<string, number[]>,
    palette: ReturnType<DeltaSignalService['palette']>
  ) {
    if (!this.cy) return;
    if (!overlay.size) {
      this.loadAnalysis(this.state.analysis(), true);
      return;
    }
    // The overlay replaces the analysis colouring: an analysis load still in
    // flight must not clear it when it fails, nor its notice stay up.
    this.analysisLoad?.unsubscribe();
    this.analysisFailed.set(false);

    this.cys.filter(Boolean).forEach((cy) => {
      cy.batch(() => {
        cy.nodes('.PhysicalEntity').forEach((node) => {
          const own: unknown = node.data('graph');
          const graph = isGraphNode(own) ? own : undefined;
          const leaves = graphLeaves(node) ?? (graph ? [graph] : []);
          const stableIds = new Set([
            textData(node, 'graph.stId'),
            ...leaves.flatMap((leaf) => [leaf.stId, leaf.identifier, leaf.standardIdentifier]),
          ]);
          const values = [...stableIds]
            .filter(isDefined)
            .flatMap((stableId) => overlay.get(stableId) ?? []);
          node.data('exp', values.length ? values : [undefined]);
        });
        cy.nodes('.Pathway, .InteractorOccurrences').data('exp', [undefined]);
        styleOf(cy)?.loadAnalysis(cy, palette);
      });
    });
    setTimeout(() => {
      if (this.cy) this.thumbnailImg.set(this.cy.png({ full: true, maxHeight: 240 }));
    }, 5);
  }

  updateStyle() {
    // A moment later, and of whatever is drawn by then: the style and the
    // graphs are made as the view and the diagram load.
    setTimeout(() => {
      const style = this.reactomeStyle;
      if (!style) return;
      for (const cy of [this.cy, this.cyCompare, this.legend]) if (cy) style.update(cy);
      if (this.cy) this.thumbnailImg.set(this.cy.png({ full: true, maxHeight: 240 }));
    }, 5);
  }

  readonly compareDragging = signal(false);

  /**
   * The handle follows the pointer from the moment it is grabbed until it is
   * let go, wherever the pointer goes: pointer capture sends every move to the
   * handle. It used to listen inside a box around itself, which ended the drag
   * as soon as a quick movement, or one that drifted off the handle's row, took
   * the pointer out of the box -- so the handle did not move.
   */
  handleDown(event: PointerEvent) {
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
    event.preventDefault();
    this.compareDragging.set(true);
  }

  handleMove(event: PointerEvent) {
    if (!this.compareDragging()) return;
    const area = this.compareArea();
    if (area) this.setComparePosition(event.clientX - area.getBoundingClientRect().x);
  }

  handleUp(event: PointerEvent) {
    const handle = event.target as HTMLElement;
    if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
    this.compareDragging.set(false);
  }

  /** Into the comparison and out of it, sliding the handle in or back. */
  toggleCompare() {
    const area = this.compareArea();
    if (!area) return;
    // Says at once where it is going -- a second click while it slides
    // reverses it, rather than starting the same slide again.
    const entering = !this.compareMode();
    this.compareMode.set(entering);
    if (entering) this.compareShown.set(true);
    cancelAnimationFrame(this.compareAnimation);
    const from = this.comparePosition();
    const to = entering ? area.clientWidth / 2 : 0;
    const started = performance.now();
    const duration = 400;
    const step = (now: number) => {
      const t = Math.min(1, (now - started) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      this.setComparePosition(from + (to - from) * eased);
      if (t < 1) this.compareAnimation = requestAnimationFrame(step);
      else if (!entering) this.hideCompare();
    };
    this.compareAnimation = requestAnimationFrame(step);
  }

  /** Back to the disease pathway alone, at once: each pathway opens so. */
  private resetCompare() {
    cancelAnimationFrame(this.compareAnimation);
    this.compareMode.set(false);
    this.hideCompare();
    this.compareFraction = 0;
    const layer = this.compareLayer()?.nativeElement;
    if (layer) layer.style.left = '0px';
  }

  private hideCompare() {
    this.compareShown.set(false);
    // The handle goes with it, and a pointer it had captured never sends up.
    this.compareDragging.set(false);
  }

  /** After a resize, the line stays where it was across the width. */
  private keepComparePosition() {
    const area = this.compareArea();
    if (this.compareShown() && area)
      this.setComparePosition(this.compareFraction * area.clientWidth);
  }

  /** The element the disease layer is placed in, and measured against. */
  private compareArea(): HTMLElement | null {
    return (this.compareLayer()?.nativeElement.offsetParent as HTMLElement | null) ?? null;
  }

  private comparePosition(): number {
    return parseFloat(this.compareLayer()?.nativeElement.style.left || '0') || 0;
  }

  /** Puts the line between the normal and disease pathways `x` pixels in. */
  private setComparePosition(x: number) {
    const layer = this.compareLayer()?.nativeElement;
    const canvas = this.compareContainer().nativeElement;
    const area = this.compareArea();
    const cy = this.cy;
    if (!layer || !area || !cy || !this.cyCompare) return;
    const clamped = Math.max(0, Math.min(x, area.clientWidth));
    layer.style.left = `${clamped}px`;
    this.compareFraction = area.clientWidth ? clamped / area.clientWidth : 0;
    this.cyCompare.resize();
    this.syncViewports(cy, this.cytoscapeContainer().nativeElement, this.cyCompare, canvas);
    // The sync works out what shows before it moves the layer; once more,
    // for where the layer is now.
    this.updateReplacementVisibility();
  }

  readonly legendPosition = signal<Point>({ x: 0, y: 0 });
  readonly animateLegend = signal(false);
  updateLegend() {
    const legend = this.legend;
    if (!legend) return;
    legend.resize();
    legend.panningEnabled(true);
    legend.zoomingEnabled(true);
    legend.fit(legend.elements(), 2);
    legend.panningEnabled(false);
    legend.zoomingEnabled(false);
  }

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
    this.updateLegend();
    setTimeout(() => this.animateLegend.set(false), 500);
  }

  // ----- Event Syncing -----
  private _reactomeEvents$: Subject<ReactomeEvent> = new Subject<ReactomeEvent>();

  private _ignore = false;

  avoidSideEffect(m: () => unknown) {
    this._ignore = true;
    m();
    this._ignore = false;
  }

  public reactomeEvents$: Observable<ReactomeEvent> = this._reactomeEvents$.asObservable().pipe(
    distinctUntilChanged(
      (prev, current) =>
        prev.type === current.type && prev.detail.reactomeId === current.detail.reactomeId
    ),
    // tap(e => console.log(e.type, e.detail, e.detail.element.data(), e.detail.cy.container()?.id)),
    filter(() => !this._ignore),
    share()
  );

  private stateToDiagram() {
    for (const cy of this.cys) {
      this.flag(this.data.flagIdentifiers(), cy);
      // With nothing selected, nothing is: the old call looked for an
      // element named "null", found none, and fitted to nothing.
      const selected = this.state.select();
      if (selected !== null) this.select(selected, cy);
      else cy.elements(':selected').unselect();
    }

    const resource = this.state.overlay();
    if (resource) {
      // Not chosen by the reader: this is the address being honoured. Passing
      // that on matters, because the same call with a resource already current
      // means "put it away" when a reader makes it.
      this.interactor()?.getInteractors(resource, false);
    }

    this.loadAnalysis(this.state.analysis());
    if (this.deltaSignal.hasOverlay()) {
      this.applyDeltaSignalOverlay(this.deltaSignal.overlay(), this.deltaSignal.palette());
    }
  }

  compareBackgroundSync = this.reactomeEvents$
    .pipe(
      filter(() => this.comparing()),
      filter((e) => e.detail.cy !== this.legend)
    )
    .subscribe((event) => {
      const src = event.detail.cy;
      const tgt = src === this.cy ? this.cyCompare : this.cy;
      if (!tgt) return;

      // Read as text, as cytoscape reads any id it is given.
      const element = event.detail.element;
      const found: unknown =
        element.data('replacedBy') ||
        element.data('replacement') ||
        (element.data('isBackground') && !element.data('isFadeOut') && element.data('id'));

      if (!found) return;
      const replacedBy = String(found);

      let replacements = tgt.getElementById(replacedBy);
      if (event.detail.type === 'reaction') {
        replacements = replacements.add(tgt.elements(`[reactionId=${replacedBy}]`));
      }

      this.applyEvent(event, replacements);
    });

  interactorOpeningHandling = this.reactomeEvents$
    .pipe(
      filter((e) => e.detail.cy !== this.legend),
      filter((e) =>
        [ReactomeEventTypes.open, ReactomeEventTypes.close].includes(e.type as ReactomeEventTypes)
      ),
      filter((e) => e.detail.type === 'Interactor')
    )
    .subscribe((e) => {
      [this.reactomeStyle, this.reactomeStyleCompare]
        .filter(isDefined)
        .filter((s) => e.detail.cy === s.cy)
        .forEach((style) => {
          const occurrenceNode = e.detail.element.nodes()[0];
          if (!occurrenceNode) return;

          const cy = style.cy;
          if (e.type === ReactomeEventTypes.open && cy) {
            this.interactorsService.addInteractorNodes(occurrenceNode, cy);
            // The reader may have moved the control before opening this one, and
            // newly drawn interactors know nothing about it.
            this.interactorsService.applyInteractorThreshold(
              cy,
              clampThreshold(this.state.interactorScore())
            );
          } else this.interactorsService.removeInteractorNodes(occurrenceNode);

          if (!cy) return;
          const interactivity = interactivityOf(cy);
          interactivity?.updateProteins();
          interactivity?.triggerZoom();
        });

      if (this.comparing()) {
        this.initialiseReplaceElements();
      }

      if (this._loadAnalysisFn) this._loadAnalysisFn(this.analysis.sampleIndex());
    });

  diagram2legend = this.reactomeEvents$
    .pipe(filter((e) => e.detail.cy !== this.legend))
    .subscribe((event) => {
      const legend = this.legend;
      if (!legend) return;
      const classes = event.detail.element.classes();
      const firstClassToMatch = classes[0];

      // Only get the first matched item in the classes, this help to filter out the polymer when hovering on a molecule
      let matchingElement: cytoscape.NodeCollection | cytoscape.EdgeCollection = legend
        .elements(`.${firstClassToMatch}`)
        .filter((ele) => {
          const classes = ele.classes();
          return Array.isArray(classes) && classes[0] === firstClassToMatch;
        });

      if (event.detail.type === SchemaClasses.PE) {
        if (classes.includes('drug')) matchingElement = matchingElement.nodes('.drug');
        else matchingElement = matchingElement.not('.drug');
      } else if (event.detail.type === 'reaction') {
        const reaction = event.detail.element.nodes('.reaction');
        matchingElement = legend.nodes(`.${reaction.classes()[0]}`).first();
        matchingElement = matchingElement.add(matchingElement.connectedEdges());
      }

      this._ignore = true;
      this.applyEvent(event, matchingElement);
      this._ignore = false;
    });

  diagramSelect2state = this.reactomeEvents$
    .pipe(
      filter((e) => e.detail.cy !== this.legend && e.type === ReactomeEventTypes.select),
      // filter(e => e.detail.cy !== this.cy),
      delay(5) // allow for unselect to be processed before select when clicking on an already selected element
    )
    .subscribe((e) => {
      this.selectInDiagram(selectedStId(e.detail.element));
    });

  diagramUnselect2state = this.reactomeEvents$
    .pipe(filter((e) => e.detail.cy !== this.legend && e.type === ReactomeEventTypes.unselect))
    .subscribe((e) => {
      if (this.state.select() === e.detail.element.data('graph.stId')) {
        //console.log('Unselect', e.detail.reactomeId)
        this.state.select.set(null);
      }
    });

  legend2state = this.reactomeEvents$
    .pipe(
      filter((e) => e.detail.cy === this.legend),
      filter(() => !this._ignore),
      // The event's element is a collection (a line sends its reaction's
      // node), so its first node's id; `id()` on a collection read the same.
      distinctUntilChanged(
        (previous, next) =>
          next.detail.element[0]?.id() === previous.detail.element[0]?.id() &&
          next.type === previous.type
      )
    )
    .subscribe((e) => {
      const event = e as ReactomeEvent;
      const classes = event.detail.element.classes();
      for (const cy of [this.cy, this.cyCompare].filter(isDefined)) {
        let matchingElement: cytoscape.NodeCollection | cytoscape.EdgeCollection = cy.elements(
          `.${classes[0]}`
        );

        // TODO move everything to use state

        if (event.detail.type === 'PhysicalEntity' || event.detail.type === 'Pathway') {
          if (classes.includes('drug')) matchingElement = matchingElement.nodes('.drug');
          else matchingElement = matchingElement.not('.drug');
        } else if (event.detail.type === 'reaction') {
          const reaction = event.detail.element.nodes('.reaction');
          // Of each graph in turn, as above: the comparison's reactions too.
          matchingElement = cy.nodes(`.${reaction.classes()[0]}`);
          matchingElement = matchingElement.add(matchingElement.connectedEdges());
        }

        switch (event.type) {
          case ReactomeEventTypes.select:
            this.flagging = true;
            this.state.flag.set([
              'class:' +
                classes[0] +
                (event.detail.type === 'reaction'
                  ? ''
                  : (classes.includes('drug') ? '.' : '!') + 'drug'),
            ]);
            break;
          case ReactomeEventTypes.unselect:
            this.flagging = true;
            this.state.flag.set([]);
            break;
          case ReactomeEventTypes.hover:
            matchingElement.addClass('hover');
            break;
          case ReactomeEventTypes.leave:
            matchingElement.removeClass('hover');
            break;
        }
      }
    });

  logProteins() {
    console.debug(
      new Set(
        this.cy?.nodes('.Protein').map((node): unknown => node.data('acc') || node.data('iAcc'))
      )
    );
  }

  /**
   * The browser's own menu, which the diagram's popup stands in for. A finger's
   * long press fires one too (Chrome on Android, about when cytoscape's
   * `taphold` opens the popup), which reaching the document would close the
   * popup it just opened: kept here (spec 034, T030).
   */
  onContextMenu(event: MouseEvent): void {
    event.preventDefault();
    if ((event as PointerEvent).pointerType === 'touch') event.stopPropagation();
  }

  /** A sub-pathway's or an interacting pathway's own diagram, the selection kept. */
  private openPathway(node: cytoscape.NodeSingular): void {
    void this.state.navigateTo(textData(node, 'graph.stId') ?? null, {
      queryParamsHandling: 'preserve',
      preserveFragment: true,
    });
  }

  /** The entity popup on a molecule, where the pointer or the finger is. */
  private openPopup(cy: cytoscape.Core, node: cytoscape.NodeSingular, x: number, y: number): void {
    const stId = textData(node, 'graph.stId');
    if (!stId) return;
    const acc = textData(node, 'acc');
    this.popupTarget.set({
      x,
      y,
      stId,
      label: textData(node, 'displayName') || textData(node, 'graph.displayName') || stId,
      ...(acc && { acc }),
    });
    // Production also moves the details panel to the entity you
    // right-clicked, so the popup and the panel agree. Flagged as an
    // in-diagram selection, or the select effect animates a fit to the
    // node and a right-click would yank the whole diagram around.
    this.popupViewport = { zoom: cy.zoom(), pan: { ...cy.pan() } };
    this.selectInDiagram(stId);
  }

  /**
   * Select from within the diagram: flagged, so the select effect leaves the
   * view where the reader has it instead of fitting to the element.
   *
   * Flagged only when the selection is going to change. The effect is what
   * lowers the flag, and a signal set to the value it already holds does not
   * run it -- so right-clicking the entity already selected left the flag up,
   * and the next selection from outside the diagram (a search hit, a link,
   * the details panel) was then ignored.
   */
  private selectInDiagram(stId: string | null): void {
    if (untracked(() => this.state.select()) === stId) return;
    this.selecting = true;
    this.state.select.set(stId);
  }

  /**
   * A row in the popup was clicked.
   *
   * A pathway is somewhere to go, so it navigates. A molecule is selected,
   * which moves the diagram to it -- as production does. Deliberately NOT
   * flagged as an in-diagram selection, so the select effect animates the fit.
   *
   * What production leaves you without is a way back, which is the confusing
   * part rather than the movement itself; the popup title does that here.
   */
  onPopupNavigate(event: { stId: string; kind: EntityPopupTab; hasDiagram?: boolean }): void {
    if (event.kind === 'pathways') {
      this.popupTarget.set(null);
      // The entity right-clicked stays selected, so it is found again in the
      // pathway chosen -- as a double-click on a pathway keeps the selection
      // (#168). Except for a pathway drawn in a parent's diagram: it hands off
      // to that diagram keeping the selection, which for most of an entity's
      // pathways is the diagram already on screen, so choosing one appeared to
      // do nothing. Selecting the pathway itself shows where it is.
      void this.state.navigateTo(event.stId, {
        ...(event.hasDiagram === false
          ? { queryParams: { select: event.stId }, queryParamsHandling: 'merge' as const }
          : { queryParamsHandling: 'preserve' as const }),
        preserveFragment: true,
      });
      return;
    }
    this.state.select.set(event.stId);
  }

  /**
   * The popup title was clicked: go back to the entity it is about.
   *
   * Clicking a molecule flies the diagram off to that component, and with the
   * popup still titled by the original entity there was no obvious way back.
   * Selecting it again returns the diagram there.
   */
  onPopupRecenter(): void {
    const target = this.popupTarget();
    if (!target) return;

    // Re-select without letting the select effect fit, then put the viewport
    // back exactly where it was.
    this.selectInDiagram(target.stId);

    const viewport = this.popupViewport;
    if (viewport) {
      this.cy?.animate(
        { zoom: viewport.zoom, pan: viewport.pan },
        { duration: 500, easing: 'ease-in-out' }
      );
    }
  }
}
