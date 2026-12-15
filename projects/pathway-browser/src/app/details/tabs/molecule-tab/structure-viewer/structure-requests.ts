import type { HttpClient } from '@angular/common/http';
import { catchError, map, of, type Observable } from 'rxjs';
import { reportUnlessNone } from '../../../../../../../website-angular/src/utils/failure';

/**
 * A chemical's 2D structure from ChEBI: the drawing, none, or a request that
 * failed.
 *
 * A failure read as "none", so a ChEBI that was down took the Structure row
 * away and the molecule looked as if it had no structure (#321). Only a 404
 * means that; anything else is shown as a failure the reader can retry.
 */
export type ChebiStructure = { svg: string } | 'none' | 'failed';

export function chebiStructure(http: HttpClient, id: string): Observable<ChebiStructure> {
  return http
    .get(`https://www.ebi.ac.uk/chebi/backend/api/public/compound/${id}/structure/`, {
      responseType: 'text',
    })
    .pipe(
      map((svg): ChebiStructure => (svg ? { svg } : 'none')),
      catchError((error: unknown) =>
        of<ChebiStructure>(
          reportUnlessNone(`the ChEBI structure of ${id}`, error) ? 'failed' : 'none'
        )
      )
    );
}

/** PDBe's answer: each accession's structures, best first. */
interface BestStructures {
  [accession: string]: { pdb_id: string }[] | undefined;
}

/**
 * PDBe's ranking of a protein's experimental structures, best first: undefined
 * for none, and for a request that failed.
 *
 * The ranking only orders the structures the protein's cross-references list,
 * which are shown either way, so the page does without it; a failure is logged,
 * so that it can be told from a protein PDBe ranks nothing for.
 */
export function bestPdbStructures(http: HttpClient, id: string): Observable<string[] | undefined> {
  return http
    .get<BestStructures>(`https://www.ebi.ac.uk/pdbe/api/mappings/best_structures/${id}/`)
    .pipe(
      map((response) => {
        const value = response[id];
        // An id the service has no structures for: none, rather than a throw.
        if (!value) return undefined;
        return Array.from(new Set(value.map((item) => item.pdb_id.toUpperCase())));
      }),
      catchError((error: unknown) => {
        reportUnlessNone(`the PDBe ranking of the structures of ${id}`, error);
        return of(undefined);
      })
    );
}
