// The ORCID endpoints' answers (spec 031, data-model.md): the site's own
// endpoints under /orcid/, not the ContentService's, so in no route and not
// in openapi.json, but written by the service and read by the site all the
// same. Each type joins as the code that writes it does.

/** GET /orcid/status: whether the feature is on, and who is signed in. */
export interface OrcidStatus {
  enabled: boolean;
  signedIn: boolean;
  /** Only when signed in. */
  orcid?: string;
  /**
   * Only when signed in: the record's address at the ORCID the service signs
   * in with, `https://orcid.org/{orcid}` (the sandbox's on a test site), which
   * the site shows and links the iD as (spec 031 T032).
   */
  record?: string;
  /** Only when signed in; ORCID's name for the account, which may be empty. */
  name?: string;
  /** Only when signed in with the iD `ORCID_TEST_PERSON` maps (sandbox or stub only, FR-022): that Person's dbId. */
  testPerson?: number;
}

/** POST /orcid/claim's body. */
export interface OrcidClaimRequest {
  /** The Person's dbId. */
  person: number;
  /** A non-empty subset; "Claim all your works" sends all four. */
  lists: OrcidList[];
}

/** One of the Person page's four lists, as a claim names it. */
export type OrcidList =
  'authored-pathways' | 'reviewed-pathways' | 'authored-reactions' | 'reviewed-reactions';

/** POST /orcid/claim, POST /orcid/remove (202) and GET /orcid/job (200). */
export interface OrcidJob {
  kind: 'claim' | 'remove';
  state: 'running' | 'finished' | 'stopped';
  /** Works to send (claim) or to delete (remove). */
  total: number;
  /** Works sent or deleted so far, whatever ORCID answered. */
  done: number;
  /** Claim: ORCID added the work. */
  added: number;
  /** Claim: ORCID answered 409, the work is already in the record. */
  alreadyPresent: number;
  /** Remove: ORCID deleted the work. */
  removed: number;
  /** Remove: ORCID answered 404, the work was already gone. */
  alreadyGone: number;
  /** Any other answer for one work. */
  failed: number;
  /** Only when `state` is `stopped`: why. */
  stoppedBecause?: 'orcid.signed-out' | 'orcid.unavailable' | 'orcid.too-long';
  /** Only when `state` is `stopped`: fit to show, counting what was done. */
  message?: string;
}

/** GET /orcid/works: one work Reactome added to the signed-in record. */
export interface OrcidWork {
  putCode: number;
  stId: string;
  title: string;
  /** ORCID's work type, `data-set` for every work Reactome adds. */
  type: string;
  url?: string;
  /** ISO 8601, ORCID's; empty when ORCID gives none. */
  createdDate: string;
  lastModifiedDate: string;
}

/** Every error the ORCID endpoints answer: JSON, never ORCID's own words. */
/**
 * The subject of "Let us know your ORCID"'s message (FR-038): the site writes
 * it, and the contact endpoint adds the signed-in iD only to a message with
 * it (FR-039).
 */
export type OrcidContactSubject = '[ORCID] Please add my orcid into Reactome';

export interface OrcidError {
  status: number;
  code: OrcidErrorCode;
  /** Fit to show. */
  message: string;
}

export type OrcidErrorCode =
  | 'orcid.disabled'
  | 'orcid.signed-out'
  | 'orcid.origin'
  | 'orcid.bad-request'
  | 'orcid.too-large'
  | 'orcid.not-found'
  | 'orcid.person-not-found'
  | 'orcid.person-without-orcid'
  | 'orcid.person-mismatch'
  | 'orcid.job-running'
  | 'orcid.no-job'
  | 'orcid.nothing-to-remove'
  | 'orcid.unavailable'
  | 'orcid.too-long'
  | 'orcid.failed';
