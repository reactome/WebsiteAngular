# Feature Specification: The AnalysisService, decided by measurement

**Feature Branch**: `spec040/analysis-service` (made from `v100`)

**Created**: 2026-12-23

**Status**: Draft

**Input**: Decisions of 23 Dec 2026 by the project owner, after a written comparison of a
Node/TypeScript AnalysisService against the JVM and three time-boxed trial builds of the same
slice (a fixed-Java baseline with golden statistics, a Node trial and a Kotlin trial). The
trials' measurements are quoted below as measurements; their working files are not in this
repository.

- The choice between a Node AnalysisService and the existing Java one is made by
  measurement, by a rule fixed in advance (below, and research R9).
- The Node service is built in this repository on the `v100` branch. Work for the next
  release only lives on `v100`; `main` stays fit to ship; `main` is merged into `v100`
  regularly, never the reverse until the release.
- The Java version is Java, not a Kotlin conversion: its fixes go into the main branches
  of reactome/analysis-core and reactome/analysis-service by pull request. Those
  repositories can be archived later if Node is chosen.
- **Narrowed later on 23 Dec 2026.** The Java performance work that only served a
  like-for-like speed race is parked: taken up only if the fixed Java ships, after
  Release100 (T049). It covers each entity's rows worked out once, no hierarchy copy per
  analysis, and Java reading the flat data file. It is not deleted.
  - The trials showed the speed and memory gains come from the design, not the
    language, and both languages get them with the same redesign. Building them in Java
    as well would only show that again, at a cost of perhaps 1–2 weeks, and would be
    thrown away if Node is chosen.
  - The owner leans towards Node, for one language across the website, speed,
    maintainability and flexibility of design.
  - Kept: the Java correctness fixes and the direct upper tail, the replay harness and
    golden statistics, the full Node service, and deployment, cutover and rollback.
    biomodels-mapper runs analysis-core during every release up to and including
    Release100, the fixed
    Java is the target the Node service must match, and it is the fallback.
- **Three more decisions, 23 Dec 2026.**
  - **biomodels-mapper calls the analysis service over HTTP**, whichever service is
    chosen, and no longer runs analysis-core in its own process. Release100 still runs
    it in process, on the fixed analysis-core (T021). The move comes after Release100
    (T051a–T051c): the release already restarts an AnalysisService beside the mapper,
    but the service first needs a projection target for the model's species, and the
    move needs its output compared. After it, nothing outside the Java service runs an
    analysis with analysis-core (research R8).
  - **The Node service's analysis core runs in Node and in browsers alike** (FR-029):
    no Node-only APIs in it, file and network reading kept apart from it behind an
    interface, and its data in typed arrays.
  - **Analysis in the reader's browser is a follow-up after Release100**, in a spec of
    its own, not this one (Out of scope). WebAssembly was considered and declined.
- **The decision rule.** The rule recommends the Node service for Release100 if, by the
  cutoff, it gives the same correct results as the fixed Java on every operation, and it
  is at least as good as today's Java on memory, load time, latency alone and at 4 and 8
  at once, and throughput at 8, measured with the same benchmark. Otherwise it recommends the fixed Java,
  at today's speed.
  - If the Node service is not at parity by the cutoff, Release100 ships the fixed Java
    automatically. That safety default needs no decision.
  - Otherwise the choice between Node and Java is the owner's in the end. The rule's
    recommendation is the default, and the write-up gives the owner the evidence.
- Nothing that changes analysis results reaches production before Release100.
- Whichever is chosen ships with Release100. The other is retired, or kept as a fallback,
  as the decision says.
- Release100 is due about mid-March 2027; its release pipelines start about late February 2027.

## Background

The AnalysisService takes a list of identifiers (optionally with expression values),
finds the pathways they hit, and gives each pathway a p-value (a binomial upper tail) and
an FDR (Benjamini-Hochberg). The answer is kept under a token, which 18 of its 39 operations
read back (13 `token/…`, 5 `download/…`). The website, reactome2py, ReactomeGSA, the render
service, pdf-export and the node content service all read it. Today it is Java: the service
(3,390 lines, Spring Boot) over the library analysis-core (9,865 lines, whose only test is a
stub), reading a data file built at release time from the graph database (`analysis.bin`,
about 168 MB, serialised Java objects).

What the trials found, measured on 23 Dec 2026 against release 99's data on one shared
8-core machine:

- **Five defects in Java.**
  - (a) BH's FDR uses integer division (`size / (i + 1)`), issue #1492.
  - (b) a pathway that sits in several places in the hierarchy is counted once per place
    in BH, #1492.
  - (c) with interactors on, the combined p-value is computed with the count of found
    entities where it should use found entities and interactors together.
  - (d) a pathway in several places is marked "lower-level pathway" (`llp`) or not
    depending on hash-set order, so the flag changes between runs of the same build.
  - (e) the pool of per-analysis hierarchy copies needs its check and its take made under
    one lock, so that analyses running at once each get a copy.
- **What the fixes change.** Fixes (a) and (b) change 4,494 of 4,513 FDRs over the site's
  three example inputs, and 25 pathways cross FDR 0.05. Fix (c) changes 410 of 924
  p-values for the demo input with interactors on; 88 cross 0.05.
- **The p-value is quantised below about 1e-12** (it is computed as `1 - cdf`). 209 of
  4,513 reported p-values are more than 10% wrong, and 377 rows are exactly 2^-53 where
  the true value is as small as 2.4e-46. No p-value crosses 0.05 because of it.
- **Golden values.** Values from 60-digit decimal arithmetic agree with R's `pbinom` and
  `p.adjust` to 4.7e-14 and 2.6e-16 relative. A Node build and a JVM build that compute
  the tail directly each land within 2.5e-13 of golden. The two agree bit for bit on only
  half the values.
- **Design matters more than language.** A whole analysis spends much of its time
  copying the pathway hierarchy (606 ms median per copy), and building the stored result
  takes another 276–329 ms of a tissue analysis.
  - Per-analysis counter arrays instead of a copy took the same JVM's tissue analysis from
    1,303 ms to 228 ms alone, and from 6,791 ms to 593 ms at 8 at once.
  - Adding entity rows computed once and a compiled pattern brought it to 115 ms alone
    and 360 ms at 8 at once: about 11 times faster alone, and about 16 times the
    throughput at 8 at once.
  - These lean paths, like Node's trial, did not build the stored result.
- **Memory follows the data design.** Node's trial, on a flat 64 MiB file (human only, no
  interactors), loaded in 0.4 s and held 279 MiB after load. Java holds 2,664 MiB
  (2.60 GiB) after an 11.4 s load and peaks at 3,522 MiB (3.44 GiB).
- **Java reuses results.** An identical input (the same text, projection and interactors
  setting) gets the earlier token back without a new analysis, and so does a repeated
  species comparison. Benchmarks must tell cached answers from computed ones.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - One replay harness and golden statistics, in the repository (Priority: P1)

A developer changing anything in the analysis (a Java fix, the Node service, a new
release's data) runs one harness. It replays a fixed corpus of analyses against two base
URLs serving the same data, and compares the structured answers by stated rules. The
numbers are checked against golden statistics computed with high-precision arithmetic, so
neither implementation is the reference for the other's floating point. The harness says
what differs, by how much, and whether any pathway changes side at 0.05.

**Why this priority**: the Java fixes, the Node service and the decision all depend on
it, and #1492 needs it now. Without it, neither "fixed" nor "at parity" can be shown.

**Independent Test**: run the harness against the current Java service twice (two base
URLs, same data) and see it pass, apart from what is known to vary between runs (tie order,
`llp`), which it reports as such. Then run it against an answer altered in one pathway and
one p-value, and see it fail naming both.

**Acceptance Scenarios**:

1. **Given** two base URLs serving the same release's data, **When** the harness replays
   the corpus, **Then** each submission goes to both and each follow-up (token reads,
   filters, downloads) uses each side's own token, and every comparison is reported.
2. **Given** an answer with a pathway missing, a count off by one or a not-found list
   differing, **When** compared, **Then** the harness fails and names the field and the
   pathway.
3. **Given** p-values or FDRs that differ from golden by more than the stated tolerance,
   or that put a pathway on the other side of 0.05, **When** compared, **Then** the
   harness fails and reports the largest difference and every crossing.
4. **Given** pathways tied on p-value in a different order, or a multi-route pathway whose
   `llp` differs from the agreed rule, **When** compared, **Then** the harness applies the
   stated rules: order is compared between tie groups; within one it is information
   only. `llp` is judged against "llp if any route is".
5. **Given** the corpus, **When** it is read, **Then** it contains no ReactomeGSA analysis
   and no request to a host outside the test, and its URL-based submissions point at a
   local fixture server.

---

### User Story 2 - A fixed Java AnalysisService (Priority: P2)

A maintainer of analysis-core and analysis-service makes Java's answers correct: the five
defects fixed, the expression averages too (T015a, research R12: the owner's decision of 30
Dec 2026), and the p-value computed as a direct upper tail. Each fix is its own pull
request in the right repository, shown failing first. The fixed service is what Release100
ships if Node is not chosen, and its answers are the ones the Node service must match. It
keeps today's design and today's speed. The design changes the trials measured (T016,
T017, T024: no per-analysis hierarchy copy, entity-to-pathway rows computed once, a flat
data file) are parked: taken up only if the fixed Java ships, after Release100 (T049).

**Why this priority**: it is the fallback that keeps Release100 safe whatever happens to
the Node build, and it fixes #1492 in either outcome; biomodels-mapper runs analysis-core
in Release100, so it needs the fixes whichever service is chosen. It is second
only because it needs the harness to show its effect.

**Independent Test**: build the fixed analysis-service and run the harness against golden
on the whole corpus. It passes at the stated tolerance with no 0.05 crossings. Each fix's
own test fails on the commit before it.

**Acceptance Scenarios**:

1. **Given** the fixed Java, **When** the harness compares it with golden, **Then**
   p-values and FDRs are within tolerance and none crosses 0.05.
2. **Given** the fixed Java and the current Java, **When** compared, **Then** the
   differences are exactly those declared (FDRs, interactor p-values, small p-values,
   `llp`), and their counts, including 0.05 crossings in each direction, are recorded.
3. **Given** eight analyses at once, **When** run against the fixed Java, **Then** none
   fails because of the hierarchy pool.
4. **Given** production, **When** the fixed Java is merged, **Then** production still
   answers with today's Java until Release100.

---

### User Story 3 - A Node AnalysisService on `v100` (Priority: P3)

A developer builds the AnalysisService in TypeScript in this repository, on `v100`. It
answers all 39 of the AnalysisService's operations: identifiers, mapping, import, species
comparison, tokens, downloads, database. The analysis report PDF stays pdf-export's; the
gateway already sends it there. It reads a compact data file written at release time by an
exporter, stores results under the same kind of token, and sits behind the existing
analysis gateway. Its answers use the shared API contract types. Every place it differs
from Java on purpose is in the declared-differences register.

**Why this priority**: it is the challenger. It is worth building only once the harness
can judge it and the fixed Java gives it the correct answers to match.

**Independent Test**: start the Node service and the fixed Java on the same release's
data. The harness passes on every operation in the corpus, except the declared
differences, which it reports as intended.

**Acceptance Scenarios**:

1. **Given** any of the 39 operations, **When** called on the Node service with the same
   request as the fixed Java, **Then** the structured answer is equal by the harness's
   rules, and status codes and content types match, except where declared.
2. **Given** a token minted by the Node service, **When** any token or download operation
   reads it, **Then** the answer is the one Java would give for its own token of the same
   analysis.
3. **Given** a caller's wrong input (unparseable identifiers, an unknown resource or
   species, a malformed token), **When** submitted, **Then** the answer is a 4xx. Token
   errors are 400 (cannot be read), 404 (unknown) and 410 (no longer held), as the node
   content service already answers them.
4. **Given** an outside service that fails (a URL submission whose host does not answer,
   or answers with an error), **When** submitted, **Then** the answer is 502, 503 or 504
   and never 500.
5. **Given** a new release's data, **When** the release step runs, **Then** the compact
   data file is written beside `analysis.bin` and checked, and the service refuses to
   start on a file of the wrong version or with a bad checksum.

---

### User Story 4 - The decision rule applied (Priority: P4)

The owner reads one write-up that applies a rule fixed before any measurement. The Node
service is judged on two things. Its answers must be as correct as the fixed Java's on
every operation, against golden. And it must be at least as good as today's Java on
memory, load time, latency alone and at 4 and 8 at once, and throughput at 8, with both
run in beta's
candidate slot on the same data and measured with the same benchmark. If it meets both by
the cutoff, the rule recommends it for Release100; otherwise it recommends the fixed
Java, at today's speed. Operational fit, code and test size, and effort are reported as
information. The fixed Java is not raced for speed. A Node service not at parity by the
cutoff means the fixed Java ships, with no decision needed. Otherwise the owner makes the
final call, with the recommendation as the default, and records it with their reasons.

**Why this priority**: it is the point of the work, but it can only run once the others
exist.

**Independent Test**: the write-up exists, every criterion has a measured value for the
Node service and for its reference (golden and the fixed Java for correctness, today's
Java for speed and memory) with the method that measured it, the rule's recommendation
is stated, and the owner's decision is recorded with its date and reasons.

**Acceptance Scenarios**:

1. **Given** the criteria and thresholds fixed in advance, **When** the Node service and
   today's Java are measured, **Then** each of memory, load time, latency and throughput
   is reported
   for both from the same data, machine and load, with the instrument named, and set
   against its threshold.
2. **Given** the cutoff date, **When** the Node service fails the harness on any operation
   by then, **Then** Release100 ships the fixed Java with no decision needed, and the Node
   work continues after the release, or stops, as the owner says.
3. **Given** a Node service at parity by the cutoff, **When** the write-up sets its
   measurements against the thresholds, **Then** it states the rule's recommendation:
   Node if it meets every threshold against today's Java (memory, load time, latency,
   throughput), the fixed Java otherwise.
4. **Given** that recommendation and the write-up's evidence, **When** the owner decides,
   **Then** the decision is recorded with its date and the owner's reasons, including
   where it departs from the recommendation.
5. **Given** the decision, **When** it is applied on `v100`, **Then** routing, the release
   step, the users of the data (biomodels-mapper, the data builder) and the declared
   differences match it, and the other implementation is retired or kept as the
   fallback, as decided.

### Edge Cases

- **A multi-route pathway.** A pathway that appears in several places is one row for
  statistics: one BH entry, the same FDR on every route, `llp` if any route is.
- **Exact ties in p-value.** Pathways with equal p-values have no fixed order in Java.
  Both services order them by a stated tie-break (database id). The harness's order is
  compared between tie groups; within one it is information only.
- **Very small p-values.** A p-value below about 1e-300 may underflow to 0 in either
  service. Golden comparison ignores pairs where both are below 1e-300; a 0 against a
  value above it is a failure.
- **Interactors on.** The combined p-value counts entities and interactors together (fix
  c). Golden is computed from the same definition.
- **An empty or all-not-found submission.** Answered as Java answers it, the same status
  and body shape, compared exactly.
- **A URL submission.** Both services fetch only over http and https, only from public
  addresses, up to a size limit and a time limit. A test-only setting lets the harness's
  loopback fixture server through; it is empty by default. A host that answers 4xx makes
  the submission a 400 (the caller's address is wrong); one that fails or answers 5xx is
  a 502; one that does not answer in time is a 504.
- **A token whose result is gone.** A token whose date is within the last 7 days, but
  whose result is no longer held, is 410. Older, or never minted, it is 404. Only a token
  that cannot be decoded is 400. Results are held in a folder bounded in size, the oldest
  used going first.
- **The same input twice.** Both services give back the earlier token for an identical
  input, as Java does today, while the result is still held.
- **A token minted by the other implementation** (on the candidate slot, where both run).
  Each reads only its own; the harness never crosses them; the other's token is 404.
- **The data file and the service disagree** (another release, another format version, a
  bad checksum). The Node service refuses to start, saying which. It never answers from
  mismatched data.
- **Many analyses at once.** The gateway's limits stay in front of both: 4 analyses at a
  time, a queue of 40, 8 per client. Past them a client gets a 503 with `Retry-After`.
- **ReactomeGSA.** It calls four operations: `POST /identifiers/projection`,
  `POST /mapping/projection`, `GET /download/{token}/result.json` and
  `POST /import/form`. The corpus has synthetic requests of the same shape, made from
  synthetic data, not recorded from real use. A real ReactomeGSA analysis is never run.

## Requirements _(mandatory)_

### Functional Requirements

**The harness (Story 1)**

- **FR-001**: The repository MUST hold a replay corpus covering:
  - the site's analysis examples;
  - synthetic identifier sets for at least four species (human, mouse, Plasmodium
    falciparum and a yeast; no plant has pathways in Release 99);
  - expression data;
  - interactors on and off;
  - projection to human on and off;
  - species comparison;
  - the filters the token operations take (species, resource, p-value, size, disease,
    importable only, sort, page);
  - every download format;
  - error cases for each family of operations.
- **FR-002**: The harness MUST replay the corpus against two base URLs on the same data.
  Each side's follow-ups MUST use its own token.
- **FR-003**: The harness MUST compare structured answers, not bytes. These fields MUST be
  equal: identifiers found and not found, counts, ratios (bit for bit), pathway sets,
  resources, species, names, flags, CSV columns and rows, status codes and content types.
  p-values and FDRs MUST be within a stated relative tolerance of golden (1e-10, for
  values above 1e-300). Every pathway on different sides of 0.05 MUST be reported, and
  any crossing against golden fails the run. Order is compared between tie groups;
  within one it is information only. `llp` is compared against the agreed rule.
- **FR-004**: Golden p-values and FDRs MUST be computed by high-precision arithmetic that
  does not depend on either implementation. They MUST be cross-checked against R's
  `pbinom` and `p.adjust` once each time they are regenerated.
- **FR-005**: The harness MUST be shown failing: against a mutated answer, and against
  each of defects (a) to (d) reintroduced. Defect (e), the pool's lock, changes no answer
  that comparing answers can see: it is shown by T014's test (16 threads taking from a
  pool of 2) and by the bench at 8 at once (SC-003).
- **FR-006**: The harness MUST live with the analysis gateway's tests. While the move is
  in progress, it MUST run in the release checks against the release's candidate.
- **FR-007**: The harness MUST NOT run ReactomeGSA analyses, and MUST NOT send any request
  outside the services under test and its own fixture server.
- **FR-008**: Reports MUST carry counts, field names, pathway ids and digests, never whole
  answers or tokens of real users.

**Fixed Java (Story 2)**

- **FR-010**: analysis-core MUST fix defects (a) to (e), and the expression averages
  (research R12, T015a: the owner's decision of 30 Dec 2026). Each fix is a separate pull
  request with a test seen failing on the commit before it.
- **FR-011**: analysis-core MUST compute the p-value as a direct upper tail with a
  maintained library, not as `1 - cdf` with Colt.
- **FR-012**: _T017, parked: taken up only if the fixed Java ships, after Release100
  (T049); parked on 23 Dec 2026._ analysis-core would stop copying the pathway hierarchy
  per analysis: per-analysis state as counter arrays over a shared, read-only hierarchy,
  and the stored result built from them. Until then the fixed Java keeps today's copy and
  its pool, made safe by fix (e).
- **FR-013**: _T016, parked: taken up only if the fixed Java ships, after Release100
  (T049); parked on 23 Dec 2026._ analysis-core would compute each entity's pathway and
  reaction rows once, at load, not on every analysis.
- **FR-014**: analysis-service MUST use the fixed analysis-core, and MUST answer token
  errors and outside failures by the same rules as the Node service (FR-024, FR-025), so
  the harness holds both to one set of rules.
- **FR-015**: Production MUST keep today's Java analysis until Release100. The fixed
  version runs only on beta's candidate slot and the release candidate until then.
- **FR-016**: The fixed Java's builds (the service, the data builder and biomodels-mapper)
  MUST be made from source at pinned, merged commits of analysis-core and its
  dependencies, as spec 010 builds today's. They do not wait on a published release of
  analysis-core.
- **FR-017**: The fixed analysis-core MUST read an `analysis.bin` written by today's
  (`74e3ffe`) and write the same bytes for it, so the builder, the service and
  biomodels-mapper can be moved in any order.

**The Node service (Story 3)**

- **FR-020**: The Node service MUST answer every operation of the AnalysisService's
  published description (39 operations; see contracts/operations.md). The analysis report
  is the exception: it stays with pdf-export, which reads the token from whichever service
  is chosen.
- **FR-021**: The Node service MUST read a compact, versioned, checksummed data file. An
  exporter that reads the release's `analysis.bin` with analysis-core's own classes MUST
  write it, as a containerised release step after `analysis.bin`.
- **FR-022**: The Node service MUST store each result under a token in the format
  analysis-core's tokenizer reads, so the node content service, pdf-export and the render
  service read it as they read Java's. It MUST give back the earlier token for an
  identical input (the same text, projection target and interactors setting), as Java
  does, and MUST bound its results folder by size, oldest used first.
- **FR-023**: Every JSON answer the site reads MUST be a type in `projects/contract`. The
  service MUST write through those types.
- **FR-024**: A caller's wrong input MUST be a 4xx: 400 for a malformed request or token,
  404 for an unknown token, pathway or species, and 410 for a token no longer held. It is
  never a 500. A `resource` query parameter that names no resource is a malformed request:
  400, not 404 (the owner, 25 Dec 2026, from T008, where today's Java answers it 200).
- **FR-025**: An outside service's failure MUST be a 502, 503 or 504, never a 500. A 500
  is for the service's own fault.
- **FR-026**: Every difference from Java MUST be a row in
  `documentation/declared-differences.md` before the route is used on beta: numbers to
  about 1e-13 not bit for bit, the `llp` rule, tie order, and the URL fetch limits. JSON
  number text is not a difference: the Node service writes Java's notation.
- **FR-027**: The Node service MUST sit behind the analysis gateway, which keeps its
  limits.
- **FR-028**: The Node service MUST report on `/health` the release, the data file's
  version and checksum, and whether it is ready.
- **FR-029**: The Node service's analysis core (the data file's sections, input parsing,
  identifier mapping, the analysis and its statistics) MUST run unchanged in Node and in
  a browser:
  - no Node-only APIs in it: no `node:` or built-in modules, no `Buffer`, `process` or
    other Node globals, only what both provide (typed arrays, `TextDecoder`);
  - its imports limited to other core modules, types from `projects/contract`, a
    browser-safe part of `tools/java-compat/`, and a named list of browser-safe
    packages;
  - reading files and the network kept out of it, behind an interface that hands it the
    data file's bytes and their checksum, taken before the bytes reach shared memory, so
    the service supplies a file and a browser could supply a download;
  - its data held in typed arrays over one buffer, not in objects per entity.

  A check MUST bundle the core for a browser, run it in an environment with only web
  globals, and fail when a Node-only API or a disallowed import is added to it (research
  R6). The service's own parts (the server, the worker pool, the results
  folder, outside fetches) are Node and stay outside the core.

**The decision rule and the owner's decision (Story 4)**

- **FR-030**: The Node service, the fixed Java and today's Java MUST run on beta's
  candidate slot on the same release's data, at most two at once, under the same
  container limit. Today's Java MUST run as production runs it: its commits, inside
  Tomcat, with production's JDK, heap and collector (research R9). Each sits behind its
  own gateway instance, with the same limits. The slot is its own compose project from a `v100` checkout of its
  own; beta itself stays on `main`.
- **FR-031**: The criteria, their instruments, the thresholds for "at least as good as
  today's Java" and the cutoff dates MUST be fixed in research.md and agreed by the owner
  before anything is measured.
- **FR-032**: The write-up MUST give:
  - correctness against golden, for the Node service and the fixed Java;
  - for the Node service and today's Java, measured with the same benchmark:
    - memory (anonymous after load, and its peak under load);
    - load time;
    - latency p50 and p95, alone and at 4 and 8 at once, through HTTP, for analyses
      (computed, not given back from a stored result) and for token reads and downloads;
    - throughput under load;
  - for the Node service, as information: operational fit, code and test size, and
    effort;
  - the rule's recommendation, and the evidence the owner needs for the final call.

  The fixed Java's speed is not a criterion: it is today's design with its defects
  fixed. It is measured once against today's Java, for information, and not set against
  the Node service's.

- **FR-033**: If the Node service has not passed the harness against golden on every
  operation (C1, C2) by the cutoff (research R10), Release100 MUST ship the fixed Java,
  with no decision needed. Otherwise the rule recommends the Node service if it meets
  every threshold against today's Java (C3–C6, research R9), and the fixed Java if not.
  The recommendation is the default. The owner makes the final call, recorded with its
  date and reasons (T049).
- **FR-034**: The decision MUST say what happens to biomodels-mapper and to the data
  builder (research R8), and whether the loser is retired or kept as a fallback.
- **FR-035**: Release100's deployment MUST carry the chosen service: its image, built from
  `v100` and published without merging `v100` into `main` early, its data file, and a
  rollback to today's Java.
- **FR-036**: After Release100, biomodels-mapper MUST get its analyses from the chosen
  service over HTTP, in either outcome, and stop running analysis-core in its own
  process (T051a–T051c, research R8).
  - The service MUST take an optional projection target, `projectTo`, on every
    `…/projection` operation, human when left out. It joins the result-reuse key and is
    recorded in the stored summary. An unknown or malformed species is a 4xx.
  - `models2pathways.tsv` MUST be compared on the same release's data and the same
    SBML files. The fixed in-process build and the HTTP run MUST be identical if the
    Java service answers, and within the declared tolerance if the Node service does.
    Against release 99's unfixed build, every row that differs MUST be traced to a known
    fix: (a), (b) and (d) above, and the direct upper tail (FR-011), which move FDRs and
    `llp`.

### Key Entities

- **Corpus case**: one request (or a submission followed by its follow-ups), its family,
  what it exercises, and its expected status.
- **Golden row**: per analysis, pathway and resource, the sample size, ratio and found
  count, and the high-precision p-value and FDR.
- **Comparison report**: per case, the exact-field verdicts, the float statistics (share
  bit-equal, share within tolerance, maximum relative difference, crossings) and the tie
  and `llp` notes.
- **Compact data file**: one release's analysis data in flat sections, with a version, the
  release number and a checksum.
- **Stored result**: one analysis under one token, enough to answer every token and
  download operation.
- **Decision record**: the criteria and thresholds, the Node service's measurements
  against golden, the fixed Java and today's Java, the rule's recommendation, and the
  owner's decision with its date and reasons.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: The harness passes the fixed Java against golden on the whole corpus, with
  no 0.05 crossings. It fails on each of defects (a) to (d) reintroduced, and on a
  mutated answer; (e) is shown by T014's test and the bench at 8 at once (SC-003).
- **SC-002**: The #1492 fixes' effect is published as counts: FDRs changed, and crossings
  of 0.05 in each direction, over the corpus.
- **SC-003**: The fixed Java runs 8 analyses at once for 100 rounds without one failing,
  each a distinct input, so every one is computed.
- **SC-004**: By the cutoff, the Node service either passes the harness on all 39
  operations (the report through pdf-export) or is recorded as not at parity.
- **SC-005**: The write-up gives memory, load time, latency and throughput for the Node
  service and today's Java from the same data, machine and benchmark, each against its
  threshold, and states the rule's recommendation. The owner's decision, with its reasons,
  is recorded before release pipelines start (or the cutoff's automatic outcome, if the
  Node service was not at parity).
- **SC-006**: Production answers analyses with today's numbers until Release100, and with
  the chosen service's from Release100.
- **SC-007**: After Release100, no caller of the AnalysisService (the site, reactome2py,
  ReactomeGSA, the render service, pdf-export, content-node) needs a change. Only the
  declared differences differ.

## Assumptions

- The `v100` branch exists, CI runs on pull requests into it, and `main` is merged into
  it regularly (the owner's rule). Shared refactors that change no behaviour, such as
  moving helpers or adding contract types for Java's answers, may go to `main` and reach
  `v100` by that merge.
- Beta's candidate slot can hold two analysis services at once beside beta's own: the
  fixed Java, and one of the Node service or today's Java, in turn, each under the same
  container limit, high enough not to bind (proposed 8 GiB, research R9). If memory is
  short, beta's own AnalysisService webapp is stopped during measuring, not the Tomcat
  that hosts beta's other webapps, and not anything in the slot.
- The "llp if any route is" rule, the tie-break by database id, and Commons Statistics
  for the JVM tail and stdlib-js for Node are taken from the trials. All are recorded as
  decisions in research.md.
- biomodels-mapper keeps running analysis-core in-process for Release100 in either
  outcome, on the fixed version. After Release100 it calls the chosen service over HTTP
  (decided 23 Dec 2026; FR-036, research R8). Release100's `models2pathways.tsv`, and the
  BioModels links on pathway pages made from it, change with the fixes.
- The data builder (analysis-core reading the graph through graph-core) stays on the JVM
  for Release100 in either outcome. A TypeScript builder is out of scope.
- Release100 starts each service with an empty results folder, so the stored-result
  format can change at Release100 without migrating tokens. Tokens minted before it are
  answered 410 or 404 by the rules above.
- The fixed Java needs no speed work. If it ships, it ships at today's speed, which is
  what production runs now. The Java design work (T016, T017, T024) is parked: taken up
  only if the fixed Java ships, after Release100 (T049).
- Kotlin is out of scope for now. The Kotlin trial's findings are evidence about design,
  not a candidate.
- analysis-core's pull requests need one approving review on its main branch. A person
  with the rights gives it; the dates in research R10 allow for it.

## Out of scope

- **Analysis in the reader's browser.** Running an analysis on the reader's own computer,
  so that their identifiers and expression data never leave it, is a follow-up after
  Release100, in a spec of its own. That spec starts by measuring the compressed data
  file per species, the download a reader would wait for. It is left out here because
  Release100's decision does not need it and that cost is not yet measured. This spec
  only keeps the door open: the Node service's analysis core runs in a browser unchanged
  (FR-029), and nothing in the site uses it.
- **WebAssembly.** Considered on 23 Dec 2026 and declined. TypeScript stays the one
  language across the site and its services, and speed is not the bottleneck: the Node
  trial's tissue analysis took 56 ms alone and 131 ms at 8 at once (research R6). If
  measurements later show one hot loop needs it, that loop alone moves to WebAssembly
  then.
- **One analysis core shared by Java and TypeScript** (for example a WebAssembly build),
  considered so that biomodels-mapper and the service would run the same code. It is not
  needed: biomodels-mapper calls the service over HTTP instead (FR-036).
