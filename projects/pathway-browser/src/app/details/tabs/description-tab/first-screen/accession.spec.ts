import { describe, expect, it } from 'vitest';
import type { ReferenceEntity } from '../../../../model/graph/reference-entity/reference-entity.model';
import { accessionOf } from './accession';

const protein = {
  dbId: 1,
  displayName: 'UniProt:P04637 TP53',
  databaseName: 'UniProt',
  identifier: 'P04637',
  stId: 'R-HSA-0',
  url: 'https://example.org/P04637',
  schemaClass: 'ReferenceGeneProduct',
} satisfies ReferenceEntity;

describe('accessionOf', () => {
  it("is a reference entity's identifier", () => {
    expect(accessionOf(protein)).toBe('P04637');
  });

  it("is an isoform's own variant identifier, not its parent's", () => {
    const isoform = {
      ...protein,
      schemaClass: 'ReferenceIsoform',
      variantIdentifier: 'P04637-2',
    } satisfies ReferenceEntity;
    expect(accessionOf(isoform)).toBe('P04637-2');
  });

  it("is an isoform's identifier where it has no variant identifier", () => {
    expect(accessionOf({ ...protein, schemaClass: 'ReferenceIsoform' })).toBe('P04637');
  });
});
