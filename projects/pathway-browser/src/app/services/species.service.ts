import { computed, effect, Injectable, signal, inject } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { catchError, map, Observable, of, throwError } from 'rxjs';
import { meansNone } from '../../../../website-angular/src/utils/failure';
import { CONTENT_SERVICE } from '../../environments/environment';
import { ListedSpecies, OrthologousMap, ShownSpecies, Species } from '../model/graph/species.model';
import { Event } from '../model/graph/event/event.model';
import { UrlStateService } from './url-state.service';
import { rxResource } from '@angular/core/rxjs-interop';
import { isDefined } from './utils';
import { SelectableObject } from './event.service';

@Injectable({
  providedIn: 'root',
})
export class SpeciesService {
  private http = inject(HttpClient);
  private state = inject(UrlStateService);

  private readonly _MAIN_SPECIES = `${CONTENT_SERVICE}/data/species/main`;
  private readonly _ORTHOLOGIES = `${CONTENT_SERVICE}/data/orthologies/ids/species/`;

  defaultSpecies: ShownSpecies = {
    displayName: 'Homo sapiens',
    taxId: '9606',
    dbId: 48887,
    shortName: 'H. sapiens',
    abbreviation: 'HSA',
    schemaClass: 'Species',
  };

  readonly currentSpecies = signal<ShownSpecies>(this.defaultSpecies);

  private allSpecies = rxResource({
    params: () => null,
    stream: () => this.http.get<Species[]>(this._MAIN_SPECIES),
  });

  /**
   * Undefined while the list is loading, and when it could not be loaded. The
   * resource's value() throws in its error state, and the throw went through
   * every view reading this: with the content service down, the Pathway
   * Browser's view stopped updating and its spinner turned for ever, so its
   * "not available" never showed (spec 038, research R6).
   */
  readonly allShortenSpecies = computed(() =>
    (this.allSpecies.hasValue() ? this.allSpecies.value() : undefined)
      ?.map(this.setShortName)
      .sort((s1, s2) => s1.displayName.localeCompare(s2.shortName))
  );

  // TODO use this but with a good backend endpoint to have the avilable alternative species for any given pathway
  // availableSpecies = computed(() => {
  //   const speciesList = this.allShortenSpecies();
  //   const currentPathway = this.dataState.currentPathway.value();
  //   if (!currentPathway) return speciesList;
  //   const orthologs = new Set(currentPathway.orthologousEvent?.map(ortholog => ortholog.speciesName!) || []);
  //   return speciesList?.filter((specie: Species) => orthologs.has(specie.displayName)) || []
  // })

  readonly abbreviationToSpecies = computed(
    () => new Map(this.allShortenSpecies()?.map((s) => [s.abbreviation, s]))
  );

  constructor() {
    effect(() => {
      const newSpecies = this.abbreviationToSpecies().get(
        this.state.pathwayId()?.substring(2, 5) || ''
      );
      if (newSpecies) this.currentSpecies.set(newSpecies);
    });
  }

  getClosestOrthologPathwayWithSelect(
    select: string | null,
    ancestors: Event[],
    newSpecies: Species
  ): Observable<{
    pathway: string | undefined;
    map: OrthologousMap;
  }> {
    return this.getOrthologousMap(
      [select, ...ancestors.map((a) => a.stId)].filter(isDefined),
      newSpecies.dbId
    ).pipe(
      map((orthologousMap) => {
        for (const ancestor of ancestors.reverse()) {
          // Start from the end of ancestry, and gradually go up if there is no equivalent pathway
          if (orthologousMap.get(ancestor.stId)) {
            return {
              pathway: orthologousMap.get(ancestor.stId),
              map: orthologousMap,
            };
          }
        }
        return {
          pathway: undefined,
          map: orthologousMap,
        };
      })
    );
  }

  private getOrthologousMap(
    identifiers: string[],
    speciesDbId: number
  ): Observable<OrthologousMap> {
    if (identifiers.length === 0) return of<OrthologousMap>(new Map());
    const url = `${this._ORTHOLOGIES}${speciesDbId}`;
    return this.http
      .post<{ [p: string]: SelectableObject }>(
        url,
        identifiers.filter((i) => !i.startsWith('R-ALL')).join(','),
        { headers: new HttpHeaders({ 'Content-Type': 'text/plain' }) }
      )
      .pipe(
        map(
          (mapping) =>
            new Map(identifiers.map((i) => [i, i.startsWith('R-ALL') ? i : mapping[i]?.stId]))
        ),
        // A 404 is "no equivalents in that species". Anything else is a
        // failure, which reached the reader as one too: every id mapped to
        // nothing, so the browser opened the species with no pathway at all, as
        // if this one had no equivalent there (#321).
        catchError((error: unknown) =>
          meansNone(error)
            ? of<OrthologousMap>(new Map(identifiers.map((i) => [i, undefined])))
            : throwError(() => error)
        )
      );
  }

  private setShortName(s: Species): ListedSpecies {
    // A one-word name has no species part, and used to end in "undefined".
    const [genus = '', species = '', ..._] = s.displayName.split(' ');
    return { ...s, shortName: `${genus.charAt(0)}. ${species}` };
  }

  updateQueryParams(map: OrthologousMap, pathwayId: string | undefined) {
    const params = this.state.queryParams();
    for (const [key, value] of Object.entries(params)) {
      let newValue = JSON.stringify(value);
      for (const [initial, replacement] of map) {
        newValue = newValue.replaceAll(initial, replacement || '');
      }
      newValue = newValue.replaceAll(',""', '').replaceAll('""', '').trim(); // Remove trailing commas and quotes from lists
      // console.log(value, " => ", newValue);
      if (newValue.length === 0) delete params[key];
      else {
        const parsed: unknown = JSON.parse(newValue);
        params[key] = parsed;
      }
    }

    void this.state.navigateTo(pathwayId ?? null, {
      queryParams: params,
      preserveFragment: true,
    });
  }
}
