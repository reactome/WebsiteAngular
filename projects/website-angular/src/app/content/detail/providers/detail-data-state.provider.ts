import { computed, inject, Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { DataStateService } from '../../../../../../pathway-browser/src/app/services/data-state.service';
import { SelectableObject } from '../../../../../../pathway-browser/src/app/services/event.service';
import { DatabaseObject } from '../../../../../../pathway-browser/src/app/model/graph/database-object.model';
import {
  enhancedData,
  type EnhancedOptions,
} from '../../../../../../pathway-browser/src/app/services/content-reads';
import { rxResource } from '@angular/core/rxjs-interop';
import { Observable, of } from 'rxjs';

@Injectable()
export class DetailDataState implements Partial<DataStateService> {
  private http = inject(HttpClient);

  readonly selectedElement = signal<SelectableObject | undefined>(undefined);
  readonly selectedElementLoading = signal(false);
  readonly currentPathway = computed(() => undefined);
  readonly hasDetail = computed(() => !!this.selectedElement());
  readonly selectIsSummary = computed(() => false);
  readonly selectedPathwayStId = signal<string | undefined>(undefined);

  readonly flagIdentifiers = computed<string[]>(() => []);

  flagResource = rxResource({
    params: () => null,
    stream: () => of({ matches: [], interactsWith: [] }),
  });

  fetchEnhancedData<T extends DatabaseObject>(
    id: string | number | null,
    params?: Partial<EnhancedOptions>
  ): Observable<T | undefined> {
    return enhancedData<T>(this.http, id, params);
  }
}

export const detailDataStateProvider = {
  provide: DataStateService,
  useClass: DetailDataState,
};
