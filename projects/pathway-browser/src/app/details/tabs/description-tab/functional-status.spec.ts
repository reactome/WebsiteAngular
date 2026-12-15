import { describe, expect, it } from 'vitest';
import { functionalStatusRow } from './functional-status';
import type { PlainEntityFunctionalStatus } from '../../../model/graph/plain.model';

// Built on /data/query/5683662's answer (release 98): the functional status
// of "Defective ABCA3 does not transport PC, PG from ER membrane to lamellar
// body" (R-HSA-5683672). Its second status is written here as a bare dbId,
// the way the plain answer repeats an object it has already written, which
// the real answer does not do for this one: that case is constructed.
const ABCA3: PlainEntityFunctionalStatus = {
  dbId: 5683662,
  displayName: 'loss_of_function of ABCA3 mutants [lamellar body membrane]',
  functionalStatus: [
    {
      dbId: 2250307,
      displayName: 'loss_of_function via point_mutation',
      className: 'FunctionalStatus',
      schemaClass: 'FunctionalStatus',
    },
    // Written already elsewhere in the answer: its dbId alone.
    2409052,
  ],
  diseaseEntity: {
    dbId: 5683704,
    displayName: 'ABCA3 mutants [lamellar body membrane]',
    stId: 'R-HSA-5683704',
    className: 'Set',
    schemaClass: 'DefinedSet',
  },
  className: 'EntityFunctionalStatus',
  schemaClass: 'EntityFunctionalStatus',
};

describe('functionalStatusRow', () => {
  it('names the disease entity and its status in words', () => {
    expect(functionalStatusRow(ABCA3)).toEqual({
      dbId: 5683662,
      entity: { stId: 'R-HSA-5683704', displayName: 'ABCA3 mutants [lamellar body membrane]' },
      statuses: ['loss of function via point mutation'],
    });
  });

  it('has no entity where the answer gives only its dbId', () => {
    expect(functionalStatusRow({ ...ABCA3, diseaseEntity: 5683704 }).entity).toBeUndefined();
  });
});
