/**
 * The content service's reads that the pathway browser's services and the
 * website's detail page both make (spec 012 T029): written once here, each
 * taking the application's HttpClient, so the two cannot drift apart. The
 * services around them keep what differs -- their state, and the website's
 * species rule for an entity's pathways.
 */
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { catchError, forkJoin, map, Observable, of, switchMap, throwError } from 'rxjs';
import { CONTENT_SERVICE } from '../../environments/environment';
import type { DatabaseObject } from '../model/graph/database-object.model';
import type { Pathway } from '../model/graph/event/pathway.model';
import type { PhysicalEntity } from '../model/graph/physical-entity/physical-entity.model';
import type { CustomInteraction } from '../interactors/model/interactor.model';
import { flattenJsog, type JsogObject } from '../utils/JSOGDeserializer';
import { isReferenceEntityStId } from './utils';
import type { PlainGraphObject } from '../model/graph/plain.model';
import {
  functionalStatusDetail,
  functionalStatusRow,
  type FunctionalStatusDetail,
  type FunctionalStatusRow,
} from '../details/tabs/description-tab/functional-status';

export interface EnhancedOptions {
  fetchIncomingRelationships: boolean;
  summariseReferenceEntity: boolean;
  includeDisease: boolean;
}

/**
 * An object with what it refers to, flattened. Disease data is always
 * included for anything but a reference entity, whatever was asked.
 */
export function enhancedData<T extends DatabaseObject>(
  http: HttpClient,
  id: string | number | null,
  options?: Partial<EnhancedOptions>
): Observable<T | undefined> {
  if (id === null) return of(undefined);
  const asked =
    options && !isReferenceEntityStId(id.toString())
      ? { ...options, includeDisease: true }
      : options;
  return http
    .get<JsogObject<T>>(`${CONTENT_SERVICE}/data/query/enhanced/v2/${id}`, {
      params: {
        fetchIncomingRelationships: true,
        summariseReferenceEntity: true,
        includeDisease: true,
        ...asked,
        includeRef: true,
        view: 'nested-aggregated',
      },
    })
    .pipe(map((answer) => flattenJsog(answer)));
}

/**
 * Null for an id the service does not know: it answers that with 200 and an
 * empty body, unlike the event endpoint's 404.
 */
export function entityInDepth<E extends object>(
  http: HttpClient,
  id: string | number,
  depth: number
): Observable<E | null> {
  return http
    .get<JsogObject<E> | null>(`${CONTENT_SERVICE}/data/entity/${id}/in-depth`, {
      params: {
        includeRef: true,
        view: 'nested-aggregated',
        attributes: 'species,compartment,referenceEntity',
        maxDepth: depth,
      },
    })
    .pipe(
      // Before deserialising: it reads the answer's @id, and null has none.
      map((entity) => (entity === null ? null : flattenJsog(entity)))
    );
}

export function eventInDepth<E extends object>(
  http: HttpClient,
  id: string | number,
  depth: number
): Observable<E> {
  return http
    .get<JsogObject<E>>(`${CONTENT_SERVICE}/data/event/${id}/in-depth`, {
      params: {
        includeRef: true,
        view: 'nested-aggregated',
        attributes: 'species,compartment',
        maxDepth: depth,
      },
    })
    .pipe(map((answer) => flattenJsog(answer)));
}

export function otherForms(http: HttpClient, stId: string): Observable<PhysicalEntity[]> {
  return http.get<PhysicalEntity[]>(`${CONTENT_SERVICE}/data/entity/${stId}/otherForms`);
}

/**
 * The lower level pathways an entity takes part in, in the species given
 * (none: every species'). A 404 is an id that takes part in nothing, a
 * normal answer, so it comes back as an empty list; anything else is an error.
 */
export function participatingPathways(
  http: HttpClient,
  stId: string,
  species: string | undefined
): Observable<Pathway[]> {
  return http
    .get<Pathway[]>(`${CONTENT_SERVICE}/data/pathways/low/entity/${stId}`, {
      params: species === undefined ? {} : { species },
    })
    .pipe(
      catchError((error: unknown) =>
        error instanceof HttpErrorResponse && error.status === 404
          ? of([] as Pathway[])
          : throwError(() => error)
      )
    );
}

export function customInteractorsByAcc(
  http: HttpClient,
  acc: string
): Observable<CustomInteraction[]> {
  return http.get<CustomInteraction[]>(
    `${CONTENT_SERVICE}/interactors/static/molecule/enhanced/${acc}/details`
  );
}

/**
 * A disease event's functional status, with its entity and status terms
 * (#1397); null for an id that names anything else. Each status is read for
 * its type and structural variant, which the entity's answer names only
 * (#1424); one that cannot be read keeps its name.
 */
export function functionalStatus(
  http: HttpClient,
  dbId: number
): Observable<FunctionalStatusRow | null> {
  return http.get<PlainGraphObject>(`${CONTENT_SERVICE}/data/query/${dbId}`).pipe(
    switchMap((answer) => {
      if (answer.schemaClass !== 'EntityFunctionalStatus') return of(null);
      const row = functionalStatusRow(answer);
      if (row.statuses.length === 0) return of(row);
      return forkJoin(row.statuses.map((status) => statusDetail(http, status))).pipe(
        map((statuses) => ({ ...row, statuses }))
      );
    })
  );
}

/** One functional status, read in full; as named when its answer is not one. */
function statusDetail(
  http: HttpClient,
  named: FunctionalStatusDetail
): Observable<FunctionalStatusDetail> {
  return http.get<PlainGraphObject>(`${CONTENT_SERVICE}/data/query/${named.dbId}`).pipe(
    map((answer) =>
      answer.schemaClass === 'FunctionalStatus' ? functionalStatusDetail(answer) : named
    ),
    catchError(() => of(named))
  );
}
