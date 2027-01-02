/**
 * The citation endpoints (spec 014, research R1, a family): /citation/*,
 * CitationController's -- a pathway's or a paper's citation, and its export
 * as BibTeX, RIS or text, and the download page's citation -- with the
 * helpers only they use. Moved unchanged from service.ts.
 */
import type { Endpoint, Request } from './endpoint.ts';
import { inDepthId } from './objects.ts';
import { read } from './graph.ts';
import type { MappedRow } from './domain.ts';
import { enhancedQuery, isA, mapResult } from './domain.ts';
import { databaseVersion } from './release.ts';
import {
  citationOfEvent,
  eventText,
  formatEventCitation,
  formatStaticCitation,
  imageText,
  staticCitationFrom,
  UnreadableRecord,
} from './citation.ts';
import type { Citation } from './citation.ts';
import { SERVICE_FAILED, UNEXPECTED, javaError, unexpectedFailure } from './answers.ts';
import type { Failure } from './answers.ts';
import type { PathwayCitation } from '../../projects/contract/citation.ts';
import { hashSetOf, tomcatHeader } from './java-text.ts';
import { URLSearchParams } from 'node:url';
import { settings } from './settings.ts';
import {
  negotiate,
  pathId,
  queryValues,
  rawSegment,
  requiredString,
  stringContentType,
} from './spring.ts';
import { fetchFailure } from '../java-compat/user-address-fetch.ts';
import { springBoolean } from '../java-compat/spring-binding.ts';
import { encodeText } from '../java-compat/java-charsets.ts';

/**
 * CitationController.getEventCitationObject: an event's citation from its
 * enhanced object (graph-core's findEnhancedObjectById); undefined for an id
 * that is no event. What goes into it is citationOfEvent's.
 */
async function eventCitationFor(raw: string) {
  const id = inDepthId(raw);
  if (!id) return undefined;
  const [row] = await read<MappedRow>(
    enhancedQuery({
      idType: id.idType,
      summarise: false,
      includeDisease: true,
      outgoingOnly: false,
    }),
    { id: id.id }
  );
  if (!row) return undefined;
  const event = mapResult(row);
  if (!isA(event.schemaClass, 'Event')) return undefined;
  const release = String((await databaseVersion({ params: {}, query: {} })).body);
  return citationOfEvent(event, raw, release, isA(event.schemaClass, 'Pathway'));
}

/**
 * An event's citation, or Java's GlobalExceptionHandler 500 when Java's
 * getEventCitationObject throws -- no release date, or a person with no
 * initial.
 */
async function eventCitationOrFailure(request: Request, raw: string) {
  try {
    return { citation: await eventCitationFor(raw) };
  } catch (failure) {
    return { failure: citationFailure(request, failure) };
  }
}

/**
 * GlobalExceptionHandler's 500 for what citation.ts throws as Java does;
 * anything else is ours. `fromEuropePmc`: the failure is on Europe PMC's
 * record (an author Java cannot cast), so it is that server's, the 502 with
 * Java's message, where Java answers 500 (NoCitation's decision).
 */
function citationFailure(request: Request, caught: unknown, fromEuropePmc = false) {
  const failure = caught as Failure;
  const message = failure.unexpected ? UNEXPECTED : failure.javaMessage;
  if (!message) throw failure;
  return fromEuropePmc
    ? javaError(request, 502, SERVICE_FAILED[502], message)
    : javaError(request, 500, 'INTERNAL_SERVER_ERROR', message);
}

/**
 * The two citations of /citation/pathway/{id} (the contract's PathwayCitation),
 * in the order Java's HashMap writes them. Each order is a full literal of the
 * contract's type, and the keys are its keys, so a field renamed there fails
 * here too.
 */
export function pathwayCitations(citation: Citation, date: string): PathwayCitation {
  const pathwayCitation = eventText(citation, date);
  const imageCitation = imageText(citation, date);
  // Only the order changes: hashSetOf gives back the keys it was given, in
  // the order Java's HashMap holds them.
  const keys: (keyof PathwayCitation)[] = ['pathwayCitation', 'imageCitation'];
  const [first] = hashSetOf(keys).keys();
  return first === 'imageCitation'
    ? { imageCitation, pathwayCitation }
    : { pathwayCitation, imageCitation };
}

/**
 * Why Europe PMC gave no citation, as the status /citation/static/{id}
 * answers with Java's "unable to fetch" text, where Java answers 500 for
 * each (decided 1 Dec 2026: the service's 500s are watched as its own
 * faults, and Europe PMC's failure is not one): 504 when it did not answer
 * within `EUROPE_PMC_TIMEOUT_MS` (30 s, Java's wait unbounded); 502 for any
 * other failure of it (refused, unreachable, a name that does not exist, a
 * certificate, an answer that is not 200, cut short, not JSON, or a record
 * Java cannot read); 404 when it answered that it has no record of the id,
 * which is the asker's id and no one's failure; 500, Java's, only for
 * node's own fault (fetchFailure's null: a bug, too many open files, its
 * own resolver failing).
 */
type NoCitation = 404 | 500 | 502 | 504;

/** Whether Europe PMC's answer is a search that found nothing: no hits, an empty result list. */
function nothingFound(answer: unknown): boolean {
  const search = answer as { hitCount?: unknown; resultList?: { result?: unknown } } | null;
  const list = search?.resultList?.result;
  return search?.hitCount === 0 && Array.isArray(list) && list.length === 0;
}

/**
 * CitationController.getStaticCitationObject: Europe PMC's record of a
 * PubMed id, or why there is none (NoCitation), where Java gives null.
 */
async function staticCitationFor(
  id: string
): Promise<{ citation: Citation } | { failed: NoCitation }> {
  const query = new URLSearchParams();
  query.set('query', `src:med ext_id:${id}`);
  query.set('format', 'json');
  query.set('resultType', 'core');
  const base = settings.europePmcUrl();
  const deadline = AbortSignal.timeout(settings.europePmcTimeoutMs());
  // Java's try covers the request and every read of the answer, so anything
  // Europe PMC sends that Java cannot read is "unable to fetch". Only a name
  // we got wrong is a mistake of ours.
  let answer: unknown;
  try {
    const response = await fetch(`${base}?${query.toString()}`, { signal: deadline });
    if (response.status !== 200) {
      await response.body?.cancel();
      return { failed: 502 };
    }
    answer = await response.json();
  } catch (failure) {
    if (failure instanceof ReferenceError) throw failure;
    if (deadline.aborted) return { failed: 504 };
    // JSON that does not parse is Europe PMC's.
    if (failure instanceof SyntaxError) return { failed: 502 };
    const kind = fetchFailure(failure);
    if (kind === null) {
      console.warn("[content-node] a Europe PMC fetch failed by node's own fault:", failure);
      return { failed: 500 };
    }
    return { failed: kind === 'timed out' ? 504 : 502 };
  }
  try {
    return { citation: staticCitationFrom(answer) };
  } catch (failure) {
    if (failure instanceof ReferenceError) throw failure;
    // What Java's reading fails on is the record's; anything else is node's
    // own fault, Java's text 500 still (Java's catch takes every failure).
    if (failure instanceof UnreadableRecord || (failure as Failure).javaMessage !== undefined)
      return { failed: nothingFound(answer) ? 404 : 502 };
    console.warn("[content-node] reading Europe PMC's record failed by node's own fault:", failure);
    return { failed: 500 };
  }
}

/**
 * CitationController.exportCitation: the citation as a file to download --
 * BibTeX, RIS, or text for any other `ext` -- named for the id as given;
 * nothing at all, an empty 200, when there is no citation.
 */
function exportAnswer(
  request: Request,
  id: string,
  ext: string,
  date: string,
  citation: Citation | undefined,
  format: (citation: Citation, ext: string, date: string) => string
) {
  if (!citation) return { status: 200 };
  let body;
  try {
    body = format(citation, ext, date);
  } catch (failure) {
    return citationFailure(request, failure);
  }
  const [extension, type] =
    ext === 'bib'
      ? ['bib', 'application/x-bibtex']
      : ext === 'ris'
        ? ['ris', 'application/x-research-info-systems']
        : ['txt', 'text/plain'];
  return {
    status: 200,
    type: `${type};charset=UTF-8`,
    headers: {
      'Content-Disposition': tomcatHeader(
        `attachment; filename="reactome_citation_${id}.${extension}"`
      ),
    },
    body,
  };
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * exportIdentifier's dateAccessed: LocalDate.now() as "EEE MMM dd yyyy" in
 * English (day and month SHORT_STANDALONE), "Wed Dec 02 2026". LocalDate.now()
 * is the JVM's default zone. On beta that is UTC because the host's zone is
 * (Tomcat sets no user.timezone); other servers' zones were not checked. Node
 * answers this route on every deployment, so the day is always UTC's here,
 * whatever node's own zone: one sound, deterministic choice.
 */
export function javaToday(now = new Date()): string {
  const day = String(now.getUTCDate()).padStart(2, '0');
  return `${WEEKDAYS[now.getUTCDay()] as string} ${MONTHS[now.getUTCMonth()] as string} ${day} ${String(now.getUTCFullYear())}`;
}

export const citationEndpoints: Endpoint[] = [
  {
    path: '/ContentService/citation/pathway/{id}',
    // CitationController.pathwayCitation: the Pathway Browser's "cite this"
    // -- the pathway's citation and its image's, as a HashMap writes them;
    // {} for an id that is no event.
    handler: async (request) => {
      const raw = pathId(rawSegment(request, 4));
      const date = queryValues(request, 'dateAccessed');
      if (date.length === 0)
        return javaError(request, 400, 'BAD_REQUEST', requiredString('dateAccessed'));
      const { citation, failure } = await eventCitationOrFailure(request, raw);
      if (failure) return failure;
      return {
        status: 200,
        type: 'application/json',
        body: citation ? pathwayCitations(citation, date.join(',')) : {},
      };
    },
  },
  {
    path: '/ContentService/citation/static/{id}',
    produces: ['text', 'plain'],
    // CitationController.staticCitation: a paper's citation, by PubMed id,
    // from Europe PMC; Java's text when it cannot be had, with the status of
    // why (NoCitation) where Java's is 500.
    handler: async (request) => {
      const found = await staticCitationFor(pathId(rawSegment(request, 4)));
      if ('failed' in found)
        return {
          status: found.failed,
          type: 'text/plain;charset=UTF-8',
          body: 'Unable to fetch static citation',
        };
      const { citation } = found;
      let body;
      try {
        body = formatStaticCitation(citation, 'txt', null);
      } catch (failure) {
        return citationFailure(request, failure, true);
      }
      return { status: 200, type: 'text/plain;charset=UTF-8', body };
    },
  },
  {
    path: '/ContentService/citation/export',
    produces: null,
    // CitationController.export: a citation to download as BibTeX, RIS or
    // text, a pathway's or a paper's. Nothing to cite is an empty 200.
    handler: async (request) => {
      const flag = queryValues(request, 'isPathway');
      if (flag.length === 0)
        return javaError(
          request,
          400,
          'BAD_REQUEST',
          "Required request parameter 'isPathway' for method parameter type Boolean is not present"
        );
      const isPathway = springBoolean(flag);
      if (isPathway.error !== undefined)
        return javaError(request, 400, 'BAD_REQUEST', isPathway.error);
      if (isPathway.value === undefined)
        return javaError(
          request,
          400,
          'BAD_REQUEST',
          "Required request parameter 'isPathway' for method parameter type Boolean is present but converted to null"
        );
      const values: { id?: string; ext?: string; dateAccessed?: string } = {};
      for (const name of ['id', 'ext', 'dateAccessed'] as const) {
        const given = queryValues(request, name);
        if (given.length === 0) return javaError(request, 400, 'BAD_REQUEST', requiredString(name));
        values[name] = given.join(',');
      }
      let citation: Citation | undefined;
      if (isPathway.value) {
        // Set above, or the 400 was answered.
        const found = await eventCitationOrFailure(request, values.id as string);
        if (found.failure) return found.failure;
        citation = found.citation;
      } else {
        // Nothing to cite, whyever: Java's empty 200.
        const found = await staticCitationFor(values.id as string);
        citation = 'citation' in found ? found.citation : undefined;
      }
      return exportAnswer(
        request,
        values.id as string,
        values.ext as string,
        values.dateAccessed as string,
        citation,
        isPathway.value ? formatEventCitation : formatStaticCitation
      );
    },
  },
  {
    path: '/ContentService/citation/export/{id}',
    produces: null,
    // CitationController.exportIdentifier: an event's citation to download,
    // by its id in the path, accessed today (javaToday); `ext` defaults to
    // text. The query form's answers otherwise, isPathway=true's: nothing to
    // cite is an empty 200.
    handler: async (request) => {
      const raw = pathId(rawSegment(request, 4));
      // Spring's defaultValue, "txt", for no value or an empty one: text,
      // as exportAnswer writes for anything not bib or ris, '' included.
      const ext = queryValues(request, 'ext').join(',');
      const found = await eventCitationOrFailure(request, raw);
      if (found.failure) return found.failure;
      return exportAnswer(request, raw, ext, javaToday(), found.citation, formatEventCitation);
    },
  },
  {
    path: '/ContentService/citation/download',
    produces: ['text', 'plain'],
    // CitationController.downloadCitation: the citation the download page
    // offers for its files, naming the release, as StringHttpMessageConverter
    // writes it under the type negotiated from Accept -- in the charset that
    // names, if any. Spring's 406 and 500s for an Accept it cannot use
    // (negotiate, stringContentType); a database with no DBInfo is Java's
    // NullPointerException.
    handler: async (request) => {
      const negotiated = negotiate(request.get?.('accept'), ['text', 'plain']);
      if (negotiated.kind === 'not-acceptable')
        return javaError(
          request,
          406,
          'NOT_ACCEPTABLE',
          'Could not find acceptable representation'
        );
      if (negotiated.kind === 'failed')
        return javaError(request, 500, 'INTERNAL_SERVER_ERROR', negotiated.message);
      const version = await databaseVersion({ params: {}, query: {} });
      if (version.status !== 200) return unexpectedFailure(request);
      if (negotiated.kind === 'write-failed')
        return javaError(request, 500, 'INTERNAL_SERVER_ERROR', negotiated.message);
      const written = stringContentType(negotiated.media);
      if ('failure' in written)
        return javaError(request, 500, 'INTERNAL_SERVER_ERROR', written.failure);
      const text = `"Name of file", Reactome, ${String(version.body)}, https://reactome.org/download-data/`;
      const body = encodeText(text, written.charset);
      // A charset the JVM only reads (ISO-2022-CN): Java's 500, with no message.
      if (!body) return javaError(request, 500, 'INTERNAL_SERVER_ERROR', null);
      // Bytes, so the type is sent as written; counted, so a HEAD says how many.
      return {
        status: 200,
        type: written.type,
        headers: { 'Content-Length': String(body.length) },
        body,
      };
    },
  },
];
