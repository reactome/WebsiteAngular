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

| What                                                                                                                                                                                                                                                                     | Rule                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status, content type, the not-found count and list, `pathwaysFound`, the pathway set (by stable id), every pathway's counts, `name`, `species`, `inDisease`, `dbId`, `resourceSummary`, `speciesSummary`, CSV header and rows, token-operation answers' non-float fields | Equal                                                                                                                                                                                                                                                                                                                                           |
| Entity and reaction ratios                                                                                                                                                                                                                                               | Bit-equal (both read them from the same release's data)                                                                                                                                                                                                                                                                                         |
| p-values and FDRs                                                                                                                                                                                                                                                        | Against golden: within 1e-10 relative, ignoring pairs where both are below 1e-300. Between the two sides: reported (share bit-equal, share within 1e-12, maximum), not a gate                                                                                                                                                                   |
| 0.05                                                                                                                                                                                                                                                                     | Any pathway on different sides of 0.05 from golden fails. Between the two sides, every crossing is reported                                                                                                                                                                                                                                     |
| Expression values (`exp` averages)                                                                                                                                                                                                                                       | Within 1e-12 relative between the sides (an average of the same doubles in a possibly different order)                                                                                                                                                                                                                                          |
| Order of pathways                                                                                                                                                                                                                                                        | Two pathways both sides order strictly (their p-values differ on each side, or one has none) are in the same order on both; a pair tied on either side is not judged, nor a pair with no p-value on either (a token read for a resource that is not one: Java sorts by TOTAL's, which the answer does not show). Strict order: information only |
| `llp`                                                                                                                                                                                                                                                                    | Against the rule "llp if any route is", from the release's hierarchy, not against the other side. A pathway without `llp` is a difference, but in the species filter's answer, which gives none (T008)                                                                                                                                          |
| The token                                                                                                                                                                                                                                                                | Not compared (each side mints its own); both sides carry one or neither, and its format is checked: Base64, URL-encoded once. A repeated submission gets that side's first token back                                                                                                                                                           |
| `summary.server`                                                                                                                                                                                                                                                         | Information only: analysis-service writes the host the request named (`AnalysisHelper.getServerName`), which differs between two deployments for no fault of either                                                                                                                                                                             |
| `timestamp` (Spring's error envelope)                                                                                                                                                                                                                                    | Present on both sides or neither; its value is when the answer was written, never compared                                                                                                                                                                                                                                                      |
| `result.json.gz`                                                                                                                                                                                                                                                         | Decompressed, then compared as the token's answer                                                                                                                                                                                                                                                                                               |
| Number text                                                                                                                                                                                                                                                              | Compared as values. Whether each side writes Java's notation is a separate check on the Node service (R6)                                                                                                                                                                                                                                       |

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
- **Nothing compared.** What is counted is the leaves the two answers hold that a rule
  judges (every field with a value, not an empty list or object or a bare `null`; not
  `llp` or the server), a CSV's rows, or the golden values judged. Differences come
  before it: any difference exits 1. Only a case with no difference and
  nothing counted, both sides holding nothing (`{}` against `{}`, a header-only CSV, an
  answer with no statistics against golden), exits 2, not 0. A mapping answer, a
  `database` answer and an all-not-found answer hold their identifiers and counts, and
  are judged like any other. An answer with no body on both sides (Spring's 406 has
  none) is its status and content type: compared when the two agree, counted as one
  compared; a body on one side only, or another status, is a difference (amended 25 Dec
  2026, T005b: `database-not-acceptable` could otherwise never be compared). A body on
  both sides is judged by its body, whatever the status. A golden file with no row, or none for the case named, is
  an error (exit 2). So every corpus case whose answers carry statistics downloads what
  golden's rows are derived from (its `result.json` and `entities/found/TOTAL`, R3), or
  is an imported one (below), and a spec runs the whole corpus against golden built from
  its own rows. A run with golden also judges `llp` (`--routes`): `--golden` without it
  is usage.
- **Golden and follow-ups.** Golden is keyed by case, so a follow-up's answer is judged
  for its shape, and the shape comes from the case's own request parameters, never
  chosen by hand: a follow-up asking for everything is never judged as a subset.
  - A subset answer (a page, one `resource`) is judged only on the rows it holds, and
    golden's other rows are not reported; a full answer reports every golden row it
    lacks. Which pathways a page holds is judged between the two services (the pathway
    set, by exactFields), not against golden.
  - A `pValue=X` filter: every golden row with a p-value below X·(1 − tolerance) must be
    in the answer, and every answer row's p-value must be at most X·(1 + tolerance).
  - An `importableOnly` follow-up's `TOTAL` is judged against golden's
    `TOTAL-importable` list. No answer names `TOTAL-importable` itself, and one that
    does is refused. No answer gives that list's n, p and k either (R3), so its rows
    come from T007's `dump`: the replay adds them to rows.tsv (`--dump`), and golden
    built from it judges each `importableOnly` answer (T007; until then the replay
    listed each as "not judged").
  - **Imported results are not judged against golden.** An imported result's p-values
    and FDRs are the file's: the service stores them and gives them back, computing
    nothing, since an import has no input to compute from (R6, "Rejected"). A GSA
    type's (`GSA_REGULATION`, `GSA_STATISTICS`, `GSVA`) come from another test entirely,
    which a binomial golden does not describe; an `OVERREPRESENTATION` file's were
    computed by whatever service wrote the file. Either way golden would judge the
    file, not the service. Such a case is marked `"golden": "imported"`, which only an
    `import` case submitted to an `/import/` operation may carry: it is judged between
    the sides by the other rules, gets no golden row, and is listed in its case as not
    judged. That each side gives the file's statistics back unchanged is
    T039's to show.
  - **Golden that judged nothing.** A not-judged answer is listed and is not a failure
    on its own, but a run with golden in which golden judged no statistic at all exits
    2, as nothing compared does. The golden file is read whole, and checked, before
    anything is sent: a malformed one is an error (exit 2).
  - `compare.ts`'s `Shape`, and on its command line `--subset`, `--p-value X` and
    `--importable-only`.
- **Exit codes**, as `parity.ts`: an error exits 2 whatever else; otherwise any difference
  exits 1; otherwise nothing compared exits 2; otherwise 0; 3 usage.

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
- **FDR.** BH per resource group and species' hierarchy, one entry per pathway, in exact
  arithmetic, then rounded. analysis-core keeps three BH lists (per resource, combined,
  and combined over importable pathways only; `HierarchiesData`), so golden has all
  three. The importable-only rows judge the `importableOnly` follow-ups, whose `TOTAL` is
  that list (R2, "Golden and follow-ups").
  - **Per species' hierarchy** (corrected 30 Dec 2026, #1553): `setResultStatistics`
    builds all three lists once per species' hierarchy (`HierarchiesData.java` lines
    66–139 at `74e3ffe`, unchanged by analysis-core #15). Golden pooled every species of a
    case and resource until then, which #1552's review found. A pathway's hierarchy is
    its stable id's species code (`R-MMU-…`): the dump's `stats.tsv` has no species
    column, and none is needed. A pathway's place comes from its species' top-level
    pathways and their `hasEvent` children (`HierarchyBuilder`), so it lies in another
    species' hierarchy only if a pathway has a child of another species. Release 99's
    `ReactomePathwaysRelation.txt` has no such edge among its 23,870, and
    `ReactomePathways.txt`'s 23,760 pathways (the flat file's count, T027) pair each of
    16 species codes with one species and each species with one code. The flat exporter
    refuses a pathway whose routes lie in two species' hierarchies, and wrote release
    99's file. T027's 79 "in another species' hierarchy" are entities (a viral protein
    in a human pathway), not pathways. golden.ts refuses a row whose stId is not
    `R-XXX-<digits>`. A later release is held to the rule when golden is built with
    `--routes` (the dump's `routes.tsv`): every route of every row's pathway must start
    at a top-level pathway of the pathway's own species code, and every row's pathway
    must have a route, or nothing is written (#1553's review; T009a builds `100.tsv` so).
  - **Java's edge rules** (`MathUtilities.calculatePValue`, kept by the fixed Java; R4,
    "The tail"): a ratio of 1 is a p-value of 0, and k = 0 is taken as k = 1. Golden gave
    the tail (1 for both) until the same correction. No row of 99.tsv has either.
- **The R cross-check.** `golden.ts --check-with-r` runs R in a container with no
  network. The R code is a string inside the TypeScript, so there is no `.R` file under
  `tools/`. It fails when any row differs by more than 1e-12 relative. It runs once per
  regeneration (a release's new data), not on every replay, and on every committed
  golden file in Tests' R job (`golden.spec.ts`, since #1553's review: 99.tsv's 110,059
  rows take about 2 s).
- **Where n, p and k come from** (amended 25 Dec 2026, T007): from the release's `dump`
  (R7, `deploy/analysis-export`), analysis-core at the pinned commit (today `74e3ffe`;
  the fixed Java's golden uses T018's commit) run offline, with no network, against the
  release's `analysis.bin`. Its rows are committed with golden per release. Why: T007
  measured that n cannot always be derived from Java's answers (below), and the dump's
  n is analysis-core's own, every row checked against analysis-core's p-value.
  - k is the found count, entities and interactors together where interactors are on
    (fix c), and p the ratio, `interactorsRatio` where interactors are on (what
    analysis-core passes then, `PathwayNodeData.setResultStatistics`), else
    `entitiesRatio`. Each answer's k and ratio must equal golden's row exactly; its
    p-values and FDRs are judged by the tolerance, as before (R2).
  - n is analysis-core's sample (`EnrichmentAnalysis.analyse`'s `newSample`): each main
    identifier found, and, where interactors are on, each interactor found, under the
    resource of what it interacts with, plus the not-found count. The trial's dump left
    the interactors out; T007's counts them, is checked against a release built in its
    test and counted by hand, and refuses any row whose Colt p-value from its (n, p, the k
    analysis-core passed) is not bit-equal to analysis-core's own.
  - The importable-only list (`TOTAL-importable`) has n, p and k of its own, which no
    answer gives enough to derive; the dump prints them like the rest.
  - **The derivation from an answer stays, as a cross-check** on every row it can
    derive, which must agree: n from the found mapping download (distinct (resource, id)
    main identifiers, a resource's own download or else `TOTAL`'s rows naming it, a case
    holding both checking that they agree), with interactors on together with what the
    stored result's pathways found through an interactor (the interaction's `id` under
    each `interactsWith` resource), plus the not-found count; p and k from the stored
    result as above. Two kinds of row are not derivable, each measured, not assumed (the
    replay takes each only when it is exactly that, and reports them by reason):
    - a pathway found through an interactor alone: `result.json` leaves out every
      pathway with no entity found (`ExternalAnalysisResult`), so it has no row;
    - a row whose n is short by exactly the identifiers result.json shows nowhere:
      main identifiers found in no hit pathway, which the found mapping download
      (`AnalysisStoredResult.getFoundEntitiesMap`, over the hit pathways) leaves out;
      the dump lists them (`unplaced.tsv`), and none may be in a download.
  - **Measured on T005a's image, release 99, the corpus (25 Dec 2026):** of 73,034 rows
    an answer could cross-check, 55,312 agree; 5,680 are pathways found through an
    interactor alone (six interactor cases), and 12,042 rows of three ChEBI examples
    are short by the same eight main identifiers found in no hit pathway. Nothing else
    differs (T007's record in tasks.md).
- **Golden files** are committed per release in the corpus
  (`tools/analysis-gateway/replay/corpus/golden/<release>.tsv`),
  so a replay needs no high-precision run.

**Rejected.**

- Python's `decimal` or mpmath under `tools/`: not TypeScript.
- Taking n from either service's debug output at replay time: that would make the
  instrument depend on the thing measured. The release's `dump` is not that: it is
  analysis-core at a pinned commit, run offline against the release's file once per
  release, and committed with golden; the same code path the service uses, but not the
  service under test, whose answers are judged against it.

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

**#1492 over the whole corpus** (T008, 25 Dec 2026): today's Java (T005a's image, and
beta's service alike) against `corpus/golden/99.tsv`, every case with statistics but the
fixed rules' (40 cases; golden 110,059 rows). Counted once per case, pathway and list
(per resource, `TOTAL`, `TOTAL-importable`), however many answers repeat it:

- **FDRs:** 71,409 differ from golden by more than 1e-10, in all 40 cases; 65,468 below
  golden (the integer division rounds `size / (i + 1)` down), 5,941 above. 1,267 cross
  0.05: 1,060 significant in Java and not in golden, 207 the other way.
  - Without interactors ((a), (b), and the tail's small p-values beneath them): 64,369
    differ; 677 cross into significance
    and 5 out of it.
  - The six interactor cases, where (c) changes the p-values too: 585 cross.
- **p-values:** 5,147 differ. Without interactors, 3,093, every one with golden below
  4.9e-7 (the tail, Colt), none crossing. With interactors, (c): 306 cross 0.05, every one
  not significant in Java and significant in golden.
- **k and ratio:** equal to golden everywhere; `llp` against the rule on 4 pathways
  (defect (d)).
- **Against golden as it then was** (30 Dec 2026, #1553): these counts were measured
  against golden whose BH lists pooled each case's species (R3, "Per species'
  hierarchy"). Three cases mix species: `yeast-synthetic`,
  `demo-no-projection-interactors` and `human-synthetic-no-projection-interactors`
  (7,461 golden rows). Rebuilt per species' hierarchy, 7,369 of their FDRs changed, by up
  to 104% relative; their p-values, k and ratios did not, nor did any row of the other 37
  cases. No golden FDR moved across 0.05, so the crossings above stand as counted. The
  FDRs differing are approximate for those three cases: the run's reports are gone, so
  they cannot be recounted against the corrected golden.

**Chosen.**

- **Order of the analysis-core pull requests**, one open at a time:
  1. the first real tests, plus (a);
  2. (b);
  3. (c);
  4. (d);
  5. (e);
  6. the tail;
  7. the expression averages (T015a, R12: added by the owner's decision of 30 Dec 2026);
  8. a release, off the critical path (below).
- **Parked on 23 Dec 2026.** Entity rows and the pattern (T016), no hierarchy copy (T017),
  and reading the flat data file (T024) are parked: taken up only if the fixed Java ships,
  after Release100 (T049). The table above shows what they gain, and the JVM trial showed
  Java gets it from the same redesign as Node. They only served a like-for-like speed
  race, which the decision rule (R9) no longer runs. They would cost perhaps 1–2 weeks and
  be thrown away if Node is chosen. They are not deleted. If taken up, they are the way to
  make that Java faster.
- **Why this order.** The small fixes go first, each its own pull request, so each is
  shown failing and can be reverted alone. (e) is required: the hierarchy copy and its
  pool stay, so the pool must be safe.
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
  - `TextDecoder` refusing shared views in the trial (Node 24 accepts them; some
    browsers do not).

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

- **A core that runs in Node and in browsers** (the owner, 23 Dec 2026; FR-029).
  `tools/analysis-node/core/` holds what an analysis needs: the data file's sections as
  typed-array views over one buffer, the input parser, identifier mapping, the analysis
  over per-analysis arrays, and the statistics.
  - It uses no Node-only API: no `node:` or bare built-in module (`fs`), no `Buffer`,
    `process`, `require`, `global`, `__dirname` or `setImmediate`. It uses what both
    provide: typed arrays and `TextDecoder`. `TextDecoder` is given a copy, not a view on
    shared memory: Node 24 accepts shared views, but some browsers refuse them.
  - It imports only other core modules, types from `projects/contract` (`import type`),
    a browser-safe part of `tools/java-compat/` (no `node:` import, no `Buffer`; the
    Java text helpers the parser needs, T025), and a named list of browser-safe
    packages, at first only `@stdlib/math-base-special-betainc`. The bundle check covers
    all of them.
  - It never reads a file or the network. A small interface (`core/source.ts`) hands it
    the data file's bytes and their SHA-256. The checksum is taken by the source, before
    the bytes reach shared memory, because Web Crypto refuses a view on a
    `SharedArrayBuffer` (tried on Node 24): the service's `data-file.ts` hashes with
    `node:crypto` while it reads the file, and a browser's source would digest its own
    `ArrayBuffer` with Web Crypto before copying it. The core compares the digest with
    the file's header. Web Crypto in a browser needs a secure context (https).
  - The service's own parts stay outside it, in Node: the server, the worker pool, the
    results folder and outside fetches.
  - The check is mechanical (T032):
    - `core/` has its own `tsconfig.json` (`types: []`, `lib` ES2024 and WebWorker), so
      a Node type does not compile there;
    - lint's `no-restricted-globals` refuses `Buffer`, `process`, `require`, `global`,
      `__dirname`, `__filename`, `setImmediate` and `clearImmediate` under `core/**`, the
      list `tools/browser-safe.ts` holds;
    - `core/boundaries.spec.ts` (T027, on the walk `tools/browser-safe.ts` shares with
      java-compat's boundaries spec) refuses any import outside the allowed list: `node:`
      and bare built-ins, computed `import()`, `require`, `import … = require`,
      `createRequire` and computed specifiers; a java-compat module that reaches Node
      through its own imports; and globalThis or import.meta used other than by a name
      written out (the periodic review of 26 Dec 2026);
    - esbuild (a direct dev dependency) bundles every core module as an entry point for
      the browser platform, and the bundle runs one analysis on a fixture data file in a
      `node:vm` context given only web globals.
    - Each is seen failing: a `node:fs` import, an `fs` import, a `Buffer` use and a
      computed `import()` added to a core module.
  - Analysis in the reader's browser is not built here: it is a later spec (spec.md, Out
    of scope).
- **Concurrency.** A fixed pool of 4 workers, the gateway's `ANALYSIS_LIMIT`. An analysis
  never runs on the event loop.
- **Stored results.**
  - A result is written once per token in the service's own compact form: the per-pathway
    arrays, the found identifiers and the not-found list.
  - Token and download operations read it, then filter, sort and page.
  - The token's format is analysis-core's `Tokenizer`'s, so content-node's
    `analysis-token.ts` reads both, and its 7-day rule gives 410 or 404 as Java's does.
  - An identical input (the same text, projection target and interactors setting) gets the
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
- **WebAssembly for the core** (23 Dec 2026). TypeScript stays the one language, and
  speed is not the bottleneck: the trial's tissue analysis took 56 ms alone and 131 ms
  at 8 at once (above). If measurements later show one hot loop needs it, that loop
  alone moves to WebAssembly then.

## R7. The data file and the release step

**Measured.**

- The trial's exporter read `analysis_v99.bin` with analysis-core's own classes (a class
  in its `data` package, to reach the package-private loader). It wrote the flat file in
  36 s, with a 3.1 GiB peak.
- It checked that every route of a multi-route pathway carries the same counters: 0
  mismatches over 75 pathways. That is what lets one row per pathway replace Java's
  per-route nodes.
- Not measured by the trial: the size with every species, projection off and interactors
  (measured by T027, below).
- **Widened on 23 Dec 2026:** `entities.projection` holds per-species pairs, not human
  only (contracts/data-file.md), so that `projectTo` (R8) needs no second change of
  format. The size is measured again with it (T027).
- **Measured by T027 (26 Dec 2026)**, the exporter's `flat` mode on release 99's
  `analysis.bin` (analysis-core `74e3ffe`), on the test host, offline (`--network none`):
  - **Size:** 138,505,328 bytes (132 MiB), every species, interactors and every species'
    projection pairs included, against the trial's 64 MiB for human alone without
    interactors. By group: identifiers 95.1 MiB (2,652,619 keys), pathways 12.0 (23,760
    pathways, 12 counter slots each), entities 11.4 (122,812; 186,035 projection pairs,
    1.4 MiB of it), interactors 9.3 (147,508 keys, 21,273 interactors), strings 3.1,
    reactions 1.1.
  - **Export:** 49–56 s wall in four runs, 10–14 s of it loading `analysis.bin`. Peak
    memory (the container's cgroup): 3,449–3,536 MiB with a 4 GiB limit and `-Xmx3g`,
    4,011 MiB with 5 GiB and `-Xmx4g` (the JVM grows to what it is given); the heap in use
    at the end was 2.5 GiB.
  - **The checks:** 911 multi-route pathways over every species, every one's routes
    carrying equal counters (the trial's 75 were human's). 17 entity pathways have no place
    in the hierarchies and are skipped, as Java skips them; 79 lie in another species'
    hierarchy and are written, as Java analyses them; 35 orthologues are keyed by no
    species and not written (`getProjection` is never asked for one).
  - **The same file each time:** two runs wrote the same digest (`326192d9…`), the header's
    time alone differing.
  - **Load** (`data-file.ts`, then `core/data.ts`'s checks, Node 24, the file in the page
    cache): 556–688 ms in six runs, 34–61 ms of it the checks; 218 MiB resident after it.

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
- **Its checks.** The multi-route consistency check; that every ancestor, every pathway an
  interactor is in and every entity a key or projection names is one analysis-core loaded;
  and one stable id per reaction (contracts/data-file.md, "Checks").
  Counts against the loaded data were tried and dropped in the review of #1539: each table
  is written from the loaded data in one pass, so they could not fail. The `dump` mode for
  R3 is in the same tool.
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

**Found** (reactome/biomodels-mapper and reactome/release-biomodels, `main`, read 23 Dec
2026).

- **What biomodels-mapper runs.**
  - It reads BioModels' SBML files and takes each model's annotated identifiers.
  - For each model it runs one overrepresentation analysis in its own process: it loads
    `analysis.bin` with analysis-core (3.4.9 today) and calls
    `EnrichmentAnalysis.overRepresentation(ids, species, false)` through
    `AnalysisCoreHelper.getHierarchiesData`. The species is the model's own, given as the
    species to project to; interactors are off.
  - It takes one resource's pathway list: `getResource` takes the second entry of the
    resource summary when there are two (the first being `TOTAL`), and the only entry
    otherwise.
  - It keeps the lower-level pathways (`llp`) of the model's species with an entities FDR
    at or below `significantFDR` and a reaction coverage (reactions found over total) at
    or above `coverage`. An optional `extendedFDR` is tried when nothing passes.
  - The release passes none of `-s`, `-e` or `-c`, so the defaults apply: 0.005 and 0.6,
    and `extendedFDR` is unused.
  - It writes `models2pathways.tsv`: the model id, the pathway's stable id and its FDR,
    then the pathway's link, name, evidence code and species.
- **Who reads `models2pathways.tsv`.**
  - The site's Download Data page links it.
  - release-biomodels' `ModelsTSVParser` reads it into BioModels cross-references in the
    graph, which pathway pages link. Spec 035's release check (T058) holds them at no
    fewer than 90% of the previous release's.
- **What moves its output.** The FDR moves with fixes (a) and (b); `llp` with fix (d);
  very small p-values, and so the FDRs made from them, with the direct upper tail
  (FR-011). Fix (c) does not touch it (interactors off).
- **What the HTTP API offers.** Not exactly this analysis. `/identifiers/projection`
  projects to human only; `/identifiers/` does not project, and its `species` parameter
  filters the list after the FDRs are computed over every species. A model of another
  species needs a projection target the API does not have yet.
- **The release already runs an AnalysisService beside the mapper.** release-biomodels
  restarts the release's Tomcat on the new `analysis.bin` before biomodels-mapper runs.
  So the service is not what makes the move wait: the projection target and the
  comparison of the output are.
- **analysis-core's other importers.** content-service, diagram-exporter,
  fireworks-exporter and analysis-report import it to read Java's stored results
  (`TokenUtils`, `AnalysisStoredResult`); content-service also loads `AnalysisData` for
  the pathway hierarchy. None runs an analysis. Each has a replacement on this
  repository's side: content-node (spec 006), the render service for the diagram and
  Reacfoam images, and pdf-export for the report. Any still deployed reads only the Java
  service's results, so under a Node outcome it is retired or routed away first (T044,
  T048), and analysis-core is retired only when none is left.
- The data builder is analysis-core reading the graph through graph-core. It is JVM, and
  it is not the AnalysisService.

**Chosen.** biomodels-mapper calls the analysis service over HTTP, in either outcome
(the owner, 23 Dec 2026). It does not run analysis-core in its own process after
Release100. Release100 itself runs it in process, on the fixed analysis-core (T021), as
the release runs it today.

| Outcome   | The data builder                                               | biomodels-mapper                                                                         | analysis-core                                                                                                                                                                                                   | analysis-service                                                                                     |
| --------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Java wins | Unchanged; writes `analysis.bin`; the exporter step is removed | The fixed analysis-core in process for Release100; then the fixed Java service over HTTP | Maintained; the fixed version ships                                                                                                                                                                             | The fixed service ships; the Node service is taken out of `v100`'s routes and compose                |
| Node wins | Unchanged for Release100; the exporter step follows it         | The fixed analysis-core in process for Release100; then the Node service over HTTP       | No analysis runs on it once biomodels-mapper moves; it is kept to build the data (the builder, and the exporter that reads its file), and for any Java reader of results still deployed, until each is replaced | Kept runnable as the fallback for Release100 (not routed); archived afterwards, as the owner decides |

- In both outcomes, biomodels-mapper takes the fixed analysis-core for Release100, so
  its results move once, at Release100, with the service's. Release100's
  `models2pathways.tsv`, and the BioModels links on pathway pages made from it, differ
  from release 99's because of the FDR, `llp` and direct-tail fixes. T021 counts the
  rows and checks them against spec 035's 90% before Release100; T054 tells readers.
- **The projection target (T051a).** An optional `projectTo` on every `…/projection`
  operation (`/identifier/{id}/projection`, and the text, form and URL variants of
  `/identifiers/projection` and `/mapping/projection`): a species as the `species`
  filters take it. Left out, the analysis projects to human, as today, so no caller
  changes.
  - Not `species`: on `/identifiers/` that name already means a filter applied after
    BH.
  - It joins the result-reuse key. Java's `Tokenizer` keys on the input's MD5,
    `toHuman` and `includeInteractors`, and T033 copies that; without the target in the
    key, a mouse projection of an input already projected to human would get the human
    token back.
  - The stored summary records it in a new field, `projectTo` (a species database id,
    absent when human). Not the existing `species`: the site and the report's address
    read that as a species comparison's species.
  - An unknown species is a 404 and a malformed one a 400, never a 500.
  - It goes into the chosen service; if the other is kept as the fallback, it goes
    there too, since a service without it would ignore it and silently project to human.
  - Additive and documented: the OpenAPI notes, the contract (regenerated), a
    declared-differences row and a release-note line.
- **biomodels-mapper over HTTP (T051b).** For each model, it sends the identifiers with
  `projectTo` set to the model's species and interactors off, reads the token's
  resources, and requests the pathways with an explicit `resource=` chosen as
  `getResource` chooses today. It reads each pathway's FDR, `llp`, species and reaction
  counts from the answer, and keeps its filters and defaults. It no longer loads
  `analysis.bin` or depends on analysis-core.
- **The release step and the comparison (T051c).** The release's analysis service,
  already started on the release's own data, is the chosen one. The comparison runs on
  the first release after Release100 (Release101's dry run), with T021's in-process build
  re-run on the same data, and one fixed set of SBML files (`--skip-fetch true`, the same
  folder) for every run. Rows are sorted, and FDRs compared as numbers.
  - The fixed in-process build against the HTTP run: identical if the Java service
    answers; within the declared tolerance (about 1e-13 relative) if the Node service
    does, with no row gained or lost.
  - Release 99's unfixed build against the HTTP run, on the same data: every row that
    differs is traced to a known fix ((a), (b), (d) and the direct tail).
- Porting the builder is a later spec, only if Node wins. No WebAssembly or shared Java
  and TypeScript core is needed for biomodels-mapper.

## R9. The decision rule and its criteria (fixed before measuring)

**Decided 23 Dec 2026.** This replaces the head-to-head comparison of the fixed Java and
the Node service drafted earlier the same day.

- **Why.** The trials showed the speed and memory gains come from the design (per-analysis
  arrays over a shared hierarchy, entity rows computed once, a flat data file), not the
  language: the JVM trial got them from the same redesign as Node (R4's table). Building
  them in Java as well would only show that again, at a cost of perhaps 1–2 weeks, and
  would be thrown away if Node is chosen. The owner leans towards Node, for one language
  across the website, speed, maintainability and flexibility of design. So Java's
  performance work is parked (R4), and the Node service is judged against what runs now.
- **The rule.** The rule recommends the Node service for Release100 if, by the cutoff
  (R10):
  - it gives the same correct results as the fixed Java on every operation: C1 and C2,
    under R2's rules, against golden; and
  - it is at least as good as today's Java on memory, load time, latency alone and at 4
    and 8 at once, and throughput at 8: C3–C6, measured with the same benchmark, by the
    thresholds below.

  Otherwise it recommends the fixed Java, at today's speed. The choice is the owner's in
  the end (below, "The outcome"). The fixed Java needs no speed work: it is today's
  design with its defects fixed. Its speed is still measured once, for information
  (T047), so "at today's speed" is shown, not assumed.

**Today's Java, as production runs it.** The reference is the Java production runs, not
the trials' settings:

- T005a's image built at analysis-core `74e3ffe` and analysis-service `9b147e1`, the
  commits spec 010 T036 pins as deployed, or the commits production runs if T002 finds
  they differ;
- the AnalysisService WAR inside Tomcat, as it needs;
- production's JDK version, heap and collector, as T002 records them. Spec 010 research
  R3 recorded `-Xms6G -Xmx6G` for today's Tomcat. That heap is shared there with other
  webapps; here the AnalysisService has it alone, which can only favour Java on speed.
  With `-Xms` equal to `-Xmx`, Java's anonymous memory then reflects the heap production
  reserves, which is what production pays for, so C3 judges Node against that;
- T005a checks the image's classes against what production deploys (as spec 010 R1
  matched them), not only against beta.

The fixed Java runs in the slot with the same settings, for C1 and C2 (T022, T045) and
its information-only speed run.

**The slot.**

- Its own compose project, from a `v100` checkout of its own; beta itself stays on
  `main`.
- The same release's full data: every species, projection, interactors.
- The same container memory limit for every analysis service in it, high enough not to
  bind: proposed 8 GiB, above today's Java's 6 GiB heap and its overhead. Memory is
  read as usage (below), never as the limit.
- At most two analysis services at once: the fixed Java, and one of the Node service or
  today's Java, started in turn. Only the service being measured takes requests. If
  beta's memory is short (T002), beta's own AnalysisService webapp is stopped while the
  slot is measured; the Tomcat that hosts beta's other webapps keeps running.
- Each service behind its own gateway instance, with the same limits.
- All through HTTP on loopback.
- Runtime settings fixed at T001 and unchanged while measuring: Java as above; Node 24
  with 4 workers and default heap limits.

**How each run is made** (T046's bench, T047):

- **Five runs per service**, alternating the Node service and today's Java in the same
  window, compared by median. Why five: the trials saw 30–70% swings on a shared host.
  The median of five tolerates two disturbed runs, where three tolerates one, and an odd
  count makes the median one run's own value.
- **Each run starts a fresh container.** Its start is one C4 sample.
- **An idle settle before each run**: 60 s, the same for both. Java's hierarchy pool,
  refilled only when idle at about 0.6 s a copy, is full by then. A fixed time, not
  "until the pool is full", because the pool cannot be seen through HTTP.
- **A warm-up per input**, discarded, for both services, before the timed requests.
- **Distinct inputs.** Each analysis is a distinct input, made so by a header line
  naming the run. The input's MD5 then differs, and the statistics do not; the bench
  shows it by comparing the answers with and without the line, token and sample name
  aside. A second request for each input is timed separately, as "given back".
- **Where requests go.** C5 alone and at 4 go through the service's gateway. C5 at 8
  goes to the service directly, because the gateway admits 4 analyses at a time and
  would time its own queue. C6 goes through the gateway, so the gateway's 503 is the
  gateway's and exempt. The bench takes both addresses, `--gateway` and `--direct`.
- **Failed requests** (a 5xx, a refused connection, or no answer within the bench's
  per-request limit of 60 s) are counted and reported. They enter the percentiles as
  60 s, never left out.
- **The load run** is C6's: 60 s at 8 clients through the gateway. Memory is sampled
  every second through it.

| #   | Criterion             | Instrument                                                                                                                                                                                                                                                                                                                                                          | Measured on                     | Gate or information                                 |
| --- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | --------------------------------------------------- |
| C1  | Correctness           | The harness against golden on the whole corpus: pass or fail, maximum relative difference, crossings                                                                                                                                                                                                                                                                | Node, the fixed Java            | **Gate**: a service that fails is out               |
| C2  | Parity of operations  | The harness, per operation, against the fixed Java and golden: passes on all 39 (the report through pdf-export)                                                                                                                                                                                                                                                     | Node                            | **Gate** for Node by the cutoff (R10)               |
| C3  | Memory                | cgroup `memory.stat`: anonymous memory after load (after the settle, before the first warm-up) and its peak over the load run, both gated; file-backed memory and `memory.peak` (which counts the page cache) as information                                                                                                                                        | Node, today's Java              | **Gate** for Node: at least as good as today's Java |
| C4  | Load time             | From container start to the first successful analysis, warm for both: the data file read once before each start, so it is in the page cache. Dropping the page cache would need the host's root and disturb beta's other services; warm after one read is the same for both. Five starts, median                                                                    | Node, today's Java              | **Gate** for Node: at least as good as today's Java |
| C5  | Latency               | `bench.ts`: the three site examples, one species comparison and one expression input, computed and given back; token reads (filter, page, found/all) and downloads (pathways CSV, `result.json.gz`). p50 and p95 alone (20 runs) and at 4 and 8 at once (10 each per client), judged per category (computed analyses, token reads, downloads), pooled across inputs | Node, today's Java              | **Gate** for Node: at least as good as today's Java |
| C6  | Throughput under load | Analyses completed in 60 s at 8 clients, through the gateway; any 5xx counted                                                                                                                                                                                                                                                                                       | Node, today's Java              | **Gate** for Node: at least as good as today's Java |
| C7  | Operational fit       | A checklist: health and readiness, image size, release steps needed, restart time, logs, what a release changes, who can maintain it                                                                                                                                                                                                                                | Node (the fixed Java as needed) | Information                                         |
| C8  | Code and tests        | Non-blank, non-comment lines of source and of tests, counted both as the diff this spec made and as the whole service; mutants caught out of those tried                                                                                                                                                                                                            | Node, the fixed Java            | Information                                         |
| C9  | Effort                | Hours recorded per task, and the pull requests' count and review rounds                                                                                                                                                                                                                                                                                             | Node, the fixed Java            | Information                                         |

**Thresholds for "at least as good as today's Java"** (proposed; agreed or changed at
T001, before measuring).

- **Values.** Each is the median of the five runs per service, taken from unrounded
  values and then rounded: latency and load time to the whole millisecond, memory to the
  whole MiB, throughput to whole analyses. Node and today's Java are compared on the
  rounded values, and a tie passes Node.
- **No margin where the trials measured**: computed analyses at 1, 4 and 8 at once, and
  throughput at 8. There the two were an order of magnitude apart.
- **A stated tolerance elsewhere**, where nothing has been measured that would set one
  tighter: token reads, downloads, load time on the full file, and memory with every
  species and interactors. "Within 10% or 20 ms" means no more than today's Java's value
  plus 10% of it or 20 ms, whichever is larger.

| Criterion                      | The Node service meets it when                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| C3                             | Anonymous memory after load, and anonymous peak over the load run, each no more than today's Java's plus 10%                         |
| C4                             | Load to first analysis within 10% or 20 ms of today's Java's                                                                         |
| C5, computed analyses          | p50 and p95, alone and at 4 and 8 at once, each no more than today's Java's. "Given back" analyses are timed and reported, not gated |
| C5, token reads; C5, downloads | p50 and p95, alone and at 4 and 8 at once, each within 10% or 20 ms of today's Java's                                                |
| C6                             | Analyses completed in 60 s at 8 clients no fewer than today's Java's, and no 5xx other than the gateway's 503                        |

**The outcome.** The owner said on 23 Dec 2026 that the choice between Node and Java is
theirs in the end.

- **Not at parity by the cutoff** (C1 or C2 not passed by 12 Feb 2027): Release100 ships
  the fixed Java automatically. This safety default needs no decision.
- **The fixed Java fails C1**, because some of its fixes are not merged by 29 Jan 2027:
  Release100's Java is what R4's rule for that case says, the merged subset of the
  fixes, or today's Java if (a) and (b) are not merged. C2's reference is then golden
  plus that build.
- **At parity:** the rule gives the recommended outcome, the Node service when C3–C6 all
  pass and the fixed Java otherwise. If Node passes, the default is that the Node service
  ships with Release100. The owner makes the final call either way, from the write-up's
  evidence, and records it with their reasons (T049).
- C7–C9 inform that call, and what the owner also decides: whether the implementation
  not chosen is kept as the fallback or retired, and research R8's questions.
- The fixed Java's speed is measured once, for information: one C5 run against today's
  Java (T047). It is not set against Node's.

**The write-up**, `specs/040-analysis-service/decision.md`:

- C1 and C2 for the Node service and the fixed Java;
- C3–C6 for the Node service and today's Java, each against its threshold, with the
  instrument that measured them;
- the fixed Java's information-only C5 run against today's Java;
- C7–C9, as information;
- the rule's recommendation, or the cutoff's automatic outcome;
- the evidence's lean, marked as opinion;
- space for the owner's decision, its date and reasons.

## R10. Dates and the cutoff

Today is 23 Dec 2026. Release100's pipelines start about late February 2027, and the
release is about mid-March.

| Date        | What                                                                                                                                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 8 Jan 2027  | The owner agrees R9's criteria and these dates (T001)                                                                                                                                                                           |
| 15 Jan 2027 | The harness and golden in the repository                                                                                                                                                                                        |
| 29 Jan 2027 | The fixed Java merged. Anything not merged by then follows the rule agreed at T001 (R4)                                                                                                                                         |
| 12 Feb 2027 | **Cutoff.** The Node service passes C1 and C2 (on release 99's data, and on Release100's once it exists), or Release100 ships the fixed Java. This needs no decision; it is recorded                                            |
| 19 Feb 2027 | C3–C6 measured on the build that passed C1 and C2, and today's Java, alternating in the same window (today's Java may also be measured earlier, once the benchmark exists); the fixed Java's information-only run; the write-up |
| 24 Feb 2027 | The decision, or the cutoff's outcome, recorded and applied on `v100`, before the pipelines start                                                                                                                               |

The dates are unchanged by the decision of 23 Dec 2026 that parked Java's performance
work. Parking it takes three analysis-core pull requests (T016, T017 and T024, the
flat-file reader) off the path to 29 Jan, so that date has more room; the others do not
depend on it.

**Why 12 Feb.** It leaves a week to measure and write up, and a few days to record and
apply the decision on `v100`, before the pipelines. The content service's port, the
closest precedent, took about three months for 98 operations. Seven weeks with the
holidays in between is tight for 39 operations plus a data file. The cutoff is what keeps
that risk off the release.

## R11. Routing, the candidate slot, and the fallback

**Chosen.**

- **The candidate slot.** Beta runs the fixed Java, the Node service and today's Java
  (T005a's image, as production runs it) as compose services, each with its own gateway
  instance, on loopback only. They are a compose project of their own, from a `v100`
  checkout of their own; beta's site stays on `main`. There is no public route before
  the decision: the harness and the benchmark reach them on the host, and today's
  `/AnalysisService/` on beta is unchanged. Today's Java is measured in the slot
  with the same benchmark, as production runs it (R9): it is the reference the Node
  service's C3–C6 must match or beat. The slot runs at most two analysis services at
  once: the fixed Java, and one of the Node service or today's Java, in turn. If beta's
  memory is short, beta's own AnalysisService webapp is stopped while the slot is
  measured (the owner agreed, 23 Dec 2026), not the Tomcat hosting beta's other webapps,
  and not anything in the slot.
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
2. **Answered 23 Dec 2026: yes.** **The candidate slot's memory.** Is it acceptable to
   stop beta's own AnalysisService while the slot is measured, if beta cannot hold it
   beside the slot's services? Under the decision rule (R9), today's Java is measured in
   the slot as production runs it, and the slot holds at most two analysis services at
   once (the fixed Java, and one of the Node service or today's Java). What may be
   stopped is beta's own AnalysisService webapp, not the Tomcat that hosts beta's other
   webapps.
3. **Answered 23 Dec 2026: no**, superseding the "yes" given earlier the same day.
   **A flat data file for Java.** The owner asked for "optionally a compact data file" on
   the Java side. The plan leaves Java on Kryo for Release100 (memory then stays at about
   1.7 GiB of heap), and lists the Java reader as an optional task. Should it be required
   for a fair memory comparison? Without it, C3 compares two data designs as much as two
   languages, and the write-up must say so.
   - **The answer.** T024 is parked: taken up only if the fixed Java ships, after
     Release100 (T049). The decision rule (R9) no longer compares languages: C3 asks
     whether the Node service is at least as good as today's Java, the Java that runs now,
     data design included. The trials already showed the flat data file's gain comes from
     the design, which Java would get too.

## R12. Expression averages: one row per identifier, and not the same row twice

Found by T005b's done-when run (25 Dec 2026), measured on T005a's image (analysis-core
`74e3ffe`) with the site's `example-microarray`, and confirmed by computing each
candidate by hand.

- **What is seen.** A fresh submission and the same input's stored result (read back
  when the same bytes are sent again, or by its token) give different `exp` averages:
  1,096 of 7,760 values differ, in 220 of 1,552 pathways, up to 39.5% relative. Three
  fresh starts of the image gave bit-identical averages, so it is not the JVM; beta's
  stored result for the example is bit-equal to the image's stored one. p-values, FDRs
  and counts do not change.
- **Why.** A pathway's average is taken over its identifiers grouped in a
  `HashSet<AnalysisIdentifier>` (`PathwayNodeData.groupEntitiesExpressionValues`,
  `PathwayNodeData.java` lines 251-273, fed by `getEntitiesDuplication`, 296-304). Each
  element is a main identifier carrying one submitted row's values (`new
MainIdentifier(emi, entity.getExp())`, line 122), and `AnalysisIdentifier`'s `equals`
  and `hashCode` are its id alone (`AnalysisIdentifier.java` lines 51-66). So when
  several submitted rows map to one main identifier, the set keeps the first one added
  and drops the rest, and which one comes first differs between the result as computed
  and the result read back from its file.
- **The worked example.** R-HSA-110056 holds four submitted rows and two main
  identifiers: P06493 from `203213_at`, `203214_x_at` and `210559_s_at`, and P27361
  from `212046_x_at`.
  - The fresh answer, `[8.527732, 8.419993999999999, 8.6114535, 8.523278,
8.504363999999999]`, is bit-equal to the average of `210559_s_at` and
    `212046_x_at`.
  - The stored answer, `[7.9914275, 7.584821, 7.638724, 7.655567,
7.575917499999999]`, is bit-equal to the average of `203213_at` and `212046_x_at`.
  - The average over all four rows, `[8.595017, 8.0919135, …]`, is neither.
  - R-HSA-9912633 (25 rows, 18 main identifiers, six of them with two or three rows)
    differs only in P28070's row: `202243_s_at` fresh, `202244_at` stored, each
    within 1e-12 of the answer (the sum taken in another order). R-HSA-166658, one
    row per identifier, is the same both ways.
- **What it means.** The averages are not a property of the input alone: every row
  but one per identifier is ignored, and which one is kept depends on how the result
  was reached. A replay with one side fresh and the other stored differs on them; two
  fresh or two stored sides agree. The candidate fix is task T015a, for the owner to
  decide.

**Decided (owner, 30 Dec 2026):** fixed in both the fixed Java (T015a) and the Node
service (T037), with one value per main identifier: the rows of the submitted identifiers
mapped to it averaged first, then a pathway's average over its main identifiers. T015a
is one of the fixed Java's fixes beside defects (a)–(e). The Node service's averages are T037a's
(#1587): made once from the stored result as it is stored, and kept in it, so a fresh and a
stored answer agree.
