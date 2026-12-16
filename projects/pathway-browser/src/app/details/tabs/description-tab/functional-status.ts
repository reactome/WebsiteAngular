import type {
  PlainEntityFunctionalStatus,
  PlainFunctionalStatus,
} from '../../../model/graph/plain.model';

/** A term the status is made of, in words: its name, definition and synonyms. */
export interface StatusTerm {
  name: string;
  definition?: string;
  synonyms: string[];
}

/** The status's structural variant: a Sequence Ontology term, with its id and link. */
export interface StructuralVariant extends StatusTerm {
  /** "SO:0001910", when the answer gives its database and identifier. */
  id?: string;
  url?: string;
}

/**
 * One functional status (#1424): its name, its type ("gain of function") and
 * its structural variant ("frameshift truncation", SO:0001910), as the old
 * pathway browser showed them. A status read only from its entity's answer
 * has its name alone.
 */
export interface FunctionalStatusDetail {
  dbId: number;
  name: string;
  type?: StatusTerm;
  variant?: StructuralVariant;
}

/**
 * A disease event's functional status as its section shows it (#1397): the
 * entity that has it and what it is ("loss of function via point mutation"),
 * as the old pathway browser showed them.
 */
export interface FunctionalStatusRow {
  dbId: number;
  /** The disease entity, when the answer names one (not just its dbId). */
  entity?: { stId: string; displayName: string };
  /** Each status, its name in words, with what its own answer adds (#1424). */
  statuses: FunctionalStatusDetail[];
}

/** The terms' own spelling, "loss_of_function via point_mutation", in words. */
const inWords = (term: string): string => term.replace(/_/g, ' ');

/**
 * A Sequence Ontology term's page. The answer's own `url`, under
 * sequenceontology.org/miso/current_release, is not found (checked 16 Dec
 * 2026); the ontology's browser answers the same id.
 */
const SEQUENCE_ONTOLOGY_TERM = 'https://www.sequenceontology.org/browser/current_release/term/';

function variantLink(
  databaseName?: string,
  identifier?: string,
  url?: string
): { id?: string; url?: string } {
  if (!databaseName || !identifier) return url ? { url } : {};
  const id = `${databaseName}:${identifier}`;
  if (databaseName === 'SO') return { id, url: `${SEQUENCE_ONTOLOGY_TERM}${id}/` };
  return url ? { id, url } : { id };
}

/** A functional status's own answer (/data/query/{id}), in words. */
export function functionalStatusDetail(status: PlainFunctionalStatus): FunctionalStatusDetail {
  const { functionalStatusType: type, structuralVariant: variant } = status;
  return {
    dbId: status.dbId,
    name: inWords(status.displayName),
    ...(typeof type === 'object' && {
      type: {
        // A type's first name is its name, the others its synonyms.
        name: inWords(type.name?.[0] ?? type.displayName),
        ...(type.definition && { definition: type.definition }),
        synonyms: (type.name ?? []).slice(1).map(inWords),
      },
    }),
    ...(typeof variant === 'object' && {
      variant: {
        name: inWords(variant.name?.[0] ?? variant.displayName),
        ...(variant.definition && { definition: variant.definition }),
        synonyms: variant.synonym ?? [],
        ...variantLink(variant.databaseName, variant.identifier, variant.url),
      },
    }),
  };
}

export function functionalStatusRow(answer: PlainEntityFunctionalStatus): FunctionalStatusRow {
  // In the plain answer an object written already is repeated as its dbId.
  const entity = typeof answer.diseaseEntity === 'object' ? answer.diseaseEntity : undefined;
  return {
    dbId: answer.dbId,
    ...(entity && { entity: { stId: entity.stId, displayName: entity.displayName } }),
    statuses: (answer.functionalStatus ?? []).flatMap((status) =>
      typeof status === 'object' ? [functionalStatusDetail(status)] : []
    ),
  };
}
