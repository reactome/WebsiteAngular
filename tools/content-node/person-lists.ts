/**
 * A person and their four lists (spec 031 T010): the Person lookup by dbId
 * or ORCID, and what a person authored or reviewed, moved from
 * person-endpoints.ts. Shared, so that the person family and the ORCID
 * router both read them without one family importing another.
 */
import { asciiDigits, javaNumeric } from '../java-compat/java-strings.ts';
import { read } from './graph.ts';
import { findByIdParameters, findByIdQuery, mapResult, rootLabelsQuery } from './domain.ts';
import type { MappedRow } from './domain.ts';
import { compact } from './answers.ts';
import type { SimpleEvent } from '../../projects/contract/person.ts';

/**
 * Java's e-mail pattern, `.+@.+\.[a-z]+` under Pattern.matches (the whole
 * id; `.` stops at Java's line terminators), tested in linear time: as a
 * regular expression it backtracks quadratically on a long run of `@`.
 * The last `.` is the one before the `[a-z]+` (which holds none), and an
 * `@` must leave at least one character before it and one between it and
 * that `.`.
 */
function javaEmail(id: string): boolean {
  if (/[\n\r\u0085\u2028\u2029]/.test(id)) return false;
  const dot = id.lastIndexOf('.');
  if (dot < 0 || !/^[a-z]+$/.test(id.slice(dot + 1))) return false;
  const at = id.indexOf('@', 1);
  return at >= 1 && at <= dot - 2;
}

/**
 * How graph-core's PersonService reads a person's id, as a match on `n`:
 * a dbId when StringUtils.isNumeric says so (any script's digits), else an
 * ORCID by its pattern (ASCII digits), else -- for publications only -- an
 * e-mail address by its pattern. Undefined for anything else, which Java
 * answers as no person. The id is not trimmed: Java does not trim it here.
 *
 * A dbId is matched under DatabaseObject, where it is indexed, and the label
 * asserted after; an ORCID is indexed on Person (see the person lists).
 */
export function personWhere(id: string, { email = false } = {}) {
  if (email && javaEmail(id))
    return { anchor: 'n:Person', where: 'n.eMailAddress = $id', params: { id } };
  if (javaNumeric(id))
    return {
      anchor: 'n:DatabaseObject',
      where: 'n.dbId = toInteger($id) AND n:Person',
      params: { id: asciiDigits(id) },
    };
  if (/^\d{4}-\d{4}-\d{4}-\d{3}[0-9X]$/.test(id))
    return { anchor: 'n:Person', where: 'n.orcidId = $id', params: { id } };
  return undefined;
}

/**
 * A person as PersonService.findPerson loads them, by dbId or ORCID: the
 * node and what it points to but InstanceEdits (see /person/{id}).
 * Undefined when there is none.
 */
export async function findPerson(id: string) {
  const person = personWhere(id);
  if (!person) return undefined;
  const options = { anchor: person.anchor, ordered: false, without: 'InstanceEdit' };
  const [found] = await read<{ labels: string[] }>(
    rootLabelsQuery(person.where, options),
    person.params
  );
  if (!found) return undefined;
  const [row] = await read<MappedRow>(findByIdQuery(person.where, options), {
    ...person.params,
    ...findByIdParameters(found.labels),
  });
  return row ? mapResult(row) : undefined;
}

/** The roles a person's lists are by, and the events each lists. */
export type PersonRole = 'authored' | 'reviewed';
export type PersonEventLabel = 'Pathway' | 'ReactionLikeEvent';

/**
 * What a person, by dbId or ORCID, authored or reviewed: one of the person
 * page's four lists (/data/person/{id}/{role}{Pathways,Reactions}), each
 * event once, its most recent edit's, newest first. Empty for an id that
 * matches no one.
 */
export async function personEvents(
  id: string,
  role: PersonRole,
  label: PersonEventLabel
): Promise<SimpleEvent[]> {
  // Matched on one property, chosen before the query runs, and **under the
  // label the index is on**.
  //
  // Two measured mistakes, both mine. The first version was
  // `WHERE person.dbId = toInteger($numeric) OR person.orcidId = $id` --
  // one query for both kinds of id, which read nicely and cost a full scan
  // of all 176,891 Person nodes, because a disjunction across two
  // properties can use neither index.
  //
  // The second survived that fix. `dbId` is indexed on **DatabaseObject**,
  // and Neo4j treats `Person` as an unrelated label, so matching
  // `(person:Person)` could not use it and scanned anyway. Matching
  // DatabaseObject and asserting the label afterwards uses the index:
  //
  //     MATCH (p:Person)         WHERE p.dbId = …   1057ms
  //     MATCH (n:DatabaseObject) WHERE n.dbId = …      2ms
  //     the whole authored query, before             995ms
  //     the whole authored query, after               48ms
  //
  // `orcidId` needs no such care: it is indexed on Person itself.
  const numeric = /^\d+$/.test(id);
  const anchor = numeric ? 'person:DatabaseObject' : 'person:Person';
  const match = numeric ? 'person.dbId = toInteger($id) AND person:Person' : 'person.orcidId = $id';
  const rows = await read<{
    dbId: number;
    stId: string | null;
    displayName: string | null;
    speciesName: string | null;
    schemaClass: string;
    dateTime: string | null;
    authorDbId: number;
    doi: string | null;
    labels: string[];
  }>(
    `MATCH (${anchor})-[:author]->(edit:InstanceEdit)-[:${role}]->(event:${label})
     WHERE ${match}
     RETURN event.dbId AS dbId, event.stId AS stId, event.displayName AS displayName,
            event.speciesName AS speciesName, event.schemaClass AS schemaClass,
            edit.dateTime AS dateTime, person.dbId AS authorDbId, event.doi AS doi,
            labels(event) AS labels
     // dbId breaks ties, because dateTime alone does not order them and
     // the plan decides. Two events edited in the same second came back
     // in one order while this query scanned and another once it used the
     // index -- the same rows, reordered by a change that was meant to be
     // purely about speed. Java has no tiebreaker either, so its order
     // within a tie is equally incidental; ours is at least reproducible.
     ORDER BY edit.dateTime DESC, event.dbId`,
    { id }
  );

  // Java returns one row per authorship edit, so an event edited twice by
  // the same person appears twice: R-HSA-6803801 comes back for
  // one curator at both 2015-10-14 and 2013-07-15, making the person
  // page show 3,310 authored reactions where /content/contributors counts
  // 3,309 and listing that reaction twice. The page is asking "what did
  // they author", not "when did they edit it", so the event belongs once.
  //
  // The first occurrence wins, which in Java's own descending order is the
  // most recent edit. That removes exactly one row and moves nothing else,
  // so the list is Java's with the duplicate dropped rather than a
  // different list.
  // An id that is neither numeric nor an ORCID matches nothing, and this
  // answers `[]` where Java answers a **bare empty 200** -- no body, no
  // content-type. A deliberate difference rather than a miss: any client
  // calling `.json()` on an empty body throws, and every client must
  // already handle `[]`, because that is what a person with no reviewed
  // reactions legitimately gets. Returning the same shape for "none" and
  // "none, and your id was nonsense" cannot break a caller that works.
  const seen = new Set();
  const body: SimpleEvent[] = [];
  for (const row of rows) {
    if (seen.has(row.dbId)) continue;
    seen.add(row.dbId);
    body.push(
      compact<SimpleEvent>({
        dbId: row.dbId,
        stId: row.stId,
        displayName: row.displayName,
        speciesName: row.speciesName,
        schemaClass: row.schemaClass,
        dateTime: row.dateTime,
        authorDbId: row.authorDbId,
        doi: row.doi,
        labels: row.labels,
      })
    );
  }
  return body;
}
