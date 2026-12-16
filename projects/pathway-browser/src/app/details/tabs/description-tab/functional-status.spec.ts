import { describe, expect, it } from 'vitest';
import { functionalStatusDetail, functionalStatusRow } from './functional-status';
import type {
  PlainEntityFunctionalStatus,
  PlainFunctionalStatus,
} from '../../../model/graph/plain.model';
import type { SequenceOntology } from '../../../../../../contract/graph.ts';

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
      statuses: [{ dbId: 2250307, name: 'loss of function via point mutation' }],
    });
  });

  it('has no entity where the answer gives only its dbId', () => {
    expect(functionalStatusRow({ ...ABCA3, diseaseEntity: 5683704 }).entity).toBeUndefined();
  });
});

// /data/query/2775827's answer (beta, 16 Dec 2026): one of the two functional
// statuses of "NICD1 PEST domain mutants translocate from cytosol to nucleus"
// (R-HSA-2769015), the example of #1424.
const FRAMESHIFT_TRUNCATION: SequenceOntology<number> = {
  dbId: 2318494,
  displayName: 'frameshift_truncation',
  databaseName: 'SO',
  definition:
    'A frameshift variant that causes the translational reading frame to be shortened relative to the reference feature.',
  identifier: '0001910',
  name: ['frameshift_truncation'],
  synonym: ['frameshft truncation'],
  url: 'http://www.sequenceontology.org/miso/current_release/term/SO:0001910',
  className: 'SequenceOntology',
  schemaClass: 'SequenceOntology',
};

const FRAMESHIFT: PlainFunctionalStatus = {
  dbId: 2775827,
  displayName: 'gain_of_function via frameshift_truncation',
  functionalStatusType: {
    dbId: 2426108,
    displayName: 'gain_of_function',
    name: ['gain_of_function'],
    className: 'FunctionalStatusType',
    schemaClass: 'FunctionalStatusType',
  },
  structuralVariant: FRAMESHIFT_TRUNCATION,
  className: 'FunctionalStatus',
  schemaClass: 'FunctionalStatus',
};

describe('functionalStatusDetail', () => {
  it('reads the status type and the structural variant, in words', () => {
    expect(functionalStatusDetail(FRAMESHIFT)).toEqual({
      dbId: 2775827,
      name: 'gain of function via frameshift truncation',
      type: { name: 'gain of function', synonyms: [] },
      variant: {
        name: 'frameshift truncation',
        definition:
          'A frameshift variant that causes the translational reading frame to be shortened relative to the reference feature.',
        synonyms: ['frameshft truncation'],
        id: 'SO:0001910',
        // Not the answer's url, which is not found.
        url: 'https://www.sequenceontology.org/browser/current_release/term/SO:0001910/',
      },
    });
  });

  // Constructed: the example's type has one name and no definition.
  it("takes a type's other names for its synonyms", () => {
    const type = {
      dbId: 2426108,
      displayName: 'gain_of_function',
      name: ['gain_of_function', 'activating'],
      definition: 'A change that adds to what the product does.',
      className: 'FunctionalStatusType',
      schemaClass: 'FunctionalStatusType' as const,
    };
    expect(functionalStatusDetail({ ...FRAMESHIFT, functionalStatusType: type }).type).toEqual({
      name: 'gain of function',
      definition: 'A change that adds to what the product does.',
      synonyms: ['activating'],
    });
  });

  it("keeps the answer's link for a term of another ontology", () => {
    const variant = {
      ...FRAMESHIFT_TRUNCATION,
      databaseName: 'XO',
      url: 'https://example.org/XO_1',
    };
    expect(
      functionalStatusDetail({ ...FRAMESHIFT, structuralVariant: variant }).variant
    ).toMatchObject({ id: 'XO:0001910', url: 'https://example.org/XO_1' });
  });

  it('has the name alone where the answer names its parts by dbId', () => {
    expect(
      functionalStatusDetail({
        ...FRAMESHIFT,
        functionalStatusType: 2426108,
        structuralVariant: 2318494,
      })
    ).toEqual({ dbId: 2775827, name: 'gain of function via frameshift truncation' });
  });
});
