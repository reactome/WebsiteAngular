/**
 * The only people the ORCID tests and fixtures may name (spec 031 T007,
 * check C27): ORCID's own documented, fictitious example iD, and iDs outside
 * ORCID's ranges (0000-0000-…; ORCID issues from 0000-0001-5000-0007 to
 * 0000-0003-5000-0001 and in the 0009- block),
 * each with a valid check digit, under placeholder names. Nothing here or
 * in a fixture is a real person's: the repository is public.
 */

/** An ORCID account as the stub signs one in. */
export interface PlaceholderAccount {
  orcid: string;
  name: string;
}

/** ORCID's documented example iD (a fictitious researcher), the stub's default account. */
export const PLACEHOLDER_RESEARCHER: PlaceholderAccount = {
  orcid: '0000-0002-1825-0097',
  name: 'Placeholder Researcher',
};

/** Every account and name the ORCID fixtures and tests may use. */
export const PLACEHOLDERS: readonly PlaceholderAccount[] = [
  PLACEHOLDER_RESEARCHER,
  { orcid: '0000-0000-0000-001X', name: 'Second Placeholder' },
  { orcid: '0000-0000-0000-0028', name: 'Third Placeholder' },
  { orcid: '0000-0000-0000-0036', name: 'Placeholder Curator' },
];
