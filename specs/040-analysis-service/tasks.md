# Tasks: The AnalysisService, decided by measurement

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**How tasks are done.**

- Each task is one pull request, in this repository unless it names another.
- Each gets an adversarial review, recorded on the pull request, by someone other than
  its author, briefed with the code, not the author's conclusions.
- Each test or check is seen failing first: the fix undone, or the code mutated.
- This file is ticked with the PR number in the same pull request.
- **Where the pull requests go.**
  - In this repository, pull requests go into `v100` unless marked **(main)**: a change
    that alters no behaviour may go to `main` and reach `v100` by the regular merge.
  - Pull requests in reactome/analysis-core, reactome/analysis-service and
    reactome/biomodels-mapper go to those repositories' `main`, one open at a time per
    repository. analysis-core's `main` needs one approving review from a person with the
    rights.
- **Marks.** `[user]` needs the owner. `[server]` is done on a server by its session, not
  in a repository; its record lands in this spec by pull request. `[P]` can run in
  parallel with the tasks around it, in a different repository or files.

## Phase 1: Setup

- [ ] T001 [user] Agree research R9's criteria and instruments and R10's dates (the
      cutoff, 12 Feb 2027), and answer research's three open questions, as a reply on this
      spec's pull request. A change after this is a pull request to `research.md` made
      before any comparison is measured (FR-031).
- [ ] T002 [server] Measure beta's free memory and CPU with today's services running.
      Record whether the candidate slot can hold two more analysis services at 4 GiB each,
      or whether today's Java on beta must be stopped while measuring (open question 2).
      Counts only, in `research.md` R11.

## Phase 2: Foundational

None beyond Story 1: the harness is what Stories 2–4 stand on.

## Phase 3: User Story 1 - The replay harness and golden statistics (P1)

**Goal**: one harness, in the repository, that judges any analysis service against
another and against golden.

**Independent test**: today's Java passes against itself, and fails against golden with
#1492's effect counted (quickstart, Story 1).

- [ ] T003 [US1] The comparison rules: `tools/analysis-gateway/replay/compare.ts` and
      `compare.spec.ts`, one function per rule of research R2 (exact fields, ratio bits,
      float tolerance against golden at 1e-10 with the 1e-300 floor, 0.05 crossings,
      order within tie groups, `llp` against "any route", CSV rows, `result.json.gz`
      decompressed, status and content type). Fixtures are answers recorded from beta's
      Java for the site's demo example.
  - Seen failing, each with its rule removed: a pathway dropped; a count +1; a ratio one
    ulp off; a p-value × (1 + 1e-9); an FDR across 0.05; a tie group with another member;
    `llp` against the rule; a CSV row missing; a status changed; a content type changed
    (contracts/replay-harness.md).
- [ ] T004 [P] [US1] Golden statistics: `tools/analysis-gateway/replay/golden.ts` and
      `golden.spec.ts`, using 80-digit fixed-point `BigInt` (research R3), with BH over one
      entry per pathway. `--check-with-r` runs R in a container with no network; the R code
      is a string in the TypeScript.
  - Known values: n = 10, k = 10, p = 0.00869 gives 2.456e-21, where Colt gives 2^-53.
  - Seen failing: the sum started at k + 1 (an off-by-one); BH with integer division; BH
    with one entry per route; the R check with one row perturbed by 1e-11.
- [ ] T005 [US1] The replay: `tools/analysis-gateway/replay/replay.ts`,
      `fixture-server.ts` and their specs. Two base URLs, each side's follow-ups with its
      own token, over `node:http` (as `tools/java-parity/parity.ts`), `--redact`, and the
      report (data-model.md, "Comparison report"). Exit codes as contracts/replay-harness.md.
  - Seen failing against two local stub services: B's follow-up sent with A's token; a
    run that compared nothing exiting 0; a request to a host outside the run allowed; a
    body written into the report.
- [ ] T006 [US1] The corpus: `tools/analysis-gateway/replay/corpus/` and `generate.ts`
      (seeded synthetic sets for human, mouse, a plant and a yeast, drawn from the release's
      identifiers). It covers the site's analysis examples
      (`projects/pathway-browser/src/assets/data/analysis-examples/`), expression data,
      interactors on and off, projection on and off, species comparison, every filter and
      sort, every download format, `isoform` and `multi-route` cases, empty and
      all-not-found submissions, and each family's errors. ReactomeGSA's four operations
      come only from recorded requests. URL cases use the fixture server.
  - A coverage spec fails when any of contracts/operations.md's 39 operations has no
    case, or when a case targets anything but the services and the fixture server. Seen
    failing with one operation's cases removed.
  - Amend spec 010 T034 to say its corpus is this one.
- [ ] T007 [US1] The exporter's `dump` mode: `deploy/analysis-export/` (a Maven project
      on analysis-core's release, with a class in its `data` package to reach the loader,
      and a Dockerfile, run with `--network none`). `dump` prints n, p and k per analysis,
      pathway and resource, as analysis-core computes them. The harness's derivation of n
      from an answer (research R3) is checked against it on the site's examples with
      interactors off and on: it must agree on every row.
  - Seen failing: the derivation without the not-found count; the derivation counting
    identifiers instead of main identifiers.
  - The new directory joins `tools/load.spec.ts` only if it holds TypeScript; the image
    build joins CI's image checks.
- [ ] T008 [server] [US1] Run the harness on beta.
  - Today's Java against itself: exit 0, with tie order and `llp` reported as
    information.
  - Today's Java against golden: build and commit `corpus/golden/99.tsv` after the R
    check.
  - Record #1492's effect over the whole corpus in `research.md` R4: FDRs changed, and
    crossings of 0.05 in each direction (SC-002).
  - Reports carry counts only.
- [ ] T009 [US1] The harness in the release checks: `deploy/release/release-checks.sh`
      and its spec gain an `analysis-replay` step against the release's candidate. Until
      the decision is applied (T050), the step reports and does not fail; after it, it
      fails on any difference from golden.
  - Seen failing: the step skipped when the candidate's analysis service does not answer
    (it must fail as "nothing compared", exit 2).

**Checkpoint**: the harness is the instrument for everything after it, shown failing and
shown passing.

## Phase 4: User Story 2 - A fixed Java AnalysisService (P2)

**Goal**: Java with the five defects fixed, a direct tail, and no per-analysis copy. It
is the fallback and the reference.

**Independent test**: the fixed Java passes the harness against golden, and runs 8 at
once without failing (quickstart, Story 2).

Each analysis-core task is a pull request to reactome/analysis-core `main`, in this
order, one open at a time. Each carries JUnit tests seen failing on the commit before
it. Each also names the harness run that shows its effect, made with an image built from
the branch (T022's Dockerfile at the branch's commit).

- [ ] T010 [US2] reactome/analysis-core: the first real tests (JUnit, a small hierarchy
      fixture built in code, replacing the archetype stub) and fix (a), BH in floating
      point (`(double) size / (i + 1)`). Seen failing: the BH test against today's integer
      division.
- [ ] T011 [US2] reactome/analysis-core: fix (b), one BH entry per pathway. Every route of
      a pathway gets that FDR. Seen failing: a fixture pathway on two routes counted twice.
- [ ] T012 [US2] reactome/analysis-core: fix (c), `setAggregatingCounterStatistics` passes
      `found` (entities and interactors) to the p-value. Seen failing: a fixture with an
      interactor-only hit. The harness's interactors-on cases show the change.
- [ ] T013 [US2] reactome/analysis-core: fix (d), `llp` if any route is, and equal
      p-values ordered by database id. Seen failing: a fixture pathway whose routes
      disagree, built with its routes in both orders.
- [ ] T014 [US2] reactome/analysis-core: fix (e), `HierarchiesDataContainer.take()`
      checks and takes under one lock. Seen failing: a test with 16 threads taking from a
      pool of 2 returns `null` without the fix (repeated until it does, with a deadline).
- [ ] T015 [US2] reactome/analysis-core: the p-value as Commons Statistics'
      `survivalProbability(k - 1)` in `MathUtilities`. Colt is removed from the
      dependencies. Java's edge rules are kept (ratio 1; k = 0).
  - Seen failing: the n = 10, k = 10, p = 0.00869 case under Colt, and the off-by-one
    (`k`).
  - The harness against golden passes.
- [ ] T016 [US2] reactome/analysis-core: each entity's pathway and reaction rows computed
      once at load, and the UniProt pattern compiled once. Answers are unchanged (the
      harness against T015's build: every field equal, every number bit-equal). Time is
      measured with T046's bench.
- [ ] T017 [US2] reactome/analysis-core: no hierarchy copy per analysis. Per-analysis
      counter arrays over the shared hierarchy, and the stored result built from them; the
      pool and its producer thread removed.
  - Answers unchanged against T016's build (bit-equal).
  - Seen failing: the harness with the result built from the wrong analysis's arrays
    (two at once).
  - Measured: latency alone and at 8 at once, and memory, against T016.
- [ ] T018 [user] [US2] reactome/analysis-core: release the fixed version (a new minor
      version), published as the repository publishes its releases today.
- [ ] T019 [US2] reactome/analysis-service: depend on T018's release (open question 1
      decides whether analysis-service #25 is merged first). The controller tests pass,
      and the harness against golden passes on an image of it.
- [ ] T020 [US2] reactome/analysis-service: the error rules.
  - A token that cannot be read is 400, an unknown one 404, one no longer held 410.
  - A URL submission whose host fails is 502, and one that times out is 504.
  - Java's error envelope is kept. Each case is in the corpus (T006).
  - Seen failing against T019's build, where each was 500.
- [ ] T021 [P] [US2] reactome/biomodels-mapper: use T018's analysis-core. Count how many
      of its pathway mappings change against release 99's output, with the same data
      (counts only, in `research.md` R8).
  - It is not used in a release before Release100 (FR-015). The release that uses it is
    Release100's, in either outcome (research R8).
- [ ] T022 [US2] The fixed Java on beta's candidate slot. `deploy/analysis/Dockerfile`
      (spec 010 T036's image, at T019 and T020's commits) and an `analysis-java` compose
      service, with its own gateway instance, loopback only, under the `analysis-candidate`
      profile. This follows spec 010 T037's limits.
  - `deploy/compose-ports.spec.ts` and the compose specs hold it.
  - Then [server]: the harness against golden passes (SC-001), and 8 clients for 100
    rounds give no failure (SC-003).
  - Seen failing: the compose spec with the service bound beyond loopback.
- [ ] T023 [US2] `documentation/declared-differences.md`: a new "AnalysisService
      (Release100)" section. Its rows are:
  - the #1492 FDRs;
  - the combined p-value with interactors;
  - p-values below about 1e-12;
  - the `llp` rule;
  - tie order;
  - token error statuses;
  - URL failures as 502 and 504.

  Each row carries the counts from T008 and T022, with Status "spec only" until Release100.
  The summary table's total is updated, and the register's spec passes. Seen failing: the
  register's spec with the summary's count off by one.

- [ ] T024 [US2] _(Optional; open question 3)_ reactome/analysis-core: read the flat data
      file (contracts/data-file.md) as an alternative to Kryo, behind a setting. Done only
      if the owner asks for it in T001 and it can merge by 29 Jan 2027.

**Checkpoint**: a fixed Java exists, is measured, and can ship with Release100 on its own.

## Phase 5: User Story 3 - A Node AnalysisService on `v100` (P3)

**Goal**: every operation answered by the Node service, at parity with the fixed Java
under the harness.

**Independent test**: the replay of the whole corpus against the Node service and the
fixed Java, both against golden, exits 0 (quickstart, Story 3).

Each operation's task adds its operations' cases to the harness's run in CI. A local
stack, the data file from a small fixture release, sees each fail against a stub
answering 501 first.

- [ ] T025 [US3] **(main)** Move content-node's Java-compatibility helpers
      (`javaDouble`, `JavaHashMap`, Java's URL and Base64 decoding, and the parts of
      `java-text` an analysis needs) into a shared module both images include. The move
      is checked with `scripts/check-move.mjs`: nothing changed, missing, added or
      rebound. content-node's boundaries spec and every content-node spec pass unchanged.
      Seen failing: `check-move.mjs` with one helper's body edited during the move.
- [ ] T026 [US3] **(main)** The contract: `projects/contract/analysis.ts` gains a type for
      every JSON answer of the 39 operations. Each type is measured against answers
      recorded from today's Java (`tools/analysis-types/recorded`, research's rule "the
      type follows what is written"). `node tools/contract/generate.ts` is rerun and
      `known-problems.json` does not rise. Seen failing: the schema spec with one recorded
      answer's field renamed.
- [ ] T027 [US3] The flat data file: `deploy/analysis-export` gains `flat` mode
      (contracts/data-file.md: every species, projection, interactors, the checks), and
      `tools/analysis-node/data-file.ts` reads it into one `SharedArrayBuffer`, with its
      spec on a fixture file the exporter writes.
  - Measured on release 99's data and recorded in `research.md` R7: size, export time
    and peak, and load time.
  - Seen failing: a fixture with a bad checksum, a wrong release and an unknown version,
    each still loading with its check removed; the exporter writing a file with one
    multi-route pathway's routes made to disagree.
- [ ] T028 [user] [US3] The release step: a containerised step after `analysis.bin` in
      the repository that defines the release's analysis data step. It runs
      `analysis-export flat` (image from this repository's registry) and puts the file
      beside `analysis.bin`. The pipeline's own checks fail when the file is missing or its
      checksum fails. Done before Release100's first dry run; removed again if Java is
      chosen (T050).
- [ ] T029 [US3] The service's skeleton:
  - `tools/analysis-node/` (`server.ts`, `registry.ts`, `settings.ts`, a boundaries
    spec, a route-order fixture, as content-node);
  - `/health` (release, format version, checksum, ready);
  - the two `database` operations (contracts/operations.md 1–2);
  - `deploy/analysis-node/Dockerfile`;
  - an `analysis-node` compose service with its own gateway instance under the
    `analysis-candidate` profile, loopback only;
  - `tools/load.spec.ts`'s `SERVICES` gains `analysis-node`.

  Seen failing: `/health` ready on a refused data file; the boundaries spec with a family
  importing another.

- [ ] T030 [US3] The input parser, `tools/analysis-node/parse.ts`: analysis-core's
      `InputFormat` (headers, expression columns, warnings, errors). It follows Java's
      `String.trim`, `\s`, `split` and `Double.valueOf`, and `MessageFormat`'s grouping.
      Every parser error is a 400 in Java's envelope. Its spec takes the cases from
      analysis-core's code and from recorded Java answers. Seen failing: a trailing empty
      column kept; "Line 1204" without grouping.
- [ ] T031 [US3] Identifier mapping, `mapping.ts`: lookup, UniProt isoform expansion, and
      projection on and off, for every species. The four `mapping` operations without URL
      (contracts/operations.md 11–14). Corpus cases pass against the fixed Java. Seen
      failing: isoform expansion removed (the `isoform` cases); projection ignored.
- [ ] T032 [US3] Statistics and the worker pool: `statistics.ts` (stdlib `betainc` upper
      tail; BH with one entry per pathway, in the fixed Java's steps), `pool.ts` and
      `worker.ts` (4 workers, per-analysis arrays, a queue), and their specs.
  - The tail is checked against `golden.ts` on 10,000 random (n, p, k) at 1e-10.
  - Seen failing: 1 − cdf in place of the upper tail; BH with integer division; an
    analysis run on the main thread (a spec asserts the event loop stays free during a
    long analysis).
  - The stdlib dependency is audited and its package count recorded in the pull request
    (research R5).
- [ ] T033 [US3] Overrepresentation, stored results and tokens: `results.ts` (the token
      in analysis-core's `Tokenizer` format, readable by content-node's `analysis-token.ts`)
      and the six `identifier`/`identifiers` operations without URL (contracts/operations.md
      3–8). Answers are written through T026's types, with Java's number text, field order
      and `resourceSummary` order. Corpus cases pass against the fixed Java and golden.
  - Seen failing: a token content-node cannot read; `resourceSummary` in insertion order;
    numbers in JavaScript's exponent form (`e-16`).
- [ ] T034 [US3] Token reads: `token-endpoints.ts`, contracts/operations.md 21–27 (the
      result with filters, sort and paging, species filter, pathway filter, resources,
      not found, page of a pathway, binned sizes). Token errors are 400, 404 or 410.
      Seen failing: a `pValue` filter whose boundary differs from Java's recorded answer;
      the page counted from 0; an expired token answered 404.
- [ ] T035 [US3] Found and reactions: operations 28–30, 32 and 33. Seen failing: found
      identifiers without their main identifiers; reactions from another species.
- [ ] T036 [US3] Interactors: the interactor table in the analysis (counting entities and
      interactors together, fix c's definition), and operation 31. The interactors-on
      corpus cases pass against the fixed Java and golden. Seen failing: the combined
      p-value with entity-only k (bug c reintroduced).
- [ ] T037 [US3] Expression data: per-pathway column averages over de-duplicated
      identifiers, the null handling, the minimum and maximum, and `EXPRESSION` results
      through every token operation. The expression corpus cases pass, with averages within
      1e-12 between the sides. Seen failing: averages over duplicated identifiers.
- [ ] T038 [US3] Species comparison: operation 20, and its result through the token
      operations. Seen failing: the comparison against a species' own projection (not
      human's).
- [ ] T039 [US3] Import: operations 17 and 18. A posted result JSON (ReactomeGSA's
      shape, from recorded requests) is stored under a new token and read back by every
      token operation. Seen failing: an imported result with a field missing answered
      otherwise than Java's recorded answer.
- [ ] T040 [US3] Outside fetches: operations 9, 10, 15, 16 and 19, with research R6's
      rules (http and https only, public addresses, a size limit, a timeout).
  - Against the fixture server: a host that does not answer is 504, one that answers 500
    is 502, never 500.
  - A private address is refused as a 400 before any connection.
  - Seen failing: each rule removed in turn (the private-address case connects; the
    timeout case hangs past the gateway's limit).
- [ ] T041 [US3] Downloads: operations 34–38 (CSV columns and quoting as Java writes
      them; `result.json` and `.gz` equal to the token's answer). The harness compares
      CSV rows and decompressed JSON. Seen failing: a CSV with a different column order;
      `.gz` of another result.
- [ ] T042 [US3] The service's OpenAPI description, with the same 39 operations,
      parameters and notes as Java's. It is generated in `projects/contract` as the
      ContentService's, and served where the site's API page reads it. Seen failing: the
      description spec with one operation left out.
- [ ] T043 [US3] `documentation/declared-differences.md`, the Node service's rows, in
      T023's section:
  - numbers to about 1e-13, not bit for bit (with the measured maximum);
  - JSON number text;
  - tie order;
  - the URL-fetch limits;
  - tokens lost on a fallback switch (research R11).

  Status "spec only". The register's spec passes.

- [ ] T044 [US3] The report and the other readers: pdf-export's, the render service's and
      content-node's analysis address are each one setting. On the candidate slot, each
      reads a Node token: a report PDF made through the gateway, an events-hierarchy
      overlay, and a figure drawn with a token. Seen failing: each reader pointed at the
      Java candidate with a Node token (404).
- [ ] T045 [server] [US3] The parity run (gate C2): the whole corpus against the Node
      service and the fixed Java on the candidate slot, both against golden. Record the
      result per operation in `research.md` R10, by 12 Feb 2027. Anything short of a pass
      on every operation is recorded as "not at parity", and Release100 ships the fixed
      Java (FR-033).

**Checkpoint**: the Node service answers all 39 operations, or the cutoff is recorded.

## Phase 6: User Story 4 - The comparison and the decision (P4)

**Goal**: the owner decides from one write-up, measured by criteria fixed in advance.

**Independent test**: `decision.md` has both values for C1–C9 with instruments, and the
decision and its date.

- [ ] T046 [US4] The benchmark: `tools/analysis-gateway/replay/bench.ts` and its spec
      (research R9, C3–C6).
  - Latency p50 and p95 through HTTP: alone over 20 runs, and at 4 and 8 clients with 10
    each.
  - Throughput in 60 s at 8 clients, and 5xx counted.
  - Memory: the container's `memory.current` sampled, and `memory.peak`.
  - Load time: container start to `/health` ready.

  Seen failing against a stub: a 503 counted as a success; percentiles computed over
  fewer samples than asked; memory read from the wrong container (the stub's name
  checked).

- [ ] T047 [server] [US4] Measure both services on the candidate slot (C1–C9),
      alternating, in the same window, three times each, with the same data and limits.
      Put the raw tables in `specs/040-analysis-service/measurements/` (counts and
      timings only).
- [ ] T048 [US4] The write-up, `specs/040-analysis-service/decision.md`:
  - each criterion's two values with their instruments;
  - the cutoff outcome;
  - what each value would need to be to change the reading;
  - what happens to biomodels-mapper, the data builder and the losing implementation in
    each outcome (research R8, R11);
  - the evidence's lean, marked as opinion.

  Published as a private page for the owner, as well, by link.

- [ ] T049 [user] [US4] The decision, recorded in `decision.md` with its date, by 24 Feb 2027. If T045 recorded "not at parity", the record says so and no decision is
      needed.
- [ ] T050 [US4] Apply the decision on `v100`.
  - nginx (`deploy/nginx/common/routes-core.conf`), `proxy.conf.js` and
    `deploy/nginx/routes.spec.ts`: `/AnalysisService/` goes to the chosen service's
    gateway.
  - The readers' addresses (T044) go to the chosen service.
  - Compose: the chosen service started. For Node, the fixed Java kept under a fallback
    profile, not started. For Java, the Node service and the exporter step removed (T028
    reverted).
  - T009's release check becomes a gate.
  - T023 and T043's rows go to "merged".

  `deploy/nginx/test-config.sh` passes. Seen failing: the routes spec with nginx and the
  dev proxy disagreeing.

- [ ] T051 [user] [US4] After Release100 is live: retire or keep the losing
      implementation as decided. For Node, analysis-service is archived when the fallback
      is no longer wanted; analysis-core stays while the builder and biomodels-mapper use
      it. For Java, `tools/analysis-node` and `deploy/analysis-export` are deleted or kept
      as the owner decided. The declared-differences rows go to "live".

## Phase 7: Polish and cross-cutting

- [ ] T052 `RELEASE-TESTING.md` and `CURATOR-REPORT.md`: an **auto** row for the
      analysis replay in the release checks (T009, naming its spec), and a **human** row
      for a curator to check one familiar analysis's top pathways after Release100's
      numbers change. Seen failing: `tools/release-testing.spec.ts` with the row's link
      broken.
- [ ] T053 A simplify pass and a review over the spec's whole diff in this repository
      once T050 lands. It looks for helpers copied between the harness, the service and
      content-node, and for rules that no longer fit together. Its findings are fixed by
      pull request, and recorded in `documentation/reviews/`.
- [ ] T054 [user] Release100's release notes and a news story: the analysis numbers
      change (#1492's FDRs, interactor p-values, very small p-values), with the counts
      from T008 and T022, so reactome2py and ReactomeGSA users know why. Written with the
      `add-article` skill; the owner approves the text.

## Dependencies

- **Phase 1.** T001 before any measurement (T008, T022's run, T045, T047). T002 before
  T022 and T029's compose services run on beta.
- **Story 1.**
  - T003 and T004 first; then T005, T006, T007; then T008 and T009.
  - T006 needs T005's fixture server. T007 needs analysis-core's current release only.
- **Story 2.**
  - T010–T017 in order, in analysis-core, one open at a time; then T018.
  - T019 and T020 after T018; T021 after T018.
  - T022 after T019 and T020; T023 after T008 and T022. T024 is optional, after T017.
  - The Story 2 fixes do not wait for Story 1: each has its own JUnit tests. But their
    harness evidence and T022 need T003–T006.
- **Story 3.**
  - T025 and T026 on `main` first, which reach `v100` by merge.
  - Then T027 (and T028 in parallel), T029, T030, T031, T032, T033.
  - Then T034–T041 in any order, one open at a time; then T042–T044; then T045.
  - T036–T038 need T027's interactor and species sections. T045 needs T022, and the
    fixed Java to compare against.
- **Story 4.** T046 any time after T005; T047 after T045 and T022; then T048, T049,
  T050 and T051.
- **Polish.** T052 with T009. T053 after T050. T054 after T049.

## Parallel opportunities

The repositories are separate, so one pull request can be open in each at once:

- an analysis-core pull request (T010–T017);
- an analysis-service or biomodels-mapper pull request (T019–T021);
- one in this repository (Story 1, then Story 3).

Within this repository, pull requests go one at a time. T004 can be written alongside
T003 and opened after it merges. T028, in another repository, can go alongside T029.

## Implementation strategy

1. **The harness first** (T003–T009, by 15 Jan 2027). It is needed by everything, and by
   #1492 now.
2. **The fixed Java alongside** (T010–T023, merged by 29 Jan 2027). Small fixes first,
   so a fixed Java exists even if the design pull requests are late. This is the
   release-safe path, and could ship alone.
3. **The Node service** (T025–T045). The data file and the analysis core come first,
   then the token and download families, then the rest. The cutoff on 12 Feb 2027 is
   T045.
4. **The comparison and the decision** (T046–T051), by 24 Feb 2027, before the
   pipelines start.
5. **The MVP** is Story 1 with Story 2: Release100 ships a fixed, measured Java whatever
   happens to Story 3.
