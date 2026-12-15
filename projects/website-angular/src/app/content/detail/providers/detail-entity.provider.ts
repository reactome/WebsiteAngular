import { inject, Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { rxResource } from '@angular/core/rxjs-interop';
import { Observable, of } from 'rxjs';
import {
  EntityService,
  groupedData,
  transformedExternalRef,
} from '../../../../../../pathway-browser/src/app/services/entity.service';
import {
  entityInDepth,
  eventInDepth,
  functionalStatus,
  otherForms,
  participatingPathways,
} from '../../../../../../pathway-browser/src/app/services/content-reads';
import { PhysicalEntity } from '../../../../../../pathway-browser/src/app/model/graph/physical-entity/physical-entity.model';
import { Pathway } from '../../../../../../pathway-browser/src/app/model/graph/event/pathway.model';
import type { FunctionalStatusRow } from '../../../../../../pathway-browser/src/app/details/tabs/description-tab/functional-status';
import { ReferenceEntity } from '../../../../../../pathway-browser/src/app/model/graph/reference-entity/reference-entity.model';

@Injectable()
export class DetailEntityService implements Partial<EntityService> {
  private http = inject(HttpClient);

  readonly eventId = signal<string | undefined>(undefined);
  selectedElement$ = of(undefined);

  // EntityService's resource, with nothing to load: the detail page has no selected entity
  readonly _refEntities: EntityService['_refEntities'] = rxResource({
    stream: () => of(null),
    defaultValue: null,
  });
  readonly refEntities = signal(null);

  getOtherForms(stId: string): Observable<PhysicalEntity[]> {
    return otherForms(this.http, stId);
  }

  // The description panel's "Other Pathways". A content page's species is
  // always human (DetailSpeciesService), so the species is not the page's:
  // an object of one species is asked for without one -- its pathways are its
  // own species' anyway, and filtered by human a mouse entity's ten were a 404
  // and the section vanished -- while a chemical, shared by every species
  // (R-ALL-), keeps it: unfiltered, ATP listed 4,794 pathways in every
  // species, unlabelled, against 660. A 404 is "none", anything else an error
  // the panel reports.
  getParticipatingPathways(stId: string, taxId: string): Observable<Pathway[]> {
    return participatingPathways(this.http, stId, stId.startsWith('R-ALL-') ? taxId : undefined);
  }

  // Null for an unknown id: see entityInDepth.
  getEntityInDepth<E extends object>(id: string | number, depth: number): Observable<E | null> {
    return entityInDepth<E>(this.http, id, depth);
  }

  getEventInDepth<E extends object>(id: string | number, depth: number): Observable<E> {
    return eventInDepth<E>(this.http, id, depth);
  }

  getFunctionalStatus(dbId: number): Observable<FunctionalStatusRow | null> {
    return functionalStatus(this.http, dbId);
  }

  getGroupedData<T, K = string>(data: T[], getKey: (item: T) => K): Map<K, T[]> {
    return groupedData(data, getKey);
  }

  getTransformedExternalRef(refEntity: ReferenceEntity | undefined) {
    return transformedExternalRef(refEntity);
  }

  loadRefEntities(id: string) {
    this.eventId.set(id);
  }
}

export const detailEntityProvider = {
  provide: EntityService,
  useClass: DetailEntityService,
};
