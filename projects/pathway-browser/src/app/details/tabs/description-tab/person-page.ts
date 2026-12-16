/**
 * The site's page for an author or reviewer: the same person page a search
 * for their name opens, by ORCID iD when they have one (the address that page
 * itself uses), else by database id.
 *
 * Not the schema browser's Person record (#1434): that page lists everything
 * in the database, including publications that curators chose not to show,
 * because the list may be incomplete.
 */
export function personPage(base: string, person: { dbId: number; orcidId?: string }): string {
  return `${base}/content/detail/person/${person.orcidId || person.dbId}`;
}
