---
description: 'Tasks for spec 031: ORCID "Claim your work" on the node content service'
---

# Tasks: ORCID "Claim your work" on the node content service

**Input**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

This spec replaces spec 006's T110, which now points here.

**Every task**:

- Is one pull request, with its own adversarial review, and ticks this file with its PR number in that same pull request.
- Shows each new check failing before it is trusted (constitution III); [contracts/checks.md](contracts/checks.md) names the breakage, and the tick records that it was seen red.
- Sends no request to ORCID (only the stub, on loopback), to the graph database or to Reactome services from a test.
- Puts no real person's name, ORCID iD, record or token in code, fixtures, logs, test output, commit messages or pull request descriptions; no host name, path or credential either (the repository is public).
- Never lets the lint, dead-code, loose-value or known-problems counts rise.
- Keeps the register of declared differences current: a row's status moves from "spec only" as its task lands.

## Format: `[ID] [P?] [Story] Description`

## Phase 1: Setup (the maintainer's part, and what ORCID's documentation says)

- [x] T001 [US4] The maintainer registers the sandbox client through ORCID's "Register a client application: Sandbox Member API" form, with only the four non-production HTTPS redirect URIs in [quickstart.md](quickstart.md) §3 (two sites, none on `localhost`: ORCID accepts HTTPS only), and installs its id and secret in the test site's private settings. Nothing goes in the repository; the tick says only that it is done. **Done** (by 2 Dec 2026).
- [x] T002 The maintainer answers the spec's open questions: FR-016 revocation, FR-022 sandbox Person, FR-023 claim records. (The three from the old pages, R14, were decided by the user on 2 Dec 2026: FR-029, FR-039, FR-040.) The answers replace the `[NEEDS CLARIFICATION]` markers in [spec.md](spec.md) and are recorded in [research.md](research.md) (R5, R11, R10), and the register's open-decision entries are closed. **Done 3 Dec 2026 (#1165)**, from the curators' answers: revoke, behind "Disconnect Reactome from my ORCID" (FR-016, FR-041); a curator's own Person mapped to the sandbox account (FR-022); a claim log on the server for outreach (FR-023). They also asked for removing Reactome's works (Story 6, FR-042, FR-043, R15: T030, T031), and confirmed that linking an iD to a Person stays with the curators. The sandbox stand-in for the curator's Person on the test site, and their real iD for the first claim after production is switched on (the maintainer, 3 Dec 2026). The claim log is kept indefinitely, deleted on request, and is JSON lines as data-model.md's claim record (the maintainer, 3 Dec 2026, R10).
- [ ] T003 Read ORCID's current public documentation (no request from code or tests) and record in research: whether the Member API checks PKCE for a confidential client (R4), the revocation endpoint and its parameters (R5), v3.0's bulk-add limit and v2.x's retirement (R6), whether `/activities/update` reads the works Reactome added (R7), the Member API's rate limits (R9), whether ORCID asks a member to mark up a signed-in iD in its pages, as the old JSON-LD did (if it does, FR-040 is revisited, R14), and the single-work delete: its scope, its answer for a put-code already gone, and whether a bulk delete exists (R15). Correct [contracts/orcid-works.md](contracts/orcid-works.md) where it differs.

## Phase 2: Foundational (types, settings, the stub, shared modules)

- [x] T004 [P] Add `projects/contract/orcid.ts` with `OrcidStatus`, `OrcidClaimRequest`, `OrcidList`, `OrcidJob`, `OrcidWork`, `OrcidError` and `OrcidErrorCode` ([data-model.md](data-model.md)). The routes are not the ContentService's, so they get no row in `routes.ts` and no place in `openapi.json` (FR-001); the site's and the service's code read and write through the types all the same (`satisfies`, spec 016). — added type by type with the code that writes each: #1170 (`OrcidWork`), #1178 (`OrcidError`, `OrcidErrorCode`), #1180 (`OrcidStatus`), #1181 (`OrcidList`), #1182 (`OrcidJob`), #1183 (`OrcidClaimRequest`).
- [x] T005 [P] [US4] Add the ORCID settings to `tools/content-node/settings.ts` and the enabled rule (R8): on only when every setting is present and valid, `ORCID_CLAIM_LOG` included; ORCID's hosts checked against FR-020's allowlist (sandbox; loopback only with `ORCID_STUB=1`; production only with `ORCID_PRODUCTION=1`; variants by case, trailing dot, port or ORCID's other environments refused); `ORCID_TEST_PERSON` honoured only with the stub or sandbox (FR-022); one start-up line naming a missing or refused setting, never a value. C16, C44. **Done (#1169)**: `orcidSettings()`; the router's 404s (C16) and the mapping's use (C44) come with T011, T013 and T015.
- [x] T006 [P] Add `tools/orcid-stub/stub.ts`, exporting `startStubOrcid()` (no side effect on load; joins `tools/load.spec.ts`'s `SERVICES`): the authorise page (approve, decline, a chosen placeholder account), token (checks client, secret, redirect URI, code, single use, and `code_verifier` when a challenge was sent), revoke, works GET, bulk POST and single DELETE (only the works its client added; a record can also hold another source's) (validates every body against [contracts/orcid-works.md](contracts/orcid-works.md), answers conflicts for works it already holds, keeps tallies), and failure modes on demand (401, 500, a slow answer). Listens on loopback only. A spec of its own shows a malformed work refused. **Done (#1173)**.
- [x] T007 [P] Placeholder fixtures: the stub's accounts (`Placeholder Researcher`, iDs from ORCID's documented examples or the stub's reserved range) and fixture Persons with placeholder names and free text, with a check over `tools/content-node/fixtures/orcid*` and `e2e/**/orcid*` that every iD and name is on an allowlist. C27. **Done (#1175)**: `tools/orcid-stub/placeholders.ts`, `fixtures/orcid-persons.json`, and C27 in `placeholders.spec.ts`.
- [x] T008 Add `tools/content-node/orcid-client.ts`: token exchange, revoke, bulk add, works list, single delete; HTTPS verified by name; refuses any host but the configured ones before sending; 30-second limits; no logging of bodies. C17. **Done (#1170)**.
- [x] T009 [P] Add `tools/content-node/sessions.ts`, a leaf: the store (R3); pending sign-ins kept apart under their own cookie (`__Host-reactome_orcid_pending`, `Max-Age=600`), at most five per browser and 10,000 in all; the session cookie (`__Host-reactome_orcid`, `Secure` from `SITE_ORIGIN`'s scheme, the names without `__Host-` on an http development site, FR-009) written and read; idle and absolute limits on an injected clock, the idle one suspended while the session's `jobRunning` flag is set (FR-008); a sweep once a minute that ends expired sessions; identifier rotation, and the old session ended at a new sign-in; the 10,000 cap. Every session it ends (disconnect, limits, sweep, cap, new sign-in) goes to an `onEnd` callback the router supplies, which revokes the token unless a running job holds it and leaves that to the job's end (since #1188); `sessions.ts` imports no client. And the `Cache-Control: no-store` helper. C6, C7, C15, C22, C48. **Done (#1174)**: with `peek()` for T015. A job's end counted as a use until the `max` review's fixes: it no longer does (C45).
- [x] T010 Move the four lists' queries (and the Person lookup by dbId) out of `person-endpoints.ts` into `tools/content-node/person-lists.ts`, and add `person-lists` to `boundaries.spec.ts`'s `SHARED` (it imports `java-text` and `answers`, which a leaf may not), so the ORCID router can read them without importing a family; `scripts/check-move.mjs` must report a pure move, and the person answers stay byte-identical (parity run before and after). — #1177. `personWhere`, `findPerson` and `personEvents(id, role, label)` (the lists' query, first made a function in place, then moved: check-move 5 moved, 0 changed, 0 added, 0 rebound); 196 person requests, 24 people by dbId and iD and 5 ids that are no one, identical to beta's main.

**Checkpoint**: nothing is routed yet; every shared piece has its checks.

## Phase 3: User Story 1 - Sign in with ORCID (P1)

- [x] T011 [US1] Add `tools/content-node/orcid-endpoints.ts`, an Express router, re-exported by `registry.ts` (the registry may import families; the server may not) and mounted by `server.ts` at `/orcid` and `/content/orcid/callback`, beside `/ContentService` and outside its CORS; not in the registry's endpoint list. It has its own error handler (every error as `OrcidError` with `no-store`, Express's 413 and malformed JSON included; none reaches the ContentService's 500 envelope) and the module-wide `Origin` check for POSTs, first. `GET /orcid/sign-in` with FR-011's return rule. `boundaries.spec.ts` stays green. C1, C5, C8, C22, C47. (#1178)
- [x] T012 [US1] The callback at `/content/orcid/callback`: `state` check against the pending cookie, server-side exchange, the browser's old session ended, a new session, the 302 back to the sign-in's return with `orcid` (and `reason`) set by a URL parser, `Referrer-Policy: no-referrer`; any name ORCID gives, one word or none, is accepted. C2, C3, C4, C5, C15, C38. (#1179)
- [x] T013 [US1] `GET /orcid/status` (with `enabled`, and `testPerson` under FR-022), `POST /orcid/disconnect` (revoking the token, FR-016; 409 while a job runs), and revocation at session expiry. C14, C15, C44. (#1180)

**Checkpoint**: sign-in and sign-out work against the stub through the service.

## Phase 4: User Story 2 - Claim your works (P1)

- [x] T014 [US2] Add `tools/content-node/orcid-works.ts`: `SimpleEvent` → work ([contracts/orcid-works.md](contracts/orcid-works.md)), the authored-and-reviewed intersection, batching by 100, and the counts from ORCID's bulk answers. C11. (#1181)
- [x] T015 [US2] Add `tools/content-node/orcid-jobs.ts` (shared, in `SHARED`): jobs kept apart from sessions by session identifier, one running per session and per iD, setting the session's `jobRunning` flag while it runs and, at its end, clearing it and revoking the token if the session has ended (FR-008); moved to the new identifier at a same-iD sign-in; stopped after 30 minutes or at the session's 8-hour limit; kept an hour after it ends. Then `POST /orcid/claim` and `GET /orcid/job`: the checks in the order of [contracts/endpoints.md](contracts/endpoints.md), with FR-022's mapping in the Person check; batches in sequence, counts updated after each, ORCID's 401 ending the session but leaving the stopped job readable, a failed batch stopping it with a `message` counting what was added. C9, C10, C12, C13, C14, C34, C44, C45, C46, C48. (#1182, #1183)
- [x] T016 [US2] Log audit: drive every path the ORCID service logs on, against the stub, with the service's log captured, and fail on any of the stub's secrets, codes, tokens, PKCE verifiers, `state`s, session ids, iDs or names. C18. (`orcid-log-audit.spec.ts`, #1184)

**Checkpoint**: a claim against the stub produces the right works and the right summary.

## Phase 5: User Stories 3 and 5 - Let us know, works, and the record of claims

- [x] T017 [US5] The claim log (FR-023): `tools/content-node/orcid-claim-log.ts` appends one JSON line per work added, as each batch is answered, so a stopped job's lines are written too (FR-036); no token, name, session id or sign-in record; a write failure logged by code, never the iD, and never changing the job. C19, C34. The log audit (T016) gains a claim whose log write fails. (#1185)
- [ ] T018 [P] [US3] Retired: the site writes the "Let us know" text itself (FR-038); T024 does it.
- [x] T019 [P] [US2] `GET /orcid/works`: the session's own record, narrowed to Reactome-sourced works. C21. (#1186)
- [x] T030 [US6] `POST /orcid/remove` (Story 6, FR-042): the Reactome-sourced works from the session's record, deleted a few at a time within ORCID's rate limit as a job (shared slot with claims), 404 counted as already gone, a stopped job's count, a `removed` claim-log line per work removed. C41, C42. `listWorks` now leaves out a Reactome-sourced work without an `other-id` or an integer put-code: decide whether removal must see those too (FR-042 says every work Reactome's client added). **Decided:** removal reads the works through `listWorks` as they are, so what the page counts is what is removed; a work without an `other-id` or an integer put-code is one Reactome's client never wrote, and the researcher can still delete it at ORCID. Deletes go 4 at a time, each few only once the last are answered. **Done (#1290).**
- [x] T029 [US3] FR-039: the contact endpoint adds the session's iD to an ORCID help-desk message ("----- Added by the server -----", "Signed-in ORCID iD: …") only when the request's `Origin` is the site's own, reading the session through `sessions.ts`; contact's other answers stay as spec 006 D23 has them. C37. **Done (#1292):** the ORCID router answers the iD, `server.ts` hands the endpoint a way to ask it, so the contact family imports no other.

## Phase 6: Routing

- [x] T020 [US4] Routing, as the contact endpoint is routed: in `deploy/nginx/common/routes.conf`, a prefix location for `/orcid/` and an exact one for `/content/orcid/callback` (and its trailing slash), through `content-node-proxy.conf`, budget `orcid_rate`, `access_log off` on the callback; the zone in each environment file; an unbudgeted copy of the two in `deploy/nginx/local.conf` (it includes `routes-core.conf`, not `routes.conf`); the dev proxy's two entries in `proxy.conf.js`; a new check in `routes.spec.ts` that nginx and the proxy agree on the two (its existing checks read only the registry's `/ContentService/` routes), and `limits.spec.ts` for the zone; run `deploy/nginx/test-config.sh`. C23. **Built:** each endpoint named in one regex location taking the trailing slash (`^/orcid/(status|sign-in|claim|remove|job|works|disconnect)/?$`), not a bare `/orcid/` prefix, as every node route is written (`routes.spec.ts` holds that); the zone 60 requests a minute, burst 20 (R9). **Done (#1291).**

  The rate limit is a precondition for offering the sign-in, not only a budget: the store's caps (10,000 pending sign-ins, 10,000 sessions) are global, so without a per-client limit a script can push out other researchers' pending sign-ins and, with an account ORCID does not ask to consent again, their sessions (the `max` review of 4 Dec 2026).

## Phase 7: The site

- [x] T021 [US1] The Person page reads `?orcid=` after a sign-in: each outcome's words as FR-030 gives them (signed in; declined; failed, with the cookie hint for `reason=state`), then removes the parameter from the address; the home page shows a failure that returned there. C25. **Done (#1293).**
- [ ] T022 [US1] [US2] The Person page's controls (FR-029), driven by `GET /orcid/status` (and its `testPerson`, FR-022) and the page's ORCID iD, compared ignoring case (FR-037); the counts by FR-032; narrower buttons only beside lists with rows; sign-in on a Person without an iD; the signed-in iD and "Disconnect Reactome from my ORCID" on every Person page; on a Person with another iD, the not-this-Person notice and no claim or "Let us know" control; no signed-in account in the page's markup (FR-040); nothing when disabled. C24, C28, C29, C35, C39. _Part done (#1293): sign-in, the signed-in iD, disconnecting and the not-this-Person notice; the claim buttons come with T023, the removal control with T031, "Let us know your ORCID" with T024._
- [x] T023 [US2] Claim confirmation with the count and wording of FR-033; the progress view of FR-034, polling `GET /orcid/job` every two seconds and waiting out a 429 or 503, also on a page opened while a job runs; the summary dialog of FR-035 (with a link to the researcher's ORCID record); and errors as FR-031 says: `message`, the fallback text, and on 401 sign-in again. C26, C30, C31, C32, C33. **Done (#1294)**, with T022's claim buttons.
- [ ] T031 [US1] [US6] "Disconnect Reactome from my ORCID" with FR-041's confirmation; "Remove Reactome works from my ORCID record" with its count from `GET /orcid/works`, FR-042's confirmation, progress view and summary; the claim summary's line that works can be removed and claimed again (FR-043). C40, C43.
- [ ] T024 [US3] "Let us know your ORCID": the form of FR-038 (heading, name, e-mail, the subject and the message the site writes, Turnstile) posting to `POST /ContentService/contact`; "Thank you" only on a 2xx answer. C20, C36.
- [ ] T025 The privacy notice's paragraph on the ORCID sign-in (FR-027), for the maintainer's approval before the feature is offered on the test site; the user guide's `claim-your-work.mdx` text for the redirect flow, sign-in from any Person page, disconnecting, removing Reactome's works and claiming them again later (FR-043), and "Let us know your ORCID" on the Person page itself (screenshots wait for the curator's). The notice states that the claim log is kept indefinitely and that a researcher may ask for their lines to be deleted by writing to help@reactome.org (FR-023, FR-027).

## Phase 8: The whole flow, and the sandbox

- [ ] T026 A whole-flow test: the real server and the stub, a cookie-keeping client following every redirect from `GET /orcid/sign-in` through the stub's authorise page and the callback, then a claim followed to its end through `GET /orcid/job`, a second claim (all conflicts), a removal, a claim again, and disconnecting (the stub sees the token revoked).
- [ ] T027 [US4] After T001 and T002: deploy on the test site with the sandbox settings and walk [quickstart.md](quickstart.md) §3 (SC-001); record the outcome here, without iDs, names or host names. Check also that the old works' links (`/content/detail/{stId}`, `/PathwayBrowser/#/{stId}`) open the right pages on the new site. **Open (T023):** the summary's "Visit your ORCID record" links to `https://orcid.org/{iD}`; with the sandbox, the record is on ORCID's sandbox host, and `GET /orcid/status` does not say which ORCID is configured. Decide before the walk whether the status names the record's address.
- [ ] T028 Close out: tick spec 006's T110 with this spec's PRs; register rows to "live on beta"; `RELEASE-TESTING.md` and `CURATOR-REPORT.md` rows for the claim flow (**auto** naming T026's and the site's specs, **human** for the sandbox walk).

## Dependencies

- T001 and T002 (both done) gated T027 only; everything else is built against the stub. T002 decided T013's revocation, T017's claim log and the `ORCID_TEST_PERSON` part of T005.
- T004–T010 before Phase 3. T011 → T012 → T013. T014 before T015. T015 before T016, T017, T019. T017 and T019 before T030. T011 before T020. Phase 7 needs only T004 (it answers the service's routes itself), so it can run beside Phases 3–6.
- T026 after T020; T027 after everything but T028.
- T029 after T009, and before T027.

## Parallel opportunities

T004, T005, T006, T007 and T009 touch different files. The site's tasks (T021–T025, T031) can run beside the service's once T004 is in.

## Out of scope

Production credentials (an update of the existing production client's secret, by the maintainer), switching production on, updating works already claimed, deleting them other than by the researcher's own removal (T030), claiming from pages other than the Person page, linking an iD to a Person from the site (curators record it), and replacing the report webapp.
