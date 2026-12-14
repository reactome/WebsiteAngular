import type { ReferenceEntity } from '../../../../model/graph/reference-entity/reference-entity.model';

/**
 * The accession a reader copies for a reference entity: an isoform's own
 * (P04637-2), which the panel's name shows, not its parent's (P04637); none
 * where it has no identifier.
 */
export function accessionOf(reference: ReferenceEntity): string | undefined {
  if (reference.schemaClass === 'ReferenceIsoform' && reference.variantIdentifier)
    return reference.variantIdentifier;
  return reference.identifier;
}
