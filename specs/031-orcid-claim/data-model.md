# Data model: ORCID "Claim your work"

Two kinds of thing: what the content service holds in memory, and what crosses a boundary (to the site, to ORCID, to the claim log on the server). The answer types are in `projects/contract/orcid.ts` (spec 016: types only, written through by the service, read by the site).

## Held in memory (`tools/content-node/sessions.ts`)

Never answered, logged or written anywhere.

### PendingSignIn

| Field       | Type   | Notes                                                  |
| ----------- | ------ | ------------------------------------------------------ |
| `state`     | string | 32 random bytes, base64url; the key it is found by     |
| `verifier`  | string | PKCE code verifier, 32 random bytes, base64url (if R4) |
| `returnTo`  | string | A path on this site, already checked (FR-011)          |
| `startedAt` | number | Milliseconds; gone after 10 minutes                    |

Kept apart from sessions: at most five per browser (a sixth drops the oldest) and at most 10,000 in all. Deleted on first use.

### Session

| Field        | Type    | Notes                                                                                                                                  |
| ------------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `id`         | string  | 32 random bytes, base64url; the cookie's value; replaced at sign-in                                                                    |
| `orcid`      | string  | From ORCID's token answer, `NNNN-NNNN-NNNN-NNNX`                                                                                       |
| `name`       | string  | From ORCID's token answer; may be empty (the researcher's choice at ORCID)                                                             |
| `token`      | string  | The access token                                                                                                                       |
| `signedInAt` | number  | Absolute limit: 8 hours                                                                                                                |
| `lastSeenAt` | number  | Idle limit: 30 minutes                                                                                                                 |
| `jobRunning` | boolean | Set by `orcid-jobs` while the session's job runs: the idle limit is suspended, and ending the session leaves its revocation to the job |

The scope is checked at the exchange (a grant without `/activities/update` is refused, so no session holds one), and ORCID's `expires_in` (about 20 years, R5) is never reached within the 8 hours, so neither is kept.

### Job (`tools/content-node/orcid-jobs.ts`)

The `OrcidJob` the endpoints answer, with what it needs to run: the session identifier it belongs to, the session's iD and token (held while it runs, then dropped), its work list or put-codes, its start time (stopped after 30 minutes, or at the session's 8-hour limit) and its end time (kept an hour after). One running job per session and per iD. While it runs, `orcid-jobs` sets the session's `jobRunning` flag, which suspends the idle limit; when it ends, it clears the flag and revokes the token if the session has already ended (FR-008).

ORCID's `refresh_token` is not kept. **States**: none → pending (sign-in) → signed in (callback) → ended (disconnect, limit, ORCID 401, a new sign-in in the same browser, restart). A pending sign-in that fails leaves no session. At most 10,000 sessions; past it, the least recently used ends.

## Answers (`projects/contract/orcid.ts`)

```ts
/** GET /orcid/status */
export interface OrcidStatus {
  enabled: boolean;
  signedIn: boolean;
  /** Only when signed in. */
  orcid?: string;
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
  /** Only when `state` is `stopped`: fit to show, counting what was done ("200 of 640 works were added; claiming again adds the rest without duplicating them."). */
  message?: string;
}

/** GET /orcid/works: one work Reactome added to the record. */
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

/** Every error the endpoints answer. */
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
  | 'orcid.not-found' // a path under /orcid/ that is no endpoint (404)
  | 'orcid.person-not-found'
  | 'orcid.person-without-orcid'
  | 'orcid.person-mismatch'
  | 'orcid.job-running'
  | 'orcid.no-job'
  | 'orcid.nothing-to-remove'
  | 'orcid.unavailable'
  | 'orcid.too-long'
  | 'orcid.failed'; // the service's own failure (500), never its stack or ORCID's words
```

The sign-in and the callback answer redirects, and disconnecting answers 204; none has a JSON type.

## Sent to ORCID

The work and bulk bodies are in [contracts/orcid-works.md](contracts/orcid-works.md); their types live beside the client (`tools/content-node/orcid-client.ts`), not in the contract, because the site never reads them.

## Read from the graph

The Person, by dbId only (the claim's body names it so), and its four lists, by the queries the Person page's lists use as `SimpleEvent` (`projects/contract/person.ts`): `stId`, `displayName`, `dateTime`, `doi`, `labels`. Nothing else.

## Claim record (one line of the claim log, FR-023)

One JSON object per line, appended to the file `ORCID_CLAIM_LOG` names: one per work ORCID added, and one per work removed (Story 6). The first five fields are the old module's `OrcidClaimRecord`'s, so a report written for the old records reads these too.

| Field          | Type                     | From                                                 |
| -------------- | ------------------------ | ---------------------------------------------------- |
| `stId`         | string                   | The work's `other-id` identifier                     |
| `orcid`        | string                   | The session's iD                                     |
| `putCode`      | number                   | ORCID's answer (for `removed`, the put-code deleted) |
| `created`      | string                   | ORCID's `created-date`, or empty                     |
| `lastModified` | string                   | ORCID's `last-modified-date`, or empty               |
| `action`       | `'claimed' \| 'removed'` | Which                                                |
| `at`           | string                   | When the line was written, ISO 8601, UTC             |

No token, no name, no session identifier. The type lives beside the writer (`tools/content-node/orcid-claim-log.ts`), not in the contract: the site never reads it.

## Settings (environment; values only in the host's private settings)

| Name                  | Meaning                                                                                                         |
| --------------------- | --------------------------------------------------------------------------------------------------------------- |
| `ORCID_CLIENT_ID`     | The ORCID client's id (sandbox until production switches)                                                       |
| `ORCID_CLIENT_SECRET` | Its secret                                                                                                      |
| `ORCID_AUTH_BASE`     | ORCID's authorise and token host                                                                                |
| `ORCID_API_BASE`      | ORCID's Member API host                                                                                         |
| `ORCID_REDIRECT_URI`  | `{SITE_ORIGIN}/content/orcid/callback`, registered with the client                                              |
| `SITE_ORIGIN`         | This site's origin: the `Origin` POSTs must carry; where redirects go; its scheme decides the cookie's `Secure` |
| `WORK_SITE_ORIGIN`    | The public site's origin, written into works                                                                    |
| `ORCID_PRODUCTION`    | `1` to allow ORCID's production hosts; set by no one in this spec                                               |
| `ORCID_STUB`          | `1` to allow a loopback ORCID; tests only                                                                       |
| `ORCID_TEST_PERSON`   | Sandbox or stub only: `<iD>:<dbId>` (FR-022)                                                                    |
| `ORCID_CLAIM_LOG`     | The claim log's path, outside the repository (FR-023)                                                           |
