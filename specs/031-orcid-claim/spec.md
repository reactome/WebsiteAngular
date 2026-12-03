# Feature Specification: ORCID "Claim your work" on the node content service

**Feature Branch**: `spec/orcid-claim`

**Created**: 2026-11-17

**Status**: Draft

**Input**: Maintainer's decision, 16 Nov 2026: "Keep 'Claim your work': it is an important part of the curation process. Port it to the node content service, never to Java and never with a Java fallback. Reactome is an ORCID member organisation. All development and testing uses ORCID's Sandbox Member API, with its own client id and secret, registered with non-production redirect URIs only; production credentials come later. Until the sandbox key exists, build and test against a stub ORCID. Register both `<site>/content/orcid/callback` and `<site>/ContentService/orcid/callback` on the sandbox client, for the test site and localhost. Credentials live in the host's private settings and are read from the environment, never in the repository."

And, 3 Dec 2026, on the endpoints: "it doesn't need to be part of the new content service endpoints they could be whatever endpoints you think are best." So they are the site's own, under `/orcid/` (contracts/endpoints.md), not the old module's.

## Background

"Claim your work" lets a researcher who authored or reviewed Reactome pathways and reactions add them, as works, to their own ORCID record. They sign in with ORCID on their Person page, grant Reactome permission to add works, and press a button; Reactome writes one work per pathway or reaction, through ORCID's Member API, with the pathway's stable id (and its DOI, where it has one) as the work's identifiers. ORCID records these as contributions credited by Reactome, which matters to the volunteers who author and review Reactome's content.

The feature was served by the old website's content pages (data-content's `org.reactome.server.orcid` package). It was ported verbatim to the Java ContentService in May 2026 and reverted three days later "until the team discusses it". Nothing serves it today: the new site's Person page (#99) has no claim buttons, and issue #114 has waited on a backend since August. Spec 006 lists it as its last task, T110. The discussion is settled: the feature stays, and its home is node, by spec 010's rule (it is logic Reactome writes for the website, with no Java library at its core).

Because nothing serves these endpoints, and nothing but the old pages ever called them, there is no answer to stay compatible with: spec 006's rule that a ported endpoint is byte-identical to Java's cannot apply. The endpoints are therefore the new site's own, designed for it, under `/orcid/` outside the public ContentService API (the maintainer's decision, 3 Dec 2026), with the old module's behaviour, page by page, as the record of what the feature did ([research R14](research.md)). The [register of declared differences](../../documentation/declared-differences.md) lists what a researcher would notice.

The old module's security model does not survive a port as it stands. It sent no `state` parameter, so a sign-in could be forced on a visitor; it signed out on a GET; the reverted port returned the whole token record, access token included, to the browser; its outbound connections accepted any certificate; and it was switched on by comparing the server's machine name with a configured one. This spec replaces each of these.

## User Scenarios & Testing _(mandatory)_

The users are Reactome's authors and reviewers (researchers, signed in with ORCID, on their own Person page), the help desk (who receive "let us know your ORCID" messages), and the maintainer (who holds the ORCID client credentials and decides when production switches).

### User Story 1 - Sign in with ORCID from the Person page (Priority: P1)

A researcher opens their Person page, presses "Sign in with ORCID", grants Reactome permission on ORCID's page, and lands back on the same Person page, signed in, with their ORCID iD shown as the signed-in account. They can disconnect ("Disconnect Reactome from my ORCID"), which ends the sign-in on Reactome's side and withdraws the permission they gave Reactome at ORCID.

**Why this priority**: every other story needs a signed-in session; on its own it proves the OAuth round trip, the credentials and the redirect URIs.

**Independent Test**: against the stub ORCID (and later the sandbox), follow the sign-in from a Person page and back; `GET /orcid/status` reports signed in with the stub account's iD; disconnect; it reports signed out, and the stub saw the token revoked.

**Acceptance Scenarios**:

1. **Given** a visitor not signed in on a Person page, **When** they press "Sign in with ORCID", **Then** the browser goes to ORCID's authorise page with Reactome's client id, scope `/activities/update`, a registered redirect URI and a fresh `state`.
2. **Given** ORCID sends the browser back with a code and the matching `state`, **When** the callback is handled, **Then** the content service exchanges the code for a token itself, the browser never sees the token or the code again, and the visitor lands back on the Person page they started from, which confirms the sign-in.
3. **Given** ORCID sends the browser back with `error=access_denied` (the researcher declined), **When** the callback is handled, **Then** the visitor sees "You did not grant Reactome access to your ORCID record; nothing was changed" and is not signed in.
4. **Given** a callback whose `state` is missing, unknown, already used or older than ten minutes, **When** it arrives, **Then** no code is exchanged, no session is created, and the visitor sees "The sign-in could not be completed; please try again".
5. **Given** a signed-in visitor, **When** they press "Disconnect Reactome from my ORCID" and confirm (FR-041), **Then** the session is deleted on the server, its cookie cleared, and the access token revoked at ORCID (FR-016), so Reactome can no longer write to their record.
6. **Given** a visitor not signed in on the Person page of a Person with no ORCID iD, **When** the page loads, **Then** it offers "Sign in with ORCID" all the same (the old Person page offered nothing there).
7. **Given** a visitor signed in on any Person page, **When** the page loads, **Then** it shows the signed-in iD and "Disconnect Reactome from my ORCID" (the old pages had no sign-out control anywhere).
8. **Given** ORCID gives the account a one-word name, or none, **When** the sign-in completes, **Then** the visitor is signed in (the old module failed such sign-ins).

---

### User Story 2 - Claim your works (Priority: P1)

A signed-in researcher whose ORCID iD matches the Person page's ORCID presses "Claim all your works" (or one of the four narrower buttons: pathways authored, pathways reviewed, reactions authored, reactions reviewed), confirms the number of works to be added, and sees a summary: how many were sent, how many ORCID added, how many were already in their record, and how many failed.

**Why this priority**: this is the feature. Story 1 alone adds nothing to anyone's record.

**Independent Test**: against the stub ORCID, sign in as a stub account mapped to a fixture Person, claim all; the stub received one bulk request per 100 works, each work built as [contracts/orcid-works.md](contracts/orcid-works.md) says, and the summary's counts equal the stub's tallies.

**Acceptance Scenarios**:

1. **Given** a signed-in researcher on their own Person page, **When** they claim all, **Then** each pathway and reaction they authored or reviewed is sent once: as author, as reviewer, or as both when they did both, in batches of at most 100.
2. **Given** some of those works are already in their ORCID record from an earlier claim, **When** they claim again, **Then** ORCID reports those as conflicts, no duplicates are created, and the summary counts them as "already in your record".
3. **Given** a signed-in researcher on **another** person's page, **When** a claim is sent for that page (by the button being shown in error, or by a hand-made request), **Then** it is refused with 403 and nothing is sent to ORCID.
4. **Given** a Person page with no ORCID recorded in Reactome, **When** a claim is sent for it, **Then** it is refused with 403 and the page offers "Let us know your ORCID" instead (Story 3).
5. **Given** ORCID rejects the token partway through (revoked by the researcher on ORCID's site), **When** the next batch is sent, **Then** the claim stops, the session ends, and the researcher is told to sign in again; what was already added stays added and is reported.
6. **Given** a claim is running for a session, **When** a second claim is sent for the same session, **Then** it is refused with 409 until the first finishes.
7. **Given** a researcher who authored 3 pathways and reviewed 2, one of them among the 3, **When** they press "Claim all your works", **Then** the button and the confirmation say 4 pathways, not 5, and pressing Cancel sends nothing.
8. **Given** a researcher with authored pathways and no reviewed reactions, **When** the page loads, **Then** "Claim authored pathways" is shown beside that list and no "Claim reviewed reactions" button is shown.
9. **Given** a claim is running, **When** the researcher looks at the page, **Then** a progress view shows how many works have been sent of how many, says the claim goes on if they leave the page, and every claim button is disabled until it ends.
10. **Given** a claim finishes with 9 added, 3 already present and 0 failed, **When** the summary shows, **Then** it lists works sent 12, added 9, already in your record 3, no "Not added" line, and a link to the signed-in record.
11. **Given** the sign-in ended while the page was open, **When** the researcher claims, **Then** the page says the sign-in has ended and offers "Sign in with ORCID", not a generic error.
12. **Given** ORCID fails the third of five batches, **When** the claim stops, **Then** the summary says how many works were added and that claiming again adds the rest, and those works are recorded as a finished claim's would be (FR-036).
13. **Given** the Person's iD is recorded with a lower-case `x` and the session's with an upper-case one, **When** the page loads, **Then** the claim buttons are shown, and the claim is accepted.

---

### User Story 3 - Let us know your ORCID (Priority: P2)

A signed-in researcher whose Person page has no ORCID recorded is offered "Let us know your ORCID". It opens a short help-desk form, pre-filled with a subject and a message that carry their signed-in ORCID iD and the Person page they are on, protected by the site's human check, and sent through the content service's contact endpoint.

**Why this priority**: it is how a contributor's ORCID iD reaches Reactome's records so that Story 2 can work for them at the next release; useful, but not needed for the researchers whose iD is already recorded.

**Independent Test**: signed in as a stub account on a fixture Person with no ORCID, open the form; it carries the stub iD and the page's address; sending it reaches `POST /ContentService/contact`, which adds the session's iD (the mail sender replaced, as the contact specs replace it).

**Acceptance Scenarios**:

1. **Given** a signed-in researcher on a Person page without an ORCID, **When** they open "Let us know your ORCID", **Then** the subject is "[ORCID] Please add my orcid into Reactome" and the message names their ORCID iD and the Person page's address.
2. **Given** a visitor who is not signed in, **When** the Person page loads, **Then** it offers "Sign in with ORCID", and no "Let us know your ORCID" until they are signed in.
3. **Given** the contact endpoint refuses the message (the human check fails, or a limit is hit), **When** the form is sent, **Then** the form says the message could not be sent, never "Thank you".
4. **Given** the visitor edits the iD in the message, **When** the help desk reads it, **Then** the message still ends with the server's line naming the signed-in iD (FR-039).
5. **Given** a signed-in researcher on the page of a Person with another ORCID iD, **When** the page loads, **Then** it says the signed-in iD is not this Person's, with "Disconnect Reactome from my ORCID", and shows neither claim controls nor "Let us know your ORCID".

---

### User Story 4 - The test site uses ORCID's sandbox; nothing touches production ORCID (Priority: P2)

The maintainer installs the sandbox client's id and secret in the test site's private settings. The test site then signs in against ORCID's sandbox and writes works to sandbox accounts only. No automated test, on any machine, ever calls ORCID's production servers, and a deployment cannot be pointed at production ORCID by accident.

**Why this priority**: it is the gate between "built against a stub" and "known to work with ORCID", and the guarantee that testing never writes to a real researcher's record.

**Independent Test**: on the test site, with sandbox settings, sign in as a sandbox account and claim; the works appear in that sandbox record. With the production authorise address configured and no explicit production switch, the feature reports itself disabled.

**Acceptance Scenarios**:

1. **Given** no ORCID settings, **When** the content service starts, **Then** the ORCID endpoints answer as disabled (FR-019) and the site shows no ORCID buttons.
2. **Given** settings that name ORCID's production servers but not the explicit production switch, **When** the content service starts, **Then** the feature is disabled and the start-up log says why (without any secret).
3. **Given** the test suites, **When** they run, **Then** every ORCID call goes to the stub, on the loopback interface; a call to any other ORCID address fails the test.

---

### User Story 5 - Reactome keeps a record of what was claimed (Priority: P3)

After each claim, the stable ids of the works ORCID added, with the ORCID iD and ORCID's put-codes and dates, are written to a claim log on the server, which outreach retrieves when it wants a report (FR-023). Works a researcher removes (Story 6) are written there too. No access token is recorded anywhere.

**Why this priority**: outreach's view of who claimed what depends on it, but a claim succeeds for the researcher without it.

**Independent Test**: with the claim log in a test folder, a claim of three works that ORCID adds writes one line per added work, with the fields in [data-model.md](data-model.md), and nothing else; with the log unwritable, the claim still answers its summary.

**Acceptance Scenarios**:

1. **Given** a claim where ORCID added 3 works and reported 2 conflicts, **When** it finishes, **Then** 3 lines are written to the claim log, each with stable id, ORCID iD, put-code, created and last-modified dates.
2. **Given** the claim log cannot be written, **When** a claim finishes, **Then** the researcher's answer is unaffected and the failure is logged by code, without the ORCID iD.

---

### User Story 6 - Remove Reactome works from my ORCID record (Priority: P3)

A signed-in researcher whose ORCID record holds works Reactome added presses "Remove Reactome works from my ORCID record", confirms the number, and sees a summary of what was removed. Only works Reactome added are removed; nothing else in their record changes. They can claim the works again at any time.

**Why this priority**: a curator found that Reactome's works crowd their ORCID record, which cannot be filtered by source when looking for their publications, and would remove them and claim them again later (3 Dec 2026). It needs Story 1, and is useful once Story 2 has added works.

**Independent Test**: against the stub, claim all as a stub account, then remove: the stub received one delete per work Reactome added and none for the works another source added to the same record, and the summary's counts equal the stub's tallies; claim again, and the works are added again.

**Acceptance Scenarios**:

1. **Given** a signed-in researcher on their own Person page, whose record holds 12 works Reactome added and 30 from other sources, **When** they press "Remove Reactome works from my ORCID record", **Then** the confirmation says 12 works, and on Remove only those 12 are deleted, and the summary says removed 12.
2. **Given** the same researcher, **When** they press Cancel, **Then** nothing is sent to ORCID.
3. **Given** a work Reactome added was already deleted by the researcher on ORCID's site, **When** the removal reaches it, **Then** it is counted as "already gone", not as a failure.
4. **Given** a signed-in researcher whose record holds no work Reactome added, **When** the page loads, **Then** no "Remove Reactome works from my ORCID record" control is shown.
5. **Given** a removal is running, **When** a claim or another removal is sent for the same session, **Then** it is refused with 409 until the first finishes.
6. **Given** a removal finished, **When** the researcher claims again, **Then** the works are added again, as on a first claim.
7. **Given** a removal stopped part-way (ORCID failed, or the job's limit), **When** it stops, **Then** it says how many were removed and that removing again removes the rest, and removing again does.

---

### Edge Cases

- **A person with thousands of works.** A curator with about 3,300 authored reactions means 34 bulk requests. The claim runs them as a background job, one at a time, within ORCID's rate limit, and the page shows its progress (FR-012, FR-034); no request stays open while it runs.
- **An event that is both authored and reviewed** by the same person is sent once, as both, never twice.
- **An event listed once per edit.** The node person lists already list an event once, at its latest edit (a difference spec 006 declares); the claim uses them as they are.
- **A pathway with a DOI** gets the DOI as a second identifier; a reaction never does, as before.
- **An event with no edit date** is sent without a publication date.
- **ORCID's answer to a batch is an error for the whole batch** (400, 500, timeout): the claim stops; earlier batches stand; the summary says how many were added and that claiming again adds the rest.
- **The sign-in is older than its limit** (FR-008): the next request answers 401 and the site offers sign-in again.
- **The content service restarts**: every session is gone, and visitors sign in again (FR-007). Their tokens were not revoked (the service no longer holds them); FR-016's revocation is best effort.
- **Disconnecting with works still to remove**: once disconnected, Reactome cannot remove works, so the confirmation says so (FR-041); signing in again makes removal possible again.
- **The return address of a sign-in** is anything but a path on this site (`//evil.example`, `https://…`, `javascript:`): it is replaced by the site's home page, never followed.
- **Two tabs**: a sign-in started in one tab and finished in another works, since `state` is checked against the session cookie, not the tab.
- **Cookies refused by the browser**: the callback cannot match `state` and fails with "sign-in could not be completed"; the site's message mentions cookies.
- **An iD written with a lower-case `x`**, on the Person or in the session: the same iD (FR-013, FR-037).
- **A list longer than the rows shown**: its claim button counts and claims the whole list, as the old one did.
- **A sandbox ORCID iD on the test site** can never equal a real Person's recorded iD, so Story 2 is shown on the test site through FR-022's test-only mapping.

## Requirements _(mandatory)_

### Functional Requirements

#### The endpoints

- **FR-001**: The node content service MUST serve the ORCID endpoints under `/orcid/`, outside `/ContentService/`, as one module, with each endpoint's behaviour as [contracts/endpoints.md](contracts/endpoints.md) gives it. They answer no CORS header (unlike `/ContentService/`, which any origin may read) and are not in the published API description. Every route also takes a trailing slash.
- **FR-002**: The callback MUST be served at `/content/orcid/callback`, the address the production ORCID client already has registered and the sandbox client has too, so no client needs a new redirect URI.
- **FR-003**: No endpoint MUST answer a token or a code, and none takes an ORCID iD: the iD is always the session's.
- **FR-004**: Claiming and removing MUST run as background jobs, one per session: the POST that starts one answers 202 at once with the job's progress, and `GET /orcid/job` answers its progress and, once it ends, its counts. (The CDN in front of the site ends a request after about 100 seconds, and a large claim takes longer.)
- **FR-005**: Each JSON answer's shape MUST be a type in `projects/contract/orcid.ts` (spec 016), written through it by the service and read through it by the site.

#### Sign-in and sessions

- **FR-006**: Sign-in MUST use OAuth 2.0's authorisation-code flow with a confidential client, a single-use random `state` (at least 128 bits) bound to the pending sign-in's cookie (FR-009) and good for ten minutes, and PKCE (S256) if ORCID's Member API accepts it (research R4); the code is exchanged on the server, with the client secret, once.
- **FR-007**: The access token, and everything ORCID returns with it, MUST be kept only in the content service's memory, in a server-side session the browser knows only by an opaque random identifier. The browser never receives the token, the refresh token or the code. Nothing writes them to disk, a database, another service or a log.
- **FR-008**: A session MUST end after 30 minutes without a request, 8 hours after sign-in, at disconnect, when ORCID rejects its token, at a new sign-in in the same browser, or when the service restarts. While its job runs (FR-004), the idle limit does not end it, and its token is revoked only when the job ends; the 8-hour limit always holds, and stops the job (so no token is held longer than 8 hours). The session identifier MUST be replaced at sign-in (no fixation); a job running under the old identifier moves to the new one when the iD is the same, so the page still shows it, and otherwise runs to its end and is then revoked. At most one job runs per ORCID iD, whatever the session.
- **FR-009**: The session cookie MUST be named `__Host-reactome_orcid`, and be `HttpOnly`, `Secure` when `SITE_ORIGIN` is https (behind nginx every connection reaches the service from loopback, so the connection cannot decide), `SameSite=Lax` (so it reaches the callback, a top-level navigation from ORCID), path `/`, with no domain, and carry no data but the identifier. A pending sign-in has a cookie of its own, `__Host-reactome_orcid_pending`, with the same attributes and `Max-Age=600`, so an abandoned sign-in never touches a session. A loopback development site on http uses the names without `__Host-`, since browsers accept that prefix only with `Secure`.
- **FR-010**: Every POST in the family MUST be refused (403) unless its `Origin` header is the site's own; sign-out MUST be a POST.
- **FR-011**: `GET /orcid/sign-in` MUST accept a return path and send the visitor back to it after sign-in only if, resolved as a URL against `SITE_ORIGIN`, it has that origin and is not an `/orcid/` path or the callback; the return is then the resolved path, query and fragment, so control characters, backslashes and encoded tricks cannot make it another site. Otherwise the site's home page. The callback sets `orcid` (and `reason`) in the return's query with a URL parser, replacing any already there, before the fragment.

#### Claiming

- **FR-012**: A claim MUST read the person's chosen lists with the same queries as the Person page's four lists, send an event both authored and reviewed once as both, build each work as [contracts/orcid-works.md](contracts/orcid-works.md) gives it, and send at most 100 works per request to ORCID's Member API v3.0, one request at a time, each with a 30-second limit, as a job (FR-004) that stops after 30 minutes and says how far it got.
- **FR-013**: A claim MUST be refused unless the session's ORCID iD equals the Person's recorded ORCID iD (case-insensitively, as before), or the session's iD is the one `ORCID_TEST_PERSON` maps and the Person is its dbId (sandbox or stub only, FR-022): 404 when there is no such Person, 403 when the Person has no ORCID iD or a different one. The ORCID iD a claim writes to is always the session's, never one from the request.
- **FR-014**: At most one claim or removal (FR-042) MUST run per session at a time (409 for another).
- **FR-015**: Errors MUST be answered as `OrcidError`: the status, a `code` the site can branch on, and a `message` fit to show; never ORCID's own text, a token, a stack trace, or an iD other than the caller's.

#### Tokens at ORCID

- **FR-016**: When the researcher disconnects ("Disconnect Reactome from my ORCID", FR-041) and when a session expires, the service MUST revoke the access token at ORCID, best effort, with ORCID's revocation endpoint (research R5), so that no grant outlives the session; a session whose job runs is revoked when the job ends (FR-008). Expiry is noticed by a sweep once a minute, not only when the browser returns, and a session dropped by the 10,000 cap is revoked too. Reactome never uses a token after the session; a future feature that updates works would ask the researcher again. (Decided 3 Dec 2026, research R5.)

#### Disabled, sandbox and production

- **FR-017**: The ORCID client id, client secret, ORCID's authorise and API base addresses, the site's origin, the redirect URI and the claim log's path (FR-023) MUST be read from the environment (the host's private settings); none is in the repository, a log, or an answer.
- **FR-018**: The feature MUST be enabled exactly when those settings are complete and valid. This replaces the old machine-name gate.
- **FR-019**: When disabled, `GET /orcid/status` MUST answer `{"enabled":false,"signedIn":false}`, every other ORCID endpoint 404 `orcid.disabled`, and the site MUST show no ORCID control.
- **FR-020**: ORCID's hosts MUST be checked against an allowlist: the sandbox's two hosts; a loopback address only with `ORCID_STUB=1`; ORCID's production hosts only with `ORCID_PRODUCTION=1`, which this spec sets nowhere; anything else (another host, a variant of an allowed one by case, a trailing dot or a port, ORCID's other environments) leaves the feature disabled.
- **FR-021**: No automated test MUST send a request to any ORCID server; tests use a stub on the loopback interface, and a request elsewhere fails the test.
- **FR-022**: On the test site, a sandbox ORCID iD MUST be matched to a Person by a test-only setting, `ORCID_TEST_PERSON=<sandbox iD>:<dbId>`, honoured only when the sandbox or the stub is configured and refused at start-up alongside production settings. It names a Person whose owner has agreed: a curator has offered their own Person, whose authored and reviewed events then go to the sandbox account's record, never to their real one: the test site never writes to a real record (FR-020). The entries in their real record the curator expected come with the switch to production, where they make the first real claim (the maintainer, 3 Dec 2026). The setting lives in the test site's private settings, never in the repository. `GET /orcid/status` tells the site the mapped Person (`testPerson`), so the page shows that Person's claim controls to the sandbox account. (Decided 3 Dec 2026, research R11.)

#### The record of claims

- **FR-023**: After each claim, the service MUST append one line per work ORCID added (stable id, ORCID iD, put-code, created and last-modified dates, the time, and `claimed`) to a claim log on the server, a JSON-lines file at the path the setting `ORCID_CLAIM_LOG` names; after each removal (Story 6), one line per work removed, marked `removed`. Outreach retrieves the file when it wants a report; nothing is e-mailed. The file holds no token, name or session identifier; a failure to write it is logged by code and never changes the researcher's answer. Without the setting the feature is disabled (FR-018). The old module's sign-in record is not kept, and nothing is sent to the report webapp. The log is kept indefinitely, as the record of who claimed what; a researcher who asks has their lines deleted (FR-027). (Decided 3 Dec 2026, research R10; the form outreach wants it in is to be confirmed with outreach.)

#### Privacy and logging

- **FR-024**: The service's log MUST NOT record access tokens, refresh tokens, codes, `state`, session identifiers, cookies, names or ORCID iDs. Failures are logged by error code and counts. The web server's access log MUST NOT record the callback's query string. The claim log (FR-023) is a record, not the service's log: it holds the ORCID iD with each work, and nothing else of the list above.
- **FR-025**: Every answer in the family MUST carry `Cache-Control: no-store`; the callback's redirect MUST carry `Referrer-Policy: no-referrer`.
- **FR-026**: Tests, fixtures and recordings MUST use placeholder people and ORCID iDs from the stub or the sandbox only: no real person's name, iD, record or token in the repository, logs or test output.
- **FR-027**: The site's privacy notice MUST say what the ORCID sign-in keeps (the session in memory for at most 8 hours; the claim log, per FR-023, kept indefinitely, and that a researcher may ask for their lines to be deleted by writing to help@reactome.org) before the feature is offered on the test site, in wording the maintainer approves.

#### Rate limits

- **FR-028**: The web server MUST budget the family per client address (its own zone, as the contact form has), and the service MUST stay within ORCID's published request rate for its own calls.

#### The site

- **FR-029**: The Person page MUST show, when the feature is enabled, on every Person page whether or not the Person has an ORCID iD (the old Person page offered nothing for a Person without one, research R14):
  - to a visitor not signed in: "Are you {the Person's name}?" with "Sign in with ORCID";
  - when signed in as the page's person (FR-037): the signed-in iD and "Disconnect Reactome from my ORCID"; "Claim all your works (N)" beside the Person's iD; and, beside each of the four lists that has at least one row and only there, its own button ("Claim authored pathways (N)", "Claim reviewed pathways (N)", "Claim authored reactions (N)", "Claim reviewed reactions (N)"), N as FR-032 counts it, whether the list is shown in full or not;
  - when signed in on a page whose Person has no ORCID iD: the signed-in iD, "Disconnect Reactome from my ORCID" and "Let us know your ORCID";
  - when signed in on a page whose Person has another ORCID iD: the signed-in iD, "Disconnect Reactome from my ORCID", and the notice "You are signed in with ORCID iD {the session's iD}, which is not this person's ORCID iD."; no claim control and no "Let us know your ORCID" (the user's decision, 2 Dec 2026; the old pages showed nothing there, research R14);
  - when signed in as the page's person (FR-037, or FR-022's mapping) and the signed-in record holds at least one work Reactome added (from `GET /orcid/works`), "Remove Reactome works from my ORCID record" (N), beside the signed-in iD (Story 6, FR-042);
  - beside the "ORCID" label, a link to the user guide's "Claim your work" page (the old label linked to a page about the integration).
- **FR-030**: The Person page MUST show the sign-in's outcome when the callback returns to it with `?orcid=`, and then remove the parameter from the address. The words: signed in, "Thank you for connecting your ORCID iD."; declined, US1 scenario 3's; failed, US1 scenario 4's, with the hint about cookies for `reason=state`. Never ORCID's own error text. A sign-in that returns to the home page (an unknown pending sign-in) shows the failure there.
- **FR-031**: The site MUST show an error's `message` in an error dialog; when the answer is not an `OrcidError` (a network failure, or a web server's own error page), "Something went wrong; please try again."; and on 401, "Your ORCID sign-in has ended; please sign in again" with the sign-in control, never the generic text (the old page showed "Unexpected error" for an ended sign-in, research R14).

#### Carried over from the old pages

What the old pages did, from [research R14](research.md), kept where it was right and corrected where it was not.

- **FR-032**: The count on "Claim all your works" and in its confirmation MUST be the number of works the claim sends: an event both authored and reviewed counted once (the old button counted it twice). Each narrower button's count is its list's full length, not the rows shown. The counts come from the four lists the page already has, by stable id.
- **FR-033**: Every claim button MUST first ask for confirmation, in a dialog titled "Claim your works?" that says "{N pathways and M reactions} will be added to your ORCID record." (only the pathways or only the reactions when the other count is 0; "N authored pathways" and the like for a narrower button), with Claim and Cancel. For "all" it also says "Alternatively, you can claim only the pathways or only the reactions you authored or reviewed, with the buttons beside each list." The page sends nothing until Claim is pressed.
- **FR-034**: While a job runs, the page MUST show a progress view, "Claiming your works" (or "Removing Reactome works"), with "{done} of {total} works" and a determinate progress bar from `GET /orcid/job`, polled every two seconds (a 429 or 503 from the web server's rate limit is waited out and retried, never shown as an error), and the words "This goes on if you leave this page; come back to see how it ended."; every claim, removal and disconnect control is disabled meanwhile. A page opened while the session's job runs shows the same view.
- **FR-035**: When a claim ends, the page MUST show a summary dialog: "Claiming finished" (or, stopped, the job's `message`), then "Works sent" (`done`), "Added to your ORCID record" (`added`), "Already in your record" (`alreadyPresent`), and, only when more than 0, "Not added" (`failed`), each labelled (the old page left the errors' label hidden); and a link "Visit your ORCID record" to the signed-in iD's record. The page stays as it was; claiming again is allowed.
- **FR-036**: When a job stops after earlier batches were done, what they did MUST be counted in the job's counts and `message`, and recorded as FR-023 says, exactly as if the job had finished (the old module answered the error alone and recorded nothing).
- **FR-037**: The site MUST decide "this is the signed-in person's page" by the server's rule (FR-013): the Person's recorded iD equals the session's, ignoring case. The page never shows a claim button the server would refuse, nor hides one it would accept (the old page compared case-sensitively).
- **FR-038**: "Let us know your ORCID" MUST open a form on the site, not a page of the service: a heading "Please share your ORCID iD with us. One of our curators will add it to your Person record; it will appear after the next release."; Name, filled with ORCID's name for the account and editable (it may be empty); e-mail address, required; Subject, fixed, as US3 says; Message, editable, filled by the site with the old text ("Please add my ORCID iD {the session's iD} to my Reactome Person record." and the Person page's address); the site's human check; and Send. It MUST say "Thank you for contacting us. We will get back to you shortly." only on a 2xx answer from the contact endpoint, and otherwise "Your message could not be sent. Please try again, or write to the help desk." (the old page thanked the visitor for a message the server had refused). No "send me a copy" option (spec 006 D23 never sends one).
- **FR-039**: The help-desk message MUST carry the signed-in ORCID iD as ORCID attested it, added by the content service, not taken from the form (the user's decision, 2 Dec 2026; the old server did the same, research R14). When a `POST /contact` request carries a live ORCID session, its `Origin` is the site's own (`SITE_ORIGIN`: the contact endpoint answers any origin, and the cookie would reach it from a sibling subdomain), and its subject is the ORCID one, the contact endpoint appends to the message "----- Added by the server -----" and "Signed-in ORCID iD: {the session's iD}". Whatever the visitor edited in the text, that line is the session's; a request without a session gets no such line, and the contact endpoint's other behaviour is unchanged (spec 006 D23).
- **FR-040**: The site MUST NOT write the signed-in account into a page's markup (the old JSON-LD block of iD and name, research R14), unless T003 finds that ORCID's guidance requires it of a member; the signed-in iD is shown as text (FR-029) (the user's decision, 2 Dec 2026).

#### Decided 3 Dec 2026: disconnecting, and removing Reactome's works

- **FR-041**: "Disconnect Reactome from my ORCID" MUST first ask for confirmation, in a dialog titled "Disconnect Reactome from your ORCID record?" that says "This signs you out and withdraws the access you gave Reactome at ORCID. Works Reactome already added stay in your record; to remove them, use 'Remove Reactome works from my ORCID record' before you disconnect.", with Disconnect and Cancel. Disconnect calls sign-out, which ends the session and revokes the token (FR-016).
- **FR-042**: "Remove Reactome works from my ORCID record" MUST remove, from the signed-in record only, exactly the works whose source is Reactome's client (research R15), one ORCID delete per work, a few at a time within ORCID's rate limit, as a job (FR-004, FR-014: one per session, shared with claims), with the limits of FR-012. It MUST first ask for confirmation, in a dialog titled "Remove Reactome works from your ORCID record?" that says "{N} works that Reactome added will be removed from your ORCID record. Nothing else in your record changes. You can claim them again at any time from your Person page.", with Remove and Cancel; show FR-034's progress view; and end with a summary "Removing finished" (or, stopped, the job's `message`): "Removed" (`removed`), "Already gone" (`alreadyGone`), and, only when more than 0, "Not removed" (`failed`), with "Visit your ORCID record". A job stopped part-way counts what was removed, and records it (FR-023, FR-036).
- **FR-043**: The user guide's "Claim your work" page, and the summary after a claim, MUST say that works Reactome added can be removed from the record at any time and claimed again later (the curators' request, 3 Dec 2026).

### Key Entities

- **Sign-in session**: what the service holds for one signed-in browser: the ORCID iD, the name ORCID returned, the access token and its scope and expiry, the sign-in time and last use. In memory only.
- **Pending sign-in**: a sign-in started and not finished: the `state`, the PKCE verifier, the return path, the start time. In memory only, ten minutes.
- **Work**: one pathway or reaction as an ORCID work: title, type, short description, publication date, the stable id and DOI as identifiers, Reactome addresses, and the contributor role.
- **Job**: one claim or removal running in the background for one session, with its counts (`OrcidJob`).
- **Claim record**: one line of the claim log: one work ORCID added (`claimed`) or Reactome removed (`removed`), with stable id, ORCID iD, put-code, created and last-modified dates and the time.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: On the test site with sandbox credentials, a sandbox account completes sign-in, a claim of all its mapped Person's works, and the works appear in the sandbox record, with no duplicates after a second claim; removing them leaves the record with none of Reactome's works and every other work; disconnecting removes Reactome from the sandbox account's trusted organisations.
- **SC-002**: Every row of [contracts/checks.md](contracts/checks.md) is a test that has been shown failing against a broken implementation before it passed (constitution III).
- **SC-003**: A search of the repository, the service's logs from the test run and the test output finds no access token, code, client secret or real ORCID iD.
- **SC-004**: With no ORCID settings, or with production addresses and no production switch, no ORCID control appears on any Person page and every ORCID endpoint but `/orcid/status` answers 404.
- **SC-005**: A claim of 3,300 works against the stub completes as a job, in batches of at most 100, with its progress readable throughout and no request open longer than a few seconds.
- **SC-006**: Every difference from the old module, its pages included ([research R14](research.md)), is a row in the register of declared differences.

## Assumptions

- The sandbox client is registered by the maintainer with only non-production redirect URIs (`https://<test-site>/content/orcid/callback`, `https://<test-site>/ContentService/orcid/callback` and the same two on the site the test site moves to once it becomes the release; ORCID accepts HTTPS only, so none on `localhost`, where development uses the stub ORCID); its id and secret are installed in the test site's private settings by the maintainer (done, T001). The service uses the `/content/orcid/callback` one (FR-002).
- The content service runs as one process per deployment, so an in-memory session store is shared by every request. If it ever runs as several, sessions move to a shared store first (plan, Complexity Tracking).
- The site and the content service are served from the same origin (nginx routes `/orcid/` and the callback to the service on the site's host), so a cookie the service sets is sent with the site's requests.
- Scope `/activities/update` is what Reactome requests, as before; nothing else.
- Out of scope: production credentials, switching production on, updating works already claimed, deleting them other than by the researcher's own removal (Story 6), claiming from any page but the Person page, and linking an ORCID iD to a Person from the site: a curator records it, from "Let us know your ORCID", because the release graph is read-only and self-service linking could be abused (confirmed 3 Dec 2026).
