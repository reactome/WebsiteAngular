// The ORCID endpoints' answers (spec 031, data-model.md): the site's own
// endpoints under /orcid/, not the ContentService's, so in no route and not
// in openapi.json, but written by the service and read by the site all the
// same. Each type joins as the code that writes it does.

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
