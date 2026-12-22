import {
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  signal,
  untracked,
  viewChild,
  WritableSignal,
} from '@angular/core';
import { DiagramComponent } from '../diagram/diagram.component';
import { EhldComponent } from '../ehld/ehld.component';
import { LABEL_FONT, ReacfoamComponent } from '../reacfoam/reacfoam.component';
import { ReactionDiagramComponent } from '../details/common/reaction-diagram/reaction-diagram.component';
import { UrlStateService } from '../services/url-state.service';
import { DataStateService } from '../services/data-state.service';
import { EventService } from '../services/event.service';
import { ActivatedRoute, Router } from '@angular/router';
import { SvgExporterService } from '../reacfoam/svg-exporter.service';
import { FoamTreeBuildService } from '../reacfoam/foamtree-build';
import { AnalysisService, isNotFound } from '../services/analysis.service';
import { failureMessage } from './failure-message';
import { pathwayFailure } from './pathway-failure';
import { EhldService } from '../services/ehld.service';
import { DarkService } from '../services/dark.service';
import { SpeciesService } from '../services/species.service';
import type cytoscape from 'cytoscape';
import { defaultDownloadOptions } from '../services/download.service';
import type {
  Drawn,
  Published,
  RenderEdgeShape,
  RenderExport,
  RenderFailure,
  RenderGrouping,
  RenderNodeShape,
  RenderShapes,
  RenderState,
  ShapeColour,
  ShapeGeometry,
} from '../../../../contract/render.ts';
import { gatherGroups } from './gather-groups';
import { installRenderNavigate, pageBuild } from './render-navigation';
import { currentRenderNav } from './render-reuse-strategy';
import { startAsFresh } from './start-as-fresh';
import { settleViewport } from './settle-viewport';
import { backgroundImages, whenLoaded } from './background-images';
import { loadFamily } from './label-font';
import type * as Analysis from '../model/analysis.model';

/**
 * A chrome-free page whose only job is to draw a pathway and say when it is
 * finished, so something outside the browser can take the result.
 *
 * Server-side rendering of Reactome diagrams is done today by Java libraries
 * that reimplement the drawing, which is why a downloaded PDF looks like the
 * old site. Rendering through this page instead means there is one renderer:
 * whatever the site draws is what the export contains, with no second
 * implementation to drift.
 *
 * The contract with the caller is `data-render-ready` on the host, and
 * `window.__renderState`. It is deliberately a signal rather than something a
 * caller waits a fixed time for -- a diagram fetches its layout, its
 * interactor overlays and its fonts, and how long that takes is not knowable
 * from outside.
 */

/**
 * The illustration itself, as opposed to anything else drawn by `cr-ehld`.
 *
 * `#ehld` is the div `ehld.component.html` injects the fetched SVG into. The
 * component also renders a 70x70 zoom control, which is an `svg` too and is
 * present from the first frame -- so a looser selector finds the control while
 * the illustration is still in flight, and both the readiness probe and the
 * exporters must agree on which one they mean.
 */
const EHLD_SVG = 'cr-ehld #ehld svg';

/** A picture, given as a data URL, drawn on a canvas of its own size. */
async function canvasOf(dataUrl: string): Promise<HTMLCanvasElement> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('the frame canvas has no 2D context');
  context.drawImage(image, 0, 0);
  return canvas;
}

@Component({
  selector: 'cr-render',
  standalone: true,
  imports: [DiagramComponent, EhldComponent, ReacfoamComponent, ReactionDiagramComponent],
  templateUrl: './render.component.html',
  styleUrl: './render.component.scss',
  host: {
    '[attr.data-render-ready]': 'ready()',
    '[attr.data-render-nav]': 'nav',
    '[attr.data-render-error]': 'error() || null',
  },
})
export class RenderComponent {
  private state = inject(UrlStateService);
  private dataState = inject(DataStateService);
  private eventService = inject(EventService);
  private reacfoamExporter = inject(SvgExporterService);
  private analysis = inject(AnalysisService);
  private ehldService = inject(EhldService);
  private dark = inject(DarkService);
  private route = inject(ActivatedRoute);
  private speciesService = inject(SpeciesService);
  /** The FoamTree the overview draws with, loaded when an overview is asked for. */
  protected readonly foamTreeBuild = inject(FoamTreeBuildService);
  private router = inject(Router);
  private host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private destroyRef = inject(DestroyRef);

  /**
   * Whether the component is gone: on a held page, moved on to the next
   * figure. Its wait polls on after that unless it asks, and found the next
   * figure on the page: a move made while a diagram was still drawing
   * published the next figure, an illustration, as the diagram's pathway
   * (spec 018, research R2 audit 2). A method, because it changes across the
   * wait's awaits.
   */
  private destroyed(): boolean {
    return this.destroyRef.destroyed;
  }

  /**
   * The id of the move that made this component (`__renderNavigate`), on its
   * host and in `__renderState`; null on a full load. A caller holding the page
   * waits for the host with its own id: any other is a previous figure's, and
   * reading its readiness would hand over the previous figure.
   */
  readonly nav = currentRenderNav(this.router);

  /**
   * ?subpathways=false leaves the sub-pathway tints and labels out, matching
   * the checkbox in the download panel. A report wants this set once for every
   * figure it generates rather than per download.
   */
  private readonly wantsSubpathways =
    this.route.snapshot.queryParamMap.get('subpathways') !== 'false';

  /**
   * ?dark=true renders the dark theme. Light otherwise -- and explicitly so.
   *
   * The theme is not just the chrome: the diagram has its own dark palette, and
   * DarkService picks a default from localStorage or, failing that, from the
   * browser's prefers-color-scheme. Neither belongs anywhere near a figure. A
   * renderer whose output depends on the machine it runs on is a renderer whose
   * cache is lying, and "the exports changed colour and nobody touched
   * anything" is a bad afternoon.
   */
  private readonly wantsDark = this.route.snapshot.queryParamMap.get('dark') === 'true';

  /**
   * The species whose overview the genome-wide view draws, by taxId -- the old
   * fireworks exporter's URL names one (spec 006 T093). Unset, it is the
   * site's default species.
   *
   * The overview is not created until this species is the current one. Its
   * tree takes the data of whatever species is current when it loads, so
   * creating it first would draw the default species and then redraw this
   * one -- and the wait below could take the first as finished.
   */
  private readonly wantedSpecies = this.route.snapshot.queryParamMap.get('species');
  readonly speciesReady = computed(
    () => !this.wantedSpecies || this.speciesService.currentSpecies().taxId === this.wantedSpecies
  );

  /**
   * Whether the overview's label font is loaded, every subset of it. Not
   * before: FoamTree measures each word once a page, so a word measured
   * while its letters' subset was still on its way kept a fallback font's
   * width, and a held page that had brought the subset in for an earlier
   * figure wrapped the label otherwise (spec 018 T012; render/label-font.ts).
   */
  readonly labelFontReady = signal(false);

  /**
   * ?select=<stId> frames the figure on one event rather than the whole diagram.
   *
   * This is what a reaction page needs. Reactome's own reaction exporter draws a
   * standalone figure by laying the reaction out afresh -- inputs, outputs,
   * catalysts, arranged by its own algorithm -- which is a second layout to
   * maintain and does not look like the diagram the curator drew. Framing the
   * curated diagram on that reaction instead gives the same subject in the
   * layout it actually has, and needs no new drawing code at all.
   */
  private readonly selection = this.route.snapshot.queryParamMap.get('select') ?? '';

  /**
   * ?highlight=<stId>,<stId>... marks events as selected on the whole diagram,
   * framing nothing. This is how Java's exporter draws a figure of a subpathway
   * (its parent's diagram, the subpathway's reactions selected) or of a
   * reaction (the diagram that holds it, the reaction selected) -- the figure
   * ContentService's /exporter/diagram has always answered with.
   */
  private readonly highlighted = (this.route.snapshot.queryParamMap.get('highlight') ?? '')
    .split(',')
    .filter(Boolean);

  /**
   * ?view=reaction draws the reaction's own layout instead of the pathway
   * diagram, which is what the reaction page shows and therefore what its
   * downloads have to contain. `select` frames the curated diagram on an event
   * and is the right answer for a figure that wants the surrounding context;
   * this is the right answer for a figure that has to match a page.
   */
  // `layout`, not `view`. ContentService adds a global `view` parameter to every
  // one of its operations -- flatten | nested | nested-aggregated, for JSON
  // shaping -- and these figures are moving onto ContentService paths, where one
  // name cannot mean two things. Renamed while /RenderService is still private
  // and nobody outside depends on the old spelling.
  private readonly reactionView = this.route.snapshot.queryParamMap.get('layout') === 'reaction';

  readonly pathwayId = this.state.pathwayId as WritableSignal<string>;
  readonly loading = this.dataState._currentPathway.isLoading;
  readonly hasEHLD = computed(() => this.dataState.currentPathway()?.hasEHLD === true);

  private readonly diagram = viewChild(DiagramComponent);
  private readonly ehld = viewChild(EhldComponent);
  private readonly reacfoam = viewChild(ReacfoamComponent);
  private readonly reaction = viewChild(ReactionDiagramComponent);

  /** Non-empty only in the reaction view, which is what the template keys on. */
  readonly reactionId = computed(() => (this.reactionView ? this.pathwayId() : ''));

  readonly ready = signal(false);
  readonly error = signal<string | null>(null);
  /** What kind of failure `error` is, where the page can tell. */
  private readonly failure = signal<RenderFailure | null>(null);

  /** What was drawn and how much of it, for the caller to sanity-check. */
  private readonly stateForCaller = signal<Published | Record<string, never>>({});

  constructor() {
    installRenderNavigate(this.router);
    startAsFresh(this.analysis, this.speciesService, this.route.snapshot.paramMap.get('pathwayId'));
    this.dark.isDark.set(this.wantsDark);
    // Only the overview draws with FoamTree; a pathway's figure has no use
    // for the wait.
    if (!this.route.snapshot.paramMap.get('pathwayId'))
      void loadFamily(document.fonts, LABEL_FONT.family, LABEL_FONT.weight).then(() =>
        this.labelFontReady.set(true)
      );

    // The diagram waits on EventService.diagramPathway$ before it will load,
    // and the only thing that ever fed that stream was the viewport. Without
    // this the page draws the diagram's legend and nothing else, which is a
    // convincing-looking canvas with no pathway in it.
    effect(() => {
      const pathway = this.dataState.currentPathway();
      if (pathway) this.eventService.setDiagramPathway(pathway);
    });

    effect(() => {
      // A pathway is its own species; `species` is the overview's.
      if (!this.wantedSpecies || this.pathwayId()) return;
      let all;
      try {
        all = this.speciesService.allShortenSpecies();
      } catch {
        // A list that failed to load throws when read: say so now, rather
        // than leave the caller to a minute's wait for "nothing drawn".
        this.error.set('the species list could not be read');
        this.publish();
        return;
      }
      if (!all) return;
      const wanted = all.find((species) => species.taxId === this.wantedSpecies);
      if (!wanted) {
        this.error.set(`no species with taxId ${this.wantedSpecies}`);
        this.publish();
        return;
      }
      // The same species as another object would still change the data's
      // parameters, and load the overview's data a second time.
      if (untracked(this.speciesService.currentSpecies).taxId !== wanted.taxId)
        untracked(() => this.speciesService.currentSpecies.set(wanted));
    });

    effect(() => {
      // Read what should retrigger the wait, then leave the tracked context:
      // the polling below must not register dependencies of its own.
      const pathway = this.pathwayId();
      // Deliberately not gated on loading. Waiting for loading to finish first
      // means an id whose fetch never settles -- one that does not exist, for
      // instance -- leaves the wait unstarted, so the page neither draws nor
      // reports anything and the caller pays a full timeout to learn nothing.
      // The wait polls, so starting it early costs nothing.
      untracked(() => void this.waitForDrawn(pathway));
    });
  }

  private async waitForDrawn(pathway: string | undefined) {
    try {
      await this.watchUntilDrawn(pathway);
    } catch (failure) {
      // Reading a resource that failed to load throws rather than returning
      // undefined, so a 404 surfaces here rather than through an error signal.
      // Without this the wait died silently and the caller paid a full timeout
      // to learn nothing.
      const message = failure instanceof Error ? failure.message : String(failure);
      this.error.set(
        `could not render ${pathway ?? 'the genome-wide view'}: ${failureMessage(message)}`
      );
      this.publish();
    }
  }

  private async watchUntilDrawn(pathway: string | undefined) {
    this.ready.set(false);
    this.error.set(null);
    this.failure.set(null);

    const started = Date.now();
    const deadline = started + 60_000;
    // An id that does not resolve should not cost a full timeout. The resource's
    // own error signal does not surface a 404 here, so judge it by what can
    // actually be observed: the fetch has settled and there is nothing to draw.
    // Short, because the check only reads the pathway once its fetch has
    // settled: a slow but valid load is still "loading" and never trips it.
    const giveUpOnMissing = started + 3_000;

    while (!this.destroyed() && Date.now() < deadline) {
      // A token whose result cannot be read is dropped by the analysis service,
      // which would leave a figure with no colouring at all -- drawn, ready, and
      // wrong. It is the caller's failure to hear about, not a figure.
      const failed = this.analysisFailure();
      if (failed) {
        this.error.set(failed);
        this.publish();
        return;
      }
      const drawn = this.drawn();

      if (
        !drawn &&
        Date.now() > giveUpOnMissing &&
        !this.loading() &&
        !this.dataState.currentPathway() &&
        pathway &&
        // A reaction is not a pathway, so currentPathway is empty for the whole
        // of this view's life. Without this the reaction view failed after three
        // seconds while its own fetch was still in flight.
        !this.reactionView
      ) {
        // A read that failed is not a pathway that is not there.
        const failed = pathwayFailure(pathway, this.dataState._currentPathway.error());
        this.error.set(failed.error);
        this.failure.set(failed.failure);
        this.publish();
        return;
      }
      if (drawn) {
        // The highlight, marked now so the wait below lets it settle. Marked
        // only at export, its lines were taken before the diagram had redrawn
        // them selected: every highlighted line ended where an unselected one
        // ends, and on a held page, where drawing is quicker, sometimes 4 px
        // further on (spec 018 T012). The export marks it again, which
        // changes nothing once it is there.
        if (drawn.view === 'diagram' && this.highlighted.length) this.exportableInstances();
        // The diagram's fit, ended now rather than mid-way: the bands' opacity
        // follows the zoom, and a figure taken during the fit had them fainter
        // than a fresh page's (spec 018 T009). The two frames below paint it.
        if (drawn.view === 'diagram') {
          const settled = await settleViewport(this.diagram()?.cys.filter(Boolean) ?? []);
          if (this.destroyed()) return;
          if (!settled) {
            this.error.set(`the diagram's view of ${pathway ?? 'the pathway'} did not settle`);
            this.publish();
            return;
          }
        }
        // The nodes' background images (an analysis's colouring among them)
        // load after the nodes are drawn, and the export leaves out any still
        // loading (spec 018 T009).
        if (!(await this.imagesLoaded())) {
          if (this.destroyed()) return;
          this.error.set(`the images of ${pathway ?? 'the figure'} did not load`);
          this.publish();
          return;
        }
        if (this.destroyed()) return;
        // Fonts change text metrics, so a diagram drawn before they load is
        // not the diagram the site shows.
        await document.fonts.ready;
        // Two frames: one to apply the last change, one to paint it.
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (this.destroyed()) return;
        this.stateForCaller.set({
          pathway: pathway ?? null,
          // For a caller that puts the figure in a document and needs to label
          // it. An stId is not a caption.
          name:
            this.dataState.currentPathway()?.displayName || this.reaction()?.figureName() || null,
          analysis: this.coloured(),
          ...drawn,
        });
        // Set before publishing, not after: publish() copies the signal's value
        // into __renderState, so doing it the other way round left that object
        // permanently reporting ready:false while the DOM attribute the render
        // service waits on said otherwise. Anything trusting the published flag
        // waited forever.
        this.ready.set(true);
        this.publish();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    this.error.set(
      this.drawn(true)
        ? `the analysis was not coloured on ${pathway ?? 'the genome-wide view'} within 60s`
        : `nothing drawn for ${pathway ?? 'the genome-wide view'} within 60s`
    );
    this.publish();
  }

  /** Why the analysis cannot be coloured, if it cannot. */
  private analysisFailure(): string | null {
    // The reaction's own layout is never coloured, so its analysis is not its
    // business.
    if (this.reactionView) return null;
    // Read from the resource first: the analysis service records the failure
    // in an effect, and reading the result before then throws its error, URL
    // and token included. A result a release removed is not the same failure
    // as one that could not be read just now, so the two are told apart.
    const error = this.analysis.resultResource.error();
    if (error !== undefined || this.analysis.loadFailure() !== null) {
      return (error !== undefined ? isNotFound(error) : this.analysis.loadFailureGone())
        ? 'the analysis result is gone: a release removed it, or it was never on this server'
        : 'the analysis result could not be read';
    }
    if (this.diagram()?.analysisFailed()) return 'the analysis could not be read for this diagram';
    return null;
  }

  /** The analysis the figure is to carry, or null with none. */
  private coloured(): { token: string; resource: Analysis.Resource } | null {
    // The reaction's own layout is never coloured, so it carries none.
    if (this.reactionView) return null;
    const token = this.state.analysis();
    return token ? { token, resource: this.state.resourceFilter() ?? 'TOTAL' } : null;
  }

  /**
   * Whether the view on screen carries the analysis the address will settle
   * on. Each view colours itself after it has drawn -- a diagram fetches what
   * the analysis found in it, Reacfoam reloads its tree with the token -- and
   * the result can itself be reloaded for its default resource after the
   * first load. A figure taken before then is drawn, ready, and uncoloured or
   * coloured for the wrong resource, and the render service caches it.
   */
  private analysisShown(view: Drawn['view']): boolean {
    const wanted = this.coloured();
    // The reaction's own layout is never coloured.
    if (!wanted || view === 'reaction') return true;
    if (!this.analysis.settled()) return false;
    switch (view) {
      case 'diagram': {
        const applied = this.diagram()?.appliedAnalysis();
        return applied?.token === wanted.token && applied.resource === wanted.resource;
      }
      case 'ehld':
        // The illustration colours itself in an effect that runs with the
        // result's arrival, so this is rarely seen to wait; it is here so a
        // capture between the two cannot happen, not because one was seen.
        return this.ehld()?.appliedAnalysis() === this.analysis.result();
      case 'reacfoam':
        return this.reacfoam()?.showsCurrentData() ?? false;
    }
  }

  /**
   * Whether something is actually on screen, and what. Each view reports
   * differently: a diagram has a cytoscape instance with elements, an
   * illustration is an inlined svg, and Reacfoam draws to a canvas. Not until
   * it carries its analysis, if it has one; `uncoloured` asks only whether it
   * is drawn.
   */
  private drawn(uncoloured = false): Drawn | null {
    const drawn = this.drawnView();
    return drawn && (uncoloured || this.analysisShown(drawn.view)) ? drawn : null;
  }

  private drawnView(): Drawn | null {
    // Its own host, not the page's first `cr-render`: on a held page that can
    // be the next figure's (audit 2).
    const host = this.host;

    const reaction = this.reaction();
    if (reaction) {
      const cy = reaction.core();
      const canvas = host.querySelector<HTMLCanvasElement>('cr-reaction-diagram canvas');
      const elements = cy?.elements().length ?? 0;
      if (elements > 0 && canvas && canvas.width > 0 && canvas.height > 0) {
        return { view: 'reaction', instances: 1, elements };
      }
      return null;
    }

    const diagram = this.diagram();
    if (diagram) {
      const instances = diagram.cys.filter(Boolean);
      const elements = instances.reduce((total, cy) => total + cy.elements().length, 0);
      // Both conditions matter. The element count comes from the diagram's own
      // instances, which excludes the legend -- the legend is a separate
      // cytoscape drawn into the same component and it appears first, so any
      // check that accepts "a canvas exists inside cr-diagram" reports ready
      // while the actual pathway is still loading. The canvas check then
      // confirms the renderer has painted, not merely that elements are loaded.
      const canvas = host.querySelector<HTMLCanvasElement>('#cytoscape canvas');
      if (elements > 0 && canvas && canvas.width > 0 && canvas.height > 0) {
        return {
          view: 'diagram',
          instances: instances.length,
          elements,
          subpathways: this.wantsSubpathways,
        };
      }
      return null;
    }

    // `#ehld` is the div the illustration is injected into, and the selector
    // has to say so. `cr-ehld svg` matched the component's 70x70 zoom control
    // as well, which is in the DOM from the first frame while the illustration
    // is still being fetched -- so this reported ready, `exportPng` rasterised
    // the control, and the service cached a 140x140 picture of four arrows as
    // the pathway. It cleared the 5000-byte floor at 8091 bytes and answered
    // 200, so nothing downstream had any reason to doubt it.
    //
    // Exactly the fault the comment above this describes for the diagram's
    // legend, in the branch immediately below it. Gate on the thing the
    // exporter reads, not on something near it.
    const svg = host.querySelector(EHLD_SVG);
    if (svg) return { view: 'ehld', nodes: svg.querySelectorAll('*').length };

    const reacfoam = this.reacfoam();
    if (reacfoam) {
      // Gate on the very thing the exporter reads. A canvas exists early, and
      // the tree holds its groups before it has laid them out -- exporting in
      // that window produces a valid SVG with zero width and nothing in it.
      // Geometry only appears once FoamTree's relaxation has run.
      //
      // And not before the tree it lays out is the species' own. FoamTree
      // lays out an empty list as readily as a full one, so while the
      // pathways were still on their way the empty tree had geometry and was
      // taken as drawn: the genome-wide view came out as a background with
      // nothing on it, or with the pathways, by which arrived first (spec 018
      // T012).
      if (!reacfoam.showsCurrentData()) return null;
      const tree = untracked(reacfoam.foamTree);
      if (!tree) return null;
      const dataObject = tree.get('dataObject');
      const geometry = dataObject ? tree.get('geometry', dataObject) : undefined;
      const groups = dataObject?.groups ?? [];
      if (!geometry?.boxWidth || !geometry.boxHeight) return null;
      return {
        view: 'reacfoam',
        groups: groups.length,
        box: [geometry.boxWidth, geometry.boxHeight],
        // Whose overview this is, so a caller that asked for one species can
        // tell it was not handed another's.
        species: this.speciesService.currentSpecies().taxId,
      };
    }

    return null;
  }

  private publish() {
    // A destroyed figure's state would be read as the next one's.
    if (this.destroyed()) return;
    const failure = this.failure();
    const state: RenderState = {
      ready: this.ready(),
      error: this.error(),
      ...(failure === null ? {} : { failure }),
      ...(this.nav === null ? {} : { nav: this.nav }),
      build: pageBuild(),
      ...this.stateForCaller(),
    };
    window.__renderState = state;
    // The caller asks the page for the artefact rather than reaching into
    // cytoscape itself: how a view exports is the view's business, and a
    // caller poking at renderer internals would break the first time they move.
    const exports: RenderExport = {
      svg: () => this.exportSvg(),
      // The diagram as shapes rather than as a picture, for exporters that draw
      // shapes -- PowerPoint. Null where the view is not made of shapes (an
      // illustration, the genome-wide view) and the caller embeds the picture.
      shapes: () => this.exportShapes(),
      // Reacfoam's exporter is async, so callers await whatever they get back.
      png: (scale = 1) => this.exportRaster(scale, 'png'),
      // JPEG exists because the endpoint this service is being prepared to take
      // over offers it -- Java's enum is png, jpg, jpeg, svg, gif -- and a
      // format that silently disappeared on the switch would be a regression
      // nobody asked for.
      jpeg: (scale = 1) => this.exportRaster(scale, 'jpeg'),
      // What those two draw at scale 1, so the render service can fit a card's
      // longest side before drawing it, and draw it once (spec 038 T020).
      size: () => this.rasterSize(),
      // Animation primitives rather than an animation. What an animated format
      // needs is a way to choose a sample and a way to grab what is on screen;
      // deciding frame order, palette and timing is the caller's business, and
      // it differs per format.
      samples: () => this.analysis.samples(),
      showSample: (name: string) => this.showSample(name),
      frameCanvas: (scale = 1) => this.frameCanvas(scale),
    };
    window.__renderExport = exports;
  }

  /**
   * Point the viewport at the selected event, so an export of the viewport is a
   * figure of that event.
   *
   * Returns whether it worked: an id that is not in this diagram should fall back
   * to the whole thing rather than exporting an empty frame.
   */
  private frameSelection(cy: cytoscape.Core) {
    if (!this.selection) return false;

    const diagram = this.diagram();
    if (!diagram) return false;

    // The diagram's own lookup, so this matches what selecting in the app does --
    // including pulling in the containers a reference entity appears in.
    const selected = diagram.select(this.selection, cy);
    if (!selected.length) return false;

    // The reaction plus what it connects to: a reaction on its own is a node with
    // no inputs or outputs visible, which is not a figure of anything.
    const withNeighbours =
      'connectedNodes' in selected ? selected.add(selected.connectedNodes()) : selected;

    // No animation: this runs once, immediately before the export.
    cy.fit(withNeighbours, 60);
    return true;
  }

  /**
   * The illustration being drawn, if it is one. A highlight is refused here
   * rather than dropped: the illustration does not mark events yet, and a
   * figure without the selection asked for is a 200 nobody can detect.
   */
  private illustration() {
    const svg = this.host.querySelector<SVGSVGElement>(EHLD_SVG);
    if (svg && this.highlighted.length) {
      throw new Error('highlight is not drawn on an illustration yet');
    }
    return svg;
  }

  /**
   * An entity's group. A modification badge is a node of its own, pointing at
   * its protein with nodeId: it goes with the protein, so dragging one takes
   * both -- and it carries the protein's name, not its own text, or a group
   * could be named "P" after a phosphorylation (a slide names a group by the
   * first of its shapes that has a name).
   */
  private entityGroup(node: cytoscape.NodeSingular, label: string): RenderGrouping {
    const ownerId = String(node.data('nodeId') ?? node.id());
    const owner = ownerId === node.id() ? node : node.cy().getElementById(ownerId);
    const ownerLabel = owner.nonempty() ? String(owner.data('displayName') ?? '').trim() : '';
    return {
      group: `entity-${ownerId}`,
      groupName:
        ownerLabel ||
        label ||
        String(owner.data('schemaClass') ?? node.data('schemaClass') ?? ownerId),
    };
  }

  /** The diagram's cytoscape instances, with the sub-pathway preference applied. */
  private exportableInstances() {
    const diagram = this.diagram();
    const instances = diagram?.cys.filter(Boolean) ?? [];
    // Applied here rather than while waiting: drawing continues after the
    // diagram first has elements, and anything hidden earlier comes back. The
    // page is disposable, so nothing needs restoring.
    if (diagram && !this.wantsSubpathways) {
      instances.forEach((cy) => diagram.setSubPathwayVisibility(false, cy));
    }
    // The diagram's own lookup, as selecting in the app uses, without the fit
    // that select() animates: the whole diagram is the figure.
    // One token at a time: getElements only looks a token up as a subpathway
    // while nothing has been found, so a subpathway after a reaction in one
    // list would be dropped.
    if (diagram && this.highlighted.length) {
      instances.forEach((cy) => {
        cy.elements(':selected').unselect();
        for (const token of this.highlighted) {
          // A token that is not an identifier would be spliced into the
          // diagram's selector ([graph.stId="..."]) and throw; one that names
          // nothing here selects nothing. Both are passed over, as Java's
          // exporter passes over a `sel` it does not find -- its answer is
          // the figure with what it could select, and so is this one.
          if (!/^[\w.:-]+$/.test(token)) continue;
          const marked = diagram.getElements([token], cy);
          if ('select' in marked) marked.select();
        }
      });
    }
    return { diagram, instances };
  }

  /**
   * Colour the diagram by one sample of an expression analysis, and wait until
   * that is on screen.
   *
   * Setting the signal is not enough to capture from: the recolour happens in an
   * effect and the paint happens after it, so a frame grabbed immediately is the
   * previous sample's. Two frames -- one to apply, one to paint -- is the same
   * wait the readiness check uses.
   */
  private async showSample(name: string) {
    this.state.sample.set(name);
    // One frame for the effect to set the sample's colouring, then its images,
    // which load as any background image does, then the paint.
    await new Promise((resolve) => requestAnimationFrame(resolve));
    if (!(await this.imagesLoaded())) throw new Error(`the images of sample ${name} did not load`);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }

  /** Whether every background image of the figure's graphs has loaded (or failed). */
  private imagesLoaded(): Promise<boolean> {
    const reaction = this.reaction()?.core();
    const graphs = reaction ? [reaction] : (this.diagram()?.cys.filter(Boolean) ?? []);
    return whenLoaded(graphs.flatMap((cy) => backgroundImages(cy)));
  }

  /**
   * What is on screen, on a canvas, for a caller that needs pixels rather than a
   * file. Frames stay inside the browser: an animation is tens of megabytes of
   * pixel data, and sending each frame out to be assembled costs more than
   * assembling it here.
   */
  private async frameCanvas(scale: number): Promise<HTMLCanvasElement> {
    // A reaction's own layout: its picture, on white as the diagram's frames
    // are. Without this a .gif of a reaction was a 500 (spec 006 research D24).
    const reaction = this.reaction()?.core();
    if (reaction) return await canvasOf(reaction.png({ full: true, scale, bg: '#ffffff' }));

    const { diagram, instances } = this.exportableInstances();
    const [instance] = instances;
    if (diagram && instance) {
      // White, not transparent. Every animated format in play here either has no
      // alpha channel or only a single transparent index, so a transparent
      // background composites to black rather than to nothing.
      return diagram.exportCanvas(instance, { full: true, scale, bg: '#ffffff' });
    }

    // An illustration is inline SVG rather than a canvas, so a frame has to be
    // rasterised. That belongs to the illustration's own service, which knows
    // that its styling comes from the page's stylesheets and has to be inlined
    // before the markup means anything on its own.
    const svg = this.illustration();
    if (svg) {
      return await this.ehldService.rasterise(svg, scale, this.wantsDark ? '#0d1617' : '#ffffff');
    }

    throw new Error(
      this.reacfoam()
        ? 'the genome-wide view has no frame capture; render it as svg or png'
        : 'this view has no frames to capture'
    );
  }

  /** The drawn view as SVG. Reacfoam's path is asynchronous. */
  /**
   * The diagram described as shapes, in diagram coordinates.
   *
   * Reads what cytoscape resolved rather than the stylesheet: a node's fill
   * depends on its type, on whether an analysis is overlaid and on which sample
   * is showing, and only the live style knows the answer.
   *
   * Null for views that are not made of shapes -- an illustration is artwork and
   * the genome-wide view draws to a canvas -- so a caller can fall back to
   * embedding the picture rather than emitting an empty slide.
   */
  private exportShapes(): RenderShapes | null {
    const reaction = this.reaction()?.core();
    const cy = reaction ?? this.exportableInstances().instances[0];
    if (!cy) return null;

    // Mirror exportSvg exactly. A reaction's layout is the whole figure, so
    // there is nothing to frame; a diagram asked for one event is framed on it,
    // and exportSvg then exports the viewport rather than everything. Without
    // this the same request produced a framed SVG and an unframed slide.
    const framed = !reaction && this.frameSelection(cy);
    const extent = framed ? cy.extent() : cy.elements().boundingBox();
    const within = (box: { x1: number; y1: number; x2: number; y2: number }) =>
      !framed ||
      (box.x2 >= extent.x1 && box.x1 <= extent.x2 && box.y2 >= extent.y1 && box.y1 <= extent.y2);

    // Everything below is built at its true size and position. Framing is
    // applied once, to the finished list, by clipToExtent -- see the note there
    // for why doing it per producer does not hold.

    // toArray() rather than iterating the collection: a cytoscape collection is
    // array-like without being an array, and its filter hands back the loose
    // element type rather than a node.
    const visible = cy
      .nodes()
      .toArray()
      .filter((node) => node.visible())
      .filter((node) => within(node.boundingBox({ includeLabels: false, includeOverlays: false })));

    const compartments: RenderNodeShape[] = [];
    const nodes: RenderNodeShape[] = [];
    const nodeUnderlays: RenderNodeShape[] = [];
    const edges: RenderEdgeShape[] = [];
    const edgeUnderlays: RenderEdgeShape[] = [];
    const arrowheads: (RenderNodeShape | RenderEdgeShape)[] = [];
    const glyphs: RenderEdgeShape[] = [];

    // Which thing a shape is part of, so a slide can make it one object (#299).
    // A reaction's node and every line of it carry the reaction's layout id;
    // any other node is an entity of its own. Compartments are left alone: a
    // compartment is a backdrop, not something moved with its contents.
    const reactionGroup = (element: cytoscape.SingularElementArgument): RenderGrouping => {
      const reactionId: unknown = element.data('reactionId');
      if (reactionId === undefined || reactionId === null) return {};
      const graph: unknown = element.data('graph');
      const stId = graph && typeof graph === 'object' && 'stId' in graph ? graph.stId : undefined;
      return {
        group: `reaction-${String(reactionId)}`,
        groupName: typeof stId === 'string' ? `Reaction ${stId}` : 'Reaction',
      };
    };

    for (const node of visible) {
      const box = node.boundingBox({ includeLabels: false, includeOverlays: false });
      const label = String(node.data('displayName') ?? '').trim();
      const grouping: RenderGrouping = this.isCompartment(node)
        ? {}
        : node.data('reactionId') !== undefined && node.data('reactionId') !== null
          ? reactionGroup(node)
          : this.entityGroup(node, label);
      const under = this.underlay(node);
      if (under) {
        nodeUnderlays.push({
          kind: 'node',
          id: `${node.id()}-underlay`,
          name: `${label || node.id()} highlight`,
          x: box.x1 - under.padding,
          y: box.y1 - under.padding,
          w: box.w + 2 * under.padding,
          h: box.h + 2 * under.padding,
          geom: this.geometryOf(String(node.style('shape') ?? '')),
          fill: under.colour,
          stroke: null,
          strokeWidth: 0,
          label: '',
          fontSize: 0,
          fontColor: null,
          bold: false,
          dashed: false,
          ...grouping,
        });
      }

      // A node whose body is an image is drawn as that image's own geometry,
      // and its own rectangle then carries nothing but the label -- otherwise
      // the plain box outlines the glyph a second time.
      const glyph = this.glyphShapes(node, box).map((shape) => ({ ...shape, ...grouping }));
      glyphs.push(...glyph);
      const bodyIsImage = glyph.length > 0;

      (this.isCompartment(node) ? compartments : nodes).push({
        kind: 'node',
        id: String(node.id()),
        name: label || String(node.data('schemaClass') ?? node.id()),
        x: box.x1,
        y: box.y1,
        w: box.w,
        h: box.h,
        geom: this.geometryOf(String(node.style('shape') ?? '')),
        fill: this.colour(node.style('background-color'), node.style('background-opacity')),
        stroke: bodyIsImage
          ? null
          : this.colour(node.style('border-color'), node.style('border-opacity')),
        strokeWidth: bodyIsImage ? 0 : this.pixels(node.style('border-width')),
        label,
        fontSize: this.pixels(node.style('font-size')) || 8,
        fontColor: this.colour(node.style('color'), '1'),
        bold: String(node.style('font-weight') ?? '').includes('bold'),
        dashed: this.dashed(node.style('border-style')),
        ...grouping,
      });
    }

    for (const edge of cy
      .edges()
      .toArray()
      .filter((edge) => edge.visible())
      .filter((edge) => within(edge.boundingBox()))) {
      // Bend points are how the diagram's orthogonal routing is stored; without
      // them every connector exports as a straight diagonal.
      const whole = [edge.sourceEndpoint(), ...this.bendPoints(edge), edge.targetEndpoint()].map(
        (point) => ({ x: point.x, y: point.y })
      );
      const points = whole;
      const width = this.pixels(edge.style('width')) || 1;
      const under = this.underlay(edge);
      if (under) {
        edgeUnderlays.push({
          kind: 'edge',
          id: `${edge.id()}-underlay`,
          name: `${String(edge.data('schemaClass') ?? 'connector')} highlight`,
          points,
          stroke: under.colour,
          // Cytoscape pads an underlay outwards from the line, so the band is
          // the line plus that padding on each side.
          strokeWidth: width + 2 * under.padding,
          closed: false,
          fill: null,
          dashed: false,
        });
      }

      const stroke = this.colour(edge.style('line-color'), edge.style('opacity'));
      const dashed = this.dashed(edge.style('line-style'));
      // The band behind a line stays out of the group: it belongs to the layer
      // behind every line, and drawn with its reaction, one reaction's band
      // covered another's line where they crossed.
      const grouping = reactionGroup(edge);
      edges.push({
        kind: 'edge',
        id: String(edge.id()),
        name: String(edge.data('schemaClass') ?? 'connector'),
        points,
        stroke,
        strokeWidth: width,
        closed: false,
        fill: null,
        dashed,
        ...grouping,
      });

      // The arrowhead is drawn after its line, so it sits on top of it.
      arrowheads.push(
        ...this.arrowhead(edge, points, width).map((shape) => ({ ...shape, ...grouping }))
      );
    }

    return {
      x: extent.x1,
      y: extent.y1,
      width: extent.x2 - extent.x1,
      height: extent.y2 - extent.y1,
      // Draw order, back to front: OOXML paints in document order, a
      // compartment covers everything inside it, and the diagram draws
      // connectors under the entities they join. An exporter can emit this
      // array as it stands without knowing what any of the shapes are.
      //
      // The underlays are how the diagram tints an event by the sub-pathway it
      // belongs to, and each sits immediately behind the glyph it marks -- so
      // they go in front of the compartments and behind everything else.
      // Each thing's shapes together, where its first one is drawn: a reaction
      // with the lines (behind every entity), an entity with its highlight.
      //
      // A trade made on purpose: a PowerPoint group is one place in the
      // stacking order, so grouping cannot keep the flat order above. A
      // reaction's arrowheads and node come forward to its first line -- so a
      // later reaction's line can cross over them -- and an entity's body to
      // its underlay. The SVG and PNG keep the flat order; the slide gives it
      // up so a reader can move a reaction or an entity as one thing (#299).
      shapes: gatherGroups(
        this.clipToExtent(framed ? extent : null, [
          ...compartments,
          ...edgeUnderlays,
          ...edges,
          ...arrowheads,
          ...nodeUnderlays,
          // The glyph body sits under the box that carries its label.
          ...glyphs,
          ...nodes,
        ])
      ),
    };
  }

  private isCompartment(node: cytoscape.NodeSingular): boolean {
    return /compartment/i.test(
      String(node.data('schemaClass') ?? '') + ' ' + node.classes().join(' ')
    );
  }

  private geometryOf(shape: string): ShapeGeometry {
    if (shape.includes('ellipse')) return 'ellipse';
    if (shape.includes('round')) return 'roundRect';
    return 'rect';
  }

  /** Cytoscape hands numbers back as "12px" as often as 12. */
  private pixels(value: unknown): number {
    const parsed = parseFloat(String(value ?? ''));
    return Number.isFinite(parsed) ? parsed : 0;
  }

  /**
   * A style colour as six hex digits, or null where it would not be painted.
   *
   * OOXML's srgbClr carries no alpha, so anything fully transparent becomes "no
   * fill" rather than a colour nobody can see.
   */
  /**
   * The glyph a node's background image draws, as geometry.
   *
   * Complexes, sets and genes have `background-opacity: 0` and carry their
   * whole body in a `background-image` instead -- an octagon for a complex, a
   * curly-braced box for a set. Reading only `background-color` therefore
   * exported 65 of this diagram's 203 nodes as empty outlined rectangles: every
   * complex and every set on the slide was a hollow box.
   *
   * The style hands those images over as SVG markup rather than a raster, so
   * the real path is available. It is flattened here with the browser's own
   * geometry -- `getPointAtLength` walks a path including its arcs exactly --
   * and comes out as a closed, filled polygon, which is a shape the exporter
   * already knows how to write. Nothing about Reactome's glyph vocabulary needs
   * to reach the exporter.
   */
  private glyphShapes(
    node: cytoscape.NodeSingular,
    box: { x1: number; y1: number; w: number; h: number }
  ): RenderEdgeShape[] {
    const markups = this.backgroundMarkup(node);
    if (!markups.length) return [];

    // Each image is placed and sized on its own. A complex's body is the width
    // of the node and overhangs it by 8px; the drug marker beside a set's name
    // is 22 by 24 at a fixed offset. Stretching every image over the whole box
    // drew that marker across the entire glyph.
    const positionsX = this.styleList(node, 'background-position-x');
    const positionsY = this.styleList(node, 'background-position-y');
    const widths = this.styleList(node, 'background-width');
    const heights = this.styleList(node, 'background-height');

    const shapes: RenderEdgeShape[] = [];
    markups.forEach((markup, at) => {
      const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
      const root = parsed.documentElement;
      if (root.nodeName === 'parsererror') return;

      const width = parseFloat(root.getAttribute('width') ?? '0');
      const height = parseFloat(root.getAttribute('height') ?? '0');
      if (!(width > 0 && height > 0)) return;

      const drawnWidth = this.measure(widths[at], box.w) ?? box.w;
      const drawnHeight = this.measure(heights[at], box.h) ?? box.h;
      const offsetX = this.measure(positionsX[at], box.w) ?? 0;
      const offsetY = this.measure(positionsY[at], box.h) ?? 0;
      const scaleX = drawnWidth / width;
      const scaleY = drawnHeight / height;
      const originX = box.x1 + offsetX;
      const originY = box.y1 + offsetY;

      for (const [index, element] of this.drawableElements(root).entries()) {
        const fill = this.colour(element.fill, '1');
        const stroke = this.colour(element.stroke, '1');
        // Nothing to draw is nothing to export.
        if (!fill && !stroke) continue;

        const points = this.flatten(element.geometry);
        if (points.length < 3) continue;

        const scale = this.transformScale(element.geometry);
        const place = (point: { x: number; y: number }) => ({
          x: originX + point.x * scale * scaleX,
          y: originY + point.y * scale * scaleY,
        });
        // The stroke is part of these glyphs rather than an outline on them:
        // the style fattens and rounds a corner by stroking the fill's own
        // colour over it.
        const strokeWidth = element.strokeWidth * Math.min(scaleX, scaleY);
        const common = {
          kind: 'edge' as const,
          name: `${String(node.data('displayName') ?? node.id())} body`,
          stroke,
          strokeWidth,
          dashed: false,
        };

        if (!element.mask) {
          shapes.push({
            ...common,
            id: `${node.id()}-glyph-${at}-${index}`,
            points: points.map(place),
            closed: true,
            fill,
          });
          continue;
        }

        // Masked: only the spans the mask reveals, and each is an open run
        // rather than a closed shape -- a brace is a piece of an outline.
        const spans = this.maskSpans(element.mask);
        spans.forEach(([from, to], span) => {
          const runs = this.clipRuns(points, {
            x1: from / scale,
            y1: 0,
            x2: to / scale,
            y2: height / scale,
          });
          runs.forEach((run, at2) => {
            if (run.length < 2) return;
            shapes.push({
              ...common,
              id: `${node.id()}-glyph-${at}-${index}-${span}-${at2}`,
              points: run.map(place),
              closed: false,
              fill: null,
            });
          });
        });
      }
    });
    return shapes;
  }

  /**
   * A polyline with the points a straight run does not need taken out.
   *
   * Ramer-Douglas-Peucker: keep the point furthest from the chord if it is
   * further than the tolerance, and recurse. An octagon walked at two units a
   * step comes back as its eight corners; a set's curly edge keeps enough
   * points to stay curved. Tolerance is in the glyph's own units, which are
   * roughly diagram pixels.
   */
  private simplify(
    points: { x: number; y: number }[],
    tolerance: number
  ): { x: number; y: number }[] {
    if (points.length < 3) return points;

    const keep = new Array<boolean>(points.length).fill(false);
    keep[0] = true;
    keep[points.length - 1] = true;

    const stack: [number, number][] = [[0, points.length - 1]];
    for (let next = stack.pop(); next; next = stack.pop()) {
      const [from, to] = next;
      if (to - from < 2) continue;

      const a = points[from];
      const b = points[to];
      // In range: both are indexes of points, from the stack.
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const span = Math.hypot(dx, dy);

      let worst = -1;
      let at = -1;
      for (let index = from + 1; index < to; index++) {
        const point = points[index];
        if (!point) continue;
        // Distance to the chord, or to its endpoint when the chord is a point.
        const distance =
          span === 0
            ? Math.hypot(point.x - a.x, point.y - a.y)
            : Math.abs(dy * (point.x - a.x) - dx * (point.y - a.y)) / span;
        if (distance > worst) {
          worst = distance;
          at = index;
        }
      }

      if (worst > tolerance && at > 0) {
        keep[at] = true;
        stack.push([from, at], [at, to]);
      }
    }

    return points.filter((_, index) => keep[index]);
  }

  /**
   * A background property's per-image values.
   *
   * Cytoscape returns these as one space-separated string, in the same order as
   * the images: `background-position-x: "-8px -8px 20px"` for a set's three.
   */
  private styleList(node: cytoscape.NodeSingular, property: string): string[] {
    return String(node.style(property) ?? '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  }

  /** A background length: pixels, or a percentage of the node's own size. */
  private measure(value: string | undefined, basis: number): number | null {
    if (!value) return null;
    if (value.endsWith('%')) {
      const percent = parseFloat(value);
      return Number.isFinite(percent) ? (percent / 100) * basis : null;
    }
    const pixels = parseFloat(value);
    return Number.isFinite(pixels) ? pixels : null;
  }

  /**
   * A uniform `scale()` from an element's transform, or 1.
   *
   * The drug marker is drawn at half size and scaled up in CSS, which
   * `getPointAtLength` does not apply -- it reports the path's own geometry.
   */
  private transformScale(element: Element): number {
    const transform = element.getAttribute('transform') ?? element.getAttribute('style') ?? '';
    const scale = /scale\(\s*([\d.]+)/.exec(transform);
    const value = parseFloat(scale?.[1] ?? '1');
    return Number.isFinite(value) && value > 0 ? value : 1;
  }

  /**
   * A node's background images, as SVG markup; rasters and URLs are skipped.
   *
   * Cytoscape hands several images back as **one** space-separated string
   * rather than as an array -- a complex carries two in 1800 characters -- so
   * they have to be split apart before any of them will parse.
   */
  private backgroundMarkup(node: cytoscape.NodeSingular): string[] {
    const style: unknown = node.style('background-image');
    const values = (Array.isArray(style) ? style : [style]).flatMap((value) =>
      String(value ?? '').split(/\s+(?=data:)/)
    );
    return values
      .map((value) => value.trim())
      .filter((value) => value.startsWith('data:image/svg+xml'))
      .map((value) => {
        const comma = value.indexOf(',');
        const body = value.slice(comma + 1);
        try {
          return value.slice(0, comma).includes(';base64') ? atob(body) : decodeURIComponent(body);
        } catch {
          return '';
        }
      })
      .filter(Boolean);
  }

  /**
   * The elements of a glyph that are actually drawn, with their paint.
   *
   * `<defs>`, `<clipPath>` and `<mask>` hold definitions, not content. Reading
   * every `path` and `rect` in the document drew a set's mask -- a white
   * rectangle and a black one -- onto the slide as two shapes, and pulled the
   * bare `<use>` inside its clipPath out as a shape with no paint at all: 40 of
   * those on one diagram.
   *
   * `<use href="#id">` is how these glyphs are written -- the shape in `<defs>`
   * and the paint on the reference -- so the reference is resolved here and its
   * own paint wins, which is what a browser does with it.
   */
  private drawableElements(root: Element): {
    geometry: SVGGraphicsElement;
    fill: string | null;
    stroke: string | null;
    strokeWidth: number;
    mask: Element | null;
  }[] {
    const out: {
      geometry: SVGGraphicsElement;
      fill: string | null;
      stroke: string | null;
      strokeWidth: number;
      mask: Element | null;
    }[] = [];

    const maskOf = (element: Element) => {
      const reference = /url\(#([^)]+)\)/.exec(element.getAttribute('mask') ?? '');
      return reference ? root.querySelector(`mask[id="${reference[1]}"]`) : null;
    };

    for (const element of Array.from(
      root.querySelectorAll('use, path, rect, polygon, circle, ellipse')
    )) {
      // Definitions are not content.
      if (element.closest('defs, clipPath, mask, pattern, symbol, marker')) continue;

      if (element.nodeName === 'use') {
        const href = element.getAttribute('href') ?? element.getAttribute('xlink:href') ?? '';
        const target = href.startsWith('#') ? root.querySelector(href) : null;
        if (!target) continue;
        out.push({
          geometry: target as SVGGraphicsElement,
          fill: element.getAttribute('fill') ?? target.getAttribute('fill'),
          stroke: element.getAttribute('stroke') ?? target.getAttribute('stroke'),
          strokeWidth: parseFloat(
            element.getAttribute('stroke-width') ?? target.getAttribute('stroke-width') ?? '0'
          ),
          mask: maskOf(element),
        });
        continue;
      }

      out.push({
        geometry: element as SVGGraphicsElement,
        fill: element.getAttribute('fill'),
        stroke: element.getAttribute('stroke'),
        strokeWidth: parseFloat(element.getAttribute('stroke-width') ?? '0'),
        mask: maskOf(element),
      });
    }
    return out;
  }

  /**
   * What a mask leaves visible, as spans across the glyph's width.
   *
   * A set's braces are drawn by stroking its whole outline and masking all but
   * the two ends, so honouring the mask is the difference between a brace at
   * each end and a white line all the way round. The style writes these as
   * axis-aligned rectangles, white to show and black to hide; anything else
   * returns nothing and the element it belongs to is left out rather than drawn
   * in the wrong place.
   */
  private maskSpans(mask: Element): [number, number][] {
    const rects = Array.from(mask.querySelectorAll('rect'));
    if (!rects.length) return [];

    let spans: [number, number][] = [];
    for (const rect of rects) {
      const from = parseFloat(rect.getAttribute('x') ?? '0');
      const to = from + parseFloat(rect.getAttribute('width') ?? '0');
      const paint = (rect.getAttribute('fill') ?? '').trim().toLowerCase();
      const shows = paint === 'white' || paint === '#fff' || paint === '#ffffff';
      const hides = paint === 'black' || paint === '#000' || paint === '#000000';

      if (shows) spans.push([from, to]);
      else if (hides) {
        spans = spans.flatMap(([start, end]) => {
          if (to <= start || from >= end) return [[start, end] as [number, number]];
          const kept: [number, number][] = [];
          if (from > start) kept.push([start, Math.min(from, end)]);
          if (to < end) kept.push([Math.max(to, start), end]);
          return kept;
        });
      } else return [];
    }
    return spans.filter(([start, end]) => end - start > 0.01).length ? spans : [];
  }

  /**
   * A path walked into points, using the browser's own geometry.
   *
   * The alternative is parsing `d` by hand, and these paths carry elliptical
   * arcs -- a set's curly edge is six of them. `getPointAtLength` is exact and
   * already here. The element has to be in the document to measure, so it is
   * put in a hidden host and taken out again.
   */
  private flatten(element: SVGGraphicsElement): { x: number; y: number }[] {
    const host = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    host.setAttribute('width', '0');
    host.setAttribute('height', '0');
    host.style.position = 'absolute';
    host.style.visibility = 'hidden';
    const clone = element.cloneNode(true) as SVGGraphicsElement;
    host.appendChild(clone);
    document.body.appendChild(host);

    try {
      const measurable = clone as SVGGraphicsElement & {
        getTotalLength?: () => number;
        getPointAtLength?: (at: number) => DOMPoint;
      };
      if (!measurable.getTotalLength || !measurable.getPointAtLength) return [];

      const total = measurable.getTotalLength();
      if (!(total > 0)) return [];
      // Sample densely, then drop what the straight runs do not need. Walking
      // an octagon at this rate gives 160 points for eight corners, and 229
      // glyphs of that put 37,000 points on the slide.
      const steps = Math.max(8, Math.min(200, Math.ceil(total / 2)));
      const points: { x: number; y: number }[] = [];
      for (let step = 0; step <= steps; step++) {
        const point = measurable.getPointAtLength((total * step) / steps);
        points.push({ x: point.x, y: point.y });
      }
      return this.simplify(points, 0.4);
    } catch {
      return [];
    } finally {
      host.remove();
    }
  }

  /**
   * A style's colour, with its opacity folded in.
   *
   * The opacity is not a detail: this diagram fills its compartments at 6% and
   * draws 206 of its borders at 14%, so dropping it painted a compartment as a
   * solid orange slab over everything inside it. Fully opaque colours stay six
   * digits, so the common case reads the same as it did.
   */
  private colour(value: unknown, opacity: unknown): ShapeColour {
    const given = String(opacity ?? '');
    const alpha = given === '' ? 1 : this.pixels(given);
    if (alpha <= 0) return null;

    const text = String(value ?? '').trim();
    const withAlpha = (channels: number[], own = 1) => {
      const combined = Math.max(0, Math.min(1, alpha * own));
      if (combined <= 0) return null;
      const hex = channels
        .map((channel) =>
          Math.max(0, Math.min(255, Math.round(channel)))
            .toString(16)
            .padStart(2, '0')
        )
        .join('');
      // Six digits when opaque, eight when not: an exporter that only knows
      // about six still reads the colour right.
      return combined >= 1
        ? hex
        : hex +
            Math.round(combined * 255)
              .toString(16)
              .padStart(2, '0');
    };

    const rgb = /^rgba?\(([^)]+)\)$/.exec(text);
    if (rgb) {
      const parts = (rgb[1] ?? '').split(/[,\s/]+/).map((part) => parseFloat(part));
      if (parts.length >= 3 && parts.slice(0, 3).every((part) => Number.isFinite(part))) {
        const own = parts.length > 3 && Number.isFinite(parts[3]) ? parts[3] : 1;
        return withAlpha(parts.slice(0, 3), own);
      }
    }
    const hex = /^#?([0-9a-f]{6})$/i.exec(text);
    if (hex?.[1]) {
      const digits = hex[1];
      return withAlpha([0, 2, 4].map((at) => parseInt(digits.slice(at, at + 2), 16)));
    }
    const short = /^#?([0-9a-f]{3})$/i.exec(text);
    if (short?.[1]) {
      return withAlpha([...short[1]].map((digit) => parseInt(digit + digit, 16)));
    }
    return null;
  }

  /**
   * Every shape cut down to the framed region, in one place.
   *
   * Framing used to be applied by each producer as it built its shapes, and
   * that did not hold: every shape type added afterwards bypassed it. An
   * arrowhead could protrude past the frame -- two of five sampled reactions
   * did -- and a glyph body was scaled into its *clipped* box rather than cut,
   * so a complex half in view arrived as a whole octagon squashed into a 20px
   * sliver. Clipping the finished list means a new kind of shape cannot forget.
   *
   * A closed shape stays closed: a filled glyph cut by the frame is clipped as
   * a polygon, so it keeps its fill and gains an edge along the frame, rather
   * than falling open and losing it.
   */
  private clipToExtent(
    extent: { x1: number; y1: number; x2: number; y2: number } | null,
    shapes: (RenderNodeShape | RenderEdgeShape)[]
  ): (RenderNodeShape | RenderEdgeShape)[] {
    if (!extent) return shapes;

    const out: (RenderNodeShape | RenderEdgeShape)[] = [];
    for (const shape of shapes) {
      if (shape.kind === 'node') {
        const x1 = Math.max(shape.x, extent.x1);
        const y1 = Math.max(shape.y, extent.y1);
        const x2 = Math.min(shape.x + shape.w, extent.x2);
        const y2 = Math.min(shape.y + shape.h, extent.y2);
        if (x2 - x1 <= 0 || y2 - y1 <= 0) continue;
        out.push({ ...shape, x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
        continue;
      }

      if (shape.closed) {
        const polygon = this.clipPolygon(shape.points, extent);
        if (polygon.length >= 3) out.push({ ...shape, points: polygon });
        continue;
      }

      const runs = this.clipRuns(shape.points, extent);
      runs.forEach((run, at) => {
        if (run.length < 2) return;
        out.push({ ...shape, id: at === 0 ? shape.id : `${shape.id}-${at}`, points: run });
      });
    }
    return out;
  }

  /**
   * A polygon cut to a rectangle -- Sutherland-Hodgman, one side at a time.
   *
   * The rectangle is convex, so clipping against its four sides in turn is
   * exact and cannot leave the polygon self-intersecting.
   */
  private clipPolygon(
    points: { x: number; y: number }[],
    box: { x1: number; y1: number; x2: number; y2: number }
  ): { x: number; y: number }[] {
    const atX = (a: { x: number; y: number }, b: { x: number; y: number }, x: number) => ({
      x,
      y: a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x || Number.EPSILON),
    });
    const atY = (a: { x: number; y: number }, b: { x: number; y: number }, y: number) => ({
      x: a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y || Number.EPSILON),
      y,
    });

    const sides: [
      (point: { x: number; y: number }) => boolean,
      (a: { x: number; y: number }, b: { x: number; y: number }) => { x: number; y: number },
    ][] = [
      [(point) => point.x >= box.x1, (a, b) => atX(a, b, box.x1)],
      [(point) => point.x <= box.x2, (a, b) => atX(a, b, box.x2)],
      [(point) => point.y >= box.y1, (a, b) => atY(a, b, box.y1)],
      [(point) => point.y <= box.y2, (a, b) => atY(a, b, box.y2)],
    ];

    let polygon = points;
    for (const [inside, cut] of sides) {
      if (polygon.length < 3) return [];
      const next: { x: number; y: number }[] = [];
      for (let index = 0; index < polygon.length; index++) {
        const current = polygon[index];
        const previous = polygon[(index + polygon.length - 1) % polygon.length];
        // In range: both indexes are taken within the polygon's length.
        if (!current || !previous) continue;
        const currentIn = inside(current);
        const previousIn = inside(previous);
        if (currentIn) {
          if (!previousIn) next.push(cut(previous, current));
          next.push(current);
        } else if (previousIn) {
          next.push(cut(previous, current));
        }
      }
      polygon = next;
    }
    return polygon;
  }

  /**
   * A polyline cut down to a rectangle, as the runs that survive.
   *
   * Liang-Barsky per segment. A connector crossing the frame twice comes back
   * as two runs rather than one line joining them through the middle, which is
   * what naive clipping to the endpoints would draw.
   */
  private clipRuns(
    points: { x: number; y: number }[],
    box: { x1: number; y1: number; x2: number; y2: number }
  ): { x: number; y: number }[][] {
    const runs: { x: number; y: number }[][] = [];
    let run: { x: number; y: number }[] = [];

    const near = (a: { x: number; y: number }, b: { x: number; y: number }) =>
      Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01;

    for (let at = 0; at < points.length - 1; at++) {
      const from = points[at];
      const to = points[at + 1];
      if (!from || !to) continue;
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      let enter = 0;
      let leave = 1;
      let inside = true;

      const edges: [p: number, q: number][] = [
        [-dx, from.x - box.x1],
        [dx, box.x2 - from.x],
        [-dy, from.y - box.y1],
        [dy, box.y2 - from.y],
      ];
      for (const [p, q] of edges) {
        if (p === 0) {
          // Parallel to this edge: outside it means the whole segment is out.
          if (q < 0) {
            inside = false;
            break;
          }
          continue;
        }
        const at2 = q / p;
        if (p < 0) enter = Math.max(enter, at2);
        else leave = Math.min(leave, at2);
      }
      if (!inside || enter > leave) {
        if (run.length > 1) runs.push(run);
        run = [];
        continue;
      }

      const start = { x: from.x + dx * enter, y: from.y + dy * enter };
      const end = { x: from.x + dx * leave, y: from.y + dy * leave };
      const last = run.at(-1);
      if (!last) run.push(start);
      else if (!near(last, start)) {
        if (run.length > 1) runs.push(run);
        run = [start];
      }
      run.push(end);
      // A segment that left the box ends the run.
      if (leave < 1) {
        runs.push(run);
        run = [];
      }
    }

    if (run.length > 1) runs.push(run);
    return runs;
  }

  /**
   * The mark at the target end of a connector, as geometry.
   *
   * The diagram uses four, and three of them mean something a triangle does
   * not: catalysis is a hollow circle, positive regulation a hollow triangle,
   * and negative regulation a bar across the line. Exporting them all as a
   * filled triangle drew inhibition as activation, which is a figure that says
   * the opposite of what the pathway does.
   *
   * Built here rather than in the exporter because it is diagram geometry --
   * where the line ends, which way it points -- and because OOXML's own line
   * ends cannot express a bar, a hollow head, or a colour of their own.
   */
  private arrowhead(
    edge: cytoscape.EdgeSingular,
    points: { x: number; y: number }[],
    width: number
  ): (RenderNodeShape | RenderEdgeShape)[] {
    const shape = String(edge.style('target-arrow-shape') ?? 'none');
    if (shape === 'none' || points.length < 2) return [];

    const colour = this.colour(edge.style('target-arrow-color'), edge.style('opacity'));
    if (!colour) return [];

    const hollow = String(edge.style('target-arrow-fill') ?? 'filled') === 'hollow';
    // Cytoscape scales an arrow by the line's width; measured against the
    // exported SVG, a 4px connector carries a 16px head.
    const scale = this.pixels(edge.style('arrow-scale')) || 1;
    const size = Math.max(6, width * 4 * scale);

    const tip = points.at(-1);
    const from = points.at(-2);
    // Two points at least: checked on entry.
    if (!tip || !from) return [];
    const run = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
    // Along the line, and across it.
    const ax = (tip.x - from.x) / run;
    const ay = (tip.y - from.y) / run;
    const cx = -ay;
    const cy = ax;

    const name = `${String(edge.data('schemaClass') ?? 'connector')} ${shape}`;
    const id = `${edge.id()}-arrow`;

    if (shape === 'tee') {
      // A bar across the line's end. Its thickness is the line's, not the
      // head's, or inhibition on a hairline connector becomes a black square.
      return [
        {
          kind: 'edge',
          id,
          name,
          points: [
            { x: tip.x + cx * (size / 2), y: tip.y + cy * (size / 2) },
            { x: tip.x - cx * (size / 2), y: tip.y - cy * (size / 2) },
          ],
          stroke: colour,
          strokeWidth: Math.max(width, size / 4),
          closed: false,
          fill: null,
          dashed: false,
        },
      ];
    }

    if (shape === 'circle') {
      // Centred where the line stops, which is how cytoscape seats it.
      return [
        {
          kind: 'node',
          id,
          name,
          x: tip.x - ax * (size / 2) - size / 2,
          y: tip.y - ay * (size / 2) - size / 2,
          w: size,
          h: size,
          geom: 'ellipse',
          fill: hollow ? null : colour,
          stroke: colour,
          strokeWidth: hollow ? Math.max(1, width) : 0,
          label: '',
          fontSize: 0,
          fontColor: null,
          bold: false,
          dashed: false,
        },
      ];
    }

    // Everything else is a triangle: the tip on the line's end, the base back
    // along it. `stealth`, `diamond` and the rest do not occur in this diagram,
    // and a triangle is the honest approximation if one ever does.
    const base = { x: tip.x - ax * size, y: tip.y - ay * size };
    return [
      {
        kind: 'edge',
        id,
        name,
        points: [
          { x: tip.x, y: tip.y },
          { x: base.x + cx * (size / 2), y: base.y + cy * (size / 2) },
          { x: base.x - cx * (size / 2), y: base.y - cy * (size / 2) },
        ],
        stroke: colour,
        strokeWidth: hollow ? Math.max(1, width) : 0,
        closed: true,
        fill: hollow ? null : colour,
        dashed: false,
      },
    ];
  }

  /**
   * The band the diagram draws behind a glyph, if it draws one.
   *
   * This is how a pathway shows which sub-pathway an event belongs to: the
   * style puts a thick, semi-transparent underlay in the sub-pathway's colour
   * behind the event's glyph and its connectors. It is not the glyph's own
   * colour, so reading `line-color` alone lost every tint -- this diagram draws
   * 216 of them, and they are the most visible thing on it after the glyphs.
   */
  private underlay(element: cytoscape.NodeSingular | cytoscape.EdgeSingular): {
    colour: ShapeColour;
    padding: number;
  } | null {
    const colour = this.colour(element.style('underlay-color'), element.style('underlay-opacity'));
    if (!colour) return null;
    return { colour, padding: Math.max(0, this.pixels(element.style('underlay-padding'))) };
  }

  /** Whether a style draws a broken line; the diagram uses one dash pattern. */
  private dashed(value: unknown): boolean {
    return /dash|dot/i.test(String(value ?? ''));
  }

  /** Whatever bend points an edge carries, in whichever form it stores them. */
  private bendPoints(edge: cytoscape.EdgeSingular): { x: number; y: number }[] {
    const candidate = edge as unknown as {
      segmentPoints?: () => { x: number; y: number }[];
      controlPoints?: () => { x: number; y: number }[];
    };
    const points = candidate.segmentPoints?.() ?? candidate.controlPoints?.() ?? [];
    return Array.isArray(points) ? points.filter((point) => Number.isFinite(point.x)) : [];
  }

  private exportSvg(): string | Promise<string> {
    // full:true either way: the reaction's layout is the figure, so there is
    // nothing to frame and nothing outside it to leave out.
    const reaction = this.reaction()?.core();
    if (reaction) return reaction.svg({ full: true });

    if (this.diagram()) {
      const { instances } = this.exportableInstances();
      const [instance] = instances;
      if (!instance) throw new Error('no diagram to export');
      // One instance here by construction: this page never opens the
      // comparison view.
      //
      // full:false exports what the viewport shows, which is the point when the
      // viewport has been framed on one event.
      const framed = this.frameSelection(instance);
      return instance.svg({ full: !framed });
    }

    // Through the illustration's own service, which knows that its styling has
    // to be inlined and its size written down before the markup stands alone.
    const svg = this.illustration();
    if (svg) return this.ehldService.svgMarkup(svg).markup;

    // The genome-wide view draws to a canvas via FoamTree, so it has its own
    // exporter rather than going through cytoscape. It matters here because
    // Reacfoam is what replaced the old fireworks view, which is not being
    // reimplemented.
    //
    // That exporter hands back a blob URL rather than markup -- the download
    // button feeds it straight to an anchor -- so read the blob to get the SVG
    // itself, and release it afterwards.
    const reacfoam = this.reacfoam();
    if (reacfoam) {
      return this.reacfoamExporter
        .exportReacfoam(reacfoam, defaultDownloadOptions)
        .then(async (url) => {
          try {
            return await (await fetch(url)).text();
          } finally {
            URL.revokeObjectURL(url);
          }
        });
    }

    throw new Error('nothing on this page can export SVG');
  }

  /**
   * The size `exportRaster` draws at scale 1, read the way each view sizes its
   * picture: a cytoscape view's elements' box (the viewport's, when the export
   * is framed on a selection) times the pixel ratio cytoscape multiplies by; an
   * illustration's rendered box; the genome-wide view's box (its `pixelRatio` is the
   * scale alone). Null for a view
   * that cannot export a picture.
   */
  private rasterSize(): { width: number; height: number } | null {
    const ratio = window.devicePixelRatio || 1;
    const boxOf = (cy: cytoscape.Core, full: boolean) => {
      if (!full) return { width: cy.width() * ratio, height: cy.height() * ratio };
      const box = cy.elements().boundingBox();
      return { width: Math.ceil(box.w) * ratio, height: Math.ceil(box.h) * ratio };
    };

    const reaction = this.reaction()?.core();
    if (reaction) return boxOf(reaction, true);

    const { instances } = this.exportableInstances();
    const [instance] = instances;
    if (instance) return boxOf(instance, !this.frameSelection(instance));

    const svg = this.illustration();
    if (svg) {
      const { width, height } = svg.getBoundingClientRect();
      return { width: Math.round(width), height: Math.round(height) };
    }

    const reacfoam = this.reacfoam();
    if (reacfoam) {
      const tree = untracked(reacfoam.foamTree);
      const dataObject = tree?.get('dataObject');
      const geometry = dataObject ? tree?.get('geometry', dataObject) : undefined;
      if (geometry?.boxWidth && geometry.boxHeight) {
        return { width: geometry.boxWidth, height: geometry.boxHeight };
      }
    }
    return null;
  }

  /**
   * The drawn view as a raster data URL.
   *
   * PNG keeps a transparent background, so a figure can sit on any page. JPEG
   * has no alpha channel at all, and a transparent background composites to
   * **black** rather than to nothing -- so it gets white, the same choice
   * `EhldService.downloadImage` already makes for the in-page download.
   */
  private async exportRaster(scale: number, type: 'png' | 'jpeg'): Promise<string> {
    const jpeg = type === 'jpeg';
    const bg = jpeg ? '#ffffff' : 'transparent';

    // Never `cy.jpg()`. cytoscape-layers replaces png/jpg/jpeg on an instance
    // that has a custom layer -- which every diagram here does -- and its jpg()
    // ends with `output(o, this.toCanvas(o), 'image/png')`. The file came out
    // named .jpeg and containing PNG bytes. `diagram.component.ts` found this
    // and works around it the same way: take the canvas the layers compose, so
    // nothing is lost from the picture, and encode that.
    const asJpeg = (canvas: HTMLCanvasElement) => canvas.toDataURL('image/jpeg', 0.9);

    // A reaction's own layout: its picture on white, encoded here, for the
    // reason above -- its jpg() writes PNG too. It used to be encoded only
    // through the diagram, which the reaction view does not have, so its .jpeg
    // was a PNG with a transparent background (spec 006 research D24).
    const reaction = this.reaction()?.core();
    if (reaction) {
      const png = reaction.png({ full: true, scale, bg });
      return jpeg ? asJpeg(await canvasOf(png)) : png;
    }

    const { diagram, instances } = this.exportableInstances();
    const [instance] = instances;
    if (instance) {
      const framed = this.frameSelection(instance);
      if (jpeg && diagram) {
        return asJpeg(diagram.exportCanvas(instance, { full: !framed, scale, bg }));
      }
      return instance.png({ full: !framed, scale, bg });
    }

    // An illustration has no cytoscape instance to ask, so it goes through the
    // same rasteriser the animation frames use. Without this a .png of any
    // illustrated pathway was a 500 -- and illustrations are the top-level
    // pathways, so it was the ones a report is most likely to want.
    const svg = this.illustration();
    if (svg) {
      const canvas = await this.ehldService.rasterise(svg, scale, jpeg ? '#ffffff' : undefined);
      return canvas.toDataURL(jpeg ? 'image/jpeg' : 'image/png', 1.0);
    }

    // The genome-wide view draws to a canvas through FoamTree, which exports
    // its own image -- as the page's own download does (ReacfoamComponent's
    // exportRaster). Without this, a .png or .jpeg of a species overview was a
    // 500, though its .svg worked.
    const tree = untracked(() => this.reacfoam()?.foamTree());
    if (tree) {
      return tree.get('imageData', {
        format: jpeg ? 'image/jpeg' : 'image/png',
        pixelRatio: scale,
        ...(jpeg ? { quality: 0.9, backgroundColor: '#ffffff' } : {}),
      });
    }

    throw new Error(`this view cannot export ${type.toUpperCase()} yet`);
  }
}
