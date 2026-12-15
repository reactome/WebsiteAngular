import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  Injector,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { CdkCopyToClipboard, Clipboard } from '@angular/cdk/clipboard';
import { Title } from '@angular/platform-browser';
import { PageHead, objectDescription } from '../../../utils/page-head';
import { pageTitle } from '../../../utils/page-title';
import { cutAtWord, summaryOf } from '../../../utils/site-text';
import { classifyFailure, type FailureClass } from '../../../utils/failure';
import { StateMessageComponent } from '../../shared/state-message/state-message.component';
import { stillWaiting } from '../../shared/state-message/still-waiting';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { DomSanitizer } from '@angular/platform-browser';
import { MatIcon, MatIconRegistry } from '@angular/material/icon';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { catchError, EMPTY, filter, map, merge, of, Subject, switchMap, tap } from 'rxjs';

import { PageLayoutComponent } from '../../page-layout/page-layout.component';
import { SidebarComponent } from '../../sidebar/sidebar.component';
import { DescriptionTabComponent } from '../../../../../pathway-browser/src/app/details/tabs/description-tab/description-tab.component';
import { DetailDownloadBarComponent } from './detail-download-bar/detail-download-bar.component';
import { DetailDiagramComponent } from './detail-diagram/detail-diagram.component';
import { SelectableObject } from '../../../../../pathway-browser/src/app/services/event.service';
import { UrlStateService } from '../../../../../pathway-browser/src/app/services/url-state.service';
import { DataStateService } from '../../../../../pathway-browser/src/app/services/data-state.service';
import { EntityService } from '../../../../../pathway-browser/src/app/services/entity.service';
import { InteractorService } from '../../../../../pathway-browser/src/app/interactors/services/interactor.service';
import { FigureService } from '../../../../../pathway-browser/src/app/details/tabs/description-tab/figure/figure.service';
import { SpeciesService } from '../../../../../pathway-browser/src/app/services/species.service';
import { DiagramService } from '../../../../../pathway-browser/src/app/services/diagram.service';
import { ParticipantService } from '../../../../../pathway-browser/src/app/services/participant.service';
import { IconService } from '../../../../../pathway-browser/src/app/services/icon.service';
import { CitationService } from '../../../../../pathway-browser/src/app/services/citation.service';
import { PhoneService } from '../../../../../pathway-browser/src/app/shared/phone/phone';
import { isEvent, isRLE } from '../../../../../pathway-browser/src/app/services/utils';
import { DataKeys } from '../../../../../pathway-browser/src/app/constants/constants';
import { CONTENT_DETAIL } from '../../../../../pathway-browser/src/environments/environment';

import { DetailDataService } from '../../../services/detail-data.service';
import { DetailUrlState } from './providers/detail-url-state.provider';
import { DetailDataState } from './providers/detail-data-state.provider';
import { DetailEntityService } from './providers/detail-entity.provider';
import { DetailInteractorService } from './providers/detail-interactor.provider';
import { DetailFigureService } from './providers/detail-figure.provider';
import { DetailSpeciesService } from './providers/detail-species.provider';

/** How long the dock's Share says the address was copied, in ms (as the first screen's copy buttons). */
const COPIED_FOR = 2000;

/** A person's own page, for an object the content service says is a Person; otherwise null. */
function personPageFor(data: { schemaClass?: string; dbId?: number }): string | null {
  return data.schemaClass === 'Person' && data.dbId !== undefined
    ? `/content/detail/person/${data.dbId}`
    : null;
}

@Component({
  selector: 'app-detail',
  standalone: true,
  imports: [
    PageLayoutComponent,
    DescriptionTabComponent,
    DetailDownloadBarComponent,
    DetailDiagramComponent,
    MatProgressSpinner,
    SidebarComponent,
    MatIcon,
    CdkCopyToClipboard,
    StateMessageComponent,
  ],
  providers: [
    { provide: UrlStateService, useClass: DetailUrlState },
    { provide: DataStateService, useClass: DetailDataState },
    { provide: EntityService, useClass: DetailEntityService },
    { provide: InteractorService, useClass: DetailInteractorService },
    { provide: FigureService, useClass: DetailFigureService },
    { provide: SpeciesService, useClass: DetailSpeciesService },
    DiagramService,
    { provide: ParticipantService, useValue: { getReferenceEntities: () => of([]) } },
    DatePipe,
  ],
  templateUrl: './detail.component.html',
  styleUrl: './detail.component.scss',
})
export class DetailComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private detailDataService = inject(DetailDataService);
  private dataState = inject(DataStateService) as unknown as DetailDataState;
  private matIconRegistry = inject(MatIconRegistry);
  private domSanitizer = inject(DomSanitizer);
  private iconService = inject(IconService);

  private title = inject(Title);
  private head = inject(PageHead);
  readonly obj = signal<SelectableObject | undefined>(undefined);
  readonly loading = signal(true);
  /** Loading long enough for a reader to wonder: the page says it is still working. */
  readonly stillWaiting = stillWaiting(this.loading);
  /**
   * Why there is nothing to show: no object with this id, or a service that
   * failed to say (research R6: "Entity not found" stood for both).
   */
  readonly failure = signal<FailureClass | undefined>(undefined);
  /** The id asked for, named when there is no such object. */
  readonly askedId = signal('');
  /** "Try again": the same id asked for again, in place. */
  private readonly retries = new Subject<void>();

  retry() {
    this.retries.next();
  }

  // Read the embedded description-tab so we can mirror its section TOC
  // into the left sidebar.
  private readonly descriptionTab = viewChild(DescriptionTabComponent);
  readonly tocItems = signal<{ key: string; label: string }[]>([]);
  readonly selectedTocKey = signal('');

  selectTocItem(key: string) {
    this.descriptionTab()?.selectItem(key);
  }

  // The dock (spec 034, FR-017): at phone width, the page's four ways on, fixed
  // to the bottom of the screen. Each does what its control above phone width
  // does; nothing new.
  private readonly isPhone = inject(PhoneService).isPhone;
  private readonly citation = inject(CitationService);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly clipboard = inject(Clipboard);

  readonly docked = computed(() => this.isPhone() && !!this.obj());

  /** An event has the download bar (DetailDownloadBarComponent shows only for one). */
  readonly hasDownloads = computed(() => {
    const obj = this.obj();
    return !!obj && isEvent(obj);
  });

  /** The address to share: the page by its stable id, never a dbId; none without one. */
  readonly shareUrl = computed(() => {
    const stId = this.obj()?.stId;
    return stId ? `${CONTENT_DETAIL}/${stId}` : undefined;
  });

  /** The browser's share sheet, where there is one; copying the address otherwise. */
  readonly canShare = typeof navigator !== 'undefined' && 'share' in navigator;
  /**
   * What became of the last copy of this page's address, said on the button
   * and announced (the live region beside it) for a while, as the first
   * screen's copy buttons say theirs.
   */
  private readonly copy = signal<{ url: string; done: boolean } | undefined>(undefined);
  private copyTimer?: ReturnType<typeof setTimeout>;
  readonly copyStatus = computed(() => {
    const copy = this.copy();
    if (!copy || copy.url !== this.shareUrl()) return undefined;
    return copy.done ? 'copied' : 'failed';
  });
  readonly copied = computed(() => this.copyStatus() === 'copied');

  onCopied(done: boolean, url: string) {
    clearTimeout(this.copyTimer);
    this.copy.set({ url, done });
    this.copyTimer = setTimeout(() => this.copy.set(undefined), COPIED_FOR);
  }

  /** The Locations section, as the sidebar's "Locations" opens it: its links open the Pathway Browser. */
  viewInPathway() {
    this.selectTocItem('locationsInPWB');
  }

  /**
   * The page's download bar: the section that holds it opened, as the sidebar
   * opens a section, and the bar brought into view. A reaction's is in its
   * reaction diagram section, every other event's in the overview.
   */
  download() {
    const obj = this.obj();
    if (!obj) return;
    this.selectTocItem(isRLE(obj) ? 'reactionDiagram' : DataKeys.OVERVIEW);
    afterNextRender(
      () => {
        const bar = this.document.querySelector('app-detail cr-description-tab .figure-tools');
        if (!(bar instanceof HTMLElement)) return;
        bar.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const link = bar.querySelector('.dl-link');
        if (link instanceof HTMLElement) link.focus({ preventScroll: true });
      },
      { injector: this.injector }
    );
  }

  /** The citation dialog, as the site's "Cite Us" button opens it. */
  cite() {
    this.citation
      .openDialog()
      .catch((error: unknown) => console.error('Could not open the citation', error));
  }

  /**
   * The share sheet. A reader who closes it has chosen not to share; a sheet
   * that refuses (a web view's, one not allowed here) leaves copying, as where
   * there is no sheet.
   */
  share(url: string) {
    navigator.share({ title: this.title.getTitle(), url }).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error('Could not share the page', error);
      this.onCopied(this.clipboard.copy(url), url);
    });
  }

  constructor() {
    this.registerIcons();

    // The page ends above the dock, and the site's floating buttons move clear
    // of it (styles.scss, `detail-dock-shown`).
    const body = this.document.body;
    effect(() => body.classList.toggle('detail-dock-shown', this.docked()));
    this.destroyRef.onDestroy(() => {
      body.classList.remove('detail-dock-shown');
      clearTimeout(this.copyTimer);
    });

    // Sync the section TOC from the embedded cr-description-tab into the
    // local sidebar via an effect (not a computed): an effect runs AFTER
    // change detection, by which time the child's [obj] binding has
    // resolved. Doing this in a computed would touch the child's required
    // input mid-cycle and throw NG0950.
    effect(() => {
      const tab = this.descriptionTab();
      const entity = this.obj();
      if (!tab || !entity) {
        this.tocItems.set([]);
        this.selectedTocKey.set('');
        return;
      }
      try {
        this.tocItems.set(
          tab.elements
            .filter((e) => tab.isTOCIncluded(e.key))
            .map((e) => ({ key: e.key, label: e.label }))
        );
        this.selectedTocKey.set(tab.selectedKey());
      } catch {
        // Defensive: if the child still isn't fully initialised the effect
        // will re-run on the next cycle.
      }
    });
  }

  private registerIcons() {
    const speciesIcons = this.iconService.getSpeciesIcons();
    const generalIcons = this.iconService.getGeneralIcons();
    const reactomeSubjectIcons = this.iconService.getReactomeSubjectIcons();

    this.matIconRegistry.registerFontClassAlias('symbols', 'material-symbols-rounded');

    speciesIcons.forEach((icon) => {
      this.matIconRegistry.addSvgIcon(
        icon.name,
        this.domSanitizer.bypassSecurityTrustResourceUrl(`assets/icons/species/${icon.route}.svg`)
      );
    });

    generalIcons.forEach((icon) => {
      this.matIconRegistry.addSvgIcon(
        icon.name,
        this.domSanitizer.bypassSecurityTrustResourceUrl(`assets/icons/general/${icon.route}.svg`)
      );
    });

    Object.values(reactomeSubjectIcons).forEach((icon) => {
      this.matIconRegistry.addSvgIcon(
        icon.name,
        this.domSanitizer.bypassSecurityTrustResourceUrl(
          `assets/icons/reactome-subject/${icon.route}.svg`
        )
      );
    });
  }

  /**
   * A reader who arrived on a dbId or a versioned id -- an old link, a bookmark
   * from the previous site -- is moved to the plain stable id, the address
   * worth keeping: a dbId need not mean the same object next release. Replaced
   * rather than pushed, so Back does not return to the address being retired.
   */
  private keepStableAddress(id: string, data: SelectableObject) {
    // A person is shown on their own page, which has their ORCID sign-in and
    // claims: the general page showed them without it (a link from search,
    // or an old address).
    const personPage = personPageFor(data);
    if (personPage) {
      void this.router.navigate([personPage], {
        replaceUrl: true,
        queryParamsHandling: 'preserve',
        preserveFragment: true,
      });
      return;
    }
    if (!data.stId || data.stId === id) return;
    void this.router.navigate(['/content/detail', data.stId], {
      replaceUrl: true,
      queryParamsHandling: 'preserve',
      preserveFragment: true,
    });
  }

  ngOnInit() {
    // Subscribe (not snapshot) so navigation between entity detail pages
    // -- /content/detail/A -> /content/detail/B reuses the same component
    // and would otherwise never re-fetch. switchMap drops the answer for an
    // address the reader has already left: a slow object arriving late would
    // otherwise replace the one on show, and move the address back to it.
    const ids = this.route.paramMap.pipe(
      map((params) => params.get('id')),
      // The address was just moved to the stable id of the object on show
      // (keepStableAddress): nothing new to fetch.
      filter((id) => !id || id !== this.obj()?.stId)
    );
    merge(ids, this.retries.pipe(map(() => this.askedId() || null)))
      .pipe(
        tap((id) => {
          this.askedId.set(id ?? '');
          this.loading.set(!!id);
          this.failure.set(id ? undefined : 'not-found');
          this.obj.set(undefined);
        }),
        switchMap((id) =>
          id
            ? this.detailDataService.fetchEnhancedData<SelectableObject>(id).pipe(
                map((data) => ({ id, data, failure: undefined })),
                catchError((error: unknown) =>
                  of({ id, data: undefined, failure: classifyFailure(error) })
                )
              )
            : EMPTY
        ),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ id, data, failure }) => {
        if (data) {
          this.obj.set(data);
          // "Apoptosis (R-HSA-109581) · Reactome": what is on show, and its id,
          // described by its summary, at the stable id's address (T018).
          const summary = summaryOf(data.summation);
          this.head.set({
            title: pageTitle(data.stId ? `${data.displayName} (${data.stId})` : data.displayName),
            description: summary && cutAtWord(summary),
            path: `/content/detail/${encodeURIComponent(data.stId || id)}`,
            // A pathway as a dataset, an entity as its kind (T019).
            ...objectDescription(data),
          });
          this.dataState.selectedElement.set(data);
          this.keepStableAddress(id, data);
        } else {
          // An answer of nothing is the service saying there is no such object.
          const why = failure ?? 'not-found';
          this.failure.set(why);
          if (why === 'not-found') this.head.notFound(pageTitle('Not found'));
          else this.head.set({ title: pageTitle('Not available') });
        }
        this.loading.set(false);
      });
  }
}
