import type { HttpClient } from '@angular/common/http';
import { catchError, map, of, type Observable } from 'rxjs';
import { CONTENT_SERVICE } from '../../../environments/environment';
import type { PlainGraphObject, PlainReferenceEntity } from '../../model/graph/plain.model';
import { reportUnlessNone } from '../../../../../website-angular/src/utils/failure';
import type { DatabaseObject } from '../../model/graph/database-object.model';
import { flattenJsog, type JsogObject } from '../../utils/JSOGDeserializer';

/**
 * What the Molecules tab lists for an entity, from its enhanced answer asked
 * with includeRef: its components, members and candidates, each once -- each
 * resolved, so one the answer had already written elsewhere is listed too
 * (#762) -- or,
 * for an entity with none (a protein, a small molecule), the entity itself, so
 * the tab is never mysteriously blank.
 */
export function moleculesOf(response: JsogObject<DatabaseObject>): DatabaseObject[] {
  const entity = flattenJsog(response);
  const all = [
    ...('hasComponent' in entity ? (entity.hasComponent ?? []) : []),
    ...('hasMember' in entity ? (entity.hasMember ?? []) : []),
    ...('hasCandidate' in entity ? (entity.hasCandidate ?? []) : []),
  ];
  // A complex lists a component once per copy (a TP53 tetramer, four times):
  // each listed once, as the tab always has, by dbId.
  const seen = new Set<number>();
  const components = all.filter((c) => !seen.has(c.dbId) && seen.add(c.dbId));
  return components.length > 0 ? components : [entity];
}

/** What a molecule's own record says of it: its reference's class, and its identifiers. */
export interface ComponentRef {
  schemaClass?: string;
  ids?: string[];
  /** It could not be asked for: not the same as a molecule with no reference. */
  failed?: true;
}

/**
 * A protein, DNA or RNA's reference, which says which of the three it is.
 *
 * One failed lookup does not empty the whole tab: that row falls back to
 * Others. It is marked as failed, so the tab can say it is incomplete rather
 * than pass the row off as an "Other" (#321); a 404 is a molecule with no
 * reference, which is none.
 */
export function componentRefOf(http: HttpClient, stId: string): Observable<[string, ComponentRef]> {
  return http.get<PlainGraphObject>(`${CONTENT_SERVICE}/data/query/${stId}`).pipe(
    map((full): [string, ComponentRef] => {
      const ref =
        full.schemaClass === 'EntityWithAccessionedSequence' &&
        typeof full.referenceEntity === 'object'
          ? full.referenceEntity
          : undefined;
      // The identifiers come from this lookup too: components arrive from the
      // enhanced query with no referenceEntity, so there is nothing to match an
      // analysis against until this second request is made.
      return [
        stId,
        {
          ...(ref?.schemaClass !== undefined && { schemaClass: ref.schemaClass }),
          ids: [ref?.identifier, ...(ref?.geneName ?? [])].filter(
            (id): id is string => typeof id === 'string' && id !== ''
          ),
        },
      ];
    }),
    catchError((error: unknown) =>
      of<[string, ComponentRef]>([
        stId,
        reportUnlessNone(`the reference of ${stId}`, error) ? { failed: true } : {},
      ])
    )
  );
}

/** A molecule's reference entities, or a lookup that failed. */
export type Participants = PlainReferenceEntity[] | 'failed';

/**
 * The reference entities inside a molecule, which an analysis is matched
 * against. A row that cannot be resolved stays unmarked rather than being
 * called absent, which would be a claim it cannot make; a failure is marked so
 * the tab can say so (#321), and a 404 is none.
 */
export function participantsOf(http: HttpClient, stId: string): Observable<[string, Participants]> {
  return http
    .get<PlainReferenceEntity[]>(`${CONTENT_SERVICE}/data/participants/${stId}/referenceEntities`)
    .pipe(
      map((refs): [string, Participants] => [stId, refs]),
      catchError((error: unknown) =>
        of<[string, Participants]>([
          stId,
          reportUnlessNone(`the participants of ${stId}`, error) ? 'failed' : [],
        ])
      )
    );
}
