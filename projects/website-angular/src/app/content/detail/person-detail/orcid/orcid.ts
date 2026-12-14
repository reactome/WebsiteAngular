/**
 * The Person page's ORCID rules (spec 031), apart from the page: which
 * controls a page shows for a status (FR-029, FR-037, FR-022), and the words
 * for a sign-in's outcome (FR-030).
 */
import type { OrcidStatus } from '../../../../../../../contract/orcid.ts';

/** The site's own ORCID endpoints: on its origin, outside /ContentService. */
export const ORCID_BASE = '/orcid';

/**
 * What a Person page offers: nothing (`off`); sign-in (`signed-out`); claims
 * (`own`); "Let us know your ORCID" (`no-id`); or the notice that the
 * signed-in iD is not this Person's (`other`).
 */
export type OrcidMode = 'off' | 'signed-out' | 'own' | 'no-id' | 'other';

/** Two iDs are one when they differ only in case: a final `x` or `X` (FR-037, the server's rule). */
export const sameOrcid = (a: string, b: string) =>
  a.trim().toUpperCase() === b.trim().toUpperCase();

/** The page's mode for a Person, from `GET /orcid/status`; `off` until it has answered. */
export function orcidMode(
  status: OrcidStatus | undefined,
  person: { dbId: number; orcidId?: string | undefined }
): OrcidMode {
  if (!status?.enabled) return 'off';
  if (!status.signedIn || !status.orcid) return 'signed-out';
  // The test site's mapping (FR-022): the sandbox account claims for that Person.
  if (status.testPerson === person.dbId) return 'own';
  if (!person.orcidId) return 'no-id';
  return sameOrcid(person.orcidId, status.orcid) ? 'own' : 'other';
}

/**
 * The signed-in iD's record, as the status names it: at the ORCID the service
 * signs in with, the sandbox's on a test site (T032). orcid.org's for a
 * status without it, from a service older than the site.
 */
export const recordOf = (status: OrcidStatus | undefined): string =>
  status?.record ?? `https://orcid.org/${status?.orcid ?? ''}`;

/** What the callback put in the address (endpoints.md §3), read and then removed. */
export interface Outcome {
  kind: 'signed-in' | 'declined' | 'failed';
  text: string;
}

const FAILED = 'The sign-in could not be completed; please try again.';

/** The words for `?orcid=` (FR-030): never ORCID's own; undefined for anything else. */
export function outcomeOf(orcid: string | null, reason: string | null): Outcome | undefined {
  switch (orcid) {
    case 'signed-in':
      return { kind: 'signed-in', text: 'Thank you for connecting your ORCID iD.' };
    case 'declined':
      return {
        kind: 'declined',
        text: 'You did not grant Reactome access to your ORCID record; nothing was changed.',
      };
    case 'failed':
      return {
        kind: 'failed',
        text:
          reason === 'state'
            ? `${FAILED} If it fails again, check that your browser accepts cookies from this site.`
            : FAILED,
      };
    default:
      return undefined;
  }
}

/** The sign-in's address, coming back to `back` (a path on this site) when it ends. */
export const signInUrl = (back: string) =>
  `${ORCID_BASE}/sign-in?return=${encodeURIComponent(back)}`;
