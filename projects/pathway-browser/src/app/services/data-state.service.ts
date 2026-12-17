import { computed, effect, Injectable, linkedSignal, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { catchError, forkJoin, map, Observable, of, throwError } from 'rxjs';
import { rxResource } from '@angular/core/rxjs-interop';
import { UrlStateService } from './url-state.service';
import { CONTENT_SERVICE } from '../../environments/environment';
import { flattenJsog } from '../utils/JSOGDeserializer';
import { enhancedData, type EnhancedOptions } from './content-reads';
import { DatabaseObject } from '../model/graph/database-object.model';
import { Pathway } from '../model/graph/event/pathway.model';
import type { Event } from '../model/graph/event/event.model';

/** The open object's lineages: see `fetchAncestors`. */
type Ancestry = { best: Event[]; lineages: string[][] };
import { SelectableObject } from './event.service';
import { isPathway, isReferenceEntityStId } from './utils';
import { SpeciesService } from './species.service';
import { DiagramFlagResult, SpeciesOverviewFlagResult } from '../model/flag.model';
import { classifyFailure, type FailureClass } from '../../../../website-angular/src/utils/failure';

/** ContentService's flag search answers 404 for a term with no match. */
const isNotFound = (error: unknown) => error instanceof HttpErrorResponse && error.status === 404;

type SelectionData = {
  selectedElement: SelectableObject | undefined;
  selectedElementLoading: boolean;
  currentPathway: string | undefined;
};

type FlaggingResult = {
  matches: string[];
  interactsWith: string[];
};

@Injectable({
  providedIn: 'root',
})
export class DataStateService {
  private state = inject(UrlStateService);
  private http = inject(HttpClient);
  private species = inject(SpeciesService);

  _currentPathway = rxResource({
    params: () => this.state.pathwayId(),
    stream: (params) =>
      this.fetchEnhancedData<Pathway>(params.params, {
        summariseReferenceEntity: false,
        fetchIncomingRelationships: true, // needed for compare mode
        includeDisease: true,
      }),
  });

  public readonly currentPathway = computed(() => {
    // Reading value() on a resource in the error state throws, which would
    // propagate out of this computed and take down every view that depends on
    // it -- a pathway id the service does not know is exactly that state. It
    // stopped an embedded diagram's view refreshing, so its "could not be
    // shown" never appeared. No pathway is the answer; the lookup's own status
    // is what says it failed.
    const currentPathway = this._currentPathway.hasValue()
      ? this._currentPathway.value()
      : undefined;
    if (currentPathway) {
      // Ancestors are supplementary, so on the same error fall back to none.
      currentPathway.ancestors = (this._ancestors.hasValue() && this._ancestors.value().best) || [];
    }
    return currentPathway;
  });

  private _ancestors = rxResource({
    params: () => ({ id: this.state.pathwayId(), path: this.state.path() }),
    stream: (params) => this.fetchAncestors(params.params.id, params.params.path),
  });

  public ancestorsLoading = this._ancestors.isLoading;

  /**
   * Every way the open pathway is reached, each a path of stable ids from its
   * top-level pathway down; `ancestors` above is only the one on screen.
   * Undefined until they have loaded, and when they could not be.
   */
  readonly ancestorLineages = computed(() =>
    this._ancestors.hasValue() ? this._ancestors.value().lineages : undefined
  );

  /** There is no such pathway: asking again will not help. */
  readonly pathwayNotFound = computed(
    () => this._currentPathway.status() === 'error' && isNotFound(this._currentPathway.error())
  );

  /**
   * The open pathway, or what is needed to draw it, could not be loaded: the
   * pathway itself, or -- for one with no diagram of its own -- the ancestors
   * whose diagram it is drawn in. Without this the viewport could not tell a
   * failure from a pathway with nothing to draw.
   */
  readonly loadFailed = computed(() => this.loadFailure() !== null);

  /**
   * What kind of failure `loadFailed` was (spec 038, contracts/messages.md):
   * a service unavailable or slow is a wait the reader can sit out, said so,
   * rather than one sentence for every cause. Null when nothing failed.
   */
  readonly loadFailure = computed<FailureClass | null>(() => {
    if (this._currentPathway.status() === 'error')
      return this.pathwayNotFound() ? null : classifyFailure(this._currentPathway.error());
    const pathway = this.currentPathway();
    if (!pathway || pathway.hasDiagram || this._ancestors.status() !== 'error') return null;
    return classifyFailure(this._ancestors.error());
  });

  /** Asks again for whatever of the open pathway could not be loaded, in place. */
  reloadPathway(): void {
    if (this._currentPathway.status() === 'error') this._currentPathway.reload();
    if (this._ancestors.status() === 'error') this._ancestors.reload();
  }

  private _selectedElement = rxResource({
    params: () => ({
      id: this.state.select() || this.state.pathwayId(),
      summariseDisease: this.state.summariseDisease(),
    }),
    // NG0991: a resource stream must emit; of() completes empty.
    stream: (params) =>
      !params.params.id
        ? of(undefined)
        : this.fetchEnhancedData<SelectableObject>(params.params.id, {
            includeDisease: params.params.summariseDisease === true,
          }),
  });

  /**
   * The selection, or undefined while there is none -- and when it could not
   * be loaded. The resource's own value() throws in its error state, so every
   * view reading it threw too when the open pathway (the default selection)
   * failed or did not exist.
   */
  public readonly selectedElement = computed(() =>
    this._selectedElement.hasValue() ? this._selectedElement.value() : undefined
  );
  public selectedElementLoading = this._selectedElement.asReadonly().isLoading;

  readonly hasDetail = computed(() => !!(this.state.select() || this.state.pathwayId()));
  readonly selectIsSummary = computed(() => isReferenceEntityStId(this.state.select()));

  private readonly _selectionData = computed<SelectionData>(() => ({
    selectedElement: this.selectedElement(),
    selectedElementLoading: this.selectedElementLoading(),
    currentPathway: this.state.pathwayId(),
  }));

  readonly selectedPathwayStId = linkedSignal<SelectionData, string | undefined>({
    source: this._selectionData,
    computation: (
      source: SelectionData,
      previous?: { source: SelectionData; value: string | undefined }
    ) => {
      if (source.selectedElementLoading && previous) return previous.value;
      if (source.selectedElement && isPathway(source.selectedElement))
        return source.selectedElement.stId;
      return source.currentPathway;
    },
  });

  readonly flagRequest = computed(() => {
    const params = {
      tokens: this.state.flag().filter((token) => !token.startsWith('class:')),
      diagram: this.state.pathwayId(),
      species: this.species.currentSpecies().displayName,
    };
    // console.log('updating request', params);
    return params;
  });

  flagResource = rxResource({
    params: this.flagRequest,
    stream: ({ params: { diagram, tokens, species } }) =>
      tokens.length === 0
        ? of({ matches: [], interactsWith: [] }) // No tokens
        : forkJoin(
            tokens.map((query) => {
              // Combine tokens
              return diagram // When in diagram / ehld view // When in reacfoam view
                ? this.getDiagramFlagging(diagram, query)
                : this.getReacfoamFlagging(query, species);
            })
          ).pipe(
            map((results) =>
              results.reduce<FlaggingResult>(
                (acc, result) => {
                  acc.matches.push(...result.matches);
                  acc.interactsWith.push(...result.interactsWith);
                  return acc;
                },
                { matches: [], interactsWith: [] }
              )
            )
          ),
  });

  getReacfoamFlagging(query: string, species: string): Observable<FlaggingResult> {
    return this.http
      .get<SpeciesOverviewFlagResult>(`${CONTENT_SERVICE}/search/fireworks/flag`, {
        // Only what the endpoint takes: anything more changes nothing, and
        // keeps the answer out of the edge cache (spec 011).
        params: { query, species },
      })
      .pipe(
        // 404 is ContentService's "no match"; anything else is a failure.
        catchError((error: unknown) =>
          isNotFound(error) ? of<SpeciesOverviewFlagResult>({}) : throwError(() => error)
        ),
        map((r) => ({
          matches: r.llps ?? [],
          interactsWith: r.interactsWith ?? [],
        }))
      );
  }

  getDiagramFlagging(diagram: string, query: string): Observable<FlaggingResult> {
    return this.http
      .get<DiagramFlagResult>(`${CONTENT_SERVICE}/search/diagram/${diagram}/flag`, {
        // Only what the endpoint takes (no `scope`): spec 011.
        params: { query, includeInteractors: false },
      })
      .pipe(
        // 404 is ContentService's "no match"; anything else is a failure,
        // which the flag banner reports rather than flagging nothing.
        catchError((error: unknown) =>
          isNotFound(error) ? of<DiagramFlagResult>({}) : throwError(() => error)
        ),
        map((r) => ({
          matches: r.occurrences ?? [],
          interactsWith: r.interactsWith ?? [],
        }))
      );
  }

  readonly flagIdentifiers = computed(() => {
    const identifiers: string[] = this.state.flag().filter((token) => token.startsWith('class:'));
    // value() throws while the search is in error; the banner reports that.
    const match = this.flagResource.hasValue() ? this.flagResource.value() : undefined;
    if (match?.matches) identifiers.push(...match.matches);
    if (this.state.flagInteractors() && match?.interactsWith)
      identifiers.push(...match.interactsWith);
    return identifiers;
  });

  constructor() {
    // effect(() => console.log('Flagging', this.flagIdentifiers()));
    // effect(() => console.log('Flagging error', this.flagResource.error()));
    effect(() => {
      if (this._selectedElement.error()) this.state.select.set(null); // If selection doesn't exist (wrong id), we remove selection
    });
  }

  fetchEnhancedData<T extends DatabaseObject>(
    id: string | number | null,
    params?: Partial<EnhancedOptions>
  ): Observable<T | undefined> {
    return enhancedData<T>(this.http, id, params);
  }

  /**
   * The open object's lineage, from it up to its top-level pathway. Written
   * from the object itself, which can be a reaction (the browser opened at
   * one), so each step is an event; reversed here, top-level pathway first.
   * `best` is the lineage that fits the path the reader came by; `lineages`
   * holds every one by stable id, which is what says whether any of them
   * starts at a given top-level pathway (spec 039).
   */
  fetchAncestors(stId: string | undefined, path: string[]): Observable<Ancestry> {
    const url = `${CONTENT_SERVICE}/data/event/${stId}/ancestors`;
    if (stId === undefined) return of();
    return this.http
      .get<Event[][]>(url, {
        params: {
          includeRef: true,
          view: 'nested-aggregated',
        },
      })
      .pipe(
        // Resolved as a whole: a later lineage may refer to an event an
        // earlier one wrote out.
        map((answer) => flattenJsog(answer)),
        map((lineages) => ({
          lineages: lineages.map((lineage) => lineage.map((event) => event.stId).reverse()),
          best: [...this.findBestAncestors(lineages, path)].reverse(),
        })),
        // An event that hangs off no top-level pathway - a freshly cloned
        // curation pathway, say - makes the backend answer 404 rather than an
        // empty list. That is not an error for the caller: it has no ancestors.
        // Any other failure is one: without them a pathway drawn in its
        // parent's diagram cannot find it (see `loadFailed`).
        catchError((error: unknown) =>
          error instanceof HttpErrorResponse && error.status === 404
            ? of<Ancestry>({ best: [], lineages: [] })
            : throwError(() => error)
        )
      );
  }

  private findBestAncestors(lineages: Event[][], path: string[]): Event[] {
    const [first, ...others] = lineages;
    if (!first) return [];
    if (others.length === 0) return first;

    const idealIds = new Set(path);
    let bestAncestors: Event[] = first;
    let bestAncestorsScore = this.getAncestorsMatchingScore(first, idealIds);
    for (const ancestors of others) {
      const score = this.getAncestorsMatchingScore(ancestors, idealIds);
      if (score > bestAncestorsScore) {
        bestAncestors = ancestors;
        bestAncestorsScore = score;
      }
    }
    return bestAncestors;
  }

  private getAncestorsMatchingScore(ancestors: Event[], path: Set<string>) {
    return ancestors.reduce((score, ancestor) => (path.has(ancestor.stId) ? score + 1 : score), 0);
  }
}
