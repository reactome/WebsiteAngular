import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, shareReplay } from 'rxjs';
import { CONTENT_SERVICE } from '../../../../../../pathway-browser/src/environments/environment';
import { PathwayBrowserNode } from '../../../../model/locations.model';

/** How many objects' trees are kept: the page's own and a few before it. */
const KEEP = 4;

/**
 * The trees of `/data/detail/{id}/locationsInPWB`, from each top-level pathway
 * down to the object, asked for once per object: the locations tree draws
 * them, and on a phone the details panel groups "Other Pathways" by them
 * (spec 034, FR-016), from the same answer. A failed request is not kept, so
 * the next reader asks again.
 */
@Injectable({ providedIn: 'root' })
export class LocationsService {
  private http = inject(HttpClient);
  private readonly answers = new Map<string, Observable<PathwayBrowserNode[]>>();

  trees(id: string): Observable<PathwayBrowserNode[]> {
    const kept = this.answers.get(id);
    if (kept) {
      // The most recently read last, so the least recently read goes first.
      this.answers.delete(id);
      this.answers.set(id, kept);
      return kept;
    }
    const answer = this.fetchLocations(id).pipe(shareReplay(1));
    this.answers.set(id, answer);
    answer.subscribe({ error: () => this.answers.delete(id) });
    while (this.answers.size > KEEP) {
      const [oldest] = this.answers.keys();
      if (oldest === undefined) break;
      this.answers.delete(oldest);
    }
    return answer;
  }

  private fetchLocations(id: string): Observable<PathwayBrowserNode[]> {
    return this.http.get<PathwayBrowserNode[]>(
      `${CONTENT_SERVICE}/data/detail/${id}/locationsInPWB`
    );
  }
}
