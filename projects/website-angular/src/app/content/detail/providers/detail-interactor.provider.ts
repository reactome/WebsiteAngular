import { inject, Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { InteractorService } from '../../../../../../pathway-browser/src/app/interactors/services/interactor.service';
import { customInteractorsByAcc } from '../../../../../../pathway-browser/src/app/services/content-reads';
import type {
  CustomInteraction,
  ResourceAndType,
} from '../../../../../../pathway-browser/src/app/interactors/model/interactor.model';

@Injectable()
export class DetailInteractorService implements Partial<InteractorService> {
  private http = inject(HttpClient);

  readonly currentResource = signal<ResourceAndType>({ type: null, name: null });
  identifiers = '';

  getCustomInteractorsByAcc(acc: string): Observable<CustomInteraction[]> {
    return customInteractorsByAcc(this.http, acc);
  }
}

export const detailInteractorProvider = {
  provide: InteractorService,
  useClass: DetailInteractorService,
};
