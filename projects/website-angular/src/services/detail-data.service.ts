import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { enhancedData } from '../../../../projects/pathway-browser/src/app/services/content-reads';
import { DatabaseObject } from '../../../../projects/pathway-browser/src/app/model/graph/database-object.model';

@Injectable({
  providedIn: 'root',
})
export class DetailDataService {
  private http = inject(HttpClient);

  fetchEnhancedData<T extends DatabaseObject>(
    id: string | number | null
  ): Observable<T | undefined> {
    return enhancedData<T>(this.http, id);
  }
}
