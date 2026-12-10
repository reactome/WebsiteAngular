import { describe, expect, it } from 'vitest';
import type { SearchEntry, ShownGroup } from '../../../model/search.model';
import { bestMatchOf, plainText } from './best-match';

// Spec 034, FR-012: a query that names one gene or protein exactly is led by a
// best-match card; anything else is not. The entry is the search's first, as
// the service answered "TP53" (its highlighting kept).

const TP53: SearchEntry = {
  dbId: '69488',
  stId: 'R-HSA-69488',
  id: 'R-HSA-69488',
  name: '<span class="highlighting" >TP53</span>',
  type: 'Protein',
  exactType: 'ReferenceGeneProduct',
  species: ['Homo sapiens'],
  referenceName: '<span class="highlighting" >TP53</span>',
  referenceIdentifier: 'P04637',
  hasReferenceEntity: true,
  databaseName: 'UniProt',
};

const groups = (...entries: SearchEntry[]): ShownGroup[] => [
  { typeName: 'Protein', entries, entriesCount: entries.length, rowCount: entries.length },
];

describe('bestMatchOf', () => {
  it('finds the first entry by its name, case aside, and around spaces', () => {
    expect(bestMatchOf('tp53', groups(TP53))).toBe(TP53);
    expect(bestMatchOf('  TP53 ', groups(TP53))).toBe(TP53);
  });

  it('finds it by its UniProt accession, and by its gene name', () => {
    expect(bestMatchOf('p04637', groups(TP53))).toBe(TP53);
    const named = { ...TP53, name: 'Cellular tumor antigen p53' };
    expect(bestMatchOf('TP53', groups(named))).toBe(named);
  });

  it('finds none for a query that is only near it', () => {
    expect(bestMatchOf('TP5', groups(TP53))).toBeUndefined();
    expect(bestMatchOf('TP53 apoptosis', groups(TP53))).toBeUndefined();
    expect(bestMatchOf('', groups(TP53))).toBeUndefined();
  });

  it('finds none when the first entry is not a UniProt gene or protein, or is deleted', () => {
    const chemical = { ...TP53, type: 'Chemical Compound', databaseName: 'ChEBI' };
    expect(bestMatchOf('TP53', groups(chemical))).toBeUndefined();
    const pathway = {
      ...TP53,
      type: 'Pathway',
      hasReferenceEntity: false,
      databaseName: undefined,
    };
    expect(bestMatchOf('TP53', groups(pathway))).toBeUndefined();
    expect(bestMatchOf('TP53', groups({ ...TP53, deleted: true }))).toBeUndefined();
  });

  it('reads only the first entry of the first group', () => {
    const other = { ...TP53, name: 'MDM2', referenceName: 'MDM2', referenceIdentifier: 'Q00987' };
    expect(bestMatchOf('TP53', groups(other, TP53))).toBeUndefined();
    expect(bestMatchOf('TP53', [])).toBeUndefined();
  });
});

describe('plainText', () => {
  it('takes out the highlighting and reads the entities back', () => {
    expect(plainText('<span class="highlighting" >TP53</span> &amp; MDM2')).toBe('TP53 & MDM2');
    expect(plainText(undefined)).toBe('');
  });
});
