import { computed, inject, Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { PhysicalEntity } from '../model/graph/physical-entity/physical-entity.model';
import { Pathway } from '../model/graph/event/pathway.model';
import { filter, map, Observable, of, take } from 'rxjs';
import { DataStateService } from './data-state.service';
import { ReferenceEntity } from '../model/graph/reference-entity/reference-entity.model';
import { rxResource, toObservable } from '@angular/core/rxjs-interop';
import { ParticipantService } from './participant.service';
import { DataKeys, Labels } from '../constants/constants';
import { fieldByName, isDefined, isRefEntity, isReferenceEntityStId } from './utils';
import {
  entityInDepth,
  eventInDepth,
  functionalStatus,
  otherForms,
  participatingPathways,
} from './content-reads';
import type { FunctionalStatusRow } from '../details/tabs/description-tab/functional-status';

/** A reference entity's fields the description panel lists, labelled, the empty left out. */
export function transformedExternalRef(refEntity: ReferenceEntity | undefined) {
  if (!refEntity) return [];
  const externalRef = { ...refEntity };
  const properties = [
    { key: DataKeys.DISPLAY_NAME, label: Labels.EXTERNAL_REFERENCE },
    { key: 'geneName', label: 'Gene Names' },
    { key: 'chain', label: 'Chain' },
    { key: 'referenceGene', label: 'Reference Genes' },
    { key: 'referenceTranscript', label: 'Reference Transcript' },
  ];
  const results: { label: string; value: unknown }[] = [];
  for (const property of properties) {
    const value = fieldByName(externalRef, property.key);
    if (!value) continue;
    results.push({ label: property.label || property.key, value });
  }
  return results;
}

/** The items grouped by a key, the groups in the order their keys first appear. */
export function groupedData<T, K = string>(data: T[], getKey: (item: T) => K): Map<K, T[]> {
  const grouped = new Map<K, T[]>();
  const uniqueKeys = [...new Set(data.map((item) => getKey(item)))];
  uniqueKeys.forEach((key) => {
    grouped.set(
      key,
      data.filter((item) => getKey(item) === key)
    );
  });
  return grouped;
}

@Injectable({
  providedIn: 'root',
})
export class EntityService {
  private http: HttpClient = inject(HttpClient);
  private dataStateService: DataStateService = inject(DataStateService);
  private participant: ParticipantService = inject(ParticipantService);

  readonly eventId = signal<string | undefined>(undefined);

  selectedElement$ = toObservable(this.dataStateService.selectedElement);

  _refEntities = rxResource({
    params: this.eventId,
    stream: ({ params }) => {
      return params
        ? isReferenceEntityStId(params)
          ? this.selectedElement$.pipe(
              filter(isDefined),
              filter(isRefEntity),
              map((ref) => [ref]),
              take(1)
            )
          : this.participant.getReferenceEntities(params)
        : of(null);
    },
  });

  readonly refEntities = computed(() => this._refEntities.value());

  getOtherForms(stId: string): Observable<PhysicalEntity[]> {
    return otherForms(this.http, stId);
  }

  /**
   * The lower level pathways this entity takes part in, in the species shown.
   *
   * Answers "where else does this appear?", which the diagram alone cannot: it
   * only shows the pathway currently open.
   */
  getParticipatingPathways(stId: string, taxId: string): Observable<Pathway[]> {
    return participatingPathways(this.http, stId, taxId);
  }

  /** A disease event's functional status, with its entity and status terms (#1397). */
  getFunctionalStatus(dbId: number): Observable<FunctionalStatusRow | null> {
    return functionalStatus(this.http, dbId);
  }

  getEntityInDepth<E extends object>(id: string | number, depth: number): Observable<E | null> {
    return entityInDepth<E>(this.http, id, depth);
  }

  getEventInDepth<E extends object>(id: string | number, depth: number): Observable<E> {
    return eventInDepth<E>(this.http, id, depth);
  }

  getTransformedExternalRef(refEntity: ReferenceEntity | undefined) {
    return transformedExternalRef(refEntity);
  }

  getGroupedData<T, K = string>(data: T[], getKey: (item: T) => K): Map<K, T[]> {
    return groupedData(data, getKey);
  }

  loadRefEntities(id: string) {
    this.eventId.set(id);
  }
}
