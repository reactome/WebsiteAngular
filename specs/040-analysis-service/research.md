# Research: The AnalysisService, decided by measurement

Phase 0 for [spec.md](spec.md). Each entry gives what was measured or found, what was
chosen, and what was rejected.

The measurements come from three trial builds on 23 Dec 2026, all against release 99's
data on one shared 8-core machine:

- a fixed-Java baseline, with golden statistics and a comparison harness;
- a Node trial;
- a Kotlin trial.

All three ran the same slice: human, projection on, interactors off, overrepresentation,
on the site's demo (77 lines), microarray (1,203) and tissue (5,109) examples. Their
working files are not in this repository. Host names and paths are left out on purpose.

---

## R1. Where the harness lives, and what it reuses

**Found.**

- `tools/java-parity/parity.ts` (spec 010 R7) compares two services byte for byte after
  a normaliser. It works over `node:http`, because `fetch` drops a caller's `Host` and
  hides `Transfer-Encoding`.
- Spec 010 T034 planned an analysis corpus for it in `tools/java-parity/analysis-corpus/`;
  it was not built.
- Bytes cannot be the rule here, for three reasons. Java's tie order changes between runs
  (hash-set order). The Node service's floating point differs from Java's in the last
  bits. And the fixes change numbers on purpose.

**Chosen.**

- A new harness in `tools/analysis-gateway/replay/`, beside the gateway's tests, as the
  owner asked. The gateway is the one thing in front of both services.
- It takes from `parity.ts`:
  - the `node:http` client;
  - a report that carries digests and verdicts, never bodies;
  - `--redact` for tokens.
- It replaces spec 010 T034's corpus. T034's text is amended to point here when this
  spec's corpus lands (T006).
- The trial's comparator (`compare.ts`, about 300 lines) is the starting design. It is
  rewritten to the repository's rules and typed; it is not copied as it is.

**Rejected.**

- Extending `parity.ts` with structured rules. Its contract is "identical bytes or a named
  normaliser", and the content-service work depends on that staying simple.

## R2. The comparison rules

**Measured.**

- Two runs of the same Java build differ only in the order of tied pathways and in `llp`
  for two pathways (R-HSA-2173793, R-HSA-199977).
- The current Java against beta's live service: every field equal, all 396 p-values and
  FDRs bit-equal (demo input).
- Correct tails in Node and on the JVM each land within 2.5e-13 of golden (p-values) and
  1.7e-13 (FDRs). They are bit-equal to each other on only about half the values.

**Chosen.**

| What                                                                                                                                                                                                                                                                     | Rule                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status, content type, the not-found count and list, `pathwaysFound`, the pathway set (by stable id), every pathway's counts, `name`, `species`, `inDisease`, `dbId`, `resourceSummary`, `speciesSummary`, CSV header and rows, token-operation answers' non-float fields | Equal                                                                                                                                                                                                |
| Entity and reaction ratios                                                                                                                                                                                                                                               | Bit-equal (both read them from the same release's data)                                                                                                                                              |
| p-values and FDRs                                                                                                                                                                                                                                                        | Against golden: within 1e-10 relative, ignoring pairs where both are below 1e-300. Between the two sides: reported (share bit-equal, share within 1e-12, maximum), not a gate                        |
| 0.05                                                                                                                                                                                                                                                                     | Any pathway on different sides of 0.05 from golden fails. Between the two sides, every crossing is reported                                                                                          |
| Expression values (`exp` averages)                                                                                                                                                                                                                                       | Within 1e-12 relative between the sides (an average of the same doubles in a possibly different order)                                                                                               |
| Order of pathways                                                                                                                                                                                                                                                        | Two pathways both sides order strictly (their p-values differ on each side, or one has none) are in the same order on both; a pair tied on either side is not judged. Strict order: information only |
| `llp`                                                                                                                                                                                                                                                                    | Against the rule "llp if any route is", from the release's hierarchy, not against the other side                                                                                                     |
| The token                                                                                                                                                                                                                                                                | Not compared (each side mints its own); both sides carry one or neither, and its format is checked: Base64, URL-encoded once                                                                         |
| `summary.server`                                                                                                                                                                                                                                                         | Information only: analysis-service writes the host the request named (`AnalysisHelper.getServerName`), which differs between two deployments for no fault of either                                  |
| `result.json.gz`                                                                                                                                                                                                                                                         | Decompressed, then compared as the token's answer                                                                                                                                                    |
| Number text                                                                                                                                                                                                                                                              | Compared as values. Whether each side writes Java's notation is a separate check on the Node service (R6)                                                                                            |

- **Tolerance.** The gate is 1e-10. It is far above the measured 2.5e-13, and far below
  anything a reader sees, since the site shows p-values to 2–3 significant digits. The
  maximum is still reported, so a drift towards the gate is visible before it fails.
- **Lists.** Java fills some lists by iterating a hash set, so their order means
  nothing, and a Node service cannot reproduce it. A pathway's found `entities` and
  `interactors`, an identifier's `mapsTo`, and the CSVs' `;`-joined lists (submitted
  entities found, mapped entities, found reaction identifiers, entities hit by an
  interactor, interacts with) compare as multisets, duplicates counted. Every other list
  keeps its order: `notFound` (input order), `warnings`, and expression `columnNames` and
  `exp` (column order). Pathways, reactions and per-resource statistics are matched by id.
- **The CSVs' p-values and FDRs** are numbers on both sides or empty on both, and their
  values go through the same float rules as the JSON's (against golden, and between the
  sides).
- **Nothing compared.** A case whose answers hold no pathway (or a CSV with no row, or
  no golden rows for the case) has compared nothing, and exits 2, not 0.
- **Exit codes**, as `parity.ts`: 0 pass, 1 differences, 2 errors or nothing compared,
  3 usage.

**Rejected.**

- Comparing the Node service's p-values with the fixed Java's at a tolerance. Java's
  p-values are themselves only within 2.5e-13 of the truth. Golden is the one reference.

## R3. Golden statistics

**Measured.**

- The baseline computed golden p-values as direct binomial sums in 60-digit decimal
  arithmetic, from the exact double ratio. It summed each side of the mode directly, or
  as one minus the other, which never cancels at 60 digits.
- R's `pbinom(k-1, n, p, lower.tail = FALSE)` agreed to 4.7e-14 relative on all 9,422
  rows (R's double-precision accuracy), and `p.adjust(p, "BH")` to 2.6e-16.

**Chosen.**

- **The generator.** `golden.ts`, in TypeScript, as the repository's rule for new code
  under `tools/` requires. It uses fixed-point `BigInt` arithmetic at 80 decimal digits,
  with the same summation as the baseline. Each term comes from the one before:
  `t(j+1) = t(j) · (n−j)/(j+1) · p/(1−p)`. The ratio is taken from its exact double
  value.
- **FDR.** BH per resource group, one entry per pathway, in exact arithmetic, then
  rounded. analysis-core keeps three BH lists (per resource, combined, and combined over
  importable pathways only; `HierarchiesData`), so golden has all three, and the
  importable-only FDRs are compared like the others.
- **The R cross-check.** `golden.ts --check-with-r` runs R in a container with no
  network. The R code is a string inside the TypeScript, so there is no `.R` file under
  `tools/`. It fails when any row differs by more than 1e-12 relative. It runs once per
  regeneration (a release's new data), not on every replay.
- **Where n, p and k come from.**
  - k is the answer's found count, entities and interactors together where interactors
    are on (fix c).
  - p is the answer's ratio.
  - n, the sample size, is not in the answer. The harness derives it from the found
    mapping download and the not-found count: distinct main identifiers of the resource,
    or of all resources, plus the not-found count.
  - This derivation is an inference, so it is checked before it is trusted
    (constitution I). The exporter's `dump` mode (R7) prints analysis-core's own n, p and
    k per pathway. The derivation must equal it on every row of the site's examples,
    with interactors off and on, projection off, other species, species comparison and
    expression data.
  - The trial's dump gave a wrong n with interactors on. `dump` is fixed for that first,
    and checked against a hand-counted fixture, before it is used as the reference.
- **Golden files** are committed per release beside the corpus (`golden/<release>.tsv`),
  so a replay needs no high-precision run.

**Rejected.**

- Python's `decimal` or mpmath under `tools/`: not TypeScript.
- Taking n from either service's debug output at replay time: that would make the
  instrument depend on the thing measured.

## R4. The Java fixes, and their order

**Found** (analysis-core at the commit deployed today, `74e3ffe`).

| Defect                      | Where                                                                                                                                                        | Effect measured                                                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) BH integer division     | `HierarchiesData`: `pValue * (size / (i + 1))`                                                                                                               | Alone: 395, 1,551 and 2,536 FDRs change (demo, microarray, tissue); 12, 14 and 0 cross 0.05                                                   |
| (b) one BH entry per route  | The list is built from `HashSet<PathwayNode>`; `PathwayNode` has no `equals`/`hashCode`                                                                      | On top of (a): up to 6.25% relative; 0, 2 and 1 cross                                                                                         |
| (c) aggregating counter     | `PathwayNodeData.setAggregatingCounterStatistics` passes `counter.foundEntities` where it computed `found`                                                   | Interactors on, demo: 410 of 924 p-values change, 88 cross 0.05; none with interactors off                                                    |
| (d) `llp` by hash-set order | A pathway on several routes takes the `llp` of whichever route a `HashSet` yields                                                                            | Flips between runs for 2 of 2,903 human pathways                                                                                              |
| (e) pool locking            | `HierarchiesDataContainer.take()`: the check and the take need one lock                                                                                      | Analyses at once can each get a copy only with the fix                                                                                        |
| The tail                    | `MathUtilities`: `1.0 - Binomial(n, p).cdf(k - 1)` with Colt                                                                                                 | 209 of 4,513 p-values more than 10% wrong, all below 3.7e-11; no 0.05 crossing                                                                |
| The hierarchy copy          | Every analysis clones a `HierarchiesData` (pool of 5, refilled only when idle)                                                                               | 606 ms median per copy. Per-analysis arrays alone: tissue 1,303 → 228 ms alone, 6,791 → 593 ms at 8 at once (no stored result)                |
| Entity rows                 | `EntityNode` getters copy a set on every call; the UniProt pattern is compiled per lookup                                                                    | With the arrays: 228 → 115 ms alone, 593 → 360 ms at 8 at once (the pattern about 6 ms of it); throughput at 8 about 16 times the full path's |
| Result reuse                | `AnalysisHelper.analyse` gives back the token of an identical input (an MD5 of the input text, with projection and interactors); species comparison likewise | A repeated benchmark input measures a file read, not an analysis                                                                              |

**Chosen.**

- **Order of the analysis-core pull requests**, one open at a time:
  1. the first real tests, plus (a);
  2. (b);
  3. (c);
  4. (d);
  5. (e);
  6. the tail;
  7. entity rows and the pattern;
  8. no hierarchy copy;
  9. a release, off the critical path (below).
- **Why this order.** The small fixes go first, so a late or rejected design pull request
  still leaves a fixed Java. (e) is fixed on its own even though no-copy removes the pool:
  if no-copy does not land, the pool stays and must be safe.
- **The tail.** Commons Statistics' `BinomialDistribution(n, p).survivalProbability(k - 1)`.
  The survival function is P(X > x), so P(X ≥ k) takes `k - 1`. The Kotlin trial's
  off-by-one mutant (`k`) put 119 p-values across 0.05. Edge rules are kept: ratio 1, and
  k = 0.
- **The `llp` rule.** A pathway is `llp` if any of its routes is.
- **The tie-break.** Equal p-values are ordered by database id, in both services. Java's
  sort is stable over a hash-set order today, so any fixed order is an improvement.
- **analysis-service.** Two pull requests:
  - use the fixed analysis-core;
  - the error and fetch rules. Token errors already follow `TokenUtils.getFromToken`:
    410 for a missing result whose token is dated within 7 days
    (`Tokenizer.shouldBeAlive`), 404 otherwise; only a token that cannot be decoded can
    reach a 500, and becomes a 400. URL submissions get the Node service's fetch limits
    (http and https only, public addresses, a size limit, a timeout, a test-only
    allowlist): a host's 4xx is 400, its failure or 5xx 502, no answer in time 504.

  With these, both services can be held to one harness.

- **Production keeps today's build** until Release100.
- **Builds from source, at pinned commits.** analysis-core's `main` is `3.6.0-SNAPSHOT`
  on a `-SNAPSHOT` parent and graph-core, so a release of it needs those released first.
  So the candidate, the data builder and biomodels-mapper are built from source at
  pinned merged commits, as spec 010 T036 builds today's. A published release follows
  when its dependencies allow, off the critical path.
- **The builder is pinned too.** reactome/release-biomodels builds `analysis.bin` from
  analysis-core's default branch and its `latest` image. Release100's run is pinned to
  the commit the candidate was measured with.
- **`analysis.bin` compatibility.** A fixture test in analysis-core: the fixed classes
  read a file written by `74e3ffe` and write the same bytes for it.
- **Fixes not merged by 29 Jan 2027.** Agreed at T001. Proposed: the Java candidate is
  built from the reviewed heads of the pull requests still open (an approving review,
  checks green), and Release100 ships only what has merged by 24 Feb 2027. If (a) and
  (b) themselves are not merged by then, Release100 ships today's Java and #1492 waits.

**Rejected.**

- Porting the Kotlin trial's conversion. The owner chose Java for now.
- One large "fix #1492" pull request: it cannot show each fix failing first, and cannot be
  reverted in part.

## R5. The p-value in Node

**Measured.**

- `@stdlib/math-base-special-betainc` 0.2.3 with the upper flag (I_p(k, n−k+1)) lands
  within 2.5e-13 of golden on all rows.
- It pulls 221 packages (25 MB) for one function.
- jStat sums probability terms and is unfit for tails.

**Chosen.**

- stdlib's `betainc`, pinned in the lockfile, installed with `--ignore-scripts` in the
  image, and audited once when added. Dependabot keeps it current, as every other
  dependency.
- BH in the service's own code, one entry per pathway, in the same steps as the fixed
  Java, so equal p-values give bit-equal FDRs.

**Rejected.**

- Writing the incomplete beta by hand: that is where subtle errors hide.
- Vendoring the function: it would stop updates. It stays the fallback if the audit finds
  a problem.

## R6. How the Node service is built

**Measured (Node trial, the slice).**

- A flat file of 33 typed-array sections (64 MiB, human only, no interactors) loaded into
  one `SharedArrayBuffer` in 0.4 s.
- A fixed pool of 4 worker threads shared it. Each analysis used per-analysis arrays with
  epoch stamps.
- RSS was 279 MiB after load and peaked at 0.6–1.0 GiB.
- Tissue took 56/67 ms (p50/p95) alone and 131/161 ms at 8 at once.
- The trial did not build the stored result that 18 operations read.
- Java's answer quirks it had to match:
  - `resourceSummary` in HashMap bucket order before a stable sort;
  - `String.trim`, `split` dropping trailing empties, `MessageFormat` grouping
    ("Line 1,204"), `Double.valueOf`'s grammar;
  - `TextDecoder` refusing shared views.

**Chosen.**

- **Layout.** `tools/analysis-node/` is laid out as content-node is (spec 014). One module
  per family:
  - identifiers;
  - mapping;
  - import;
  - species;
  - token;
  - download;
  - database.

  Shared modules sit beneath them, assembled by a registry. A boundaries test holds the
  layers.

- **Concurrency.** A fixed pool of 4 workers, the gateway's `ANALYSIS_LIMIT`. An analysis
  never runs on the event loop.
- **Stored results.**
  - A result is written once per token in the service's own compact form: the per-pathway
    arrays, the found identifiers and the not-found list.
  - Token and download operations read it, then filter, sort and page.
  - The token's format is analysis-core's `Tokenizer`'s, so content-node's
    `analysis-token.ts` reads both, and its 7-day rule gives 410 or 404 as Java's does.
  - An identical input (the same text, projection and interactors setting) gets the
    earlier token back while its result is held, as Java does.
  - The results folder is bounded in size, the least recently used going first, as
    Java's (`LruFolderContentChecker`). Each service starts Release100 with an empty
    folder.
- **Text Java writes.**
  - Numbers: JDK 11's `Double.toString`, through content-node's `javaDouble`. This is
    required, so number notation is not a declared difference; only the last digits of
    a value can differ.
  - HashMap order: `JavaHashMap`.
  - Field order: what Jackson writes with `non_null`.
  - These helpers move out of content-node into `tools/java-compat/`, a shared module
    that both images include and that joins `tools/load.spec.ts`'s `SERVICES`. The move
    is checked with `scripts/check-move.mjs`. It goes to `main` (no behaviour changes)
    and reaches `v100` by merge.
- **Outside fetches** (`/identifiers/url`, `/mapping/url`, `/import/url`), the same in
  both services:
  - http and https only;
  - public addresses only, except hosts named in a test-only allowlist setting, empty
    by default, which the harness uses for its loopback fixture server;
  - a size limit and a timeout;
  - a host's 4xx is 400 (the caller's address is wrong); its failure or 5xx is 502; no
    answer in time is 504.

  Each rule is a row in the declared differences, described by what it does.

- **Health.** `/health` reports the release, the data file's format version and checksum,
  and readiness. The service refuses to start on a mismatched file.

**Rejected.**

- **Recomputing a result from its stored input** on every token read. An analysis takes
  5–60 ms in Node, so it is tempting. But `/import/` results have no input to recompute
  from, and a token would silently change meaning if the data file were replaced
  mid-release.
- **One process per concurrent analysis:** it multiplies the data in memory.

## R7. The data file and the release step

**Measured.**

- The trial's exporter read `analysis_v99.bin` with analysis-core's own classes (a class
  in its `data` package, to reach the package-private loader). It wrote the flat file in
  36 s, with a 3.1 GiB peak.
- It checked that every route of a multi-route pathway carries the same counters: 0
  mismatches over 75 pathways. That is what lets one row per pathway replace Java's
  per-route nodes.
- Not measured: the size with every species, projection off and interactors.

**Chosen.**

- **Where it lives.** `deploy/analysis-export/`, a Maven project and image in this
  repository, beside `deploy/java-library/convert-tokens`, its precedent. It is compiled
  against analysis-core built from source at a pinned commit: `74e3ffe` for release
  99's file, and the commit pinned for Release100's builder after that.
- **What it writes.** A format described in [contracts/data-file.md](contracts/data-file.md):
  - a magic number and a format version;
  - the release number;
  - a section table;
  - a SHA-256 checksum over the sections.
- **Its checks.** The multi-route consistency check, and counts against the loaded data.
  The `dump` mode for R3 is in the same tool.
- **The release step.**
  - One containerised step after `analysis.bin` is written, in reactome/release-biomodels,
    which builds `analysis.bin` today. The release pipelines are bash glue around
    images.
  - The file goes beside `analysis.bin`, and moves with it to each server, as the
    release's other data files do.
  - Until the decision, the step runs at Release100's dry runs and on beta's candidate
    slot. After a Java decision, it is removed.
  - If the exporter refuses Release100's own data (a check fails), Release100 ships the
    fixed Java.

**Rejected.**

- A TypeScript builder straight from the graph, extending content-node's
  `analysis-sizes.ts`. It would retire the JVM builder, but it is a second parity project:
  the radix-tree identifier map, isoform expansion, PSI-MOD, orthology projection and
  interactors. Later, if Node wins.
- Adding the exporter to analysis-core: the Node work would wait on analysis-core's
  reviews.

## R8. biomodels-mapper and the data builder, in each outcome

**Found.**

- biomodels-mapper loads `analysis.bin` with analysis-core (3.4.9 today) and runs the
  enrichment analysis in its own process during the release.
- The data builder is analysis-core reading the graph through graph-core.
- Both are JVM, and neither is the AnalysisService.

**Chosen.**

| Outcome   | The data builder                                               | biomodels-mapper                                                                                             | analysis-core                                                                          | analysis-service                                                                                     |
| --------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Java wins | Unchanged; writes `analysis.bin`; the exporter step is removed | Moves to the fixed analysis-core for Release100 (its mappings change as the fixes say; counted and declared) | Maintained; the fixed version ships                                                    | The fixed service ships; the Node service is taken out of `v100`'s routes and compose                |
| Node wins | Unchanged for Release100; the exporter step follows it         | Moves to the fixed analysis-core for Release100, in process as today                                         | Kept as a library for the builder and biomodels-mapper; not archived while they use it | Kept runnable as the fallback for Release100 (not routed); archived afterwards, as the owner decides |

- In both outcomes, biomodels-mapper takes the fixed analysis-core, so its results move
  once, at Release100, with the service's.
- Moving biomodels-mapper to the service's HTTP API, or porting the builder, is a later
  spec, only if Node wins.

## R9. The comparison criteria (fixed before measuring)

Both services run in beta's candidate slot:

- its own compose project, from a `v100` checkout of its own; beta itself stays on
  `main`;
- the same release's data;
- the same container memory limit (4 GiB);
- each behind its own gateway instance, with the same limits;
- measured alternately in the same window (the trials saw 30–70% swings on a shared
  host);
- all through HTTP on loopback;
- runtime settings fixed at T001 and unchanged while measuring. Proposed: the JVM as the
  trials ran it (`-Xmx3g`, G1, JDK 11); Node 24 with 4 workers and default heap limits;
- each analysis a distinct input, made so by a header line naming the run (the input's
  MD5 then differs, and the statistics do not; the bench shows it by comparing the
  answers with and without the line, token and sample name aside). A second request for
  each input is timed separately, as "given back".
- the gateway admits 4 analyses at a time, so runs at 8 at once go to each service
  directly, beside them; runs at 1 and 4 go through the gateway.

| #   | Criterion             | Instrument                                                                                                                                                                                                                                                                   | Gate or information                   |
| --- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| C1  | Correctness           | The harness against golden on the whole corpus: pass or fail, maximum relative difference, crossings                                                                                                                                                                         | **Gate**: a service that fails is out |
| C2  | Parity of operations  | The harness, per operation: passes on all 39 (the report through pdf-export)                                                                                                                                                                                                 | **Gate** for Node by the cutoff (R10) |
| C3  | Memory                | cgroup `memory.stat` (anonymous and file-backed apart) after load and sampled over the load run, and `memory.peak`                                                                                                                                                           | Information                           |
| C4  | Load time             | From container start to the first successful analysis, three cold starts, median                                                                                                                                                                                             | Information                           |
| C5  | Latency               | `bench.ts`: the three site examples, one species comparison and one expression input, computed and given back; token reads (filter, page, found/all) and downloads (pathways CSV, `result.json.gz`); p50 and p95 alone (20 runs) and at 4 and 8 at once (10 each per client) | Information                           |
| C6  | Throughput under load | Analyses completed in 60 s at 8 clients; any 5xx counted                                                                                                                                                                                                                     | Information (any 500 is a finding)    |
| C7  | Operational fit       | A checklist: health and readiness, image size, release steps needed, restart time, logs, what a release changes, who can maintain it                                                                                                                                         | Information                           |
| C8  | Code and tests        | Non-blank, non-comment lines of source and of tests, each service counted both as the diff this spec made and as the whole service; mutants caught out of those tried                                                                                                        | Information                           |
| C9  | Effort                | Hours recorded per task, and the pull requests' count and review rounds                                                                                                                                                                                                      | Information                           |

**The write-up**, `specs/040-analysis-service/decision.md`:

- each criterion's two values, and the instrument that measured them;
- what each value would need to change the reading;
- the evidence's lean, marked as opinion.

**Thresholds and the default** (proposed; agreed or changed at T001, before
measuring). The trials already give the order of magnitude, so a threshold can be set
now:

| Criterion | Node meets it when                                                           |
| --------- | ---------------------------------------------------------------------------- |
| C3        | Peak memory no more than the fixed Java's                                    |
| C4        | Load to first analysis no longer than the fixed Java's                       |
| C5        | p95 at 8 at once no more than the fixed Java's, for analyses and token reads |
| C6        | No 5xx other than the gateway's 503                                          |

If both pass the gates, the default outcome is Node when it meets every threshold, and
the fixed Java otherwise. The owner may decide against the default, with the reason
recorded. C7–C9 inform that choice; they set no default.

## R10. Dates and the cutoff

Today is 23 Dec 2026. Release100's pipelines start about late February 2027, and the
release is about mid-March.

| Date        | What                                                                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 8 Jan 2027  | The owner agrees R9's criteria and these dates (T001)                                                                                                                                |
| 15 Jan 2027 | The harness and golden in the repository                                                                                                                                             |
| 29 Jan 2027 | The fixed Java merged. Anything not merged by then follows the rule agreed at T001 (R4)                                                                                              |
| 12 Feb 2027 | **Cutoff.** The Node service passes C1 and C2 (on release 99's data, and on Release100's once it exists), or Release100 ships the fixed Java. This needs no decision; it is recorded |
| 19 Feb 2027 | The write-up                                                                                                                                                                         |
| 24 Feb 2027 | The decision recorded and applied on `v100`, before the pipelines start                                                                                                              |

**Why 12 Feb.** It leaves a week to measure and write up, and a few days to decide and
apply the decision on `v100`, before the pipelines. The content service's port, the
closest precedent, took about three months for 98 operations. Seven weeks with the
holidays in between is tight for 39 operations plus a data file. The cutoff is what keeps
that risk off the release.

## R11. Routing, the candidate slot, and the fallback

**Chosen.**

- **The candidate slot.** Beta runs the fixed Java and the Node service as two compose
  services, each with its own gateway instance, on loopback only. They are a compose
  project of their own, from a `v100` checkout of their own; beta's site stays on
  `main`. There is no public
  route before the decision: the harness and the benchmark reach them on the host, and
  today's `/AnalysisService/` on beta is unchanged. Today's Java is measured first, with
  the same benchmark, as a third reference: the write-up shows each candidate against
  what runs now. If beta's memory is short, today's Java is then stopped while the
  candidates are measured (the owner agreed, 23 Dec 2026), not either candidate.
- **The no-fallback rule** (as content-node): a route is answered by one service, or
  fails visibly. Nothing falls back per request.
- **The report on the candidate.** The gateway makes a report only for a reader with
  the site's human pass. The candidate's gateways get a candidate-only secret, and the
  harness signs its own pass with it.
- **After the decision**, on `v100`:
  - nginx and the dev proxy send `/AnalysisService/` to the chosen service's gateway, and
    `deploy/nginx/routes.spec.ts` holds it;
  - pdf-export's, content-node's and the render service's address for the analysis
    service is the chosen one.
- **Images and deployment.** The images workflow publishes from `main` only. `v100`'s
  images are built and published by commit, without moving any `main` tag and without
  merging `v100` into `main` early. `deploy/release/deploy-release.sh` gains the chosen
  service's image, the flat file as release data, and their rollback keys.
- **Production.** Production's AnalysisService today is not run from this repository's
  images. The cutover at Release100 starts the chosen service from them, with a rollback
  to today's Java kept ready.
- **Fallback.**
  - If Node wins, the fixed Java image stays in compose under a profile, not started.
    Switching to it changes four addresses: the gateway's `ANALYSIS_UPSTREAM`,
    content-node's, pdf-export's and the render service's. A fallback smoke check in the
    release checks runs one analysis and one report through the fallback. Tokens minted
    by Node are lost on a switch; this is a declared difference.
  - If Java wins, the Node service is removed from `v100`'s compose and routes. Its code
    stays in history. Deleting it from the tree is the owner's call in the decision.
- **Callers are unchanged** in either outcome: the site, reactome2py, ReactomeGSA, the
  render service, pdf-export and content-node (SC-007).

## Open questions (for the owner; none blocks the start)

1. **analysis-service's base.** The deployed AnalysisService is built from an open pull
   request's branch (spec 010 R1: `feature/batik-upgrade`, analysis-service #25), not
   from `main`. The fixed Java goes to `main`. Should #25 be merged first, so that
   `main` is what runs, or should the fixed Java leave out its changes?
2. **Answered 23 Dec 2026: yes**, after today's Java is measured as a third reference.
   **The candidate slot's memory.** Is it acceptable to stop today's Java on beta while
   the two candidates are measured, if beta cannot hold three analysis services at once?
3. **Answered 23 Dec 2026: yes**, T024 is required for the comparison.
   **A flat data file for Java.** The owner asked for "optionally a compact data file" on
   the Java side. The plan leaves Java on Kryo for Release100 (memory then stays at about
   1.7 GiB of heap), and lists the Java reader as an optional task. Should it be required
   for a fair memory comparison? Without it, C3 compares two data designs as much as two
   languages, and the write-up must say so.
