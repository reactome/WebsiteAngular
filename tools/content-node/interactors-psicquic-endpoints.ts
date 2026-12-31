/**
 * /interactors/psicquic/molecule(s)/{resource}/...: interactors from a
 * PSICQUIC service in the registry, as the Java ContentService's
 * PsicquicInteractionsController answers them (spec 033 T014, research
 * R1 §1-§11), from the parts T007-T013 ported:
 *
 * - each accession's MITAB fetched from the resource (psicquic-fetch), read
 *   (psicquic-mitab), clustered (psicquic-cluster), scored (psicquic-score)
 *   and made interactions by the resource's client (psicquic-clients), then
 *   filtered, de-duplicated, ordered and written as Java writes them
 *   (psicquic-answer);
 * - a complete answer kept a day and shared (psicquic-cache).
 *
 * What a failure does is Java's, per operation (§11): a GET, or a POST
 * summary, fails with the failure's message; a POST for details leaves out
 * an accession whose fetch failed and answers the rest. A failure of the
 * server is answered 502, 503 or 504 where Java answers 500 (`answered`).
 * Where node differs
 * -- the registry's reading every five minutes, not a lookup per request;
 * a timeout on each fetch; at most a few fetches at once per server -- is
 * research R3, declared.
 */
import { SERVICE_FAILED, UNEXPECTED, javaError, unexpectedFailure } from './answers.ts';
import { plainIds } from './body.ts';
import type { Endpoint, Request } from './endpoint.ts';
import { hashSetOf } from './java-text.ts';
import {
  JavaAnswerFailure,
  countOf,
  detailsJson,
  detailsOf,
  postOrder,
  summaryJson,
} from './psicquic-answer.ts';
import { cacheKey, cachedAnswer, type Made } from './psicquic-cache.ts';
import { JavaNumberFormat, clientFor } from './psicquic-clients.ts';
import { clusterInteractions } from './psicquic-cluster.ts';
import { PsicquicFailure, fetchInteractions, serviceAddress } from './psicquic-fetch.ts';
import type { MitabInteraction } from './psicquic-mitab.ts';
import { ontologyTerms } from './psicquic-score.ts';
import { settings } from './settings.ts';
import { pathId, rawSegment } from './spring.ts';
import { plainText, plainTextProblem, unreadableCharset } from '../java-compat/spring-text.ts';

/**
 * `work` for each item, at most `limit` at once, results in the items' order.
 * One request never holds more of a server's places than it may use at
 * once, so one pathway's hundreds of proteins wait in its own line, not in
 * the server's queue, which they would fill and fail.
 */
async function eachLimited<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>) {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return results;
}

/** A service listed with no address: Java's NullPointerException, answered as "Something unexpected happened". */
class NoAddress extends Error {}

type Fetched = { lines: MitabInteraction[] } | { failure: unknown };

/** Each accession's MITAB, or why its fetch failed, in the accessions' order. */
function fetchAll(restUrl: string, accs: string[]): Promise<Fetched[]> {
  return eachLimited(accs, settings.psicquicPerServer(), async (acc): Promise<Fetched> => {
    try {
      return { lines: await fetchInteractions(restUrl, acc) };
    } catch (failure) {
      return { failure };
    }
  });
}

/**
 * The details for accessions in Java's order (InteractionClusterImpl
 * getInteraction): the resource looked up once, before any fetch; a
 * failed fetch fails the whole answer for a GET (`dropFailed` false) and
 * leaves the accession out for a POST, whose order is postOrder's.
 */
async function details(resource: string, accs: string[], dropFailed: boolean): Promise<Made> {
  const restUrl = serviceAddress(resource);
  if (restUrl === null) {
    // The POST's loop catches the NullPointerException for each accession,
    // so all are left out; the GET's reaches the handler.
    if (!dropFailed) throw new NoAddress(resource);
    return { body: detailsJson(resource, []), complete: accs.length === 0 };
  }
  const fetched = await fetchAll(restUrl, accs);
  const byAcc = new Map(accs.map((acc, i) => [acc, fetched[i] as Fetched]));
  if (!dropFailed) for (const result of fetched) if ('failure' in result) throw result.failure;
  const databases = clientFor(resource).databases;
  const order = dropFailed ? postOrder(accs, (acc) => 'lines' in (byAcc.get(acc) ?? {})) : accs;
  const entities = order.map((acc): [string, ReturnType<typeof detailsOf>] => {
    const result = byAcc.get(acc);
    const lines = result && 'lines' in result ? result.lines : [];
    return [acc, detailsOf(acc, resource, clusterInteractions(lines, databases), ontologyTerms())];
  });
  return { body: detailsJson(resource, entities), complete: order.length === accs.length };
}

/**
 * The counts for accessions in Java's order (countInteraction): each looked
 * up, fetched and counted in turn, the first failure in that order failing
 * the answer, as Java stops at it. Node fetches them at once, a few at a
 * time; what is answered is the same. No accession, no lookup.
 */
async function summary(resource: string, accs: string[]): Promise<Made> {
  if (accs.length === 0) return { body: summaryJson(resource, []), complete: true };
  const restUrl = serviceAddress(resource);
  // Java's NullPointerException: "Something unexpected happened".
  if (restUrl === null) throw new NoAddress(resource);
  const fetched = await fetchAll(restUrl, accs);
  const counts = accs.map((acc, i): [string, number] => {
    const result = fetched[i] as Fetched;
    if ('failure' in result) throw result.failure;
    return [acc, countOf(resource, clusterInteractions(result.lines), ontologyTerms())];
  });
  return { body: summaryJson(resource, counts), complete: true };
}

/**
 * A failure as GlobalExceptionHandler answers it, its message, or thrown on
 * as unexpected; but with the status of a third-party server's failure
 * where Java answers 500 (decided 1 Dec 2026, psicquic-fetch's comment):
 * the fetch's own status (502, 503 or 504), and 502 for the server's data
 * that Java fails on, a score that is no number or what Toolbox cannot
 * write. The registry's failures stay Java's 500.
 */
async function answered(request: Request, answer: () => Promise<string>) {
  try {
    return { status: 200, serialised: await answer(), type: 'application/json' };
  } catch (failure) {
    if (failure instanceof PsicquicFailure)
      return failure.status === 500
        ? javaError(request, 500, 'INTERNAL_SERVER_ERROR', failure.message)
        : javaError(request, failure.status, SERVICE_FAILED[failure.status], failure.message);
    if (failure instanceof JavaNumberFormat)
      return javaError(request, 502, SERVICE_FAILED[502], failure.message);
    if (failure instanceof NoAddress) return unexpectedFailure(request);
    // Toolbox's own exceptions writing the answer (an evidence with no
    // database), on the server's data: the 502, with Java's message.
    if (failure instanceof JavaAnswerFailure)
      return javaError(
        request,
        502,
        SERVICE_FAILED[502],
        failure.nullPointer ? UNEXPECTED : failure.message
      );
    throw failure;
  }
}

/**
 * A POST's accessions as the controller reads them: text/plain only, the
 * body split and trimmed into a HashSet, whose order is Java's. The answer,
 * when the request is refused.
 */
function postedAccessions(request: Request, method: string) {
  const contentType = request.get?.('content-type');
  const problem = plainTextProblem(contentType);
  if (problem) return { answer: javaError(request, 415, 'UNSUPPORTED_MEDIA_TYPE', problem) };
  if (request.tooLarge)
    return {
      answer: javaError(request, 413, 'PAYLOAD_TOO_LARGE', 'More than 10MB of accessions'),
    };
  if (!Buffer.isBuffer(request.body) || request.body.length === 0)
    return {
      answer: javaError(
        request,
        422,
        'UNPROCESSABLE_ENTITY',
        `Required request body is missing: public org.reactome.server.service.model.interactors.Interactors org.reactome.server.service.controller.interactors.PsicquicInteractionsController.${method}(java.lang.String,java.lang.String) throws org.reactome.server.interactors.exception.PsicquicQueryException,psidev.psi.mi.tab.PsimiTabException,org.hupo.psi.mi.psicquic.registry.client.PsicquicRegistryClientException,org.reactome.server.interactors.exception.PsicquicResourceNotFoundException`
      ),
    };
  const text = plainText(request.body, contentType);
  if (text === undefined)
    return {
      answer: javaError(request, 415, 'UNSUPPORTED_MEDIA_TYPE', unreadableCharset(contentType)),
    };
  return { accs: [...hashSetOf(plainIds(text)).keys()] };
}

/** Errors' `url` is the request's own, which differs between node and Java's host. */
const DIFFERS = [/: \.url: /];

export const interactorsPsicquicEndpoints: Endpoint[] = [
  {
    path: '/ContentService/interactors/psicquic/molecule/{resource}/{acc}/details',
    sample: 'Q14204',
    samplePath: { resource: 'MINT', acc: 'Q14204' },
    differs: DIFFERS,
    /** One accession's interactors from a PSICQUIC resource; any failure is the answer's. */
    handler: (request) => {
      const resource = pathId(rawSegment(request, 5));
      const acc = pathId(rawSegment(request, 6));
      return answered(request, () =>
        cachedAnswer(cacheKey('details of one', resource, [acc]), () =>
          details(resource, [acc], false)
        )
      );
    },
  },
  {
    path: '/ContentService/interactors/psicquic/molecules/{resource}/details',
    method: 'post',
    consumes: [['text', 'plain']],
    sample: 'MINT',
    samplePath: { resource: 'MINT' },
    sampleBody: 'P04637,Q14204,Q13409',
    differs: DIFFERS,
    /**
     * Interactors for many accessions, which the Pathway Browser asks for a
     * diagram's proteins when a PSICQUIC resource is chosen. An accession
     * whose fetch failed is left out, as Java's worker drops it, and the
     * answer is then not kept.
     */
    handler: (request) => {
      const resource = pathId(rawSegment(request, 5));
      const posted = postedAccessions(request, 'getProteinsDetailsByResource');
      if (posted.answer) return posted.answer;
      const { accs } = posted;
      return answered(request, () =>
        cachedAnswer(cacheKey('details', resource, accs), () => details(resource, accs, true))
      );
    },
  },
  {
    path: '/ContentService/interactors/psicquic/molecule/{resource}/{acc}/summary',
    sample: 'Q14204',
    samplePath: { resource: 'MINT', acc: 'Q14204' },
    differs: DIFFERS,
    /** How many interactors one accession has in a PSICQUIC resource. */
    handler: (request) => {
      const resource = pathId(rawSegment(request, 5));
      const acc = pathId(rawSegment(request, 6));
      return answered(request, () =>
        cachedAnswer(cacheKey('summary', resource, [acc]), () => summary(resource, [acc]))
      );
    },
  },
  {
    path: '/ContentService/interactors/psicquic/molecules/{resource}/summary',
    method: 'post',
    consumes: [['text', 'plain']],
    sample: 'MINT',
    samplePath: { resource: 'MINT' },
    sampleBody: 'P04637,Q14204,Q13409',
    differs: DIFFERS,
    /**
     * How many interactors each of many accessions has: the Pathway
     * Browser's per-resource counts, which took Java 6-21 s a resource.
     */
    handler: (request) => {
      const resource = pathId(rawSegment(request, 5));
      const posted = postedAccessions(request, 'getProteinsSummaryByResource');
      if (posted.answer) return posted.answer;
      const { accs } = posted;
      return answered(request, () =>
        cachedAnswer(cacheKey('summary', resource, accs), () => summary(resource, accs))
      );
    },
  },
];
