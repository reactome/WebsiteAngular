import type { HttpClient } from '@angular/common/http';
import { catchError, map, of, type Observable } from 'rxjs';
import { CONTENT_SERVICE } from '../../../../../pathway-browser/src/environments/environment';
import {
  firstSentences,
  summaryOf,
} from '../../../../../pathway-browser/src/app/details/tabs/description-tab/summary';
import type {
  PlainGraphObject,
  PlainPathway,
} from '../../../../../pathway-browser/src/app/model/graph/plain.model';
import { reportUnlessNone } from '../../../utils/failure';

/*
 * The best match's two extras. The card names the match and links its details
 * either way, so without them it shows less rather than nothing; a 404 is
 * "none", and any other failure is logged, so that it can be told from a match
 * with no function or no pathways (#321).
 */

/** The first sentence of the function UniProt states for the match, if any. */
export function functionOf(http: HttpClient, id: string): Observable<string | undefined> {
  return http.get<PlainGraphObject>(`${CONTENT_SERVICE}/data/query/${encodeURIComponent(id)}`).pipe(
    map((answer) => {
      // An entity's reference entity, written out in full: its comments hold
      // UniProt's function. A number is one written already, none.
      const reference =
        'referenceEntity' in answer && typeof answer.referenceEntity === 'object'
          ? answer.referenceEntity
          : undefined;
      const summary = reference ? summaryOf(reference) : undefined;
      return summary ? firstSentences(summary.text, 1) : undefined;
    }),
    catchError((error: unknown) => {
      reportUnlessNone(`the function of ${id}`, error);
      return of(undefined);
    })
  );
}

/** How many pathways the accession is in, in the species given. */
export function pathwayCountOf(
  http: HttpClient,
  accession: string,
  species: string | undefined
): Observable<number | undefined> {
  return http
    .get<PlainPathway[]>(
      `${CONTENT_SERVICE}/data/mapping/UniProt/${encodeURIComponent(accession)}/pathways`,
      { params: species ? { species } : {} }
    )
    .pipe(
      map((answer) => (Array.isArray(answer) ? answer.length : undefined)),
      catchError((error: unknown) => {
        reportUnlessNone(`the pathways of ${accession}`, error);
        return of(undefined);
      })
    );
}
