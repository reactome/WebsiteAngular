# Tasks: The AnalysisService, decided by measurement

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**How tasks are done.**

- Each task is one pull request, in this repository unless it names another.
- Each gets an adversarial review, recorded on the pull request, by someone other than
  its author, briefed with the code, not the author's conclusions.
- Each test or check is seen failing first: the fix undone, or the code mutated.
- This file is ticked with the PR number in the same pull request.
- What a ticked task leaves owed (a /simplify pass's "Left", a review's "owed to") names
  the open task that holds it, in that task's text too, in the same pull request; where
  none fits, a new task with a letter. Three periodic reviews in a row (1 Jan 2027 b and
  c, 2 Jan 2027) found owed work in ticked tasks that no open task held.
- **Where the pull requests go.**
  - In this repository, pull requests go into `v100` unless marked **(main)**: a change
    that alters no behaviour may go to `main` and reach `v100` by the regular merge.
  - Pull requests in reactome/analysis-core, reactome/analysis-service,
    reactome/biomodels-mapper and reactome/release-biomodels go to those repositories'
    `main`, one open at a time per repository. analysis-core's `main` needs one approving
    review from a person with the rights.
- **Marks.** `[user]` needs the owner. `[server]` is done on a server by its session, not
  in a repository; its record lands in this spec by pull request. `[P]` can run in
  parallel with the tasks around it, in a different repository or files.
- **IDs with a letter** (T002a, T005a, T018a, T050a, T050b and the like) were added
  after the first review, to keep the other IDs, which the contracts cite, stable.
  T051a, T051b and T051c were added on 23 Dec 2026, when the owner decided
  biomodels-mapper calls the service over HTTP; T051d on 24 Dec 2026, by the periodic
  review of that day; T005b on 24 Dec 2026, from T005a's runs; T015a on 25 Dec 2026,
  from T005b's done-when run; T009a and T044a on 25 Dec 2026, by #1533's review;
  T053a on 26 Dec 2026, by the periodic review of that day; T029a and T029b on 30 Dec
  2026, by #1547's review; T032a on 30 Dec 2026, by #1550; T030a on 30 Dec 2026, by the
  periodic review of that day (#1551); T030b on 30 Dec 2026, by #1555's review; T033a
  and T033b (T033b-1, T033b-2) on 31 Dec 2026, when T033 was split; T033c and T033d on
  31 Dec 2026, by the periodic review of that day (c); T033b-2a and T033b-2b on 31 Dec
  2026, when T033b-2 was split; T033c-1 and T033c-2 on 1 Jan 2027, when T033c was split
  (#1579); T033e on 1 Jan 2027, by #1580 (first written `T033c-owed`, renamed by #1581);
  T033f and T033g on 1 Jan 2027, by the periodic review of that day (b), T033g by #1582's
  review; T033h on 1 Jan 2027, by #1585's review; T033i on 1 Jan 2027, by the periodic
  review of that day (c); T036a and T036b on 1 Jan 2027, when T036
  was split (#1586): its done-criterion's corpus cases need the fixed Java and T045; T037a
  and T037b on 1 Jan 2027, when T037 was split (#1587), for the same reason; T033j on
  2 Jan 2027, by #1594's review; T033k on 2 Jan 2027, by the periodic review of that day; T041a and T041b on 2 Jan 2027,
  when T041 was split (#1596); T029c on 2 Jan 2027, by #1596's review.
- **Parked tasks** (T016, T017, T024) keep their IDs and text. They are parked: taken up
  only if the fixed Java ships, after Release100 (T049). They were parked on 23 Dec 2026,
  when the owner narrowed the Java work to its correctness fixes (research R9). Nothing
  else waits for them.

## Phase 1: Setup

- [x] T001 [user] Agree, as a reply on this spec's pull request:
  - research R9's decision rule, criteria, instruments and runtime settings: today's Java
    as production runs it (analysis-core `74e3ffe`, analysis-service `9b147e1`, inside
    Tomcat, production's JDK, heap and collector from T002), the same settings for the
    fixed Java, and Node 24 with 4 workers;
  - R9's slot: the same container limit for every analysis service, high enough not to
    bind (proposed 8 GiB), memory read as usage; at most two services at once;
  - R9's runs: five per service, alternating, compared by median; a 60 s idle settle
    and a discarded warm-up per input before each; failed requests entering the
    percentiles as the 60 s limit; C4 warm after one read of the data file;
  - R9's thresholds for "at least as good as today's Java": no margin for computed
    analyses at 1, 4 and 8 and throughput at 8; within 10% or 20 ms, whichever is
    larger, for token reads, downloads and load time; anonymous memory after load and
    at peak no more than today's Java's plus 10%; rounding as R9 gives it, a tie passing
    Node;
  - R10's dates, with the cutoff on 12 Feb 2027;
  - R4's rule for fixes not merged by 29 Jan 2027;
  - research's open question 1 (questions 2 and 3 are answered).

  A change after this is a pull request to `research.md` made before any comparison is
  measured (FR-031).
  - Agreed by the owner on 30 Dec 2026, all of the above as written (recorded here: the
    spec's pull request had merged). T008 ran before this agreement, but measured
    correctness only (golden, statuses), none of R9's criteria; nothing R9 judges has
    been measured, so the order FR-031 protects holds.

- [ ] T002 [server] Measure beta's free memory and CPU with today's services running.
      Record whether the candidate slot can hold two analysis services at once (the fixed
      Java, and one of the Node service or today's Java) at R9's container limit. If not,
      beta's own AnalysisService webapp may be stopped while the slot is measured (the
      owner agreed, 23 Dec 2026), not the Tomcat that hosts beta's other webapps.
  - Record production's AnalysisService JVM settings: the JDK version, heap and
    collector only, nothing else about the server, and the analysis-core and
    analysis-service commits it runs, if they differ from `74e3ffe` and `9b147e1`.
  - Counts and those settings only, in `research.md` R9 and R11.
- [x] T002a **(main)** `v100`'s images: the images workflow builds and publishes images
      from `v100` by commit id, moving no `main` tag. Merging `v100` into `main` is not
      needed for that. The workflow's spec holds both: a `v100` run tags only its commit,
      and a `main` run behaves as today. Seen failing: the spec against a copy whose
      `v100` run moves `main`. (#1526)

## Phase 2: Foundational

None beyond Story 1: the harness is what Stories 2–4 stand on.

## Phase 3: User Story 1 - The replay harness and golden statistics (P1)

**Goal**: one harness, in the repository, that judges any analysis service against
another and against golden.

**Independent test**: today's Java passes against itself, and fails against golden with
#1492's effect counted (quickstart, Story 1).

- [x] T003 [US1] The comparison rules: `tools/analysis-gateway/replay/compare.ts` and
      `compare.spec.ts`, one function per rule of research R2 (exact fields, ratio bits,
      float tolerance against golden at 1e-10 with the 1e-300 floor, 0.05 crossings,
      order between tie groups (within one, information only), `llp` against "any
      route", CSV rows, `result.json.gz` decompressed, status and content type). Fixtures
      are answers recorded from beta's Java for the site's demo example.
      `tools/analysis-gateway/replay` joins `tools/load.spec.ts`'s `SERVICES`, and its
      command-line scripts are `knip.json` entries. `compare` and `golden` run only when
      started (`isEntry`), so they are not in `RUN_ON_LOAD`; the later scripts that work
      when loaded join it (contracts/replay-harness.md).
  - Seen failing, each with its rule removed: a pathway dropped; a count +1; a ratio one
    ulp off; a p-value × (1 + 1e-9); an FDR across 0.05; a tie group with another member;
    `llp` against the rule; a CSV row missing; a status changed; a content type changed.
    (#1516, #1521)
- [x] T004 [P] [US1] Golden statistics: `tools/analysis-gateway/replay/golden.ts` and
      `golden.spec.ts`, using 80-digit fixed-point `BigInt` (research R3). BH over one
      entry per pathway, for all three of analysis-core's lists: per resource, combined,
      and combined over importable pathways only. `--check-with-r` runs R in a container
      with no network; the R code is a string in the TypeScript.
  - Known values: n = 10, k = 10, p = 0.00869 gives 2.456e-21, where Colt gives 2^-53.
  - Seen failing: the sum started at k + 1 (an off-by-one); BH with integer division; BH
    with one entry per route; the importable-only list left out; the R check with one row
    perturbed by 1e-11. (#1518, #1521)
- [x] T005 [US1] The replay: `tools/analysis-gateway/replay/replay.ts`,
      `fixture-server.ts` and their specs. Two base URLs, each side's follow-ups with its
      own token, over `node:http` (as `tools/java-parity/parity.ts`), `--redact`, and the
      report (data-model.md, "Comparison report"). The report case signs a human pass with
      the candidate's test secret. Exit codes as contracts/replay-harness.md. The replay
      writes `rows.tsv` (`case`, `stId`, `resource`, `n`, `p_hex`, `k`) per research R3
      into `--out`, checked against T007's `dump`: `golden.ts --from` reads it (T004).
  - Each follow-up's answer is judged against golden for its shape (research R2, "Golden
    and follow-ups"; compare.ts's `Shape`), taken from the case's request parameters,
    never chosen by hand: a subset answer (a page, one `resource`) only on the rows it
    holds, a full answer on every golden row of its case, a `pValue` filter by its
    presence and bound rules, and an `importableOnly` answer's `TOTAL` against
    `TOTAL-importable`. Page membership is judged between the two services (the pathway
    set, by exactFields), not against golden. A spec shows a full follow-up is never
    marked subset.
  - The exit codes: an error exits 2 whatever else; otherwise any difference exits 1;
    otherwise nothing compared exits 2; otherwise 0 ("nothing compared": both sides held
    nothing; research R2).
  - `llp` is judged against each pathway's routes as T007's `dump` gives them, from
    `analysis.bin` through analysis-core. Taken from the Node service's own data file,
    Node's `llp` would be checked against its own input.
  - Seen failing against two local stub services: B's follow-up sent with A's token; a
    run that compared nothing exiting 0; a request to a host outside the run allowed; a
    body written into the report. (#1524)
  - The second review of 24 Dec 2026 (#1528): every report request carries the human
    pass, submissions included; `--golden` without `--routes` is usage; rows come from
    the main `result.json`, never an `importableOnly` one; a resource with no found
    mapping download of its own takes its rows of `TOTAL`'s; golden does not judge an
    `importableOnly` answer until T007, nor a case marked `"golden": "imported"`, and the
    report lists each under "Golden not judged"; a repeated submission must get the
    side's first token back (moved here from T033). Seen failing, each from a saved
    copy: the report submission unsigned; each check removed in turn. After #1528's
    review: `"golden": "imported"` taken only on an import case; golden read whole, and
    checked, before anything is sent; a run in which golden judged nothing exits 2; the
    repeat check reads header names in any case and order. Each seen failing the same
    way.
- [x] T005a [US1] The Java image, parameterised by commit: `deploy/analysis/Dockerfile`
      builds analysis-service and analysis-core (and the `-SNAPSHOT` parent and graph-core
      they need) from source at commits given as build arguments, as spec 010 T036 plans,
      with T037's compose settings as an `analysis-java` service under the
      `analysis-candidate` profile, loopback only. The AnalysisService WAR runs inside
      Tomcat, as it needs, with the JVM settings given as arguments.
  - Built at today's commits (analysis-core `74e3ffe`, analysis-service `9b147e1`, or
    those T002 records), its classes match what production deploys, compared as spec
    010 R1 compared them, and it answers as today's service does: the harness, run with
    beta's service as the other side, finds no difference between the two sides, and every
    statistic is bit-equal. A case the harness errors on is not compared, so the run in
    T005b's mode, exit 0 with every case compared, is recorded on T005b's pull request.
    This is today's Java for research R9.
  - The class comparison (#1529): analysis-service, analysis-core and analysis-report
    byte-identical, the released jars identical; graph-core 172 classes byte-identical
    and 203 equal by `javap`, the deployed jar having been built with JDK 17, and two
    (`LazyFetchAspect`, `DatabaseObject`) differing only in the order the compiler wrote
    an AspectJ accessor, a handler table and the weave time. Production's deployment is
    compared when T002 records it.
  - Reworded on 24 Dec 2026 from "the harness against beta, exit 0". Run that way, the
    harness exits 2 for reasons that are not this image: the corpus's `expect` values are
    the fixed Java's (T020's 400s, the import cases' tokens, the fetch rules), and T005b's
    harness faults. Both sides fail those cases alike.
  - This is spec 010 T036/T037's image. Those tasks are ticked only if this pull request
    does all they ask; otherwise they cite this task.
  - Seen failing: the compose spec with the service bound beyond loopback; the image
    built with one build argument ignored (its commit not in the image's labels). (#1529)
  - The periodic review of 25 Dec 2026 (#1534): the timestamped-jar guard was a negated
    command mid-RUN, which `set -e` never stops on, so it could not fail. It is an
    `if` now, and `deploy/analysis-export/image.spec.ts` refuses a negated check
    anywhere but at a RUN's end, in both Dockerfiles. Seen failing on the guard as it
    was.
    #1534's review: each folder the guard searches must exist first (a find of a
    missing one prints nothing), and `image.spec.ts` pins both guards and the Aspose
    check in the RUN that checks the built jars, after every build, each refusing
    with `exit 1`; each seen failing on a mutant.
- [x] T005b [US1] The harness's faults found by T005a's runs (24 Dec 2026), each with a
      case in the replay's specs seen failing first:
  - Spring's error `timestamp` is compared: `empty-submission` and `mapping-empty` differ
    only there. It is normalised, as other volatile fields are.
  - rows.tsv refuses an interactor case's rows ("k (3) is more than n (1)") and so ends
    the whole run with exit 2. Until T007 checks n with interactors on, such rows are "not
    judged until T007", as importable-only answers are.
  - The `downloads` case errors with "a found mapping download without its Found
    identifier and Resource columns": the column check is matched to the download's real
    header.
  - Order is judged on a resource with no rows (`token-wrong-input` with an unknown
    resource): with no p-values to order by, the hash-set tie order is not judged.
  - A mode for comparing two unfixed Javas, in which the corpus's `expect` values are
    reported, not judged (the sides are still compared).
  - Done when T005a's image, with beta's service as the other side, in that mode, compares
    every case (none in error) but those marked `fixedOnly`, which the report lists, and
    every difference left between the sides is traced to a Java defect that has its own
    task; recorded on this task's pull request. The "Expect (information)" mismatches
    are not differences in this sense: the corpus's `expect` values are the fixed Java's
    by definition, and both sides miss them alike. Amended on 25 Dec 2026 from "exits 0 with every case
    compared": `url-no-answer` cannot be answered by today's Java at all (it waits
    forever on a URL that never answers; FR-025's 504 is the fixed Java's), so it is
    marked `fixedOnly`, the only case that is, and that mode does not send it; and the
    run found a Java defect (T015a) that makes a fresh side and a stored side differ.
  - Found by the done-when run (25 Dec 2026):
    - The import cases' follow-ups went unsent on both sides. Java answers an import
      with its `AnalysisSummary`, the token at its top (`ImporterController`), and the
      harness read only `summary.token`; the stubs had answered an import with a whole
      analysis. `tokenOf` reads both, and the stubs answer as Java does. Seen failing
      first: the three import cases "not sent: no token".
    - `database-not-acceptable`: both Javas answer 406 with no body, which R2 counted as
      nothing compared. R2 is amended: an answer with no body on both sides is compared
      by its status and content type. Seen failing first: 406 against 406, both empty,
      "nothing compared".
    - `url-no-answer`, marked `fixedOnly` (above). Seen failing first: the field refused.
    - `example-cancer-gene-census`, `example-metabolomics`, `example-microarray`,
      `example-tissue` differ on `exp` averages only, traced to T015a (research R12):
      averages are taken over one submitted row per main identifier, and which row is
      kept differs between a fresh result (the image's) and a stored one (beta's, for
      bytes it had analysed before). Confirmed by hand on R-HSA-110056 and
      R-HSA-9912633: each side's averages are bit-equal (or within 1e-12) to one choice
      of row, a different one on each side.
  - The done-when run (25 Dec 2026), family by family, one request at a time,
    `--expect information`: exit 1; 74 cases compared, none in error, `url-no-answer`
    listed as not sent; 70 pass, every p-value and FDR bit-equal between the sides; the
    4 expression examples differ on 1,517 `exp` values, traced to T015a. (#1530)
    - Its "Expect (information)" count was not kept: the run's report was deleted with
      its scratch folder, and the run was not repeated against beta for it. The first
      done-when run (the same expect handling, but its import follow-ups unsent and
      `url-no-answer` an error, so the final count may differ) listed 22 mismatches, 11 a side and
      the same on both: `error` false where the case expects true (3), and statuses 200
      where the case expects 400 (3), 422 for 400 (2; among them
      `POST /mapping/url/projection`), 422 for 502 (2; among them `POST /import/url`)
      and 500 for 400 (1). By family: `identifier` 4, `token` 6, `mapping` 2, `import` 2,
      `identifiers` 8. All are the fixed Java's statuses (FR-024, FR-025, research
      R4).

- [x] T006 [US1] The corpus: `tools/analysis-gateway/replay/corpus/` and `generate.ts`
      (seeded synthetic sets for human, mouse, Plasmodium falciparum (no plant has pathways in
      Release 99) and a yeast, drawn from the release's
      identifiers). It covers:
  - the site's analysis examples (`projects/pathway-browser/src/assets/data/analysis-examples/`);
  - expression data;
  - interactors on and off;
  - projection on and off;
  - species comparison;
  - every filter and sort, including importable only;
  - every download format;
  - `isoform` and `multi-route` cases;
  - empty and all-not-found submissions;
  - the same input twice (the token given back);
  - each family's errors, including a token dated within 7 days and one older;
  - URL cases on the fixture server, and one with the allowlist empty (refused);
  - ReactomeGSA's four operations as synthetic requests of their shape.

  A coverage spec fails when any of contracts/operations.md's 39 operations has no case,
  or when a case targets anything but the services and the fixture server. Seen failing
  with one operation's cases removed. Amend spec 010 T034 to say its corpus is this one.
  Seeded sets for all four species are committed. The human snapshot is the identifiers
  Release 99 found in answers the repository records; the mouse, yeast and Plasmodium
  snapshots are the participants of three pathways each, from the content service's
  `/data/participants/{stId}/referenceEntities` for Release 99. Neither is the whole
  release: T007 rebuilds them from `dump`. (#1525)
  - The second review of 24 Dec 2026 (#1528): every case whose answers carry statistics
    downloads its `result.json` and `entities/found/TOTAL`, the species cases included,
    or is an import marked `"golden": "imported"` (research R2). `corpus-replay.spec.ts`
    runs the whole corpus against stubs, builds golden from that run's own rows, and
    runs it again against that golden: exit 0. Seen failing on #1525's corpus: twelve
    cases "golden holds no row".

- [x] T007 [US1] The exporter's `dump` mode: `deploy/analysis-export/` (a Maven project
      on analysis-core built from source at `74e3ffe`, with a class in its `data` package
      to reach the loader, and a Dockerfile, run with `--network none`). `dump` prints n,
      p and k per analysis, pathway and resource, as analysis-core computes them. Its n
      with interactors on is fixed first, and checked against a hand-counted fixture.
  - The harness's derivation of n from an answer (research R3) is checked against `dump`
    on the site's examples: interactors off and on, projection off, another species,
    species comparison and expression. It agrees on every row it can derive. Amended 25
    Dec 2026 from "it must agree on every row": T007's run found two kinds of row Java's
    answers cannot give, so golden's rows are the release's `dump` (research R3, as
    amended), and the derivation is a cross-check, every derivable row agreeing. The two
    kinds are measured, each taken only when it is exactly that, and reported by reason,
    not as differences: a pathway found through an interactor alone, which result.json
    leaves out (`ExternalAnalysisResult`), so not a difference either when golden judges
    a stored result; and a row whose n is short by exactly the main identifiers found in
    no hit pathway, which the found mapping download leaves out. Any other disagreement
    is an error. Every answer is judged against golden: its p-values and FDRs by the
    tolerance, and its k and ratio exactly wherever it gives the test's own (the token
    answers' `found`/`ratio`, a stored result's interactor columns with interactors on,
    a pathways CSV's columns with them off); a pathways CSV with interactors on gives
    the entities' alone, so its k and ratio are not golden's to judge.
  - `dump` also prints each pathway's routes and their `llp` flags, read from
    `analysis.bin` through analysis-core: what the replay's `llpRule` judges against
    (T005), never the Node service's own data file.
  - `dump` also prints each species' identifiers, and `generate.ts`'s snapshots
    (`corpus/inputs/identifiers/`) are rebuilt from it, in place of T006's recorded and
    three-pathway snapshots; the synthetic sets are regenerated with them.
  - `dump` also prints the importable-only list's n, p and k (`TOTAL-importable`), which
    no answer gives (research R3). The replay takes golden's `TOTAL-importable` rows from
    it and judges each `importableOnly` answer against them, where until then it reports
    them "not judged" (T005).
  - A resource's n comes from its own found mapping download, or else from `TOTAL`'s rows
    naming it (T005). Record a `UNIPROT` download beside the `TOTAL` one below, and
    check that the two agree. The species cases now download a found mapping, so the
    species comparison check above can be made.
  - Seen failing: the derivation without the not-found count; the derivation counting
    identifiers instead of main identifiers; `dump` with the trial's interactor count.
  - The image build joins CI's image checks.
  - Record one real found-mapping download (`entities/found/TOTAL`) for the site's demo
    example, and check that the replay's n derivation (T005: distinct (resource, id)
    main identifiers plus the not-found count) gives 82, golden's n for it. T005 could
    not: no recording holds that download, and it made no live request.
  - Measured on T005a's image, release 99 (25 Dec 2026), the corpus's 39 cases with a
    stored result (all but `report`), one request at a time: `dump` checked every one of
    its 108,871 rows against analysis-core's own p-value; of the 73,034 rows an answer
    could cross-check (`TOTAL-importable` aside), 55,312 agree, and 17,722 are not
    derivable, each for its reason: 5,680 rows of pathways found through an interactor
    alone, absent from result.json, in the six interactor cases (demo 1,056 of 1,848),
    and 12,042 rows of `example-chebi`, `example-kegg` and `example-metabolomics`, whose n
    is 8 short in TOTAL and CHEBI: the same eight ChEBI main identifiers, found and in no
    hit pathway, none in the downloads. Every other case agrees on every row: interactors
    off, projection off, mouse, yeast and Plasmodium, the three species comparisons and
    the expression cases. Against golden built from the dump's rows, the nine cases and
    the demo: every answer's k and ratio equal golden's exactly (0 differences over
    161,000 values judged), and no stored result is asked for a pathway it leaves out;
    the p-value and FDR differences are today's Java's defects, as golden is the fixed
    Java's. That run found the replay reading a `species` filter as a full answer; it is
    a subset now.
  - The demo's found mapping downloads (`fixtures/demo.found.TOTAL.csv`,
    `demo.found.UNIPROT.csv`) give n = 82, and the two agree. (#1531)
  - The periodic review of 25 Dec 2026 (#1534), each seen failing first: the exporter's
    image has the service image's timestamped-jar guard, and its labels are checked in
    its workflow by `deploy/analysis/check.sh`, which takes the image's `COMMITS` file
    and reads the repositories from its labels (`check.spec.ts`); a URL case's input
    is read as the fixture server serves it, never a site example; with `--golden`
    and `--dump`, golden must hold the dump's rows for every case of the run it holds.
  - 30 Dec 2026 (#1553, a fix found by #1552's review, not a task): golden's BH lists
    are one per case, resource and species' hierarchy, as Java's, the hierarchy the
    stable id's species code; a ratio of 1 is a p-value of 0, as Java's; the R check
    groups and tests alike. `corpus/golden/99.tsv` rebuilt from its own rows (`golden.ts
--from` the file itself; n, p and k unchanged): 7,369 FDRs changed, all in the three
    cases that mix species, none across 0.05 (research R3, R4). `corpus.spec.ts` works
    each list's BH from the file's own p-values (seen failing on the old file, 7,369
    rows).
  - 30 Dec 2026, #1553's review, each seen failing first on a mutant from a kept copy:
    golden.spec's R block runs the R check on every committed golden file, so Tests' R
    job checks 99.tsv on every pull request (it had checked only the fixture; 99.tsv
    passes, pbinom within 8.5e-14, p.adjust within 3.6e-16, in about 2 s; the old file
    fails it on 7,369 rows); `golden.ts --routes` refuses a pathway with a route from
    another species' top-level pathway, or with none (T009a); and k = 0 is taken as
    k = 1, as Java's, in golden and in the R check (99.tsv has no such row, and is
    unchanged).
- [x] T008 [server] [US1] Run the harness on beta.
  - Several corpus cases expect the fixed rules (research R4, FR-024, FR-025), not
    today's Java: `token-undecodable` (400), the URL cases on the fixture server's
    `/missing`, `/fail` and `/never`, and `url-allowlist-empty`. The harness cannot yet
    leave cases out of a run, only pick them (`--only`, `--family`): it gains a way to
    (an `--except`, a few lines) for the run of today's Java against itself.
  - `same-input-twice`: the harness already checks that a repeated submission gets the
    side's first token back (the second review of 24 Dec 2026). Today's Java against
    itself shows whether Java does. If today's Java mints a new token for it, the check
    becomes information for Java's side and the difference is declared
    (`documentation/declared-differences.md`); the token-reuse rule stays a gate for the
    Node service (T033).
  - The error and edge statuses T006 wrote from Java's description and research R4
    (an empty submission 400, an all-not-found one 200, an unknown species 404, an
    unreadable import 400, a wrong resource on `identifier` and `token` 400 (FR-024),
    `database/version` asked for `image/png` 406) are checked against today's Java here
    first. A case whose expect is neither today's answer nor a fixed rule is corrected.
    Read from the source, not measured: a pathway not in the result 404
    (`TokenController`), an unknown `sortBy` taken as `ENTITIES_PVALUE` (200,
    `AnalysisSortType`), a report token dated within 7 days and not held 410.
  - `found/interactors/R-HSA-2514856` after the demo with interactors on expects 200,
    but Java answers 404 when the pathway has no found interactor, and no recording
    shows the demo finding one there. Confirmed here; if it is 404, the case takes a
    pathway whose found interactors the run's own answer shows above 0.
  - Today's Java against itself, with `--llp information`: exit 0, with tie order and
    `llp` reported as information.
  - Today's Java against golden, with `--routes` from T007's `dump`: build and commit
    `corpus/golden/99.tsv` after the R check.
  - Record #1492's effect over the whole corpus in `research.md` R4: FDRs changed, and
    crossings of 0.05 in each direction (SC-002).
  - Reports carry counts only.
  - Done on beta, 25 Dec 2026: A was T005a's image (release 99's `analysis.bin`,
    read-only, its tokens on a tmpfs), B beta's own AnalysisService, the fixture server on
    loopback, one request at a time, family by family. The four expression examples ran
    one case at a time (`--only`), every other case of their family through `--except`, so
    that the replay held one large answer at a time: a run of the whole `identifiers`
    family was stopped for want of memory on the host.
  - `--except CASE` (repeatable): it leaves a case out after `--only` and `--family`, may
    name a case of any family (one list for a run made family by family), and the report
    names each case left out. A name that is no case, or one `--only` gives too, is an
    error. Seen failing first: the cases named still sent; the flag refused as usage; a
    case of a family the run does not pick refused.
  - The fixed rules' cases, left out of both runs below: `token-undecodable`,
    `url-allowlist-empty`, `url-host-404`, `url-host-500`, `url-no-answer`,
    `mapping-url-host-404`, `import-url-host-500` and `identifier-wrong-resource` (eight of
    the corpus's 75 cases).
  - The statuses, measured on both sides with every case sent and `--expect information`:
    22 expect mismatches, 11 a side and the same on both, all within these eight
    exchanges, each a fixed rule (the eight statuses below; the run's reports, deleted,
    did not keep which other fields made up the 11):
    `identifier-wrong-resource` and `token-wrong-input`'s `resource=NOT_A_RESOURCE`
    follow-up 200 for 400 (FR-024), `token-undecodable` 500 for 400, `url-allowlist-empty`
    200 for 400, `url-host-404` and `mapping-url-host-404` 422 for 400, `url-host-500` and
    `import-url-host-500` 422 for 502. An empty submission 400, an all-not-found one 200,
    an unknown species 404, an unreadable import 400, `database/version` asked for
    `image/png` 406, and a token, report or download token dated within 7 days and not
    held 410 (one older 404) are today's Java's answers: no `expect` is corrected. Read
    from the source (analysis-service `9b147e1`, analysis-core `74e3ffe`): a pathway not in
    the result 404 (`TokenController`), an unknown `sortBy` `ENTITIES_PVALUE`
    (`AnalysisSortType.getSortType`).
  - FR-024's wrong resource: a `resource` query parameter naming no resource is a
    malformed request, 400, not 404 (the owner, 25 Dec 2026). FR-024 is reworded so; the
    corpus keeps its 400s.
  - `same-input-twice`: today's Java gives each side's first token back. Nothing to
    declare; the check stays a gate.
  - `found/interactors/R-HSA-2514856` after the demo with interactors on: 200 on both
    sides, `found` 1 (Java answers 404 only for a pathway with none found,
    `TokenController`). The case stands.
  - The harness judged `llp` on Java's species filter (`/token/{token}/filter/species/…`),
    whose pathways carry no `llp`: 5,104 of the self run's 5,202 `llp` lines. `llpRule`
    now leaves a pathway without `llp` unjudged in the species filter's answer alone;
    in every other answer one without it is still a difference (the contract's
    `--routes`), and the sides still compare the fields each holds. Seen failing first:
    51 differences for an answer with no `llp`.
  - Today's Java against itself, `--expect information --llp information --routes
--dump`, the fixed rules' cases left out: exit 0 in every part, 67 cases compared and
    passing, none in error. 314,588 p-values and FDRs bit-equal between the sides, no 0.05
    crossing; tie order differs in 113 exchanges (information). The four expression
    examples differ while A's result is fresh and B's stored (T015a); run again with
    both stored, they pass. `llp` against the rule (information): 4 pathways, R-HSA-199977,
    R-HSA-2173793 and R-MMU-2173793 on both sides (defect (d), one route's flag taken) and
    R-MMU-450282 on A alone (the flag changing between runs). The expect values left
    (information): `token-wrong-input`'s wrong-resource follow-up, 200 for 400 (FR-024).
  - Golden: `corpus/golden/99.tsv`, from the dump's rows for the corpus's 40 cases with
    statistics (110,059 rows in 145 lists; 163 per species' hierarchy since #1553),
    checked with R: pbinom within 8.5e-14,
    p.adjust within 3.6e-16, no row over 1e-12. Its BH lists then pooled each case's
    species, and the R check grouped them alike; rebuilt per species' hierarchy on 30 Dec
    2026 (#1553, T007's record): the counts below were measured against the pooled file
    (research R4).
  - Today's Java against golden, `--golden --routes --dump`, the same cases left out: exit
    1 (the families with no statistics exit 2 alone, golden judging nothing in them).
    67 cases compared, none in error; 27 pass (the database, mapping, import and error
    cases, `identifier-not-found` and `all-not-found`), 40 differ. Every answer's k and ratio equal golden's (no
    difference); every difference is in the p-values and FDRs (#1492, research R4), `llp`
    (the 4 pathways above) and `token-wrong-input`'s 400 (FR-024). The interactor cases
    were run with `--dump`: without it the replay cannot tell the pathways result.json
    leaves out (T007), and a run without it reported 5,680 rows "in golden only". T009's
    step gives `--dump` with `--golden`.
  - #1492's effect over the corpus, in research R4. (#1532)
  - The periodic review of 25 Dec 2026 (#1534): `corpus.spec.ts` holds each committed
    golden file to the cases `dump-cases.ts` writes rows for, and to golden.ts's order
    (seen failing with one case's rows removed, and with two rows swapped); compare.ts
    reads a golden file once for all its cases (that spec took about 30 s, now about 8).
- [x] T009 [US1] The harness in the release checks: `deploy/release/release-checks.sh`
      and its spec gain an `analysis-replay` step against the release's candidate. Until
      the decision is applied (T050), the step reports differences and does not fail on
      them; after it, it fails on any difference (between the sides, from golden, from
      the `llp` rule or from the `expect` values). An error or nothing compared fails it
      always.
  - What the step needs, each named in it:
    - the fixture server (`fixture-server.ts --dir corpus/inputs/`) on loopback, and
      `--fixture` naming it;
    - the candidate's outside-fetch allowlist naming the fixture's host (T040);
    - `url-allowlist-empty` left out with T008's `--except`, and run alone against the
      candidate with the allowlist empty, as T045 runs it;
    - `REPLAY_HUMAN_SECRET`, the candidate gateways' test-only human-pass secret, for the
      report cases;
    - `--routes`, from T007's `dump` of the release's data (`--golden` without it is
      usage), and `--golden` naming the release's own golden file.
    - `--dump`, the same dump's rows for the corpus's cases, beside `--golden`: without
      it the interactor cases' stored results are asked for the pathways result.json
      leaves out (T008).
  - Release100's golden file and the import inputs' `summary.version` moved to T009a
    (split by #1533's review): this task is the step.
  - Seen failing: the step skipped when the candidate's analysis service does not answer
    (it must fail as "nothing compared", exit 2); the step reading another release's
    golden file.
  - Done (#1533): the script's `analysis-replay`
    mode (`<release> <commit>`), from a tree of the commit, in Playwright's image (its
    node; the replay needs no package), with host networking, since the candidates
    listen on loopback alone. Each need is a setting or a file, checked before anything
    runs; every one missing is listed in the step's report (`analysis-replay/step.md`,
    "MISSING: ...") and the step fails, exit 2, running nothing:
    - `ANALYSIS`: `<candidate> <other side>`, each `http://127.0.0.1:<port>`, the
      replay's `--a` and `--b`;
    - `ANALYSIS_FIXTURE`: `127.0.0.1:<port>`, where the step starts the fixture server
      (`fixture-server.ts --dir corpus/inputs/`), given to the replay as `--fixture`;
    - the candidates' allowlist naming the fixture (T040): the step cannot read it, and
      its report says so ("not checked here"); the URL cases on the fixture show it;
    - `ANALYSIS_EMPTY_ALLOWLIST`: the same two services started with the allowlist
      empty. The corpus run gives `--except url-allowlist-empty`, and a second run gives
      `--only url-allowlist-empty` against these, without golden (the case has no
      statistics);
    - `REPLAY_HUMAN_SECRET`, passed to the container by name, never on a command line;
    - `ANALYSIS_DUMP`: a folder whose `<release>/` holds deploy/analysis-export's dump of
      that release's `analysis.bin` for the commit's corpus (`dump-cases.ts`'s
      `cases.tsv`, `--routes`): `stats.tsv` and `unplaced.tsv` (`--dump`), `routes.tsv`
      (`--routes`), each a need of its own. Only the release's own folder is read;
    - golden: the commit's `corpus/golden/<release>.tsv`, not a link. There is no
      fallback to another release's file.
  - The switch: `ANALYSIS_REPLAY_DIFFERENCES=report` at the top of the script. The
    replay's exit 1 (a difference) passes the step while it is `report`, the report
    saying "differences, reported only", and fails it once T050 sets it to `gate`. Any
    other value is refused. Exit 2 (an error or nothing compared, a candidate that does
    not answer among them), a usage error, docker's own failure and an image whose node
    is too old all fail the step, exit 2, whatever the switch. The node check exits 2
    in this mode, not 1, so a too-old image is not read as a difference.
  - Seen failing, each by a mutant of the script made from a kept copy, against
    `release-checks.spec.ts`. The candidate test is a real run: the stub docker runs the
    container's command on the host, the real fixture server and replay, with every
    service at a port nothing answers on. It must exit 2 with every case in error and
    none compared. It failed with report mode letting any non-zero exit through, and
    with the container reading the replay's exit 2 as nothing to fail. Another
    release's golden: release 100, with only 99's golden in the commit, must name
    `100.tsv` missing and run nothing. It failed with golden taken as the newest file in
    `corpus/golden/`. Also seen failing: the switch ignored (the copy set to `gate`
    passed a difference); the node check left at exit 1 (an old image passed); the
    `--except` dropped.
  - #1533's review, each fix with a test seen failing first (a mutant from a kept copy):
    - A crash read as a difference: node exits 1 on a throw or a module not found, and
      exit 1 passed the step in report mode. A run's exit is taken as 0 or 1 only when
      its `report.json` says the same; anything else is 2. Tested with a stand-in
      replay that throws at load, and one whose exit and report disagree.
    - `url-allowlist-empty`'s run judged as the corpus's (its exit 2 failing the step,
      its difference counted); the fixture server's failure to listen exit 2 (its port
      taken); `--redact` on both runs; the golden link refused; the tree mounted
      read-only. Each was a surviving mutant, now killed.
    - The container is run with `--init` and a name of its own (the commit and the
      script's process), in the background, a trap on exit, INT and TERM removing it:
      a signal stops the step at once and leaves no container. An outer `timeout` of
      (requests × 2 + 2) × 60 s + 5 min, the requests counted from the commit's corpus:
      the replay bounds each request at 60 s and sends them one at a time to each side,
      so past that the run is hung. Tested with the stub: a TERM exits 143 within 2.5 s,
      the container removed.
    - Refused as usage: `ANALYSIS`'s two addresses equal, any address shared between
      `ANALYSIS` and `ANALYSIS_EMPTY_ALLOWLIST`, and the fixture's port any service's.
    - `ANALYSIS_DUMP/<release>` refused if it is a link, as golden is.
  - The step cannot pass a real run until T009a (golden for release 100), T040 (the
    allowlist) and T044a (the gateways' test-only secret) land: until then it names
    what is missing, or reports the differences they cause.
  - Not built here: no Jenkinsfile runs the step yet. The release checks job (spec 035
    T057) runs it, its settings that job's credentials. T008 found the whole
    `identifiers` family too large for the test host's memory in one run. The step runs
    the corpus in one run, so the host it runs on needs that memory (to confirm at its
    first run).
  - The periodic review of 25 Dec 2026 (#1534), each seen failing first: both runs give
    `--timeout 60000`, the bound the step's outer timeout counts with, not the
    replay's default taken on trust; and `--golden` without `--dump` beside a case
    with interactors on exits 3 (usage), as the contract says, not 2.
- [ ] T009a [US1] Release100's golden file and import inputs, when Release100's data
      exists: `corpus/golden/100.tsv` generated from the release's dump, R-checked and
      committed, so that T009's step run for release 100 finds its own golden file (it
      names it missing until then, and reads no other release's); and the corpus's
      import inputs (`inputs/import/`) moved from `summary.version` 99 to 100, since
      Java refuses an import whose version is not its own.
  - Decided when it is made, as #1532's review left it: golden's size (99's is 14.7 MB;
    gzip it, or trim its digits). Gzipped, `golden.spec.ts`'s check of every committed
    golden file must read it too: it takes only names ending `.tsv`, so a `100.tsv.gz`
    would pass unchecked beside `99.tsv` (the periodic review of 31 Dec 2026).
  - Built with `--routes` and the same dump's `routes.tsv` (#1553's review), so golden
    checks the rule its BH lists rest on: a pathway's hierarchy is its stable id's
    species (research R3, "Per species' hierarchy"). A pathway with a route from another
    species' top-level pathway, or with none, is refused, and nothing is written.
  - **For the owner** (the periodic review of 25 Dec 2026): which analysis-core commit
    makes the dump. Research R3 says the fixed Java's golden uses T018's commit; the
    exporter is pinned to today's Java's commits (`deploy/java/PINS.md`, and
    `deploy/analysis-export/image.spec.ts` holds the two Dockerfiles equal). The dump's
    n, p and k should not depend on which, since the dump prints the fixed Java's k,
    but `100.tsv` should say which it was made with.

**Checkpoint**: the harness is the instrument for everything after it, shown failing and
shown passing.

## Phase 4: User Story 2 - A fixed Java AnalysisService (P2)

**Goal**: Java with the five defects fixed, the expression averages too (T015a, the
owner's decision of 30 Dec 2026), and a direct tail, in today's design and at
today's speed. It is the fallback, the correctness target the Node service must match,
and what biomodels-mapper runs. Its performance work (T016, T017, T024) is parked.

**Independent test**: the fixed Java passes the harness against golden, and runs 8 at
once without failing (quickstart, Story 2).

Each analysis-core task is a pull request to reactome/analysis-core `main`, in this
order, one open at a time. Each carries JUnit tests seen failing on the commit before
it. Each also names the harness run that shows its effect, made with T005a's image
built at the branch's commit.

- [ ] T010 [US2] reactome/analysis-core: the first real tests and fix (a).
  - The tests: JUnit, a small hierarchy fixture built in code, replacing the archetype
    stub.
  - A standing `analysis.bin` compatibility test: the classes read a fixture file
    written by `74e3ffe`, and write the same bytes for it (FR-017). It runs in every
    later pull request.
  - Fix (a): BH in floating point (`(double) size / (i + 1)`). Seen failing: the BH test
    against today's integer division.
- [ ] T011 [US2] reactome/analysis-core: fix (b), one BH entry per pathway in all three
      lists (per resource, combined, importable only). Every route of a pathway gets that
      FDR. Seen failing: a fixture pathway on two routes counted twice.
- [ ] T012 [US2] reactome/analysis-core: fix (c), `setAggregatingCounterStatistics` passes
      `found` (entities and interactors) to the p-value. Seen failing: a fixture with an
      interactor-only hit. The harness's interactors-on cases show the change.
- [ ] T013 [US2] reactome/analysis-core: fix (d), `llp` if any route is, and equal
      p-values ordered by database id. Seen failing: a fixture pathway whose routes
      disagree, built with its routes in both orders.
- [ ] T014 [US2] reactome/analysis-core: fix (e), `HierarchiesDataContainer.take()`
      checks and takes under one lock. Seen failing: a test with 16 threads taking from a
      pool of 2, which gets no copy without the fix (repeated until it does, with a
      deadline).
- [ ] T015 [US2] reactome/analysis-core: the p-value as Commons Statistics'
      `survivalProbability(k - 1)` in `MathUtilities`. Colt is removed from the
      dependencies. Java's edge rules are kept (ratio 1; k = 0).
  - Seen failing: the n = 10, k = 10, p = 0.00869 case under Colt, and the off-by-one
    (`k`).
  - The harness against golden passes.
- [ ] T015a [US2] reactome/analysis-core: expression values: a
      stored result's averages differ from a fresh computation's when several submitted
      rows map to one identifier (research R12).
  - **Decided by the owner, 30 Dec 2026:** fixed in both the fixed Java (this task, a
    pull request to analysis-core after T015, one open at a time) and the Node service
    (T037). The weighting is one value per main identifier: the rows of the submitted
    identifiers mapped to it are averaged first, then a pathway's average is over its
    main identifiers, so three probes of one gene do not outweigh one probe of another.
    The same in a fresh and a stored result. With this, T015a is one of the fixed Java's
    fixes beside defects (a)–(e), and T018 pins after it.
  - The defect: `PathwayNodeData.groupEntitiesExpressionValues` averages over a
    `HashSet<AnalysisIdentifier>` whose equality is the id alone, so of several rows
    mapped to one main identifier one is kept, and which one differs between a fresh
    result and the same result read back. Measured on `example-microarray`: 1,096 of
    7,760 `exp` values, in 220 of 1,552 pathways, up to 39.5% relative; p-values, FDRs
    and counts unchanged.
  - The fix: keep every row, so the result is the same in a fresh and a stored result.
    The other weighting considered, every row averaged equally (three rows of one
    identifier then outweigh one row of another), was not chosen.
  - The test: a JUnit fixture with three submitted rows mapped to one main identifier and
    one to another, its average one value per main identifier and the same before and
    after the result is written and read back. To be seen failing on `74e3ffe`: not
    yet written or run (the periodic review of 31 Dec 2026). Until this
    lands, the replay shows the four expression examples differing between a fresh side
    and a stored one (T005b).
- [ ] T016 [US2] **Parked: taken up only if the fixed Java ships, after Release100 (T049).**
      reactome/analysis-core: each entity's pathway and reaction rows computed once at
      load, and the UniProt pattern compiled once. Answers are unchanged (the harness
      against T015's build: every field equal, every number bit-equal). Time is measured
      with T046's bench.
- [ ] T017 [US2] **Parked: taken up only if the fixed Java ships, after Release100 (T049).**
      reactome/analysis-core: no hierarchy copy per analysis. Per-analysis counter arrays
      over the shared hierarchy, and the stored result built from them; the pool and its
      producer thread removed.
  - Answers unchanged against T016's build (bit-equal).
  - Seen failing: the harness with the result built from the wrong analysis's arrays
    (two at once).
  - Measured with T046's bench: latency alone and at 8 at once, and memory, against
    T016.
- [ ] T018 [US2] Pin the fixed Java for Release100 (after T015 and T015a, without the parked T016
      and T017): the analysis-core commit (and the parent and graph-core commits it
      builds with) that T005a's image, T007's exporter, the data builder and
      biomodels-mapper all use, recorded in `research.md` R4 and as T005a's build
      arguments. A published release of analysis-core follows when the
      `-SNAPSHOT` dependencies are released; it is off the critical path, and is a
      separate pull request in reactome/analysis-core when it comes.
- [ ] T018a [user] [US2] reactome/release-biomodels: pin the analysis-core commit (T018)
      that builds `analysis.bin` for Release100, in place of the default branch and the
      `latest` image. Checked by a dry run that the file's checksum matches one built
      from the pinned commit by hand.
- [x] T018b [US2] reactome/analysis-service: main made the real base — CI from pinned
      commits (analysis-service #26) and the PDF report's response fixed
      (analysis-service #24).
- [ ] T018c [US2] reactome/analysis-service: what T018b left open.
  - Batik 1.18 and FOP 2.10, which analysis-service #25 sets, move into reactome-parent
    (reactome-parent #21).
  - analysis-service onto the released parent, with Liberation Sans in place of the Arial
    files; #25 closed.
  - The report itself stays until every deployment routes reports to pdf-export (it is
    still made in Java where nginx sends /AnalysisService/ to Tomcat).
- [ ] T019 [US2] reactome/analysis-service: use the analysis-core commit pinned in T018
      (open question 1 decides whether analysis-service #25 is merged first). The
      controller tests pass, and the harness against golden passes on T005a's image of
      it.
- [ ] T020 [US2] reactome/analysis-service: the error and fetch rules (research R4).
  - A token that cannot be decoded is 400, not 500. The 7-day rule's 410 and 404 are
    kept as they are.
  - URL submissions:
    - http and https only;
    - public addresses only, except those in a test-only allowlist setting, empty by
      default;
    - a size limit and a timeout;
    - a host's 4xx is 400, its failure or 5xx 502, and no answer in time 504.
  - Java's error envelope is kept. Each case is in the corpus (T006).
  - Seen failing against T019's build: the undecodable token (500); the loopback fixture
    fetched with the allowlist empty; the timeout case hanging past the gateway's limit.
- [ ] T021 [P] [US2] reactome/biomodels-mapper: built from source against the
      analysis-core commit pinned in T018. Count how many of its pathway mappings change
      against release 99's output, with the same data (counts only, in `research.md` R8).
  - It is not used in a release before Release100 (FR-015). The release that uses it is
    Release100's, in either outcome (research R8).
  - Release100 runs it in process, as the release runs it today. Its move to calling the
    service over HTTP is T051a–T051c, after Release100.
  - Before Release100, the BioModels cross-references its file would give
    (release-biomodels' `ModelsTSVParser`) are counted against spec 035's release check:
    no fewer than 90% of release 99's. A fall below it is reported to the owner before
    Release100, with the rows it loses traced to the fixes.
- [ ] T022 [server] [US2] The fixed Java on beta's candidate slot. T005a's image at T019
      and T020's commits runs in the slot: its own compose project from a `v100` checkout
      of its own, with its own gateway instance; beta's site stays on `main`.
  - The harness against golden passes (SC-001).
  - 8 clients for 100 rounds, each input distinct, give no failure (SC-003).
- [ ] T023 [US2] `documentation/declared-differences.md`: a new "AnalysisService
      (Release100)" section. Its rows are:
  - the #1492 FDRs;
  - the combined p-value with interactors;
  - the expression averages where several submitted rows map to one main identifier
    (T015a, T037a): one value per main identifier, its rows averaged first, where today's
    Java keeps one of the rows, which one differing between a fresh and a stored result
    (research R12);
  - p-values below about 1e-12;
  - the `llp` rule;
  - tie order;
  - an undecodable token as 400 (the existing row "An analysis token that cannot be
    read" covers content-node's; this row is the AnalysisService's own, and cites it);
  - a `resource` that names none as 400 (FR-024, the owner's of 25 Dec 2026): in the Node
    service, operations 3–8, 20–23 and 26–35 (T033b-2a, T034, T035, T036a, T038, T041a,
    each leaving its row here), where today's Java answers 200 (T008: `identifier-wrong-resource` and
    `token-wrong-input`). Added by the periodic review of 1 Jan 2027 (c): the records said
    "its row stays T023's", but this list did not name it;
  - the URL fetch rules (described by what they do).

  Each row carries the counts from T008 and T022, with Status "spec only" until it
  merges with the service. The summary table's total is updated, and the register's spec
  passes. Seen failing: the register's spec with the summary's count off by one.

- [ ] T024 [US2] **Parked: taken up only if the fixed Java ships, after Release100 (T049).**
      reactome/analysis-core: read the flat data file (contracts/data-file.md) as an
      alternative to Kryo, behind a setting. It was asked for earlier on 23 Dec 2026, so
      that C3 would compare languages rather than data designs; the decision rule
      (research R9) measures the Node service against today's Java instead, so no
      measurement uses it.

**Checkpoint**: a fixed Java exists, passes the harness against golden, and can ship
with Release100 on its own, at today's speed.

## Phase 5: User Story 3 - A Node AnalysisService on `v100` (P3)

**Goal**: every operation answered by the Node service, at parity with the fixed Java
under the harness.

**Independent test**: the replay of the whole corpus against the Node service and the
fixed Java, both against golden, exits 0 (quickstart, Story 3).

Each operation's task adds its operations' cases to the harness's run in CI. A local
stack, the data file from a small fixture release, sees each fail against a stub
answering 501 first.

- [x] T025 [US3] **(main)** (#1535) Move content-node's Java-compatibility helpers
      (`javaDouble`, `JavaHashMap`, Java's URL and Base64 decoding, and the parts of
      `java-text` an analysis needs) into `tools/java-compat/`, a shared module both images
      include, which joins `tools/load.spec.ts`'s `SERVICES`. The move is checked with
      `scripts/check-move.mjs`: nothing changed, missing, added or rebound.
      Every content-node spec's assertions, cases and fixtures pass unchanged (their import
      lines follow the move), and content-node's boundaries spec allows `tools/java-compat`
      alone.
  - The helpers the analysis core's parser needs (`String.trim`, `split`,
    `Double.valueOf` and `MessageFormat`'s grouping, as Java does them) sit in a
    browser-safe module of `tools/java-compat/`, with no `node:` import and no `Buffer`,
    which `tools/analysis-node/core/` may import (FR-029, research R6). The rest may use
    Node.
  - Seen failing: `check-move.mjs` with one helper's body edited during the move.
  - Done in #1535, on main (25 Dec 2026): 38 declarations moved, 0 changed, missing, added
    or rebound (`check-move.mjs`, extended to read `tools/java-compat` with content-node).
    "Pass unchanged" holds for every assertion, case and fixture. The import lines of 15
    content-node specs and of `deploy/java-library/convert-tokens.spec.ts` point at the new
    place, since shims re-exporting from the old modules would give content-node two paths
    to each helper. content-node's boundaries spec allows value imports from
    `tools/java-compat` alone (`COPIED_DIRECTORIES`) and holds the image's COPY of it.
    `tools/java-compat/boundaries.spec.ts` holds every module but `java-decoding` (which
    uses `Buffer`) to no built-in, package or computed `import()`; no `Buffer`, `process`,
    `require`, `global`, `__dirname`, `__filename`, `setImmediate` or `clearImmediate`,
    written bare or as a `globalThis` property; no `import.meta.dirname` or `filename`; and
    no `eval` or `Function` (in any module). The folder has no subdirectories. What T030
    adds, not moved here: Java's regex `\s`; `split` with a limit, if `InputFormat` uses
    one; `Double.valueOf`'s failure as Java's `NumberFormatException` with its message,
    where `javaParseDouble` returns `undefined`, if a 400 carries it; and MessageFormat
    quotes, format types and choice formats, if analysis-core's messages use them.
- [x] T026 [US3] **(main)** (#1537) The contract: `projects/contract/analysis.ts` gains a type for
      every JSON answer of the 39 operations. Each type is measured against answers
      recorded from today's Java (`tools/analysis-types/recorded`, the contract's rule
      "the type follows what is written"). `node tools/contract/generate.ts` is rerun
      and `known-problems.json` does not rise. Seen failing: the schema spec with one
      recorded answer's field renamed.
  - Done in #1537, on main (26 Dec 2026). `AnalysisRoutes` maps each of the 32 JSON
    operations (and the gateway's `counts`) to its 200 answer's type, with `AnalysisError`
    and `AnalysisSpringError` for the errors. Seven operations answer no JSON and have no
    type: 1 and 2 (text), 34–36 (CSV), 38 (gzip) and 39 (PDF; its 202 is
    `AnalysisReportAccepted`). `tools/analysis-types/analysis-model.spec.ts` compiles
    every recorded answer as its operation's type, requires a recording for each, and
    fails on an optional field no recording leaves out unless it is listed with a reason
    (`compile.ts`'s `optionalFields`). The recordings are the e2e HARs, the earlier
    `recorded/*.json` and `recorded/operations.json`, recorded from today's Java on
    loopback from the site's example inputs (its stored result's `server` is rewritten,
    as `recorded/README.md` says). Measured from them: a stored entity always carries
    `mapsTo` and a stored not-found identifier never does; `FoundEntities.interactors` is
    always written (`[]` without interactors). Recorded on the way, for T020 and T043: an
    undecodable token answers 500, and an empty `POST /identifiers/` gets Spring's own
    error body. The writer-side types are `@public` for knip until the service's writers
    (T033 on) read them. `known-problems.json` did not rise; the AnalysisService's OpenAPI
    description stays T042's.
- [x] T027 [US3] (#1539) The flat data file: `deploy/analysis-export` gains `flat` mode
      (contracts/data-file.md: every species, projection to every species as
      `(species, entity)` pairs, interactors, the checks).
  - `tools/analysis-node/core/source.ts` is the interface that hands the core the
    file's bytes and their SHA-256. `core/data.ts` reads the sections from them as
    typed-array views and checks the version, the release and the digest against the
    header, with no Node API (FR-029).
  - `tools/analysis-node/data-file.ts` is the service's source: it hashes the file with
    `node:crypto` while reading it, then copies it into one `SharedArrayBuffer`. The
    digest is taken before the bytes reach shared memory, since Web Crypto refuses a
    view on a `SharedArrayBuffer` (research R6).
  - Their specs use a fixture file the exporter writes.
  - Measured on release 99's data and recorded in `research.md` R7: size (measured again
    with every species' projection pairs, not human only), export time and peak, and
    load time.
  - Seen failing: a fixture with a bad checksum, a wrong release and an unknown version,
    each still loading with its check removed; the exporter writing a file with one
    multi-route pathway's routes made to disagree.
  - Done in #1539, on v100 (26 Dec 2026). `Dump flat --data … --out …` (`Flat.java`) writes
    `analysis_v<release>.flat`; the image sets `ANALYSIS_CORE_COMMIT` for its header
    (`image.spec.ts` holds it). The format as built is in contracts/data-file.md, which
    now says it section by section. What differs from the contract as first written, each
    for a reason given there: a key's entities and interactors are `(resource, index)`
    pairs (the key's resource is reported with each identifier found); a reaction table,
    and each entity's and interactor's reactions a list per pathway row; interactors as
    accession, pathways, what they interact with and reactions; four totals and three
    ratios per counter slot, with `pathways.present` for absent counters and null ratios;
    species by database id, not in Java's order. `FlatTest` writes the fixture
    (`deploy/analysis-export/src/test/resources/fixture.flat`, 6,319 bytes, committed) and
    holds it byte for byte; the reader's specs read it. `core/data.ts` checks the layout
    too (sections missing, unknown, mistyped, out of bounds or unaligned; columns and list
    offsets that do not fit). A browser-safe boundary for `core/`
    (`core/boundaries.spec.ts`) reuses java-compat's walk, moved into `tools/browser-safe.ts`
    for both specs; T032 widens it. `tools/load.spec.ts`'s `SERVICES` gains `analysis-node`
    and `analysis-node/core`. Release 99's measurements are in research R7: 132 MiB, export
    49–56 s at a 3.4–3.5 GiB peak, load 0.56–0.69 s. Seen failing: each of the reader's
    version, release and checksum checks removed, and its spec's file then loaded; the
    exporter's route check removed, and `FlatTest` writing the skewed release; in a core
    module, a `node:fs` import, an `fs` import, a `Buffer` use and a computed `import()`,
    each caught by the boundary spec.
  - The review of #1539 (26 Dec 2026), fixed in it: the digest covers the sections, not the
    header, so swapped or moved section offsets loaded; the reader now holds the section table
    to the exporter's layout (each section once, in order, each where the one before ends, the
    last at the file's end), and the contract says why that and not a digest of the header. A
    header that is not UTF-8 is a `DataFileError`; every list needs its offsets, and a
    resource's kind is 0, 1 or 2. Each of the reader's 31 checks, mutated from a kept copy, is
    now caught by a case of its own (22 had survived), among them a TextDecoder that refuses
    shared views, as some browsers do, and a file that shrinks while read. The exporter's four
    count checks, which counted the loop that wrote, are gone; `FlatTest` refuses each other
    defect (routes differing in species, stable id, name or `inDisease`; an unplaced ancestor or
    interactor pathway; an entity outside those loaded; a reaction with two stable ids), and a
    failed write leaves no `.partial` file; each of those 10 checks mutated is caught. The
    fixture's bytes did not change.
- [ ] T028 [user] [US3] reactome/release-biomodels: a containerised step after
      `analysis.bin` that runs `analysis-export flat` (image from this repository's
      registry) and puts the file beside `analysis.bin`. The pipeline's own checks fail
      when the file is missing or its checksum fails. Done before Release100's first dry
      run; removed again if Java is chosen (T050).
- [x] T029 [US3] (#1547) The service's skeleton:
  - `tools/analysis-node/` (`server.ts`, `registry.ts`, `settings.ts`, a boundaries
    spec, a route-order fixture, as content-node);
  - `/health` (release, format version, checksum, ready);
  - the two `database` operations (contracts/operations.md 1–2);
  - `deploy/analysis-node/Dockerfile`;
  - an `analysis-node` compose service with its own gateway instance under the
    `analysis-candidate` profile, loopback only;
  - `tools/load.spec.ts`'s `SERVICES` already names `analysis-node` and
    `analysis-node/core` (T027); `server.ts` and the other modules at the top of
    `tools/analysis-node/` are loaded from then on.

  Seen failing: `/health` ready on a refused data file; the boundaries spec with a family
  importing another.

  - Done in #1547, on v100 (26–30 Dec 2026). The modules: `server.ts` (/health, the 406 →
    503 → handler order, Spring's 404 and 405, CORS, the 500), `registry.ts`,
    `settings.ts`, `endpoint.ts`, `data-state.ts` (loading, ready, or not ready and why),
    the shared `answers.ts` (text, Java's `AnalysisError` envelope with its trailing
    newline, Spring Boot's error JSON) and `spring.ts` (the Accept against a mapping's
    one type), and the first family, `database-endpoints.ts`. `/health` is 200 with
    `ready`, `release`, `formatVersion` and `checksum` (the header's `sha256`); not ready it
    is 503 with `problem` and `message`, and every operation is a 503 in Java's envelope.
    `/database/version` answers the header's `release`; `/database/name` the setting
    `ANALYSIS_DATABASE_NAME`, `reactome` by default, as the header does not carry
    DBInfo's name (contracts/operations.md, Notes, says all of it). The image installs
    express alone from the root lock and copies `tools/java-compat` beside the service
    for T030's parser (`tools/browser-safe.ts` is the specs' only); it is a leg of Tests'
    images job and of the publish, its `main` and release tags (`tools/workflows.spec.ts`),
    and spec 032's server override names both services.
    Compose: `analysis-node` and `analysis-node-gateway` under `analysis-candidate`, host
    network on loopback, nothing published, the flat file read-only and required, the
    gateway's report secret the candidate's own (`ANALYSIS_CANDIDATE_SECRET_FILE`), held by
    `deploy/analysis-node/compose.spec.ts`. Not run on beta (T002 first). Seen failing:
    `/health`'s not-ready branch answering `ready: true`, and its status always 200 (each
    caught by the five refused-file cases); a real `token-endpoints.ts` importing
    `database-endpoints.ts`, and the family rule removed from the boundaries spec; the 406
    check removed; and in compose, a published port, root, a writable data file and a
    gateway upstream not moved with the port.
  - The review of #1547 (30 Dec 2026), fixed in it. The compose spec holds the candidate
    gateway's default secret to a file other than the site gateway's default, and refuses
    any `ANSWER_*` setting in its environment (the gateway reads `ANSWER_IDENTITY_SECRET`
    before any file); each was seen passing before and failing after. The boundaries spec
    refuses a package a runtime module loads that the Dockerfile does not install, and a
    file read relative to a module (`new URL('…', import.meta.url)`,
    `import.meta.resolve`) outside what the image copies, as content-node's reads them;
    seen failing with `neo4j-driver` imported, and `../../package.json` read, in
    `settings.ts`. `ANALYSIS_RELEASE` and `ANALYSIS_NODE_PORT` take decimal digits alone
    (`0x63`, `99.0` and `99` are refused), and one set to anything else is a `settings`
    problem, not ready, never a default taken quietly (`settings.spec.ts`; seen failing with
    `Number()`'s parse back, and with the port's problem dropped). Java's hidden
    `/database/info` is not answered: the data file holds neither the graph's name nor its
    checksum, so it is a declared difference, not a port (operations.md, Notes).
    `e2e/release/database-agreement.spec.ts` says its name comparison checks a setting,
    not data, against this service; a name in the header is noted for the format's next
    version (data-file.md). Not ready, an `OPTIONS` is 200 and an unknown path 404, not
    503 (operations.md, Notes). Publishing the image waits on T029a and T029b.

- [x] T029a [user] [server] [US3] The registry repository for `analysis-node`, made by
      hand as spec 032 T010 made one per image, and the CI role's grant to push to it.
      The server's session makes it (owner, 30 Dec 2026). Done 30 Dec 2026: the public
      repository `analysis-node` exists, made as `analysis-gateway`'s, and the CI publishing
      role may push to it as to the others. T029b may go in.
      Before T029b: a publish leg for an image whose repository does not exist fails every
      `main` publish, and then the `main`-tag job moves no image's `main`.
- [x] T029b [US3] **(main)** (#1558) After T029a: `publish-images.yml`'s `analysis-node` leg on
      `main`, conditional on `deploy/analysis-node/Dockerfile` existing at the commit
      tested (`main` has no such file until `v100` is merged). The publish runs `main`'s
      copy of the workflow (`workflow_run`), so until this is merged no `v100` commit gets
      an `analysis-node` image, and T045 and T047 run an image built on the server. The
      `main`-tag job and `tools/workflows.spec.ts` follow the condition.
  - **Release100's tag depends on it.** `v100`'s `tag-release.yml` names `analysis-node`
    (T029), and `tag-release.sh` refuses a release unless every image it names has the
    commit's tag. It runs only from `main`, for a commit on `main`, so no tag is made from
    `v100` and nothing breaks before the merge; once `v100` is merged, every release tag,
    Release100's first, needs the `analysis-node` image of its commit. So T029a and T029b
    are done before `v100` is merged into `main`, or, if Java is chosen (T050), the image
    leaves the lists with the service.
  - Done in #1558, on `main` (31 Dec 2026). A step after the checkout records whether the
    Dockerfile is in the commit; the leg's credentials, sign-in and build run only when it
    is, so on `main` the leg signs in to nothing. The `main`-tag job leaves `analysis-node`
    out by the same test at the same pinned commit. `tag-release.yml`'s `IMAGES` (which `tag-release.sh` reads) and `tests.yml`
    gain `analysis-node` with `v100`'s merge, as `v100` already names it; the spec holds
    both ways (naming it on `main` fails, leaving it out on the merged tree fails). The
    main→`v100` merge after it met one conflicting line in `tools/workflows.spec.ts`,
    resolved to `main`'s (`...['analysis-node'].filter(present)`).

- [x] T030 [US3] (#1549) The input parser, `tools/analysis-node/core/parse.ts`: analysis-core's
      `InputFormat` (headers, expression columns, warnings, errors). It follows Java's
      `String.trim`, `\s`, `split` and `Double.valueOf`, and `MessageFormat`'s grouping,
      through java-compat's browser-safe module (T025).
      Every parser error is a 400 in Java's envelope. Its spec takes the cases from
      analysis-core's code and from recorded Java answers. Seen failing: a trailing empty
      column kept; "Line 1204" without grouping.
  - Done in #1549, on v100 (30 Dec 2026). `parseSubmission` is `InputFormat.parseData` and
    `Response` at `74e3ffe`, step for step: lines split at LF or CRLF, never a lone CR, the
    empty lines at the end dropped; one non-blank line a list split at `\s`, commas and
    semicolons under the header `[""]`, refused if it starts `#` or `//`; otherwise the first
    line not empty (a line of spaces counts) a `#`/`//` header split at tabs, commas and
    semicolons, each name trimmed and escaped by commons-lang3 3.12's `escapeJava` (the
    parent's version), or a predicted one: three or more non-numbers a header (warning, names
    not escaped), fewer a data line under `["", "col1", …]` (warning), its column count Java's
    split's, so a leading separator is a column. Data lines: Java's trim, an empty one a
    warning, one of separators alone passed over, another column count an error (all
    collected, then a `SubmissionError`, 400), a value outside `Double.valueOf`'s grammar a
    warning that drops the line, the identifier itself not trimmed again; later lines with an
    identifier already read dropped silently (`LinkedHashSet`, equal by id). Messages through
    `messageFormat`, grouped. `sampleName` and `expressionColumnNames` are `UserData`'s;
    `AnalysisIdentifier`'s `null` values never come from the parser (a line with a bad value
    is dropped), so `exp` is numbers alone. java-compat's `java-strings.ts` gains `JAVA_SPACE`
    (regex `\s`), `javaTokens` (StringTokenizer) and `escapeJava`; InputFormat uses no
    `split` limit, no MessageFormat quotes or format types, and no answer carries
    `NumberFormatException`'s message, so none of those was added. The spec compares, with
    Java's recordings: sample name, expression columns, the type they make (AnalysisHelper
    line 114), warnings, the not-found count as a bound, and every `{ id, exp }` an answer
    reports (found, interactors, not found) against the values read, for demo.tsv,
    gene-name.tsv, metabolomics.tsv and uniprot.tsv (`recorded/`, the end-to-end recordings'
    analyses and not-found lists), `/identifier/P04637`, and uniprot.tsv's 60 mapped
    identifiers; the replay's demo fixture (demo.tsv's identifiers a line each,
    reconstructed: the text was not recorded) to the same identifier set; research R12's
    averages, bit-equal from microarray.tsv's rows; and the corpus's 35 text submissions Java
    answered 200 all parse. Seen failing, each from a kept copy: 28 mutants, one or more per
    rule (header found after trimming; JavaScript's `\s`; the header split at spaces;
    later `#` lines dropped; the header the first non-blank line; empty lines unreported;
    JavaScript's trim; the identifier trimmed; `Number()` for values; "Line 1204" without
    grouping; the predicted header at more than three; a bad value's column counted from 1;
    the first error alone; a `#` single line accepted; a trailing empty column kept; a
    leading separator not a column; a line with a bad value kept; the last duplicate kept;
    duplicates case-insensitive; a lone CR a line break; trailing empty lines kept; names
    not escaped; a byte order mark stripped; only `""` refused as empty; single-line
    identifiers untrimmed; and in java-compat `JAVA_SPACE` as `\s`, the vertical tab a
    delimiter, U+0080 unescaped). Left for T045's parity run, never recorded from Java: every
    warning and error but "Missing header" (empty lines, removed lines, column mismatches,
    the potential header, the `#` single line, the empty text), a `#` header with non-ASCII
    or control characters, CR-only and CRLF texts, a byte order mark, and grouping past
    line 999. For T033: the parser reads a string; Java decodes a text/plain body with Spring
    Boot's UTF-8 but a form's file with `IOUtils.toString`, the JVM's default charset.
    MessageFormat groups by the Java server's default locale; the port writes English's
    grouping (T025's `messageFormat`), which T045 confirms against the deployed service.
  - The review of #1549 (30 Dec 2026) ran analysis-core's own `InputFormat` and `Response`
    on JDK 11: they agreed with the port on 55 built and 3,000 random inputs, and
    `escapeJava` on all 65,536 BMP units. Fixed in it: `javaParseDouble` (from T025, read by
    content-node's `spring.ts` and `body.ts` too) computed a hexadecimal value in doubles,
    overflowing or underflowing on the way (`0x0.0001p1030` Infinity, `0x100000p-1090` 0, a
    300-digit fraction NaN); it now builds the value in BigInt and rounds once, ties to even,
    with subnormals and overflow as Java's, held to JDK 11's bit patterns for 19 texts. The
    predicted header's trim now has a case (`a\u0001 b c`); the spec's messages are Java's
    patterns copied from Response.java as literals, not parse.ts's constants. Seen failing,
    each from a kept copy: the hexadecimal value in doubles as before, ties away from even,
    the subnormal floor removed, the predicted names untrimmed, and two message texts changed.
- [x] T030a **(main)** (#1555) Three fixes content-node needs on `main`, the production
      service, now rather than at the `v100` merge (the periodic review of 30 Dec 2026;
      the owner said yes on 30 Dec 2026):
      two java-compat fixes `v100` already has, and one in content-node's `body.ts`. The
      java-compat changes are copied from `v100` byte for byte, and the specs go into files
      `main` already has, so the next merge between the branches meets the same lines on
      both sides. It changes content-node's answers on `main`, which this file's rule keeps
      for `v100`, so it waited on the owner's yes, given on 30 Dec 2026. Without it, the
      first two would have reached `main` with the `v100` merge, and the third (case 7 of
      T032a's list below) would have stayed as it was: no other task fixed it.
  - `tools/java-compat/java-strings.ts`: `javaParseDouble`'s hexadecimal branch
    (`hexDouble`, #1549's review). content-node reads an Accept's or a Content-Type's
    quality with it (`body.ts`'s `mediaType`, `spring.ts`'s `parseQuality`), and on `main`
    `q=0x0p1024` and `q=0x1.` followed by 300 zeros and `p0` reach NaN, so a Content-Type
    Spring 5.3 reads as quality 0.0 or 1.0 is refused as an invalid media type, and
    `q=0x100000p-1090` is 0 where Java's is 7.9E-323.
  - `tools/java-compat/java-hashmap.ts`: `computeIfAbsent` in a tree bin (#1550's review).
    On `main` it throws, a 500 if reached; content-node's reaction layout calls it on maps
    whose keys never fill one bucket with eight, so no answer is known to reach it.
  - `tools/content-node/body.ts`, `plainTextCharset`: Spring takes a body's charset from
    the last parameter spelt exactly `charset`, even when a later `Charset` replaces it in
    the parameters (`text/plain;charset=ISO-8859-1;Charset=UTF-8` reads ISO-8859-1, Spring
    5.3.24 on JDK 11); content-node reads it from the parameters as replaced, so UTF-8.
  - The specs go with them, each in a file `main` has, as #1551 left them on `v100`:
    `tools/content-node/media-type.spec.ts`'s hexadecimal cases (the bit patterns of 19
    texts under `javaParseDouble`, and two hexadecimal qualities `consumesProblem` takes)
    and `tools/content-node/java-hashmap.spec.ts`'s two tree-bin cases held to JDK 11,
    copied as they are; and a new case in `media-type.spec.ts` for the charset, added on
    `v100` too by the next `main`-into-`v100` merge. Seen failing on `main`'s code as it
    is: the bit patterns, both qualities, both tree-bin cases, and the charset case.
    (`q=0x100000p-1090`, 0 on `main` where Java's is 7.9E-323, is not seen through
    `consumesProblem`, which only judges the range; the bit patterns hold it.)
  - **Before T032a's move.** Both touch `body.ts`: this fixes `plainTextCharset`, and the
    move takes `mediaType`, which it calls. If the owner says yes, this lands first and
    the move takes the fixed code; if not, the move goes ahead and case 7 stays open here.
  - Done in #1555, on `main` (30 Dec 2026). The two java-compat changes are `v100`'s byte
    for byte: the main→`v100` merge after it changed neither file. `plainTextCharset`
    reads the last parameter spelt exactly `charset` through a new `givenParameters`,
    which `mediaType` shares. Measured against Spring 5.3.24 on JDK 11 (28 headers,
    `parseMediaType` and `StringHttpMessageConverter.read`): content-node gives Spring's
    answer or its error on each. Hex parsing matches JDK 11's `Double.valueOf` bits on
    20,031 texts; the tree bin matches JDK 11's `HashMap`. Seen failing on `main`'s code:
    3 cases in `media-type.spec.ts`, 2 in `java-hashmap.spec.ts`.
- [x] T030b **(main)** (#1561) Two more of content-node's charset readers take `charset` from the
      case-insensitively merged parameters, where Spring takes the last parameter spelt
      exactly `charset` (#1555's review, measured on Spring 5.3.24 and JDK 11): a form
      part's charset (`multipart.ts`, where Spring's `determineEncoding` uses
      `parseMediaType(...).getCharset()`: for `charset=ISO-8859-1;Charset=UTF-8` Java
      reads "Ã©" where content-node reads "é"), and the produced `Content-Type`
      (`spring.ts`'s `stringContentType`: for an Accept of
      `charset=ISO-8859-1;Charset=UTF-16` the header differs, the body bytes do not). Both
      read through `givenParameters` (T030a), exported for them; each seen failing first. Rare;
      before or with T032a's move, which takes `multipart.ts`.
  - Done in #1561, on `main` (31 Dec 2026). `givenParameters` is exported; a form part's
    charset and an Accept part's charset (kept per negotiated type, so a type Spring
    rebuilds resolves its charset again) read through it. Measured against Spring 5.3.24
    in embedded Tomcat 9.0.69 on JDK 11: of 9 form parts, 4 split before and none after;
    of 22 Accepts, 10 split before (one a 500 where Java answers 200) and none after; the
    review's own probes, 19 part types and 28 Accepts none of them the author's, all
    match. Nine form cases re-recorded from Java (`multipart-java.json`).
- [x] T031 [US3] (#1550) Identifier mapping, `core/mapping.ts`: lookup, UniProt isoform
      expansion, and projection on and off, for every species. The four `mapping`
      operations without URL (contracts/operations.md 11–14). Corpus cases pass against
      the fixed Java. Seen failing: isoform expansion removed (the `isoform` cases);
      projection ignored.
  - **For the owner** (the periodic review of 26 Dec 2026): Java walks a key's entity
    nodes in `HashSet` order, and `EntityNode.hashCode` hashes the modifications, which
    the data file leaves out. Where two main identifiers then fall in one bucket of an
    answer's `HashSet`, the one Java met first comes first, and the file cannot say which
    that was. In `recorded/operations.json`, all 68 `ids` lists of more than one id are in
    `HashSet` bucket order, and 10 of them hold two ids in one bucket. Either the corpus's
    answers are measured for whether that order follows the entity nodes' before T031
    and T035 rely on it, or the next format version writes each entity's Java hash (an
    `i32` column, 0.5 MiB on release 99).
  - Done in #1550, on v100 (30 Dec 2026). `core/mapping.ts` (browser-safe) and the
    `mapping` family, `mapping-endpoints.ts`, with a shared `body.ts` (a text body as
    Spring's StringHttpMessageConverter reads it; an upload's parts as commons-fileupload
    finds them on a well-formed body, and its refusals of no boundary, a boundary too long,
    headers or content not ended), `spring.ts`'s Content-Type and Boolean parameter, and
    the server's order of Spring's checks: an upload's refusal, then 415, 406, 503, the
    handler; strict routing with Spring's trailing slash added, never removed (`/mapping`
    is 404, `/mapping/projection/` answers). Ported from analysis-core `74e3ffe`:
    `IdentifiersMap.get(String)` (upper-cased exact key) and `get(AnalysisIdentifier)`'s
    `expandIdentifierWithPolimorfism` (`isoformKeys`, for T033); `EntityNode.getProjection`;
    `IdentifiersMapping.getMapping` and `run`; `MappedIdentifier`'s and `MainIdentifier`'s
    equality and hashCodes; `InteractorNode.getInteractsWith()` (`MapSet.values()`); and
    analysis-service `9b147e1`'s MappingController, `AnalysisHelper.getMapping` and
    `getUserData`, and HandlerExceptionResolverImpl. The mapping operations look a key up
    exactly: Java adds no isoforms there (`P04637-2` maps to nothing in release 99, and
    `P21802` to its isoforms only because its own key names them); the expansion goes from
    an accession to its isoforms, never back, and only in the analyses. So the corpus's
    `isoforms` case is an `identifiers` one, T033's; here the expansion is held by
    `isoformKeys`'s spec. `AnalysisMappedIdentifier.resource` is now a string, as measured:
    an entity's can be `NCBI_NUCLEOTIDE` and an interactor key's `INTACT`, which
    `AnalysisResource` does not list; the two types lost their `@public`.
  - **The oracle.** The fixed Java (T018) does not exist yet, and the mapping operations
    are not touched by defects (a)–(e), so today's Java is the oracle; **the run against the
    fixed Java is still owed, folded into T045.** Release 99's flat file was written again
    as T027 wrote it (offline, `--network none`, a 5 GiB container, analysis.bin
    read-only; the same digest, `326192d9…`), by the exporter's `Flat` compiled against the
    deployed AnalysisService's own jars, which in the same run gave Java's own mapping
    answers (IdentifiersMapping, Jackson with `NON_NULL`) for eleven inputs (the site's
    uniprot, demo, gene-name, chebi and metabolomics examples, the corpus's human, mouse
    and yeast synthetic sets and its identifier list, and a list of isoforms, gene names,
    lower case and unknowns), each with projection, interactors and `importableOnly` on and
    off. Measured against them (the file deleted after): every answer has Java's content
    (the identifiers, each one's main identifiers and interactors and what they interact
    with); 46 of the 80 are byte for byte Java's, and the 34 others differ only in order,
    in 110 of their `mapsTo` lists and 124 of their 2,496 `interactsWith` lists, all
    within a bucket (below); the outer order is Java's in all 80. The six recordings in
    `recorded/operations.json` (uniprot.tsv's first ten, by text, upload and address,
    projected and not, with interactors) are matched byte for byte, and the Java run gives the two by text again; over HTTP, the corpus's six mapping cases of these operations
    (`mapping`, `gsa-mapping-projection`, `mapping-importable-only`, `mapping-form`,
    `mapping-form-projection`, `mapping-empty`) are Java's byte for byte and the seventh,
    `mapping-projection-interactors`, differs in order only. The corpus's mouse identifier list, which the parser refuses, is refused with Java's messages.
  - **B-L1, measured.** The 10 `ids` lists of `recorded/operations.json` with two ids in
    one bucket are all interactors' `interactsWith` (found/all and found/interactors), not
    entities': their ids are copied out of the pathway's `MapSet<MainIdentifier, …>`,
    whose hash (`31 * resource + id`) holds no modifications. **Reproducible for 10 of 10**, derived from the recordings by the rule: within a bucket of the ids' `HashSet<String>`, the ids come in that
    map's bucket order (a `computeIfAbsent`-built `HashMap` of 51 keys, so 128 buckets, for
    R-HSA-162582; 38 and 39 keys, 64 buckets, for the other two pathways); and the two such
    pairs of gene-names.json (FGFR2's isoforms) likewise, from the identifier's
    `HashSet<MainIdentifier>`. T035 and T036 implement it. The entity nodes' order enters
    the mapping operations instead, and there, measured over every key of release 99 with
    projection off and to human (5,305,238 answers): 50,546 have two main identifiers in
    one bucket of `mapsTo`, and 34,206 of them (68 %) come out in Java's order with the
    entity nodes ordered by `EntityNode.hashCode` with no modifications, against 15,433
    in the file's order; reversing the order of ties changes it by 2 %, so what is left
    is the build's order, not a rule. Interactors: 5,895 of 21,273 have two of
    `interactsWith` in one bucket, and 4,970 come out in Java's order, the pathways of
    `MapSet<Long, …>` simulated; of the 2,596 ties inside one pathway's set, 1,287 are in
    ascending order, chance. So the order of two main identifiers in one bucket of
    `mapsTo` or `interactsWith` stays **the open B-L1 question** for these answers (here the
    file's order is taken), and no hash column was added: the owner's decision. A column
    would settle `mapsTo` only where the ties are the entity nodes', and
    `interactsWith` not at all (its ties are the load's order inside each pathway's set).
    `core/mapping.spec.ts` shows a tie Java orders by the nodes' hash, against the file's
    order, and that a modification reverses it.
  - Seen failing, each from a kept copy: isoform expansion removed from `isoformKeys`;
    projection ignored; isoforms added to the mapping's lookup; `computeIfAbsent` replaced
    by put (the outer order of fourteen identifiers, among them `Aa` and `BB`, one hash);
    the entity nodes in the file's order; `importableOnly` ignored; the 415 check removed;
    the trailing slash matched both ways; a blank flag read as false. The orders the specs
    expect are Java's, measured on JDK 11 with analysis-core's own `MapSet`,
    `MappedIdentifier`, `MainIdentifier` and `EntityNode`.
  - **The review of #1550** (30 Dec 2026), against Spring 5.3.24, commons-fileupload 1.4
    and JDK 11, fixed in it:
    - An upload of many fields of one name was read in quadratic time (80,000 took 122 s,
      `/health` waiting behind it), and every upload was read twice: the fields now grow
      in place and the form is read once per request. Commons-fileupload 1.4 bounds
      neither the parts nor their count (its `fileCountMax` came in 1.5), so neither does
      this.
    - The outer order for 13, 25, 49, 97… identifiers: every `rtn.add` in `getMapping`
      is a `computeIfAbsent`, which doubles a table already past three quarters full, so
      when the identifier that passes the threshold is the last and maps to something,
      Java's table grows there. `mapIdentifiers` calls it again for each identifier that
      maps; held to JDK 11 for 13, 25 and 97 identifiers on the fixture
      (`fixtures/mapping-order-jdk11.json`; no set of 49 with the mapped identifier last
      was found among the 5,000 tried).
    - Sixteen identifiers of one hash (`{Aa,BB}^4`) were a 500: java-compat's
      `JavaHashMap.computeIfAbsent` refused a tree bin. It now finds or adds the key there
      as JDK 11 does (`getTreeNode`, then `putTreeVal`, the existing port), held to JDK 11
      for 18 and 34 identifiers, 16 and 32 of them in one bin.
    - A Content-Type parameter with no `=` (`text/plain;`) is passed over, as MimeTypeUtils
      does, so `multipart/form-data; boundary=XX;` finds `XX`; a charset not read here is
      Spring's 415 when the mapping is matched, before the body and the Accept; the JDK's
      other names for the three charsets (`l1`, `cp819`, `ISO8859-1`, `ANSI_X3.4-1968`,
      `UTF8` and the rest, from JDK 11's `Charset.aliases`) are read. A body with a
      Content-Encoding is read as sent, as Tomcat reads it (it was Express's 400). A blank
      flag is judged after the parser, where Java unboxes it. `/health/` answers again.
    - Specs for what survived: the first file of a field kept, `interactors=&interactors=`
      (two empty values, no default), and the upper-case `\u001F`.
    - Seen failing, each from a kept copy: the fields copied per value (the 40,000-field
      upload past its 5 s); the second `computeIfAbsent` dropped (13, 13, 25 and 97); the
      tree bin refused (18, 34, and the sixteen over HTTP); a parameter with no `=`
      refused; the charset not judged at the match; the JDK's aliases dropped; the body
      read by `express.raw` (the encoding, and the 413); a blank flag judged before the
      parser; the last file kept; the empty value's default without the single-value
      check; the lower-case escape; `/health` strict.
    - Not fixed, for the record: `String.toUpperCase` in Node's Unicode differs from JDK
      11's (Unicode 10) on 184 code points added since, so a key with one of them can be
      looked up differently. The release-99 comparison above was made before these fixes;
      none of its inputs reached a boundary of the outer order or a tree bin (its outer
      order was Java's in all 80).
  - **For T045** (not recorded from Java, no request made): a malformed upload beyond the
    refusals above (content-node's `multipart.ts` reads them: `,` among the Content-Type's
    parameters, folded headers, RFC 2047 names, nested parts) and an upload to a path no
    operation matches (Java resolves it before the 404); a file in a charset other than
    UTF-8 (`IOUtils.toString` reads the JVM's default); the 413 for an upload past 50 MB;
    Spring's 415 and 400 bodies on the AnalysisService (taken as its 406's and 404's); an
    upload's fields as the flags' values.
  - **Owed by T032a:** Apache Tika's judgement of an uploaded file. Java refuses a file it
    does not call text (415); here such a file is parsed and mapped (200). T032a moves
    content-node's reader and Tika port into java-compat and makes `body.ts` use them.
    Done by T032a (#1565).
  - **For the owner:** the brief's "isoform expansion, P04637-2 to P04637" is not what Java
    does (above).
- [x] T032 [US3] (#1552) The analysis core, its statistics and the worker pool:
      `core/statistics.ts` (stdlib `betainc` upper tail; BH with one entry per pathway in
      all three lists, in the fixed Java's steps), `core/analysis.ts` (one analysis over
      per-analysis typed arrays), `pool.ts` and `worker.ts` (4 workers, each running
      `core/analysis.ts`, a queue), and their specs.
  - The tail is checked against `golden.ts` on 10,000 random (n, p, k) at 1e-10.
  - The core runs in Node and in browsers (FR-029, research R6). The check covers
    every module under `core/`, T027's, T030's and T031's too:
    - `core/tsconfig.json` with `types: []` and `lib` ES2024 and WebWorker, run by the
      type check, so a Node type does not compile in `core/`;
    - lint's `no-restricted-globals` on `core/**` for the globals `tools/browser-safe.ts`
      refuses: `Buffer`, `process`, `require`, `global`, `__dirname`, `__filename`,
      `setImmediate` and `clearImmediate`;
    - `core/boundaries.spec.ts` (T027), on the walk `tools/browser-safe.ts` shares with
      java-compat's boundaries spec, widened to: a core module imports only other core
      modules, `import type` from `projects/contract`, java-compat's browser-safe modules
      (judged through every import they make, the periodic review of 26 Dec 2026) and the
      named browser-safe packages (at first `@stdlib/math-base-special-betainc`); `node:`
      and bare built-ins (`fs`), computed `import()`, `require`, `import … = require`,
      `createRequire` (a built-in's) and computed specifiers are refused, and so are
      globalThis and import.meta used other than by a name written out;
    - `core/browser.spec.ts`: esbuild, added as a direct dev dependency, bundles every
      core module as an entry point for the browser platform, and the bundle runs one
      analysis on a fixture data file in a `node:vm` context given only web globals.
  - Seen failing: 1 − cdf in place of the upper tail; BH with integer division; an
    analysis run on the main thread (a spec asserts the event loop stays free during a
    long analysis); in a core module, each of a `node:fs` import, an `fs` import, a
    `Buffer` use and a computed `import()`, each caught.
  - The stdlib dependency is audited and its package count recorded in the pull request
    (research R5).
  - Done in #1552, on v100 (30 Dec 2026). `core/statistics.ts`: `upperTail` is stdlib's
    `betainc(p, k, n - k + 1)`, I_p(k, n - k + 1); `pValue` is `calculatePValue` with that
    tail and Java's edge rules (T015: a ratio of 1 is 0, k = 0 is 1; past n, 0);
    `benjaminiHochberg` is `setFDRWithBenjaminiHochberg` with fix (a)'s
    `p * ((double) size / (i + 1))` (analysis-core #15's line) and fix (d)'s order (p, then
    database id), the last FDR its p-value. `core/analysis.ts`: `EnrichmentAnalysis.analyse`
    and `setResultStatistics` for entities: each identifier through `isoformKeys` and
    `project`, the sample's main identifiers by resource and identifier, each entity's
    pathways and every ancestor (`PathwayNode.process`) with the reactions of the pathway it
    is in; found per resource by resource and identifier, in the two TOTALs by identifier
    alone (`AnalysisIdentifier.equals`), the importable ones without the auxiliary
    resources; reactions likewise; n per slot with the not found; a p-value where a slot
    with a counter found anything, k the found count (fix (c)'s definition) and the entities
    ratio; FDRs in the three kinds of list, each pathway once (fix (b)), **per species'
    hierarchy**, as `HierarchiesData.setResultStatistics` loops. It works over arrays of its
    own with stamps per pathway (research R6), and hands on, in typed arrays, what T033 and
    T035 read: the not found, the sample, per pathway and slot the counts, p-values and
    FDRs, and per pathway what was found (identifier, key resource, main identifier) and its
    reactions (resource, reaction). Interactors (T036) and expression (T037) are those
    tasks'. `pool.ts` and `worker.ts`: 4 worker threads by default (`POOL_SIZE`), each
    holding views on the one SharedArrayBuffer through `readData`, a first-in-first-out
    queue bounded at 64 by default (`QUEUE_LIMIT`), results transferred (`answer`). A failed
    analysis rejects its promise and the worker goes on; a dead worker fails its task and is
    replaced, a replacement that fails to start tried again after a doubling delay (200 ms,
    5 tries by default); a worker that answers a task it was not given fails the task it
    holds and is replaced. A refused file at the start fails `ready`. When no worker is left
    and none can start, or past the queue's bound, an analysis is refused with a
    `PoolUnavailable` (`status` 503, for T033 to answer as the service's 503), and
    `health` says whether the pool is available, its workers, what waits and why not.
    `poolWorkers` hands the specs the threads to stop one; the service's boundaries spec
    refuses it named anywhere but `pool.ts` and specs. Not wired into the server yet: T033's
    operations take it. `spec-support.ts` holds mapping.spec's data-file
    builder, widened for pathways, counters and reactions, which only specs import (the
    service's boundaries spec).
  - **The checks.** The tail against golden.ts on 10,000 seeded random (n, p, k) (n to
    20,000, p from 1e-6, k to past the mean; seed 32): every one within 1e-10, the worst
    6.4e-13, the smallest tail 5.5e-77. BH against golden's on 25 seeded random lists with
    ties, within 1e-10. The analysis against the fixture by hand, and on 8 seeded random
    data files (two species, multi-route pathways, an auxiliary resource, isoforms, one key
    in two resources, ratios of 1), 12 inputs each, against a reference written from the
    Java with sets of strings. The pool's spec holds the timer free during a 300,000-
    identifier analysis (at least a quarter of the ticks it could have had, and three:
    none when the analysis holds the event loop), and a worker stopped mid-task, an answer
    to another task, a replacement refused three times, the queue's bound, a refused file
    and the transfer (the worker's arrays detached after `answer`), with at most 2 workers
    at once. The browser checks: `core/tsconfig.json` (`types: []`, `lib` ES2024 and
    WebWorker), run by `check:types`; lint's `no-restricted-globals` on `core/**` but its
    specs, held by the core's boundaries spec to `tools/browser-safe.ts`'s list through
    ESLint's own config; the boundaries spec takes `@stdlib/math-base-special-betainc` by
    name alone, and refuses other packages, paths into it, `require`, `import … = require`
    and `node:module`; `core/browser.spec.ts` bundles every core module with esbuild for the
    browser platform, then parses, analyses and maps the fixture in a `node:vm` context with
    only TextEncoder and TextDecoder and code generation from strings off, its answer the
    one Node gives. stdlib's betainc calls `eval` only inside a try (generator support) and
    its `new Function` factory is not on betainc's path, so it runs with code generation
    off. Both bundles keep stdlib's `@license` comments (esbuild's `legalComments: 'eof'`),
    the Boost notices among them, and the spec holds the Apache and Boost texts in the
    output: BSL-1.0 lets only machine-executable object code leave its notice out. **For
    whoever ships the core to browsers** (a later spec): these bundles are the spec's alone;
    a shipped bundle keeps legal comments too.
  - **Seen failing**, each from a kept copy: 1 − cdf for the tail (worst 1); `size / (i + 1)`
    floored, as Java's int division; the analysis run on the main thread (the timer held
    486 ms of a 486 ms analysis); in a core module, a `node:fs` import, an `fs` import, a
    `Buffer` use and a computed `import()`, each caught by the boundaries spec (and the first
    three by the bundle, the type check and lint); `new Function` in statistics.ts, refused
    in the bundle's context; and in the analysis, the TOTALs by resource and identifier, the
    auxiliary resource in the importable TOTAL (entities, reactions), no ancestors, the
    importable n with the auxiliary resource, one BH list over every species, no isoforms,
    the reactions ratio read, found kept once whatever the key's resource, the TOTAL's
    reactions per resource, the visits unsorted. Two specs passed a mutant first and were
    fixed: the random files keyed isoforms to their accession's own entity, and the pool's
    timer never ran when held from the start. From #1552's review, each caught by a case
    added for it: the result posted without its transfer list; a dead worker not replaced;
    a replacement's failure only logged (what waits hung); no retry; no queue bound; a task
    answered with another's id cleared and left unsettled; a refused file not shown in
    `health`; the analysis on the main thread again, against the tick count (0 ticks); the
    image lockfile with one version changed, as a root bump not regenerated leaves it;
    dependencies resolved at the root only, past a nested copy; dev flags kept; the
    Dockerfile's `npm install` for `npm ci`; `poolWorkers` named in the server; stdlib's
    legal comments dropped (`legalComments: 'none'`).
  - **Dependencies.** `@stdlib/math-base-special-betainc` 0.2.3 (a dependency, exact) and
    `esbuild` 0.25.4 (a direct dev dependency, exact: the version the lockfile already had
    at the root). The lockfile, by path and version against `v100`: 214 entries added (212
    `@stdlib/*`, and `debug` 2.6.9 and `ms` 2.0.0 nested under
    `@stdlib/utils-library-manifest`), none removed, no version changed; `esbuild`'s entry
    gains its `resolved` and `integrity`, and `resolve`, `is-core-module`, `path-parse` and
    `supports-preserve-symlinks-flag` are no longer dev only. The audit (research R5): the
    package's closure is 221 packages (212 stdlib, 9 MIT: those 6 and `hasown`,
    `function-bind`, `es-errors`), 24 MB; licences Apache-2.0 (204), Apache-2.0 AND BSL-1.0
    (8, the Boost-derived maths), MIT (9); no install script and no native build among
    them. The image installs from its own lockfile (#1552's review):
    `tools/analysis-image/image-lock.ts` writes `deploy/analysis-node/package.json` and
    `package-lock.json` from the root lockfile's entries for express, stdlib's betainc and
    everything they need, found by Node's resolution over the root's paths (285 packages),
    and the Dockerfile runs `npm ci --omit=dev --ignore-scripts`; `image-lock.spec.ts` holds
    both files to what it writes from the root's, byte for byte, so a bump at the root that
    leaves them stale fails. Each entry carries the root's version, address and integrity;
    48 carry no integrity, as the root lockfile holds none for them (1,451 of its 2,495
    entries have none; 44 of the 48 in express's closure, and `resolve`, `is-core-module`,
    `path-parse` and `supports-preserve-symlinks-flag` reached only through stdlib), and all 212 of stdlib's do. `.gitignore` names the file
    as an exception to its `package-lock.json` rule.
  - **For the owner.** (1) golden.ts grouped BH by case and resource, over every species,
    where Java (today's and the fixed) runs one list per species' hierarchy
    (`HierarchiesData.java` lines 66–139, confirmed by #1552's review): three corpus cases
    mix species (`yeast-synthetic`, `demo-no-projection-interactors` and
    `human-synthetic-no-projection-interactors`), and 7,369 of their 7,461 golden rows have
    another FDR under per-species BH, up to 104% relative, none crossing 0.05. This core
    follows Java. **Fixed in #1553** (30 Dec 2026): golden groups by case, resource and
    species' hierarchy, and `99.tsv` is rebuilt (T007's record). (2) golden.ts gave a
    ratio of 1 a p-value of 1; Java's kept edge rule (T015) gives 0. No golden row has
    one today, but the exporter's fixture does (R-MMU-10). Fixed in the same pull request,
    with Java's other edge rule, k = 0 taken as 1.
  - **Performance**, no release file being on hand: a synthetic file of release 99's shape
    (23,760 pathways, 122,812 entities, 15,000 reactions), one thread, median of 7: 330
    identifiers 13 ms, 2,200 identifiers 61 ms, 6,374 identifiers 152 ms. Release 99's own
    numbers are T046's.
- [x] T032a [US3] **(main)** (#1562, #1565, #1566) One upload reader for both services:
      content-node's `multipart.ts` (commons-fileupload 1.4 and Spring's CommonsMultipartResolver, read
      from their sources) and `tika-sniff.ts` (Tika 2.0.0's DefaultDetector, with its
      `tika-magic.json`), and what they import from content-node's `body.ts` and
      `java-text.ts`, move into `tools/java-compat/`, a move `scripts/check-move.mjs`
      confirms (nothing changed, missing, added or rebound), with java-compat's boundaries
      spec naming the Node modules among them. Then, on `v100`, analysis-node's `body.ts`
      reads uploads through them in place of its own main-path reader (T031), and a
      `mapping/form` file Tika does not call text is Java's 415. Done before T033's
      `/identifiers/form`. Why: T031's thin copy of the reader is what the review of #1550
      found quadratic and blind to commons-fileupload's parameter parsing, and it skips
      Tika, so a binary upload is mapped (200) where Java answers 415.
  - **Widened by the periodic review of 30 Dec 2026.** The move also takes content-node's
    `servletParameters` (Tomcat's query parser), `springBoolean`'s two steps (the
    converter, then `booleanEditor`) and `answers.ts`'s `javaJson`, and `body.ts`'s
    `mediaType` is moved already for `multipart.ts`. On `v100`, analysis-node then reads
    the Content-Type through `mediaType` (its charset found as `plainText` finds it), its
    flags through the servlet's parameters and Spring's two steps (keeping `null` for a
    blank one, the declared difference), and its envelope through `javaJson`; its own
    `contentType`, `booleanParameter`, `queryValues` and private `javaJson` go. Why: T029
    and T031 wrote thinner copies of rules content-node measured, and they disagree with
    Spring 5.3.24 and Tomcat (measured on JDK 11 by that review) where content-node does
    not. Seen failing, each answered otherwise than Java today: `charset='utf-8'` (Java
    reads UTF-8; here 415); `Charset=ISO-8859-1` and `Charset=bogus` (Java reads UTF-8, no
    charset named; here ISO-8859-1, and 415); `foo=`, `x=a b` and `q=2` as parameters
    (Java's 415; here read); `interactors=yeſ` and `falſe` (Java's editor reads true and
    false; here 400); `interactors=%zz` (Tomcat drops the pair, so the default; here 400).
    And `charset=ISO-8859-1;Charset=UTF-8` (Java ISO-8859-1; here UTF-8, from
    `spring.ts`'s lowercased parameters, #1556's review): T030a fixed content-node's
    `plainTextCharset` (#1555), so once analysis-node reads the charset through it, the
    case turns green with the rest.
  - **The move, done in #1562, on `main` (31 Dec 2026).** 127 declarations moved unchanged
    into `tools/java-compat/`: `multipart.ts`, `tika-sniff.ts` (with `tika-magic.json`),
    `java-multibyte.ts` (with `charset-multibyte.json`), `spring-text.ts` (media types,
    `givenParameters`, `plainText` and its charset, `consumesProblem`), `java-charsets.ts`
    (with `charset-snapshot.json`), `servlet-parameters.ts`, `spring-binding.ts`
    (`springBoolean` and its editor), `java-case.ts` (with `case-snapshot.json`),
    `java-json.ts`, and `isJavaWhitespace` into `java-strings.ts`; content-node imports
    them all from there. `check-move.mjs`: 0 changed, missing, added or rebound, 9
    repathed (data paths and comments in scripts that stay), 7 export changed. The same PR
    made `check-move.mjs` tell those apart, without letting through a moved body that
    changed, a string literal other than a path (from #1564, where a path must also reach
    the same file), or a directive comment (each a refusing case in `check-move.spec.ts`).
    java-compat's boundaries spec names its nine Node modules. Still owed: the `v100`
    half, analysis-node's `body.ts` reading through them, Tika's 415 and the seen-failing
    cases above.
  - **What the `v100` half replaces** (the periodic review of 31 Dec 2026, b, #1564):
    every copy in `tools/analysis-node` of what java-compat now holds. In `spring.ts`:
    `contentType` (by `mediaType`), `charsetOf` with its `CHARSET_NAMES` and
    `JavaCharset`, three of the JDK's charsets by hand (by `javaCharset`), `consumable`
    (by `consumesProblem`) and `booleanParameter` (by `springBoolean`). In `body.ts`:
    `READERS` and `textBody` (by `plainText` and `readerFor`), and the upload reader,
    `parseForm` with its `headers`, `disposition` and constants (by `readForm`, then
    `acceptedUpload`). In `mapping-endpoints.ts`: `queryValues` (by `servletParameters`).
    In `answers.ts`: the private `javaJson` (by `java-json.ts`). Read through
    `java-charsets.ts`, the declared difference for a charset other than UTF-8, ISO-8859-1
    or US-ASCII narrows to what content-node's multi-byte row declares, and its row says
    so. `spring.ts`'s `acceptable` has no shared counterpart: content-node's negotiation
    stays in content-node's `spring.ts`, and what it leaves is T043's.
  - **The `v100` half, done in #1565 (31 Dec 2026).** Every copy listed above is gone:
    the server judges `consumes` by `consumesProblem`, `body.ts` reads text through
    `plainText` (so `readerFor`, every charset Java has) and uploads through `readForm`,
    the flags go through `servletParameters` and `springBoolean` (`spring.ts`'s
    `booleanWithDefault` keeps the default and `null` for a blank flag), and the envelope
    through `java-json.ts`. A `mapping/form` file Tika does not call `text/plain` is
    Java's 415 (`AnalysisHelper.isAcceptedContentType` takes only `text/plain`, where the
    interactors' takes `text/csv` too; no Tika 2.0.0 magic names `text/csv`, so the two
    agree). `readForm` now takes the fields it decodes (content-node's `name`, the
    flags). Seen failing on `v100`'s code, each case in `mapping-endpoints.spec.ts`: the
    three charsets, the three parameters, `yeſ`, `falſe`, `%zz`,
    `charset=ISO-8859-1;Charset=UTF-8`, and the binary upload (200 there). The charset
    row in `documentation/declared-differences.md` narrows to content-node's multi-byte
    rule; a new row declares an upload whose reading throws (Java's 500) as Spring's 400.
  - **On `main` too, by #1566:** java-compat's `readForm` takes the fields to decode and
    gives them as `fields: Map` (in place of `names`), and a node refusal of a charset
    carries the form the walk found (so a missing `file` is Spring's 400 first, #1565's
    review), with content-node's caller edits. #1566's review added `readForm`'s own
    cases to `multipart.spec.ts` (a field not asked for is neither read nor refused; the
    refusal comes with the form and its file; each field in its part's charset) and says
    that under `unreadable` only `file` is to be trusted. Merged into `v100` with
    `main`'s side of both files.
- [ ] T033 [US3] Overrepresentation, stored results and tokens: `results.ts` and the six
      `identifier`/`identifiers` operations without URL (contracts/operations.md 3–8).
  - Tokens in analysis-core's `Tokenizer` format, readable by content-node's
    `analysis-token.ts`, with its 7-day rule (410, then 404).
  - An identical input (the same text, projection target and interactors setting) gets
    the earlier token back while its result is held, as Java does. The key holds the
    projection target, not only "projected or not", ready for T051a.
  - The results folder bounded in size, least recently used first.
  - The replay already judges a repeated submission's token against the side's first
    (T005, the second review of 24 Dec 2026): `same-input-twice` passes only with the
    earlier token back. It is a gate for this service whatever T008 finds of today's
    Java: if Java mints a new token, Java's side is information only and the difference
    is declared (T008).
  - Answers written through T026's types, with Java's number notation (JDK 11's
    `Double.toString`), field order and `resourceSummary` order. Corpus cases pass
    against the fixed Java and golden. Each type a writer reads loses the `@public` tag
    T026 gave it, so knip holds it from then on (T034–T041 likewise for theirs).
  - Seen failing: a token content-node cannot read; the same input given a new token;
    the folder growing past its bound; `resourceSummary` in insertion order; numbers in
    JavaScript's exponent form (`e-16`).
  - **Split in two** (31 Dec 2026), each a pull request:
    - [x] **T033a** (#1568) `results.ts`: tokens, the stored results, the same input's token
          and the folder's bound, with no operation answering through it yet.
    - [x] **T033b** (#1569, #1573, #1577) The six operations (3–8) through T032's pool and
          `results.ts`: the stored form of a result, `filterPathways` and `getResultSummary` (species, resource,
          p-value, disease, size and importable-only filters, sort, order, paging), the
          answer through T026's types with Java's number notation, field order and
          `resourceSummary` order, the `@public` tags dropped, the settings for the folder and
          its bound with the server's readiness, the replay's `same-input-twice`, and the
          declared differences below. Seen failing: `resourceSummary` in insertion order;
          numbers in JavaScript's exponent form (`e-16`); and `same-input-twice` through the
          server.
      - Rows for `documentation/declared-differences.md`, once an operation shows them:
        (1) the folder always bounded: Java's checker guarantees a token at least a week
        after its last access (its ttl, 604800000 ms; it removes only files not accessed for
        a week, so its folder has no bound under a week's traffic), while here a token can be
        410 within hours under load; (2) the same input's token found again after a restart,
        where Java's in-memory map forgets it; (3) a hand-made token whose date is 13 or 15
        digits, or 14 followed by anything, which `SimpleDateFormat.parse` reads leniently
        (410 within 7 days) and the store reads as no date (404). No token analysis-core
        mints has such a date.
      - Java's key leaves out `includeDisease`, the sample name and the upload's file name
        (`AnalysisHelper.analyse` passes the stored result back with its own summary), so
        decide whether the stored form depends on any of them: if it does, a repeated input
        with another of them answers the first one's.
      - The operation reads a held result through `read()` (not `find()` alone), so a file
        removed by hand frees its key and the input is analysed again.
      - **Split in two** (31 Dec 2026, for its size), each a pull request:
        - [x] **T033b-1** (#1569) The stored form of a result; operation 6
              (`POST /identifiers/projection`) through the pool and `results.ts`, with every
              parameter but the Integers; `filterPathways` and `getResultSummary` (resource,
              p-value, disease, size and importable-only filters, sort, order, the page's
              rule); the answer through T026's types; the `@public` tags; the settings for the
              folder and its bound with the server's readiness; `same-input-twice`; the three
              rows above.
        - **T033b-2** Operations 3–5, 7 and 8 (the identifier in the path, posted text
          unprojected with its `species` list, the uploads with their file name in the
          summary) and the Integer parameters `page`, `pageSize`, `min` and `max`, which
          answered this service's `501` until T033b-2a (#1573). Spring's `Integer` binding is in
          `tools/java-compat` now: T033d moved content-node's `javaParseInteger` and
          `javaTrimAll` there on `main` (#1571), in `v100` by #1572. A page that reaches a
          negative index (a negative `pageSize`, or Java's int arithmetic wrapping) is
          Java's 500 (`List.get`), which `result-summary.ts`'s `page` threw: there it
          became a 4xx (FR-024; `PageOutOfRange`'s 400, T033b-2a). Every recorded projection request
          (tools/analysis-types/recorded) carries `page` and `pageSize`, so comparing the
          operations against the recordings waits on this part. **Also owed here** (the
          periodic review of 31 Dec 2026, c, #1570). (1) `spring.ts`'s private `trimAll`
          and `hasText` go, by java-compat's `javaTrimAll`, and `doubleWithDefault` reads
          through it. (2) When two requests for one input are analysed at once,
          `ResultStore.put` gives the second the first's token (written meanwhile), but
          `held()` in `identifiers-endpoints.ts` answers it with its own analysis, so its
          `includeDisease` and `server` are its own where a later read of the token
          gives the first's: `put` says whether it wrote, and when it did not the answer
          is read from the held result. (3) `pool.ts`'s `unavailable` message ("no
          analysis worker could be started", then the failure) and `data-state.ts`'s
          `pool` problem put `String(failure)` into `/health` and into the 503 callers
          get, and a worker's start failure can name a path (a module not found): as
          `data-state.ts`'s `unreadable` does, the whole failure goes to the log and
          Node's code alone to `/health` and the caller, with a case that no path of the
          host is said. **Split in two** (31 Dec 2026, for its size), each a pull request:
          - [x] **T033b-2a** (#1573) Operation 6's Integer parameters, the negative
                page's 400 with its row, the three owed above, and the declared answer
                to two requests for one input at once.
          - [x] **T033b-2b** (#1577) Operations 3–5, 7 and 8: the identifier in the path
                (`GET /identifier/{id}` and its projection), posted text unprojected
                with its `species` list, and the uploads (form, projected and not;
                the address operations 9 and 10 are T040's) with their file name in
                the summary; each with the Integer parameters T033b-2a binds, and each
                compared against its recorded request's parameters as operation 6 is.
  - **T033b-1, done in #1569, on v100 (31 Dec 2026).** Read from analysis-service
    `9b147e1` (`IdentifiersController`, `AnalysisHelper`, `WebConfig`) and analysis-core
    `74e3ffe` (`AnalysisStoredResult`, `PathwayNodeData`, `PathwaySummary`,
    `EntityStatistics`, `ComparatorFactory`, `AnalysisSortType`, `ResourceFactory`,
    `HierarchiesData.getUniqueHitPathways`, `PathwayNode.compareTo`, `AnalysisSummary`,
    `TokenUtils`, `ExpressionBoundaries`).
    - `stored-result.ts`: the stored form, JSON, self-contained (names, species and counters
      copied from the data file): the summary without its token, the projection's target,
      the expression summary (`ExpressionBoundaries`), the warnings, the submitted
      identifiers and those not found, the main resources, the species, the sample's main
      identifiers, and per pathway its counters by slot (totals and ratios from the data
      file, counts, p-value and FDR from the analysis), what was found in it and its
      reactions, for T034, T035 and T041 to read. The pathways are `getUniqueHitPathways`'s:
      a TOTAL p-value, the target species alone when projected (a small molecule, in every
      species, hits the others'), in `PathwayNode.compareTo`'s order, ties in the data file's
      order (Java's come out of a HashSet). Entities and interactors found is `foundTotal`'s
      (per main resource; summed for the TOTALs, the auxiliary ones out of the importable).
    - **Decided: the stored form depends on `includeDisease` and the file name, as Java's
      does.** Java's key leaves them out, and on the same input it answers its stored result
      with that result's own summary (`ResultDataUtils.getAnalysisResult`): `includeDisease`,
      `text`, the file name and the server are the first submission's, though the second's
      `includeDisease` still filters. This service answers the same way, so no difference
      is declared. The sample name is the text's own header, which the key's MD5 covers.
    - `result-summary.ts` (shared, beneath `answers`): `filterPathways` and
      `getResultSummary`. `resourceSummary` and `speciesSummary` out of a JavaHashMap (a
      resource by its name's hashCode, a species by `Long.hashCode`), sorted by count with
      equal counts in the map's order, TOTAL first; the resource read three ways as Java
      reads it (`getMainResource` for the filter, so an auxiliary resource filters on
      TOTAL; `getResource` with its equivalences for the order; the upper-cased text for
      each pathway's statistics); every Double through java-compat's `javaDouble`
      (answers.ts's `nonNullJson`, Jackson's NON_NULL), members in the recorded order.
    - `identifiers-endpoints.ts`: Spring's binding in the method's order, `pValue` through a
      `Double` binding by content-node's measured `Integer` steps (spring.ts,
      `doubleWithDefault`), `includeDisease` true by default; a flag that trims to nothing
      400 (the declared row widened to operation 6); a `resource` naming none 400 (FR-024; the
      message is this service's, and the check comes after the parser, before the analysis,
      neither grounded in a fixed Java yet); the held result read through `read()`, a
      `TokenRefused` analysed again; the pool's `PoolUnavailable` the service's 503.
    - Readiness: `loadData` with the analyses opens the results folder (`results` when it
      cannot, `settings` when `ANALYSIS_RESULTS_FOLDER` is unset) and starts the pool
      (`pool` when a worker refuses the file); `/health` is 503 `pool` once no worker is left.
      `ANALYSIS_RESULTS_BOUND` defaults to Java's 2,684,354,560 bytes. compose gives
      analysis-node a named volume of its own at `/tokens`, the image owns it.
    - Seen failing on `v100` before the change (7a9abbc8): `same-input-twice` through the
      server (no token on either side: the operation was Spring's 404, and the replay's
      repeat check alone passed it vacuously, so the spec also asks for a token a side), and
      every case of the operation's spec. Seen failing, each from a kept copy (25 mutants,
      every one caught): the summaries out of a `Map` (insertion order); Doubles written by
      `JSON.stringify` (`1.1102230246251565e-16`); the same input given a new token; a held
      result found by `find()` alone (kept in memory); the second submission's
      `includeDisease` in the summary; projected, every species' pathways kept; `<` for `<=`
      in the p-value filter; `DESC` by reversing the sorted list (full ties reversed); a null
      first; `sortBy` read in its case; any resource taken; `includeDisease` false by default;
      TOTAL's `filtered` every pathway; species hashed by row; `importableOnly` read on TOTAL;
      an auxiliary resource filtered as main; a null p-value counted in `resourceSummary`;
      `/health` ignoring the pool; a folder that cannot be opened taken as ready; the stored
      pathways by p-value descending; `foundTotal` as the entities found; a non-finite double
      not read back; a pathway with nothing found kept; `min` and `max` applied with one given;
      a blank first `pValue` taken as the default. The orders a HashMap gives and each
      Double's text were measured on JDK 11 with `setResourceSummary`'s and
      `setSpeciesSummary`'s own lines.
    - Not covered by a spec: the bucket order of two resources first counted in one pathway
      follows the data file's order, where Java's follows its build (as T031's B-L1).
    - **#1569's review** (31 Dec 2026), each finding reproduced and its spec seen failing
      first on the reviewed head:
      - A held file that does not decode (another `FORMAT`, as T036a's bump to format 2 left every
        held result) was a 500 that stuck, as each `find()` made it the most recently used.
        Now, as Java's `AnalysisHelper.analyse` analyses again on any failure to read the
        result back, it is discarded (`ResultStore.discard`, new) and the input analysed
        again under a new token.
      - A held result of another release (the tokens volume outlives a data file) was
        answered; now `stored.release` must be the data file's, or it is discarded likewise.
        The restart row in the register says so.
      - A repeated `sortBy`, `order` or `resource` took its first value; Spring binds a
        String[] to a String joined by `,` (as content-node's exporters do), so
        `sortBy=NAME&sortBy=NAME` sorts by p-value, `resource=UNIPROT&resource=NOPE` is 400,
        and `resource=&resource=` names `,`.
      - -0.0 in the expression bounds read back as 0.0: it is now stored by name, as a
        non-finite double is.
      - A held result lost (the bound, or by hand) is analysed again under a new token, where
        Java's in-memory map gives the old one back: declared (a row added; the section 9,
        the register 216).
      - Specs added for the 503 of a refusing pool and of a service without its analyses, and
        for what survived: `getScore` and the entities found in the stored order (the spec
        builder takes totals now), the importable TOTAL's counts beside the combined
        curated and interactor counts, the interactors share and entities total in
        `genericCompare`, and `UNIPROTKB` (sorted on UniProt, filtered on TOTAL, no
        statistics). The 501's message no longer names the task, and the image sets no
        results folder (compose does; settings.ts has no default).
      - Mutants, each from a kept copy, all caught (15): a decoding failure not caught; an
        unreadable result not discarded; another release answered; a repeated String taken
        first; `PoolUnavailable` not answered 503; no analyses thrown; -0.0 stored as 0;
        `getScore` dropped; the entities-found tie dropped; curated counts read from the
        importable slot; TOTAL fixed at slot 0; the interactors share dropped; the entities
        total tie dropped; no equivalences; `discard` leaving the file.
    - **The periodic review of 31 Dec 2026 (c, #1570):** a held file the folder would
      not let it read was still a 500 that stuck, as the review's first finding was for
      one that did not decode; `readHeld` now discards it and analyses the input again, as
      Java's `analyse` does. Only these read failures count as such a file: `EACCES`,
      `EPERM`, `EIO` and `EISDIR` (#1570's own review: discarding on any failure would
      lose a good result to a failure of the moment, `EMFILE` under load, and hide the
      service's own bugs). A decode failure is `NotStored`, thrown by `decodeStored`
      alone. Any other failure is the service's 500, and the result stays held. Seen
      failing: a held file made unreadable (`chmod 000`) answered 500; a read failing
      with `EMFILE`, or with a `TypeError`, discarded the result (on #1570's first head).
    - **Owed**: T033b-2. Interactors counted in the analysis are T036's (with
      `interactors=true` the answer counts none found yet; done in T036a, #1586), expression values per pathway
      T037's (`exp` is `[]`). Golden cannot judge this service's answers until T034's and
      T041's operations give it `result.json` and the found mapping; the comparison against
      the fixed Java waits on T010–T015a.
  - **T033b-2a, done in #1573, on v100 (31 Dec 2026).** Read from analysis-service
    `9b147e1` (`IdentifiersController.getPostTextToHuman`) and analysis-core `74e3ffe`
    (`AnalysisStoredResult.filterPathways`, `getResultSummary`).
    - `identifiers-endpoints.ts`: `pageSize`, `page`, `min` and `max` in the method's
      order, each `@RequestParam(required = false) Integer` with no default, so
      java-compat's `springIntegerWithDefault(values, null)`: absent, one empty value, or
      a value Spring converts to null (white space alone) is null; one it cannot convert
      is Spring's 400 (`1.5`, `2147483648`). The 501 is gone. `result-summary.ts` already
      read them as Java does (`min` and `max` only when both are given; the page from
      `pageSize * (page - 1)`, 20 unless given, when `page` is above 0).
    - A page that would start at a negative index (`pageSize=-2147483648&page=2`, or
      `pageSize=2&page=1073741825`, wrapping) throws `PageOutOfRange` (result-summary.ts,
      new), answered 400 in Java's envelope; Java's is the help-desk 500. Both analyse and
      keep the input first. A page that ends before it starts (`pageSize=-5&page=2`) is no
      pathway, as Java's loop never runs. Declared (a row; the section 10, the register
      217).
    - (1) `spring.ts`'s `trimAll` and `hasText` gone; `doubleWithDefault` reads through
      java-compat's `javaTrimAll`. The same for every UTF-16 code unit (each of the 65,536
      between an `a` and a `b`, through both: none differs; and a surrogate pair).
    - (2) `ResultStore.put` answers `{ token, wrote }`. `held()`, when its put did not
      write, answers what the held result holds, read through `readHeld` (a result gone
      or unreadable meanwhile is put again, three times at most, then the service's 500).
    - (3) `pool.ts` exports `codeOf` (data-state.ts's, moved): `health.problem` and the
      `PoolUnavailable` say
      `the analysis workers could not start (CODE)` or
      `no analysis worker could be started (CODE)`; `data-state.ts`'s `pool` problem
      likewise, with the whole failure to the log. A worker's data-file refusal posts the
      core's refusal (`magic`, `checksum`) as its code, which `health` keeps saying.
      `pool-start.spec.ts` (new) stands a `Worker` in that fails as a module not found,
      naming a path.
    - The recordings: every recorded operation 6 request's parameters are answered (200);
      comparing the answers waits for T045: they are today's Java's on a full release
      (its defects with them, and pathways the fixture does not have), and that release's
      data file is not kept.
    - Seen failing, the new specs against `v100`'s sources (34: the Integers 501, the
      concurrent requests' summary, every pool-start case, results.spec's `put`). Mutants,
      each from a kept copy, restored and compared with `cmp`, all caught (14): `held()`
      answering its own analysis; a `RangeError` for `PageOutOfRange` (500); the
      replacement's, `ready`'s and data-state's message with `String(failure)` (three);
      data-state's log line dropped; `page` not bound; `min` read from `max`; an Integer's
      400 ignored; `put` saying it wrote when it waited on another write, or found one
      (two); the worker's refusal code not posted; `doubleWithDefault` trimming its first
      value with `String.trim` (caught once `['0 .5', 'abc']` was added; the spec's other
      Double cases left it alive) and its joined values not trimmed.
    - **#1573's review** (31 Dec 2026):
      - Under a race Java (`AnalysisHelper.analyse`, `Tokenizer.getOrCreateToken`
        unsynchronised, `TokenUtils.saveResult` overwriting) answers each request its own
        analysis and keeps the last writer's; this service answers both from the first
        writer's. Declared (a row; the section 11, the register 218), and the comments
        that called it Java's corrected.
      - The retry in `held()` had no spec: a case where the other request's kept result
        cannot be read (a token the store does not hold) is put again and answered under
        a token the store reads. Seen failing on two mutants that survived the file:
        one attempt only (500), and answering its own analysis under the unreadable
        token.
      - `PageOutOfRange`'s comment said a negative `pageSize` causes it; it is a start
        that is negative and before the end, as the register says.
  - **T033b-2b, done in #1577, on v100 (1 Jan 2027).** Read from analysis-service
    `9b147e1` (`IdentifierController`, `IdentifiersController` lines 83–120 and 132–207,
    `AnalysisHelper.getSpeciesList`, `getUserData(MultipartFile)`, `analyse`), analysis-core
    `74e3ffe` (`AnalysisStoredResult.filterPathways`, `SpeciesNode.isA`/`isIn`,
    `TokenUtils.getAnalysisSummary`, `AnalysisSummary`'s file-name constructor) and
    graph-core 3.0.0-SNAPSHOT's `SpeciesService.getSpecies(Object)` (bytecode, the jar
    analysis-service ships; its name rule's replacement is one space, checked in the
    constant pool).
    - `identifiers-endpoints.ts` answers all six. `GET /identifier/{id}` and
      `/identifier/{id}/projection` (`interactors`, `species`, then op 6's parameters:
      `IdentifierController` lines 36–62 and 76–102; both declare `species`);
      `POST /identifiers/` (`interactors`, `species`, then the rest, lines 85–114);
      `POST /identifiers/form` (`@RequestPart file`, then `interactors`, `species`, the rest,
      lines 175–201) and `/form/projection` (no `species`, lines 134–158). Each as
      `parameters()` bound op 6's (Integers through `springIntegerWithDefault`, `pValue`
      through `doubleWithDefault`, flags through `booleanWithDefault`, Strings joined by `,`),
      an upload's fields before the query's values (DefaultMultipartHttpServletRequest).
      One flow (`analysed`): the parser, `getSpeciesList`, the file name, the null flags
      and `resource`, then `held()`/`readHeld` and `resultAnswer`, as op 6 had it.
    - **Keys.** results.ts's key is unchanged: the MD5 of the text, the projection's target
      (48887, or none for the unprojected operations) and `interactors`. The text is the
      path's `{id}`, the body, or the file as `IOUtils.toString` reads it: one text keys
      alike however it came, as Java's `getInputMD5` does, so `GET /identifier/P00002` and
      `POST /identifiers/` of `P00002` share a token, and an upload after the same text
      posted answers with the text's summary (`text` true; the recordings show it). The
      `species` list and the file name are not in the key (Java's is not either): `species`
      filters the held result at answer time; the file name is kept in the first
      submission's summary. The stored form is op 6's (`storedResult`), `projectTo` null
      and every species' hit pathways when unprojected, so T034's token reads read all six
      alike.
    - `species-list.ts` (new leaf): `getSpeciesList` and `getSpecies` among the data file's
      species; `result-summary.ts`'s `ResultQuery.species` filters by `isA` (database id or
      taxonomy id), an empty list none. `body.ts`'s `readForm` takes the endpoint's
      `fields` (the mapping's two flags now named in `mapping-endpoints.ts`) and gives the
      file's name; `originalFilename` from java-compat, then `split("\\?")[0]`.
    - `server.ts`: a path variable route (`{id}`) is one segment matched undecoded, decoded
      by the handler as Spring's `StringUtils.uriDecode` (UTF-8, U+FFFD), so `%FF` is not
      Express's throw. Before any route, as content-node's server: Tomcat's 400 page for
      an encoded slash or backslash, a raw backslash, a malformed escape or `%00`; a raw
      `;` Spring's 404.
    - **Measured on the local Java AnalysisService (1 Jan 2027):** `/identifier/P%2F1`
      Tomcat's 400 (with its message and server version); `/identifier/P04637;x=1` 200,
      the matrix parameter ignored; `species=9223372036854775808` 500; `species=Bt` no
      pathway (an alias found in the graph); `species=bovine` and `species=nope` no filter;
      uploads named `dir/??` and `a<NUL>b.txt` 500, `dir/x.txt?v=2` `"fileName":"x.txt"`,
      `?v=2` `"fileName":""`, `C:\\data\\y.txt` `"y.txt"`, each with `"text":false`
      after `includeDisease`. Species names counted from the graph through the
      ContentService's `/data/species/all`: 40 of 99 species have more than one name; three
      have none.
    - **Register** (the section 16, the register 223): rows added for the species list
      (another of a species' names, or a species only the graph holds, not found), a
      species part past a Long (500 to 400), an upload's file name with a NUL or of `?`
      alone (500 to 400), matrix parameters (every operation, 404) and Tomcat's 400 page
      without the server's name; the flag, charset, upload-throws and page rows widened to
      these operations (the charset row to op 5 and 6's text bodies too, which it had
      left out).
    - The recordings: every recorded request to operations 3–5, 7 and 8 (seven: two
      `identifier`, three `identifiers/`, one of each upload) answers its recorded status
      (the six 200s, and the empty body's 400). Comparing the answers waits for T045.
    - Seen failing, the new specs against `v100`'s sources: 36 of
      `identifiers-operations.spec.ts`'s 37 (the 37th, a matrix parameter's 404, was 404
      on `v100` as no route; its mutant below), and `result-summary.spec.ts`'s species
      case. Mutants, each from a kept copy, restored and compared with `cmp`, all caught
      (39): the taxonomy-id lookup, the database-id lookup, the capitalising, `_` as a
      space, the trim, a part not found emptying the list, the Long bound (dropped, and
      `>=`), an empty list filtering everything, `isA` by one id alone (two), the filter
      dropped (twice, before and after /simplify), `species` bound by every operation, not
      by op 4, not by op 7; op 3 projected; the unprojected analysed as human; the file
      name's path kept, not cut at `?`, an empty name kept, a NUL taken, `text` always
      true; the upload's fields not asked for (twice), the mapping's fields dropped; the
      query before the fields; the path by `decodeURIComponent`, or not decoded; the
      Tomcat guard and the matrix guard dropped; no trailing slash on a path-variable
      route, a path variable across segments; `SpeciesPastLong` not caught; the file not
      sniffed; a missing file a 415.
    - /simplify (one reviewer, the host's one-agent rule): the species filter reads a set
      of matching species rows, the path-variable route escapes its literal parts, and the
      mapping names its own upload fields (no default in `body.ts`). Left, as **owed**: the
      path decoder, the raw path, the Tomcat guard, `StringUtils.capitalize` and the
      `getSpecies` rule are copies of content-node's (`spring.ts`'s `javaPathDecode` and
      `rawSegment`, `server.ts`'s guard, `pathways-events-endpoints.ts`'s `javaCapitalize`
      and `hierarchySpecies`), and belong in `tools/java-compat`, moved on `main` first as
      T033d's were. Two divergences to settle in that move: an absolute-form request to
      content-node (`GET http://host/ContentService/…`) is answered Spring's 404 by the
      `//` guard before any segment is read (T033f), where #1577's review found that
      analysis-node read the wrong segment (its `rawPath` now takes the scheme and host
      off first); and content-node's `objects.ts`
      `speciesFilter` capitalises with `toUpperCase` alone, where `javaCapitalize` and
      `species-list.ts` title-case (the digraphs). `fromUpload` and the query-and-fields reader repeat the mapping family's, a helper in `body.ts` for both;
      `UPLOAD_FIELDS` lists by hand what `parameters()` reads.
    - **#1577's review** (1 Jan 2027), each new case seen failing on the reviewed head
      (`6966584f`) or on a mutant from a kept copy (8, all caught):
      - An absolute-form request (`GET http://x/AnalysisService/identifier/P00001`)
        analysed the identifier `AnalysisService`: `fromPath` took the fourth `/` part of
        the whole target. Now `rawPath` (`spring.ts`) takes an absolute form's scheme and
        host off, and the segment is what follows the route's own prefix. Java answers the
        path's identifier (measured). A raw-socket case.
      - A matrix parameter's 404 carried no CORS header, the guard running before the
        CORS middleware; it now runs after it, as content-node's does. Tomcat's 400 stays
        before, without the header, as Tomcat's own (measured: it reaches no filter).
      - Raw-socket cases fetch cannot send: a raw backslash (Tomcat's 400; the guard's
        `\\` survived every case before), `..`, `%2e%2e` and `.`.
      - `getSpecies`'s order, taxonomy id before database id, in `species-list.spec.ts`
        (new) on a data file where one species' taxonomy id is another's database id
        (`spec-support.ts` takes `speciesTaxIds` and `speciesNames`); the swap survived
        before.
      - `capitalised` title-cases as commons-lang3 3.12's `StringUtils.capitalize`
        (`Character.toTitleCase`, the jar analysis-service ships): the four digraphs, as
        content-node's `javaCapitalize`. No species name of the data file begins with one,
        so no answer changed; a unit case on a name that does.
      - **Dot segments, measured on the local Java AnalysisService (1 Jan 2027):** Spring
        matches the path as sent (`getRequestURI`, not Tomcat's normalised path), so
        `/identifier/..` and `/identifier/%2e%2e` analyse the identifier `..` (one token),
        `/identifier/.` the identifier `.`, and `/identifier/P04637/../P04637`,
        `/identifier//projection` and `//identifier/P04637` are Spring's 404. This service
        answers each alike (cases for the first four). Not a difference, and nothing owed.
    - Not covered: a species sharing a taxonomy id with another, or with none, beyond
      `isA`'s unit case.
  - **T033a, done in #1568, on v100 (31 Dec 2026).** `results.ts`, read from analysis-core
    `74e3ffe` (`Tokenizer`, `TokenUtils`), analysis-service (`AnalysisHelper.analyse`,
    `WebConfig`, `FileCheckerController`) and reactome-utils 1.1.5's
    `LruFolderContentChecker` (its bytecode, `javap`). A token is `yyyyMMddHHmmss_N` in
    local time, Base64, URL-encoded (`%3D`); its characters never give a Base64 `+` or `/`.
    It is read as `getName` reads it, a failure the 400 (T020's rule; today's Java 500);
    a name not held is 410 within 7 days (`shouldBeAlive`: Joda's `Days.daysBetween`,
    local wall-clock days, truncated), else 404. A name is looked up in the store's
    index, never joined to a path. The key is the MD5 of the text (UTF-8; the key never
    leaves the store, so the charset shows nowhere), the projection's target species'
    database id (or none) and the interactors setting, kept in the file's name, so the
    same input finds its token after a restart, where Java's in-memory map does not; one
    input written twice at once is written once. Tokenizer's counter starts again at 1
    with each process, so a restart within the second, or a clock set back, could mint an
    evicted name again and give its holder another's result: here the counter is reserved
    on disk a thousand at a time (the folder's `counter` file, written aside, synced,
    renamed, the folder synced) before any of the block is minted, and starts past both
    that and the highest safe counter on disk, so no name is minted twice in a folder;
    none is minted past the largest safe integer. A counter file that is missing (or
    empty) is none yet; a folder in its place, one that cannot be read, or one that holds
    no counter is a refusal to open; a link is read through. One process holds a folder.
    After each write, the least recently written or read results go until the folder is
    within its bound, never one whose put has not answered (so one result larger than the
    bound is kept alone); writes at once may hold the folder past it until the last of
    them has answered, when what is past it is removed; the bound is applied when the
    store opens too. A result's file time is the store's last use of it, by which a
    restart orders what it finds. On opening, a link, a folder, an entry that vanishes, or
    a file whose counter is not a safe integer is passed over, not a failure, and the
    earlier of two files for one key is removed.
    `results.spec.ts`: a token recorded from today's Java (`MjAyNjEwMTkxOTUyNTdfMzM%3D`,
    `20261019195257_33`, in `tools/analysis-types/recorded/expression.json`); the corpus's
    `token-old-not-held`, made by hand in Java's format; the replay's `recentToken`; and
    content-node's `analysis-token.ts` reading every minted token to its name. Seen failing,
    each from a kept copy (36 mutants): the token the bare name (content-node cannot read
    it); the key without the projection target, or without interactors; a new token for
    the same input; no bound; `<` for `<=` at the bound (a folder exactly at it); no move
    on use; `find` not counting as use; always 404; 8 days; days counted in UTC (a
    Europe/London case across the clocks' change); no guard on a write under way; no
    guard on results whose put has not answered (#1568's review: four puts at once lost
    three of their results before answering); the counter from 1, from the files alone,
    or from the counter file alone (a name minted again after a restart in the second,
    after the clock set back, and with the counter file gone); `if` for `while` and `>`
    for `>=` in taking a counter (a block crossed with puts at once, and a store's first
    put, each minted before it was reserved); the block counted reserved before its file
    was written; an unsafe counter on disk counted (#1568's second review: three keys
    given one token, and a counter of 20 digits that looped for ever); no limit at the
    largest safe integer; any read error, an unreadable file (`EACCES`), or one holding
    no counter (`abc`, `12abc`, `1e30`) taken for none; a folder for the counter accepted,
    or a link refused; a write's `.tmp` left; the file time not the store's clock; `stat`
    for `lstat` (a link followed); no `isFile` check; no catch per entry (a `.tmp` folder
    stops the store opening); a file removed by hand not forgotten (its room still
    counted); two files for one key both counted, or the earlier left on disk; the bound
    not applied on opening; nothing removed once writes at once have answered (50 puts of
    30 bytes left 750 against a bound of 100). The counter file's syncs are not tested.
    **Owed**: one shared token reader in `tools/java-compat`, on `main` first, taking this
    module's rule (`tokenName`, `shouldBeAlive`), since neither image can import the other's
    module. content-node's `analysis-token.ts` differs from it today: it floors the
    difference in UTC milliseconds where Joda counts local wall-clock days, so across a
    change of the clocks it answers otherwise (Europe/London, a token of 21 Mar 2026 12:00
    asked on 29 Mar 12:00: Java and this module 404, content-node 410); the shared reader
    ends that. The comparison against the fixed Java waits on T010–T015a.
    **The periodic review of 31 Dec 2026 (c, #1570):** the removal put off until puts
    have answered (`tidy`, from #1568's second review) found nothing fresh and removed the
    one result larger than the bound just after its put answered, so its token was 410 at
    once; the spec of that rule raced the removal and failed a pre-push run under load.
    `makeRoom` now never removes the last result held. Seen failing: the spec
    waiting on `settled()` before it reads.
- [x] T033c [US3] **(main)** (#1578, #1580) One token reader for both services, in `tools/java-compat`
      (the periodic review of 31 Dec 2026, c, #1570; T033a's "owed"): content-node's
      `analysis-token.ts` and analysis-node's `results.ts` each read a token
      (`tokenName`, `shouldBeAlive`), and their 7-day rules disagree across a change of the
      clocks (content-node floors UTC milliseconds; Joda, and `results.ts`, count local
      wall-clock days). On `main`, a new `tools/java-compat/analysis-token.ts` takes
      `results.ts`'s rule, its `tokenNameAt` and `tokenFor` (Tokenizer.getToken), and
      content-node's `tokenName` with its `canonical`; content-node's `analysis-token.ts`
      keeps its fetch and refusals and imports the rest, and its London case (a token of
      21 Mar 2026 12:00 asked on 29 Mar 12:00) answers 404, as Java. The replay's
      `recentToken` (`tools/analysis-gateway/replay/replay.ts`) is `tokenFor(tokenNameAt(…))`.
      Then on `v100`, by merge, `results.ts` imports them and its copies go. Seen failing:
      content-node's London case (410 before). Uses `Buffer` for the canonical spelling,
      so a Node module in java-compat's boundaries spec unless written without it.
  - [x] **T033c-1** (#1578, in `v100` by #1579) The `main` half:
        `tools/java-compat/analysis-token.ts` (`tokenNameAt`, `tokenFor`, `shouldBeAlive` and `two` byte for byte `results.ts`'s;
        `tokenName` and `TokenName` content-node's), a Node module in the boundaries spec;
        content-node's `analysis-token.ts` imports them and keeps its fetch and refusals.
        Seen failing: the London case in `export-token.spec.ts` (410 before), its zone
        checked first. #1578's review compared `shouldBeAlive` with Joda 2.10.14 on 3,576
        cases in each of 8 zones (clock changes, half-hour offsets, Apia's 2011 jump,
        invalid dates): no disagreement, where the old UTC rule disagreed in 73. The
        module's doc says the rule reads the process's zone, as Java's reads the JVM's.
        The replay's `recentToken` was left: `tools/analysis-gateway/replay/` is on `v100`
        only.
  - [x] **T033c-2** **(v100)** (#1580) `results.ts` imports `tokenNameAt`, `tokenFor` and
        `shouldBeAlive` and drops its copies of them and `two` (a move of those four,
        `scripts/check-move.mjs`), and the imports only they used (`javaUrlDecode`,
        `javaBase64Decode`); its `tokenName`, which gives the name and throws
        `TokenRefused(400)`, becomes a wrapper round java-compat's (a change, not a
        move). `results.spec.ts` imports the three from java-compat, and its
        `shouldBeAlive` cases that java-compat's spec already has go. The replay's `recentToken` is
        `tokenFor(tokenNameAt(new Date(now - 86_400_000), 1))`, the same token. The
        analysis-node image says its zone (`TZ`): the zone the Java AnalysisService that
        minted the tokens ran in, so a token read after the switch is dated as Java dated
        it (T029b's image; the deployment's settings if the zone is a deployment's).
        java-compat's `analysis-token.ts` doc then says "the Node images" where it says
        "the images" (the Java AnalysisService's sets `TZ=UTC`).
        Done: `scripts/check-move.mjs origin/v100`, with `../analysis-node/` added to its
        directories for the run (it reads only content-node and java-compat), moved 4
        declarations, its only reports the 2 rebounds of the `tokenName` wrapper. One
        `shouldBeAlive` case java-compat's spec lacks (a second short of 7 days) stays in
        `results.spec.ts`, so java-compat's spec reads the same on `main`. The replay may
        import java-compat: the release check mounts the whole tree, and it already
        imports `scripts/` and `projects/contract`. `deploy/analysis-node/Dockerfile` sets
        `TZ=UTC`, as `deploy/analysis/Dockerfile` does (`node:24` has the zone data; UTC
        is also Node's default), and `compose.spec.ts` holds the two images' zones equal
        and compose setting none (its last `TZ`, the one Docker applies, after #1580's
        review), and no `-Duser.timezone` where the repository starts Java. UTC is
        assumed from the repository's Java image; the owner to confirm production's Java
        zone. What it changes is small: Node finds only results it minted, so the zone
        decides only 410 against 404 for a Java token within about an hour of the 7-day
        edge, and only in the first week after the switch. java-compat's doc says what is
        true on both branches ("where the repository has one"). Seen failing: the wrapper's 400 turned
        404, or the name turned the canonical spelling (results.spec); java-compat's
        `tokenNameAt` broken (results.spec, through the switched import); `TZ` removed or
        another zone (compose.spec), and, after #1580's review, a second `ENV TZ` after the
        first, or `-Duser.timezone` in `deploy/analysis/start.sh` (compose.spec);
        `recentToken`'s counter 2 (replay.spec). #1580's review: 200k inputs through the
        old and new `tokenName`, no difference; `recentToken` the same over 100k dates in
        4 zones; no name reaches the filesystem.
- [ ] T033e **(v100, or main after the merge)** `scripts/check-move.mjs` reads only
      content-node and java-compat (`SHARED_DIRS`), so a move between analysis-node and
      java-compat (T033c-2, #1580) was checked with a copy patched to read
      `../analysis-node/` too.
      The directories it reads should be an argument, not patched for each such move.
      Owed, not started. `v100`'s `check-move.mjs` is ahead of `main`'s (the file-path
      rule of the periodic review of 31 Dec 2026, b, and #1564's reviews), so this is done
      on `v100`, or on `main` after `v100` is merged, not on `main` before it, which would
      edit the older copy.
- [ ] T033f **(main)** Tomcat's and Spring's reading of a path, and commons-lang3's
      `capitalize` with graph-core's species-name rule, once in `tools/java-compat` for both
      services (the periodic review of 1 Jan 2027, b). T033b-2b's /simplify left these as
      owed, and T034's record points back to that list, but both tasks are ticked, so no
      open task held them. Each is a copy today:
  - the path decoder: content-node's `spring.ts` `javaPathDecode` (behind `pathId`) and
    analysis-node's `spring.ts` `pathDecoded` (behind `pathVariable`), the same rule
    (UTF-8, each malformed sequence U+FFFD);
  - the raw path: content-node's `rawSegment` and analysis-node's `rawPath`;
  - Tomcat's guard and its 400 page: content-node's `server.ts` and analysis-node's
    `server.ts` (`TOMCAT_BAD_REQUEST`), the same regular expression and page;
  - `StringUtils.capitalize`: content-node's `javaCapitalize`
    (`pathways-events-endpoints.ts`) and analysis-node's `capitalised`
    (`species-list.ts`), each with the digraph table; and `getSpecies`' name rule,
    content-node's `hierarchySpecies` and analysis-node's `found`.
  - Two divergences to settle in the move, each with a case:
    - **An absolute-form request.** content-node answers one with Spring's 404, where
      Java, and analysis-node since #1577's review, answer its path. Measured on
      content-node at `v100`'s head, whose content-node is `main`'s, on a raw socket:
      `/ContentService/openapi.json` 200, and the same target in absolute form,
      `http://x/ContentService/openapi.json`, 404. The `//` check in its Tomcat guard
      reads the whole target, scheme and host included, before any segment is read.
      T033b-2b's record first said content-node "reads the wrong segment"; it never gets
      that far. The shared raw path takes the scheme and host off, as `rawPath` does.
      **Low priority:** only a client connecting to content-node itself can send one.
      nginx's `proxy_pass` with no URI (every route in `routes-core.conf`) forwards the
      request's path in origin form: measured with the nginx image, an absolute-form
      `GET http://x/ContentService/openapi.json` reached the upstream with the target
      `/ContentService/openapi.json`.
    - **The species filter's capital.** content-node's `objects.ts` `speciesFilter`
      upper-cases the first UTF-16 unit. `javaCapitalize` and `capitalised` title-case the
      first code point (the digraphs), and leave a letter whose upper case is two letters
      (`ß`) as it is.
  - On `main` first, as T033d's move was (`scripts/check-move.mjs` for the moves). Then,
    after the sync, analysis-node's copies go on `v100`. Seen failing: the absolute-form
    case on content-node (404 before).
- [x] T033g **(main)** (#1584, in `v100` by #1585) content-node's remaining copies of java-compat's text helpers (the
      periodic review of 31 Dec 2026, b, B-L2, which owed them to a `main` pull request
      that no task held; #1582's review). Each copy is given up for java-compat's:
  - `tools/content-node/custom-interactors-parse.ts`: `javaTrim`, `javaSplit`,
    `javaWhitespace` (by `isJavaWhitespace`: the copy is a regex of Unicode classes, which
    agrees on all 65,536 code units today but would drift with Node's Unicode version) and
    `SPACE` (by `JAVA_SPACE`, which is on `v100` only: that one waits for the `v100`
    merge);
  - `tools/content-node/psicquic-answer.ts` and `jsoup-text.ts`: `javaTrim`, and
    psicquic-answer's comment that a leaf may not import it (since T025 java-compat is open
    to every module);
  - `tools/content-node/reaction-layout/text.ts`: `javaTrim`, whose text differs
    (`substring` for `slice`), so an edit, reviewed as one;
  - `tools/content-node/snapshot-schema.ts`: `javaJson`, and its comment ("so this script
    needs no graph" no longer holds: `java-json.ts` imports nothing).
  - `scripts/check-move.mjs` reports each as a move but reaction-layout's (it did not:
    see Done). The specs that
    cover the files pass unchanged (`custom-interactors-parse.spec.ts`, `psicquic*.spec.ts`,
    `jsoup-text.spec.ts`, `reaction-layout/*.spec.ts`; `snapshot-schema.ts` has only
    `tools/load.spec.ts`).
  - **Done** in #1584, with `SPACE` in #1585 (the sync that brought it to `v100`, where
    `JAVA_SPACE` is: `SPACE` is `[${JAVA_SPACE}]` and the tuple separators
    `[${JAVA_SPACE},;]+`, the same characters). Every copy was compared with java-compat's
    over 3,254,147 inputs (every code unit and code point for the whitespace, random
    strings for trim, split and JSON, trim and JSON also over every single unit): no
    difference; the one intended change is that the whitespace table is fixed, where the
    copy's regex followed Node's Unicode version. `check-move.mjs` did not call them moves
    (exit 1): it compares doc comments and tokens exactly, `javaWhitespace` became
    `isJavaWhitespace` under another name and signature, and it does not read
    `reaction-layout/`; #1584's review confirmed none is a change of behaviour. The
    specs passed unchanged; #1584's review added cases for mutants that survived on
    `main`: jsoupText's trim as JavaScript's (`&emsp;a&thinsp;` and `&#1;a&#1;`, measured
    with the service's jsoup 1.14.3; `&nbsp;` cannot tell them apart, jsoup turning it to a
    space) and the custom-interactor value split as a plain split (`tuple-trailing-comma`,
    its answer written by `UploadProbe.java`). `SPACE`'s swap was checked over all 65,536
    code units (no difference), but no case guards it: `SPACE` as JavaScript's `\s` passes
    `custom-interactors-parse.spec.ts` (71): owed to T033h.
- [ ] T033h **(main)** Guards and copies left by T033g (#1585's review). A custom-interactor
      corpus upload with a no-break space (U+00A0) between two identifiers, its Java answer
      written by `fixtures/UploadProbe.java`, so that `SPACE` as JavaScript's `\s` fails
      `custom-interactors-parse.spec.ts` (it passes today). And three more copies of Java's
      `\s` class: `tools/content-node/search-core.ts` and `search-endpoints.ts`
      (`[ \t\n\v\f\r]`, on `main` too; `JAVA_SPACE` is on `v100` only, so after the
      merge, or on `v100`) and `tools/java-compat/tika-sniff.ts` (beside `JAVA_SPACE`
      itself).
- [ ] T033i **(main)** Java's hashCodes and Kryo's capacity once, in `tools/java-compat`
      (the periodic review of 1 Jan 2027, c). #1583's /simplify left "one `longHash` and
      the Kryo map capacity in `tools/java-compat` (moved on `main` first)" in the ticked
      T035, held by no open task. Each is written in analysis-node today:
  - `Long.hashCode`: `longHash`, one copy since the periodic review of 1 Jan 2027 (c), in
    `core/mapping.ts` (result-summary.ts' copy removed; a mutant dropping the high half of
    `core/mapping.ts`' passed every spec while it was a copy of its own), beside java-compat's
    `JavaHashMap.longObjectsHash`;
  - `Identifier.hashCode` (`31 * a + b`) and `Objects.hash`: kryo-order.ts's `hash31` and
    `interactorHash`, `core/mapping.ts`' `mainIdentifierHash` and `objectsHash`;
  - Kryo 5.3.0's HashMap capacity, `n < 3 ? n + 1 : (int) (n / 0.75f + 1f)`, in
    kryo-order.ts's `kryoMap`, beside `JavaHashMap.capacityFor` (HashSet's and Kryo's set);
  - `JavaHashMap`'s tree bins order equal hashes "by String.compareTo: the keys are
    strings". analysis-node keys them by numbers and by `IdentifierMap` objects too. Java
    orders a `Long` by `compareTo` (as JavaScript's `<` on numbers does), an
    `AnalysisIdentifier` by its id, and the other keys (`Identifier`, `MainResource`,
    `IdentifierMap`, an `InteractorIdentifier`) by `identityHashCode`, which no run repeats
    (T037a's B-L1 note). The comment is to say so, and a case is to hold the numeric order.

  On `main` first, each with a spec against the JDK's values (a long past 2^32 among
  them); then, after the sync, analysis-node's core and kryo-order.ts take them on
  `v100`. Seen failing: each helper's spec with the helper changed.

- [ ] T033j **(main)** The fetch's home on `main` too (#1594's review, F4). T040 (#1594)
      moved content-node's `user-address-fetch.ts` (with its spec) and `java-url.ts` to
      `tools/java-compat` on `v100` alone (`71c410fc`, a move), and then took content-node's
      rate by client (`ClientRate`, `clientKey`, `AtOnce`) and its caller's end
      (`callerGone`) into `java-compat/client-rate.ts` and `caller-gone.ts`. On `main`:
  - the same move, `scripts/check-move.mjs` confirming nothing changed, missing, added or
    rebound; then the same extraction, content-node's uploads and token reads using it,
    so that both branches have the same paths before `v100` is merged back;
  - until this is done, a security fix to content-node's fetcher on `main`
    (`tools/content-node/user-address-fetch.ts`, `java-url.ts`, the rate or the caller's
    end) is also made at its `tools/java-compat` path on `v100`, in a pull request of its
    own, and the merge of `v100` into `main` takes the `java-compat` copy.

  - also on `v100` alone (the periodic review of 2 Jan 2027): `jacksonUtf8`, moved from
    content-node's `interactors-custom-endpoints.ts` to `java-compat/java-json.ts` by
    #1592 (a move, `check-move.mjs` clean), and `tika-sniff.ts`' window exported as
    `SNIFFED_BYTES` by #1593. Both go to `main` with the rest;
  - the extraction is not a move `check-move.mjs` confirms: at `ddc42b08` it reports
    content-node's `visitorGone` missing and `clientKey`, `ClientRate`, `MINUTE_MS`,
    `callerGone` and `Leaving` added (`Rate` became `ClientRate`, giving seconds, not an
    answer; `clientOf(request)` became `clientKey(realIp)`; `visitorGone` `callerGone`,
    the same body). Its evidence is content-node's specs passing unchanged, and each
    reshaped piece read against the old.

  Seen failing: none needed for a move; content-node's specs pass unchanged on `main`.

- [ ] T033k **(main)** Java's UTF-8 bytes of a lone surrogate, once, in `tools/java-compat`
      (the periodic review of 2 Jan 2027, A-L1). `String.getBytes(UTF_8)` and Java's
      writers make a lone surrogate `?`; that rule is written four times, one of them new
      in #1592:
  - content-node's `psicquic-fetch.ts` `javaUrlEncode` (a regex of lone surrogates, `?`),
    `report.ts` `wellFormed` (the same regex), and `custom-interactors-store.ts`
    `javaBytes`' UTF-8 branch (`/\p{Surrogate}/gu`, the same units);
  - analysis-node's `answers.ts` `LONE_SURROGATE` (#1592, `analysisError`), on `v100`;
  - and `String.getBytes` for a charset of single bytes twice: `multipart.ts`
    `narrowBytes` and `javaBytes`' other branch.

  One `javaWellFormed` (a lone surrogate `?`) and one `javaNarrowBytes` in java-compat's
  `java-strings.ts`, with a spec over every lone and paired surrogate at both ends of a
  text; content-node's copies take them on `main`, then analysis-node's after the sync.
  Seen failing: the spec with the helper's regex dropping its lookbehind (a low surrogate
  after a high one made `?`).

- [ ] T033d [US3] **(main)** Spring's `Integer`, `String` and `Boolean` bindings in
      `tools/java-compat`, for T033b-2 (the periodic review of 31 Dec 2026, c, #1570):
  - A move, `scripts/check-move.mjs` confirming it: content-node's `java-text.ts`'s
    `JavaNumberFormat`, `javaParseInt` (with `javaDigit`), `javaParseInteger` (with
    `javaDecode`) and `javaTrimAll` (with its `JAVA_WHITESPACE` regex) into a new
    browser-safe `tools/java-compat/java-numbers.ts` (not `java-strings.ts`, which `v100`
    has added to, so the next sync takes both without a conflict); content-node's
    `spring.ts`'s `springInteger`, `springIntWithDefault` and `springIntegerWithDefault`
    into `spring-binding.ts`. Done (#1571, in `v100` by #1572), with `present`, which the
    three bindings call, moved into `java-numbers.ts` too: check-move counts 13
    declarations moved, none changed.
  - Then, in its own pull request: a String with a default (absent or one empty value the
    default, several joined by `,`) is written three times: content-node's
    `exporters-endpoints.ts` (`exporterParameters`' `text`), `search-diagram-endpoints.ts`
    (`singleString`) and, on `v100`, analysis-node's `spring.ts` (`springText`, moved there
    from `identifiers-endpoints.ts` by T034);
    and a Boolean with a default twice: `exporters-endpoints.ts`' `boolean` and
    analysis-node's `spring.ts` `booleanWithDefault`. One `springStringWithDefault` and one
    `springBooleanWithDefault` in `spring-binding.ts`, used by content-node's two files on
    `main`, and by analysis-node's on `v100` after the sync.
  - **Also owed** (the periodic review of 1 Jan 2027, #1576), in the same pull request
    or its own; each a copy of what java-compat now holds, none answering differently
    today:
    - `tools/content-node/psicquic-clients.ts` declares a second exported
      `JavaNumberFormat` class, beside `java-numbers.ts`'s, and a second
      `Double.parseDouble` (`parseDouble`, throwing with Java's messages and refusing the
      hexadecimal floats java-strings' `javaParseDouble` reads). Four content-node files
      import that class. An `instanceof` against the wrong one of the two would be false,
      turning Java's 400 into the service's 500; today each catch pairs with its own
      thrower. One class (java-numbers'), and one parser that can give Java's message
      (`javaParseDouble` with a throwing form beside it).
    - `tools/content-node/contact.ts`'s `JAVA_WHITESPACE` set (for `javaBlank`) lists
      Character.isWhitespace's code points a third time, beside java-strings'
      `JAVA_WHITESPACE_RANGES` and java-numbers' regex built from them: the same points.
      `javaBlank(text)` is `javaTrimAll(text) === ''`.
    - `spring-binding.ts` writes the same `attempt` (`javaParseInteger`, a
      `JavaNumberFormat` caught as its message) in each of its three Integer bindings,
      moved unchanged by #1571; one private helper.
    - analysis-node's `doubleWithDefault` (`tools/analysis-node/spring.ts`) is
      `springIntegerWithDefault`'s steps with `javaParseDouble`; if the String and
      Boolean helpers move, a `springDoubleWithDefault` beside them, or a comment saying
      why not.
- [x] T034 [US3] (#1581) Token reads: `token-endpoints.ts`, contracts/operations.md 21–27 (the
      result with filters, sort and paging, species filter, pathway filter, resources,
      not found, page of a pathway, binned sizes). Token errors are 400, 404 or 410.
      Seen failing: a `pValue` filter whose boundary differs from Java's recorded answer;
      the page counted from 0; a token dated within 7 days and no longer held answered 404.
  - Decide what a token whose held result is of another release answers (the periodic
    review of 31 Dec 2026, c): the tokens volume outlives a data file, and the
    identifiers operations discard such a result only when the same input comes again
    (T033b-1). What Java answers for a stored result of an earlier `analysis.bin` is
    read from `TokenUtils` first. Either such a token is answered as stored, or it is a
    410 and the result discarded; a difference from Java is declared.
  - Its pages go through `result-summary.ts`'s `resultAnswer`, whose `page` throws
    `PageOutOfRange` for a page that would start before the first pathway (T033b-2a): the
    token reads answer it as `identifiers-endpoints.ts`' `fromText` does, the caller's
    400 in Java's envelope under the register's row, never the error handler's 500 (the
    periodic review of 1 Jan 2027, #1576). That row ("A page that would start before the
    first pathway") names operation 6 alone: it widens to the token reads' operations
    when T034 answers them. Seen failing: a token read with
    `pageSize=2&page=1073741825` answered 500.
  - **Done in #1581, on v100 (1 Jan 2027).** Read from analysis-service `9b147e1`
    (`TokenController` lines 41–137, 146–178, 288–298 and 376–410,
    `AnalysisHelper.getSpecies`, `getSpeciesList`, `getInputIdentifiers` and `filter`,
    `HandlerExceptionResolverImpl`) and analysis-core `74e3ffe` (`TokenUtils.getFromToken`,
    `ResultDataUtils`, `AnalysisStoredResult.filterPathways`, `getResultSummary`,
    `filterByPathways`, `filterBySpecies`, `getPage`, `getBinnedPathwaySize`,
    `getNotFoundIdentifiers`, `PathwayNodeSummary.is`, `ResourceSummary`, `PathwayBase`,
    `Bin`, `MapSet`, `HierarchiesData`'s HashSet of the identifiers not found).
    - `token-endpoints.ts` (new family) answers all seven, each binding its method's
      parameters in their order: `includeDisease` a `Boolean` with no default (absent or
      blank, the result's own; given, 21's summary says it, as the controller sets it);
      `importableOnly` false by default; `pValue` 1; `binSize` 100, then `Math.max(…, 100)`;
      the Integers as 3–8's; Strings joined by `,`. Then the controller's steps before the
      token, the token (`TokenRefused`: 400, 410 within 7 days, else 404, in Java's
      envelope with no message, as `ResourceGoneException`), and the steps after it, in
      Java's order (22: `getSpecies` past a Long before the token, a species not found
      after it, as `getFromToken(token).filterBySpecies(s.getDbId(), …)` evaluates; 27:
      `binSize`'s null before, `pValue`'s after). 21's summary token is the one minted
      (`tokenFor`), whatever spelling asked for it.
    - `result-summary.ts`: `pathwaysAnswer` (23: `filterPathways`, then
      `filterByPathways`' second `filterPathways(resource, importableOnly)`, which drops a
      size of 0 that `min`/`max` let through, in the stored order), `speciesFilteredAnswer`
      (22), `pageOf` (26: `i / pageSize + 1`, Java's int division, so `pageSize=-2` puts
      the fourth pathway on page 0; -1 where not kept), `resourcesAnswer` (24),
      `notFoundAnswer` (25: a JavaHashMap by the id's String.hashCode, then
      `AnalysisHelper.filter`), `binnedAnswer` (27: TOTAL's slot 0, never the importable
      one, and a JavaHashMap of Integer keys), `pathwayIs` (`Long.valueOf` through
      java-compat's `javaParseInt`, so `+001` and other scripts' digits are a database
      id), and `namesResource` (moved from `identifiers-endpoints.ts`). `held.ts` (new
      leaf): `readStored`, what `readHeld` and the token reads share. `spring.ts`:
      `pathVariable` (the path decoder moved there, each `{name}` at its template's
      segment), `parameterValues`, `springText` and `booleanOrNull`; `species-list.ts`:
      `speciesOf`.
    - **Decided: a token whose held result is of another release is answered as
      stored.** `TokenUtils.getFromToken` reads whatever file the token names
      (`ResultDataUtils.getAnalysisResult`, Kryo) and checks no release; the stored
      result is self-contained in Java and here (names, species and counters copied), so
      Node answers as Java does, and no row is declared. The identifiers operations still
      discard such a result when the same input comes again (T033b-1's review), so the
      token is then 410 within its 7 days. **For the owner**: Java's own description of
      every token operation documents 410 as "Result deleted due to a new data release",
      which Java's code does not do itself; here the tokens volume outlives a data file,
      so an earlier release's token is answered until the bound removes it. If the owner
      wants the documented 410, it is a `stored.release` check in `fromToken` and a row.
    - A held file the service can no longer read (another stored format, or unreadable)
      is discarded and answered as a token not held (410, then 404), where Java's Kryo
      would answer 500 on every read: declared (a row). Four more of Java's 500s are the
      caller's 4xx here, declared in one row: 22's species not found (404), 23's body with
      nothing after its `=` (400), 26's `pageSize=0` for a pathway kept (400), 27's blank
      `binSize` or `pValue` (400). Rows widened: the flag's null (`importableOnly`, 21–23
      and 26), the page (21, and 25's end wrapping past the largest int,
      `pageSize=2147483646&page=2147483647`), the species list and the species past a Long
      (21–23, 27). The section 18, the register 225.
    - The recordings: of the 14 recorded requests to operations 21–27, the 13 Java
      answered 200 answer 200; `token/not-a-token`, Java's 500, is 400 by T020's rule
      (T023's row).
      Comparing the answers waits for T045. **Owed to T037** (done in T037a, #1587): each identifier not found's
      `exp`, and 22's expression bounds (from each pathway's values), are empty or absent;
      the stored form does not yet keep the values.
    - Seen failing, the new specs against `v100`'s sources: all 19 of
      `token-endpoints.spec.ts` and the 8 new `result-summary.spec.ts` cases. Mutants,
      each from a kept copy, restored and compared with `cmp`, all run again after
      /simplify (40, 39 caught): the three
      T034 names (`<` for `<=` in the p-value filter, and in the bins; the page counted
      from 0; a token within 7 days no longer held answered 404), the page by `floor`,
      `pageSize=0` not refused, `PageOutOfRange` not caught (500), the bins on the
      importable TOTAL, without interactors, in insertion order, `binSize` not at least
      100, its null after the token, `pValue`'s null before it; the identifiers not found
      in stored order, `pageSize` not clamped, the wrap not refused; `pathwayIs` untrimmed,
      or by `Number`; 23's second filter dropped, its `=` not read, or nothing after it
      taken; 22's species by another id, unsorted, filtered with `includeDisease` false,
      its 404 before the token, its Long past after it; the resources' `filtered` 0; 21's
      summary `includeDisease` not set, or true by default; the token as asked; another
      release refused; an unreadable file not discarded; the flag's null and the resource
      unchecked; token refusals not caught; the path by `decodeURIComponent`; `getSpecies`
      untidied; 23's identifiers kept as given rather than `Long.valueOf`'s text, or
      matched by stable id alone. One survives, equivalent: 25's negative `page` read as
      itself (every such start is negative or past the list, as 0 makes it).
    - /simplify (one reviewer, the host's one-agent rule): `tokenRead` builds each
      endpoint from its path's suffix and hands the steps the path's variables and the
      token; one `filters()` binding for 21, 23 and 26 (every binding failure is the same
      400, so their order shows nowhere); `SpeciesPastLong` caught once; 23 matches the
      normalised identifiers by a set (`R-` as sent, the rest as `Long.toString`, which
      is `PathwayNodeSummary.is` for them), not `pathwayIs` per pair; `booleanWithDefault`
      reads through `booleanOrNull`; `mapping-endpoints.ts`' flags through
      `parameterValues`. Left, **owed** (already in T033b-2b's list, and held by T033f
      since the periodic review of 1 Jan 2027, b): the path decoder, now `spring.ts`'s
      `pathDecoded`, is content-node's `javaPathDecode` again and belongs in
      `tools/java-compat`, moved on `main` first.
    - **#1581's review** (1 Jan 2027), each fix's case seen failing first (on the
      reviewed head `258033ca`, or on a mutant from a kept copy, restored, `cmp`):
      - Operation 25's order was wrong at 12, 24, 48 … (3·2^k) identifiers not found:
        Java answers the set Kryo read back, and Kryo 5.3.0 (the jar in the deployed
        AnalysisService war; `kryo.version` 5.3.0 in reactome-parent 1.0.5-SNAPSHOT)
        rebuilds a HashSet in `CollectionSerializer.create` as `new
HashSet(Math.max((int) (size / 0.75f) + 1, 16))` (its bytecode, `javap`), adding
        the saved set's order. `notFoundAnswer` now rebuilds so (`JavaHashMap.capacityFor`,
        `tableSizeFor`). The twelve-id case's order was measured: that HashSet written and
        read back by Kryo 5.3.0 as `ResultDataUtils` does, on JDK 11. Seen failing on
        `258033ca`; mutants: no rebuild, a rebuild at 16.
      - Operation 27 reading the result's own `includeDisease`, and operation 21's
        `order`, had no case (`?? true` and `order: null` survived): cases added, each
        mutant caught.
      - FR-024's `resource` 400: this PR extends it to operations 21–23, 26 and 27; its
        row stays T023's, as before.
      - Spring's suffix pattern on `{pathway}` and `{token}`: off. The war ships Spring
        Boot 2.7.6 (spring-webmvc 5.3.24), whose `WebMvcProperties.Pathmatch` defaults to
        `PATH_PATTERN_PARSER` with `useSuffixPattern` false (its bytecode), and
        analysis-service `9b147e1` sets no path matching (`WebConfig`,
        `application.properties`). So `/page/R-HSA-1.x` names `R-HSA-1.x` (-1), as here; a
        case added, and a mutant stripping the suffix caught.
    - **The periodic review of 1 Jan 2027 (b):**
      - The three contract types T034 first writes (`AnalysisPathwayBase`,
        `AnalysisSpeciesFilteredResult`, `AnalysisBin`) kept T026's `@public` tag, against
        T033's rule that a type a writer reads loses it. The tags are dropped, so knip
        holds them. Seen failing: with the tags, `result-summary.ts` no longer using
        `AnalysisBin` left the dead-code count at 99; without them, it is 100.
      - The token reads' 503 on a service started without its analyses had no case: a
        mutant answering it with the error handler's 500 passed all 22 analysis-node spec
        files. A case now asks all seven operations, and fails on that mutant.
      - The Kryo order of operation 25 was checked again, with the war's Kryo 5.3.0 jars
        on JDK 11 against `notFoundAnswer`'s rebuild: the same order at 11, 12, 13, 23, 24,
        25, 48, 96, 100 and 192 ids, reordered from the saved set at 12, 24, 48, 96 and 192.
        No other answer of operations 3–8 or 21–27 is read from a set or map Kryo rebuilds.
        `resourceSummary` and `speciesSummary` are lists, sorted when the analysis ran,
        and operation 27's `MapSet` is made fresh on each read.
- [x] T035 [US3] (#1583) Found and reactions: operations 28–30, 32 and 33. Seen failing:
      found identifiers without their main identifiers; reactions from another species.
  - **Owed** (#1581's review): every answer written from a HashMap, HashSet or MapSet
    that Java reads back from Kryo takes Kryo 5.3.0's pre-sized rebuild order, not the
    saved map's: `CollectionSerializer.create` makes `new HashSet(Math.max((int) (size /
0.75f) + 1, 16))`, and `MapSerializer.create` `new HashMap(size < 3 ? size + 1 :
(int) (size / 0.75f + 1f))` (no floor of 16; both from their bytecode), each filled
    in the saved order (T034's `notFoundAnswer`). `getFoundReactions`' HashSet is made
    fresh per request, so it is the plain HashSet order.
  - **Done in #1583, on v100 (1 Jan 2027).** Read from analysis-service `9b147e1`
    (`TokenController` lines 186–243, 250–255 and 306–369) and analysis-core `74e3ffe`
    (`AnalysisStoredResult.getFoundElmentsForPathway(s)`, `getFoundEntities`,
    `getFoundReactions`, `getPathway`; `FoundEntities`, `FoundEntity`, `FoundElements`,
    `FoundInteractors`, `IdentifierMap`, `IdentifierSummary`, `PathwayNodeData`'s
    `entities`, `reactions` and `getReactions`, `PathwayNode.process`,
    `EnrichmentAnalysis.analyse`, `Identifier`, `Resource`, `AnalysisReaction`, `MapSet`,
    `ResourceFactory.getResource`, `ResultDataUtils`' Kryo).
    - **Bindings**, each in its method's order. 28 (`getTokenHitEntitiesPathways`): the
      token, the text/plain body (missing, Spring's 400), `resource` (`TOTAL`); then
      `getInputIdentifiers` before the token. 29 (`getTokenHitEntitiesPathway`): the token,
      `{pathway}`, `resource`. 30 (`getTokenIdentifiersPathway`): the token, `{pathway}`,
      `page` and `pageSize` (`Integer`, no default), `resource`; the hidden, deprecated
      `/summary/{pathway}` (`getTokenSummaryPathway`) calls it and answers the same here.
      32 (`getTokenFilterPathwayReactions`): the token, `{pathway}`, `resource`, `pValue`
      (`Double`, 1), `includeDisease` (`Boolean`, none: the result's own), `min`, `max`,
      `importableOnly` (`false`). 33 (`getTokenFilterPathwaysReactions`): as 32 with the
      body for `{pathway}`, `getInputIdentifiers` after Spring's binding and before the
      token. After the token: the flag's null 400 (32, 33) and a `resource` naming none 400
      (FR-024, now 21–23, 26–30, 32 and 33; its row stays T023's).
    - `found-summary.ts` (new, shared, above `answers` and `result-summary`):
      `FoundEntities` and `FoundElements` over every stored pathway (28–30 never filter),
      `getFoundReactions` over `filterPathways`' (`result-summary.ts`' `keptPathways`, new,
      with `resourceName`, `resourceJson` and `longHash` exported). 28 and 29 answer
      `interactors` `[]` and `foundInteractors` 0 (T036's), `exp` `[]` (T037's). 30's
      page not within the identifiers is Java's null: 200, no body, no Content-Type, as
      Spring writes a null `@ResponseBody`; `pageSize=0` is an empty page, as Java's. 30's
      end past the largest int (`pageSize=2147483646&page=1073741824` with three found) is
      `PageOutOfRange`'s 400, where Java's `subList` throws. `server.ts`: OPTIONS and 405
      name the methods of every mapping the path matches (`/reactions/pathways` is 32's GET
      and 33's POST), as Spring's partial matches do; the order of two mappings' methods is
      not measured.
    - **The stored form is unchanged** (`FORMAT` 1): each pathway's `found` triples (the
      submitted identifier, the key's resource, the sample's main identifier) are
      `PathwayNodeData.entities`' keys and elements, and its `reactions` pairs its
      `reactions`.
    - **Kryo's order, measured.** Each pathway's `entities` and `reactions` are built as
      the analysis fills them (`MapSet.getOrCreate`'s `computeIfAbsent`, a new key at its
      bucket's head; each set's `add`), then as Kryo 5.3.0 reads them back (the map
      pre-sized `n < 3 ? n + 1 : (int) (n / 0.75f + 1f)`, each set `max((int) (n / 0.75f) +
1, 16)`, filled in the saved order); what `FoundEntities` and `getFoundReactions`
      make per request are fresh HashSets and HashMaps, an `IdentifierMap` keeping the
      bucket of its hash when added though `merge` adds ids to it later. A program copying
      those classes' fields, equals and hashCodes and `FoundEntities`' and
      `getFoundReactions`' loops, run with the war's Kryo 5.3.0 jars and `ResultDataUtils`'
      Kryo settings on JDK 11, answered 3,300 random pathways (up to 80 entities and 100
      reactions, database ids past 2^32 among them) exactly as `found-summary.ts` does:
      the found identifiers with TOTAL, and the reactions with TOTAL, TOTAL importable only
      and each resource. Three are kept as `fixtures/found-order-kryo.json` (five since
      #1583's review). Mutants against
      that run (600 cases each): the map not pre-sized (110 differ), the sets not (28), the
      map with a floor of 16 (17), the analysis's map filled by put (304), an
      `IdentifierMap` hashed by its resource alone (262). Left open (B-L1, the owner's): two
      keys in one bucket of both tables come in the stored order, where Java's is the order
      its analysis met them.
    - The register: rows widened, none added (the section 18, the register 225): the
      flag's null (32, 33), the page wrapping past the largest int (30), the body with
      nothing after a `=` (28, 33).
    - The recordings: the 9 recorded requests to 28–30, 32 and 33 (operation 31's are
      T036's) answer their recorded 200, each pathway read as the fixture's `R-HSA-1`.
      Comparing the answers waits for T045.
    - Seen failing, the new specs against `v100`'s sources: all 11 new or widened cases
      of `token-endpoints.spec.ts` (the token's 410 and 503 for the new operations among
      them), both of `found-summary.spec.ts` (its module missing), and the route order.
      Mutants, each from a kept copy, restored and compared with `cmp`, all caught, all run again after /simplify (18):
      the two T035 names (the found identifiers mapped to the submitted identifier, not
      its main identifiers; the reactions of every kept pathway, the list ignored, so
      R-HSA-1 gets the mouse pathway's 110); 30's null as 404; 30's counts over the
      filtered identifiers; the resource unchecked in 29, and in 30; 28 and 29 on the kept
      pathways alone; `Allow` by one mapping; the wrap not refused; 30's resources all for
      any resource; 28's list de-duplicated; TOTAL by `getResource`'s name
      (`total%01`); `importableOnly` ignored; `FoundEntities.filter`'s TOTAL in any case;
      no merge; 33's body read before the parameters' binding (caught once a case with
      `pValue=abc` was added); 32's flag's null unchecked; 30's negative start taken.
    - /simplify (one reviewer, the host's one-agent rule): 30's second filter (a no-op once
      the first has kept one map of the resource) dropped; `TOTAL` exported once; a map of
      the identifiers by id for `merge`, not a search per key; 32 and 33 share one answer,
      23 reads its body through `body()`; the server's routes made once for `Allow`; the
      Kryo comparison run again after it (3,200 random pathways, all the same). Left, as
      they reach past this diff: one `longHash` and the Kryo map capacity in
      `tools/java-compat` (moved on `main` first), `notFoundAnswer` through `kryoSet`, one
      `subList` paging helper for 25 and 30, and normalising 32's and 33's identifiers once.
    - **#1583's review** (1 Jan 2027; no high or medium finding: the measuring program
      mirrors analysis-core, `computeIfAbsent`'s insertion at its bucket's head confirmed on
      JDK 11, and 1,000 more cases, with real resource names, the same as Java's). Each fix
      seen failing first on its mutant, from a kept copy, restored and compared with `cmp`:
      - The fixture's resource names never shared a bucket, so the order in which
        `FoundEntities`' `MapSet` of resources and the resources' counts
        (`resourceToIds`) are filled was untested: both filled by get and put rather than
        `computeIfAbsent` passed every spec. Two cases measured as above with real names
        (UNIPROT and EMBL, ENSEMBL and CHEBI, NCBI_NUCLEOTIDE and COMPOUND each share a
        bucket of 16; EMBL and COMPOUND auxiliary) are added, and catch both (600 measured
        cases: 380 and 10 differ from Java).
      - 30's negative page read as 0 had no case: `page=-1&pageSize=2147483647` (Java's
        null, no body) is added; the page unfloored wraps to a start within the list.
      - A named resource's reactions take no `importableOnly` (`getReactions(mainResource)`):
        a case that an auxiliary resource's are the same with it is added; dropping them
        with `importableOnly` was not caught before.
      - The order of `Allow`'s methods where two mappings match (`/reactions/pathways`,
        here `GET,HEAD,POST,OPTIONS`) comes from Spring's `MappingRegistry`, a HashMap keyed
        by `RequestMappingInfo`: not computed here, and listed under T045 to measure; no
        register row for an unmeasured order.
      - **Said plainly (B-L1, for 28–30, 32 and 33):** the stored `found` triples and
        `reactions` pairs are in the Node core's order (by main identifier, then sample,
        identifier and key resource; the reactions by resource, then reaction), not the
        order Java's analysis met them. So where two keys or elements share a bucket in both
        of Java's tables (an identifier's entities, a pathway's reactions), some real
        answers of these operations will differ from Java's in order, and T045's
        comparison will show it.
      - FR-024's `resource` 400 now reaches operations 28–30, 32 and 33 too, where Java
        answers 200; its row stays T023's.
    - **What the Kryo comparison proves, said plainly** (the periodic review of 1 Jan 2027,
      c, as #1587's review said of T037a's): `Found.java` is given synthetic stored-form
      data, the same random entities and reactions, in the same order, that
      `found-summary.ts` reads, so B-L1 is untested by it. It
      proves the orders Kryo reads them back in and the ports of `FoundEntities`,
      `FoundElements` and `getFoundReactions`, not that the stored `found` triples and
      `reactions` are what Java's analysis puts in `PathwayNodeData` (T031–T033's port; the
      recordings check statuses alone). That waits for T045.
- [x] T036a [US3] (#1586) Interactors: the interactor table in the analysis (counting entities
      and interactors together, fix c's definition), interactors through operations 3–8 and
      21–30, and operation 31. Seen failing: the combined p-value with entity-only k (bug c
      reintroduced).
  - **Owed** (#1581's review), done here: the interactors' maps and sets read back from Kryo
    are in Kryo's pre-sized rebuild order, as T035's note says.
  - **Done in #1586, on v100 (1 Jan 2027).** Read from analysis-service `9b147e1`
    (`TokenController` lines 257–279) and analysis-core `74e3ffe`
    (`EnrichmentAnalysis.analyse`'s interactor loop, `IdentifiersMap.get`, `InteractorNode`,
    `PathwayNode.processInteractor`, `PathwayNodeData`'s `addInteractors`, `foundTotal`,
    `getInteractorsFound`, `getEntitiesAndInteractorsFound`, `setResultStatistics`,
    `setAggregatingCounterStatistics` and `hasResult`, `HierarchiesData.setResultStatistics`,
    `FoundInteractors`, `FoundInteractor`, `FoundElements`, `IdentifierSummary`,
    `InteractorIdentifier`, `MapSet`).
    - **Fix (c)'s definition**, from research R3 ("k is the found count, entities and
      interactors together where interactors are on ... p ... `interactorsRatio`") and R4's
      table (c), spec.md's edge case "Interactors on", T012, and the dump golden is made
      from (`deploy/analysis-export`'s `Dump.java`: k `getEntitiesAndInteractorsFound` of
      the TOTAL, the importable TOTAL and each resource). No analysis-core branch holds (c)
      yet (T012 is not opened). So in every counter slot, the TOTALs too, k is
      `foundTotal`'s count (each main resource's distinct identifiers and accessions, summed
      over the resources in the TOTALs, the auxiliary ones left out of the importable one)
      and p the slot's interactors ratio; today's Java passes the TOTALs' entities alone
      (bug c). That difference is T023's row ("the combined p-value with interactors"),
      still owed there.
    - **The analysis** (`core/analysis.ts`, `interactors` in the request): each interactor
      of the identifier's interactor keys (`isoformKeys` over the interactors' keys, so
      UniProt isoforms too), never projected, finds the identifier and, in every pathway it
      is in, puts its accession under the resource of each main identifier it interacts with
      into the sample (n); where it has reactions in the pathway (`processInteractor`'s
      check), it is kept there and in every ancestor as (interactor, main identifier,
      identifier), its reactions under that resource. A pathway found through an interactor
      alone is hit. New per pathway and slot: `interactorsFound` (distinct accessions) and
      `combinedFound` (`foundTotal`); per pathway, the interactors kept.
    - **Operation 31** binds the token, `{pathway}`, `page` and `pageSize` (`Integer`, no
      default), `resource` (`TOTAL`); after the token, a `resource` naming none 400 (FR-024,
      now 21–23 and 26–33; its row stays T023's; Java answers 200, no body). 404 where the
      pathway is none or found no interactor (`getFound() == 0`);
      `filter(resource, pageSize, page)` with the resource upper-cased; null (200, no body, no Content-Type)
      where the page is not within them; an end past the largest int 400 (the register's
      page row widened); `found` the page's size; `resources` `[]` for TOTAL (the set
      `FoundInteractors` never fills), else the one asked for. 28 and 29 answer
      `FoundInteractors.filter(resource)` (`TOTAL` exactly as written, else upper-cased),
      `foundInteractors` their number. 21–27 read the counters: `interactorsFound` and the
      found together, no longer 0 and the entities alone.
    - **The stored form changed** (`FORMAT` 2): each pathway's `interactors` quadruples (an
      accession and the id it interacts with, rows of a new `names`; a main resource; a
      submitted identifier), and its counters' interactors found and found together from
      the analysis. A held result of format 1 is not read (NotStored): discarded and
      answered as a token not held, under the register's existing row ("A held result the
      service can no longer read").
    - **Kryo's order, measured.** `FoundInteractors` over the pathway's `interactors` as
      `addInteractors` fills them (`computeIfAbsent`), then as Kryo 5.3.0 reads them back
      (the map pre-sized `n < 3 ? n + 1 : (int) (n / 0.75f + 1f)`, each set
      `max((int) (n / 0.75f) + 1, 16)`), then fresh `MapSet`s keyed by `Resource` and by
      `IdentifierSummary` (the id alone). A program copying those classes' fields, equals and
      hashCodes (`InteractorIdentifier`'s `Objects.hash(id, mapsTo)`) and the constructor's
      loops, run with the war's Kryo 5.3.0 jars and `ResultDataUtils`' Kryo settings on
      JDK 11, answered 3,600 random pathways (up to 120 interactors, real resource names
      sharing buckets) exactly as `found-summary.ts` does; six are kept as
      `fixtures/interactor-order-kryo.json`. Mutants against 600 of them, and each caught by
      the fixture's spec: `InteractorIdentifier` hashed without `Objects.hash`'s base (105
      differ), a `MainIdentifier` by its resource alone (306), the fresh maps filled by get
      and put (359), the saved order taken as read (343), the map not pre-sized (47), the
      sets not (4), what an identifier interacts with kept per resource (600). B-L1 holds
      here as for T035: two keys in one bucket of both tables come in the core's order.
    - The register: one row widened, none added (the section 18, the register 225): the
      page wrapping past the largest int (31).
    - The recordings: the one recorded request to 31 answers its recorded 200, its pathway
      read as the fixture's R-HSA-1 (an ancestor of the interactor's); the two recorded
      interactors-on requests to 3–8 answer theirs (identifiers-operations.spec.ts).
      Comparing the answers waits for T036b.
    - Seen failing, the new specs against `v100`'s sources: 26 cases of `analysis.spec.ts`,
      `stored-result.spec.ts`, `found-summary.spec.ts`, `token-endpoints.spec.ts` and the
      route order. Mutants, each from a kept copy, restored and compared with `cmp`, all
      caught: bug c reintroduced (the TOTALs' k the entities alone: the fixture's case, the
      random reference's and golden's, and 21's p-value); the interactors' isoform keys not
      all taken; an interactor with no reactions in a pathway hitting it; its accession
      left out of the sample; the interactors' TOTAL counted per resource; `foundTotal` not
      a set; the entities' identifiers left out of it; the entities ratio kept with
      interactors; a pathway found through an interactor alone not hit; 31's resource
      unchecked, its 404 without interactors, TOTAL's resources, `found` over all, the
      resource not upper-cased; 28's and 29's interactors empty, and `total` taken as TOTAL;
      the stored interactors found 0; the interactors setting not passed to the analysis;
      `names` unchecked on reading.
    - /simplify (one reviewer, the host's one-agent rule): the interactors' hits made where
      they are found, not from a buffer walked afterwards; no array per record in the hot
      loops; the reaction key one helper; 31 bound and answered by 30's endpoints; one
      `MapSet.add` helper for the fresh maps; no copy of TOTAL's list. Every mutant above,
      and 3,000 more random pathways against Java, run again after it, all caught, all the
      same. Left, as they reach past this diff: 25's paging through the same `pageOf`, and
      the entities' `foundTotal` keys, unique already, merged without a sort.
    - **#1586's review** (1 Jan 2027; no correctness finding: fix (c) as `Dump.java` and
      analysis-core compute it, n with interactors on all three sides; `processInteractor`,
      operation 31 and `Interactors.java` as analysis-core and the controller; the
      reviewer's four mutants caught). Fixed: each interactor's accession and reactions are
      pushed once per resource it interacts under in a pathway, not once per main
      identifier (specs pass; skipping them altogether caught by 9 cases; leaving the
      per-resource set unfilled, the former behaviour, survives, as an equivalent mutant
      should); `held.ts` and #1569's review note name T036a's bump, not T037's. The
      whole-proteome timing and memory with interactors is owed under T047.
      - **Said plainly:** the "golden" seeds of `analysis.spec.ts` are self-consistency:
        golden's p-value arithmetic over the core's own n, p and k, not k and n set against
        golden's rows. The real check is T036b, against `corpus/golden/99.tsv`, which holds
        14,823 rows for its six interactors-on cases that analyse (counted here by case;
        the review's 13,845 leaves out `form-projection`'s 978). And B-L1 is likelier to
        show for interactors than for entities, with many per pathway sharing buckets.
      - **Also said plainly** (the periodic review of 1 Jan 2027, c): `Interactors.java` is
        given the synthetic quadruples `found-summary.ts` reads, in the stored order (B-L1
        untested by it). It proves `FoundInteractors` over
        Kryo's read, not which interactors the analysis keeps (`processInteractor`), nor
        fix (c)'s counts. Those rest on the reading, #1586's review, the recordings'
        statuses and T036b.
- [ ] T036b [US3] Interactors against the fixed Java: the interactors-on corpus cases pass
      against the fixed Java and golden (T036's done-criterion, split from T036a on 1 Jan
      2027). After T010–T015a (T012 is fix (c)) and with T045's run; its answers' orders
      show B-L1 for interactors too.
  - Its golden half needs no fixed Java (the periodic review of 1 Jan 2027, c): the Node
    service's n, p and k for the interactors-on cases against `99.tsv`'s 14,823 rows,
    with `--dump`, as T008 ran today's Java against golden. Run with today's Java as B
    under `--expect information`, it would test fix (c)'s counts against analysis-core's
    own found sets before T012 exists. Whether to run it early is in "Open for the owner".
- [ ] T037 [US3] Expression data: per-pathway column averages over de-duplicated
      identifiers, with T015a's weighting (owner, 30 Dec 2026: one value per main
      identifier, its submitted rows averaged first), the null handling, the minimum and maximum, and `EXPRESSION` results
      through every token operation. The expression corpus cases pass, with averages within
      1e-12 between the sides. Seen failing: averages over duplicated identifiers. In parts
      (1 Jan 2027, #1587): the comparison needs the fixed Java (T015a) and T045's run.
  - [x] **T037a** (#1587) The averages, with T015a's weighting, through every token
        operation, and their specs. Seen failing: averages over duplicated identifiers.
    - **Done in #1587, on v100 (1 Jan 2027).** Read from analysis-core `74e3ffe`
      (`PathwayNodeData`'s `groupEntitiesExpressionValues`, `calculateAverage`,
      `getEntitiesDuplication`, `getInteractorsDuplication` and `getExpressionValuesAvg`,
      `EnrichmentAnalysis.analyse` (each main identifier's value carrying the submitted
      row), `AnalysisIdentifier`, `InteractorIdentifier`, `Identifier`, `MainIdentifier`,
      `ExpressionBoundaries`, `ExpressionSummary`, `EntityStatistics`,
      `AnalysisStoredResult.filterBySpecies`, `FoundEntity`, `FoundInteractors`, `IdentifierSummary`,
      `ResourceFactory.getResource`) and analysis-service `9b147e1`.
      - **The definition** (T015a's, the owner's of 30 Dec 2026, research R12), per counter
        slot (TOTAL, the importable TOTAL, each main resource): the main identifiers found in
        the slot's resources, equal by their id alone as `AnalysisIdentifier` is; each one's
        value the average of the rows of every submitted identifier mapped to it, each row
        once; with interactors, each interactor found under them, equal by submitted
        identifier and accession as `InteractorIdentifier` is, with its submitted row. Then
        `calculateAverage` over them: per column the values not null, summed, over their
        number as a double, null where none. The same at both levels. No analysis-core branch
        holds T015a yet, so the definition is its text: where a main identifier has one row,
        today's Java and this agree bit for bit (measured below); where it has several, the
        difference is T023's row (added to T023's list, as T036a left fix (c)'s).
      - `expression.ts` (new leaf): `averages`, `slotAverages` and `expressionValues`, over
        the stored result, so a result read back averages as the one computed did (R12's
        defect cannot arise). `kryo-order.ts` (new leaf): found-summary's Kryo helpers moved
        (`scripts/check-move.mjs`, a copy reading analysis-node: 6 declarations moved, none
        changed; what it adds and rebinds is this change's), with `entitiesRead` and
        `interactorsRead`, a pathway's maps as Kryo reads them back, which found-summary and
        expression.ts share.
      - **Where the values now appear:** each pathway's `exp` in 3–8, 21, 22's `PathwayBase`
        and 23, in the statistics' slot (`[]` for an overrepresentation analysis, as before);
        22's `expressionSummary` `min` and `max` (T034's owed item), over the listed
        pathways in their order as Java's loop finds them (`max` only for a value not below
        `min`, so a descending run leaves it out), the resource's slot (`getResource`, main
        or auxiliary) or `TOTAL` exactly as written (the TOTAL's, not the importable one,
        whatever `importableOnly`), none for another; each identifier's submitted row as `exp`
        in 25 (T034's owed item), 28–30's entities and 28, 29 and 31's interactors. The
        summary's bounds (3–8, 21) were T033b's already. Downloads are T041's; the species
        comparison T038's; imports T039's.
      - **Doubles:** the sums are Java's double additions in Java's order, the order a fresh
        `HashSet` of the main identifiers (`String.hashCode`) and interactors
        (`Objects.hash(id, accession)`) iterates, added as `getEntitiesDuplication` and
        `getInteractorsDuplication` walk the pathway's maps read back by Kryo 5.3.0; a main
        identifier's rows in that walk's order. Written by java-compat's `javaDouble`
        (`doubleList`). Checked against Java's recorded answer (below). Java's fresh answer
        walks the maps as its analysis filled them, not as Kryo reads them, so where two
        main identifiers share a bucket its last bit may differ from Node's (within R2's
        1e-12), as B-L1. Also under B-L1, and negligible: where a bucket is a tree (nine
        keys sharing a bucket of 64 or more) and two `InteractorIdentifier`s tie on the
        whole 32-bit hash, Java orders them by `identityHashCode`, which no run repeats.
      - **Kryo's order, measured.** `Expression.java` copies analysis-core's classes (fields,
        equals, hashCodes), fills `entities` and `interactors` as the analysis does, writes
        and reads them back with the war's Kryo 5.3.0 jars and `ResultDataUtils`' settings on
        JDK 11, and computes today's `getExpressionValuesAvg` and T015a's weighting over the
        same walk. 3,300 random pathways (up to 120 entities and 30 interactors, 1–4 columns,
        short ids sharing buckets, real resource names with two auxiliary), every slot:
        `expressionValues` equal to T015a's weighting bit for bit in all 3,300; today's Java
        equal to it in all 1,218 with one row per main identifier and differing in all 2,082
        with several. Five are kept (six since the second review) as `fixtures/expression-order-kryo.json`, each failing one
        mutant (the walk in the stored order, the sums in insertion order, an interactor
        hashed by its id, the importable TOTAL with the auxiliary resources, one row kept).
      - **Against Java's recorded answers** (`tools/analysis-types/recorded/expression.json`,
        the site's demo analysis with interactors): R-HSA-2514859's found elements (27
        identifiers, one main identifier each, and an interactor of two accessions) averaged
        by `slotAverages` give Java's recorded `exp` bit for bit; summed instead in the order
        op 29 lists them (the entities, then the interactor once per accession), all four
        columns differ in the last place (the first record said three: corrected by #1587's
        review). The demo file analysed here answers
        Java's summary `expression` (`columnNames`, `min` -4.9, `max` 4.98) byte for byte, and
        each of the 28 identifiers Java listed in that pathway has Java's row as its `exp`.
        The corpus's golden (`99.tsv`) holds no averages, so nothing else there is checkable
        now.
      - **The stored form changed** (`FORMAT` 3): each submitted identifier's row (`values`,
        in `identifiers`' order; a non-finite double or -0.0 by its name), and, since #1587's
        review, each counter's averages (`exp`, in `counters`' order), made once from the
        stored form as it is stored. A held result of
        format 2 is not read (NotStored): discarded and answered as a token not held, under the
        register's existing row ("A held result the service can no longer read").
      - The register: no row added or widened (the section 18, the register 225); the
        weighting's difference is T023's (its list names it). The recordings: the 6 recorded
        requests of the expression analysis answer their recorded statuses with an expression
        submission (the demo file, one fixture identifier added so the fixture's pathways are
        hit), beside the existing replays with plain input.
      - Seen failing, the new specs against `v100`'s sources: all of `expression.spec.ts`
        (its module missing), the 4 new cases of `token-endpoints.spec.ts` and 2 of
        `stored-result.spec.ts`. Mutants, each from a kept copy, restored and compared with
        `cmp`, all 20 caught by the specs, all run again after /simplify (and, where they reach it, by the Java comparison's
        600 cases): one row kept per main identifier (today's Java); every row its own value;
        the sums in insertion order; an interactor hashed by its id; the importable TOTAL with
        the auxiliary resources (survived the first specs: the fixture has no auxiliary
        resource; a hand-made case added); interactors left out; a null counted; the walk in
        the stored order, in kryo-order.ts and in expression.ts; the pathway `exp` empty; 22's
        `max` a plain maximum, `TOTAL` in any case, `TOTAL` importable (survived first; the
        hand-made case catches it), the bounds over every species; the not-found, entity and
        interactor `exp` empty; `values` not decoded by name, or unchecked on reading.
      - /simplify (one reviewer, the host's one-agent rule): the aggregation through
        kryo-order's `hashSet`; one `resourceSlot` for the order and 22's bounds; each
        pathway's values made once per slot per stored pathway read (22 reads them twice; a
        memo by the pathway alone is the twentieth mutant, caught); 25's rows carried in its
        `JavaHashMap`s; `interactorsRead`'s hashes through its `split`. The Java comparison
        run again after it (3,000 more pathways, all the same). Left: `averages`' loop as
        written, and `values` checked and converted in two passes, as the counters are.
    - **#1587's review** (1 Jan 2027; no correctness bug). Each fix's check seen failing
      first (the new cases against the reviewed head's sources, or a mutant from a kept copy,
      restored, `cmp`):
      - **Performance.** The averages were made on every read, the Kryo walk again for each
        slot. A synthetic result of 20,000 identifiers by 10 columns, 2,000 pathways and
        535,666 found triples (`scratchpad` bench, not kept): operation 21 with no page
        4.6 s, operation 22 4.6 s, with `importableOnly` 8.8 s. Now each counter's averages
        are made once, as the result is stored, from the stored form itself, and kept in it
        (`exp`; a slot without a counter, which operation 22 can name, is made when read);
        the walk is made once per pathway, a slot reusing the TOTAL's averages where its
        walk is the TOTAL's, and Kryo's read simulated only for a set of two or more. The
        same result: storing 2.5 s, once; operation 21 with no page 0.44 s, operation 22
        0.38 s, with `importableOnly` 0.40 s, decoding the file 0.12-0.16 s of each. Over
        0.5 s for storing, so owed under T047 with the numbers. The Java comparison run
        again after it: 3,000 more pathways, all the same.
      - **Each row once** had no case: a submitted identifier reaching one main identifier
        through two key resources counted twice (mutant A) passed every spec. A hand-made
        case now kills it, and one whose three rows' sum differs reversed kills the rows
        summed in reverse (mutant B).
      - **What the comparison proves, said plainly:** `Expression.java`'s T015a weighting
        is this task's reading of T015a written again in Java, so the 3,300 bit-for-bit
        matches prove the port with Kryo's and the HashSet's orders, not T015a's meaning.
        The evidence that does not lean on that reading: the 1,218 pathways with one row per
        main identifier, against analysis-core's own averaging copied, and Java's recorded
        answer. What T015a's fixture must pin is in T037b.
      - The recorded answer's order claim corrected (all four columns, above); the T039 note
        narrowed to the null met once `min` is set; B-L1's tree-bin tie noted;
        `contracts/operations.md`'s "agree bit for bit" limited to the stored side.
      - Mutants, all 28 caught: the 20 above as they now read, and the stored averages not
        made, not read, read back without their names, or unchecked (the last two survived
        first: a case now stores a NaN average and refuses a cell that is not a double); the
        TOTAL's averages reused for any slot; Kryo's set read not simulated below 99 (first
        listed as "a set of two not simulated": the edit was `< 99`, caught by
        found-summary's Kryo fixtures; `< 3`, a set of two, survived: see below).
    - **#1587's second review** (1 Jan 2027, of `7655d3b5`; no correctness bug: a fuzz against
      `f710b25b`'s `expression.ts` and `kryo-order.ts` agreed on 15,119 slots bit for bit,
      the TOTAL's reuse included). Each fix's case seen failing on its mutant, from a kept
      copy, restored, `cmp`:
      - **M2:** a set of two left in the order given (`kryoMapSet`'s `< 2` as `< 3`) passed
        every spec, but is not equivalent (the fuzz: a last bit). A sixth measured case
        (seed 32, case 273 of 1,000, 12 entities) is added to
        `fixtures/expression-order-kryo.json`, found by running the measured cases against
        that mutant; it fails it.
      - **M1:** the TOTAL's reuse counted by main identifiers alone passed every spec. A
        hand-made case, an interactor of an auxiliary resource's main identifier beside the
        same main identifiers in both TOTALs, fails it.
      - The stored averages' shape is checked on reading: a pathway's rows one per counter
        (or none), each of every column (or empty), else NotStored. Its mutant, and the
        cell check it masked in the first case (rewritten with rows of the right shape),
        caught.
      - Mutants, all 31 caught: the 28 above, M1, M2 and the shape unchecked.
  - [ ] **T037b** The expression corpus cases pass against the fixed Java and golden, with
        averages within 1e-12 between the sides (T037's done-criterion). After T015a and with
        T045's run; its answers' orders show B-L1 for the sums' last bits.
    - T015a's JUnit fixture must pin two things T037a chose (#1587's review), and T037a
      follows what it pins: the order a main identifier's rows are summed in (with three or
      more rows the last bit depends on it; T037a sums them in the walk's order); and whether
      "the rows of the submitted identifiers mapped to it" are a pathway's (T037a: those
      found in the pathway) or the whole analysis's. They differ where an identifier (an
      isoform, say) reaches a main identifier only in some pathways.
- [x] T038 [US3] (#1589) Species comparison: operation 20, and its result through the token
      operations; a repeated comparison gives back its token, as Java does. Seen failing:
      the comparison against a species' own projection (not human's).
  - **Done in #1589, on v100 (1 Jan 2027).** Read from analysis-service `9b147e1`
    (`SpeciesController.compareHomoSapiensTo`, lines 31–58; `AnalysisHelper.compareSpecies`,
    lines 135–161, and its private `analyse`, lines 375–391) and analysis-core `74e3ffe`
    (`SpeciesComparison.getSyntheticUserData`, `TokenUtils.getFakedMD5`, `Tokenizer`,
    `SpeciesNodeFactory`, `SpeciesNode.equals`, `AnalysisSummary`'s species constructor,
    `UserData`'s three-argument constructor, `AnalysisIdentifier.equals`,
    `AnalysisStoredResult`'s constructor and `getResultSummary`).
    - **The binding**, in the method's order: `{species}` a `Long` (java-compat's
      `javaParseInteger(…, 64)`, NumberUtils.parseNumber: white space out, `0x`/`#` hex), then
      `pageSize`, `page`, `sortBy`, `order`, `resource` (`TOTAL`), `pValue` (1; blank, no
      filter), `min`, `max`, `importableOnly` (false); each failure Spring's 400. A species
      that trims to nothing is Spring's 500 in Java (the editor's null, then
      `MissingPathVariableException`, which spring-webmvc 5.3.24's
      DefaultHandlerExceptionResolver answers 500: its bytecode, `javap`): 400 here, a new
      row. No `includeDisease`: `filterPathways(resource, pValue, true, …)`.
    - **The analysis** (`species-endpoints.ts`, new family; `core/mapping.ts`'s
      `comparedSpecies` and `comparedIdentifiers`): a species with no hierarchy (no pathway of its own in the data
      file) is 404, Java's envelope with no message (`ResourceNotFoundException`, the
      recording's `species/homoSapiens/1`); otherwise the main identifiers of its own
      entities (not a small molecule's, of no species), each once (in Java's HashSet order
      since #1589's review, below), analysed through the pool
      projected to human (`speciesFrom`, row of 48887), interactors off, and stored with
      `projectTo` 48887 (`getUniqueHitPathways(human)`). Then the flag's null (400, the
      flag row widened) and FR-024's `resource` (400, T023's list), before the analysis,
      where Java unboxes the flag after analysing and keeping it.
    - **A repeat gives its token back**: `results.ts`' `comparisonKey(48887, species)` is
      Tokenizer's key (`getFakedMD5`'s `SPECIES_COMPARISON48887-<species>`, the `Long`'s
      text, so `0xBEFC`, `+48892` and `#BEFC` are 48892's), projected, no interactors; never
      an input's key (resultKey's first line is an MD5's hex). Found and kept through
      `held.ts`' `held`, moved there from `identifiers-endpoints.ts` with `readHeld`, and
      `getServerName` to `spring.ts` (the first commit: a copy of `scripts/check-move.mjs`
      reading analysis-node says 3 declarations moved, none changed, missing, added or
      rebound; `held` and `serverName` now exported).
    - **The summary**, measured: analysis-core's own `AnalysisSummary.java` and
      `AnalysisType.java` (with `ExternalAnalysisSummary.java`, which it names), copied
      unchanged, built as `compareSpecies` builds it and written by
      Jackson 2.13.4.2 (Spring Boot 2.7.6's) with NON_NULL on JDK 11:
      `{"token":…,"projection":false,"interactors":false,"type":"SPECIES_COMPARISON",`
      `"species":48892,"text":false,"includeDisease":true}` (the null `projection` through
      `isProjection()`); the same program writes a recorded identifiers summary's shape
      exactly, so the instrument agrees with the recordings. `result-summary.ts` writes
      `species` after `sampleName`, and leaves `warnings` out where there are none
      (`UserData`'s null). 21 answers the comparison's token as the comparison answered it.
    - **Through the token operations (21–33):** the stored comparison is an analysis's
      result; each reads it as any other (the recorded species cases' follow-ups, 21 and the
      downloads, T041's). Nothing in 21–33 reads the type. No new set or map is read back
      from Kryo: the comparison's orders are the analysis's (kryo-order.ts for 25 and
      28–33), and its own answer is `getResultSummary`'s, as 3–8's.
    - **The stored form changed** (`FORMAT` 4): the summary's `species` (null but for a
      comparison), and `warnings` null for a comparison. A held result of format 3 is not
      read (NotStored), under the register's existing row.
    - **The register:** one row added, the blank species (section 19, the register 226,
      counted by a script: no spec checks the register in this repository); widened for
      operation 20: the flag's null, the page before the first pathway, the results
      folder's bound, a restart, a result gone, two at once, and a result it cannot read
      (Java's `compareSpecies` catches only FileNotFoundException, so its 500 comes on
      every repeat). FR-024's `resource` is T023's list.
    - **The recordings:** the one recorded request to operation 20
      (`species/homoSapiens/1`, Java's 404) answers its recorded status and body. No
      recording holds a comparison's result; comparing the answers waits for T045.
    - **The evidence, said plainly.** Independent of this reading: the source lines above;
      the summary's shape (analysis-core's own class through Jackson); Spring's 500 for the
      blank species (spring-webmvc's bytecode); the recording's 404. Circular: the spec's
      expected pathways (the fixture's Q00005 to P00001 to R-HSA-3 and its ancestors) are
      this reading of `getSyntheticUserData` and the core's projection, not Java's answer.
      Not checked here, **owed to T045**: the synthetic identifiers of release 99's data file
      against `corpus/inputs/identifiers/{human,mouse,plasmodium,yeast}.txt` (T007's dump of
      `getSyntheticUserData` through analysis-core), and the comparisons' n, p and k against
      golden's `species-*` rows (17,556), which need the release's data file. B-L1 holds as
      for 3–8: the core's order stands for Java's where two keys share a bucket.
    - Seen failing, the new specs against `v100`'s sources: 8 of
      `species-endpoints.spec.ts`' 10 cases (the other two, the 404s before a blank flag or
      an unknown resource and the recording's status, pass there as Spring's 404 for a path
      no route matches), both new
      cases of `core/mapping.spec.ts`, the format case of `stored-result.spec.ts` and the
      route order. Mutants, each from a kept copy, restored and compared with `cmp`, all 23
      caught, all run again after /simplify (with a 24th, below): **the comparison projected to the species' own** (T038's named check: R-MMU-10
      for R-HSA-1–3), not projected, `projectTo` null, interactors on (survived first: the
      fixture's one interactor is no species' identifier; the pool's request is now
      checked); the key by the path's text, a new key each time; `includeDisease` from the
      query; `warnings` `[]`, or written when null; `species` left out of the summary, or
      after `text`; `text` true; no hierarchy check; small molecules taken; duplicates kept;
      the flag refused before the species, or not refused; `resource` unchecked;
      `PageOutOfRange` not caught; the species by `BigInt` of digits alone; any `warnings`
      read; `FORMAT` not bumped; the 503 check dropped.
    - /simplify (one reviewer, the host's one-agent rule): the species found
      (`comparedSpecies`, the 404) apart from its identifiers' scan
      (`comparedIdentifiers`), which now runs only when the comparison is not held; the
      species narrowed to a number once (a `Long` past a double's exact integers, or
      negative, is no species: 404), so `comparisonKey` and the summary take a number;
      `HUMAN` exported once from `core/mapping.ts`; `readHeld`'s note names `readStored`.
      A 24th mutant, a species past the safe range narrowed to 32 bits, survived, and
      `4295016188` (2^32 + 48892) is now a 404 case that catches it. Left, as they reach
      into `identifiers-endpoints.ts`: one binder for the Integer, Double and Boolean
      parameters 3–8 and 20 share, and one catch for the pool's 503 and the page's 400
      (held by T053's known list since the periodic review of 2 Jan 2027).
      The reviewer's "possible bug" (25's order for a comparison) was dismissed here as
      B-L1; #1589's review showed it computable (below).
    - **#1589's review** (1 Jan 2027, of `90d863e9`; one medium finding, fixed; each fix's
      check seen failing first, on the reviewed code or on a mutant from a kept copy,
      restored, `cmp`):
      - **M1: the comparison's identifiers in the file's order, not Java's.**
        `getSyntheticUserData` collects them in a `HashSet<AnalysisIdentifier>` (default
        capacity, String.hashCode of the id), which `EnrichmentAnalysis.analyse` (lines
        55–118) walks, adding each miss to `HierarchiesData`'s `notFound`, another HashSet
        that Kryo rebuilds; the walk's order also breaks the ties of every set the analysis
        fills. `comparedIdentifiers` now fills a `JavaHashMap` in the entities' order and
        gives its keys. Measured: `Order.java` (committed by the periodic review of 2 Jan 2027
        as `java-probes/ComparisonOrderProbe.java`, which gives the fixture's two orders again)
        runs analysis-core's own `AnalysisIdentifier`
        (copied, less its `ExternalIdentifier` constructor, whose classes it would pull in;
        equals and hashCode unchanged) in JDK 11's own HashSets: 60 accession-like ids in a
        file order, a third not found, give `fixtures/comparison-order-jdk11.json`'s input
        order and operation 25's (Kryo's pre-sized rebuild as T034 measured it, in plain
        Java). Two cases use it: `comparedIdentifiers` in that order, and operation 25 over
        HTTP on a data file built from it (`spec-support.ts`' new `dataSource` feeds a pool).
        Both failed on `90d863e9` (the file's order); the fixture pair's
        `Q00002, Q00005` was confirmed by the same program. Mutants, all caught: a `Map`
        (the file's order), the set pre-sized, the keys sorted. Independent: the real
        HashSet's iteration; circular: which ids are not found (the case's own choice).
      - **The identifiers operations (3–8) need no change:** `InputUtils.getUserData` hands
        the analysis `InputFormat`'s `LinkedHashSet` (line 41), the input's order, each id
        once at its first place, as `core/parse.ts` de-duplicates; the misses reach
        `notFound` in that order, as the Node core stores them. The owner list's B-L1
        wording is corrected: what is computable is followed; B-L1 is the entities under one
        key, and `getAllNodes()`'s order within a bucket for a comparison.
      - **L1:** T047's note splits the time: the worker's analysis 0.36-0.40 s, the main
        thread's 0.13-0.17 s (`comparedIdentifiers` 20-44 ms with the simulated set,
        `storedResult` 40-52 ms, `encodeStored` 70 ms).
      - The blank species' row: Spring's conversion was run by the review
        (`SimpleTypeConverter` with `DefaultFormattingConversionService`: null, then
        `MissingPathVariableException`, `sendError(500)`). A species with a hierarchy and no
        entity of its own is now a case: 200, nothing found, nothing not found, as
        `getSyntheticUserData`'s empty set analyses (read, not measured); its mutant (such a
        species refused) caught.
    - **Timing** (a synthetic file of release 99's shape, T032's: 23,760 pathways, 122,812
      entities, 16 species, one worker; `scratchpad`, not kept): `comparedIdentifiers` 16 ms
      for 14,000 human entities, 10 ms for 7,254; the first comparison of human with itself
      0.67 s (analysis and store), of the others 0.24–0.29 s; a repeat 72–91 ms, a token
      read 61–91 ms (answers of 490 KB). Over 0.5 s for human's first: **owed to T047**
      with the numbers, as an identifiers submission of that size is.
- [x] T039a [US3] Import, its reading and its check (#1590): an imported result's text
      read as analysis-core's InputUtils binds it (jackson-databind 2.13.4.2's
      `new ObjectMapper()`, `import-json.ts`) and checked as
      `ExternalAnalysisResultCheck.isValid` checks it (`import-result.ts`'s `checkImport`),
      against Java's own answers. Seen failing: an imported result with a member missing
      answered otherwise than Java's.
  - **What Jackson takes** (measured, `fixtures/import-jackson-jdk11.json`): strict JSON,
    the first value read and the rest left unread (`{…} xx` is taken); a member given
    twice bound from each occurrence in turn (so a first it cannot bind refuses the
    import), which is not followed here (the last alone is bound; T039b's row); a member the classes have not got refused, at any depth, but `expValues`
    and `resources` (`@JsonIgnore`); `llp` and `inDisease` by those names (`isLlp` is
    refused). Coercions, Jackson 2.13's defaults: a text member any scalar, a number as
    written (`1e2`, `-0.0`); an Integer or Long a whole number in range, a fraction cut
    toward zero within the range (`2147483647.9` refused, as Jackson compares doubles), a
    text Java's `parseInt`/`parseLong` reads once trimmed (Unicode digits too); a Double
    any number (`1e400` Infinity; a whole `-0` 0.0, `-0.0` -0.0), a text `parseDouble`
    reads (hex, `1d`, `+NaN`) or `INF`/`-INF`; a Boolean `true`/`false`, a whole number
    (0 false), `true`/`True`/`TRUE` and their `false`s trimmed, never a fraction; a text
    of spaces, or `null` trimmed (`_checkTextualNull`; `NULL` refused), null for those four; a list only an array (`""` refused), an object only an
    object (`""` refused). A refusal is `NotImportable`, the 400. A text JSON.parse reads
    whole is bound from it; where a number's text matters (a text or Boolean member given
    a number, a Double `-0` where the text may hold a whole `-0`), or JSON.parse refuses
    it, it is read again by `parseFirst`, which keeps every number as written.
  - **The check's messages** are Java's word for word, in its order, its slips kept: the
    version message names the service's version first; `'stId0`; `'isDisease' not specified`
    twice; an entity's or interactor's values checked by
    `for (int k = 1; j <= exp.size(); j++)`, so the first value is checked once for each
    number from the entity's to the number of values, and the entities it counts past are
    not checked (with two columns, entities 2 and 3 of a pathway never are). Where the check
    throws its NullPointerException (no summary, expression summary or `notFound`, no
    `type`, an entry `null`, a pathway's `data` or `species` missing) it is `NotImportable`.
  - **Evidence, independent:** `tools/analysis-node/java-probes/ImportProbe.java` runs analysis-core
    `74e3ffe`'s sources, compiled unchanged (JDK 17's `javac --release 11`, against the
    service's built dependencies) and run on JDK 11 with jackson-databind 2.13.4.2, on each
    input: InputUtils' mapper, `isValid`, then (for T039b) `new AnalysisStoredResult`,
    Kryo's save and read back, and the token operations' reads. The one piece not Java's
    own: `AnalysisData`'s static container, set by reflection to a `DatabaseInfo` of version 99. 440 member probes (seven kinds of member, 36 to 69 values each) and 28 whole texts
    in `fixtures/import-jackson-jdk11.json`; 40 whole imports (the corpus's
    `demo-stored.json` and `gsa-regulation.json`, and 38 synthetic) in
    `fixtures/import-jdk11.json`. What is mine: the inputs chosen. Circular: nothing
    expected is this port's reading; the Jackson binders' rules are written from the
    measured table, so a rule the probes do not reach is inferred (the ones left: whitespace
    other than space, tab and line breaks between tokens, refused as JSON.parse refuses it;
    a Long past 2^53, refused here where Java takes it, T039b's row).
  - **Seen failing:** against `v100`'s sources the spec does not load (no import
    modules), and the named check over HTTP (a scratch spec posting the `missing-version`
    import to `v100`'s server) got Spring's 404 where Java answers the check's 400 and its
    message. Mutants, each from a kept copy, restored and compared with `cmp`, all 18
    caught: the version message dropped, its numbers in Java's corrected order, `type`'s
    NullPointerException taken for a message, `'isDisease'` said once, a statistic's null
    member not reported, the loop checking the last value, the loop not skipping
    entities, a value-null message for an identifier not found dropped (survived first: the
    eight `check-*` cases were added, measured, and it is caught), an unknown member taken,
    `expValues` refused, text after the value refused, a list's scalar taken for null,
    a text member given a Boolean refused, a Boolean given a fraction taken, an Integer's
    range compared as a whole number's, `INF` not read, a whole `-0` read as -0.0, and the
    text never re-read for a `-0`.
  - **/simplify** (one reviewer, the host's one-agent rule): the values check pushes into
    the messages it is given, not an array per value; a whole number's bounds made once per
    binder; `isValidResource` reads what `need` gives; `INF` and `-INF` two plain checks;
    why `wholeMinusZero` is safe said. Left for T039b, whose draft builds on the schema: each
    member named once (a record of binders in place of a list of names and a builder), the
    four `exp` message templates written once, and the entity and interactor loops merged;
    and a sticky regex for the slow parser's spaces. No existing helper fits the binders:
    java-compat's `javaParseInteger` is Spring's (hex, its own trimming), not Jackson's.
  - **#1590's review** (1 Jan 2027, of `3ba1cc95`, its probes run on JDK 11 with Jackson
    2.13.4.2 and analysis-core `74e3ffe` built clean; each finding reproduced, each fix's
    case seen failing first, and the review's mutants run from kept copies, restored, `cmp`):
    - **A text `null`** (and `null`) is null for an Integer, Long, Double or Boolean
      member, so the check's missing-member message follows, as Java's; it was refused.
      Measured and added: `"null"`, `" null "`, `"NULL"` and `"Null"` for seven kinds of
      member (the last two refused, as Jackson refuses them).
    - **The check's loop messages** were spread into one call, a RangeError past about
      130,000 of them; now pushed one by one. A case of one entity with 140,000 values and
      as many columns gets Java's 140,000 messages.
    - **A member given twice** and **deep nesting under an ignored member after text**:
      declared, T039b's rows (above); the module's note and this record's corrected.
    - **Tests only** (Node already matched Java): texts read again by `parseFirst` (a number
      in a text member, or text after the value) with every escape, a raw control
      character, a form feed between tokens and a bad `\u`; decoded values checked against
      Java's; and the review's 18 check cases (`FALSE`, an id `""`, interactors alone, an
      interactor's empty mapping, `ncbi nucleotide`, `R-HSA-1.2.3`, repeated resources…),
      all measured. Its mutants now caught: `\n` read as `\r`, `\/` as a backslash, `\u`
      in base 10, a raw control character taken, a form feed taken as space, the stack's
      RangeError not refused, the 2^53 bound dropped, the text `null` refused, the messages
      spread.
    - The harness is now in the repository (`tools/analysis-node/java-probes/`), its output
      for the fixtures' cases the same as the one run here.
  - **Timing** (a synthetic import of 16 MB: 2,500 pathways, 96,781 entities, four
    columns; `scratchpad`, not kept): reading and checking 0.39-0.52 s on the main thread
    (0.92-1.39 s before the JSON.parse path; JSON.parse alone 0.16-0.21 s, a reviver for
    the numbers' text 1.1 s, so none is used). With T039b's storing (its draft: the stored
    form 0.45-0.59 s, `encodeStored` 0.12-0.15 s for a 4.6 MB file) the import holds the
    main thread 1.1 s: **owed to T047** with the numbers (its item below).
- [x] T039b [US3] Import, kept and answered: operation 17 (#1592). The result `checkImport` takes
      is stored under a new token (the stored form's format 5: the summary's `gsaToken` and
      `gsaMethod`, any `AnalysisType`, the file's resource summary) and read back by every
      token operation (21–33); the answer its `AnalysisSummary`. Seen failing: the same
      member-missing import over HTTP answered otherwise than Java's.
  - The statistics given back are the file's, bit for bit (each counter's totals, ratios,
    p-value, FDR and `exp`); what was found is counted from the pathway's entities,
    interactors and reactions as `PathwayNodeData`'s getters count it. The replay does not
    judge an imported case against golden (research R2), so this task's spec shows it,
    against the harness's answers for each token operation (T039a's record).
  - An imported result's `exp` may hold nulls, and a pathway's average may then be null
    (T037a's `expression.ts` skips nulls as `calculateAverage` does). Java's operation 22
    (`AnalysisStoredResult.java` lines 471-476) sets `min` to a null met while `min` is still
    null, which changes nothing, as T037a's loop passing it over changes nothing; but a null
    met once `min` is set throws its NullPointerException (`exp < min` unboxing null, a 500),
    where T037a's loop passes it over. **Measured** (T039a's harness): it is reached only
    by an import whose statistics leave out a resource it found something in, read under
    another name of it (`UNIPROTKB` for `UNIPROT`), which Java's filter does not take for
    the resource but its order and operation 22 do; there Java also sorts by what was found
    over a count of 0 and averages each main identifier with its own values. To be
    declared, not matched (T037a, #1587).
  - Its rows in `documentation/declared-differences.md`: Jackson's refusal in this
    service's words; Java's NullPointerExceptions (the check's, and its constructors' on a
    missing `includeDisease` or `llp`) as the caller's 400; what Java keeps that its own
    reads cannot answer (an identifier's values `null`; an entry the check's loop skips
    mapping to no main resource or to `TOTAL`; a reaction of `TOTAL`; a `null` pathway
    name, column names or warning; a Long past 2^53) refused; a member given twice whose
    first occurrence Jackson cannot bind, taken from its last (#1590's review); a text with
    something after its value (so JSON.parse cannot read it) nested past the stack under an
    ignored member (`expValues`, `resources`), which Jackson skips in a loop, refused
    (#1590's review); an import's token its own,
    not shared with an analysis of the same text; an imported species' name and taxonomy
    id the file's, not the JVM's first met; and the row above. Operation 17 joins the rows
    of the results folder's bound, the token after a restart, a held result gone, and two
    requests at once.
  - Measured in T039a's harness and to be kept: an identifier met again under its key, and
    one not found met again, keep their first values; an interactor met again keeps, per
    resource, the values first met (`IdentifierSummary`, equal by id); lone surrogates in
    the file's text are written `\uD83D`, as Jackson writes them, in answers and in the
    error envelope (`AnalysisError.toString` is Jackson's).
  - **Done** (#1592): `import-endpoints.ts` (operation 17), `importedResult` in
    `import-result.ts` (the stored form's format 5), `summaryJson`, the file's resource
    summary read back, `importKey`, and `consumes` a list of types. Built on a draft made
    before #1590 and merged with v100, #1590's reviewed reading and check kept (a text
    `null`, the loop's messages pushed one by one).
  - **Evidence, independent:** `java-probes/ImportProbe.java` as committed, compiled again
    with analysis-core `74e3ffe`'s sources compiled afresh (unchanged) and run on JDK 11:
    its output for the earlier cases the same as the earlier run's, line for line.
    `fixtures/import-jdk11.json` now holds 54 imports and, for each Java stores (24), every
    token operation's answer (21–33; the resources `UNIPROT` and `uniprotkb` asked for
    too), or `construct` where `new AnalysisStoredResult` throws (2). Sixteen are compared
    answer by answer; eight Java stores are refused here as declared (an identifier's
    values `null`, a mapping to `TOTAL` or to no main resource the check's loop passes
    over, a reaction of `TOTAL`, a pathway's name, the column names or a warning `null`),
    Java's 500s on them measured. Surrogates: Jackson 2.13.4.2's UTF-8 generator escapes
    every surrogate, paired or not, in upper case (`\uD83D\uDE00`), as content-node's
    custom interactors already wrote them (the helper now shared, `jacksonUtf8`), so every
    answer of this service is written so; `AnalysisError.toString` (writeValueAsString)
    leaves them as they are and Tomcat 9.0.69's `C2BConverter` writes a lone one `?`,
    both measured. The draft's claim that the error envelope writes `\uD83D` was wrong,
    and so was its `javaJson` keeping a pair as it is. What is mine: the inputs. Circular:
    nothing expected is this port's.
  - **Seen failing:** the `missing-version` import posted to `v100`'s server (a scratch
    spec) got Spring's 404; with the change, Java's 400 and its message. Mutants, each from
    a kept copy, restored with `cp` and compared with `cmp`, all 27 caught (run again after
    the simplify pass): TOTAL's
    statistics under one slot, an identifier met again keeping its last row, an
    interactor its last values, an identifier not found kept twice, a species' last name,
    entities found counted as interactors, TOTAL's combined found a union, the resource
    summary unsorted, a resource counted per mapping, `gsaToken` dropped, a mapping to no
    main resource taken, `-0` and `0` values one row, a gzip body a 415, an import keyed
    as an analysis, an error's lone surrogate left, a pair left unescaped, the file's
    resource summary not read, `gsaMethod` not answered, any resource summary read back,
    the slow parser's spaces without CR, an interactor's missing mapping said of an
    entity, a null statistic named with `exp`, an out-of-bounds value said as a null, an
    unknown member taken; and, for the simplified code, an identifier's row matched by its
    id alone, the samples' table numbered per resource, TOTAL counted from one resource.
    Three survived first (`-0`, CR, `exp`): the cases
    `minus-zero-rows`, `cr-spaces` and `statistics-no-exp` were measured and added.
  - **T039a's simplify leftovers done:** an object's members a record of binders (each
    named once; the statistics' null members walked from it), the four `exp` messages
    written once, the entity and interactor loops one, a sticky regex for the slow
    parser's spaces. The draft's check that values with no columns were refused is gone:
    with no columns the check's loop passes nothing over, so it was never reached.
  - **/simplify** (one reviewer, the host's one-agent rule): `rowsOf` and
    `byCountDescending` shared, not copied; an identifier's rows found by its id, their
    values compared with `Object.is` (quadratic: undone by #1592's review, below); the TOTALs' unions kept
    while walking, not rebuilt per counter; `mainIndex` remembered per name; the mapped
    and submitted identifiers' tables per resource, no keys joined and split; the check's
    loop names its place only for a message; an object's members listed once per binder;
    `consumesProblem` took a read-only list (undone by the review, so the move is a move);
    an unknown type `need`ed, not stored `''`.
    The answers fixture caught one slip in it (the samples' table numbered per resource).
    Left: checking a held import's text again (Java checks every request too), one
    escape pass in `jacksonUtf8`, the summary type's union, a helper for species and
    reactions (all held by T053's known list since the periodic review of 2 Jan 2027).
  - **Register:** the import rows labelled T039b; three added (a member given twice, deep
    nesting under an ignored member with text after it, a database id past 2^53); "a text
    nested past the stack" taken out of the NullPointerException row (Jackson refuses
    such nesting where it binds, as here). The section 28, the total 235.
  - **Timing** (the same synthetic 16 MB import, five runs, after the simplify pass):
    read and check 0.45-0.71 s, the stored form 0.25-0.35 s (0.45-0.50 s before it),
    `encodeStored` 0.12-0.15 s (4.6 MB), a read's decode 0.05-0.07 s: 0.8-1.2 s on the
    main thread, **owed to T047** (its item).
  - **#1592's review** (2 Jan 2027, of `9486e6a6`; each finding reproduced, each new
    test seen failing first):
    - **Quadratic stored form:** one pathway of N entities all `"id":"A"` with values of
      their own passes Java's check (it looks at entity 1 alone); the simplify pass's walk
      of an id's earlier rows took 0.88 s at 5,000 and 10.5 s at 20,000 (1.4 MB) on the
      main thread, where Java's whole probe run took 1.74 s. Rows keyed by the values' text
      again (a double's shortest text names it exactly, `-0` apart): 17 ms and 52 ms. The
      spec counts the reads of the entities' values through a proxy: 4,010,000 at 2,000
      before, under 20 an entity now.
    - **Every POST's 50 MB bound:** the register's row named 11–14; now 5–8, 11–14, 17, 23,
      28 and 33 (the server reads any POST's body first; operations 3 and 20 are GETs).
    - **check-move:** `jacksonUtf8` moved with its comment unchanged (the measurement noted
      in java-json's module comment), and `consumesProblem`'s read-only parameter undone:
      `scripts/check-move.mjs origin/v100` reports the move alone.
    - **Surrogates wired:** `ImportProbe.java` now writes its lines with every non-ASCII
      character escaped (System.out wrote a lone surrogate `?`, so the harness could not
      witness one), and `summaryText` and `r21Text`, the two answers as the UTF-8
      generator writes them. Regenerated: every earlier case's answers the same; the case
      `surrogates` (a pair and lone surrogates in the sample name, a pathway's name, an
      identifier, a warning, `gsaMethod`; a resource written `\u001Funiprot`) compared
      byte for byte over HTTP for operations 17 and 21, and a mapping's pair in
      mapping-endpoints.spec.ts. Its mutants now caught: nonNullJson, `json()` and
      `resourceJson` writing by `javaJson` or JSON.stringify.
    - **Mutants left:** the 503 (analyses not started) now tested. A null server passed
      to `importedResult` is not read by any operation yet (T041b's `result.json` will; T041,
      now T041b, holds the case since the periodic review of 2 Jan 2027).
      A reaction met again taking a new row was equivalent then, not since T041a: operation
      34 writes each pathway's reactions by stId, as the pathway gave them under each
      resource (#1596's review, F1; the stored form's format 6).
    - **Mutants** after the fixes, from kept copies, restored with `cp`, `cmp`: all 31
      caught (the 27 above, those wiring and the 503's).
    - **The import key's charset:** Java's MD5 is of `json.getBytes()` (the JVM's default
      charset), this one of UTF-8; added to the register's row.
- [x] T039c [US3] Import by upload: operation 18 (#1593). The file read as
      `AnalysisHelper.getAnalysisStoredResult(InputStream)` reads it: empty, 415; Tika
      deciding a zip (its first entry), a gzip or octet-stream (`GZIPInputStream`, its
      members, trailing bytes ignored) or text, then the text Tika calls text or JSON; a
      `ZipException` or other `IOException` 415; then as operation 17. A bound on what a
      compressed file may inflate to (Java has none), declared. T040's operation 19 reads
      the fetched body the same way. Seen failing: a gzipped import refused, or a zip's
      second entry read.
  - **Done** (#1593): `import-file.ts`, a leaf, reads the file as
    `getAnalysisStoredResult(InputStream)` does: Tika's type (java-compat's `tika-sniff.ts`,
    its window now exported as `SNIFFED_BYTES`) as a substring; a zip's first entry as
    ZipInputStream reads it (readLOC's refusals, a ZIP64 field, readEnd's sizes and CRC,
    the data descriptor's optional signature and 16 bytes read); a gzip or octet-stream
    file as GZIPInputStream reads it, member after member, the JDK's 512-byte buffer
    followed so that a trailing header is looked at only where JDK 11's `readTrailer`
    looks (bytes unread, or more than 26 in the buffer); the text UTF-8 (javaUtf8), an
    inflated text's type asked again of its UTF-8 bytes. Operation 18 in
    `import-endpoints.ts`: the form's `file` part (none, Spring's 400; empty, 415), then
    operation 17's path, so the same text gets the same token. T040's operation 19 is to
    call `readImportFile` on the fetched body.
  - **Security:** what a file inflates to is bounded at the upload limit (50 MB, the text
    operation 17 takes): zlib stops at the bound (`maxOutputLength`), the members of a
    gzip counted together, nothing past it held; past it node's own 413. A gzip's members
    are bounded at 10,000 (#1593's review, below); past them node's own 413. The upload
    itself is already at most 50 MB (commons-fileupload's 413). A malformed stream is
    zlib's refusal, a 415, never a crash. A 1 GiB bomb in a megabyte is refused with the
    bound's memory (spec).
  - **Register:** two rows (the bound and its 413; a zip entry's name not UTF-8, Java's
    IllegalArgumentException and 500, here 415); the import rows and the upload rows
    (multi-byte charsets, a reading that throws; the results folder's rows) name
    operation 18 too. The section 30, the total 237 (32 and 239 after #1593's review).
  - **Evidence, independent:** `java-probes/UploadProbe.java` runs the service's own
    AnalysisHelper on JDK 11 (file.encoding UTF-8, its WEB-INF/lib: tika-core 2.0.0,
    commons-io 2.11.0): the built war's class, and analysis-service `9b147e1`'s source
    compiled afresh, gave the same lines. It overrides only the public
    `getAnalysisStoredResult(String, request)` to keep the text, so Tika, ZipInputStream,
    GZIPInputStream and IOUtils run unmodified. `fixtures/upload-jdk11.json`: 72 synthetic
    files (`java-probes/upload-cases.ts`, each file's bytes kept): 30 read, 41 Java's 415,
    one its 500. Each is read here as Java read it, text for text (import-file.spec.ts),
    and over HTTP answered as operation 17 answers Java's text (import-endpoints.spec.ts).
    The JDK's buffer rule was predicted from its source and then measured: 26 bytes after
    a member not looked at, 27 looked at; a header straddling the 512-byte read looked at,
    the same header within it not. **Circular:** the files are mine, and the bound.
    Recordings: `operations.json` has operation 18 answering operation 17's token for the
    same text, as here.
  - **Seen failing:** on `origin/v100`'s `import-endpoints.ts` a gzipped import uploaded
    to operation 18 got Spring's 404; with the change, the same token, summary and every
    token operation's answers as operation 17 gives for the text (Java's, from
    `import-jdk11.json`). The fixture's cases, the missing file, the encoded field name and
    the bound failed the same way.
  - **Mutants**, from kept copies, restored with `cp`, compared with `cmp`, run again
    after the simplify pass: 32 of 34 caught (a zip read as gzip, one member only, 26 as
    27, a buffer of 1,024, no trailing look, reserved flags refused, the header's CRC,
    the trailer's CRC or size unchecked, a chunk's CRC not chained, the inner type not
    asked or asked of the inflated bytes, any plain file taken, the descriptor always
    signed or read in 12 bytes, a zip entry's compressed size, size or CRC unchecked, an
    encrypted or stored-with-descriptor entry taken, a stored CRC unchecked, the ZIP64
    field ignored or read at 8 bytes, the name unchecked, no bound, a bound per member, a
    bound off by one, a stored entry past it, the missing file a 415, the 413 a 415, an
    unreadable form passed over, the endpoint's bound unlimited). Two equivalent: the
    unread bytes counted from the buffer alone (where they differ nothing follows the
    trailer, so no header is found), and the empty file's check (Tika calls an empty file
    octet-stream, whose gzip header is refused: the same 415). Two first survived (a zip's compressed size unchecked, a stored entry with a descriptor taken): each got a case (`zip-compressed-size-wrong`, `zip-stored-descriptor-sized`), measured on JDK 11.
  - **/simplify** (one reviewer): the bound passed by the endpoint (`UPLOAD_LIMIT`), not a
    second constant; Tika's window exported, not copied; plain numbers, not BigInt, in the
    zip reader; a zip with no entry refused where found; a gzip's chunks joined once, each
    member's CRC chained over its chunks; the specs' zip and bomb from
    `upload-cases.ts`. Left: one helper for the four upload steps operations 7, 8, 13, 14
    and 18 share (`readForm`, the missing file, the unreadable form), which touches two
    other families (held by T053's known list since the periodic review of 2 Jan 2027).
  - **Timing and memory**: T047's item (#1593).
  - **#1593's review** (2 Jan 2027, of `5fd53608`; each finding reproduced, each new test
    seen failing first):
    - **F1, a file of many members (DoS):** each member cost a zlib stream of its own on
      the thread pool: 52,428 empty members (1 MB) took 4.1 s here, the review's 49 MB of
      them 154 s of CPU before a 415 (Java reads 49 MB of one-byte members in 3.4 s). Now
      each deflate stream is inflated at once (`inflateRawSync`, stopped at the bound),
      and a gzip's members are bounded at 10,000 (declared): 1 MB, 4 MB and 49 MB of
      empty members refused in 0.13-0.25 s; 10,000 one-byte members read in 0.15 s, 49 MB
      of them refused in 0.18 s. Seen failing: 10,001 members read (not refused) over the
      bound, and a million empty members past the test's 60 s. The reading is now at most
      the bound's inflating and 10,000 headers, about a third of a second, on the main
      thread, so a caller's going away is not watched for: what follows is operation 17's.
    - **F2, empty members in a row:** GZIPInputStream.read calls itself for each, so
      Java overflows its stack: measured 4,000 read and 8,000 a StackOverflowError (its
      500); in a fresh JVM 6,700 read and 6,750 overflow, fewer once warm (6,550 overflowed
      after others). Node reads them as any members (declared). Cases
      `gzip-empty-members-4000` and `-8000`.
    - **F3, cases the mutants passed:** a trailing header whose extra field runs past the
      file, a trailing header of method 0, three members where the JDK's buffer decides
      whether the third header is looked at (data ending at 1,040, 1,058, 1,060), a ZIP64
      field longer than the extra holding it (two), and the review's two fuzz files whose
      extra field runs past the file. Measured through UploadProbe and added (85 cases;
      those over 4 KiB named by their SHA-256, not kept as base64). Each of the five
      mutants now caught.
    - **Mutants** after the fixes, from kept copies, restored with `cp`, `cmp`: 40 of 42
      caught; the two equivalent ones as before. A new case: the bound met exactly by one
      member and passed by a byte of the next (zlib's bound cannot be 0).
    - **Register:** two rows (the members' bound; Java's overflow); the section 32, the
      total 239.
- [x] T040 [US3] Outside fetches: operations 9, 10, 15, 16 and 19, with the same rules as
      T020: http and https only; public addresses, except the test-only allowlist, empty
      by default; a size limit; a timeout.
  - Against the fixture server: a host that answers 404 is 400; one that answers 500 is
    502; one that does not answer is 504; never 500.
  - With the allowlist empty, the fixture's loopback address is refused as a 400 before
    any connection. The corpus's `url-allowlist-empty` is that case (T006). The allowlist
    is the service's setting, not the request's, so the case runs alone
    (`--only url-allowlist-empty`) against services started with it empty, and is left
    out of the runs whose allowlist names the fixture (T008's `--except`).
  - Seen failing: each rule removed in turn (the loopback case connects with the
    allowlist empty; the timeout case hangs past the gateway's limit).
  - **Done** (#1594). content-node's fetch of an address (`user-address-fetch.ts`) and
    java.net.URL's reading (`java-url.ts`) moved to `tools/java-compat`, which both images
    copy (a move alone, its own commit: `scripts/check-move.mjs` against `origin/v100`, 72
    declarations moved, nothing changed, missing, added or rebound). Then:
    - `address-body.ts` (analysis-node, shared, above `answers`): the address as
      java.net.URL takes it (not, Java's 422), the rate, then one fetch within the
      fetch's bounds (http and https, public addresses at every hop and on the address
      connected to, certificates checked, five redirects, one deadline, the size counted
      while reading, the caller's going away stopping it). Its refusals: a literal address
      not public or another scheme 400 before any connection; a name resolving inside, or
      not resolving, Java's 422 (so the service's network cannot be mapped); the address's
      4xx 400, its 5xx 502, its other failures 502, the deadline 504; past 50 MB Java's 431. Operations 9 and 10 (`identifiers-endpoints.ts`), 15 and 16
      (`mapping-endpoints.ts`) bind their parameters first, then fetch, and read the
      content as posted text; 9 and 10's summary names the address's file
      (`getFileNameFromURL`); 19 (`import-endpoints.ts`) reads it as 18 reads its file,
      `readImportFile(body, UPLOAD_LIMIT)`.
    - Settings: `ANALYSIS_FETCH_TIMEOUT_MS` (30 s), `ANALYSIS_FETCH_RATE_PER_MINUTE` (10)
      and `ANALYSIS_FETCH_ALLOWLIST`, addresses with their ports (`127.0.0.1:4391`),
      empty by default and in compose unless `ANALYSIS_NODE_FETCH_ALLOWLIST` names the
      replay's fixture (T009, T045); one it cannot read is `settings`, not ready. The
      fetch's new `allowlist` option matches the address connected to and its port, at
      every hop.
    - The rate by client is content-node's, moved into `java-compat/client-rate.ts`
      (`ClientRate`, `clientKey`), and the caller's end into `java-compat/caller-gone.ts`;
      content-node's uploads and token reads use both (their specs passing; two changed only
      their import and `vi.mock` paths, in the move).
  - **Evidence, independent:** `java-probes/UrlProbe.java` runs the service's own
    AnalysisHelper (analysis-service `9b147e1`'s source compiled afresh, analysis-core
    `74e3ffe`'s InputUtils, the service's WEB-INF/lib) on JDK 11 against 43 addresses (47 since #1594's review) of
    `java-probes/url-cases.ts`'s servers on 127.0.0.1 (`fixtures/url-jdk11.json`; run twice,
    the same lines): ok, octet-stream and untyped content, gzip Content-Encoding (read as
    it is, the parser's 400), Latin-1 and UTF-16 bodies (read as UTF-8), 301/302/303/307
    followed, 308 and to https not followed (the redirect's empty body, 400), a loop 422,
    a 301 with no Location (its body read), 400/404/410/500/503 each 422, empty and 204
    400, a Content-Length past 50 MB 431, 50 MB and 50 MB + 1 without one both read
    (needing more than a 2 GB heap: at 2 GB an OutOfMemoryError, its 500; the process
    5.6 GB at 6 GB), a stalled body and no answer still fetching after 20 s, a
    Content-Length body cut short by a normal close read as far as it came (200), a reset
    before the headers, a server not speaking HTTP and a refused connection 422, an unsigned certificate read, the file name with its query, blanks
    around the address trimmed, `HTTP:` taken, no address and an unknown scheme 422,
    `ftp:` and `mailto:` 422, `file:` read then its ClassCastException (500); for 19, JSON
    and gzip read to the same text, 404 422, empty 415. `url-endpoints.spec.ts` asks each
    of the Node service through operations 15 and 19: Java's status or the declared one,
    and for each read the same text (the input's MD5, the import's SHA-256). And
    `getFileNameFromURL` with `AnalysisSummary`, measured: `/?` an
    ArrayIndexOutOfBoundsException, a NUL commons-io's IllegalArgumentException (both
    500; here 400, the upload's row). Recordings: `operations.json` has Java answering 10, 15, 16 and 19 with 200 (9 is not recorded); not compared here, the addresses they fetched not being recorded.
  - **Circular:** the case servers and their addresses are mine; the declared statuses, the
    allowlist, the rate and the timeout are the rule's, checked against this code only.
  - **Seen failing:** on `origin/v100`'s three endpoint modules, operation 9 with an
    address serving `P00001 Q00005 NOPE` got Spring's 404; with the change, the same token
    and answer, byte for byte, as operation 5 for the text. So did 53 of the spec's 54
    cases then (10 as 6, 15 and 16 as 11 and 12, 19 as 17 gzipped or not, the fixture's
    cases, the envelope, the empty allowlist's 400 with no connection, the rate, the
    timeout).
  - **Mutants**, from kept copies, restored with `cp`, compared with `cmp`, after the
    simplify pass: 30 of 30 caught. Three first survived and got tests: the URL parser's
    check (an address java.net.URL takes with a space in its host, 422 before any lookup),
    the allowlist checked again at the connection's lookup (a name resolving to an
    allowed address, in `user-address-fetch.spec.ts`), and the caller already gone
    (`caller-gone.spec.ts`). The others: a 4xx as 502, a literal address not public as
    422, a name resolving inside as 400, the deadline as 502, the size as 413, a name not
    resolving as 400, another scheme as 422, no rate, no allowlist passed, no caller's
    signal, no java.net.URL check, the rate by no client, the size off by one, no file
    name, 10 and 16 not projected, fetching before binding (9 and 15), 19 read as text,
    the allowlist without its port, the answered status dropped, the rate off by one, an
    IPv6 client not by its /64, the timeout's default, the allowlist without a port,
    uncanonical or taken when bad.
  - **/simplify** (one reviewer): the caller's end shared with content-node
    (`caller-gone.ts`, with its check of a connection closed already) rather than a fifth
    copy; the answered status in one expression; the rate's limit read from `ClientRate`.
    Left: `AddressRefusal`'s positional constructor (an options object would touch
    content-node's callers), one helper for the settings' defaults, and the handlers'
    body-binding-fetch sequence (folding the body into the fetch would change the order
    of the errors); all held by T053's known list since the periodic review of 2 Jan 2027.
  - **Register** (as first opened; #1594's review added two, below): nine rows (another scheme; not public; a certificate; no answer in time;
    past 50 MB without a Content-Length; redirects; the address's 4xx and 5xx; its other
    failures; the rate), and the upload's file-name row names 9 and 10: the section 41,
    the total 248.
  - **Timing and memory**: T047's item (#1594).
  - **Why on `v100`:** the analysis service exists only on `v100`, and its operations need
    the fetch there; `main` had not touched the moved files since the branch point, so
    the move was made where it is used, and T033j mirrors it on `main`.
  - **#1594's review** (2 Jan 2027, of `ddc42b08`; each finding reproduced, each new test
    seen failing first). It found no way past the fetch's checks: 39 literal forms of a
    refused address, redirects checked again, the pinned lookup (so rebinding gains
    nothing), HTTP_PROXY ignored, the rate's key not spoofable behind nginx, the one
    deadline, the move clean, UrlProbe independent, 27 of 30 mutants caught.
    - **F1, a register row wrong about Java:** a body that breaks after a `200` is Java's
      IOException while reading, its 415, not a 422 or a short read: measured with
      UrlProbe (a raw-socket server, a 2 GB heap, twice, the same lines) for a reset part
      way through a Content-Length body, a chunk size that is no number, and a chunked
      body closed before its last chunk, and for operation 19's reset; four cases added to
      the fixture (47), the row corrected, Node's 502 kept as declared. Seen failing: the
      four cases, expecting Java's 415, got 502 before the row declared them.
    - **F2, one client could hold every analysis's place:** now one fetch at a time from a
      client (`ANALYSIS_FETCHES_AT_ONCE_PER_CLIENT`, 1, then 429) and three from all
      (`ANALYSIS_FETCHES_AT_ONCE`, below the gateway's four, then 503), each with
      `Retry-After: 5`, before the rate is counted, with content-node's `AtOnce` moved to
      `java-compat/client-rate.ts` and used by both. A register row. Seen failing: the new
      case with either bound removed, or a place never given back.
    - **F3, the timeout's setting overflowed:** `AbortSignal.timeout(3e9)` fired after
      1 ms, and `5e9` threw `ERR_OUT_OF_RANGE`, a 500 (both reproduced). Now at most
      2,147,483,647 ms, anything past it a `settings` problem. Seen failing: the case with
      the bound removed.
    - **F4, the move on `v100` alone:** the note above, and T033j.
    - **F5, the parity run and the rate:** T045's note; compose passes both settings.
    - **F6, test gaps:** an https address with no port matched at 443 (a mutant taking 80
      now caught). Dropping the metadata address's own line is an equivalent mutant:
      169.254.0.0/16 refuses it already.
    - **F7, two differences:** an address with a `\` in its authority
      (`http://127.0.0.1\@example.org/`): the review read Java as fetching example.org,
      but JDK 11's openConnection refuses a `\` in the user-info (MalformedURLException,
      measured with java.net.URL alone, no connection), Java's 422; Node now answers the
      same, before any connection (java-url.ts's `connectionRefusal`), so no row. Seen
      failing: Node fetched the address before the backslash. An internationalised host:
      a row (Node fetches its punycode; java.net.URL keeps the Unicode name, measured,
      and its lookup fails, inferred).
    - **F8:** the pull request's text corrected (content-node's two specs changed their
      import and `vi.mock` paths); `java-url.spec.ts` stays in content-node, as its header
      now says: its fixture was recorded from the ContentService's classes, and it checks
      content-node's `javaUrlEncode`.
    - **Mutants** of the fixes, from kept copies, restored with `cp`, `cmp`: 5 of 5 caught
      (no per-client bound, no bound for all, a place never given back, the timeout
      uncapped, https's default port 80).
    - **Register:** two rows (fetches at once; an internationalised host), and the row of
      a server's failures corrected: the section 43, the total 250.
- [x] T041 [US3] (#1596, #1597) Downloads: operations 34–38 (CSV columns and quoting as Java writes
      them; `result.json` and `.gz` equal to the token's answer). The harness compares
      CSV rows and decompressed JSON. Seen failing: a CSV with a different column order;
      `.gz` of another result.
  - **Split in two** (2 Jan 2027, for its size), each a pull request:
    - [x] **T041a** (#1596) The CSV downloads, operations 34–36 (contracts/operations.md,
          "The CSV downloads"): `download-csv.ts` (shared, beneath `answers` and
          `result-summary`) writes DownloadHelper's files line by line,
          `download-endpoints.ts` answers them; a species comparison's result (T038)
          reaches them as any other.
    - [x] **T041b** (#1597) `result.json` and `result.json.gz`, operations 37 and 38, with the
          two items below, the seen-failing `.gz` of another result, and the owed items
          T041a leaves it (its record). `result.json`'s reactions are each pathway's own,
          with the stId the pathway gave each under each resource (`getExternalReactions`:
          the first met for a dbId across the pathway's resources, in the map's order), as
          T041a's operation 34 writes them (#1596's review, F1).
  - A species comparison's result (T038) reaches the downloads too (the corpus's
    `species-*` follow-ups): its stored summary holds `species`, and `warnings` null;
    `ExternalAnalysisSummary` (analysis-core `74e3ffe`) has no `species` field, so what
    `result.json` writes for a comparison is to be read from it, not assumed (T041b; the
    CSVs: T041a).
  - An import's `server` (#1592's review, a mutant left): `importedResult` keeps
    `getServerName`'s, which no operation answers until `result.json` does. A case with
    a server, and one with none (null), each answered as Java's `ExternalAnalysisSummary`
    writes it; the null-server mutant then caught (the periodic review of 2 Jan 2027;
    T041b).
  - **T041a, done in #1596, on v100 (2 Jan 2027).** Read from analysis-service `9b147e1`
    (`DownloadController`, `helper/DownloadHelper`) and analysis-core `74e3ffe`
    (`PathwayNodeData`, `AnalysisStoredResult.getFoundEntitiesMap`, `MapSet`,
    `ResourceFactory`).
    - **Evidence, independent:** (1) real Java on unmodified classes: analysis-core
      `74e3ffe` and analysis-service `9b147e1`'s `DownloadHelper`, compiled unchanged, run
      on JDK 11 (11.0.33) with UTF-8 the default charset (the image's `LANG`; the image
      itself not run), over nine imported results, each in a JVM of its own
      (`SpeciesNodeFactory` keeps the first name it meets): eight synthetic
      (`java-probes/download-cases.ts`: names with `,`, `"`, newlines, `\r`, non-ASCII, a
      pair and lone surrogates; `-0.0`, `4.9E-324`, the largest double, `1.0E-5`, `1.0E7`,
      `NaN`; an empty result, one with columns and no pathway; expression columns;
      interactors on; identifiers whose hashes collide; a resource with no statistics; a
      reaction given another stId by another pathway and resource, `reactions`, added for
      #1596's review)
      and the replay's demo, Java's own `result.json` of release 99
      (`fixtures/download-jdk11.json`, `java-probes/DownloadProbe.java`, which runs the
      import's check too: no message for any case). Each case's 17 files (34 and 35 for
      eight spellings of a resource, 36) are this service's byte for byte. (2) Recordings
      from Java on beta (`e2e/har`, 7 Dec 2026): `text/csv;charset=UTF-8`,
      `accept-ranges: bytes`, a length, no `Content-Disposition`; and TOTAL's mapped
      entities `""` without interactors. (3) The replay's demo recorded from Java
      (`demo.pathways.csv`): equal to this service's download of the demo's `result.json`
      imported in every cell but the order of 32 of 51 rows' submitted identifiers, a
      multiset alike, which is B-L1 (below).
    - **Evidence, circular** (expected values read from Java's source): an analysis's and
      a species comparison's files over HTTP (the pathways' order, the identifiers not
      found, a comparison's found mapping); the 406, the token's 400/404/410, the 503.
    - **Kept as Java writes it:** no escaping; TOTAL's mapped entities only where an
      interactor was found; a resource's row with every submitted identifier and every
      interactor; `includeDisease` not applied; an auxiliary resource (`EMBL`) answered as a resource.
    - **Declared** (`documentation/declared-differences.md`, the Node section, 48 rows,
      255 in all): a `Range` answered whole (Java's 206; read from Spring's source, not
      measured); a `{filename}` past 214 bytes 200 (Java's 500, measured on JDK 11: its
      temporary file's name past 255 bytes). A `resource` that names none is 400 (FR-024),
      where Java writes the header alone: T023's row, whose list now names 34 and 35. Added
      by #1596's review: B-L1's order (F3: the downloads and the token and mapping reads it
      already touched, T031's decision); a tree bin's order, which Java does not fix (F2);
      a percent-encoded literal part of a path, which Spring matches decoded (F4, T029c).
    - **Said plainly (B-L1):** an analysis's lists (submitted identifiers, mapped
      entities, reactions, and 35's rows) follow the order its pathways' maps were filled
      in, which the stored form does not keep; the demo shows Java's own two orders
      differing (above). The replay compares the lists as multisets, so T045 will not
      count it. And a bucket in a map of 64 buckets or more becomes a tree (JDK 11's
      `HashMap`: on the ninth key by `put`, as a HashSet adds and Kryo reads back; on the
      eighth by `computeIfAbsent`, as `MapSet` fills), where Java orders keys that are not
      Comparable (an `Identifier`) by their identity hash: no port can know that order.
      The cases are kept below it (measured: no tree in any of their maps); #1596's review
      reached one through an import (declared, below).
    - **Seen failing:** on `v100` (063debde), every case of `download-endpoints.spec.ts`:
      operation 34 of an imported case was Spring's 404 (`application/json`). Then 16
      mutants, each from a kept copy, restored with `cp` and compared with `cmp`, all
      caught: two columns swapped (the named check); TOTAL's mapped entities always; a
      lone surrogate kept; `NaN` as Jackson writes it; a name's `"` doubled; the submitted
      identifiers, the interactors and TOTAL's reactions in insertion order; 35's
      projection all in one bucket; 36 in the stored order; 34 unsorted; every pathway
      kept for a resource; no `Accept-Ranges`; no FR-024 400; a `{filename}` that may not
      be empty; no `Content-Length`.
    - **#1596's review** (head 7945f482; its record is the pull request's comment). F1: an
      import kept one stId per dbId for the whole file, where Java keeps each pathway's,
      under each resource, the first it met there; reproduced (the `reactions` case, 3 of
      its files differing), fixed in the import (a row per dbId and stId, one per dbId in
      each pathway's resource) and in TOTAL's list (the first met for a dbId kept), the
      stored form's `FORMAT` 6 so the held imports of 5 are discarded. F2–F4: the rows
      above; the tree's threshold measured on JDK 11 (eight by `computeIfAbsent`, nine by
      `put`). F5: a HEAD, a client gone while waiting to drain, and one taking the rest,
      each tested on a response of `writeParts`' own shape. Mutants after the fixes, from
      kept copies (`cp`, `cmp`): 21 caught, the 16 above and a HEAD written in parts, no
      `close` while draining, no `destroyed` check, a dbId kept again in a resource, and
      TOTAL's reactions by row; a reaction's and a pathway's `stId === ''` (their dbId
      written) equivalent, as the import's check refuses an empty stId and the data file
      has none.
    - **Memory and time:** the lines are answered as parts, never joined
      (`endpoint.ts`, `parts`; written as the client takes them): one copy of the file
      beside the decoded result. Measured under T047's item (below).
    - **Simplify pass** (one reviewer): the token read shared with the token reads
      (`held.ts`, `readForToken`); each download given its `resource` once; `isTotal` one
      helper; the lines written corked; the writer's promise caught. **Left:** `foundCsv`'s
      and the interactors' string keys, not row numbers (a submitted identifier may hold
      several rows, where Java's equality is the text's; T047's item measures the cost);
      `Answer`'s `body` and `parts` as one union (every reader of `body` would change).
    - **Owed:** T041b, operations 37 and 38 (its items above), with `.gz`'s header bytes
      (Java's `GZIPOutputStream`: mtime 0, OS byte 0, to be measured) matched or declared
      (done in #1597, T041b's record below); T047, the downloads' time on the main thread
      (its item).
  - **T041b, done in #1597, on v100 (2 Jan 2027).** Read from analysis-service `9b147e1`
    (`DownloadController.downloadResultJSON` and `downloadResultGZIP`,
    `DownloadHelper.getExternalResultsGZIP`, `WebConfig`'s NON_NULL converter,
    `HandlerExceptionResolverImpl`) and analysis-core `74e3ffe` (`ExternalAnalysisResult`
    and its classes, `PathwayNodeData.getExternal*`, `AnalysisStoredResult`).
    `result-json.ts` (shared, beneath `answers` and `result-summary`) writes the file;
    `download-endpoints.ts` answers 37 and 38 (contracts/operations.md, "The result
    files").
    - **Two writers, measured.** 37 is Spring's converter's (WebConfig's mapper: a null
      member left out, every surrogate an escape); 38 is DownloadHelper's plain
      `new ObjectMapper()` into a String, then `getBytes()`: a null member `null`, a pair
      its character, a lone surrogate `?`. So a species comparison's 37 has no
      `sampleName` and no `warnings` (and no `species`: `ExternalAnalysisSummary` has none),
      38 `"sampleName":null` and `"warnings":null`; a server the import had none for is
      left out of 37 and `null` in 38.
    - **Evidence, independent:** (1) real Java on unmodified classes: analysis-core
      `74e3ffe` and `DownloadHelper`, compiled unchanged (again, into a folder of this
      task's: T041a's fixture came out the same for its nine cases), run on JDK 11
      (11.0.33) with UTF-8 the default charset, each case in a JVM of its own
      (`java-probes/ResultJsonProbe.java`, `fixtures/result-json-jdk11.json`): the nine
      cases of T041a, a tenth, `statistics` (a file giving CHEBI's statistics before
      ENSEMBL's, one bucket of Java's HashMap, and a resource twice), and three variants
      the probe makes through public methods: `plain/server-null`, `plain/comparison`
      (the summary AnalysisHelper makes for a comparison, warnings null) and
      `interactors/aux` (an entity, an interactor and reactions found through EMBL, an
      auxiliary resource, a pathway found through it alone, and the importable TOTAL an
      FDR of its own). Each case's 37, 37 with `importableOnly=true` and 38 decompressed
      are this service's byte for byte; 38's gzip header (`1f8b0800000000000000`: no
      time, no name, XFL 0, OS 0) and trailer too. (2) Recordings from Java on beta
      (`e2e/har`): 38's `application/x-gzip;charset=UTF-8`, `content-disposition:
attachment; filename="result.json.gz"`, `accept-ranges: bytes`, a length, no
      `Content-Encoding`; and Java's JSON answers chunked, with no length (the register's
      "Not differences"). (3) `tools/analysis-types/recorded/operations.json`, 37 on beta:
      its members' order.
    - **Evidence, circular** (read from Java's source): 38's `Content-Disposition` on the
      token's refusals, and its type whatever the Accept; the 406s; the token's
      400/404/410; `importableOnly`'s binding; an analysis's and a species comparison's
      files over HTTP (their summaries, and 37 equal to 38 less its nulls).
    - **Fixed on the way:** an import's counters are kept in the order its file gives the
      resources (the stored form's format 7), as Java's `entitiesResult` is filled, whose
      order 37's and 38's statistics follow (the `statistics` case: CHEBI before ENSEMBL).
    - **Declared** (`documentation/declared-differences.md`, the Node section, 50 rows,
      257 in all, after #1597's review): two rows added, the file refused past its limit
      (F1) and the compressed bytes of `.gz` (Node's zlib's deflate
      stream; the demo 11,975 bytes from Java, 11,685 here; same header, trailer and
      text). Rows extended: a blank `importableOnly` (37), a `Range` (38), B-L1's lists
      (37 and 38; for an analysis, a pathway's statistics in one bucket come in the data
      file's order, where Java's is its build's), a tree bin (37 and 38). Under "Not
      differences": a JSON answer's length, where Java chunks.
    - **Seen failing:** on `v100` (75bd81d5's `download-endpoints.ts`) the new HTTP cases:
      9 of 19 failed, operation 37 and 38 Spring's 404. Then 17 mutants, each from a kept
      copy, restored with `cp` and compared with `cmp`, all caught: the `.gz` of another
      result (the named check); a null server passed to the import (the named null-server
      mutant, left by #1592's review); a null server written in 37; 37 writing nulls; 38's
      text as the UTF-8 generator writes it; a reaction's last stId kept; the statistics in
      the stored order; an import's counters by slot; no identifier added to those not
      found; a pathway with no entity kept; the importable TOTAL read from the TOTAL's
      counter; interactions not shared; `foundTotal` merged across resources; zlib's OS
      byte kept; no `Content-Disposition` on 38's refusals; `application/gzip` not taken;
      a blank `importableOnly` read as false.
    - **Memory and time** (T047's item below): since #1597's review, neither file is held
      whole: 37 is written in parts as the client takes them, 38's text as zlib (its
      thread pool) takes it, only the compressed file held.
    - **Simplify pass** (one reviewer): the counters read through `result-summary`'s
      `counterOf`, `count` and `nullable`; each identifier's id and values, and each main
      identifier, written once per file (the values' `Double.toString` was half the time);
      a resource's tallies made when first used; 38's text lazy. **Left** (T053): one JSON
      writer for both (`nonNullJson` given the writer, where `result-json.ts` has its own
      `object`); the per-slot counts shared with `download-csv.ts`' `row`; `Endpoint`'s
      `produces` a list (where 38 adds `alsoProduces`) and `Answer`'s `body` taking bytes
      (where 38 adds `bytes`).
    - **#1597's review** (head bb498d74; its record is the pull request's comment). F1
      (high): Java's shape makes the file quadratic in what an import gives, an accession
      shared by n interactors written by each in full; 200 KB imported (n = 2048) was a
      138 MB file, held whole (530 MB for 38), and 400 KB (n = 4096) a `RangeError`, a
      500; reproduced. Fixed: the file is written in pieces (an entity, an interactor's
      head, an interaction), joined into parts of 64 KB or so made as they are taken; 37
      is written chunked with no length, as Java writes JSON (recorded on beta), other
      requests answered between parts (`setImmediate` every 64 KB); 38's text made as zlib
      takes it, only the compressed file held, its length kept (Java's, recorded); and a
      file past 5,000,000 main identifiers of interactions refused, 422, before a byte is
      written (declared; Java writes it). F2: the `.gz` row's "not reproducible" was wrong:
      pako 1.0.11's `deflateRaw` at Java's defaults gives Java's stream for all 15
      results, whole and in 4 KB parts (reproduced). Node's zlib is kept (off the main
      thread), the row's reason now that choice; pako 2.1.0 not measured, as fetching it
      needs the package registry (T043). F3: cases added, each seen killing its mutant:
      `interactor-order` (the review's 26 interactors, M21), `quadratic` (40 interactors
      of one accession: Java's shape, measured), and in `interactors/aux` EMBL's own
      counter with a p-value (by reflection, M17), the second pathway's TOTAL p-value null
      (by reflection, M19), and ten more identifiers found through EMBL alone (M9); the
      first of two rows of one identifier under two keys (M23) is read from Java's
      source, circular, as Java's main identifiers carry the values where this service
      averages the submitted rows (R12). M29 (the summary's `version` the stored result's
      release, where Java reads the graph's) is equivalent: the service reads only results
      of its own release, and a deployment's graph and data file are one release. F4:
      **every probe case is an import**: the comparison variant changes only the summary,
      and `aux` is built by hand beside the probe's, so an analysis's and a comparison's
      files are compared with Java's only circularly here; T045's corpus compares them
      (its item). F5: the format's bump to 7 discards every held result, analyses too;
      nothing today, as `v100` is not routed, but after go-live it would lose users'
      tokens (T050's item).
    - **Seen failing** (the review's fixes): the new F1 cases on bb498d74's
      `result-json.ts`, `download-endpoints.ts`, `server.ts` and `endpoint.ts`: 2048
      interactors grew the process by 482 MB (bound 200; 94 MB after, with the client in
      the same process), and 4096 a 500. Mutants from kept copies (`cp`, `cmp`), all
      caught: M21, M17, M19, M9, M23 (above); no limit; the file in one part; no other
      work between parts; parts made as taken held and measured as a list.
- [ ] T029c [US3] A percent-encoded literal part of a path (`/t%6Fken/T`,
      `/download/T/p%61thways/TOTAL/a.csv`, `…/a%2Ecsv`), which Spring 5.3.24's
      `PathPatternParser` matches decoded and analysis-node's `server.ts` matches as sent
      (Spring's 404; #1596's review, F4, reproduced). Decide whether to match as Spring does
      (the segments decoded as `pathDecoded` decodes a variable, before the routes' regular
      expressions) or keep the declared row ("A literal part of an operation's path written
      percent-encoded"); either way, a case for each family. Seen failing: `/t%6Fken/T` 404.
- [ ] T042 [US3] The service's OpenAPI description, with the same 39 operations,
      parameters and notes as Java's. It is generated in `projects/contract` as the
      ContentService's, and served where the site's API page reads it. Seen failing: the
      description spec with one operation left out.
- [ ] T043 [US3] `documentation/declared-differences.md`, the Node service's rows, in
      T023's section:
  - numbers to about 1e-13, not bit for bit (with the measured maximum);
  - tie order;
  - tokens lost on a fallback switch (research R11);
  - what analysis-node's `spring.ts` leaves to this task, measured on the AnalysisService
    first, then matched or declared: a quality Spring cannot parse, the Whitelabel page for
    a browser's Accept, and the type a `text/plain` answer is written under when the
    Accept names a charset. content-node writes that type as Spring did on the
    ContentService (`stringContentType`, with T030b's rule for `charset` and `Charset`);
    analysis-node's `text()` always writes `text/plain;charset=UTF-8` (the periodic review
    of 31 Dec 2026, b, #1564).

  - `result.json.gz`'s compressed bytes (#1597's review, F2): pako 1.0.11 matches Java's
    deflate stream for all 15 measured results; measure pako 2.1.0 (it needs the package
    registry, which #1597 did not reach) and, if it matches too, decide whether to use it,
    streamed, and drop the row, or keep Node's zlib off the main thread.
  - every row of the register's Node section that says "for T043 to confirm": 36 of its
    43 on 2 Jan 2027 (the periodic review of that day lists them), each confirmed,
    reworded or taken out, and the words "for T043 to confirm" then dropped. Each row's
    operations are read against the registry: #1594 added 9, 10, 15, 16 and 19 under
    rules whose rows did not name them until that review.

  Number notation is not a row: T033 requires Java's. Status "spec only". The
  register's spec passes.

- [ ] T044 [US3] The report and the other readers: the gateway's, pdf-export's, the
      render service's and content-node's analysis addresses are each one setting. On the
      candidate slot, each reads a Node token: a report PDF made through the gateway (the
      harness's signed human pass), an events-hierarchy overlay, and a figure drawn with a
      token. Seen failing: each reader pointed at the Java candidate with a Node token
      (404).
- [ ] T044a [server] [US3] The candidate gateways' test-only human-pass secret
      (research R11): each gateway on the candidate slot, and the release's candidate,
      checks the human pass with a secret of its own, never the site's, given to the
      harness as `REPLAY_HUMAN_SECRET`. This gates T009's step in practice: without it
      the step names the secret missing and fails, and the report cases cannot run.
  - **Owners (30 Dec 2026):** the server's session makes the secret: a file holding one
    line, `ANSWER_IDENTITY_SECRET=` and a fresh random value never the site's, readable
    only by the containers' user, named by `ANALYSIS_CANDIDATE_SECRET_FILE`, and the same
    value given to the release checks job as `REPLAY_HUMAN_SECRET`. This repository's
    side (the job's settings and the documentation) is done by pull request.
  - Done on the servers, 30 Dec 2026: each candidate (the release server's and beta's)
    has its own fresh secret file, neither a copy of the site's; the release server's
    environment names it. Beta's candidate project, set up after T002, names its own.
    Still owed: the Jenkins credential `REPLAY_HUMAN_SECRET` (secret text), made by the
    server's session from the release server's file once spec 035 T057 names its id.
- [ ] T045 [server] [US3] The parity run (gate C2): the whole corpus against the Node
      service and the fixed Java on the candidate slot, both against golden, with
      `--routes` and `--dump` from T007's `dump` (`--golden` without `--routes` is
      usage, and so is it without `--dump` beside the interactor cases). Record the
      result per operation in `research.md` R10, by 12 Feb 2027. "The whole corpus" is
      two runs: every case with the fixture allowed, then `url-allowlist-empty` alone
      with the allowlist empty (T040). Anything short of a pass
      on every operation is recorded as "not at parity", and Release100 ships the fixed
      Java (FR-033). If Release100's data exists by then, the run is repeated on it, with
      the import inputs moved to version 100 and Release100's golden file (T009a), and an
      exporter refusal on it counts as "not at parity".
  - **The fetches by address' bounds** (#1594's review, F5): the replay sends every case as
    one client (no X-Real-IP), and the corpus has ten URL cases, the default rate. The Node
    candidate for this run is started with `ANALYSIS_NODE_FETCH_RATE_PER_MINUTE` and
    `ANALYSIS_NODE_FETCHES_AT_ONCE_PER_CLIENT` raised (compose passes them to
    `ANALYSIS_FETCH_RATE_PER_MINUTE` and `ANALYSIS_FETCHES_AT_ONCE_PER_CLIENT`), beside
    the allowlist naming the fixture; T009's step likewise.
  - **Owed by T038** (#1589): with release 99's data file, the species comparison's
    synthetic identifiers (`comparedIdentifiers`) for human, mouse, plasmodium and yeast
    equal `corpus/inputs/identifiers/*.txt` (T007's dump of `getSyntheticUserData`), and the
    `species-*` cases' n, p and k equal golden's rows.
  - **Operations 37 and 38 for real results** (#1597's review, F4): T041b's Java
    evidence is imports alone. The corpus asks `result.json`, with and without
    `importableOnly`, and `result.json.gz` (decompressed) of analyses (with and without
    interactors, projected, expression) and of species comparisons, and they are compared
    byte for byte, as the rest.
  - **To measure** (#1583's review): the order of the methods `Allow` names where two
    mappings match one path (`OPTIONS /token/{token}/reactions/pathways`: operation 32's
    GET and 33's POST). The Node service says `GET,HEAD,POST,OPTIONS`, in its registry's
    order; Spring's comes from its `MappingRegistry` HashMap of `RequestMappingInfo`.

**Checkpoint**: the Node service answers all 39 operations, or the cutoff is recorded.

## Phase 6: User Story 4 - The decision rule applied (P4)

**Goal**: one write-up applies the rule fixed in advance (research R9), and the owner
decides from it. A Node service not at parity (C1, C2) by the cutoff means the fixed Java
ships, with no decision needed. Otherwise the rule recommends the Node service if it is
at least as good as today's Java on C3–C6, and the fixed Java, at today's speed, if not;
the owner makes the final call.

**Independent test**: `decision.md` has C1 and C2 for the Node service and the fixed
Java, C3–C6 for the Node service and today's Java against their thresholds, C7–C9 as
information, each with its instrument, the rule's recommendation, and the owner's
decision with its date and reasons.

- [ ] T046 [US4] The benchmark: `tools/analysis-gateway/replay/bench.ts` and its spec
      (research R9, C3–C6). One benchmark measures every service alike; it takes the
      service's addresses and its container, never a service's kind.
  - Two addresses: `--gateway` (the service's gateway) and `--direct` (the service).
    C5 alone and at 4, and C6, go through the gateway; C5 at 8 goes direct, since the
    gateway admits 4.
  - Latency p50 and p95 through HTTP: alone over 20 runs, and at 4 and 8 clients with 10
    each, per category (computed analyses, token reads, downloads), pooled across
    inputs.
  - Before each run, a 60 s idle settle, and a discarded warm-up request per input, the
    same for every service.
  - Failed requests (a 5xx, a refused connection, no answer within 60 s) counted and
    reported, and entered into the percentiles as 60 s.
  - Analyses made distinct with a header line naming the run (`--distinct`), after a
    check that the line changes nothing but the token and the sample name; each input's
    repeat timed apart, as "given back".
  - Token reads (filter, page, found/all) and downloads (pathways CSV,
    `result.json.gz`) timed as well.
  - Throughput in 60 s at 8 clients through the gateway (the load run), and 5xx counted.
  - Memory: the container's `memory.stat` sampled every second through the load run;
    anonymous after load and its peak (gated), file-backed and `memory.peak`
    (information).
  - Load time: container start to the first successful analysis, with the data file
    read once before the start (warm for every service).

  Seen failing against a stub: a 503 counted as a success; a failed request left out of
  the percentiles; percentiles computed over fewer samples than asked; a warm-up
  request counted; memory read from the wrong container (the stub's name
  checked); a repeated input counted as computed (the stub gives the same token back).

- [ ] T047 [server] [US4] Measure C3–C6 on the candidate slot for today's Java (T005a's
      image as production runs it, research R9) and the Node service (the build that
      passed T045), alternating, in the same window, five runs each, each from a fresh
      container, with the same data, container limit and runtime settings (T001).
      Today's Java can be measured early, once T046 and T005a exist; it is measured
      again in the window beside the Node service.
  - The fixed Java, with today's Java's settings: one C5 run against today's Java, for
    information only, so "at today's speed" is measured. It is not set against the Node
    service's.
  - C7–C9 are gathered for the Node service (and the fixed Java, as information).
  - **What the Node service's stored result costs, in one place** (the periodic review of
    1 Jan 2027, c; the two items below give the numbers). The stored form grew in a day:
    `FORMAT` 1 (T033b, T035: each pathway's `found` triples and `reactions` pairs), 2
    (T036a: `names` and each pathway's interactor quadruples), 3 (T037a: each submitted
    identifier's `values` and each counter's `exp`). Measure, for a whole-proteome
    submission with interactors on and for a large expression submission:
    - the analysis in a worker: time and RSS (#1586's item);
    - **`ANALYSIS_LIMIT` of them at once.** The pool runs `POOL_SIZE` (4) workers, the
      gateway's `ANALYSIS_LIMIT` (4), in one container whose `mem_limit` is
      `ANALYSIS_NODE_MEM_LIMIT` (4g by default, `docker-compose.yml`). #1586's synthetic
      bench took 2.6 GB RSS with one worker (the process's, the shared data file in it);
      four such analyses at once could pass the limit even at the third of that estimated
      for real data, with the main thread's copy of each result while it is stored. One
      at a time, the limit is not tested;
    - the store on the main thread: the averages (#1587's item) and `encodeStored`, one
      `JSON.stringify` of the whole result with a replacer called for every value, whose
      string V8 bounds at 536,870,888 characters (`buffer.constants.MAX_STRING_LENGTH`,
      Node 24): a result past it is a `RangeError`, the service's 500;
    - every token read: `decodeStored` parses the whole file on the main thread, each read,
      for any operation (0.12–0.16 s of the synthetic 13.4 MB file);
    - the stored file's size against the results folder's bound (2.5 GB unless
      `ANALYSIS_RESULTS_BOUND` says otherwise);
    - the health check: `curl -m 5` every 30 s, unhealthy after 3 failures in a row, so a
      main thread held for more than 5 s fails a probe. With no restart policy, it is
      reported, not acted on, once the gateway has started.
  - **Owed** (#1587's review): an expression analysis's stored averages are made on the
    service's main thread, once, as the result is stored. A synthetic result of 20,000
    identifiers by 10 columns, 2,000 pathways and 535,666 found triples took 2.5 s to make
    them (the Kryo walk 0.9 s of it); its token reads then took about 0.4 s (operation 21
    with no page, operation 22, `importableOnly` or not), of which decoding the stored file
    is 0.12-0.16 s and most of the rest writing 20,000 doubles as Java does. Measure on a
    real large expression submission; if it does not pass, the averages can be made in the
    worker with the analysis. The store is synchronous on the service's one event loop, so
    for those 2.5 s every other request waits, `/health` included: the health check's
    timeout is to be checked against a real large expression submission (#1587's second
    review). And `exp` enlarges the stored file by each pathway's counters times the
    columns (the synthetic result's file: 13.4 MB), beside the stored size owed under
    #1586's item below.
  - **Owed** (#1590, T039a): an import on the service's main thread. A synthetic 16 MB
    import (2,500 pathways, 96,781 entities, four columns) took 0.39-0.52 s to read and
    check, and, with T039b's storing as drafted, 1.1 s in all (the stored form 0.45-0.59 s,
    `encodeStored` 0.12-0.15 s); a token read of it 0.05-0.06 s to decode. As merged
    (#1592, five runs): read and check 0.45-0.71 s, the stored form 0.25-0.35 s,
    `encodeStored` 0.12-0.15 s, decode 0.05-0.07 s, 0.8-1.2 s in all. An adversarial
    import (#1592's review: one pathway, 20,000 entities of one id, 1.4 MB) 0.12 s to read
    and check and 0.05 s to store since its fix (10.5 s before). Measure a real
    ReactomeGSA result; if it does not pass, the import can be read, checked and stored in
    a worker, as an analysis is.
  - **Owed** (#1593, T039c): an upload's inflating, operation 18 (T040's 19 reads the same
    way). Five uploads each over HTTP, one fresh server each, the fixture's data file
    (`scratchpad`, not kept). As merged after #1593's review (inflating synchronous, on
    the main thread): a 50 MB gzip bomb (copies of a flushed MiB of spaces, some 50 GB
    inflated) refused with the 413 in 0.08-0.21 s, the server's peak RSS 369 MB (107 MB
    idle); a 47 MB gzip of stored blocks inflating to 49.3 MB of text in 0.35-0.43 s (a
    400 from the check), peak RSS 491 MB; a 10.5 MB gzip of a 48 MiB JSON text in
    0.90-1.08 s (a 400 from the check), peak RSS 486 MB. The reading alone
    (import-file.ts): 0.02-0.07 s, 0.13-0.15 s and 0.22-0.23 s, all of it holding the
    main thread. Before the review (streams on zlib's thread pool): 0.23-0.38 s,
    0.47-0.60 s and 1.13-1.32 s over HTTP, peak RSS 416, 541 and 639 MB. Many members
    (#1593's review, F1): 1 MB of empty members (52,428) 4.1 s before, 0.13 s after; the
    review's 49 MB of them 154 s of CPU before, 0.25 s (0.76 s of CPU) after, refused at
    the 10,000-member bound. Then the text is operation 17's (the item above). With
    `ANALYSIS_LIMIT` uploads at once each may hold its 50 MB body and 50 MB inflated, and
    its text: measure against the container's limit.
  - **Owed** (#1594, T040): the fetches by address. Over HTTP, one fresh server per run,
    five runs, the fixture's data file, the content from a server on 127.0.0.1
    (`scratchpad`, not kept): a small list 0.05-0.06 s (peak RSS 146 MB, 143 idle); an
    import gzipped 0.05-0.06 s; 50 MB + 1 without a Content-Length refused (431) in
    0.28-0.30 s, peak RSS 266 MB; 50 MB (two identifiers and line feeds) 5.2-5.8 s
    through operation 9 or 15, **peak RSS 1.6-1.7 GB**. That is the posted text's cost,
    not the fetch's: the same 50 MB posted to operation 5 or 11 (three runs each) took 5.0-5.5 s at 1.6-1.7
    GB. It holds the main thread (the parser runs there), past the health check's 5 s, and
    `ANALYSIS_LIMIT` of them at once would pass the container's 4 GB. Java needed more than
    a 2 GB heap for the same text (T040's record). Measure on real large submissions; the
    parser may have to run in the worker, or hold less per line.
  - **Owed** (#1596, T041a): the CSV downloads, on the service's main thread. The
    synthetic 16 MB import of #1590's item (2,500 pathways, 96,781 entities, four columns;
    its stored file 4.6 MB), over HTTP, one fresh server per run, five runs, the fixture's
    data file (`scratchpad`, not kept): operation 34 for TOTAL (a 1.7 MB file) 0.74-0.81 s
    and for UNIPROT (2.5 MB) 0.68-0.78 s, peak RSS 224-226 MB (141-145 idle); operation 35
    for TOTAL (0.36 MB) 0.68-0.79 s, peak RSS 232-236 MB; operation 36 (15 KB) 0.12-0.15
    s, peak RSS 180-188 MB. In the process alone: decoding 0.05-0.10 s, then 34 0.52-0.69
    s and 35 0.45-0.50 s, of which reading every pathway's entities back as Kryo does
    (`entitiesRead`) is 0.19 s. The file is held once (its lines, answered as parts),
    beside the decoded result. Measure on a real large result, with `ANALYSIS_LIMIT`
    downloads at once; if it does not pass, the rows can be written in the worker.
  - **Owed** (#1597, T041b): the result files, on the service's main thread. After
    #1597's review, the largest fixture result is the review's quadratic import (2,048
    interactors of one accession, 200 KB, a 138 MB `result.json`): over HTTP, a server of
    its own per run, five runs, peak RSS 153-155 MB for 37 (142-147 idle), 156-160 MB for
    38, in 0.27-0.33 s and 0.94-1.00 s; before it, 37 held the file whole and 4,096
    interactors were a 500. The 16 MB import (its 37 a 14.4 MB file, its 38 2.5 MB),
    likewise: at #1597's head 37 1.60-1.80 s, peak RSS 316-322 MB, 37 with
    `importableOnly=true` 1.88-2.01 s, 325-333 MB, 38 2.29-2.38 s, 230-245 MB; after the
    review's fixes (written in parts, other requests answered between them) 37 1.76-1.94 s,
    332-337 MB, with `importableOnly` 2.14-2.24 s, 342-346 MB, 38 2.12-2.42 s, 336-340 MB
    (141-144 idle): the decoded result and each identifier's values written once hold the
    rest. In the process alone, 1.5-1.6 s of writing (`Double.toString` of the
    statistics, and the joins). Measure on a real large result, with `ANALYSIS_LIMIT`
    downloads at once; the file can be written in the worker.
  - **Owed** (#1589, T038): the species comparison's first answer, on release 99's data:
    on a synthetic file of its shape, human with itself took 0.55-0.67 s over HTTP (the
    others 0.22-0.29 s, a repeat under 0.1 s). Of that, the worker's analysis 0.36-0.40 s;
    on the service's main thread 0.13-0.17 s (`comparedIdentifiers` 20-44 ms,
    `storedResult` 40-52 ms, `encodeStored` 70 ms, a 2.5 MB file), in which every other
    request waits.
  - **Owed** (#1586's review): a timed whole-proteome submission with interactors on, for
    the Node service, with its memory (the worker's RSS) and its stored result's size. The
    Node core keeps every interactor record and `foundTotal` key per pathway and ancestor,
    then sorts and de-duplicates them at the end: a synthetic bench of 10,000 interactors
    (about 4.3 million records) took 19 s in one worker at 2.6 GB RSS, 15 s once reactions
    were pushed once per resource (done in #1586); real release-99 data is estimated at
    about a third of that. If it does not pass, de-duplicating as the records are made
    (stamps per pathway, as the entities' counts are kept) is the option noted.
  - **Owed** (the periodic review of 2 Jan 2027, B-M1): **the main thread's holds added
    up.** Each item above times one request. An import by upload or by address (18, 19)
    runs T039c's read, T039a's read and check and T039b's store in a row, and none of them
    was measured together at the size the bounds allow: a 41 MB import (T039b's synthetic
    16 MB one, its pathways three times; a 7 MB gzip) held the main thread 1.75 s to read
    and check, then, after one await, 1.4-1.6 s to store and encode (10 MB), three runs,
    one process, no server (`scratchpad`, not kept). The store grew faster than the text:
    0.25-0.35 s at 16 MB, 1.1-1.3 s at 41 MB. The gateway admits `ANALYSIS_LIMIT` (4)
    such requests at once, beside posted texts of 50 MB (5.0-5.8 s each, #1594's item),
    so `/health` (`curl -m 5`) and every token read, which the gateway passes straight
    through, wait behind several holds in a row. Measure `ANALYSIS_LIMIT` of the
    heaviest main-thread requests at once (50 MB texts to 5 and 11, a 41 MB import to 18
    and 19) with a token read's latency and the health probe beside them; if they do not
    pass, the parser and the import's read, check and store move to the worker, as an
    analysis did.
  - The raw tables go in `specs/040-analysis-service/measurements/` (counts and timings
    only). If T045 recorded "not at parity", only today's Java's and the fixed Java's
    values are kept, for the record.
- [ ] T048 [US4] The write-up, `specs/040-analysis-service/decision.md`:
  - C1 and C2 for the Node service and the fixed Java (T022, T045);
  - C3–C6 for the Node service and today's Java, each the median of five runs, rounded
    as research R9 says, against T001's thresholds, with their instruments;
  - the fixed Java's information-only C5 run against today's Java;
  - the rule's recommendation: the Node service if C1–C6 all pass, the fixed Java
    otherwise; or, if T045 recorded "not at parity", the cutoff's automatic outcome;
  - C7–C9, as information;
  - what happens to biomodels-mapper, the data builder, analysis-core's other importers
    still deployed and the implementation not chosen in each outcome (research R8,
    R11), and whether the parked Java tasks (T016, T017,
    T024) are taken up;
  - the evidence's lean, marked as opinion.

  Published as a private page for the owner, as well, by link.

- [ ] T049 [user] [US4] The owner's decision, recorded in `decision.md` with its date and
      the owner's reasons, by 24 Feb 2027. It needs the owner only when there is a
      decision to make, the Node service at parity; otherwise it records the cutoff's
      outcome. The rule's recommendation (T048) is the
      default: if the Node service passed, the Node service ships with Release100. The
      owner makes the final call, and the reasons say why where it departs from the
      recommendation. The record also gives whether the implementation not chosen is
      retired or kept as the fallback, research R8's questions, and, if the fixed Java
      ships, whether the parked T016, T017 and T024 are taken up after Release100. If
      T045 recorded "not at parity", the record says so: the fixed Java ships
      automatically, with no decision needed.
- [ ] T050 [US4] Apply the decision on `v100`.
  - nginx (`deploy/nginx/common/routes-core.conf`), `proxy.conf.js` and
    `deploy/nginx/routes.spec.ts`: `/AnalysisService/` goes to the chosen service's
    gateway.
  - The four readers' addresses (T044) go to the chosen service.
  - Compose: the chosen service started. For Node, the fixed Java kept under a fallback
    profile, not started. For Java, the Node service and the exporter step removed (T028
    reverted).
  - T009's release check becomes a gate. **For the owner** (the periodic review of 25
    Dec 2026): which service is the step's other side (`ANALYSIS`'s second address)
    in each outcome. With `--golden` both sides are judged against golden and the
    `expect` values, so today's Java there fails the gate on its own defects; the
    fixed Java is "kept under a fallback profile, not started" in the Node outcome,
    and in the Java outcome the Node service is removed.
  - A fallback smoke check joins the release checks: one analysis, one token read and
    one report through the fallback's four addresses (Node outcome only).
  - **The stored form's format, after go-live** (#1597's review, F5): each bump of
    `FORMAT` (stored-result.ts; 7 since T041b) discards every held result, so users'
    tokens of the last seven days would be lost. Once the Node service answers users, a
    bump needs a migration or a reader for the format before it.

  `deploy/nginx/test-config.sh` passes. Seen failing: the routes spec with nginx and the
  dev proxy disagreeing; the fallback check with one of the four addresses left on the
  chosen service.

- [ ] T050a [US4] `deploy/release/deploy-release.sh` and its spec carry the chosen
      service:
  - its image in the list of published images measured and staged, and in the
    image-cleanup pattern that removes old images (`deploy-release.sh` leaves
    `analysis-node` out both where it measures the previous release's images, ~line 390,
    and where it removes old ones, ~line 1630, so they would pile up; #1558's review);
  - for Node, the flat file as release data beside `analysis-data`, with its key,
    size and checksum from the manifest;
  - the server record's rollback keys for both;
  - a rollback that puts back today's Java.

  Seen failing, each against the spec's stubs: the image missing from a stage; the flat
  file from another release accepted; a rollback leaving the new service routed.

- [ ] T050b [user] [server] [US4] The production cutover at Release100, for the chosen
      outcome. Production's AnalysisService is not run from this repository's images
      today, so the cutover starts the chosen service from them, routes to it, and keeps
      today's Java ready to come back. Rehearsed on dev with the release candidate first:
      a switch and a rollback, each followed by the smoke tests and one analysis. Record
      the rehearsal (counts and verdicts only) in `decision.md`.
- [ ] T051 [user] [US4] After Release100 is live: retire or keep the losing
      implementation as decided. For Node, analysis-service is archived when the fallback
      is no longer wanted; analysis-core stays while the builder uses it, and while
      biomodels-mapper does, until T051b. For Java, `tools/analysis-node` and
      `deploy/analysis-export` are deleted or kept as the owner decided. The
      declared-differences rows' statuses follow the register's terms (merged, then live
      on beta).

- [ ] T051a [US4] After Release100: the projection target in the chosen service
      (research R8, FR-036). In this repository if the Node service was chosen; in
      reactome/analysis-core and reactome/analysis-service if the Java service was. If
      the other is kept as the fallback, it gets the same change, since a service without
      it would ignore the parameter and project to human.
  - An optional `projectTo` on every `…/projection` operation
    (`/identifier/{id}/projection`, and the text, form and URL variants of
    `/identifiers/projection` and `/mapping/projection`), taking a species as the
    `species` filters do. Left out, the analysis projects to human, as today.
  - It joins the result-reuse key (the input's MD5, the projection target and the
    interactors setting).
  - The stored summary records it in a new field, `projectTo` (the species' database
    id, absent for human). Not `species`, which the site and the report's address read
    as a species comparison's.
  - An unknown species is 404, a malformed one 400, never 500.
  - The contract gains the field and the parameter; `node tools/contract/generate.ts`
    is rerun, and the OpenAPI notes describe it. A declared-differences row, and a line
    for the next release's notes.
  - Seen failing: the same input projected to two species given one token; `projectTo`
    ignored (a mouse projection answered as human); an unknown species answered 500.
- [ ] T051b [US4] After T051a: reactome/biomodels-mapper calls the chosen service over
      HTTP and no longer loads `analysis.bin` or depends on analysis-core.
  - For each model: the identifiers sent with `projectTo` set to the model's species
    and interactors off; the token's resources read; the pathways requested with an
    explicit `resource=`, chosen as `getResource` chooses today (the second of two
    entries, else the only one).
  - Its filters and defaults kept: `llp`, `significantFDR` 0.005, `extendedFDR` unset,
    reaction coverage 0.6, the model's species.
  - Seen failing: a model whose answer has one resource, with the choice made as if
    there were two; the request sent without `projectTo` (a non-human model's rows
    change).
- [ ] T051c [user] [US4] After T051b: reactome/release-biomodels runs the HTTP mapper
      against the release's analysis service (already restarted on the release's own
      data before the mapper), and the output is compared (FR-036).
  - The data: the first release after Release100, at Release101's dry run, with T021's
    in-process build re-run on it, and release 99's unfixed build on it too.
  - The input pinned: one fixed set of SBML files (`--skip-fetch true`, the same folder)
    for every run. Rows sorted; FDRs compared as numbers.
  - The fixed in-process build against the HTTP run: identical if the Java service
    answers; within the declared tolerance (about 1e-13 relative) if the Node service
    does, with no row gained or lost.
  - Release 99's unfixed build against the HTTP run: every row that differs traced to a
    known fix ((a), (b), (d) and the direct upper tail).
  - The counts, and the cross-references the file gives against spec 035's 90%, go in
    `research.md` R8.
  - Seen failing: the comparison with one model's FDR changed by hand, and with one row
    dropped.
- [ ] T051d [user] [US4] After Release100, once no deployment runs the Java report,
      content-service's or event-pdf's use of them: the Java PDF report code is removed
      from reactome/analysis-service, and reactome/analysis-report and
      reactome/fireworks-exporter are archived. Every deployment then sends report
      requests to pdf-export (T044, T050b); the two libraries' other users,
      content-service and event-pdf, are replaced by content-node and pdf-export.
  - The code removal was done early, on the owner's decision of 24 Dec 2026 that the
    analysis service makes no more reports: reactome/analysis-service #27 removed the
    report, its library and the Fireworks layouts setting from main. A WAR built from
    main is therefore deployed only where report requests already go to pdf-export. The
    archiving waits as written; T005a's image still builds today's commit, report
    included.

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
  - Known already (the periodic review of 1 Jan 2027, b): analysis-node binds one
    method's parameters in two ways, `identifiers-endpoints.ts`' `parameters()` (each
    failure returned as an answer) and `token-endpoints.ts`' `binder()` (each thrown as
    `Refused`), over the same `spring.ts` and java-compat helpers. Its families repeat
    `HUMAN` (48887) and the `JSON_TYPE`, `TEXT` and `UPLOAD` media types
    (`identifiers-endpoints.ts` and `mapping-endpoints.ts`; `TEXT` in
    `database-endpoints.ts` too).
  - Known already (the periodic review of 1 Jan 2027, c): what #1583's and #1586's
    /simplify passes left "as they reach past this diff", recorded in the ticked T035 and
    T036a and held by no open task until now: operation 25's `notFoundAnswer` reads its
    set back by its own code, not through kryo-order.ts's `kryoSet`; one paging helper for
    25, 30 and 31 (25 pages by its own code, 30 and 31 by found-summary.ts's `pageOf`);
    32's and 33's identifiers normalised once; the entities' `foundTotal` keys, unique
    already, merged without a sort. And `core/mapping.ts`' `mainIdentifierHash` and
    `objectsHash` beside kryo-order.ts's `hash31` and `interactorHash`, the same hashCodes
    (their java-compat home is T033i's). And #1587's /simplify "Left: `averages`' loop as
    written, and `values` checked and converted in two passes, as the counters are"
    (T037a), to look at with the rest (#1588's review).
  - Known already (the periodic review of 2 Jan 2027, A-L2): what the /simplify passes of
    #1589, #1592, #1593 and #1594 left, recorded in the ticked T038, T039b, T039c and T040
    and held by no open task until now: one binder for the Integer, Double and Boolean
    parameters 3–10 and 20 share, and one catch for the pool's 503 and the page's 400
    (T038); checking a held import's text again, which operations 17–19 do on every
    request, as Java does (`checkImport` before `held`): whether a repeat of a text held
    and checked may skip the check, or the note is to say why not; one escape pass in
    `jacksonUtf8`, the stored summary's `type` a union of
    Java's `AnalysisType`s rather than a string, and one helper for an import's species
    and reactions (T039b); one helper for the upload steps operations 7, 8, 13, 14 and 18
    share (`readForm`, the missing file, the unreadable form; T039c); `AddressRefusal`'s
    positional constructor, one helper for the settings' defaults, and the handlers'
    body, binding and fetch sequence of 9, 10, 15, 16 and 19 (T040).
  - Known already (#1597, T041b's /simplify "Left"): one JSON writer for `result-json.ts`
    and `answers.ts`' `nonNullJson` (a writer that may write nulls and encode text its own
    way); the per-slot counts found shared between `result-json.ts` and `download-csv.ts`;
    `Endpoint.produces` a list of types (38's `alsoProduces`) and `Answer.body` taking
    bytes (38's `bytes`).
- [ ] T053a When `v100` is merged into `main`, `tools/java-compat/boundaries.spec.ts` takes
      `v100`'s version, whose walk is `tools/browser-safe.ts` (the periodic review of 26 Dec
      2026, A-L2); `main`'s inline walk lacks that review's rules until then. Since #1585
      (as after #1579), `main`'s head is the two branches' merge base, and both versions hold the same ten
      Node modules (T032a's nine, and T033c-1's `analysis-token`), so git takes `v100`'s
      without a conflict. The check stays: a change to the file on `main` before the
      merge makes it a conflict again.
- [ ] T054 [user] Release100's release notes and a news story: the analysis numbers
      change (#1492's FDRs, interactor p-values, very small p-values), with the counts
      from T008 and T022, so reactome2py and ReactomeGSA users know why. They say too
      that Release100's `models2pathways.tsv` (the BioModels mappings on the Download
      Data page) and the BioModels links on pathway pages made from it change, because
      of the FDR and `llp` fixes and the direct upper tail, with T021's counts. Written
      with the `add-article` skill; the owner approves the text.

## Open for the owner

The questions this spec still holds for the owner, each where its detail is. Listed
here by the periodic review of 1 Jan 2027 (b), so there is one place to read them. A
question answered is ticked off here with its date, and its task says what was
decided.

- **T009a:** which analysis-core commit makes the dump (the periodic review of 25 Dec
  2026). `100.tsv` should say which.
- **T031:** the order of two main identifiers in one `HashSet` bucket (the periodic
  review of 26 Dec 2026, B-L1). What B-L1 covers is only what the data file cannot tell:
  the order of the entities under one key, and, for a species comparison, the order
  `getAllNodes()` gives its entities. The order the submitted identifiers are met in is
  computable and followed (#1589's review): the input's order for 3–8 (`InputFormat`'s
  `LinkedHashSet`), a `HashSet`'s for 20 (`getSyntheticUserData`). The file's order is taken, and no hash column was added
  (the owner's decision). T035, T036a and T037a now rely on it (the periodic review of
  1 Jan 2027, c): where two keys share a bucket, the core's order stands for the order
  Java's analysis met them in, in 25's identifiers not found, 28–30's found identifiers
  and what they map to, 28, 29 and 31's interactors, 32's and 33's reactions, and the
  last bit of each pathway's expression averages (the `exp` of 3–8 and 21–23, and 22's
  `min` and `max`). Whether the corpus's answers are measured for it before T045, or the
  data file's next version writes each entity's Java hash, stays open.
- **T036b:** whether its golden half runs before the fixed Java: the Node service's
  interactors-on n, p and k against `99.tsv`, with today's Java as the other side under
  `--expect information`. Fix (c)'s counts have only self-consistent checks until then
  (the periodic review of 1 Jan 2027, c).
- **T050:** which service is the release check's other side in each outcome (the
  periodic review of 25 Dec 2026).
- **T033c-2:** the zone production's Java AnalysisService runs in. UTC is assumed from
  the repository's Java image (#1580).
- **T034:** whether a token of another release answers the 410 Java's description
  documents ("Result deleted due to a new data release"), which Java's code does not do.
  Today it is answered as stored, as Java's code does (#1581).
- **T043:** one style for this service's own messages, before T043 declares them. Raised
  by the periodic review of 31 Dec 2026 (c); the reviews of 1 Jan 2027 and 1 Jan 2027 (b)
  list the messages added since. The recommendation: Java's form, a sentence with a
  capital and a full stop. The periodic review of 2 Jan 2027 adds T039 and T040's: the
  import's refusals, which start with the member's name in quotes (`'<member>' in the
import cannot be read as …`, `'<name>' in … is not a main resource`), "The file inflates past 50 MB, the most this
  service reads", "The file holds more than 10000 gzip members, …", "The address is not a
  public address", "… is neither http nor https", "The address answered 404", "The
  address failed: unreachable", "The address did not answer in time", and the three
  fetch bounds' ("More than 10 fetches by address a minute; try again shortly"). None
  ends with a full stop; the upload's and the fetch's start with a capital, the import's
  refusals with a quote.
- **T033d:** whether its second half (the String, Boolean and Double helpers in
  java-compat, used by content-node too) is wanted (the periodic reviews of 31 Dec 2026,
  c, and 1 Jan 2027).
- **T053:** whether the replay's `springBoolean` should be java-compat's, and whether
  `scripts/check-move.mjs` runs in CI on pull requests labelled as moves (the periodic
  review of 31 Dec 2026, b).
- **T037a:** whether an interactor's values are weighted as a main identifier's are. T015a
  names main identifiers; T037a keeps today's rule for interactors, one value per submitted
  identifier and accession, so an identifier found as two accessions counts twice, and
  two submitted identifiers found as one accession count once each (#1587).
- **T040:** whether the fetches by address' bounds suit scripted callers behind one
  address (an institute's proxy, a pipeline): ten a minute and one at a time from a
  client, three at once from all. Java had none. A client's second fetch while its first
  is under way is refused (429) by the service, where the gateway in front of it, with
  room in its lane or its queue (`PER_CLIENT` 8), would have let it wait its turn: the
  bound could be the gateway's, queued, rather than the service's, refused (the periodic
  review of 2 Jan 2027, C-L2). Each is a setting (compose passes the
  rate, the per-client bound and, since the periodic review of 2 Jan 2027, the bound for
  all), and each is a register row "for T043 to confirm".
- **The specs' wall-clock budgets** (not this spec's alone): the timing recommendation of
  the periodic review of 31 Dec 2026 (b), its topic E, for the budgets a loaded host
  overran at pre-push.

## Dependencies

- **Phase 1.** T001 before any measurement of research R9's criteria (T022, T045,
  T047). T008 ran before T001, measuring correctness alone (T001's record). T002 before T022
  and T029's compose services run on beta. T002a before any `v100` image is deployed.
- **Story 1.**
  - T003 and T004 first; then T005, T005a, T006, T007; then T008 and T009.
  - T006 needs T005's fixture server. T007 needs analysis-core's `74e3ffe` only.
- **Story 2.**
  - T010–T015, then T015a, in order, in analysis-core, one open at a time. Each needs T005a's image
    for its harness evidence.
  - T018 after T015a (or after the last fix merged by 29 Jan, under T001's rule); T018a
    after T018.
  - T019 and T020 after T018; T021 after T018.
  - T022 after T019 and T020; T023 after T008 and T022.
  - **Parked** (23 Dec 2026): T016, T017 and T024 are parked: taken up only if the fixed
    Java ships, after Release100 (T049). Nothing waits for them. If taken up: T016 after
    T015 and T046; T017 after T016; T024 after T017.
  - The fixes' own JUnit tests do not wait for Story 1. Their harness evidence and T022
    need T003–T006.
- **Story 3.**
  - T025 and T026 on `main` first, which reach `v100` by merge.
  - Then T027 (and T028 in parallel), T029, T030, T031, T032, T032a (its move on
    `main` first, reaching `v100` by merge), T033.
  - Then T034–T041 in any order, one open at a time; then T042–T044; then T045.
  - T036–T038 need T027's interactor and species sections. T045 needs T022, the fixed
    Java to compare against. T036 in parts: T036a (#1586); T036b after T010–T015a, with
    T045's run. T037 likewise: T037a (#1587); T037b after T015a, with T045's run.
  - T030a on `main` any time, once the owner says yes; it does not wait for the `v100`
    merge, and comes before T032a's move on `main` (both touch content-node's `body.ts`).
    Done (#1555).
  - T030b on `main`, before or with T032a's move, which takes `multipart.ts`. Done
    (#1561), and the move after it (#1562, in `v100` by #1563); T032a's `v100` half too
    (#1565), with `readForm`'s fields on `main` (#1566, in `v100` by #1567).
  - T033 in parts: T033a (#1568), then T033b-1 (#1569), then T033b-2 once T033d's move
    is on `main` and has reached `v100` by merge (done: #1571, in `v100` by #1572):
    T033b-2a (#1573), then T033b-2b (#1577). T033c on `main` any time (T033c-1, #1578, in
    `v100` by #1579); then `results.ts` takes it on `v100` (T033c-2, #1580). T033d's
    second half, T033f, T033g and T033i on `main` any time, one open at a time (T033g done:
    #1584, its `SPACE` in #1585; T033i's analysis-node half on `v100` after the sync); T033h's case on `main` any time, its `JAVA_SPACE` copies on
    `v100` or after the merge; T033e on `v100`, or after the `v100` merge (its note).
  - T039 in parts: T039a (#1590), then T039b (operation 17), then T039c (operation 18),
    one open at a time; T040's operation 19 reads the fetched file as T039c does.
  - T041 in parts: T041a (#1596), then T041b. T029c any time before T045, one open at a
    time with them.
  - T033j on `main` any time after T040 (#1594), before `v100` is merged into `main`.
  - T033k on `main` any time, one open at a time with T033d's second half, T033f, T033h,
    T033i and T033j; its analysis-node half on `v100` after the sync.
  - T029a, then T029b, both before `v100` is merged into `main` (T029b's record). Done
    (#1558). T053a at that merge.
- **Story 4.** T046 any time after T005. T047's today's-Java runs after T046 and T005a;
  its Node runs after T045. Then T048 and T049; then T050, T050a and T050b; T051 after
  Release100.
- **After Release100.** T051a after T050b; T051b after T051a; T051c after T051b, at
  Release101's dry run, with T021's build kept to re-run for its comparison. T051d after
  T050b, once no deployment runs the Java report.
- **Polish.** T052 with T009. T053 after T050. T054 after T049 and T021.

## Parallel opportunities

The repositories are separate, so one pull request can be open in each at once:

- an analysis-core pull request (T010–T015 and T015a; T016, T017 and T024 are parked);
- an analysis-service, biomodels-mapper or release-biomodels pull request (T018a,
  T019–T021, T028; T051a–T051c after Release100);
- one in this repository (Story 1, then Story 3).

Within this repository, pull requests go one at a time. T004 can be written alongside
T003 and opened after it merges.

## Implementation strategy

1. **The harness first** (T003–T009, by 15 Jan 2027). It is needed by everything, and by
   #1492 now. T005a's image comes early, so each Java fix can be measured.
2. **The fixed Java alongside** (T010–T015a and T018–T023, merged by 29 Jan 2027). Its
   correctness fixes only: the performance work (T016, T017, T024) is parked: taken up
   only if the fixed Java ships, after Release100 (T049). It is built from pinned commits,
   so no published release is on the critical path. This is the release-safe path, and
   could ship alone, at today's speed.
3. **The Node service** (T025–T045). The data file and the analysis core come first,
   then the token and download families, then the rest. The cutoff on 12 Feb 2027 is
   T045.
4. **The decision rule applied** (T046–T051), by 24 Feb 2027, before the pipelines
   start: the Node service against golden and the fixed Java (C1, C2) and against
   today's Java (C3–C6). The deployment tasks (T050a, T050b) carry either outcome to
   production.
5. **The MVP** is Story 1 with Story 2: Release100 ships a fixed, measured Java whatever
   happens to Story 3.
