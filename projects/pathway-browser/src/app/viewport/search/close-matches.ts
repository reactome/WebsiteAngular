import type { HttpClient } from '@angular/common/http';
import { catchError, map, of, type Observable } from 'rxjs';
import type * as Search from '../../model/search.model';
import { reportUnlessNone } from '../../../../../website-angular/src/utils/failure';

/**
 * Below this many characters a query is a gene symbol or a word ("EGFR",
 * "TP53"), whose entities the list groups under their reference entity on
 * purpose, so no second request is made for it.
 */
const CLOSE_MATCH_MIN_LENGTH = 5;

/**
 * How many entities the second request asks for. An entity named as typed
 * ranks first, and the same name recurs only once per compartment (two for
 * "p-6Y-EGFR", release 98).
 */
export const CLOSE_MATCH_ROWS = 10;

/** A name as compared: Solr's highlighting removed, whitespace collapsed, case ignored. */
function comparableName(text: string): string {
  return text
    .replace(/<span class="highlighting" >|<\/span>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Whether a query is specific enough to look for an entity named as typed. */
export function asksForCloseMatches(query: string): boolean {
  return comparableName(query).length >= CLOSE_MATCH_MIN_LENGTH;
}

/**
 * The entities among `entries` named as `query` is, that the pathway
 * browser's grouped list leaves out.
 *
 * That list asks for its scope REFERENCE_ENTITY, which keeps out every entity
 * with a reference entity: a variant such as "p-6Y-EGFR A289T" was found only
 * as "EGFR (P00533)", however exactly it was typed. Only those entities are
 * taken here, so none of them can be in the list already. One whose name is
 * its reference entity's ("EGFR" itself) is what the group's own row stands
 * for, and is left out too.
 */
export function closeNameMatches(query: string, entries: readonly Search.Entry[]): Search.Entry[] {
  const wanted = comparableName(query);
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (entry.hasReferenceEntity !== true || entry.name === undefined) return false;
    const name = comparableName(entry.name);
    if (name !== wanted) return false;
    if (entry.referenceName !== undefined && comparableName(entry.referenceName) === name)
      return false;
    if (seen.has(entry.dbId)) return false;
    seen.add(entry.dbId);
    return true;
  });
}

/**
 * The entities named as the query is, which the grouped list leaves out (see
 * closeNameMatches): a second, narrow request, made only for a query long
 * enough to name one. The diagram's search takes no species (spec 011).
 *
 * An extra beside the search's own answer, which says for itself when it
 * fails: a 404 is "none", and any other failure leaves the list as it was, but
 * is logged so that it can be told from none (#321).
 */
export function fetchCloseMatches(
  http: HttpClient,
  url: string,
  params: Search.Params,
  bySpecies: boolean
): Observable<Search.Entry[]> {
  if (!asksForCloseMatches(params.query)) return of([]);
  const request: Record<string, string | number | boolean | readonly string[]> = {
    query: params.query,
    ...(bySpecies && params.species ? { species: params.species } : {}),
    ...(params.types?.length ? { types: params.types } : {}),
    start: 0,
    rows: CLOSE_MATCH_ROWS,
    includeInteractors: false,
    scope: 'PHYSICAL_ENTITY',
  };
  return http.get<Search.Result>(url, { params: request }).pipe(
    map((result) => closeNameMatches(params.query, result.entries ?? [])),
    catchError((error: unknown) => {
      reportUnlessNone(`the close matches for ${params.query}`, error);
      return of([]);
    })
  );
}
