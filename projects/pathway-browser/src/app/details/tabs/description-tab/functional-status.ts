import type { PlainEntityFunctionalStatus } from '../../../model/graph/plain.model';

/**
 * A disease event's functional status as its section shows it (#1397): the
 * entity that has it and what it is ("loss of function via point mutation"),
 * as the old pathway browser showed them.
 */
export interface FunctionalStatusRow {
  dbId: number;
  /** The disease entity, when the answer names one (not just its dbId). */
  entity?: { stId: string; displayName: string };
  /** Each status, in words: the terms are written with underscores. */
  statuses: string[];
}

/** The terms' own spelling, "loss_of_function via point_mutation", in words. */
const inWords = (term: string): string => term.replace(/_/g, ' ');

export function functionalStatusRow(answer: PlainEntityFunctionalStatus): FunctionalStatusRow {
  // In the plain answer an object written already is repeated as its dbId.
  const entity = typeof answer.diseaseEntity === 'object' ? answer.diseaseEntity : undefined;
  return {
    dbId: answer.dbId,
    ...(entity && { entity: { stId: entity.stId, displayName: entity.displayName } }),
    statuses: (answer.functionalStatus ?? []).flatMap((status) =>
      typeof status === 'object' ? [inWords(status.displayName)] : []
    ),
  };
}
