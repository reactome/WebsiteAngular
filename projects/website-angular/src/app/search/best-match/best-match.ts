import type { SearchEntry, ShownGroup } from '../../../model/search.model';

/**
 * The text of a field the search answers with, its highlighting taken out:
 * Solr wraps each matched word in a `<span class="highlighting">`.
 */
export function plainText(field: string | undefined): string {
  if (!field) return '';
  return field
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

/**
 * The search's best match (spec 034, FR-012): the first entry of the first
 * group when it is a gene or protein, a UniProt reference, whose name, gene
 * name or accession is the query itself, case aside. None otherwise: a query
 * that is only near one, an entry of another kind, or a first entry that has
 * been deleted from the database.
 */
export function bestMatchOf(query: string, groups: readonly ShownGroup[]): SearchEntry | undefined {
  const asked = query.trim().toLowerCase();
  if (!asked) return undefined;
  const first = groups[0]?.entries[0];
  if (!first || first.deleted || !first.hasReferenceEntity || first.databaseName !== 'UniProt')
    return undefined;
  const names = [first.name, first.referenceName, first.referenceIdentifier].map((field) =>
    plainText(field).toLowerCase()
  );
  return names.includes(asked) ? first : undefined;
}
