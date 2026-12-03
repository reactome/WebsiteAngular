/**
 * The person endpoints (spec 014, research R1, a family): /data/person/* and
 * /data/people/name/*, PersonController's -- a person by dbId or ORCID, their
 * publications, the pathways and reactions they authored or reviewed, and
 * people by name -- with the helpers only they use. Moved from service.ts.
 */
import type { Endpoint } from './endpoint.ts';
import { read } from './graph.ts';
import {
  findByIdParameters,
  findByIdQuery,
  mapNodes,
  mapResults,
  rootLabelsQuery,
  writeDomain,
} from './domain.ts';
import type { MappedRow } from './domain.ts';
import { pathId, rawSegment, writerFor } from './spring.ts';
import { javaError, notFound } from './answers.ts';
import type { GraphNode } from './graph.ts';
import { attributeAnswer } from './objects.ts';
import { findPerson, personEvents, personWhere } from './person-lists.ts';

/**
 * The names graph-core's PersonService.findPersonByName and queryPersonByName
 * match on: the name split with String.split(" ") -- on each single space,
 * trailing empty parts dropped -- and each part's first character upper-cased
 * (substring(0, 1).toUpperCase(), the rest as sent). An empty part left in --
 * a leading space, or two together -- is substring's
 * StringIndexOutOfBoundsException, Java's 500, worded as the JDK words it.
 * Only spaces is no part at all: nothing to match, so Java's 404.
 *
 * Upper case is Node's Unicode, newer than the JDK's: a few letters Java
 * leaves alone (Georgian Mkhedruli from U+10D0, Latin U+A7C1) are capitalised here. A name
 * starting with one is not expected among Reactome's people.
 */
export function personNames(name: string): { names: string[] } | { javaMessage: string } {
  const parts = name.split(' ');
  while (parts.length && parts[parts.length - 1] === '') parts.pop();
  if (parts.includes('')) return { javaMessage: 'begin 0, end 1, length 0' };
  return { names: parts.map((part) => part.slice(0, 1).toUpperCase() + part.slice(1)) };
}

/**
 * People as PersonRepository's name queries load them: every Person `where`
 * matches, each with what it points to but InstanceEdits, mapped as one
 * result, so an affiliation two of them share is one object, written in full
 * once (research D17) -- mapResults, as SDN maps a query's records.
 */
async function findPersons(where: string, params: Record<string, unknown>) {
  const options = { anchor: 'n:Person', ordered: false, without: 'InstanceEdit' };
  const [found] = await read<{ labels: string[] }>(rootLabelsQuery(where, options), params);
  if (!found) return [];
  const rows = await read<MappedRow>(findByIdQuery(where, options), {
    ...params,
    ...findByIdParameters(found.labels),
  });
  return mapResults(rows);
}

export const personEndpoints: Endpoint[] = [
  {
    path: '/ContentService/data/person/{id}',
    // A curator with affiliations, an ORCID cross-reference and publications.
    sample: '1169272',
    // The 404 body names the service that answered; see /pathways/top/{id}.
    differs: [/^\/ContentService\/data\/person\/[^/]+: \.url: /],
    /**
     * A person, by dbId or ORCID, with their affiliations, cross-references and
     * publications: graph-core's findPersonByDbId / findPersonByOrcidId,
     * written by the domain serialiser (domain.ts) in Java's views.
     *
     * Java matches `(n:Person{dbId:$dbId})`, which no index serves: 1.1s on
     * every request. The same person by its indexed DatabaseObject dbId is the
     * same node, expanded the same way -- Java's answer by dbId and by ORCID
     * are byte for byte the same -- in milliseconds.
     */
    handler: async (request) => {
      const id = pathId(rawSegment(request, 4));
      const person = await findPerson(id);
      if (!person) return notFound(request, `No person found for id: ${id}`);
      return {
        status: 200,
        serialised: writeDomain(person, ...writerFor(request)),
        type: 'application/json',
      };
    },
  },
  {
    path: '/ContentService/data/person/{id}/publications',
    sample: '1169272',
    /**
     * The publications a person is an author of: graph-core's
     * getPublicationsOfPerson, by dbId, ORCID or e-mail address, each
     * publication alone (no relationships), written by the domain serialiser.
     *
     * Java's own order is not one order: by dbId it scans from the
     * publications' side and lists them reversed against its answer by ORCID
     * (person 1169272: 9023676 first by dbId, 9861032 first by ORCID).
     * Here both come in the ORCID order -- the person's own, from the indexed
     * person -- so `unordered` compares the sets.
     *
     * An id that is none of the three is Java's bare empty 200; this answers
     * `[]`, as the person's four event lists do (see them, below).
     */
    unordered: (entry) => {
      const item = entry as number | { dbId: number };
      return typeof item === 'number' ? item : item.dbId;
    },
    differs: [
      /^\/ContentService\/data\/person\/[^/]+\/publications: order differs from java's$/,
      // An unreadable id: `[]` here, Java's empty 200 (see above).
      /^\/ContentService\/data\/person\/[^/]+\/publications: (content-type "application\/json"|body "\[\]"), java says ""$/,
    ],
    handler: async (request) => {
      const id = pathId(rawSegment(request, 4));
      const person = personWhere(id, { email: true });
      if (!person) return { status: 200, serialised: '[]', type: 'application/json' };
      const rows = await read<{ pub: GraphNode }>(
        `MATCH (${person.anchor}) WHERE ${person.where}
         MATCH (n)-[:author]-(pub:Publication)
         RETURN {id: id(pub), labels: labels(pub), props: properties(pub)} AS pub`,
        person.params
      );
      return {
        status: 200,
        serialised: writeDomain(mapNodes(rows.map((row) => row.pub)), ...writerFor(request)),
        type: 'application/json',
      };
    },
  },
  ...(['authored', 'reviewed'] as const).flatMap((role) =>
    (
      [
        ['Pathways', 'Pathway'],
        ['Reactions', 'ReactionLikeEvent'],
      ] as const
    ).map(([suffix, label]): Endpoint => ({
      path: `/ContentService/data/person/{id}/${role}${suffix}`,
      // A curator with enough of everything to be worth comparing: 450 authored
      // pathways, 3,309 authored reactions, one reviewed pathway, no reviewed
      // reactions -- so all four endpoints have something to say.
      sample: '1169272',
      /**
       * What a person authored or reviewed, for the person page's four lists.
       *
       * The id is either the numeric dbId or an ORCID, because the page is
       * reached both ways: `/content/detail/person/<orcid>` is the link the
       * contributors table builds, and a dbId is the fallback for the 661 people
       * who have no ORCID recorded.
       *
       * `dateTime` is the InstanceEdit's, not the event's, and `authorDbId` is
       * the person's -- both read from the live response rather than assumed.
       * `labels` is the node's Neo4j labels, which is why it varies by subclass.
       * Sorted by dateTime descending, which is Java's order and the one the
       * page renders.
       */
      handler: async (request) => {
        // The raw segment, as every handler reads its id (see pathId).
        const id = pathId(rawSegment(request, 4));
        return { status: 200, body: await personEvents(id, role, label), type: 'application/json' };
      },
      /**
       * The declared difference, stated as the rule rather than its symptoms.
       *
       * Java returns the same event once per authorship edit; this returns it
       * once. Saying so as a `differs` pattern would have meant swallowing the
       * *consequences*: dropping one row from a 3,310-element list shifts every
       * row after it, so the comparison reports two thousand differences for one
       * intended change, and a pattern wide enough to cover them would hide a
       * genuinely wrong row just as well. The harness applies this to Java's
       * answer and then compares exactly.
       */
      normalise: (javaBody) => {
        // An answer that is not the list (an error object, say) is compared as
        // it is, and the comparison reports it.
        if (!Array.isArray(javaBody)) return javaBody;
        const rows = javaBody as { dbId?: number; dateTime?: string | null }[];
        const seen = new Set();
        return (
          rows
            .filter((row) => !seen.has(row.dbId) && seen.add(row.dbId))
            // Ties broken the same way on both sides. Thousands of events share
            // a dateTime -- a batch edit gives them all one timestamp -- and
            // neither service orders within a tie, so the order is whatever the
            // query plan produced. It is not stable even for one service:
            // changing this query from a scan to an index lookup, a change
            // meant to be purely about speed, reordered 2,866 of 3,309 rows.
            //
            // Sorting both sides identically still checks the thing that
            // matters, which is that the dateTime sequence agrees. Comparing
            // the raw orders would only ever have compared two accidents.
            .sort((a, b) => {
              // Total and null-safe. The obvious form -- `a < b ? 1 : -1` --
              // returns -1 both ways when either side is null, which is an
              // inconsistent comparator, and V8 may then order such rows however
              // it likes on each side. Every InstanceEdit has a dateTime today,
              // all 160,392 of them, so it cannot bite; that was also true of
              // the unordered comparator's duplicate keys earlier the same day,
              // and the reasoning for fixing it then applies here.
              const left = a.dateTime ?? '';
              const right = b.dateTime ?? '';
              if (left !== right) return left < right ? 1 : -1;
              return (a.dbId ?? 0) - (b.dbId ?? 0);
            })
        );
      },
      differs: [
        /: java normalised by the endpoint's own rule before comparing$/,
        // An id that matches nothing: `[]` here, Java's bare empty 200 (see the
        // handler's note), as /publications declares too.
        /^\/ContentService\/data\/person\/[^/]+\/(authored|reviewed)(Pathways|Reactions): (content-type "application\/json"|body "\[\]"), java says ""$/,
      ],
    }))
  ),
  {
    // After /person/{id}/publications and the four lists: Express takes them in order.
    path: '/ContentService/data/person/{id}/{attribute}',
    produces: ['text', 'plain'],
    sample: '1169272',
    samplePath: { attribute: 'publications' },
    differs: [/^\/ContentService\/data\/person\/[^/]+\/[^/]+: \.url: /],
    /**
     * One attribute of a person, as text: PersonController.findPerson(id,
     * attributeName) -- the person as PersonService.findPerson loads them
     * (findPerson), then the getter and its text as for
     * /data/query/{id}/{attributeName}. No person is Java's 404 naming the
     * id; no getter, or one returning nothing, its 404 naming the attribute.
     */
    handler: async (request) => {
      const id = pathId(rawSegment(request, 4));
      const attribute = pathId(rawSegment(request, 5));
      const person = await findPerson(id);
      if (!person) return notFound(request, `No person found for id: ${id}`);
      return attributeAnswer(request, person, attribute);
    },
  },
  ...(
    [
      ['/exact', 'AND'],
      ['', 'OR'],
    ] as const
  ).map(([suffix, join]): Endpoint => ({
    path: `/ContentService/data/people/name/{name}${suffix}`,
    // A made-up name: real names stay out of this repository. Compare real
    // ones with people-name-check.ts, which prints counts only.
    samplePath: { name: 'Xq%20Zv' },
    // The 404 body names the service that answered; see /pathways/top/{id}.
    differs: [/^\/ContentService\/data\/people\/name\/[^/]+(\/exact)?: \.url: /],
    /**
     * People by name: PersonController.findPersonByName (/exact: first name
     * and surname both among the name's parts) and queryPersonByName (either
     * one among them), graph-core's PersonRepository queries with its own
     * `IN`s, written by the domain serialiser. Despite their descriptions
     * neither matches part of a name: each part is a whole first name or
     * surname. None found is Java's 404 naming the name as sent.
     */
    handler: async (request) => {
      const name = pathId(rawSegment(request, 5));
      const parsed = personNames(name);
      if ('javaMessage' in parsed)
        return javaError(request, 500, 'INTERNAL_SERVER_ERROR', parsed.javaMessage);
      const persons = parsed.names.length
        ? await findPersons(`n.surname IN $name ${join} n.firstname IN $name`, {
            name: parsed.names,
          })
        : [];
      if (!persons.length) return notFound(request, `No persons found for name: ${name}`);
      return {
        status: 200,
        serialised: writeDomain(persons, ...writerFor(request)),
        type: 'application/json',
      };
    },
  })),
];
