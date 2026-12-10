# Contract: the ORCID endpoints

The ORCID endpoints are the site's own, not the ContentService's: they serve one signed-in browser, through a cookie, and nothing else calls them. So they are designed for the new site (the maintainer's decision, 3 Dec 2026: "they could be whatever endpoints you think are best"), not ported from the old module, whose endpoints nothing serves today and nothing outside the old pages ever called. What the old module did, and why each part changed, is in [research R2 and R14](../research.md).

They are served by the node content service under `/orcid/`, outside `/ContentService/`:

- `/ContentService/` answers any origin (it is a public API, read by other sites' pages), and these answers belong to one signed-in browser only.
- They are not part of the published API, so they are not in `openapi.json`; their JSON types are still in `projects/contract/orcid.ts` (spec 016), written through by the service and read by the site.

The one exception is the callback, at `/content/orcid/callback`: the address the old module used, which the production ORCID client already has registered, and which the sandbox client has too (T001). Using it means no client needs a new redirect URI.

**Every answer** carries `Cache-Control: no-store`, and no CORS header: the browser lets only the site's own pages read them.

**Every POST** (and any other method but GET, HEAD and OPTIONS, so that a route added later cannot miss it) is refused (403 `orcid.origin`) unless its `Origin` header is the site's own (`SITE_ORIGIN`), before anything else is checked. With the feature off there is nothing to protect, and the routes answer 404 `orcid.disabled` (C16). **Every error** the router raises, its own or Express's (a body too large: 413 `orcid.too-large`; malformed JSON: 400 `orcid.bad-request`), is answered by the router's own error handler, as below, with `Cache-Control: no-store`; none reaches the service's ContentService error handler.

**Every error** is JSON (`OrcidError`):

```json
{
  "status": 403,
  "code": "orcid.person-mismatch",
  "message": "You can claim works only on your own Person page."
}
```

`message` is fit to show; `code` is what the site branches on. Never ORCID's own text, a token, a stack trace, or an iD other than the caller's own.

## Summary

| #   | Method, path                  | Does                                                          | Answers                                     |
| --- | ----------------------------- | ------------------------------------------------------------- | ------------------------------------------- |
| 1   | GET `/orcid/status`           | Whether the feature is on, and who is signed in               | 200 `OrcidStatus`                           |
| 2   | GET `/orcid/sign-in`          | Starts a sign-in                                              | 302 to ORCID                                |
| 3   | GET `/content/orcid/callback` | Finishes it                                                   | 302 back to the page the sign-in started on |
| 4   | POST `/orcid/disconnect`      | Ends the session and revokes Reactome's access at ORCID       | 204                                         |
| 5   | POST `/orcid/claim`           | Starts a claim, as a background job                           | 202 `OrcidJob`                              |
| 6   | POST `/orcid/remove`          | Starts removing the works Reactome added, as a background job | 202 `OrcidJob`                              |
| 7   | GET `/orcid/job`              | The session's current or last job                             | 200 `OrcidJob`                              |
| 8   | GET `/orcid/works`            | The works Reactome added to the signed-in record              | 200 `OrcidWork[]`                           |

No route takes an ORCID iD: the iD is always the session's. Each path also answers with a trailing slash, as the service's other routes do.

**What the old module had and this does not:** `/orcid/token` (the code is exchanged by the callback, on the server); a GET sign-out; `authenticated` as `true`/`false`; five claim routes (one route with a `lists` field); `{orcid}/works` passing ORCID's whole list through; and `let-us-know-your-orcid`, whose text the site now writes itself (FR-038), while the contact endpoint adds the signed-in iD on the server (FR-039).

## Each endpoint

### 1. `GET /orcid/status`

- **Answers**: 200 `OrcidStatus`:
  - disabled: `{"enabled":false,"signedIn":false}`;
  - signed out: `{"enabled":true,"signedIn":false}`;
  - signed in: `{"enabled":true,"signedIn":true,"orcid":"0000-0002-1825-0097","record":"https://orcid.org/0000-0002-1825-0097","name":"Placeholder Researcher"}`, and `"testPerson":<dbId>` when the session's iD is the one `ORCID_TEST_PERSON` maps (sandbox or stub only, FR-022). `record` is the iD's record at the ORCID the service signs in with, `{ORCID_AUTH_BASE}/{orcid}`: the sandbox's on a test site. The site shows the iD as that address and links it there (T032), and the claim summary's "Visit your ORCID record" goes there too.
- Touches the session's last use. Never answers an error but 500.

### 2. `GET /orcid/sign-in`

- **Inputs**: `return` (optional): resolved as a URL against `SITE_ORIGIN`; used only if the result has that origin and is not under `/orcid/` or the callback, as its path, query and fragment; otherwise `/` (FR-011).
- **Does**: creates a pending sign-in (R3): `state` = 32 random bytes, base64url, single use, ten minutes; a PKCE verifier and S256 challenge if R4 holds. Pending sign-ins are kept apart from sessions, under their own cookie (`__Host-reactome_orcid_pending`, FR-009), at most five per browser (a sixth drops the oldest) and at most 10,000 in all (the oldest dropped first).
- **Answers**: 302, `Location: {ORCID_AUTH_BASE}/oauth/authorize?client_id=…&response_type=code&scope=%2Factivities%2Fupdate&redirect_uri=…&state=…[&code_challenge=…&code_challenge_method=S256]`; `Set-Cookie` for the pending sign-in's cookie (FR-009); the session cookie is not touched.
- **Errors**: disabled: 404 `orcid.disabled`.

### 3. `GET /content/orcid/callback`

- **Inputs**: `code` and `state`, or `error`, `error_description` and `state` (ORCID's).
- **Does**: finds the pending sign-in by its cookie and `state` (constant-time compare; single use; ten minutes). With a code, POSTs `{ORCID_AUTH_BASE}/oauth/token` (form: `client_id`, `client_secret`, `grant_type=authorization_code`, `code`, `redirect_uri`, and `code_verifier` if R4), with a 30-second limit; on 200 with `access_token`, `orcid` and a `scope` containing `/activities/update`: deletes the pending sign-in and, unless another tab's sign-in in the same browser still waits, clears its cookie, ends any session the browser already had (revoking its token, or, while its job runs, when the job ends), creates a session under a **new** identifier, moves a running job to it when the iD is the same (FR-008), and sets its cookie.
- **Answers**: always 302, `Referrer-Policy: no-referrer`, to the `return` of the sign-in, with `orcid` (and `reason`) set in its query by a URL parser, replacing any already there, before its fragment; the page reads them and then removes them from the address:
  - `?orcid=signed-in`;
  - `?orcid=declined` (`error=access_denied`);
  - `?orcid=failed&reason=<code>`, `reason` one of `state` (missing, unknown, used or expired), `exchange` (ORCID refused or did not answer), `scope` (granted less than asked).
  - Never ORCID's `error_description` and never the code. Without a matching pending sign-in, the return path is unknown, so the 302 goes to `/?orcid=failed&reason=state`.
- **Errors**: disabled: 404 `orcid.disabled`.

### 4. `POST /orcid/disconnect`

- **Inputs**: the session cookie; no body.
- **Does**: deletes the session; clears the cookie (`Max-Age=0`); revokes the token at ORCID (FR-016), best effort, not waited on. The site calls it from "Disconnect Reactome from my ORCID", after FR-041's confirmation.
- **Answers**: 204, also when there was no session.
- **Errors**: 403 `orcid.origin`; 409 `orcid.job-running` while a job runs (the site disables the control meanwhile).

### 5. `POST /orcid/claim`

- **Inputs**: JSON, at most 1 KB: `{"person": <dbId>, "lists": ["authored-pathways", "reviewed-pathways", "authored-reactions", "reviewed-reactions"]}`, `lists` any non-empty subset ("Claim all your works" sends all four). The Person is named by its dbId, never by an iD, so the lookup's treatment of the iD's case does not matter.
- **Checks**, in order: origin (403 `orcid.origin`) → session (401 `orcid.signed-out`) → body (400 `orcid.bad-request`, 413 `orcid.too-large`) → a job already running for the session or the iD (409 `orcid.job-running`) → the Person exists (404 `orcid.person-not-found`) → the Person has an ORCID iD (403 `orcid.person-without-orcid`) → it equals the session's, ignoring case, or the session's iD is the one `ORCID_TEST_PERSON` maps and the Person is its dbId (403 `orcid.person-mismatch`).
- **Does**: reads the Person's chosen lists (the queries of the Person page's four lists); an event in both an authored and a reviewed list, by stable id, is sent once, as both; builds the works ([orcid-works.md](orcid-works.md)); starts the job and answers.
- **The job**: POSTs `{ORCID_API_BASE}/v3.0/{session iD}/works` with `Authorization: Bearer …`, at most 100 works per request, one request at a time, each with a 30-second limit; after each request, updates the job's counts and appends one claim-log line per work added (FR-023). It stops at the first request ORCID fails as a whole (a 5xx, a timeout: `stoppedBecause` `orcid.unavailable`), at ORCID's 401 (`orcid.signed-out`; the session then ends), or after 30 minutes or at the session's 8-hour limit (`orcid.too-long`); what was added before stays added, counted and logged.
- **Answers**: 202 `OrcidJob`, `state` `running`.

### 6. `POST /orcid/remove`

- **Inputs**: no body.
- **Checks**: origin (403) → session (401) → a job already running for the session or the iD (409 `orcid.job-running`).
- **Does**: reads the session's own record's works and keeps those whose source is Reactome's client id (as 8); none: 404 `orcid.nothing-to-remove`. Otherwise starts the job and answers.
- **The job**: `DELETE {ORCID_API_BASE}/v3.0/{session iD}/work/{put-code}` for each, a few at a time within ORCID's rate limit (research R15), each with a 30-second limit; ORCID's 404 counts as `alreadyGone`; one claim-log line per work removed, written as each is removed. Stops as a claim does.
- **Answers**: 202 `OrcidJob`, `kind` `remove`, `state` `running`.

### 7. `GET /orcid/job`

- **Answers**: 200 `OrcidJob`: the browser's running job, or its last finished one. Jobs are kept apart from sessions, by the session identifier: a running job keeps its session alive (FR-008), and a finished or stopped job is kept for an hour after it ends, even when its session has ended (ORCID's 401 ends the session, and the page must still read the count), until the next job starts.
- **Errors**: 401 `orcid.signed-out` when the cookie names neither a session nor a kept job; 404 `orcid.no-job` when it has had none.
- The site polls it every two seconds while `state` is `running`, and waits out a 429 or 503 from the web server's rate limit.

### 8. `GET /orcid/works`

- **Does**: GETs `{ORCID_API_BASE}/v3.0/{session iD}/works`, with a 30-second limit, and keeps the summaries whose source is Reactome's client id.
- **Answers**: 200 `OrcidWork[]`, sorted by stable id. The site uses it for the count on "Remove Reactome works from my ORCID record", and to show which works are already in the record.
- **Errors**: 401 `orcid.signed-out` (no session, or ORCID answered 401: the session ends); 502 `orcid.unavailable`; 504 `orcid.too-long`.

## Routing

- nginx, as the contact endpoint is routed: in `deploy/nginx/common/routes.conf` (the deployed environments; `routes-core.conf` keeps no rate limits), one prefix location for `/orcid/` and one exact location for `/content/orcid/callback` (and its trailing slash), through `content-node-proxy.conf` (not `http://content`, which is Java), with their own `limit_req` zone (`orcid_rate`, R9, defined in each environment file) and `access_log off` on the callback; and an unbudgeted copy of the two in `deploy/nginx/local.conf`, which includes `routes-core.conf` but not `routes.conf`. Every request is short, since claims and removals are jobs; the 300-second read timeout `content-node-proxy.conf` sets is inherited and unused.
- The dev proxy (`proxy.conf.js`) carries the same two entries. `deploy/nginx/routes.spec.ts` matches only the registry's `/ContentService/` routes today, so T020 adds a check that nginx and the proxy agree on these two, and `limits.spec.ts` checks the zone.
- The site has no `/orcid-callback` route: the callback returns to the Person page itself (FR-030).
