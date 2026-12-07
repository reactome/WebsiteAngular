import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { Subscription } from 'rxjs';
import {
  InteractorToken,
  PsicquicResource,
  ResourceAndType,
  ResourceType,
} from './model/interactor.model';
import cytoscape from 'cytoscape';
import { DarkService } from '../services/dark.service';
import { InteractorService, ResourceTally } from './services/interactor.service';
import { UrlStateService } from '../services/url-state.service';
import { MatDialog } from '@angular/material/dialog';
import { CustomInteractorDialogComponent } from './custom-interactor-dialog/custom-interactor-dialog.component';
import { MatCard, MatCardContent } from '@angular/material/card';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { NgTemplateOutlet } from '@angular/common';
import { MatDivider } from '@angular/material/divider';
import { MatGridList, MatGridTile } from '@angular/material/grid-list';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { MatSelectionList, MatListOption } from '@angular/material/list';
import { DEFAULT_INTERACTOR_SCORE } from './interactor-threshold';

@Component({
  selector: 'cr-interactors',
  templateUrl: './interactors.component.html',
  styleUrls: ['./interactors.component.scss'],
  standalone: true,
  imports: [
    MatCard,
    MatCardContent,
    MatButton,
    MatIconButton,
    MatIcon,
    NgTemplateOutlet,
    MatDivider,
    MatGridList,
    MatGridTile,
    MatProgressSpinner,
    MatSelectionList,
    MatListOption,
  ],
})
export class InteractorsComponent implements AfterViewInit {
  public dark: DarkService = inject(DarkService);
  private interactors: InteractorService = inject(InteractorService);
  private state: UrlStateService = inject(UrlStateService);
  public dialog: MatDialog = inject(MatDialog);
  private cdr: ChangeDetectorRef = inject(ChangeDetectorRef);

  isDataFromPsicquicLoading: boolean = false;
  /**
   * Which resource is being fetched, so its own button can say so.
   *
   * The grid used to be hidden entirely while a fetch was in flight, so choosing
   * BioGrid made every resource button disappear and come back -- and the
   * per-button spinner could never appear, because the thing containing it was
   * gone whenever it would have been shown.
   */
  loadingResource: string | null = null;
  resourceTokens: InteractorToken[] = [];
  clear = false;
  psicquicResources: PsicquicResource[] = [];

  DISEASE_RESOURCE = 'DisGeNet';
  INTACT_RESOURCE = 'IntAct';
  protected readonly ResourceType = ResourceType;

  readonly hasEHLD = input<boolean>();
  readonly cy = input<cytoscape.Core>();
  readonly cys = input<cytoscape.Core[] | undefined>([]);
  readonly currentResource = this.interactors.currentResource;
  /**
   * The PSICQUIC registry could not be asked. A signal: the app is zoneless,
   * and a plain field set in an HTTP callback schedules no change detection,
   * so the notice waited for something unrelated to redraw the panel.
   */
  readonly psicquicResourcesFailed = signal(false);

  /**
   * The requests for the resource being loaded. A new choice, or clearing the
   * overlay, cancels them first: a late answer for a resource the reader has
   * left -- a failure especially -- reported itself over the one chosen after
   * it and stopped that one's spinner.
   */
  private loading = new Subscription();

  private startLoading() {
    this.loading.unsubscribe();
    this.loading = new Subscription();
    this.isDataFromPsicquicLoading = false;
    this.loadingResource = null;
  }
  /** What each resource turned out to hold here, once we have asked it. */
  readonly resourceCounts = this.interactors.resourceCounts;

  /** This resource's tally, or undefined while it has never been asked. */
  tallyFor(resource: string): ResourceTally | undefined {
    return this.resourceCounts()[resource];
  }

  /**
   * Both units in words, because the number alone is ambiguous.
   *
   * The count shown is interactions, matching an entity's badge; how many
   * entities carry them is the more useful thing when choosing between
   * resources, so it is said here rather than dropped.
   */
  describeTally(tally: ResourceTally): string {
    if (tally.interactions === 0) return 'No interactors here';
    const interactions = `${tally.interactions} interaction${tally.interactions === 1 ? '' : 's'}`;
    const entities = `${tally.entities} entit${tally.entities === 1 ? 'y' : 'ies'}`;
    return `${interactions} across ${entities} in this diagram`;
  }
  readonly initialiseReplaceElements = output<void>();

  ngAfterViewInit(): void {
    this.getPsicquicResources();
  }

  /**
   * Whether the reader has this panel open.
   *
   * This component lives as long as the viewport (made again only when the
   * width crosses a phone's, moving the panel into or out of the drawer) and
   * the viewport hides it with `[style.display]` -- so without this the prefetch below ran on every
   * pathway anyone opened, sending thirteen requests to third-party PSICQUIC
   * servers for a panel most readers never open. Found by reading the
   * viewport's template rather than from any failure, because there is no
   * failure to see: the requests just happen.
   *
   * Opening the panel is the moment the counts are wanted, so nothing is lost
   * by waiting for it.
   */
  readonly panelOpen = input(false);

  constructor() {
    // Requests still out when the panel goes have no one to answer.
    inject(DestroyRef).onDestroy(() => this.loading.unsubscribe());

    // The prefetch needs three things that arrive in any order: the reader
    // opening the panel, the resource list, and a graph to ask about.
    // ngAfterViewInit runs when this panel is created, which is before the
    // diagram exists -- so hanging the prefetch off the resource list alone
    // meant `cys()` was empty at the one moment it was tried, and it silently
    // never ran: no requests, no counts, no error.
    //
    // An effect covers every order, and maybePrefetchCounts is idempotent, so
    // whichever arrives last starts it.
    effect(() => {
      this.cys();
      if (this.panelOpen()) this.maybePrefetchCounts();
    });
  }

  /**
   * Ask every live resource what it holds here, if we can and have not already.
   *
   * Cheap to call repeatedly: the service skips resources it has already
   * answered for this pathway.
   */
  private maybePrefetchCounts(attempt = 0): void {
    const graph = this.cys()?.[0];
    if (!this.panelOpen()) return;
    if (this.psicquicResources.length === 0) return;

    // The graph may not be there yet. This panel is created before the diagram
    // is, so the resource list routinely arrives first -- and hanging the
    // prefetch on that moment alone meant it ran once, found nothing to ask
    // about, and never tried again: no requests, no counts, and no error to
    // notice. An effect on `cys()` did not rescue it either.
    //
    // So it waits, briefly and a bounded number of times. Ten seconds is longer
    // than a diagram takes to draw, and if it is not there by then the reader
    // is looking at something else anyway.
    if (!graph) {
      if (attempt < 10) setTimeout(() => this.maybePrefetchCounts(attempt + 1), 1000);
      return;
    }

    this.interactors.prefetchResourceCounts(graph, [
      this.INTACT_RESOURCE,
      ...this.psicquicResources.map((resource) => resource.name),
    ]);
  }

  /**
   * Draw a resource's interactors.
   *
   * `chosenByReader` is false when the address is being replayed rather than
   * clicked. The two arrive at this same method -- `stateToDiagram` reads
   * `state.overlay()` and hands it here -- and without the distinction the
   * replay was read as "the reader clicked the resource that is already active"
   * and put it away again.
   *
   * That is what made an overlay vanish on Back. Measured on beta: going back to
   * a pathway restored `?overlay=IntAct`, and the app immediately pushed
   * `?tab=details` over it, because `currentResource()` still held IntAct from
   * before the navigation while the rebuilt diagram held no badges. Issue #201.
   *
   * The same shape of fault as the confidence threshold being reset by a shared
   * address: a reader's gesture and the address being honoured are different
   * things, and this method is reached by both.
   */
  getInteractors(resource: string | null | InteractorToken, chosenByReader = true) {
    if (!resource) return;

    // Clicking the chosen one puts it away. It is the obvious gesture -- click
    // the highlighted thing to un-highlight it -- and it did nothing at all, so
    // the only way out was the separate "Clear overlays" button, which is easy
    // to miss when the button you just pressed looks like it should work.
    // By name, for all three kinds. This read `resource.summary?.token` for a
    // custom resource while `currentResource()` holds its *name*, so the two
    // could never match and clicking an active custom resource never put it
    // away -- the one gesture this branch exists for.
    const name = typeof resource === 'string' ? resource : resource.summary.name;
    if (chosenByReader && name && this.currentResource().name === name) {
      this.clearInteractors();
      return;
    }

    // A resource opens at what it was last left at, not at whatever the
    // previous resource happened to be showing (FR-004a).
    this.interactors.restoreThreshold(name);

    // From here this is the choice: whatever an earlier one still has out --
    // its lookup included, which for a PSICQUIC name is a request of its own --
    // is cancelled, so a slow answer for it cannot cancel or overwrite this.
    this.startLoading();
    this.loading.add(
      this.interactors.getResourceType(resource as string).subscribe({
        next: (resourceType) => {
          switch (resourceType) {
            case ResourceType.STATIC:
            case ResourceType.DISGENET:
              this.getStaticInteractors(resource as string);
              break;
            case ResourceType.PSICQUIC:
              this.getPsicquicResourceInteractors(resource as string);
              break;
            case ResourceType.CUSTOM:
              // A string here is a token out of the address, not a token object.
              // It used to be cast straight to InteractorToken, so `summary` was
              // undefined and `getCustomResourceInteractors` returned at its first
              // line -- silently. That is why a link carrying a shared overlay
              // opened with nothing drawn, which is the whole of what the "share
              // by link" choice promises.
              this.getCustomResourceInteractors(this.asToken(resource));
              break;
            default:
              // Null: the registry that says what a name is could not be asked.
              this.interactors.failedToLoad(name, null);
          }
        },

        error: (error: unknown) => this.interactors.failedToLoad(name, error),
      })
    );
  }

  /**
   * A token object for something that may only be a token string.
   *
   * A shared address carries `?overlay=<token>` and nothing else, so on a fresh
   * load there is no entry in `resourceTokens` to find -- those live only for as
   * long as the page does. One is made, and listed, so the reader can see and
   * clear what the link turned on rather than facing an overlay with no control
   * for it.
   *
   * The service has no endpoint that names a token -- `token/<id>/summary` is a
   * 404, measured -- so it is labelled by its first characters. Honest about
   * being someone else's resource, and identifiable against the address.
   */
  private asToken(resource: string | InteractorToken): InteractorToken {
    if (typeof resource !== 'string') return resource;

    const known = this.resourceTokens.find((token) => token.summary.token === resource);
    if (known) return known;

    const made: InteractorToken = {
      summary: {
        token: resource,
        name: `Shared (${resource.slice(0, 8)})`,
        fileName: resource,
        interactors: 0,
        interactions: 0,
      },
    };
    this.resourceTokens.push(made);
    return made;
  }

  getStaticInteractors(resource: string | null) {
    if (resource) {
      this.clear = false;
      const type = resource === ResourceType.STATIC ? ResourceType.STATIC : ResourceType.DISGENET;
      this.updateCurrentResource(resource, type);
    } else {
      return;
    }
    this.startLoading();
    this.interactors.clearLoadFailure();
    this.cys()?.forEach((cy) => {
      this.loading.add(
        this.interactors.fetchInteractorData(cy, resource).subscribe({
          next: (interactors) => {
            this.interactors.addInteractorOccurrenceNode(interactors, cy, resource);
            this.initialiseReplaceElements.emit();
          },
          // Unless the diagram it was for has been replaced since.
          error: (error: unknown) => {
            if (!cy.destroyed()) this.interactors.failedToLoad(resource, error);
          },
        })
      );
      this.state.overlay.set(resource);
    });
  }

  getPsicquicResourceInteractors(selectedResource: string) {
    this.startLoading();
    this.isDataFromPsicquicLoading = true;
    this.loadingResource = selectedResource;
    this.clear = false;
    this.updateCurrentResource(selectedResource, ResourceType.PSICQUIC);
    this.interactors.clearLoadFailure();
    this.cys()?.forEach((cy) => {
      this.loading.add(
        this.interactors.fetchInteractorData(cy, selectedResource).subscribe({
          next: (interactors) => {
            this.interactors.addInteractorOccurrenceNode(interactors, cy, selectedResource);
            this.isDataFromPsicquicLoading = false;
            this.loadingResource = null;
            this.state.overlay.set(selectedResource);
          },
          // The resource's spinner stopped only on success, so a failure left it
          // turning for good.
          error: (error: unknown) => {
            this.isDataFromPsicquicLoading = false;
            this.loadingResource = null;
            if (!cy.destroyed()) this.interactors.failedToLoad(selectedResource, error);
          },
        })
      );
    });
  }

  openCustomInteractorDialog() {
    this.cys()?.forEach((cy) => {
      // Avoid multiple opening dialogs
      if (this.dialog.openDialogs.length === 1) {
        return;
      }
      const dialogRef = this.dialog.open(CustomInteractorDialogComponent, {
        data: { cy: cy },
        restoreFocus: false, // Deselect button when closing
      });

      dialogRef.afterClosed().subscribe((_result) => {
        const resource = dialogRef.componentInstance.token;
        if (resource) {
          // The dialog drew it; nothing chosen before may answer over it.
          this.startLoading();
          this.resourceTokens.push(resource);
          this.clear = false;
          this.updateCurrentResource(resource.summary.name, ResourceType.CUSTOM);
          // Only when there is something a link can resolve. A locally parsed
          // resource has an empty token, and putting that in the address gives
          // `?overlay=` -- an address that opens to nothing and looks like a bug.
          if (resource.summary.token) this.state.overlay.set(resource.summary.token);
        }
        this.cdr.detectChanges();
      });
    });
  }

  isSelected(resource: InteractorToken): boolean {
    return this.resourceTokens.includes(resource);
  }

  getCustomResourceInteractors(resource: InteractorToken) {
    this.startLoading();
    // A resource parsed in this page has no token, because there is nothing on a
    // server to point at. Asking for one would be a request for `token/` with an
    // empty id -- so it redraws from what is already held, and the address is
    // left alone: a link cannot carry data that only exists here, and pretending
    // otherwise would hand someone a URL that opens to nothing.
    const held = this.interactors.localResource(resource.summary.name);
    if (held) {
      this.cys()?.forEach((cy) =>
        this.interactors.addInteractorOccurrenceNode(held, cy, held.resource)
      );
      this.clear = false;
      this.updateCurrentResource(resource.summary.name, ResourceType.CUSTOM);
      return;
    }

    this.interactors.clearLoadFailure();
    this.cys()?.forEach((cy) => {
      this.loading.add(
        this.interactors.fetchCustomInteractors(resource, cy).subscribe({
          next: (result) => {
            this.interactors.addInteractorOccurrenceNode(
              result.interactors,
              cy,
              result.interactors.resource
            );
            this.clear = false;
            this.updateCurrentResource(resource.summary.name, ResourceType.CUSTOM);
            this.state.overlay.set(resource.summary.token);
          },
          // A link naming an overlay that does not exist is asked for as an
          // upload's token, and answered 404.
          error: (error: unknown) => {
            if (cy.destroyed()) return;
            const named = resource.summary.token || resource.summary.name;
            this.interactors.failedToLoad(named, error, 'token');
          },
        })
      );
    });
  }

  deleteCustomResource(resource: InteractorToken) {
    const index = this.resourceTokens.indexOf(resource);
    if (index === -1) return;

    this.resourceTokens.splice(index, 1);
    // Including one that never drew: a link to an overlay that did not exist.
    this.interactors.clearLoadFailure();

    // The name, not the token object. This read `[resource = '${resource}']`,
    // which interpolates an InteractorToken to the string "[object Object]" --
    // a selector matching nothing, so deleting removed the button and left the
    // interactors drawn. Measured on beta: one badge before, one badge after,
    // and the list empty.
    const name = resource.summary.name;
    if (!name) return;

    // By name *and* by token. A resource read in this page is drawn under its
    // name, and one fetched from the service under the token the response names
    // -- so removing by name alone left a shared resource's badges on the
    // diagram, which is the same fault this method was just fixed for, still
    // live on the other half of the path. Measured: one badge before deleting,
    // one after.
    const identifiers = [name, resource.summary.token].filter(
      (identifier): identifier is string => !!identifier
    );

    const drawn = this.currentResource().name === name;
    this.cys()?.forEach((cy) => {
      identifiers.forEach((identifier) => cy.elements(`[resource = '${identifier}']`).remove());
    });

    // Held in memory only for resources parsed in the page; harmless otherwise.
    this.interactors.forgetLocalResource(name);

    // Only if the resource being deleted is the one on screen. Clearing the
    // overlay for a resource nobody was looking at would take away someone
    // else's view.
    if (drawn) {
      this.clear = true;
      this.updateCurrentResource(null, null);
      this.state.overlay.set(null);
    }
  }

  clearInteractors() {
    this.startLoading();
    this.interactors.clearLoadFailure();
    this.cys()?.forEach((cy) => {
      this.interactors.clearAllInteractorNodes(cy);
      this.clear = true;
      this.updateCurrentResource(null, null);
      this.state.overlay.set(null);
    });
    // The threshold described interactors that are gone, so it leaves the
    // address with them (FR-013). Set to the default rather than removed,
    // because `currentQueryParams()` drops a value equal to its initial -- which
    // is the same thing, said in the one way the URL service understands.
    this.state.interactorScore.set(DEFAULT_INTERACTOR_SCORE);
    this.interactors.forgetThresholds();
  }

  updateCurrentResource(name: string | null, type: ResourceType | null) {
    if (name && type) {
      const resource: ResourceAndType = { name, type };
      this.interactors.currentResource.set(resource);
    } else {
      this.interactors.currentResource.set({ name: null, type: null });
    }
  }

  getPsicquicResources() {
    this.psicquicResourcesFailed.set(false);
    this.interactors.getPsicquicResources().subscribe({
      next: (resources) => {
        this.psicquicResources = resources;

        // Ask them all what they hold here, without waiting for any of them. The
        // panel is usable straight away; the counts appear beside each resource as
        // its answer arrives.
        this.maybePrefetchCounts();
      },
      // The panel lists none, and says why rather than looking as though
      // there were none to list.
      error: () => this.psicquicResourcesFailed.set(true),
    });
  }
}
