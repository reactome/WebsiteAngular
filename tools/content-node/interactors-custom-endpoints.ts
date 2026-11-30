/**
 * /interactors/token/{token}: the interactors a custom set holds, as the Java
 * ContentService's TokenController answers them (spec 033 T022; content-service
 * 7b9eceb's CustomInteractorManager and InteractionManager, interactor-core
 * 1.1.5). A token names one of two things in the store (custom-interactors-store):
 *
 * - **An upload's pairs**, answered from `byIdentifier`, each accession in
 *   turn as CustomInteractorManager does it: the identifier's stored set
 *   copied into a HashSet<CustomInteraction> (CustomResource.get), those
 *   whose stored A or B is the accession copied into another, each turned
 *   into interactor-core's Interaction -- its accessions and aliases given
 *   back as Interactor gives them (quotes removed, `-` no accession; an empty
 *   alias none, upper-cased by JDK 11, none when it is the accession) and
 *   the accession on side A when it is A's accession so given -- then sorted
 *   by score (a missing one first), stably, and reversed.
 * - **A custom PSICQUIC service**, asked live: for each accession in turn,
 *   the service's address followed by the accession as URLEncoder encodes it
 *   (no `interactor/`), fetched by user-address-fetch (the bounds node adds
 *   to an address a visitor gave), read, clustered and scored with the
 *   generic client, as a registry resource's details are; the first failure
 *   fails the answer, the 500 "Error querying your PSICQUIC Resource: "
 *   followed by Java's exception. A complete answer is kept by the PSICQUIC
 *   cache, keyed by the service's address.
 *
 * Both are written by psicquic-answer, as InteractionManager writes them:
 * `resource` the token, the URLs `custom`'s, and the entities in the order
 * of Java's HashMap of answers -- which is the accessions' HashSet order: the
 * same keys, put in the order that set gives them. An unknown token is the
 * envelope's 404.
 *
 * **Declared** (for T026): a failure only node has -- an address that is not
 * public, the deadline (PSICQUIC_TIMEOUT_MS), an answer over UPLOAD_MAX_BYTES,
 * a scheme other than http or https, a certificate that does not check, more
 * than five redirects -- is the same 500 with node's reason after the
 * prefix, where Java would have fetched it. A name that does not resolve, a
 * connection refused and an answer of 400 or more give Java's own exception.
 * A request's accessions are fetched one after another, as Java fetches
 * them, each within its own deadline.
 */
import { javaError, unexpectedFailure } from './answers.ts';
import { plainIds, plainText, plainTextProblem, unreadableCharset } from './body.ts';
import { type StoredPairs, StoreRefusal, readToken } from './custom-interactors-store.ts';
import type { Endpoint, Request } from './endpoint.ts';
import { JavaHashMap } from './java-hashmap.ts';
import { hashSetOf } from './java-text.ts';
import { javaUpperCase } from './java-upper-case.ts';
import {
  type AnswerInteraction,
  JavaAnswerFailure,
  detailsJson,
  detailsOf,
} from './psicquic-answer.ts';
import { cacheKey, cachedAnswer } from './psicquic-cache.ts';
import { JavaNumberFormat, clientFor } from './psicquic-clients.ts';
import { clusterInteractions } from './psicquic-cluster.ts';
import { javaUrlEncode } from './psicquic-fetch.ts';
import { MitabError, readMitab } from './psicquic-mitab.ts';
import { ontologyTerms } from './psicquic-score.ts';
import { settings } from './settings.ts';
import { pathId, rawSegment } from './spring.ts';
import { AddressRefusal, fetchUserAddress } from './user-address-fetch.ts';

/** TokenController's CUSTOM_RESOURCE_NAME: the resource a token's URLs are made for. */
const CUSTOM = 'custom';
/** InteractorConstant.GENERIC_CLIENT_FACTORY: no client has the name, so the generic one. */
const GENERIC = 'GENERIC';

type Pair = StoredPairs['pairs'][number];

/**
 * A HashSet<CustomInteraction> of these pairs, added in this order, in its
 * iteration order: equal whichever way round A and B are, its hash
 * hA × hB, the one already there kept.
 */
function customInteractions(pairs: Iterable<Pair>): Pair[] {
  const hashes = new Map<string, number>();
  const set = new JavaHashMap<string, Pair>({ hash: (key) => hashes.get(key) ?? 0 });
  for (const pair of pairs) {
    const key = JSON.stringify(pair.idA < pair.idB ? [pair.idA, pair.idB] : [pair.idB, pair.idA]);
    hashes.set(key, Math.imul(JavaHashMap.stringHash(pair.idA), JavaHashMap.stringHash(pair.idB)));
    if (!set.has(key)) set.set(key, pair);
  }
  return [...set.values()];
}

/** Interactor.setAcc then getAcc: quotes removed; `-` is the IntAct id, which a custom pair has none of. */
const accessionOf = (stored: string): string | null =>
  stored === '-' ? null : stored.replaceAll('"', '');

/**
 * The alias Interactor keeps (setAlias): none for an empty one, else
 * upper-cased by JDK 11 and quotes removed; and none when it is then the
 * accession, as getAliasWithoutSpecies reads it.
 */
function aliasOf(stored: string | null, accession: string | null): string | null {
  const alias = stored ? javaUpperCase(stored).replaceAll('"', '') : null;
  return alias === accession ? null : alias;
}

/** Interaction.compareTo: a missing score first, then Double.compareTo (-0.0 below 0.0, NaN above all). */
function compareScores(a: number | null, b: number | null): number {
  if (a === null) return b === null ? 0 : -1;
  if (b === null) return 1;
  if (a < b) return -1;
  if (a > b) return 1;
  if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1;
  if (Number.isNaN(b)) return -1;
  if (Object.is(a, b)) return 0;
  return Object.is(a, -0) ? -1 : 1;
}

/** One accession's interactions from an upload's pairs (getInteractorFromCustomResource, convertCustomInteraction). */
function pairInteractions(stored: StoredPairs, accession: string): AnswerInteraction[] {
  const copied = customInteractions(
    (stored.byIdentifier.get(accession) ?? []).flatMap((index) => stored.pairs[index] ?? [])
  );
  const named = customInteractions(
    copied.filter((pair) => accession === pair.idA || accession === pair.idB)
  );
  const interactions = named.map((pair) => {
    const [a, b] = [accessionOf(pair.idA), accessionOf(pair.idB)];
    return {
      partner:
        accession === a
          ? { acc: b, alias: aliasOf(pair.aliasB, b) }
          : { acc: a, alias: aliasOf(pair.aliasA, a) },
      score: pair.confidence,
      evidences: pair.evidence,
    };
  });
  // Array.prototype.sort is stable, as Collections.sort is.
  return interactions.sort((x, y) => compareScores(x.score, y.score)).reverse();
}

/** A custom PSICQUIC service's failure, Java's exception as its message (the 500's after the prefix). */
class CustomPsicquicFailure extends Error {}
/** An IllegalArgumentException that escapes the reader (a blank line): its message is the 500's. */
class JavaIllegalArgument extends Error {}

/**
 * The MITAB a custom service answers for one accession, read, or the
 * failure Java's would be.
 */
async function customMitab(address: string) {
  let content: Buffer;
  try {
    content = await fetchUserAddress(address, {
      timeoutMs: settings.psicquicTimeoutMs(),
      maxBytes: settings.uploadMaxBytes(),
    });
  } catch (caught) {
    if (caught instanceof AddressRefusal)
      throw new CustomPsicquicFailure(caught.javaException ?? caught.message, { cause: caught });
    throw caught;
  }
  try {
    return readMitab(content.toString('utf8'));
  } catch (caught) {
    if (!(caught instanceof MitabError)) throw caught;
    if (caught.kind === 'blank') throw new JavaIllegalArgument(caught.message);
    throw new CustomPsicquicFailure(`psidev.psi.mi.tab.PsimiTabException: ${caught.javaMessage}`);
  }
}

/**
 * InteractionClusterImpl.getInteractionFromCustomPsicquic: each accession in
 * turn, its details as a registry resource's, with the generic client.
 */
async function customPsicquic(url: string, accessions: string[]) {
  const { databases } = clientFor(GENERIC);
  const answered: [string, AnswerInteraction[]][] = [];
  for (const accession of accessions) {
    const lines = await customMitab(`${url}${javaUrlEncode(accession)}`);
    const clusters = clusterInteractions(lines, databases);
    answered.push([accession, detailsOf(accession, GENERIC, clusters, ontologyTerms())]);
  }
  return answered;
}

/** The start of an answer written for no resource, which a token's own replaces. */
const NO_RESOURCE = '{"resource":""';

/** The answer for a token's accessions, or null for an unknown token. */
async function tokenAnswer(token: string, accessions: string[]): Promise<string | null> {
  const stored = await readToken(token);
  if (stored === null) return null;
  if (stored.kind === 'pairs')
    return detailsJson(
      token,
      accessions.map((acc) => [acc, pairInteractions(stored, acc)]),
      CUSTOM
    );
  // Kept for the address, whichever token names it: written for none, then this one's.
  const body = await cachedAnswer(cacheKey('custom', stored.url, accessions), async () => ({
    body: detailsJson('', await customPsicquic(stored.url, accessions), CUSTOM),
    complete: true,
  }));
  return detailsJson(token, []).slice(0, -1) + body.slice(NO_RESOURCE.length);
}

/**
 * A POST's accessions as the controller reads them: text/plain only, the
 * body split and trimmed into a HashSet, whose order is Java's. The answer,
 * when the request is refused.
 */
function postedAccessions(request: Request) {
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
        'Required request body is missing: public org.reactome.server.service.model.interactors.Interactors org.reactome.server.service.controller.interactors.TokenController.getInteractors(java.lang.String,java.lang.String) throws org.reactome.server.interactors.exception.CustomPsicquicInteractionClusterException'
      ),
    };
  const text = plainText(request.body, contentType);
  if (text === undefined)
    return {
      answer: javaError(request, 415, 'UNSUPPORTED_MEDIA_TYPE', unreadableCharset(contentType)),
    };
  return { accessions: [...hashSetOf(plainIds(text)).keys()] };
}

/** A failure as GlobalExceptionHandler answers it, or thrown on as unexpected. */
function failureAnswer(request: Request, failure: unknown) {
  if (failure instanceof CustomPsicquicFailure)
    return javaError(
      request,
      500,
      'INTERNAL_SERVER_ERROR',
      `Error querying your PSICQUIC Resource: ${failure.message}`
    );
  if (failure instanceof JavaAnswerFailure && failure.nullPointer)
    return unexpectedFailure(request);
  if (
    failure instanceof JavaAnswerFailure ||
    failure instanceof JavaIllegalArgument ||
    failure instanceof JavaNumberFormat
  )
    return javaError(request, 500, 'INTERNAL_SERVER_ERROR', failure.message);
  if (failure instanceof StoreRefusal)
    return javaError(request, failure.status, failure.reason, failure.message);
  throw failure;
}

export const interactorsCustomEndpoints: Endpoint[] = [
  {
    path: '/ContentService/interactors/token/{token}',
    method: 'post',
    consumes: [['text', 'plain']],
    // T002's tuple upload on beta, which T018 converts.
    sample: '24f1b76d30f02fb8a20cfef93cf2cded',
    samplePath: { token: '24f1b76d30f02fb8a20cfef93cf2cded' },
    sampleBody: 'P04637,Q14204,Q13409',
    // Errors' `url` is the request's own, which differs between node and Java's host.
    differs: [/: \.url: /],
    /**
     * The interactors a custom set holds for each accession: the Pathway
     * Browser's overlay of a visitor's own upload or PSICQUIC service.
     */
    handler: async (request) => {
      const posted = postedAccessions(request);
      if (posted.answer) return posted.answer;
      const token = pathId(rawSegment(request, 4));
      try {
        const answer = await tokenAnswer(token, posted.accessions);
        if (answer === null)
          return javaError(request, 404, 'NOT_FOUND', `Token [${token}] not found`);
        return { status: 200, serialised: answer, type: 'application/json' };
      } catch (failure) {
        return failureAnswer(request, failure);
      }
    },
  },
];
