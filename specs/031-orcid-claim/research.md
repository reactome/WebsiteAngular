# Research: ORCID "Claim your work" on the node content service

Decisions taken in writing this spec, each with what was considered. Sources: data-content's `org.reactome.server.orcid` package and its pages (the Person page's claim buttons, the callback page, the error handler; read line by line for R14, 2 Dec 2026); the reverted May 2026 ContentService port and its revert; the class and field names of the host's report webapp (no data read); ORCID's public documentation as known when writing, to be checked where marked **verify** (T003). No request was made to ORCID or to any Reactome service.

## R1. Home: node, one family

**Decision**: a family module `tools/content-node/orcid-endpoints.ts`, with shared modules beneath it: `orcid-client.ts` (every call to ORCID), `sessions.ts` (the session store and its cookie), and the Person lists' query moved out of `person-endpoints.ts` into a shared module so that two families can read it (a move, proved by `scripts/check-move.mjs`).

**Why**: spec 010's rule (logic Reactome writes for the website, no Java library at its core) and the maintainer's decision of 16 Nov 2026. Spec 014's layout: a family imports only shared modules and leaves; `boundaries.spec.ts` holds it.

**Rejected**: the Java ContentService (decided against); a separate service (a second process, image and nginx upstream for eight routes, and a second reader of the Person lists).

## R2. Endpoint shapes: the site's own

**First written** (17 Nov 2026): keep the old module's paths and shapes where safe, under `/ContentService/orcid/`, and declare each change.

**Decided 3 Dec 2026** (the maintainer: "they could be whatever endpoints you think are best"): nothing serves the old endpoints, and nothing but the old pages ever called them, so there is nothing to stay compatible with. They are redesigned for the new site ([contracts/endpoints.md](contracts/endpoints.md)):

- **Under `/orcid/`, not `/ContentService/`.** The ContentService answers any origin, because other sites' pages read it; these answers belong to one signed-in browser, and no other origin may read them. They are not part of the published API either.
- **The callback stays at `/content/orcid/callback`**, the address the production client and the sandbox client already have registered, so no client changes.
- **No iD in any path or body**: the record written to is always the session's; the Person is named by dbId (so the graph lookup's handling of the iD's case does not matter).
- **Claims and removals are background jobs**, one per session, followed by polling: the CDN in front of the site ends a request after about 100 seconds, and a large claim takes minutes.
- **One claim route with a `lists` field** in place of five; **one error shape** (`{status, code, message}`) in place of the old envelope's five keys, two always null.
- **Retired**: `token`; a GET sign-out; `authenticated` as `true`/`false`; `let-us-know-your-orcid` (the site writes the text, and the contact endpoint adds the attested iD, FR-039); `/orcid-callback` as a page (the callback returns to the Person page).

## R3. Sessions: server-side, in memory, opaque cookie

**Decision**: a `Map` in the content service's memory from a 256-bit random identifier to the session; cookie `__Host-reactome_orcid` (`HttpOnly`, `Secure` when the site's origin is https, `SameSite=Lax`, `Path=/`, no `Domain`), holding only the identifier. Pending sign-ins live beside the sessions, kept apart and capped on their own, for ten minutes. Idle limit 30 minutes, absolute 8 hours. At most 10,000 sessions; past that, the least recently used goes (measured need is a handful at a time: the old feature's claims were counted in a daily digest).

**Why**: the token is a bearer credential for writing to a researcher's ORCID record, valid for years. Kept on the server, a script injected into the site cannot read it; kept in memory, it never reaches a disk, a backup or another service. A restart signs everyone out, which costs a researcher one more sign-in.

**`Path=/`**: the callback is at `/content/orcid/callback` and the other endpoints under `/orcid/`; a cookie scoped to either prefix would not reach the other. The `__Host-` prefix makes the browser refuse the cookie unless it is `Secure`, has `Path=/` and no `Domain`, so no other subdomain can set or shadow it. **`Secure` from the origin**: behind nginx every connection reaches the service from loopback, so the connection cannot tell a deployment from a development machine; `SITE_ORIGIN`'s scheme can. On an http development site the cookie is plain `reactome_orcid`.

**`SameSite=Lax`, not `Strict`**: ORCID's redirect back to the callback is a cross-site top-level navigation; `Strict` would withhold the cookie there and fail every sign-in.

**Rejected**: Express's session middleware (a dependency for one map, and its defaults would need overriding one by one); a signed or encrypted cookie holding the token (the token would then sit in the browser, encrypted or not, and could not be revoked by deleting it on our side); a database (a store of long-lived credentials is the thing to avoid).

**One process**: the service runs as one process per deployment today. If that changes, sessions need a shared store first; the plan's Complexity Tracking names it.

## R4. `state` and PKCE

**`state`**: required. 32 random bytes, base64url, bound to the cookie's pending sign-in, compared in constant time, deleted on first use, ten minutes. The old module sent none, so a visitor could be signed in to an account of someone else's choosing (login CSRF), and could then claim works into it.

**PKCE (S256)**: ORCID's OAuth server is an implementation of the standard authorisation-code flow; whether its Member API token endpoint accepts and checks `code_verifier` for a confidential client is to **verify** on the sandbox (T003). If it does, send it: it binds the code to this sign-in even if the code leaks. If ORCID ignores it, sending it is harmless but proves nothing, and the spec's protection rests on `state`, the client secret and the server-side exchange. The stub checks it either way, so the code is ready.

**OpenID Connect `nonce`**: not used. Reactome requests `/activities/update`, not `openid`; the iD comes back in the token answer.

## R5. Token lifetime and revocation

ORCID's access tokens are long-lived (the old module's own comment shows an `expires_in` of about 20 years). Reactome uses a token only within the session that obtained it.

**Revocation**: ORCID documents a revocation endpoint for member clients (`/oauth/revoke`, client credentials and the token; documented, R16). FR-016 calls it, best effort, when the researcher disconnects and at expiry, so that no grant outlives the session. Keeping the grant would only make sense if Reactome later wrote to records unprompted (for instance to update claimed works when an event changes), which nothing does or plans.

**Decided 3 Dec 2026**: revoke. The researcher's control is "Disconnect Reactome from my ORCID", with a confirmation (FR-041); it replaces the plain "Sign out" the spec first had, since signing out now also withdraws Reactome's access. The curators agreed to revoking; replacing "Sign out" with the one control was chosen in writing this spec, and can become two controls if they prefer. **Renamed, Dec 2026**: the control is "Sign out of ORCID", with a line under it saying that signing out also ends Reactome's access; "Disconnect Reactome from my ORCID" read as unlinking the Person from the iD (T033). A restart of the service loses its sessions without revoking their tokens; that is the limit of "best effort".

**Refresh tokens**: never used; discarded on receipt.

## R6. ORCID Member API version

The old module called v2.1. ORCID's current Member API is v3.0, and v2.x has no announced retirement date (R16). The port uses v3.0. The names change (`type` `data-set`, lower-case contributor roles and sequences, the `application/vnd.orcid+json` media type, put-codes and dates in the same places); what is sent does not ([contracts/orcid-works.md](contracts/orcid-works.md)). The bulk limit stays 100 works per request (**verify**).

**Roles kept as they were**: a reviewer is written as contributor role `assignee`, sequence `additional`, as the old module wrote it. ORCID's role vocabulary has no "reviewer" for works; changing the mapping would make re-claimed works differ from those already in researchers' records. A change is a separate decision.

## R7. `{orcid}/works`

The old endpoint passed ORCID's whole works list through, which carries every work in the record, from every source, and nothing in the old site called it. The new answer keeps the same checks but narrows to the works Reactome's client added (`source-client-id` equals the client id), as `OrcidWork`: what the site needs to mark "already in your ORCID record". Whether `/activities/update` lets Reactome read its own works whatever their visibility is to **verify** (T003); ORCID's documentation says a source can read the items it added.

## R8. Turning the feature on and off

The old gate compared the server's machine name with a configured one, so a copy of the configuration on another machine was off, and on the production machine it was on whatever the credentials. The replacement: on exactly when all settings are present and valid (`ORCID_CLIENT_ID`, `ORCID_CLIENT_SECRET`, `ORCID_AUTH_BASE`, `ORCID_API_BASE`, `ORCID_REDIRECT_URI`, `SITE_ORIGIN`, `WORK_SITE_ORIGIN`, `ORCID_CLAIM_LOG`), and off, with one start-up line naming the missing setting (never its value), otherwise. ORCID's production hosts are refused unless `ORCID_PRODUCTION=1` is also set, which nothing in this spec sets. The stub's loopback address is accepted only with `ORCID_STUB=1`, which only tests set.

## R9. Rate limits

**Our side**: an nginx zone `orcid_rate`, per client address: 60 requests a minute, burst 20. A sign-in is three requests (sign-in, callback, status); a page view one (`status`), two with `works`; a job one to start and one every two seconds while it runs (FR-034), 30 a minute; two tabs polling at once exceed the budget, so the site waits out a 429 or 503 and retries (FR-034). Applied to `/orcid/` and the callback.

**ORCID's side**: ORCID publishes per-client limits for the Member API (24 requests a second, burst 40, R16). A claim's batches are sent in sequence, one at a time, so a single claim cannot approach them; FR-014's one job per session and nginx's zone bound the total; a removal's deletes run a few at a time, under the limit T003 records.

## R10. The record of claims, and what is not recorded

The old module sent two things to the host's report webapp: each claim's added works (stable id, ORCID iD, put-code, created and last-modified dates), and, at each sign-in, a record of each sign-in (R14). Claim records the report webapp refused were kept in memory and sent again each hour; a later refusal replaced them, so only the latest failed claim's records were retried. The report webapp keeps them (its classes `OrcidClaim`, keyed by stable id and iD; a sign-in class; `OrcidDigester`, a per-person count) and mails a daily and weekly claiming digest to the team (`OrcidReportScheduler`).

**Recommended at first**: send the claim records to the report webapp through the old module's call, so its digest kept working. The alternatives were a record of node's own, or none.

**Decided 3 Dec 2026** (FR-023): a log on the server, which outreach retrieves when it wants to see who claimed what; no e-mails (the curators suggested a log on the server that outreach collects from time to time, rather than e-mail). So:

- A JSON-lines file, appended to, at the path `ORCID_CLAIM_LOG` names, outside the repository; one line per work added (`claimed`) or removed (`removed`, Story 6), in [data-model.md](data-model.md)'s shape.
- Nothing is sent to the report webapp; its claiming digest stops receiving claims, which it has not received since the old pages stopped serving the feature.
- No sign-in record, as before: the sign-in carries the access token, which leaves the service's memory for nowhere.
- **Kept indefinitely** (the maintainer, 3 Dec 2026): it is the record of who claimed what, and what it holds (an ORCID iD and the works claimed) is public in the researcher's ORCID record anyway. The privacy notice says so, and that a researcher may ask for their lines to be deleted by writing to help@reactome.org (the maintainer, 3 Dec 2026); the help desk passes the request to whoever keeps the server.
- **The form, decided 3 Dec 2026** (the maintainer: outreach would not have a view on the format, so the best one is chosen here): JSON lines, one object per work added or removed, with the fields of [data-model.md](data-model.md)'s claim record. One line per event can be appended safely while a claim runs, read a line at a time, and filtered or counted with standard tools (`jq`, or a short script that writes a table); its first five fields are the old module's `OrcidClaimRecord`'s, so a report written for the old records reads these too. A table (CSV) was set aside: a title or a field could hold a comma, and a change of columns breaks old readers where a JSON field added is ignored.

## R11. Sandbox accounts and the Person check

A claim is allowed only when the session's iD equals the Person's recorded iD. ORCID's sandbox issues its own iDs; none equals a real contributor's. So on the test site, with the real graph, no sandbox account can claim anything unless something maps one to a Person (FR-022).

**Recommendation**: a test-only setting, `ORCID_TEST_PERSON=<sandbox iD>:<dbId>`, honoured only when the stub or the sandbox is configured, and refused at start-up alongside production settings; it names a Person whose owner has agreed (for instance, a team member's own record), in the host's private settings, never in the repository. The works then go to a sandbox record, which ORCID's sandbox exists for.

**Alternatives**: a synthetic Person in the test graph only (needs a change to the graph the test site serves, which is a release image); no claim on the test site (Story 2 would be proved against the stub only).

**Decided 3 Dec 2026**: the mapping, to a curator's own Person, which the curator offered for testing. Their real iD is on ORCID's production registry, which the test site never calls (FR-020); so the sandbox account stands in for them, mapped to their Person, and their authored and reviewed events, the release's new reviews among them, are written to the sandbox record. Their real record is untouched. The curator expected new entries in ORCID, presumably in their real record. That cannot happen from the test site, which never writes to a real record (FR-020); so the maintainer decided (3 Dec 2026) on the sandbox stand-in for the test site, and the curator's own iD for the first real claim once production is switched on. The site learns the mapping from `GET /orcid/status` (`testPerson`), or it would show "not this person's iD" (the design review's point).

## R12. The site

What the old pages showed, word for word and with their conditions, is R14; FR-029 to FR-040 carry it over where it was right.

- **Full-page redirect, not a popup**: the old page opened ORCID in a popup and reloaded the opener. Popups are blocked by default in many browsers, and the opener dance needs script on both pages. The new flow navigates away and back, carrying the Person page as `return`.
- **The outcome on the Person page itself**: the callback returns to the page the sign-in started from with `?orcid=` (the service checked the path), and the page shows the outcome and removes the parameter; no page of its own.
- **A progress view** while a job runs, polling `GET /orcid/job`; the job runs on if the page is closed, and a page opened meanwhile shows it.
- **Claim controls** on the Person page only, as before: "Claim all your works" in the header, the four narrower buttons beside their lists, each with a confirmation stating the count, the summary in a dialog with a link to the researcher's ORCID record.
- **"Let us know your ORCID"** opens a small form (name, e-mail, the pre-filled subject and message, the Turnstile widget) that posts to `POST /ContentService/contact`, the content service's help-desk endpoint (spec 006 D23), so the human check, limits and mail path are the ones already reviewed.
- **The user guide** (`documentation/userguide/claim-your-work.mdx`) describes the popup; T025 updates its words. Its screenshots wait for the curator's new ones.

## R13. Privacy

What the feature handles: researchers' ORCID iDs and names (from ORCID's token answer), their access tokens, and which Reactome events they claimed.

| Data                         | Where                            | How long                                                                          | Who can read it                           |
| ---------------------------- | -------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------- |
| Access token, iD, name       | Content service memory (session) | ≤ 30 minutes idle (or to the end of a running job), ≤ 8 hours, ends at disconnect | No one: never answered, logged or written |
| iD, name                     | The signed-in browser (`status`) | The page's life                                                                   | That browser                              |
| Claim log (no token)         | A file on the server (FR-023)    | Indefinitely; deleted on request                                                  | Outreach, and the server's operators      |
| Callback query (code, state) | Nowhere: nginx logs off for it   | —                                                                                 | —                                         |

The privacy notice already covers contributors' names and iDs for credit attribution; T025 adds a paragraph on the sign-in, for the maintainer's approval (FR-027).

**Tests and fixtures**: the stub's accounts are placeholder people (`Placeholder Researcher`) with iDs from ORCID's documentation examples (`0000-0002-1825-0097`, ORCID's fictitious example researcher) or issued by the stub from a reserved range it documents, never a contributor's. The fixture Persons are placeholders too, under the repository's fixture rule (placeholder all people and the free text that cites them).

## R14. What the old pages did

The maintainer named data-content's controllers and pages as the reference for the feature's logic (1 Dec 2026). Much of the claim flow lived in the pages' inline script, which R2–R13 did not cite. This is what they did, read from data-content at commit `9fb9c9a` on 2 Dec 2026; nothing was run and no request was made. Pages are under `src/main/webapp/WEB-INF/pages/`, Java under `src/main/java/org/reactome/server/`.

### Where the controls were

- **On Person pages only**: the Person page (`graph/person.jsp`, which includes `graph/personTableCommon.jsp` and `graph/personCommon.jsp`), its four "show all" pages (`graph/personShowAll.jsp`, including `graph/personShowAllCommon.jsp`) and the widget versions of both (`graph/personWidget.jsp`, `graph/personShowAllWidget.jsp` L47–51). The contributors page (`graph/contributors.jsp` L75–86), search results (`search/results.jsp` L103–109, L205–214), an event's Authored and Reviewed lists (`graph/generalAttributes.jsp` L90–99 and the two blocks like it) and the icon pages (`icon/detailsCommon.jsp` L44–46, L61–63) only link: to the Person page, by ORCID iD when the Person has one and by dbId otherwise, or to orcid.org. The contributors page's introduction points to the user guide's claim tutorial (`graph/contributors.jsp` L20–24). The new site has no Person widget pages, so their controls have nowhere to go.
- **Every control sat behind the machine-name gate** (`showOrcidBtn`, set in `controller/AuthorReviewedController.java` L181, L212, L238 from `util/WebUtils.java` L52–58).
- **The Person page showed the ORCID row only for a Person with an iD** (`personTableCommon.jsp` L33–82). So on the Person page itself, a Person without an iD offered neither sign-in nor "Let us know": that link's condition, `empty person.orcidId` (L71), sits inside `not empty person.orcidId` (L33) and can never hold. The show-all pages have no such wrapper, and were the only place "Let us know" could appear (`personShowAllCommon.jsp` L47–54, L67–74).
- **Signed out**: a button "Are you {name} ? Register or Connect your ORCID" (`personTableCommon.jsp` L50–57, `personShowAllCommon.jsp` L47–54), on anyone's page. The row's "ORCID" label carried an information icon linking to the site's page about the ORCID integration (`personTableCommon.jsp` L34–38).
- **Signed in, on this Person's page** (the page's test: `person.orcidId == tokenSession.orcid`, `personTableCommon.jsp` L6, `personShowAllCommon.jsp` L6, `personCommon.jsp` L4): the ORCID logo, linked to the record and titled "You are logged in with your ORCID account" (`personTableCommon.jsp` L41–45); "Claim all work (N)" beside the iD (L59–68); and under each of the four lists that has rows, "Claim authored pathways (N)", "Claim authored reactions (N)", "Claim reviewed pathways (N)" or "Claim reviewed reactions (N)" (L178–193, L257–272, L336–351, L416–431). A show-all page had one button, "Claim {its list} (N)" (`personShowAllCommon.jsp` L56–65).
- **Signed in, on another Person's page**: no claim, no sign-in, no sign-out, nothing saying who was signed in. "Let us know your ORCID" appeared only on a show-all page whose Person had no iD (L67–74); a Person with a different iD showed nothing at all.
- **The page compared case-sensitively** (the `==` above); the server ignored case (`orcid/controller/OrcidController.java` L170). An iD recorded with a lower-case `x` showed no claim buttons, though the server would have accepted the claim.
- **No sign-out control on any page.** `GET /orcid/signout` existed (`orcid/controller/OrcidAuthorizationFlow.java` L113–119) and nothing called it. A sign-in ended with the servlet session (no timeout is configured, so the container's default idle limit) or when ORCID refused the token.
- **The signed-in account in the page's markup**: on the Person's own page, a JSON-LD block (`personCommon.jsp` L6–11, commented "Orcid requires a metadata of the authenticated user"), `{"author":[{"ORCID":"https://orcid.org/<iD>","authenticated-orcid":true,"given":…,"family":…,"sequence":"first","affiliation":["ORCID, Inc."]}]}`, built at sign-in (`OrcidAuthorizationFlow.java` L100–101, `orcid/domain/AuthorMetadada.java`) and written into the page.

### Sign-in

- **A popup**: the button opened a 500 × 600 window at `/content/orcid/login` (`personCommon.jsp` L131–135).
- **`login`** (`OrcidAuthorizationFlow.java` L53–60) built the redirect URI from the request's own address, `https` only on the production host (`orcid/util/OrcidHelper.java` L191–196), and sent no `state`.
- **The callback with a code** (L62–67) answered `orcid/token.jsp`: "Retrieving access token from ORCID" with a spinner (L141–157), while its script called `/content/orcid/token?code=…`. On `true`: "Thank you for connecting your ORCID" and "You will now be directed back to the submission system website." (L159–162); then, every 3.5 seconds, it reloaded the opener and closed itself, or went to the home page when there was no opener (L178–188). On a failure: a browser alert with the answer's `user-message`, then the home page (L191–195).
- **The callback without a code** (declined, or ORCID's error; L68–71) answered `orcid/error.jsp`: "Couldn't get access to your ORCID records" with ORCID's `error_description` in a code block, and "This window will close automatically", which it did after 5 seconds (L15, L24–30). Declining and failing looked the same.
- **`token`** (`OrcidAuthorizationFlow.java` L74–111): on ORCID's 200, kept the token record in the servlet session, built the JSON-LD, and sent a sign-in record to the report webapp (L98–101; `orcid/dao/OrcidReportDAO.java` L75–76, L120–121). Every failure, ORCID's 401 included, was caught and rethrown without ORCID's answer (L108–110); the error handler then read that missing answer (`exception/GlobalExceptionHandler.java` L97–102), so no failure reached the page with a `user-message` to show. A researcher whose ORCID name is one word, or not public, could not sign in at all: building the JSON-LD splits the name in two (`AuthorMetadada.java` L30–32), and that failure fails the sign-in.
- **How a page knew**: from the server session while the page was built (`personTableCommon.jsp` L5). The page called `authenticated` only just before a claim.

### Claiming

- **The counts on the buttons**: "Claim all work (N)" was the sum of the four lists' lengths (`personTableCommon.jsp` L61–62), so an event both authored and reviewed counted twice, though the server sent it once (`OrcidController.java` L62–71). Each narrower button showed its list's full length, not the 15 rows the Person page shows (`AuthorReviewedController.java` L40, L193–209). The show-all pages for reviewed pathways and for authored reactions stored their count under the wrong name (`AuthorReviewedController.java` L86, L101), so their confirmations said 0.
- **The confirmation** (`personCommon.jsp` L41–44, L138–149, L217–256): a dialog titled "Claim your works ?": "A total of **N pathways and M reactions** will be added to your ORCID record. If you don't want to continue hit cancel." (only pathways, or only reactions, when the other count is 0; "N authored pathways" and so on for a narrower button). For "all" it added "Alternatively, you can opt to claim only pathways or only reactions that you have authored or reviewed as indicated below." Buttons: Claim, Cancel.
- **A check before sending**: GET `authenticated` (L152–156). `false` opened "Session Expired", "Please log in again", with one button, Reload (L47–70, L196–198); a failed request, "Unexpected error. Please try again." (L200–203).
- **The request**: POST `/content/orcid/claim/{all|pa|pr|ra|rr}`, `text/plain`, the body the Person's iD, or its dbId when it has none (L161–167). The dbId was never sent in practice: the buttons needed an iD.
- **While it ran**: a modal that could not be closed, "Claiming works...", "Please wait while works are claimed", "Note: This may take a few seconds. Do not close this window.", with an indeterminate progress bar (L17–22, L91–105, L157–159).
- **After**: a dialog "Claiming Summary", "Synchronization has finished", "Claimed: {total}", "Created: {totalIncluded}", "Existing: {totalConflict}", and, when `totalErrors` was more than 0, that number, whose "Errors:" label stayed hidden (L30, L180–183). A link, "Visit your ORCID page", to the signed-in record (L33). `totalExecuted` was not shown. The page was not reloaded; the buttons stayed and could be pressed again.
- **On an error**: a dialog "Error" with the answer's `user-message`, or "Unexpected error. Please try again." when it had none (L37–39, L185–194). A missing session had none: its 401 has no body (`GlobalExceptionHandler.java` L85–89), so a sign-in that ended between the check and the claim showed "Unexpected error", not "log in again".
- **Batches**: works grouped by kind and role (authored, reviewed, both), up to six groups for "all", each group sent in requests of at most 100 (`OrcidHelper.java` L47, L119–143; `OrcidController.java` L74–79). A request ORCID failed ended the claim with an exception (`OrcidHelper.java` L108–116): the answer was the error alone, and the works earlier requests had added were neither counted nor sent to the report webapp (`OrcidController.java` L81 was not reached).
- **Matching a sign-in to a Person**: the claim's Person was found by dbId or ORCID iD (`findPerson`, `OrcidController.java` L167) and had to have an iD equal, ignoring case, to the signed-in one (L168–170). A Person without one, or with another, was a 500 whose message named both iDs. Nothing matched by name, and a dbId alone never sufficed.

### Let us know your ORCID

- **The endpoint** (`OrcidController.java` L145–157) answered a whole page, `orcid/shareYourOrcid.jsp`: the site's contact form, `common/contactForm.jsp`, with `source=O`. Without a session it was a bare 401 (`OrcidHelper.java` L169–173; the `null` check at `OrcidController.java` L148 is never reached).
- **The page's heading**: "Please share your [the ORCID logo, linked to the signed-in record] ORCID with us. One of our curators will update your record", and "Note: Your ORCID will be available once we release a new version." (`contactForm.jsp` L3–11).
- **The fields** (L18–111): Name, filled with ORCID's name for the account, read-only; From, an e-mail address, required; To, "Reactome Helpdesk", read-only; Subject, "[ORCID] Please add my orcid into Reactome", read-only; Message, editable, filled with the text at `OrcidController.java` L150 (the signed-in iD in square brackets; no Person page named); "Send me a copy", ticked and disabled, so never sent; the hCaptcha widget; and Send, enabled once the captcha was passed (L118–128). The page also checked the address against a simple pattern and that the message was not empty (L131–150, L177–187).
- **Sending**: a form POST to `/content/contact`, data-content's own contact endpoint, not the ContentService's (`controller/SearchController.java` L217–266). It checked hCaptcha, refusing a score of 0.5 or more but treating a missing response as a score of 0, a pass (L228–238); put the name in front of the subject and after the message; and, for `source=O`, appended "----- AUTOMATICALLY ADDED BY THE SERVER -----" with the session's name and iD (L250–256), so the help desk could trust that iD whatever the visitor had typed. The message went to the help desk.
- **After**: "Thank you for contacting us. We will get back to you shortly." on any 200, including the server's `failure` answer for a refused captcha (`contactForm.jsp` L164–167); on an error status, "Could not send your email. Try again or please email us at" the help desk's address (L168–171).

### What this changes in the spec

The pages show none of the spec's decisions to be wrong: node, sessions in memory, `state`, the server-side exchange, POST sign-out and the settings gate all stand. They add the page behaviour the spec lacked, now FR-029 to FR-040 and checks C28–C39:

- **Kept**: the sign-in question naming the Person (FR-029); claim buttons only beside lists with rows, with their full counts; the confirmation's wording and its "Alternatively" line for "all" (FR-033); a working state that says not to close the page (FR-034); the summary's counts and the link to the record (FR-035); an error dialog with a fallback text (FR-031); the "Let us know" form's heading, fixed subject and editable message (FR-038).
- **Fixed, and declared**: "all" counts an event once (FR-032); the site's "own page" test ignores case, as the server's does (FR-037); a sign-out control; sign-in works whatever name ORCID gives, one word or none ([data-model.md](data-model.md): the session's name may be empty); a missing session is a 401 the page can read (FR-031); works added before a failed batch are counted and recorded (FR-036); a refused human check is not reported as sent (FR-038); declining and failing get different words, none of them ORCID's (FR-030).
- **Dropped, and declared**: the signed-in account written into the page as JSON-LD (FR-040, decision 3 below); the check of `authenticated` before each claim (the claim's own 401 does that job); the widget pages' controls (the new site has no Person widget pages).
- **Decided by the user, 2 Dec 2026** (asked as open questions, each answered as recommended):
  1. A page whose Person has a **different** iD says the signed-in iD is not this Person's, with sign-out, and offers neither claim controls nor "Let us know your ORCID" (FR-029). The old pages showed nothing there; this spec had first offered "Let us know".
  2. The content service's contact endpoint adds the signed-in, ORCID-attested iD to the help-desk message from the ORCID session (FR-039, T029), as the old server did, so the help desk can trust it whatever the visitor typed. `sessions.ts` is a shared module, so the contact family may read it.
  3. The JSON-LD is not written (FR-040): nothing in the old site or the new one reads it, and it put the researcher's name into the page's markup. If T003 finds that ORCID's guidance requires such markup of a member, FR-040 is revisited.

## R15. Removing Reactome's works

Asked of the curators on 2 Dec 2026 with disconnecting (R5), and answered on 3 Dec: useful, since Reactome's works crowd a record that cannot be filtered by source when looking for one's publications, and a curator would remove them and claim them again later. Hence Story 6 and FR-041 to FR-043.

- **Which works**: those whose source is Reactome's client id, as R7 already narrows `{orcid}/works`; never another source's, which ORCID would refuse anyway (a member can change only the items it added; **verify**, T003).
- **How**: ORCID's Member API v3.0 deletes one work at a time, `DELETE /v3.0/{iD}/work/{put-code}`, with the session's token and scope `/activities/update`. **Verify** (T003): that the scope allows the delete; that there is no bulk delete; the answer for a put-code already gone (404, counted "already gone"); and the rate limit, which sets how many deletes run at once. Removal is a background job, as a claim is, so the time 3,300 deletes take matters only against the job's 30-minute limit; a stopped job is finished by removing again.
- **Afterwards**: the works can be claimed again; ORCID gives them new put-codes. The claim log keeps both lines, `removed` and then `claimed`.
- **Not done**: removing works after disconnecting (the token is revoked, so the researcher signs in again first; FR-041 says so), and removing works another source added.

## R16. What ORCID's documentation says (T003)

Read on 10 Dec 2026 from ORCID's public documentation (info.orcid.org, and ORCID's own repositories `ORCID/orcid-model` and `ORCID/ORCID-Source` on GitHub); no request was made to ORCID's API or OAuth server. What the documentation leaves open is checked on the sandbox in T027.

- **PKCE (R4)**: not documented. ORCID's issue tracker (`ORCID-Source` issue 5977, closed in 2022) says PKCE "was not considered" and is being prioritised; nothing since says it was added. Sending `code_challenge` and `code_verifier` is kept: harmless if ignored, and it binds the code if ORCID ever checks it. The protection rests on `state`, the client secret and the server-side exchange, as R4 says. T027 notes whether the sandbox refuses a wrong verifier.
- **Revocation (R5)**: documented ("How can I revoke tokens?"): `POST {auth base}/oauth/revoke`, form-encoded, with `client_id`, `client_secret` and `token`; it revokes that access token and its refresh token only, for tokens from the three-legged flow too, and names "users disconnect their ORCID iD" among its uses. Its answer is not documented: the service logs a status that is not 2xx and goes on (FR-016's best effort). This is what `revokeToken` sends.
- **Bulk add and versions (R6)**: at most 100 works a request ("a maximum of 100 works can be accessed with a single call", `orcid-model`'s v3.0 README); more is refused with 413 ("Bulk work posts are limited to 100 items", ORCID's API error list). No retirement date is announced for v2.x: ORCID "aims to support 2 major API versions at a time" (its API version policy), and v2.1 is listed as supported. The port's use of v3.0 stands.
- **Reading Reactome's own works (R7)**: the read tutorial says "the only private items returned via the API are those which were added to the record via your integration"; ORCID's source lets the source of an item read it before any scope or visibility check. Not stated for an `/activities/update`-only token: checked in T027 by claiming a work, making it private in the sandbox record, and listing.
- **Rate limits (R9)**: the Member API allows 24 requests a second with a burst of 40, per client, with no daily quota ("What are the API limits?"); past the burst ORCID answers 503. A claim's batches run one at a time and a removal's deletes four at a time (`REMOVE_AT_ONCE`), well inside it; a 503 stops the job as "unavailable", counting what was done (FR-036), and removing or claiming again finishes it.
- **Marking up the signed-in iD (R14, FR-040)**: ORCID's iD display guidelines ask that an iD be shown with the ORCID iD icon, as the full `https://orcid.org/…` address, linked to the record, and authenticated where possible; they ask for no JSON-LD or schema.org markup. So FR-040 stands: nothing is written into the page's markup. The display of the signed-in iD (FR-029 shows it as text) is not as the guidelines ask; T032 follows them.
- **Deleting a work (R15)**: `/activities/update` is the scope to "write, update and delete items"; "only one item can be deleted at a time" (no bulk delete), and "you can only delete items added by your client" (ORCID's FAQ "How do I delete an item using the ORCID API?"); another source's item is refused with 403. A put-code not found is 404 (error 9016 in ORCID's error list). The success status is not documented: the client counts any 2xx as removed and 404 as already gone, so a 200 or a 204 both count.
