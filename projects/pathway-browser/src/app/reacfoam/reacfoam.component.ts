import {
  Component,
  computed,
  effect,
  ElementRef,
  input,
  linkedSignal,
  OnDestroy,
  signal,
  Signal,
  untracked,
  viewChild,
  inject,
} from '@angular/core';
import type { FoamTree } from '@carrotsearch/foamtree';
import { type FoamTreeBuild, UNBRANDED } from './foamtree-build';
import { PathwayGroup, ReacfoamService } from './reacfoam.service';
import { DarkService } from '../services/dark.service';
import { UrlStateService } from '../services/url-state.service';
import { AnalysisService } from '../services/analysis.service';
import { AnalysisLegendComponent } from '../legend/analysis-legend/analysis-legend.component';
import {
  defaultDownloadOptions,
  DownloadFormat,
  DownloadService,
  DownloadTarget,
} from '../services/download.service';
import { DataStateService } from '../services/data-state.service';
import { isRLE } from '../services/utils';
import { SpeciesService } from '../services/species.service';
import { firstValueFrom } from 'rxjs';
import chroma from 'chroma-js';
import { MatDialog } from '@angular/material/dialog';
import { BlockingLoaderComponent } from './blocking-loader/blocking-loader.component';
import { SvgExporterService } from './svg-exporter.service';
import { FlagBannerComponent } from '../diagram/flag-banner/flag-banner.component';
import { FitButtonComponent } from '../diagram/fit-button/fit-button.component';
import { ClientPoint, listenForTouchGestures } from '../shared/touch/touch-gestures';

/** How long a group takes to expose, in milliseconds. */
const EXPOSE_DURATION = 500;

/**
 * The labels' font. The render page loads all of it before the overview is
 * made, so FoamTree measures every word in it (render/label-font.ts).
 */
export const LABEL_FONT = { family: 'Roboto', weight: '400' } as const;

@Component({
  selector: 'cr-reacfoam',
  imports: [AnalysisLegendComponent, FlagBannerComponent, FitButtonComponent],
  templateUrl: './reacfoam.component.html',
  styleUrl: './reacfoam.component.scss',
  host: { '[attr.data-foamtree]': "build().licensed ? 'licensed' : 'public'" },
})
export class ReacfoamComponent implements OnDestroy {
  private reacfoam = inject(ReacfoamService);
  private state = inject(UrlStateService);
  private data = inject(DataStateService);
  analysis = inject(AnalysisService);
  private species = inject(SpeciesService);
  private dark = inject(DarkService);
  private download = inject(DownloadService);
  private svgExporter = inject(SvgExporterService);
  private dialog = inject(MatDialog);

  /** The FoamTree to draw with: the licensed build where the server has one (foamtree-build.ts). */
  readonly build = input.required<FoamTreeBuild>();

  readonly container = viewChild.required<ElementRef<HTMLDivElement>>('container');

  readonly options: Signal<FoamTree.InitialOptions<PathwayGroup>> = computed(
    () =>
      ({
        // No FoamTree logo where the licence allows it.
        ...(this.build().licensed ? UNBRANDED : {}),
        element: this.container().nativeElement,
        layout: 'relaxed',
        stacking: 'flattened',
        relaxationInitializer: 'ordered', // Impactful on the sub-groups of TLPs
        layoutByWeightOrder: false,
        relaxationVisible: false,
        pixelRatio: window.devicePixelRatio || 1,
        wireframePixelRatio: window.devicePixelRatio || 1,
        exposeDuration: EXPOSE_DURATION,
        // Lower groupMinDiameter to fit as many groups as possible
        groupMinDiameter: 0.5,
        // Set a simple fading animation. Animated rollouts are very expensive for large hierarchies
        rolloutDuration: 0,
        pullbackDuration: 0,
        // Lower the border radius a bit to fit more groups
        groupBorderWidth: 2,
        groupInsetWidth: 4,
        groupBorderRadius: 0.4,
        groupBorderWidthScaling: 0.5,
        groupStrokeWidth: 1.5,
        groupBorderRadiusCorrection: 0.5,
        groupStrokePlainLightnessShift: -50,
        // Parents
        parentFillOpacity: 1,
        parentLabelOpacity: 1,
        parentStrokeOpacity: 1,
        // Don't use gradients and rounded corners for faster rendering
        groupFillType: 'plain',
        // Attach and draw a maximum of 8 levels of groups
        maxGroupLevelsAttached: 12,
        maxGroupLevelsDrawn: 12,
        maxGroupLabelLevelsDrawn: 12,

        // Width of the selection outline to draw around selected groups
        groupSelectionOutlineWidth: 5,

        // Show labels during relaxation
        wireframeLabelDrawing: 'always',
        // Make the description group (in flattened view) smaller to make more space for child groups
        descriptionGroupMaxHeight: 0.25,
        // Maximum duration of a complete high-quality redraw of the visualization
        finalCompleteDrawMaxDuration: 4_000,
        finalIncrementalDrawMaxDuration: 4_000,
        wireframeDrawMaxDuration: 4_000, // Controls whether edges are rendered during wireframe

        resizeTransform: 'initialize',

        finalToWireframeFadeDuration: 0,
        fadeDuration: 0,
        wireframeToFinalFadeDuration: 0,
        groupLabelColorThreshold: 0.8,
        relaxationMaxDuration: 4000,
        relaxationQualityThreshold: 10,

        // Labels
        groupLabelFontFamily: LABEL_FONT.family,
        groupLabelHorizontalPadding: 0.8,
        groupLabelVerticalPadding: 0.8,
        groupLabelMaxFontSize: 20,
        // Lower the minimum label font size a bit to show more labels
        groupLabelMinFontSize: 3,
        // Name every pathway under the pointer. FoamTree's default shows the
        // title bar only for labels drawn smaller than 8px, so hovering named
        // some pathways and not others -- the ones whose label happened to be
        // large enough to read in place (#381).
        maxLabelSizeForTitleBar: Number.MAX_VALUE,

        // Roll out in groups
        rolloutMethod: 'groups',

        onGroupDoubleClick: (event) => {
          event.preventDefault();
          void this.state.navigateTo(event.group.stId, {
            queryParamsHandling: 'preserve',
            preserveFragment: true,
          });
        },

        onGroupClick: (event) => {
          event.preventDefault();
          if (!event.secondary) {
            this.state.select.set(event.group.stId);
            this.state.path.set(event.group.path);
          } else {
            // Only FoamTree calls this, so it is made.
            const foamTree = this.foamTree();
            if (!foamTree) return;
            const exposed = foamTree.get('exposure').groups.at(0);
            const parent = foamTree.get('hierarchy', exposed)?.parent;
            this.state.select.set(parent?.stId || null);
            this.state.path.set(parent?.path || []);
          }
        },

        onViewReset: () => {
          // Reset selection on esc pressed
          this.state.select.set(null);
          this.state.path.set([]);
        },
      }) as FoamTree.InitialOptions<PathwayGroup>
  );

  /**
   * Whether the map's element has had a size. FoamTree refuses an element of
   * none ("element has zero dimensions"), and on a phone the results' list
   * fills the screen and leaves the overview none: an overview made then
   * threw from every effect that reads it, and the throws stopped the page's
   * change detection, so the List / Overview switch and the rest of the
   * details panel no longer changed on screen.
   */
  // Every set notifies (`equal` never true), so a size seen again after the
  // map could not be made makes it again.
  private readonly sized = signal(false, { equal: () => false });

  /** The FoamTree made for this component, once it is made: disposed with it. */
  private made: FoamTree<PathwayGroup> | undefined;
  /** The map, made once its element has a size (see `sized`); until then none. */
  readonly foamTree = computed(() => {
    if (!this.sized()) return undefined;
    // Measured again here: the element can lose its size between the
    // observer's report and this read (the list filling the screen). A map
    // that cannot be made is none, never a thrown error, which every effect
    // reading it would throw again and so stop the page's change detection.
    const element = this.container().nativeElement;
    if (element.clientWidth === 0 || element.clientHeight === 0) return undefined;
    const Made = this.build().FoamTree;
    try {
      return (this.made = new Made<PathwayGroup>(this.options()));
    } catch (error) {
      console.error('FoamTree could not be made', error);
      return undefined;
    }
  });
  readonly select = linkedSignal(() => this.state.select());
  readonly selectedId = computed(() => this.reacfoam.buildId(this.select(), this.state.path()));
  readonly correctedSelectedId = computed(() => {
    if (!this.state.select()) return null;
    if (this.foamTree()?.get('hierarchy', this.selectedId())) return this.selectedId();
    const selected = this.select();
    return selected === null ? undefined : this.reacfoam.idToStId()?.get(selected);
  });

  /**
   * The pathway the selection is in, selected in its place, as the right-click
   * does; above a top-level pathway, nothing. For a finger, through the phone's
   * sheet (spec 034, T030). The parent is FoamTree's, not the address's path:
   * a selection from search or a link leaves that path as it was.
   */
  upALevel(): void {
    const selected = this.correctedSelectedId();
    const foamTree = this.foamTree();
    if (!selected || !foamTree) return;
    const parent = foamTree.get('hierarchy', selected)?.parent;
    this.state.select.set(parent?.stId || null);
    this.state.path.set(parent?.path || []);
  }

  readonly relaxing = signal(false);

  private readonly resized = throttle(50, () => {
    setTimeout(() => {
      const foamTree = this.foamTree();
      if (!foamTree) return;
      // Avoid white flickering
      foamTree.set('exposeDuration', 0); // Make removal of exposure instant
      void foamTree
        .expose({
          groups: undefined,
          keepPrevious: false,
        })
        .then(() => {
          foamTree.resize();
          if (this.correctedSelectedId()) {
            void foamTree.expose({
              groups: this.correctedSelectedId(),
              keepPrevious: false,
            });
          }
          foamTree.set('exposeDuration', EXPOSE_DURATION); // Put back initial exposure time
        });
    });
  });

  sizeObserver = new ResizeObserver(() => {
    // As FoamTree measures it.
    const element = this.container().nativeElement;
    const hasSize = element.clientWidth > 0 && element.clientHeight > 0;
    // Before the map is made, each report decides afresh; once made, it stays.
    if (!this.made) this.sized.set(hasSize);
    this.resized();
  });

  readonly cleanFlagIdentifiers = computed(
    () => new Set(this.data.flagIdentifiers().filter((id) => id.startsWith('R-')))
  );
  readonly flagging = computed(() => this.cleanFlagIdentifiers().size !== 0);

  setFlag(groups: PathwayGroup[]) {
    groups.forEach((group: PathwayGroup) => {
      group.flag = this.flagging() ? this.cleanFlagIdentifiers().has(group.stId) : false;
      if (group.groups) this.setFlag(group.groups);
    });
  }

  /**
   * Whether the tree on screen is the one last fetched for the current token
   * and resource. The tree is fetched with both, and handed to FoamTree in an
   * effect, so until then the overview shows the last one's colouring (the
   * render page waits on this).
   */
  showsCurrentData(): boolean {
    if (this.reacfoam.eventsHierarchyData.isLoading()) return false;
    const shown: unknown = untracked(this.foamTree)?.get('dataObject');
    const groups = (shown as { groups?: unknown } | undefined)?.groups;
    return !!groups && groups === this.reacfoam.data();
  }

  /** The last download request this view took up (see the download effect). */
  private handled = 0;

  constructor() {
    effect(() => {
      // Initialise, once the map is made
      const foamTree = this.foamTree();
      if (!foamTree) return;
      this.reacfoam.data(); // Set data whenever it is updated
      // if (!untracked(this.relaxing)) // Avoid errors happening when setting data while relaxing
      // None while the tree loads: FoamTree reads an empty list as it read none.
      foamTree.set('dataObject', { groups: this.reacfoam.data() ?? [] });
      untracked(() =>
        this.download.figureState(
          this,
          DownloadTarget.REACFOAM,
          this.reacfoam.data() ? 'ready' : 'loading'
        )
      );

      if (untracked(this.correctedSelectedId)) {
        // Initial select
        foamTree.select({
          groups: untracked(this.correctedSelectedId),
          keepPrevious: false,
        }); // Preselect the group before relaxation happens to have the selection indicator during relaxation
      }
    });
    effect(() => {
      this.cleanFlagIdentifiers();
      const data = this.reacfoam.data();
      if (data) {
        this.setFlag(data);
        this.foamTree()?.redraw();
      }
    });
    // Select parent pathway of reaction if a reaction is selected
    effect(() => {
      // Kept synchronous so a rejection cannot vanish. Signals read before
      // the first await are still tracked, because an async function runs
      // synchronously up to that point.
      void (async () => {
        const selectedElement = this.data.selectedElement();
        if (selectedElement && isRLE(selectedElement)) {
          const flaggingResult = await firstValueFrom(
            this.data.getReacfoamFlagging(
              selectedElement.stId,
              this.species.currentSpecies().displayName
            )
          );
          const [only, ...others] = flaggingResult.matches;
          if (only !== undefined && others.length === 0) {
            //console.log('Selecting in reacfoam the parent pathway of a reaction as it is only contained in one pathway')
            this.select.set(only);
          }
        }
      })().catch((error) => console.error('Reacfoam selection update failed', error));
    });
    effect(() => this.sizeObserver.observe(this.container().nativeElement));
    effect((onCleanup) => onCleanup(this.listenForTouch(this.container().nativeElement)));
    effect(() => {
      // Update colors upon analysis column switching
      this.analysis.sampleIndex(); // Update colors on expression column shifting
      this.analysis.palette(); // Update colors on palette shifting
      this.foamTree()?.redraw();
    });
    effect(() => {
      // Upon selection (UI or URL), expos & select group
      const foamTree = this.foamTree();
      if (!foamTree) return;
      foamTree.select({ groups: this.correctedSelectedId(), keepPrevious: false });
      void foamTree.expose({ groups: this.correctedSelectedId(), keepPrevious: false }); // Trigger on select update
    });

    effect(() => {
      const foamTree = this.foamTree();
      if (!foamTree) return;
      foamTree.set({
        groupStrokePlainLightnessShift: this.dark.isDark() ? 70 : -70,
        groupStrokePlainSaturationShift: 0,
        groupColorDecorator: (_options, props, values) => {
          const depth = props.group.depth;
          // If child groups of some group doesn't have enough space to
          // render, draw the parent group in red.
          // if (props.hasChildren && props.browseable !== true) {
          //   values.groupColor = "#E86365";
          //   values.labelColor = "#000";
          //   return
          // }

          if (this.analysis.result()) {
            // Analysis
            const fdr = props.group.fdr;

            const notFoundColor = this.reacfoam.surfaceColor().hex();

            // Flagging is drawn as an outline rather than a fill, so a flagged
            // pathway still shows its analysis colour. Replacing the fill meant
            // choosing between seeing where a gene is and seeing the result --
            // which is exactly when you want both.
            if (
              !fdr ||
              fdr > this.state.significance()
              // && this.analysis.type() !== 'GSA_REGULATION' // Skip FDR filtering for GSA as we want to display the non-significant up/down regulation too
            ) {
              values.groupColor = notFoundColor;
            } else {
              if (
                this.analysis.type() === 'OVERREPRESENTATION' ||
                this.analysis.type() === 'SPECIES_COMPARISON'
              ) {
                // FDR ~ color
                values.groupColor = this.analysis.palette().scale(props.group.fdr).hex();
              } else {
                // expression ~ color
                if (props.group.expressions) {
                  values.groupColor = this.analysis
                    .palette()
                    .scale(props.group.expressions[this.analysis.sampleIndex()])
                    .hex();
                } else {
                  values.groupColor = notFoundColor;
                }
              }
            }

            values.labelColor = chroma(values.groupColor).get('oklch.l') > 0.7 ? 'black' : 'white';
          } else {
            // No analysis
            if (this.dark.isDark()) {
              values.groupColor = props.group
                .familyColor()
                .brighten(depth * 0.15)
                .saturate(depth * 0.15)
                .hex();
              values.labelColor = props.group.familyColor().brighten(3).saturate(2).hex();
            } else {
              values.groupColor = props.group
                .familyColor()
                .darken(depth * 0.1)
                .saturate(depth * 0.3)
                .hex();
              values.labelColor = props.group.familyColor().darken(4).saturate(5).hex();
            }
            // values.groupColor =  props.group.depthColor.hex();
            // values.labelColor = 'auto'
          }
        },

        // The flag outline.
        //
        // polygonContext is the buffer FoamTree used to trace the group's own
        // polygon, so replaying it sets exactly that path and the stroke follows
        // the group's real shape -- no approximation with a rectangle or a
        // circle, which in a Voronoi treemap would be visibly wrong.
        //
        // Two strokes: a dark one underneath so the flag colour reads against a
        // pale fill as well as a saturated one, and thinner at depth so a
        // flagged child inside a flagged parent stays legible.
        groupContentDecorator: (_options, props) => {
          if (!this.flagging() || !props.group.flag) return;

          const context = props.context;
          const width = 6 * Math.pow(0.75, props.level);

          // The path is replayed once per stroke rather than stroked twice. On
          // canvas either works, but the SVG export draws through svgcanvas,
          // which records one path element per path and keeps only the last style
          // set on it -- so the halo silently vanished from every exported figure
          // while looking right on screen.
          const strokes = [
            { colour: this.reacfoam.onSurfaceColor().hex(), width: width * 1.5 },
            { colour: this.reacfoam.flagColor().hex(), width },
          ];
          for (const stroke of strokes) {
            context.save();
            props.polygonContext.replay(context);
            context.lineJoin = 'round';
            context.strokeStyle = stroke.colour;
            context.lineWidth = stroke.width;
            context.stroke();
            context.restore();
          }
        },
        // Flagging changes without the layout changing, so the decorator has to
        // run whenever a group is drawn rather than only when its shape moves.
        // It returns immediately unless something is flagged, which is what keeps
        // that affordable on a hierarchy this size.
        groupContentDecoratorTriggering: 'onSurfaceDirty',
      });
      foamTree.redraw();
      this.currentSample = this.state.sample() || undefined;
    });

    effect(() => {
      // Kept synchronous so a rejection cannot vanish. Signals read before
      // the first await are still tracked, because an async function runs
      // synchronously up to that point.
      const request = this.download.downloadRequest();
      // Once per request: it stays set until the file is saved, and this
      // effect runs again whenever a signal the export reads changes.
      if (request?.owner !== this || request.id === this.handled) return;
      this.handled = request.id;
      void (async () => {
        let options = request.options || defaultDownloadOptions;
        options = { ...defaultDownloadOptions, ...options };
        const loader = this.dialog.open(BlockingLoaderComponent, {
          disableClose: true,
          width: '150px',
          height: '150px',
        });
        // Closed whatever happens: it cannot be dismissed, and a failure has a
        // message to show behind it.
        try {
          if (this.download.isRasterFormat(request.format)) {
            const params: FoamTree.ImageFormat = {
              format: this.download.toFoamtreeType(request.format),
              ...(request.format === DownloadFormat.JPEG ? { quality: 0.9 } : {}),
            };
            this.exportRaster(request.format, params);
            this.download.finished(request.id);
          } else if (request.format === DownloadFormat.SVG) {
            this.download.export(
              await this.svgExporter.exportReacfoam(this, options),
              request.format,
              'reacfoam'
            );
            this.download.finished(request.id);
          }
        } finally {
          loader.close();
        }
      })().catch((error) =>
        this.download.failed(error, 'Genome-wide view export failed', request.id)
      );
    });
  }

  currentSample: string | undefined;

  ngOnDestroy(): void {
    this.sizeObserver.disconnect();
    this.download.figureGone(this);
    // Undisposed, a FoamTree outlives its component: on a held render page
    // every overview drawn stayed in memory, about 17 MB of heap each, until
    // the page closed (spec 018 T007).
    this.made?.dispose();
  }

  /**
   * A pinch zooms the map and a drag moves it (spec 034, FR-021). FoamTree
   * takes touches only through Hammer.js 1, which the site does not load, so
   * a pinch zoomed the page and a drag did nothing; the gestures are handed to
   * it as the events its `trigger` takes, in px from the map's top left. A tap
   * is left to the click it already makes.
   */
  private listenForTouch(element: HTMLElement): () => void {
    let last = { x: 0, y: 0, scale: 1 };
    const at = (point: ClientPoint, scale = last.scale) => {
      const box = element.getBoundingClientRect();
      return (last = { x: point.x - box.left, y: point.y - box.top, scale });
    };
    const foamTree = () => untracked(this.foamTree);
    return listenForTouchGestures(element, {
      pinchStart: (centre) =>
        foamTree()?.trigger('transformstart', { ...at(centre, 1), touches: 2 }),
      pinch: (scale, centre) =>
        foamTree()?.trigger('transform', { ...at(centre, scale), touches: 2 }),
      pinchEnd: () => foamTree()?.trigger('transformend', { ...last, touches: 2 }),
      dragStart: (from) => foamTree()?.trigger('dragstart', at(from)),
      drag: (to) => foamTree()?.trigger('drag', at(to)),
      dragEnd: () => foamTree()?.trigger('dragend', last),
    });
  }

  /**
   * The whole map again, after a pinch and a drag: the phone's Fit. FoamTree's
   * reset, which leaves the selection as it is.
   */
  fitScreen() {
    this.foamTree()?.reset();
  }

  exportRaster(format: DownloadFormat, params: FoamTree.ImageFormat) {
    const foamTree = this.foamTree();
    // None until the map has a size: it is drawn before it can be saved.
    if (!foamTree) throw new Error('The pathway map has not been drawn yet.');
    return this.download.export(foamTree.get('imageData', params), format, 'reacfoam');
  }
}

function throttle<Args extends unknown[]>(
  delay: number,
  func: (...args: Args) => void
): (...args: Args) => void {
  let lastCall = 0;
  return (...args: Args) => {
    const now = new Date().getTime();
    if (now - lastCall >= delay) {
      func(...args);
      lastCall = now;
    }
  };
}
