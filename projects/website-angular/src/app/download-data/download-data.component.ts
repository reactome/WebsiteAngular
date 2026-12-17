import { PageHeaderComponent } from '../reactome-components/page-header/page-header.component';
import { RouterLink } from '@angular/router';
import {
  computed,
  Component,
  OnInit,
  inject,
  signal,
  PLATFORM_ID,
  OnDestroy,
  effect,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { PageLayoutComponent } from '../page-layout/page-layout.component';
import { StatsService } from '../../services/stats.service';
import { APP_CONFIG } from '../../config/config';
import { IS_CURATOR } from 'projects/pathway-browser/src/environments/environment';
import {
  contentsFor,
  SERVICE_CARDS,
  GRAPH_DB_DOWNLOADS,
  MYSQL_DOWNLOADS,
  MAPPING_DATABASES,
  MAPPING_CATEGORIES,
  PE_MAPPING_CATEGORIES,
  OTHER_MAPPINGS,
  PATHWAY_DOWNLOADS,
  DIAGRAM_DOWNLOADS,
  GENE_ONTOLOGY_DOWNLOADS,
  GOCAM_DOCUMENTATION,
  GOCAM_DOWNLOADS,
  SYSTEMS_BIOLOGY_DOWNLOADS,
  GENE_SET_DOWNLOADS,
  ONTOLOGY_DOWNLOADS,
  PPI_MITAB_DOWNLOADS,
  PPI_TAB_DOWNLOADS,
  FUNCTIONAL_INTERACTIONS,
  TEXTBOOK,
  INFO_PANELS,
  buildUrl,
  buildMappingUrl,
  inRelease,
} from './download-data.data';

@Component({
  selector: 'app-download-data',
  imports: [PageHeaderComponent, PageLayoutComponent, RouterLink],
  templateUrl: './download-data.component.html',
  styleUrl: './download-data.component.scss',
})
export class DownloadDataComponent implements OnInit, OnDestroy {
  private stats = inject(StatsService);
  private platformId = inject(PLATFORM_ID);

  // The curator badge names the database rather than claiming a release, since
  // the downloads it links to are release artefacts either way.
  readonly isCurator = IS_CURATOR;

  // What the badge shows. Separate from `version` because the curator site has
  // no release number to display, but still links to release artefacts.
  readonly versionLabel = this.stats.versionLabel;

  /**
   * The release these files belong to, followed reactively.
   *
   * It used to be read once in ngOnInit, before the content service had
   * answered, so every link on the page was built from the hardcoded fallback --
   * the whole catalogue pointed at the previous release. A computed keeps the
   * links in step with the answer whenever it lands.
   */
  readonly version = computed(() => this.stats.versionNow());
  readonly baseUrl = APP_CONFIG.downloadUrl;

  // Data
  readonly tocItems = computed(() => contentsFor(this.version()));
  readonly serviceCards = SERVICE_CARDS;
  readonly graphDbDownloads = GRAPH_DB_DOWNLOADS;
  readonly mysqlDownloads = MYSQL_DOWNLOADS;
  readonly mappingDatabases = MAPPING_DATABASES;
  readonly mappingCategories = MAPPING_CATEGORIES;
  readonly peMappingCategories = PE_MAPPING_CATEGORIES;
  readonly otherMappings = OTHER_MAPPINGS;
  readonly pathwayDownloads = PATHWAY_DOWNLOADS;
  // Only what the release being served publishes: the figure archive is new in
  // 99 and the PNG archive ends at 98.
  readonly diagramDownloads = computed(() =>
    DIAGRAM_DOWNLOADS.filter((item) => inRelease(item, this.version()))
  );
  readonly geneOntologyDownloads = GENE_ONTOLOGY_DOWNLOADS;
  readonly gocamDocumentation = GOCAM_DOCUMENTATION;
  readonly gocamDownloads = computed(() =>
    GOCAM_DOWNLOADS.filter((item) => inRelease(item, this.version()))
  );
  readonly systemsBiologyDownloads = SYSTEMS_BIOLOGY_DOWNLOADS;
  readonly geneSetDownloads = GENE_SET_DOWNLOADS;
  readonly ontologyDownloads = ONTOLOGY_DOWNLOADS;
  readonly ppiMitabDownloads = PPI_MITAB_DOWNLOADS;
  readonly ppiTabDownloads = PPI_TAB_DOWNLOADS;
  readonly functionalInteractions = FUNCTIONAL_INTERACTIONS;
  readonly textbook = TEXTBOOK;
  readonly infoPanels = INFO_PANELS;

  // Track expanded info panels
  expandedPanels: Record<string, boolean> = {};

  // Active TOC section
  // A signal because it is set from an IntersectionObserver, which Angular
  // cannot observe -- with zones off, a plain field would leave the table of
  // contents never highlighting the section being read.
  readonly activeTocId = signal('');

  private observer?: IntersectionObserver;

  ngOnInit() {
    // Angular ignores whatever ngOnInit returns, so an async one hides its own
    // failures; the page would just keep its default version and base URL.
    void this.load().catch((error) => console.error('Could not load download metadata', error));
  }

  private async load() {
    if (isPlatformBrowser(this.platformId)) {
      this.setupIntersectionObserver();
    }
  }

  // Null rather than a URL while the release is unknown: an anchor with no href
  // is inert, which is the honest state for a link whose target cannot be named
  // yet. It becomes a real link the moment the database answers.
  getDownloadUrl(file: string): string | null {
    const version = this.version();
    return version ? buildUrl(this.baseUrl, version, file) : null;
  }

  getMappingUrl(dbPrefix: string, suffix: string): string | null {
    const version = this.version();
    return version ? buildMappingUrl(this.baseUrl, version, dbPrefix, suffix) : null;
  }

  toggleInfo(key: string): void {
    this.expandedPanels[key] = !this.expandedPanels[key];
  }

  isInfoExpanded(key: string): boolean {
    return !!this.expandedPanels[key];
  }

  scrollTo(id: string): void {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  private setupIntersectionObserver(): void {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            this.activeTocId.set(entry.target.id);
          }
        }
      },
      { rootMargin: '-80px 0px -60% 0px', threshold: 0 }
    );
    this.observer = observer;
    this.sectionObserver.set(observer);
  }

  private readonly sectionObserver = signal<IntersectionObserver | undefined>(undefined);

  /**
   * Watches each section in the contents, again whenever the contents change:
   * the GO-CAM section appears only once the release is known, which can be
   * after the page first draws. Observing a section twice is harmless.
   */
  constructor() {
    effect(() => {
      const observer = this.sectionObserver();
      const ids = this.tocItems().map((item) => item.id);
      if (!observer) return;
      // Defer to allow the template to render
      setTimeout(() => {
        for (const id of ids) {
          const el = document.getElementById(id);
          if (el) observer.observe(el);
        }
      }, 100);
    });
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
  }
}
