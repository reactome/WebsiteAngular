# Implementation Plan: The AnalysisService, decided by measurement

**Branch**: `spec040/analysis-service` (from `v100`) | **Date**: 2026-12-23 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/040-analysis-service/spec.md`

## Summary

There are four pieces, in order.

1. **A replay harness with golden statistics**, in `tools/analysis-gateway/replay/`. It
   replays one corpus against two base URLs and compares structured answers by stated
   rules (research R1–R3).
2. **A fixed Java**: seven pull requests to reactome/analysis-core, two to
   reactome/analysis-service, and one each to biomodels-mapper and release-biomodels. They
   fix the five defects and the expression averages (T015a, R12: the owner's decision of
   30 Dec 2026), and compute the p-value as a direct tail (R4). Java keeps today's
   design and speed: its performance work (entity rows once, no hierarchy copy, a
   flat-file reader; T016, T017, T024) is parked: taken up only if the fixed Java ships,
   after Release100 (T049). It was parked on 23 Dec 2026. Everything is built from source
   at pinned commits, so no published release of analysis-core is on the critical path.
3. **A Node service**, `tools/analysis-node/`, on `v100`. It is laid out as content-node
   is: one module per family of operations. It reads a flat data file that a JVM exporter
   writes at release time (`deploy/analysis-export/`), runs analyses on a fixed pool of
   worker threads over shared memory, and stores results under analysis-core's token
   format (R6, R7). Its analysis core runs in Node and in browsers alike (FR-029): no
   Node-only APIs, the data file's bytes handed to it through an interface, typed
   arrays. Analysis in the reader's browser is a later spec.
4. **The decision rule**, applied in beta's candidate slot by criteria fixed now (R9).
   The rule recommends the Node service for Release100 if it gives the fixed Java's
   correct results on every operation, against golden, and is at least as good as today's
   Java on memory, load time, latency and throughput at 8, measured with the same
   benchmark; otherwise the
   fixed Java, at today's speed. The recommendation is the default, and the owner makes
   the final call. There is a cutoff, 12 Feb 2027: a Node service not at parity by then
   means Release100 ships the fixed Java, with no decision needed (R10).

## Technical Context

**Language/Version**:

- Node: TypeScript on Node 24, as content-node, run directly with type stripping.
- Java: Java 11 for analysis-core and analysis-service, as built today, on the
  `reactome-parent` they already use.
- The exporter: Java 11, on analysis-core built from source at a pinned commit (`74e3ffe`
  for release 99's file, then the commit pinned for Release100's builder; R7).

**Primary Dependencies**:

- Node: Express 5, as content-node. `@stdlib/math-base-special-betainc` for the binomial
  upper tail, pinned in the lockfile (R5).
- esbuild, a direct dev dependency, for the check that bundles the analysis core for a
  browser (R6, T032). It is in the tree today only through the site's build.
- Java: Apache Commons Statistics (`commons-statistics-distribution`) in place of Colt.
- The harness: Node's own modules only, plus R in a container, once, for the golden
  cross-check.

**Storage**:

- The release's `analysis.bin` (read-only, Java).
- The flat data file beside it (read-only, Node).
- Each service's own results folder, written per token, never shared between the two;
  empty at Release100. The Node service's is held to its size bound, least recently used
  first, whatever the results' age; Java's checker removes only files not accessed for a
  week, so its folder has no bound under a week's traffic (declared, T033b).

**Testing**:

- vitest for unit tests of the harness and of the Node service's modules.
- The replay harness for both services, end to end.
- JUnit in analysis-core and analysis-service. These are analysis-core's first real
  tests.
- Mutants for "seen failing": defects (a)–(d) and the tail reintroduced, each comparison
  rule removed; (e) by T014's test and the bench.

**Target Platform**: Linux containers in this repository's compose, behind nginx and the
analysis gateway. Beta's candidate slot first; Release100's servers after the decision.
The Node service's analysis core (`tools/analysis-node/core/`) also targets browsers,
though nothing in the site runs it yet (FR-029).

**Project Type**: a web service (39 HTTP operations), its release-time data step, and a
test harness.

**Performance Goals**:

- The Node service: at least as good as today's Java on memory, load time, latency
  alone and at 4 and 8 at once, and throughput (R9, C3–C6), measured with the same
  benchmark.
- The fixed Java: none. It keeps today's design and today's speed.

For reference, the trials measured:

- the fixed Java's whole path for a tissue analysis (copy, analysis, stored result,
  answer) at 1,320 ms p50 alone and 5,995 ms at 8 at once;
- a Node slice at 56 ms and 131 ms, which built no stored result.

The two did different work, so these numbers are not a comparison. The benchmark measures
the whole Node service and today's Java doing the same work (R9).

**Constraints**:

- Nothing that changes results reaches production before Release100.
- One open pull request per repository at a time.
- `main` stays fit to ship; this work is on `v100`, except refactors that change nothing.
- The repository is public: no host names, server paths or credentials.
- The harness never runs ReactomeGSA analyses.
- Memory: every analysis service in beta's candidate slot under the same container limit,
  high enough not to bind (proposed 8 GiB, research R9), with memory read as usage. At
  most two run at once: the fixed Java, and one of the Node service or today's Java.
- Today's Java is measured as production runs it: its commits, Tomcat, and production's
  JDK, heap and collector (research R9, T002).
- The Node analysis core uses no Node-only API: no `node:` imports, no `Buffer` or
  `process`; no file or network reading; typed arrays (FR-029, research R6).
- biomodels-mapper runs analysis-core in process for Release100, and calls the chosen
  service over HTTP after it (T051a–T051c, research R8).

**Scale/Scope**:

- 39 operations; about 15 used by the site, about 30 by reactome2py.
- Release 99's data: 168 MB Kryo file, about 2.5 million identifier keys for human alone.
- Inputs of up to tens of thousands of identifiers.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- **I. Verify the instrument.**
  - Golden statistics are checked against R, an independent algorithm, before they are
    trusted.
  - The harness is shown failing on mutated answers and on each defect before its
    passes count.
  - Latency is measured through HTTP with the instrument named (R9), not in-process as
    the trials did.
  - The trials found a shared host can make results 30–70% slower. So the Node service
    and today's Java are measured alternately, in the same window.
- **II. Measure in the thing.** Parity is shown by replaying against running services on
  the same data, not by reading code. The decision write-up quotes measurements only.
- **III. Seen failing first.** Every Java fix carries a test seen failing on the commit
  before it. Every Node operation's harness case is seen failing against a stub. Every
  comparison rule is seen failing with the rule removed.
- **IV. Stable identifiers.** Answers keep Java's identifiers (stable ids and database
  ids, as Java gives them). The tie-break by database id is ordering only, never shown to
  a reader.
- **V. Comments carry the failure.** The defects' fixes say what went wrong without them,
  with figures from the harness's reports.
- **Quality gates.**
  - `tools/analysis-node/` joins `tools/load.spec.ts`'s `SERVICES`.
  - New code under `tools/` is TypeScript; the golden generator is TypeScript, not Python
    (R3).
  - Lint and dead-code ratchets apply; the service is typed (`noImplicitAny`).
- **Workflow.**
  - One pull request open per repository: the Java pull requests go in series per
    repository; this repository's pull requests go in series.
  - Pull requests into `v100` follow the same review rules as into `main`.

No violations. One point needs a justification, recorded in Complexity Tracking: a second
implementation of the analysis lives in the repository until the decision.

## Project Structure

### Documentation (this feature)

```text
specs/040-analysis-service/
├── spec.md
├── plan.md                 # this file
├── research.md             # R1–R11: decisions, criteria, cutoff, open questions
├── data-model.md           # corpus, golden rows, reports, data file, stored result
├── quickstart.md           # how to run the harness, the Java fixes, the Node service, the decision rule
├── contracts/
│   ├── operations.md       # the 39 operations, their families and the task that ports each
│   ├── replay-harness.md   # the harness's command line, corpus format, rules and report
│   └── data-file.md        # the flat data file's layout and checks
├── checklists/requirements.md
└── tasks.md
```

### Source Code

```text
tools/analysis-gateway/replay/          # Story 1 (with the gateway's tests, FR-006)
├── corpus/                             # cases (JSON) and their inputs; synthetic sets made by generate.ts
├── generate.ts                         # synthetic identifier sets from the release's data, seeded
├── replay.ts                           # two base URLs, own tokens per side, structured answers
├── compare.ts                          # the rules (R2); exit 0 pass, 1 differences, 2 errors or nothing compared
├── golden.ts                           # high-precision tail and BH (R3); R cross-check in a container
├── fixture-server.ts                   # loopback server for /identifiers/url and /import/url cases
├── dump-cases.ts                       # the corpus's analyses, as the exporter's dump reads them (T007)
├── tsv.ts, inside.ts, cli.ts           # shared: the one TSV reader, the inside-a-folder check, flags
├── bench.ts                            # Story 4: latency, throughput, memory, load time (research R9)
└── *.spec.ts                           # each rule seen failing

tools/analysis-node/                    # Story 3, on v100
├── core/                               # the analysis core: runs in Node and in browsers (FR-029)
│   ├── source.ts                       # the interface that hands the core the data file's bytes
│   ├── data.ts                         # sections as typed-array views; version, release, the source's digest
│   ├── parse.ts                        # analysis-core's InputFormat
│   ├── mapping.ts                      # identifier lookup, isoforms, projection, interactors
│   ├── statistics.ts                   # upper tail, BH (one entry per pathway)
│   ├── analysis.ts                     # one analysis over per-analysis arrays
│   ├── tsconfig.json                   # types: [], lib ES2024 + WebWorker: no Node types
│   ├── browser.spec.ts                 # esbuild bundle of every core module, run in a node:vm context with web globals only
│   └── *.spec.ts
├── server.ts, registry.ts, settings.ts # as content-node
├── endpoint.ts, data-state.ts          # leaves: the endpoints' shape; loading, ready or not and why (T029)
├── spring.ts, answers.ts, body.ts      # shared, layered (boundaries.spec.ts): Spring's readings, Java's answers, a POST's body
├── data-file.ts                        # the source from a file: hashed with node:crypto while read, then one SharedArrayBuffer
├── pool.ts, worker.ts                  # fixed worker pool, each worker running core/analysis.ts
├── results.ts                          # stored results, tokens (analysis-core's Tokenizer)
├── held.ts                             # a held result read back, an unusable one discarded (T034)
├── species-list.ts                     # getSpeciesList and getSpecies among the data file's species (T033b-2b)
├── stored-result.ts, result-summary.ts # a result's stored form; filterPathways, getResultSummary and the token reads' answers (T033b, T034)
├── found-summary.ts                    # FoundEntities, FoundInteractors, getFoundReactions (T035, T036a)
├── kryo-order.ts, expression.ts       # leaves: a pathway's maps as Kryo reads them back; its expression averages (T037a)
├── address-body.ts                     # a posted address fetched within its bounds, and its refusals (T040)
├── import-json.ts, import-result.ts    # an import read as Jackson binds it, checked, and its stored form (T039a, T039b)
├── import-file.ts                      # an uploaded or fetched import read as Java reads it: Tika, zip, gzip (T039c)
├── identifiers-endpoints.ts, mapping-endpoints.ts, import-endpoints.ts,
├── species-endpoints.ts, token-endpoints.ts, download-endpoints.ts, database-endpoints.ts
├── java-probes/                        # the Java programs the fixtures were measured with, and their cases (T038–T040)
└── *.spec.ts

tools/java-compat/                      # Java number and text helpers, moved from content-node (R6);
                                        #   browser-safe modules that core/ may import (T025;
                                        #   java-numbers, T033d; java-hashmap; caller-gone, T040),
                                        #   and thirteen Node ones: java-decoding, java-charsets,
                                        #   java-multibyte, java-case, spring-text, spring-binding,
                                        #   servlet-parameters, multipart and tika-sniff (T032a),
                                        #   analysis-token (T033c), and the fetch of an address:
                                        #   java-url, user-address-fetch and client-rate (T040, on
                                        #   v100 only until T033j); boundaries.spec.ts's NODE is the list
deploy/analysis-export/                 # Maven project + Dockerfile on analysis-core: its dump (n, p, k, routes,
                                        #   identifiers) for golden (T007); later the flat file (T027)
deploy/analysis-node/Dockerfile
deploy/analysis/                        # spec 010 T036's Java image, built from source at commits given as arguments (T005a);
                                        #   check.sh holds both analysis images' labels to what they fetched
deploy/release/release-checks.sh        # its analysis-replay mode: the harness against the release's candidate (T009)
.github/workflows/analysis-java-image.yml, analysis-export-image.yml   # the two images, built and checked (T005a, T007)
deploy/release/deploy-release.sh        # the chosen service's image, data file and rollback (T050a)
.github/workflows/publish-images.yml    # v100 images by commit, no main tag moved (T002a)
projects/contract/analysis.ts           # every answer of the 39, measured against recorded answers
documentation/declared-differences.md   # the AnalysisService rows
docker-compose.yml, deploy/nginx/, proxy.conf.js   # the candidate slot; later the chosen route

reactome/analysis-core   (pull requests to main)   # Story 2: fixes (a)–(e), tail, expression averages (no copy, entity rows, flat reader: parked)
reactome/analysis-service (pull requests to main)  # Story 2: fixed core, error rules
reactome/biomodels-mapper (pull requests)          # the fixed analysis-core for Release100; then HTTP (T051b)
reactome/release-biomodels (pull requests)         # the builder pinned; the flat file's step
```

**Structure Decision**: The harness sits with the gateway, because the gateway is the one
thing in front of both services. The Node service is a new service directory, laid out as
content-node is (spec 014): families, shared modules beneath them, a registry, and a
boundaries test. Its analysis core is a directory of its own, `core/`, beneath every
other module: it imports nothing from the service and nothing Node-only (only types
from `projects/contract`, java-compat's browser-safe modules and named browser-safe
packages), so the same
code can later run in a reader's browser (FR-029). The Java work stays in its own
repositories. The exporter is in this repository, beside
`deploy/java-library/convert-tokens`, its precedent. It is built on analysis-core from
source at a pinned commit, without changing analysis-core, so the Node work does not wait
on analysis-core's reviews.

## Phases and dates

| Phase                                                                 | Ends by          | Gate                                                                                      |
| --------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------- |
| Criteria and dates agreed (T001)                                      | 8 Jan 2027       | The owner's reply on this spec's pull request                                             |
| Harness and golden (Story 1)                                          | 15 Jan 2027      | Fails on mutants; passes current Java against itself                                      |
| Fixed Java merged (Story 2)                                           | 29 Jan 2027      | Harness passes fixed Java against golden                                                  |
| Node service, all operations (Story 3)                                | 12 Feb 2027      | **Cutoff**: the harness passes on every operation, or Release100 ships fixed Java         |
| Node and today's Java measured, written up (Story 4)                  | 19 Feb 2027      | Every criterion has the Node service's value and its reference's, against its threshold   |
| The decision, or the cutoff's outcome, recorded and applied on `v100` | 24 Feb 2027      | Before release pipelines start                                                            |
| Production cutover (T050b)                                            | Release100       | Rehearsed on dev, switch and rollback, first                                              |
| biomodels-mapper over HTTP (T051a–T051c)                              | After Release100 | `models2pathways.tsv` compared; every difference traced to a fix or a declared difference |

## Complexity Tracking

| Violation                                                         | Why Needed                                                                                                                                                   | Simpler Alternative Rejected Because                                                                                                                     |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two implementations of the analysis until the decision            | The fixed Java is the correctness target, the fallback and what biomodels-mapper runs; the Node service is the candidate, judged against it and today's Java | Deciding from the trials alone: they measured a slice (human, overrepresentation, no stored result), not the service                                     |
| A second data file at release time (flat, beside `analysis.bin`)  | Node cannot read Kryo; the trial measured 64 MiB and 0.4 s against 168 MB and 11 s                                                                           | A Node Kryo reader: no maintained one exists, and it would rebuild Java's object graph, the memory problem (240 bytes a node against 36 in typed arrays) |
| analysis-core stays even if Node wins (builder, biomodels-mapper) | Both need it for Release100. biomodels-mapper moves to HTTP after it (T051a–T051c); the builder keeps analysis-core until it is replaced (R7, R8)            | Porting the builder or moving biomodels-mapper now: the first is a second parity project, the second needs a projection target and a compared output     |
