/**
 * An upload's token read (spec 033 T022): the interactors its stored pairs
 * hold for each accession, written as the Java ContentService's
 * TokenController answers them. A leaf, so both the service's thread and a
 * worker (custom-interactors-worker, for a large token's file) answer with
 * it.
 *
 * Each accession in turn as CustomInteractorManager does it: the
 * identifier's stored set copied into a HashSet<CustomInteraction>
 * (CustomResource.get), those whose stored A or B is the accession copied
 * into another, each turned into interactor-core's Interaction -- its
 * accessions and aliases given back as Interactor gives them (quotes
 * removed, `-` no accession; an empty alias none, upper-cased by JDK 11,
 * none when it is the accession) and the accession on side A when it is A's
 * accession so given -- then sorted by score (a missing one first), stably,
 * and reversed.
 */
import type { StoredPairs } from './custom-interactors-store.ts';
import { JavaHashMap } from '../java-compat/java-hashmap.ts';
import { javaUpperCase } from './java-upper-case.ts';
import { type AnswerInteraction, detailsJson } from './psicquic-answer.ts';

/** TokenController's CUSTOM_RESOURCE_NAME: the resource a token's URLs are made for. */
export const CUSTOM = 'custom';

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

/** The answer to a read of an upload's token for these accessions, in their order. */
export const pairsAnswer = (token: string, stored: StoredPairs, accessions: string[]): string =>
  detailsJson(
    token,
    accessions.map((acc) => [acc, pairInteractions(stored, acc)]),
    CUSTOM
  );
