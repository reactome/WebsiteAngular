import {
  Component,
  computed,
  effect,
  inject,
  signal,
  Signal,
  untracked,
  WritableSignal,
} from '@angular/core';
import { UrlStateService } from '../../../services/url-state.service';
import { DataStateService } from '../../../services/data-state.service';
import { isPathway } from '../../../services/utils';
import { AnalysisService } from '../../../services/analysis.service';
import {
  ANALYSIS_SERVICE,
  CONTENT_SERVICE,
  DOWNLOAD,
  RENDER_SERVICE,
} from '../../../../environments/environment';
import { MatTooltip } from '@angular/material/tooltip';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { EhldService } from '../../../services/ehld.service';
import {
  DownloadFormat,
  type DownloadOptions,
  DownloadService,
  DownloadTarget,
  includeSubpathways,
} from '../../../services/download.service';
import { DownloadButtonComponent, Icon } from './download-button/download-button.component';
import { ReportDownloadComponent } from './report-download/report-download.component';
import { MatDialog } from '@angular/material/dialog';
import { AnimatedDownloadFormComponent } from './animated-download-form/animated-download-form.component';
import { MatCheckbox } from '@angular/material/checkbox';
import { FormsModule } from '@angular/forms';
import { analysisReportUrl } from './analysis-report-url';
import { pathwayCsvUrl } from './pathway-csv-url';
import { gocamModelUrl, isApproved, lineagesToJudge } from './gocam';
import { HttpClient } from '@angular/common/http';
import { rxResource } from '@angular/core/rxjs-interop';
import { catchError, map, of } from 'rxjs';

/**
 * An analysis token in its raw form.
 *
 * Tokens come back from the analysis service percent-encoded, but not always --
 * a token read from a URL the user pasted may already be decoded. Decoding a
 * decoded token is a no-op for the characters a token contains, and a stray `%`
 * that is not an escape would throw rather than return, so fall back to what
 * came in.
 */
function decodeToken(token: string) {
  try {
    return decodeURIComponent(token);
  } catch {
    return token;
  }
}

type PathwayItem = {
  name: string;
  url: Signal<string>;
  fileName?: Signal<string> | undefined;
  icon?: Icon;
  /** Shown only once this is true; without it, always. */
  ready?: Signal<boolean>;
  tooltip?: Signal<string>;
};

type AnaLysisItem = {
  title: string;
  description?: string;
  url: Signal<string>;
  icon: Icon;
  isShown: Signal<boolean>;
  /** The analysis report: made and followed on the page (spec 031), not a link to a file. */
  report?: boolean;
};

type DiagramItem = {
  format: DownloadFormat;
  icon?: Icon;
  url?: Signal<string>;
  method?: () => void;
  hasEHLD?: Signal<boolean>;
  download?: boolean;
};

@Component({
  selector: 'cr-download-tab',
  imports: [
    MatTooltip,
    MatProgressSpinner,
    DownloadButtonComponent,
    ReportDownloadComponent,
    MatCheckbox,
    FormsModule,
  ],
  templateUrl: './download-tab.component.html',
  styleUrl: './download-tab.component.scss',
})
export class DownloadTabComponent {
  private state: UrlStateService = inject(UrlStateService);
  private dataState: DataStateService = inject(DataStateService);
  public analysis: AnalysisService = inject(AnalysisService);
  private download: DownloadService = inject(DownloadService);
  private http = inject(HttpClient);

  /**
   * Why the last figure did not download, if it did not.
   *
   * A figure made in the browser can fail for a reason worth reading -- one
   * illustration cannot be rasterised at all -- and until this was here the
   * button simply did nothing and said so only to the console.
   */
  readonly downloadFailure = this.download.failure;

  constructor() {
    // A reason given for one pathway's figure says nothing about the next one.
    effect(() => {
      this.finalEventId();
      untracked(() => this.download.failure.set(null));
    });
  }

  /** Whether this figure is the one being made in the page just now. */
  isWorking(target: DownloadTarget, format: DownloadFormat, animated = false) {
    const working = this.download.working();
    return working?.target === target && working.format === format && working.animated === animated;
  }
  protected readonly includeSubpathways = includeSubpathways;
  protected readonly DownloadTarget = DownloadTarget;
  protected readonly DownloadFormat = DownloadFormat;
  public ehld: EhldService = inject(EhldService);
  private dialog: MatDialog = inject(MatDialog);

  readonly newtUrl = computed(() => {
    const reactomeUrl = new URL(
      `${CONTENT_SERVICE}/exporter/event/${this.finalEventId()}.sbgn&inferNestingOnLoad=true&mapColorScheme=opposed_red_blue&fitLabelsToNodes=true`,
      window.location.origin
    ).href;
    return `https://web.newteditor.org/?URL=${reactomeUrl}`;
  });
  pathwayId = this.state.pathwayId as WritableSignal<string>;
  selectedElement = this.dataState.selectedElement;

  readonly finalEventId = computed(() => {
    const pathwayId = this.pathwayId();
    const selected = this.selectedElement();
    if (pathwayId) return pathwayId;
    if (selected && isPathway(selected)) return selected.stId;
    return undefined;
  });

  readonly finalPathwayName = computed(() => {
    const pathway = this.dataState.currentPathway();
    const selected = this.selectedElement();
    if (pathway) return pathway.displayName;
    if (selected && isPathway(selected)) return selected.displayName;
    return undefined;
  });

  readonly hasResult = computed(() => !!this.analysis.result());
  readonly hasDetail = computed(() => this.dataState.hasDetail());
  readonly hasEHLD = computed(() => this.ehld.hasEHLD());

  readonly hasDownload = computed(() => {
    if (this.hasResult()) return true;
    return this.hasDetail();
  });

  readonly token = computed(() => this.analysis.result()?.summary.token);
  readonly currentAnalysisResource = computed(() => {
    return this.analysis.resourceFilterActive() ? this.analysis.resourceFilter() : 'TOTAL';
  });
  readonly hasGSAReports = computed(() => this.analysis.gsaReportsRequired());
  readonly gsaReports = computed(() => this.analysis.gsaReports());

  formats: DownloadFormat[] = Object.values(DownloadFormat) as DownloadFormat[];
  reacfoamFormats = [DownloadFormat.SVG, DownloadFormat.PNG, DownloadFormat.JPEG];

  readonly diagramItems = computed<DiagramItem[]>(() => {
    return this.hasEHLD() ? this.getDiagramItems(true) : this.getDiagramItems(false);
  });

  getDiagramItems(isEHLD: boolean) {
    // SVG used to be dropped for a cytoscape diagram because only the
    // server-side exporter could make one, and it only handles illustrations.
    // cy.svg() now produces it client side, so every format is on offer.
    const formats = isEHLD ? this.reacfoamFormats : this.formats;

    return formats.map((format) => {
      // An illustration is drawn in the page as inline SVG, so the browser can
      // always produce the file itself and does it better: `downloadImage`
      // rasterises at scale 3 against the render service's 2, and handles
      // JPEG's lack of an alpha channel. That path was already taken whenever
      // an analysis was running; the other branch sent an illustration with no
      // analysis to the content service instead.
      //
      // Which was a 404 for all 218 illustrated pathways on a box where
      // `download/current/ehld/` is empty -- the exporter reads those files
      // from disk and cannot draw anything without them. Asking the page, which
      // already has the illustration on screen, depends on nothing being
      // present anywhere.
      const isExportable = !isEHLD && [DownloadFormat.PPTX, DownloadFormat.GIF].includes(format);
      // server side
      if (isExportable) {
        return {
          format,
          // GIF and PowerPoint come from the render service, which drives the
          // site's own renderer. That is why a downloaded GIF used to look like
          // the old site and no longer does.
          url: signal(this.getRenderUrl(format)),
          icon: { id: 'image' },
          download: true,
        };
      }
      // client side
      return {
        format,
        icon: { id: 'image' },
        method: () => this.onDiagramDownload(format),
      };
    });
  }

  /**
   * The pathway whose GO-CAM model is offered (spec 039): a sub-pathway
   * selected in the diagram, or else the diagram's own. Most models are of
   * pathways with no diagram of their own (1,214 of release 99's 1,739), which
   * are only ever seen selected in their parent's.
   */
  private readonly gocamPathway = computed(() => {
    const selected = this.selectedElement();
    return selected && isPathway(selected) ? selected : this.dataState.currentPathway();
  });

  /**
   * The offered pathway's own ancestry, when it is not the diagram's own: a
   * box in the diagram may be another branch's (an interacting pathway), and
   * `?select=` may name any pathway (lineagesToJudge).
   */
  private readonly gocamOwnLineages = rxResource({
    params: () => {
      const id = this.gocamPathway()?.stId;
      return id && id !== this.dataState.currentPathway()?.stId ? id : undefined;
    },
    stream: ({ params: stId }) =>
      this.dataState.fetchAncestors(stId, []).pipe(map(({ lineages }) => ({ stId, lineages }))),
  });

  /** Its model's address, if its own branch is approved (spec 039). */
  private readonly gocamCandidate = computed(() => {
    const id = this.gocamPathway()?.stId;
    const diagramId = this.dataState.currentPathway()?.stId;
    if (!id || !diagramId || !this.pathwayId()) return undefined;
    const lineages = lineagesToJudge(
      id,
      { stId: diagramId, lineages: this.dataState.ancestorLineages() },
      this.gocamOwnLineages.hasValue() ? this.gocamOwnLineages.value() : undefined
    );
    if (!lineages || !isApproved(lineages)) return undefined;
    return gocamModelUrl(DOWNLOAD, id);
  });

  /**
   * The model's address once a HEAD for it has answered 200. The release
   * publishes no model for some pathways, so any other answer, or none, leaves
   * the option out rather than offering a broken link. It is asked beside the
   * other formats, which never wait for it.
   */
  private readonly gocamModel = rxResource({
    params: () => this.gocamCandidate(),
    stream: ({ params: url }) =>
      this.http.head(url, { observe: 'response' }).pipe(
        map((response) => (response.status === 200 ? url : undefined)),
        catchError(() => of(undefined))
      ),
  });

  pathwayItems: PathwayItem[] = [
    {
      name: 'SBML',
      url: computed(() => `${CONTENT_SERVICE}/exporter/event/${this.finalEventId()}.sbml`),
    },
    {
      name: 'SBGN',
      url: computed(() => `${CONTENT_SERVICE}/exporter/event/${this.finalEventId()}.sbgn`),
    },
    {
      // One BioPAX, Level 3: Level 2 has been superseded for years, and the
      // detail page's toolbar offers exactly this -- two panels disagreeing about
      // what the site exports is worse than either choice. The content service's
      // own export, by the event's stable id (spec 015 T054): its library reads
      // the graph, never the legacy RESTful service.
      name: 'BioPAX',
      url: computed(() => `${CONTENT_SERVICE}/exporter/event/${this.finalEventId()}.biopax`),
      fileName: computed(() => `${this.finalEventId()}.biopax`),
      ready: computed(() => this.finalEventId() !== undefined),
    },
    {
      name: 'PDF',
      url: computed(() => {
        const url = `${CONTENT_SERVICE}/exporter/document/event/${this.finalEventId()}.pdf`;
        const analysisUrl = `${CONTENT_SERVICE}/exporter/document/event/${this.finalEventId()}.pdf?token=${this.token()}`;
        return this.hasResult() ? analysisUrl : url;
      }),
    },
    {
      name: 'Newt',
      url: this.newtUrl,
      icon: { id: 'newt', svg: true },
    },
    {
      // Last, as it arrives last: nothing the reader may be about to click moves.
      name: 'GO-CAM',
      url: computed(() => this.gocamCandidate() ?? ''),
      // It can be a sub-pathway's, where the heading names the diagram's.
      tooltip: computed(() => `The GO-CAM model of "${this.gocamPathway()?.displayName}" (Turtle)`),
      // Compared with the address asked for now, so an answer for the pathway
      // open before never stands for this one.
      ready: computed(
        () => this.gocamModel.hasValue() && this.gocamModel.value() === this.gocamCandidate()
      ),
    },
  ];

  analysisItems: AnaLysisItem[] = [
    {
      title: 'CSV Result',
      description: 'Download the pathway analysis results in CSV format for selected resource',
      url: computed(() =>
        pathwayCsvUrl(ANALYSIS_SERVICE, this.token(), this.currentAnalysisResource())
      ),
      icon: { id: 'table' },
      isShown: computed(() => !this.analysis.isGSA()),
    },

    {
      title: 'JSON Result',
      description:
        'Download a compressed file containing the complete analysis results in JSON format fot all resources',
      url: computed(() => `${ANALYSIS_SERVICE}/download/${this.token()}/result.json.gz`),
      icon: { id: 'data_object' },
      isShown: signal(true),
    },

    {
      title: 'PDF Result',
      description:
        'Download a detailed report of the most significant pathways in PDF format: it is made on the server, and this page says how far it has got',
      // Made in the background by pdf-export (its spec 002), followed here
      // (spec 031): it used to open in a tab of its own that said nothing.
      report: true,
      url: computed(() =>
        analysisReportUrl(
          ANALYSIS_SERVICE,
          this.token(),
          this.state.speciesFilter(),
          this.analysis.result()?.summary.species
        )
      ),
      icon: { id: 'docs' },
      isShown: computed(() => !this.analysis.isGSA()),
    },

    {
      title: 'Identifier Mapping CSV',
      description:
        'Download the identifier mappings between the submitted data and the selected resource in CSV format',
      url: computed(
        () =>
          `${ANALYSIS_SERVICE}/download/${this.token()}/entities/found/${this.currentAnalysisResource()}/mapping.csv`
      ),
      icon: { id: 'table' },
      isShown: signal(true),
    },

    {
      title: 'Not Found Identifiers CSV',
      description:
        'Download a CSV file containing those identifiers from the submitted sample that we were not mapped',
      url: computed(
        () => `${ANALYSIS_SERVICE}/download/${this.token()}/entities/notfound/not_found.csv`
      ),
      icon: { id: 'table' },
      isShown: signal(true),
    },
  ];

  getGsaIcon(name: string): Icon | undefined {
    switch (name) {
      case 'MS Excel Report (xlsx)':
        return { id: 'table' };
      case 'PDF Report':
        return { id: 'docs' };
      case 'R Script':
        return { id: 'code_blocks' };
      default:
        return;
    }
  }

  getGsaLabel(name: string) {
    if (name === 'MS Excel Report (xlsx)') return 'Excel Report';
    return name;
  }

  /**
   * A figure from the render service.
   *
   * The analysis token travels with it, because that is what makes a GIF worth
   * having: one frame per sample of an expression analysis rather than a still.
   * So does the sub-pathway preference, so the checkbox above means the same
   * thing for a server-rendered file as for one the browser produces.
   */
  getRenderUrl(format: string) {
    const url = new URL(`${RENDER_SERVICE}/render/${this.pathwayId()}.${format}`);
    const token = this.token();
    // The analysis service hands the token back already percent-encoded
    // ("...%3D%3D"), and setSearchParam encodes it a second time, which produces
    // "...%253D%253D" -- a different token to anything downstream, and a
    // different cache entry. Decode first so it is encoded exactly once.
    if (token) url.searchParams.set('token', decodeToken(token));
    // Set only when turning them off, so the ordinary URL stays the short one
    // and the service's cache is not split by a parameter that says nothing.
    if (!includeSubpathways()) url.searchParams.set('subpathways', 'false');
    return url.toString();
  }

  onReacfoamDownload(format: DownloadFormat) {
    this.download.requestDownload(DownloadTarget.REACFOAM, format);
  }

  onReacfoamAnimatedDownload() {
    const matDialogRef = this.dialog.open<
      AnimatedDownloadFormComponent,
      undefined,
      DownloadOptions
    >(AnimatedDownloadFormComponent);
    matDialogRef.afterClosed().subscribe((options) => {
      if (options) {
        this.download.requestDownload(DownloadTarget.REACFOAM, DownloadFormat.SVG, options);
      }
    });
  }

  onEHLDAnimatedDownload() {
    const matDialogRef = this.dialog.open<
      AnimatedDownloadFormComponent,
      undefined,
      DownloadOptions
    >(AnimatedDownloadFormComponent);
    matDialogRef.afterClosed().subscribe((options) => {
      if (options) {
        this.download.requestDownload(DownloadTarget.DIAGRAM, DownloadFormat.SVG, options);
      }
    });
  }

  onDiagramDownload(format: DownloadFormat) {
    this.download.requestDownload(DownloadTarget.DIAGRAM, format);
  }
}
