# Implementation Plan: ORCID "Claim your work" on the node content service

**Branch**: `spec/orcid-claim` | **Date**: 2026-11-17 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/031-orcid-claim/spec.md`

## Summary

Port the old website's ORCID module (sign in with ORCID, claim one's authored and reviewed pathways and reactions as ORCID works, "let us know your ORCID") to the node content service as a family of its own, and give the new site's Person page its controls. The endpoints are the site's own, under `/orcid/` (contracts/endpoints.md), with claims and removals as background jobs; the sign-in is rebuilt: `state` (and PKCE if ORCID takes it), the code exchanged on the server in the callback, the token held only in the service's memory behind an opaque cookie, same-origin POSTs, sign-out by POST with revocation, the feature on exactly when its settings are complete, and ORCID's production servers refused without an explicit switch. Built and tested against a stub ORCID; then against ORCID's sandbox on the test site, once the maintainer has the sandbox client. Production is out of scope.

## Technical Context

**Language/Version**: TypeScript on Node 24 (the service runs `.ts` with type stripping, no build: spec 013); Angular for the site.

**Primary Dependencies**: Express 5 (the service), Node's `fetch` and `crypto` (ORCID calls, random identifiers, S256). No new package.

**Storage**: sessions in memory (R3); the claim log, a JSON-lines file appended to on the server, at the path `ORCID_CLAIM_LOG` names (FR-023, R10). No database.

**Testing**: vitest for the service (stub ORCID on loopback, graph reads replaced as the person specs do); Playwright for the site, with `/orcid/**` answered by the test; one whole-flow test of the service and the stub (T026); the sandbox by hand on the test site (quickstart).

**Target Platform**: the content service's container on the host, behind nginx; the site.

**Project Type**: web service family plus site feature, in one repository.

**Performance Goals**: a claim of 3,300 works (34 batches) as a background job, its progress readable throughout; no request open more than a few seconds (the CDN ends one at about 100 s); `status` as cheap as a map lookup.

**Constraints**: no token, code, secret or iD in a log, answer or file (FR-007, FR-024); no request to ORCID from any test (FR-021); no Java; a family imports only shared modules (spec 014); answer types in the contract (spec 016); ratchets do not rise; the repository is public, so redirect URIs and hosts are written with placeholders.

**Scale/Scope**: eight routes of the site's own (contracts/endpoints.md), outside the ContentService; six shared modules; one stub; the Person page's controls, a progress view and one form.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

| Principle                     | How this plan meets it                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I. Verify the instrument      | The stub validates every request it receives against [contracts/orcid-works.md](contracts/orcid-works.md) and refuses the rest, so "the stub accepted it" means "it was well formed". C17 proves no test can reach ORCID: a test pointed at the sandbox fails before any request. C4 and C18 scan for the stub's actual token and code strings, not for the word "token". |
| II. Measure in the thing      | The whole flow runs through the real server against the stub (T026), and through the real site on the test site against the sandbox (T027) before the feature is called done. Site controls are asserted by their effect (the redirect's URL, the request sent), not their presence.                                                                                      |
| III. Prove a test fails       | Every check has its breakage named in [contracts/checks.md](contracts/checks.md); each task records seeing it red.                                                                                                                                                                                                                                                        |
| IV. Stable identifiers        | Works carry the stable id as their identifier and in their links; the "Let us know" message names the Person page by its address; the callback's `return` keeps the Person page's address as the reader had it.                                                                                                                                                           |
| V. Comments carry the failure | The comments the port needs are the old module's failures: no `state`, the GET sign-out, the token in the browser, the machine-name gate, the trust-any-certificate client. Each goes beside the code that replaces it, without exploitable detail.                                                                                                                       |
| Quality gates                 | Unchanged; preflight runs them. New code under `tools/` is TypeScript; the stub joins `tools/load.spec.ts`'s `SERVICES` and is importable without side effects.                                                                                                                                                                                                           |
| Curator documents             | `RELEASE-TESTING.md` and `CURATOR-REPORT.md` get rows for the claim flow (T028).                                                                                                                                                                                                                                                                                          |

No violation. Re-checked after Phase 1: still none; one complexity is tracked below.

## Project Structure

### Documentation (this feature)

```text
specs/031-orcid-claim/
├── spec.md
├── plan.md                 # this file
├── research.md             # R1–R15
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── endpoints.md        # the eight routes
│   ├── orcid-works.md      # what is sent to ORCID
│   └── checks.md           # C1–C48, each with its breakage
├── checklists/
│   └── requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
projects/contract/
└── orcid.ts                       # OrcidStatus, OrcidClaimRequest, OrcidJob, OrcidWork, OrcidError

tools/content-node/
├── orcid-endpoints.ts             # the ORCID router: status, sign-in, callback, disconnect, claim, remove, job, works
├── orcid-jobs.ts                  # shared: the background jobs (claim, remove), their counts and limits
├── orcid-client.ts                # shared: token exchange, revoke, bulk add, list, delete; host allowlist; timeouts
├── orcid-works.ts                 # shared leaf: SimpleEvent → work, the batching, the counts
├── sessions.ts                    # shared: the in-memory store, the two cookies, limits
├── person-lists.ts                # shared: the Person lookup by dbId and the four lists, moved from person-endpoints.ts
├── settings.ts                    # + the ORCID settings and the enabled rule
├── orcid-claim-log.ts             # shared leaf: the claim log's lines, appended (FR-023)
├── contact.ts                     # + the server-added ORCID iD (FR-039)
├── registry.ts                    # + re-exports the ORCID router (the registry may import families)
├── boundaries.spec.ts             # + person-lists, orcid-jobs in SHARED
├── server.ts                      # + mounts the router, from the registry, at /orcid and /content/orcid/callback, outside /ContentService
└── orcid*.spec.ts                 # the checks

tools/orcid-stub/
└── stub.ts                        # startStubOrcid(): authorise page, token, revoke, works (list, add, delete); loopback only

deploy/nginx/
├── common/routes.conf             # + /orcid/ and /content/orcid/callback, budgeted, through content-node-proxy.conf
├── local.conf                     # + the same two, unbudgeted
├── dev.conf, release.conf, production.conf   # + limit_req_zone orcid_rate
└── routes.spec.ts, limits.spec.ts # + the agreement and the zone
proxy.conf.js                      # + the two routes

projects/website-angular/src/app/
├── orcid/                         # OrcidService (status, sign-in URL, claim, remove, job, disconnect)
├── orcid/orcid-contact.component.*    # "Let us know your ORCID" form
├── orcid/orcid-job.component.*        # the progress view and the summaries
└── content/detail/person-detail/  # the controls, and the sign-in's outcome (?orcid=)
e2e/orcid.spec.ts                  # the site's checks
projects/website-angular/content/about/privacy-notice.mdx, documentation/userguide/claim-your-work.mdx
documentation/declared-differences.md
```

**Structure Decision**: one router, kept as a family (spec 014's rule: it imports only shared modules), and six new modules in the content service: `orcid-works.ts`, `orcid-claim-log.ts`, `sessions.ts` and `orcid-client.ts` (which imports only `settings.ts`) are leaves, and `sessions.ts` revokes nothing itself: it reports each session it ends to a callback the router gives it, which revokes through `orcid-client` unless a running job holds the token and leaves that to the job's end; `orcid-jobs.ts` imports the client, the works, the log and the sessions; `person-lists.ts` imports what `person-endpoints.ts` imports for its lists today; the router imports these and nothing of another family. It is not in the registry's list of ContentService endpoints, because its routes are not the ContentService's and must not get its CORS; the registry re-exports it and `server.ts` mounts it, so the server still imports the registry and never a family (`boundaries.spec.ts`). `person-lists` and `orcid-jobs` join `boundaries.spec.ts`'s `SHARED` (a module missing from it counts as a leaf, which may import only leaves). The stub is a tool directory of its own because it is a server that both the service's specs and a person running the quickstart start.

## Complexity Tracking

| Complexity                                      | Why needed                                                                                    | Simpler alternative rejected because                                                                                                   |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Server-side state in a so-far stateless service | The token must not reach the browser (FR-007); the old module kept it in a server session too | A token in a cookie, encrypted or not, sits in the browser and cannot be withdrawn by deleting it on our side                          |
| The store assumes one process                   | The service runs as one process per deployment                                                | A shared store (database, cache) would be a store of long-lived credentials; if the service ever scales out, that decision comes first |
| A stub ORCID                                    | No sandbox credentials yet; tests must never reach ORCID; the stub validates what is sent     | Recording ORCID's answers would need the sandbox first, and would replay answers without checking requests                             |
